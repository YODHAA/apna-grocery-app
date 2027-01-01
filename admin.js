/**
 * Namma Grocery Admin Console — Separate Admin Portal (Passcode: ADMIN5050)
 * Fetches live Orders, Registered Users & Ratings from Upstash Redis APIs
 * + Audits all 569 Indian SKUs against Zepto / Instamart / Amazon Fresh / Blinkit / JioMart / BigBasket / Country Delight
 */
(function () {
  "use strict";

  const PRODUCTS = window.GROCERY_PRODUCTS || [];
  const CATEGORIES = window.GROCERY_CATEGORIES || [];
  const ALL_COMPETITORS = window.GROCERY_COMPETITORS || [
    "Zepto",
    "Swiggy Instamart",
    "Amazon Fresh",
    "Blinkit",
    "JioMart",
    "BigBasket",
    "Country Delight",
  ];
  const SmartFee = window.GrocerySmartFee;
  const ADMIN_SESSION_KEY = "grocery_admin_passcode_v1";
  const ADMIN_TAB_KEY = "grocery_admin_active_tab_v1";

  const state = {
    passcode: localStorage.getItem(ADMIN_SESSION_KEY) || sessionStorage.getItem(ADMIN_SESSION_KEY) || "",
    activeTab: localStorage.getItem(ADMIN_TAB_KEY) || "users",
    orders: [],
    users: [],
    ratings: { totalRatings: 0, averageRating: null, recentReviews: [] },
    telemetry: null,
    riderOverview: null,
    inventoryOverview: null,
    userFilter: "all",
    userSearch: "",
    priceSync: null,
    storageMode: "upstash-redis",
    catalogQuery: "",
    catalogCategory: "All",
    catalogCompetitor: "All",
    skuHealthQuery: "",
    skuHealthSegment: "All",
    skuHealthBand: "All",
    sim: { storeFormat: "High-Density Hub", cityTier: "All", smallCutoff: 99, freeDeliveryCutoff: 199, nudgeLiftPct: 22 },
  };

  function esc(s) {
    return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  async function verifyAdminPasscode(code) {
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "admin_login", passcode: code }),
      });
      if (res.ok) return true;
      if (res.status === 401) return false;
    } catch {
      // Static local preview fallback
    }
    return code === "ADMIN5050";
  }

  async function loadAdminData() {
    // 1. Live Orders (Admin-authenticated global ledger)
    try {
      const r = await fetch(`/api/orders?role=admin&passcode=${encodeURIComponent(state.passcode)}`);
      if (r.ok) {
        const d = await r.json();
        state.orders = d.orders || [];
        state.storageMode = d.storage || "local-fallback";
      }
    } catch {
      state.orders = [];
    }

    // 2. Registered Users
    try {
      const r = await fetch(`/api/auth?role=admin&passcode=${encodeURIComponent(state.passcode)}`);
      if (r.ok) {
        const d = await r.json();
        state.users = d.users || [];
      }
    } catch {
      const u = JSON.parse(localStorage.getItem("grocery_user_profile_v1") || "null");
      state.users = u ? [u] : [];
    }

    // 3. Live Ratings
    try {
      const r = await fetch("/api/ratings");
      if (r.ok) {
        state.ratings = await r.json();
      }
    } catch {
      const localR = JSON.parse(localStorage.getItem("grocery_customer_ratings_v1") || "[]");
      state.ratings = { totalRatings: localR.length, averageRating: localR.length ? (localR.reduce((s, x) => s + x.stars, 0) / localR.length).toFixed(1) : null, recentReviews: localR };
    }

    // 4. Live 6-Hour Auto Price Sync Status & Overrides
    try {
      const r = await fetch("/api/prices");
      if (r.ok) {
        const ps = await r.json();
        state.priceSync = ps;
        const overrides = ps.overrides || {};
        for (let i = 0; i < PRODUCTS.length; i++) {
          const ov = overrides[PRODUCTS[i].id];
          if (ov && typeof ov.price === "number") {
            PRODUCTS[i].price = ov.price;
            if (ov.competitorName) PRODUCTS[i].competitorName = ov.competitorName;
            if (typeof ov.competitorPrice === "number") PRODUCTS[i].competitorPrice = ov.competitorPrice;
            if (ov.competitorPrices) PRODUCTS[i].competitorPrices = ov.competitorPrices;
            if (typeof ov.undercut === "number") PRODUCTS[i].undercut = ov.undercut;
          }
        }
      }
    } catch {
      state.priceSync = null;
    }

    // 5. Per-User Telemetry, Pending/Done Txns & Multi-Parameter Stats
    try {
      const r = await fetch(`/api/user_activity?passcode=${encodeURIComponent(state.passcode)}`);
      if (r.ok) {
        state.telemetry = await r.json();
      }
    } catch {
      state.telemetry = null;
    }

    // 6. Rider Daily Passcode & Live 5-Stage Paid Orders Tracking
    try {
      const r = await fetch(`/api/rider?role=admin&passcode=${encodeURIComponent(state.passcode)}`);
      if (r.ok) {
        state.riderOverview = await r.json();
      }
    } catch {
      state.riderOverview = null;
    }

    // 7. Partner Shops (Unique One-Time Passcodes) & Shopkeeper Uploaded Inventory
    try {
      const r = await fetch(`/api/inventory?role=admin&passcode=${encodeURIComponent(state.passcode)}`);
      if (r.ok) {
        state.inventoryOverview = await r.json();
      }
    } catch {
      state.inventoryOverview = null;
    }

    renderDashboard();
  }

  function formatIst(iso) {
    if (!iso) return "Pending first run";
    try {
      return new Date(iso).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      }) + " IST";
    } catch {
      return iso;
    }
  }

  function renderPriceSyncCard() {
    const el = document.getElementById("adminSyncStatusCard");
    if (!el) return;
    const ps = state.priceSync || {};
    const sourcesHtml = (ps.sources || [])
      .map(
        (s) => `<span class="rule-badge ${s.status === "ok" ? "badge-green" : "badge-blue"}" title="${esc(s.note || s.error || "")}">${esc(s.source)}: ${esc(s.status)}${s.records ? ` (${s.records})` : ""}</span>`
      )
      .join(" ");

    const historyRows = (ps.history || []).slice(0, 5);
    const historyHtml = historyRows.length
      ? `<div style="margin-top:10px; font-size:11.5px; color:var(--muted-foreground);">
          <strong>Recent Automatic 6-Hour Runs:</strong>
          <div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:4px;">
            ${historyRows.map((h) => `<span class="coss-chip" style="font-size:11px; padding:3px 8px; cursor:default;">${esc(formatIst(h.syncedAt))} · ${esc(h.trigger)} · ${h.violationsFound || 0} violations · ${h.openPricesRecords || 0} live INR recs</span>`).join("")}
          </div>
        </div>`
      : "";

    el.innerHTML = `
      <div class="coss-card" style="background:var(--primary-soft); border-color:var(--primary-border);">
        <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:12px; flex-wrap:wrap;">
          <div>
            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
              <strong style="font-size:15px; color:var(--foreground);">🔄 Autonomous 6-Hour Live Price Sync</strong>
              <span class="rule-badge badge-green">Cron: 0 */6 * * * IST · Active</span>
              <span class="rule-badge badge-emerald">${ps.violationsFound || 0} SKUs Above Competitors</span>
            </div>
            <p style="font-size:12.5px; color:var(--muted-foreground); margin:6px 0 8px;">
              Automatically checks live Indian retail prices every 6 hours via Vercel Schedules (zero manual trigger) and ensures no SKU is ever higher than Zepto, Swiggy Instamart, Amazon Fresh, Blinkit, JioMart, BigBasket, or Country Delight.
            </p>
            <div style="display:flex; gap:16px; flex-wrap:wrap; font-size:12px;">
              <span><strong>Last Auto-Sync:</strong> ${esc(formatIst(ps.lastSyncedAt))}</span>
              <span><strong>Next Scheduled Run:</strong> ${esc(formatIst(ps.nextSyncAt))}</span>
              <span><strong>SKUs Audited:</strong> ${ps.skusAudited || PRODUCTS.length}</span>
              <span><strong>Live Matches:</strong> ${ps.liveInternetMatches || 0}</span>
            </div>
          </div>
          <button type="button" class="btn-primary" id="adminRunSyncNowBtn" style="padding:8px 14px; font-size:12.5px; white-space:nowrap;">⚡ Verify Live Prices Now</button>
        </div>
        ${sourcesHtml ? `<div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:10px;">${sourcesHtml}</div>` : ""}
        ${historyHtml}
      </div>
    `;

    const runBtn = document.getElementById("adminRunSyncNowBtn");
    if (runBtn) {
      runBtn.addEventListener("click", async () => {
        runBtn.disabled = true;
        runBtn.textContent = "Checking live prices...";
        try {
          const res = await fetch("/api/price_sync", {
            method: "POST",
            headers: { "X-Admin-Passcode": state.passcode },
          });
          if (res.ok) {
            await loadAdminData();
          } else {
            runBtn.textContent = "Sync failed (check auth)";
          }
        } catch {
          runBtn.textContent = "Network error";
        }
      });
    }
  }

  function renderKpis() {
    const m = (state.telemetry && state.telemetry.metrics) || {};
    const gmv = m.totalCompletedGmvINR !== undefined ? m.totalCompletedGmvINR : state.orders.reduce((s, o) => s + (o.breakdown ? o.breakdown.grandTotal : 0), 0);
    const totalSaved = m.totalCustomerSavingsINR !== undefined ? m.totalCustomerSavingsINR : state.orders.reduce((s, o) => s + (o.breakdown ? o.breakdown.totalSavings : 0), 0);
    const avgRating = state.ratings.averageRating ? `★ ${state.ratings.averageRating}` : "No ratings yet";
    const uniqueTotal = m.uniqueUsersTotal !== undefined ? m.uniqueUsersTotal : state.users.length;
    const regCount = m.registeredUsersCount !== undefined ? m.registeredUsersCount : state.users.length;
    const new24h = m.newUsersLast24h || 0;
    const pendingCount = m.pendingCartsCount || 0;
    const pendingVal = m.totalPendingCartValueINR || 0;
    const convPct = m.cartToOrderConversionPct || 0;
    const aov = m.avgOrderValueINR || 0;

    document.getElementById("adminKpiRow").innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">Unique Users Tracked</div>
        <div class="kpi-value">${uniqueTotal}</div>
        <div class="kpi-sub">${regCount} registered · +${new24h} new (24h) · ${m.totalLogins || 0} logins</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Completed Txns (Done)</div>
        <div class="kpi-value">${SmartFee.formatINR(gmv)}</div>
        <div class="kpi-sub">${m.completedTxnsCount ?? state.orders.length} orders · AOV ${SmartFee.formatINR(aov)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Pending Cart Value</div>
        <div class="kpi-value" style="color:var(--accent-gold-text);">${SmartFee.formatINR(pendingVal)}</div>
        <div class="kpi-sub">${pendingCount} active pending cart${pendingCount === 1 ? "" : "s"}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Conversion &amp; Rating</div>
        <div class="kpi-value" style="color:var(--primary);">${convPct}%</div>
        <div class="kpi-sub">${avgRating} (${state.ratings.totalRatings || 0}) · Saved ${SmartFee.formatINR(totalSaved)}</div>
      </div>
    `;
  }

  function renderOrdersTab() {
    const el = document.getElementById("tab-orders");
    if (state.orders.length === 0) {
      el.innerHTML = `<div class="coss-card empty-cart"><div class="empty-emoji">📦</div><h4>No orders placed yet</h4><p>Place an order on the User Storefront to see it appear live from Upstash Redis.</p></div>`;
      return;
    }
    el.innerHTML = `
      <div class="admin-table-wrap">
        <table class="admin-table">
          <thead>
            <tr>
              <th>Order ID</th>
              <th>Customer</th>
              <th>Delivery Address</th>
              <th>Payment</th>
              <th>Items</th>
              <th>Fees</th>
              <th>Grand Total</th>
              <th>Saved</th>
            </tr>
          </thead>
          <tbody>
            ${state.orders
              .map(
                (o) => `
              <tr>
                <td><strong>${esc(o.orderId)}</strong><br/><span style="font-size:11px; color:var(--subtle-ink);">${esc(o.placedAt)}</span></td>
                <td>${esc(o.customerName || "Guest")}<br/><span style="font-size:11px; color:var(--subtle-ink);">${esc(o.customerEmail || "")}</span></td>
                <td style="max-width:240px; white-space:normal;">${esc(o.deliveryAddress || o.storeName)}</td>
                <td><span class="rule-badge badge-green">${esc(o.paymentMethod)}</span></td>
                <td>${SmartFee.formatINR(o.breakdown?.itemTotal)}</td>
                <td>${SmartFee.formatINR(o.breakdown?.totalFees)}</td>
                <td><strong>${SmartFee.formatINR(o.breakdown?.grandTotal)}</strong></td>
                <td style="color:var(--primary); font-weight:700;">${SmartFee.formatINR(o.breakdown?.totalSavings)}</td>
              </tr>
            `
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  function formatDuration(totalSec) {
    const s = Math.max(0, Math.round(Number(totalSec) || 0));
    if (s === 0) return "0s";
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    if (hrs > 0) return `${hrs}h ${mins}m`;
    if (mins > 0) return `${mins}m ${secs}s`;
    return `${secs}s`;
  }

  function renderUsersTab() {
    const el = document.getElementById("tab-users");
    const ledger = (state.telemetry && state.telemetry.userLedger) || state.users.map((u) => ({
      userKey: u.email,
      name: u.name,
      email: u.email,
      mobile: u.mobile || "",
      provider: u.provider || "email",
      registered: true,
      loginCount: u.loginCount || 1,
      firstEntryAt: u.firstEntryAt || u.createdAt || "",
      lastLoginAt: u.lastLoginAt || u.createdAt || "",
      lastActiveAt: u.lastLoginAt || u.createdAt || "",
      cartStatus: "idle",
      pendingCartUnits: 0,
      pendingCartValue: 0,
      completedTxnsCount: 0,
      completedTxnsValue: 0,
      totalCombinedValue: 0,
    }));

    const q = (state.userSearch || "").trim().toLowerCase();
    const filtered = ledger.filter((u) => {
      if (state.userFilter === "pending" && !(u.pendingCartValue > 0)) return false;
      if (state.userFilter === "done" && !(u.completedTxnsCount > 0)) return false;
      if (state.userFilter === "registered" && !u.registered) return false;
      if (q && !`${u.name} ${u.email} ${u.mobile} ${u.provider} ${u.userKey}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const statusBadge = (u) => {
      if (u.cartStatus === "checkout_started" && u.pendingCartValue > 0) {
        return `<span class="rule-badge badge-blue">💳 In Checkout</span>`;
      }
      if (u.pendingCartValue > 0) {
        return `<span class="rule-badge" style="background:#fef3c7; color:#92400e;">🛒 Cart Pending</span>`;
      }
      if (u.completedTxnsCount > 0) {
        return `<span class="rule-badge badge-green">✓ Done</span>`;
      }
      return `<span class="rule-badge" style="background:var(--secondary); color:var(--muted-foreground);">Signed In / Idle</span>`;
    };

    const recentLogins = (state.telemetry && state.telemetry.recentLogins) || [];

    el.innerHTML = `
      <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:center; justify-content:space-between; margin-bottom:12px;">
        <input type="search" id="adminUserSearchInput" class="coss-input" style="max-width:320px;" placeholder="Search unique user by name, email, mobile, provider..." value="${esc(state.userSearch)}" />
        <div style="display:flex; gap:6px; flex-wrap:wrap;" id="adminUserFilterGroup">
          <button type="button" class="coss-chip ${state.userFilter === "all" ? "active" : ""}" data-ufilt="all">All (${ledger.length})</button>
          <button type="button" class="coss-chip ${state.userFilter === "registered" ? "active" : ""}" data-ufilt="registered">Registered (${ledger.filter((x) => x.registered).length})</button>
          <button type="button" class="coss-chip ${state.userFilter === "pending" ? "active" : ""}" data-ufilt="pending">🛒 Pending Cart (${ledger.filter((x) => x.pendingCartValue > 0).length})</button>
          <button type="button" class="coss-chip ${state.userFilter === "done" ? "active" : ""}" data-ufilt="done">✓ Done Txns (${ledger.filter((x) => x.completedTxnsCount > 0).length})</button>
        </div>
      </div>

      ${
        filtered.length === 0
          ? `<div class="coss-card empty-cart"><div class="empty-emoji">👥</div><h4>No matching user entries yet</h4><p>Each new user login, cart update, or completed transaction automatically appears here with exact IST timestamps.</p></div>`
          : `<div class="admin-table-wrap">
              <table class="admin-table">
                <thead>
                  <tr>
                    <th>Unique User</th>
                    <th>Auth &amp; Logins</th>
                    <th>Status</th>
                    <th>Cart Pending (₹)</th>
                    <th>Txns Done (₹)</th>
                    <th>Time Spent</th>
                    <th>Latest Login / Active (IST)</th>
                  </tr>
                </thead>
                <tbody>
                  ${filtered
                    .map(
                      (u) => `<tr>
                        <td>
                          <strong>${esc(u.name)}</strong> ${u.registered ? `<span style="color:var(--primary); font-size:11px; font-weight:800;">✓</span>` : `<span style="color:var(--subtle-ink); font-size:11px;">(Guest)</span>`}
                          <div style="font-size:11.5px; color:var(--muted-foreground);">${esc(u.email || u.userKey)} ${u.mobile ? `· ${esc(u.mobile)}` : ""}</div>
                        </td>
                        <td>
                          <span class="rule-badge badge-green">${esc(String(u.provider || "email").toUpperCase())}</span>
                          <div style="font-size:11px; color:var(--subtle-ink); margin-top:2px;">${u.loginCount || 0} login${u.loginCount === 1 ? "" : "s"}</div>
                        </td>
                        <td>${statusBadge(u)}</td>
                        <td>
                          <strong style="color:${u.pendingCartValue > 0 ? "#b45309" : "var(--subtle-ink)"};">${SmartFee.formatINR(u.pendingCartValue || 0)}</strong>
                          ${u.pendingCartUnits > 0 ? `<div style="font-size:11px; color:var(--subtle-ink);">${u.pendingCartUnits} unit${u.pendingCartUnits === 1 ? "" : "s"}</div>` : ""}
                        </td>
                        <td>
                          <strong style="color:${u.completedTxnsValue > 0 ? "var(--primary)" : "var(--subtle-ink)"};">${SmartFee.formatINR(u.completedTxnsValue || 0)}</strong>
                          <div style="font-size:11px; color:var(--subtle-ink);">${u.completedTxnsCount || 0} txn${u.completedTxnsCount === 1 ? "" : "s"}</div>
                        </td>
                        <td><strong>${esc(formatDuration(u.totalTimeSpentSec))}</strong></td>
                        <td style="font-size:11.5px;">${esc(formatIst(u.lastLoginAt || u.lastActiveAt))}</td>
                      </tr>`
                    )
                    .join("")}
                </tbody>
              </table>
            </div>`
      }
    `;

    const sInput = document.getElementById("adminUserSearchInput");
    if (sInput) {
      sInput.addEventListener("input", (e) => {
        state.userSearch = e.target.value;
        renderUsersTab();
      });
    }
    const fGrp = document.getElementById("adminUserFilterGroup");
    if (fGrp) {
      fGrp.addEventListener("click", (e) => {
        const b = e.target.closest("[data-ufilt]");
        if (!b) return;
        state.userFilter = b.dataset.ufilt;
        renderUsersTab();
      });
    }
  }

  function renderLoginTrailsTab() {
    const el = document.getElementById("tab-trails");
    if (!el) return;
    const m = (state.telemetry && state.telemetry.metrics) || {};
    const trails = (state.telemetry && state.telemetry.uniqueLoginTrails) || [];

    el.innerHTML = `
      <div class="admin-kpi-row" style="margin-bottom:16px;">
        <div class="kpi-card">
          <div class="kpi-label">Unique Logged-In Users</div>
          <div class="kpi-value">${trails.length}</div>
          <div class="kpi-sub">${m.totalLogins || 0} cumulative logins</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Total Time Spent After Login</div>
          <div class="kpi-value" style="color:var(--primary);">${esc(formatDuration(m.totalTimeSpentSecAllUsers || 0))}</div>
          <div class="kpi-sub">Active foreground time across all users</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Avg Time / Unique User</div>
          <div class="kpi-value">${esc(formatDuration(m.avgTimeSpentPerUserSec || 0))}</div>
          <div class="kpi-sub">Cumulative engagement per shopper</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Avg Time / Login Session</div>
          <div class="kpi-value">${esc(formatDuration(m.avgTimePerLoginSec || 0))}</div>
          <div class="kpi-sub">Tracked via 30s active heartbeat</div>
        </div>
      </div>

      ${
        trails.length === 0
          ? `<div class="coss-card empty-cart"><div class="empty-emoji">⏱️</div><h4>No login trails recorded yet</h4><p>Each unique user's login count, latest login timestamp, and active post-login time spent appear here (deduplicated per user).</p></div>`
          : `<div class="admin-table-wrap">
              <table class="admin-table">
                <thead>
                  <tr>
                    <th>Unique User</th>
                    <th>Provider</th>
                    <th>Login Count</th>
                    <th>Latest Login (IST)</th>
                    <th>First Login (IST)</th>
                    <th>Total Time Spent</th>
                    <th>Last Session</th>
                    <th>Avg / Login</th>
                  </tr>
                </thead>
                <tbody>
                  ${trails
                    .map(
                      (t) => `<tr>
                        <td><strong>${esc(t.name)}</strong><div style="font-size:11.5px; color:var(--muted-foreground);">${esc(t.email)}</div></td>
                        <td><span class="rule-badge badge-green">${esc(String(t.provider || "email").toUpperCase())}</span></td>
                        <td><strong>${t.loginCount}</strong></td>
                        <td style="font-size:12px;"><strong>${esc(formatIst(t.latestLoginAt))}</strong></td>
                        <td style="font-size:11.5px; color:var(--muted-foreground);">${esc(formatIst(t.firstLoginAt))}</td>
                        <td><strong style="color:var(--primary);">${esc(formatDuration(t.totalTimeSpentSec))}</strong></td>
                        <td>${esc(formatDuration(t.lastSessionSec))}</td>
                        <td>${esc(formatDuration(t.avgTimePerLoginSec))}</td>
                      </tr>`
                    )
                    .join("")}
                </tbody>
              </table>
            </div>`
      }
    `;
  }

  function renderStatsTab() {
    const el = document.getElementById("tab-stats");
    if (!el) return;
    const m = (state.telemetry && state.telemetry.metrics) || {};
    const b = (state.telemetry && state.telemetry.breakdowns) || {};
    const ps = state.priceSync || {};

    const renderBarGroup = (title, mapObj, emptyText) => {
      const entries = Object.entries(mapObj || {}).filter(([, v]) => v > 0);
      const total = entries.reduce((s, [, v]) => s + v, 0) || 1;
      return `
        <div class="coss-card">
          <h4 style="font-size:14px; font-weight:800; margin-bottom:12px;">${title}</h4>
          ${
            entries.length === 0
              ? `<p style="font-size:12.5px; color:var(--muted-foreground);">${emptyText}</p>`
              : entries
                  .sort((a, b2) => b2[1] - a[1])
                  .map(([label, val]) => {
                    const pct = Math.round((val / total) * 100);
                    return `
                      <div style="margin-bottom:10px;">
                        <div style="display:flex; justify-content:space-between; font-size:12.5px; margin-bottom:4px;">
                          <strong>${esc(label)}</strong>
                          <span>${val} (${pct}%)</span>
                        </div>
                        <div class="sf-progress-track" style="height:8px;">
                          <div class="sf-progress-fill" style="width:${pct}%"></div>
                        </div>
                      </div>
                    `;
                  })
                  .join("")
          }
        </div>
      `;
    };

    const avgSavings = (
      PRODUCTS.reduce((s, p) => s + (p.undercut || 0), 0) / Math.max(1, PRODUCTS.length)
    ).toFixed(2);

    el.innerHTML = `
      <div class="admin-kpi-row" style="margin-bottom:16px;">
        <div class="kpi-card">
          <div class="kpi-label">Registered vs Guest</div>
          <div class="kpi-value">${m.registeredUsersCount || 0} / ${m.guestSessionsCount || 0}</div>
          <div class="kpi-sub">Total Unique Entries: ${m.uniqueUsersTotal || 0}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Pipeline Value (Done + Pending)</div>
          <div class="kpi-value">${SmartFee.formatINR((m.totalCompletedGmvINR || 0) + (m.totalPendingCartValueINR || 0))}</div>
          <div class="kpi-sub">Done ${SmartFee.formatINR(m.totalCompletedGmvINR || 0)} + Pending ${SmartFee.formatINR(m.totalPendingCartValueINR || 0)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Avg Savings / SKU</div>
          <div class="kpi-value" style="color:var(--primary);">₹${avgSavings}</div>
          <div class="kpi-sub">${PRODUCTS.length} SKUs · ${ps.dropsCount || 0} live price drops</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Positive Rating Share (4★–5★)</div>
          <div class="kpi-value">${m.positiveRatingPct ?? 100}%</div>
          <div class="kpi-sub">Avg ${m.avgRating ? `★ ${m.avgRating}` : "—"} across ${m.totalRatings || 0} reviews</div>
        </div>
      </div>

      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(280px, 1fr)); gap:16px;">
        ${renderBarGroup("🔐 Auth Provider Breakdown", b.providerMix, "No logins tracked yet.")}
        ${renderBarGroup("💳 Payment Method Breakdown", b.paymentMix, "No completed orders yet.")}
        ${renderBarGroup("🧺 Smart Fee Basket Tier Mix", b.smartFeeTierMix, "No completed orders yet.")}
      </div>
    `;
  }

  function renderRatingsTab() {
    const el = document.getElementById("tab-ratings");
    const list = state.ratings.recentReviews || [];
    if (list.length === 0) {
      el.innerHTML = `<div class="coss-card empty-cart"><div class="empty-emoji">★</div><h4>No customer ratings yet</h4><p>Optional ratings submitted from the storefront or post-order receipts appear here live.</p></div>`;
      return;
    }
    el.innerHTML = `
      <div class="admin-table-wrap">
        <table class="admin-table">
          <thead><tr><th>Customer</th><th>Stars</th><th>Highlight Tag</th><th>Comment</th><th>Order ID</th></tr></thead>
          <tbody>
            ${list
              .map(
                (r) => `<tr><td><strong>${esc(r.customerName)}</strong></td><td style="color:var(--accent-gold); font-weight:800;">${"★".repeat(r.stars)} (${r.stars}/5)</td><td>${r.tag ? `<span class="rule-badge badge-green">${esc(r.tag)}</span>` : "—"}</td><td style="white-space:normal; max-width:280px;">${esc(r.comment || "—")}</td><td>${esc(r.orderId || "Storefront")}</td></tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderCatalogAudit() {
    renderPriceSyncCard();
    const q = state.catalogQuery.trim().toLowerCase();
    const list = PRODUCTS.filter((p) => {
      if (state.catalogCategory !== "All" && p.category !== state.catalogCategory) return false;
      if (state.catalogCompetitor !== "All") {
        const hasComp = p.competitorPrices && p.competitorPrices[state.catalogCompetitor] !== undefined;
        if (!hasComp) return false;
      }
      const compKeys = p.competitorPrices ? Object.keys(p.competitorPrices).join(" ") : "";
      if (q && !`${p.name} ${p.brand} ${p.competitorName} ${compKeys} ${p.category}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const shown = list.slice(0, 100);
    const fmtCell = (p, name) => {
      const val = p.competitorPrices && p.competitorPrices[name];
      if (!val) return `<span style="color:var(--subtle-ink);">—</span>`;
      const isLowestRival = p.competitorName === name;
      return isLowestRival
        ? `<strong style="color:var(--accent-gold-text);">${SmartFee.formatINR(val)}</strong>`
        : `${SmartFee.formatINR(val)}`;
    };
    document.getElementById("adminCatalogTable").innerHTML = `
      <p style="font-size:12px; color:var(--muted-foreground); margin-bottom:8px;">Showing ${shown.length} of ${list.length} matching SKUs (every SKU strictly ₹1–₹10 lower than Zepto, Swiggy Instamart, Amazon Fresh, Blinkit, JioMart, BigBasket &amp; Country Delight).</p>
      <div class="admin-table-wrap">
        <table class="admin-table">
          <thead>
            <tr>
              <th>SKU</th>
              <th>Namma Grocery</th>
              <th>Beat By</th>
              <th>JioMart</th>
              <th>BigBasket</th>
              <th>Country Delight</th>
              <th>Zepto</th>
              <th>Instamart</th>
              <th>Amazon Fresh</th>
              <th>Blinkit</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            ${shown
              .map(
                (p) => `<tr>
                  <td><strong>${esc(p.name)}</strong> <span style="color:var(--subtle-ink);">(${esc(p.weight)})</span></td>
                  <td><strong style="color:var(--primary);">${SmartFee.formatINR(p.price)}</strong></td>
                  <td><span class="rule-badge badge-green">↓ ₹${p.undercut} vs ${esc(p.competitorName)}</span></td>
                  <td>${fmtCell(p, "JioMart")}</td>
                  <td>${fmtCell(p, "BigBasket")}</td>
                  <td>${fmtCell(p, "Country Delight")}</td>
                  <td>${fmtCell(p, "Zepto")}</td>
                  <td>${fmtCell(p, "Swiggy Instamart")}</td>
                  <td>${fmtCell(p, "Amazon Fresh")}</td>
                  <td>${fmtCell(p, "Blinkit")}</td>
                  <td>${p.inStock ? `<span style="color:var(--primary); font-weight:700;">In Stock</span>` : `<span style="color:var(--destructive); font-weight:700;">OOS</span>`}</td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderAdminSimulator() {
    const res = SmartFee.simulateMarginImpact(state.sim);
    document.getElementById("admSmallVal").textContent = SmartFee.formatINR(state.sim.smallCutoff);
    document.getElementById("admFreeVal").textContent = SmartFee.formatINR(state.sim.freeDeliveryCutoff);
    document.getElementById("admLiftVal").textContent = `${state.sim.nudgeLiftPct}%`;
    document.getElementById("admSimKpis").innerHTML = `
      <div class="kpi-card"><div class="kpi-label">Projected AOV</div><div class="kpi-value">${SmartFee.formatINR(res.projectedAov)}</div><div class="kpi-sub">+${SmartFee.formatINR(res.aovDelta)} vs baseline</div></div>
      <div class="kpi-card"><div class="kpi-label">Net Contribution / Order</div><div class="kpi-value" style="color:${res.marginHealthy ? "var(--primary)" : "var(--destructive)"}">₹${res.netContribution}</div><div class="kpi-sub">${res.marginHealthy ? "✓ Healthy margin" : "⚠ Tighten cutoff"}</div></div>
      <div class="kpi-card"><div class="kpi-label">Conversion Lift (&lt;₹199)</div><div class="kpi-value">+${res.conversionLiftPct}%</div><div class="kpi-sub">${res.upgradedPct}% baskets upgraded</div></div>
      <div class="kpi-card"><div class="kpi-label">Avg Fee vs Delivery Cost</div><div class="kpi-value">₹${res.avgFeeRevenue}</div><div class="kpi-sub">vs ₹${res.deliveryCost} fulfillment</div></div>
    `;
  }

  function renderRiderTab() {
    const el = document.getElementById("tab-rider");
    if (!el) return;
    const ro = state.riderOverview;
    if (!ro) {
      el.innerHTML = `<div class="coss-card" style="padding:18px;">Loading today's backend-generated Rider Passcode &amp; live deliveries...</div>`;
      return;
    }
    const allOrders = ro.paidOrders || [];
    const ledgers = ro.riderLedgers || [];
    const todayKey = ro.dateIst || new Date().toISOString().slice(0, 10);
    const fmt = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
    const stagesMeta = ro.stagesMeta || [
      { id: "going_to_shop", short: "Going to Shop" },
      { id: "picking_items", short: "Picking Items" },
      { id: "on_way_deliver", short: "On Way" },
      { id: "reached_address", short: "Reached" },
      { id: "delivered", short: "Delivered" },
    ];

    el.innerHTML = `
      <div class="coss-card" style="padding:18px; margin-bottom:16px; display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:12px;">
        <div>
          <span class="rule-badge badge-emerald">AUTO-GENERATED DAILY (IST)</span>
          <h3 style="font-size:17px; font-weight:800; margin-top:6px;">Today's Rider Passcode (${esc(todayKey)})</h3>
          <p style="font-size:12.5px; color:var(--muted-foreground); margin-top:2px;">
            Share this code with verified riders. Riders must complete <strong>Google Sign-In + Today's Passcode</strong> on <a href="/rider" target="_blank" style="color:var(--primary); font-weight:700;">/rider ↗</a>.
          </p>
        </div>
        <div style="display:flex; align-items:center; gap:10px;">
          <code id="admDailyRiderCode" style="font-size:24px; font-weight:900; letter-spacing:2px; padding:8px 16px; border-radius:10px; background:#ECFDF5; border:1.5px solid #16A34A; color:#15803D;">${esc(ro.dailyPasscode || "—")}</code>
          <button type="button" class="btn-outline-sm" id="copyRiderCodeBtn">📋 Copy</button>
        </div>
      </div>

      <div class="coss-card" style="padding:18px; margin-bottom:16px;">
        <h3 style="font-size:16px; font-weight:800; margin-bottom:10px;">📊 Rider Daily &amp; Lifetime Delivery Ledger (DB Ops Metrics · ₹${ro.payoutPerDelivery || 30}/Trip)</h3>
        ${
          ledgers.length === 0
            ? `<p style="font-size:13px; color:var(--muted-foreground);">No completed deliveries recorded yet. Completed trips (Prepaid + COD cash-in-hand + ₹30 payout) will accumulate here automatically.</p>`
            : `<div class="admin-table-wrap"><table class="admin-table">
                <thead><tr><th>Rider</th><th>Today Trips</th><th>Today Delivered ₹</th><th>Today COD Cash-in-Hand</th><th>Today Payout</th><th>Lifetime Trips</th><th>Lifetime Value ₹</th><th>Lifetime Payout</th></tr></thead>
                <tbody>
                  ${ledgers
                    .map((l) => {
                      const d = (l.daily && l.daily[todayKey]) || { trips: 0, totalOrderAmount: 0, codAmount: 0, payoutEarned: 0 };
                      const lt = l.lifetime || { trips: 0, totalOrderAmount: 0, codAmount: 0, payoutEarned: 0 };
                      return `<tr>
                        <td><strong>${esc(l.riderName || l.riderEmail)}</strong><br/><span style="font-size:11px; color:var(--muted-foreground);">${esc(l.riderEmail)}</span></td>
                        <td><strong>${d.trips || 0}</strong></td>
                        <td>${fmt(d.totalOrderAmount)}</td>
                        <td style="color:#B45309; font-weight:700;">${fmt(d.codAmount)}</td>
                        <td style="color:#15803D; font-weight:700;">${fmt(d.payoutEarned)}</td>
                        <td><strong>${lt.trips || 0}</strong></td>
                        <td>${fmt(lt.totalOrderAmount)}</td>
                        <td style="color:#15803D; font-weight:800;">${fmt(lt.payoutEarned)}</td>
                      </tr>`;
                    })
                    .join("")}
                </tbody>
              </table></div>`
        }
      </div>

      <div class="coss-card" style="padding:18px;">
        <h3 style="font-size:16px; font-weight:800; margin-bottom:10px;">Live Orders (Paid &amp; COD) — 5-Stage Rider Tracking (${allOrders.length})</h3>
        ${
          allOrders.length === 0
            ? `<p style="font-size:13px; color:var(--muted-foreground);">No customer orders yet. Completed Razorpay &amp; COD orders persist here &amp; on /rider until Delivered or deleted by Admin.</p>`
            : `<div class="admin-table-wrap"><table class="admin-table">
                <thead><tr><th>Order ID</th><th>Customer, Mode &amp; Total</th><th>Assigned Rider</th><th>5-Stage Progress</th><th>Status &amp; Action</th></tr></thead>
                <tbody>
                  ${allOrders
                    .map((o) => {
                      const trk = o.deliveryTracking || {};
                      const st = trk.stages || {};
                      const isCod = String(o.paymentMode || o.paymentStatus || "").toUpperCase() === "COD";
                      const amt = Number(o.grandTotal || (o.breakdown && o.breakdown.grandTotal) || 0);
                      const pills = stagesMeta
                        .map((s) => {
                          const done = Boolean(st[s.id] && st[s.id].done);
                          return `<span style="display:inline-block; margin:2px; font-size:10.5px; font-weight:700; padding:2px 7px; border-radius:99px; border:1px solid ${done ? "#16A34A" : "var(--border)"}; background:${done ? "#DCFCE7" : "#FFFFFF"}; color:${done ? "#15803D" : "var(--muted-foreground)"};">${done ? "✓ " : ""}${esc(s.short || s.label)}</span>`;
                        })
                        .join("");
                      return `<tr>
                        <td><strong>${esc(o.orderId)}</strong><br/><span style="font-size:11px; color:var(--muted-foreground);">${esc(o.placedAt || "")}</span></td>
                        <td><strong>${esc(o.customerName || "Customer")}</strong><br/><span style="font-size:11.5px; color:var(--primary); font-weight:700;">₹${amt}</span> ${isCod ? `<span class="rule-badge badge-gold" style="font-size:10px;">COD</span>` : `<span class="rule-badge badge-emerald" style="font-size:10px;">PAID</span>`}</td>
                        <td>${trk.claimedByName ? `<strong>${esc(trk.claimedByName)}</strong><br/><span style="font-size:11px; color:var(--muted-foreground);">${esc(trk.claimedByEmail)}</span>` : `<span style="color:var(--muted-foreground);">Unassigned</span>`}</td>
                        <td>${pills}</td>
                        <td style="white-space:nowrap;">
                          ${trk.isDelivered ? `<span class="rule-badge badge-emerald">Delivered ✅</span>` : `<span class="rule-badge badge-gold">${Number(trk.completedCount || 0)}/5 Active</span>`}
                          <button type="button" class="btn-outline-sm adm-del-order-btn" data-order-id="${esc(o.orderId)}" style="color:var(--destructive); margin-left:6px;">🗑️ Delete</button>
                        </td>
                      </tr>`;
                    })
                    .join("")}
                </tbody>
              </table></div>`
        }
      </div>
    `;

    const copyBtn = document.getElementById("copyRiderCodeBtn");
    if (copyBtn) {
      copyBtn.addEventListener("click", () => {
        navigator.clipboard?.writeText(ro.dailyPasscode || "");
        copyBtn.textContent = "✓ Copied";
        setTimeout(() => { copyBtn.textContent = "📋 Copy"; }, 1800);
      });
    }

    el.querySelectorAll(".adm-del-order-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const oid = btn.dataset.orderId;
        if (!confirm(`Permanently delete order ${oid} from Admin & Rider screens?`)) return;
        btn.disabled = true;
        try {
          await fetch("/api/rider", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "admin_delete_order", passcode: state.passcode, orderId: oid }),
          });
          await loadAdminData();
        } catch {
          btn.disabled = false;
        }
      });
    });
  }

  function renderInventoryTab() {
    const el = document.getElementById("tab-inventory");
    if (!el) return;
    const inv = state.inventoryOverview;
    if (!inv) {
      el.innerHTML = `<div class="coss-card" style="padding:18px;">Loading partner shops &amp; shopkeeper inventory...</div>`;
      return;
    }
    const shops = inv.shops || [];
    const items = inv.items || [];
    const ov = inv.overallSummary || { totalSkus: 0, totalQty: 0, totalValue: 0 };

    el.innerHTML = `
      <div class="admin-kpi-row" style="margin-bottom:16px;">
        <div class="coss-card" style="padding:14px;"><span style="font-size:11.5px; color:var(--muted-foreground); font-weight:700;">TIED-UP PARTNER SHOPS</span><strong style="display:block; font-size:24px; margin-top:4px;">${shops.length}</strong></div>
        <div class="coss-card" style="padding:14px;"><span style="font-size:11.5px; color:var(--muted-foreground); font-weight:700;">UPLOADED SKUs (ALL SHOPS)</span><strong style="display:block; font-size:24px; margin-top:4px;">${ov.totalSkus}</strong></div>
        <div class="coss-card" style="padding:14px;"><span style="font-size:11.5px; color:var(--muted-foreground); font-weight:700;">TOTAL UNITS UPLOADED</span><strong style="display:block; font-size:24px; margin-top:4px;">${Number(ov.totalQty || 0).toLocaleString("en-IN")}</strong></div>
        <div class="coss-card" style="padding:14px;"><span style="font-size:11.5px; color:var(--muted-foreground); font-weight:700;">TOTAL INVENTORY VALUE</span><strong style="display:block; font-size:24px; margin-top:4px; color:var(--primary);">₹${Number(ov.totalValue || 0).toLocaleString("en-IN")}</strong></div>
      </div>

      <div class="coss-card" style="padding:18px; margin-bottom:16px;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
          <h3 style="font-size:16px; font-weight:800;">Onboard New Partner Shop (Generates Unique Passcode Once)</h3>
          <a href="/inventory" target="_blank" class="btn-outline-sm" style="text-decoration:none;">Open /inventory Portal ↗</a>
        </div>
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(170px, 1fr)); gap:10px; align-items:end;">
          <label class="sim-field"><span>Shop Name *</span><input type="text" id="newShopNameInput" class="coss-input" placeholder="e.g. Jayanagar Super Mart" /></label>
          <label class="sim-field"><span>Owner Name</span><input type="text" id="newShopOwnerInput" class="coss-input" placeholder="e.g. Mahesh Rao" /></label>
          <label class="sim-field"><span>Bengaluru Area</span><input type="text" id="newShopAreaInput" class="coss-input" placeholder="e.g. Jayanagar 4th Block" /></label>
          <label class="sim-field"><span>Phone</span><input type="text" id="newShopPhoneInput" class="coss-input" placeholder="+91..." /></label>
          <button type="button" class="btn-primary" id="createPartnerShopBtn" style="height:42px;">+ Generate Shop Passcode</button>
        </div>
        <div id="createShopMsg" style="font-size:12.5px; font-weight:700; margin-top:8px;" hidden></div>
      </div>

      <div class="coss-card" style="padding:18px; margin-bottom:16px;">
        <h3 style="font-size:16px; font-weight:800; margin-bottom:10px;">Partner Shops &amp; One-Time Passcodes (${shops.length})</h3>
        <div class="admin-table-wrap"><table class="admin-table">
          <thead><tr><th>Shop Name</th><th>Owner &amp; Area</th><th>Unique Shop Passcode</th><th>SKUs</th><th>Total Qty</th><th>Total Value (₹)</th></tr></thead>
          <tbody>
            ${shops
              .map(
                (s) => `<tr>
                  <td><strong>${esc(s.shopName)}</strong></td>
                  <td>${esc(s.ownerName || "—")}<br/><span style="font-size:11.5px; color:var(--muted-foreground);">${esc(s.area || "")}</span></td>
                  <td><code style="font-weight:800; color:#15803D; background:#ECFDF5; padding:4px 9px; border-radius:7px; border:1px solid #86EFAC;">${esc(s.passcode)}</code></td>
                  <td>${(s.summary && s.summary.totalSkus) || 0}</td>
                  <td>${Number((s.summary && s.summary.totalQty) || 0).toLocaleString("en-IN")}</td>
                  <td><strong style="color:var(--primary);">₹${Number((s.summary && s.summary.totalValue) || 0).toLocaleString("en-IN")}</strong></td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table></div>
      </div>

      <div class="coss-card" style="padding:18px;">
        <h3 style="font-size:16px; font-weight:800; margin-bottom:10px;">All Shopkeeper Uploaded Inventory (${items.length} items — Review Before Publishing)</h3>
        <div class="admin-table-wrap"><table class="admin-table">
          <thead><tr><th>Shop</th><th>Item Name</th><th>Category</th><th>Unit</th><th>Qty</th><th>Price/Unit</th><th>Total Price</th></tr></thead>
          <tbody>
            ${items
              .map(
                (it) => `<tr>
                  <td><strong>${esc(it.shopName || it.shopId)}</strong></td>
                  <td>${esc(it.name)}</td>
                  <td><span class="rule-badge badge-green">${esc(it.category)}</span></td>
                  <td>${esc(it.unit)}</td>
                  <td><strong>${Number(it.qty || 0)}</strong></td>
                  <td>₹${Number(it.pricePerUnit || 0).toLocaleString("en-IN")}</td>
                  <td><strong style="color:var(--primary);">₹${Number(it.totalPrice || 0).toLocaleString("en-IN")}</strong></td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table></div>
      </div>
    `;

    const createBtn = document.getElementById("createPartnerShopBtn");
    if (createBtn) {
      createBtn.addEventListener("click", async () => {
        const msgEl = document.getElementById("createShopMsg");
        const shopName = (document.getElementById("newShopNameInput").value || "").trim();
        if (!shopName) {
          msgEl.hidden = false;
          msgEl.style.color = "var(--destructive)";
          msgEl.textContent = "Please enter a Shop Name.";
          return;
        }
        createBtn.disabled = true;
        try {
          const res = await fetch("/api/inventory", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "admin_create_shop",
              passcode: state.passcode,
              shopName,
              ownerName: (document.getElementById("newShopOwnerInput").value || "").trim(),
              area: (document.getElementById("newShopAreaInput").value || "Bengaluru").trim(),
              phone: (document.getElementById("newShopPhoneInput").value || "").trim(),
            }),
          });
          const data = await res.json();
          if (res.ok && data.ok && data.shop) {
            msgEl.hidden = false;
            msgEl.style.color = "var(--primary)";
            msgEl.textContent = `✓ Created "${data.shop.shopName}" with permanent passcode: ${data.shop.passcode}`;
            await loadAdminData();
          } else {
            msgEl.hidden = false;
            msgEl.style.color = "var(--destructive)";
            msgEl.textContent = data.error || "Could not create shop.";
          }
        } catch {
          msgEl.hidden = false;
          msgEl.style.color = "var(--destructive)";
          msgEl.textContent = "Network error creating shop.";
        } finally {
          createBtn.disabled = false;
        }
      });
    }
  }

  function defaultSkuWarehouseQty(skuId) {
    let h = 0;
    const s = String(skuId || "");
    for (let i = 0; i < s.length; i++) {
      h = (Math.imul(h, 31) + s.charCodeAt(i)) >>> 0;
    }
    return 14 + (h % 82);
  }

  function renderSkuHealthTab() {
    const el = document.getElementById("tab-skuhealth");
    if (!el) return;
    const inv = state.inventoryOverview || {};
    const overrides = inv.skuOverrides || {};
    const supBySku = inv.supplierBySku || {};
    const segHealth = inv.segmentHealth || [];
    const dateIst = inv.dateIst || new Date().toISOString().slice(0, 10);

    const rows = PRODUCTS.map((p) => {
      const wh = overrides[p.id] !== undefined ? Number(overrides[p.id]) : defaultSkuWarehouseQty(p.id);
      const sup = supBySku[p.id] !== undefined ? Number(supBySku[p.id]) : 0;
      const total = Math.max(0, wh) + Math.max(0, sup);
      let band = "good";
      if (total < 10) band = "hidden";
      else if (total <= 25) band = "risky";
      else if (total > 60) band = "excellent";
      return { id: p.id, name: p.name, category: p.category, weight: p.weight, wh, sup, total, band, visibleOnUi: total >= 10 };
    });

    const hiddenTotal = rows.filter((r) => r.band === "hidden").length;
    const riskyTotal = rows.filter((r) => r.band === "risky" || r.band === "hidden").length;
    const goodTotal = rows.filter((r) => r.band === "good").length;
    const excTotal = rows.filter((r) => r.band === "excellent").length;

    const q = (state.skuHealthQuery || "").trim().toLowerCase();
    const filtered = rows.filter((r) => {
      if (state.skuHealthSegment !== "All" && r.category !== state.skuHealthSegment) return false;
      if (state.skuHealthBand === "hidden" && r.band !== "hidden") return false;
      if (state.skuHealthBand === "risky" && r.band !== "risky" && r.band !== "hidden") return false;
      if (state.skuHealthBand === "good" && r.band !== "good") return false;
      if (state.skuHealthBand === "excellent" && r.band !== "excellent") return false;
      if (q && !r.name.toLowerCase().includes(q) && !r.id.toLowerCase().includes(q)) return false;
      return true;
    });

    const segBadge = (st) =>
      st === "risky"
        ? `<span style="font-size:11px; font-weight:800; padding:3px 9px; border-radius:99px; background:#FEF2F2; border:1px solid #FECACA; color:#B91C1C;">🔴 Risky Stock</span>`
        : st === "excellent"
        ? `<span style="font-size:11px; font-weight:800; padding:3px 9px; border-radius:99px; background:#ECFDF5; border:1px solid #86EFAC; color:#15803D;">🟢 Excellent Stock</span>`
        : `<span style="font-size:11px; font-weight:800; padding:3px 9px; border-radius:99px; background:#FFFBEB; border:1px solid #FDE68A; color:#B45309;">🟡 Good Stock</span>`;

    const rowBandBadge = (b) => {
      if (b === "hidden") return `<span style="font-size:11px; font-weight:800; padding:2px 8px; border-radius:99px; background:#FEE2E2; color:#B91C1C;">🚫 Hidden (&lt;10)</span>`;
      if (b === "risky") return `<span style="font-size:11px; font-weight:800; padding:2px 8px; border-radius:99px; background:#FEF2F2; color:#DC2626;">🔴 Risky (10–25)</span>`;
      if (b === "excellent") return `<span style="font-size:11px; font-weight:800; padding:2px 8px; border-radius:99px; background:#DCFCE7; color:#15803D;">🟢 Excellent (&gt;60)</span>`;
      return `<span style="font-size:11px; font-weight:800; padding:2px 8px; border-radius:99px; background:#FEF3C7; color:#B45309;">🟡 Good (26–60)</span>`;
    };

    el.innerHTML = `
      <div class="admin-kpi-row" style="margin-bottom:16px;">
        <div class="coss-card" style="padding:14px;"><span style="font-size:11.5px; color:var(--muted-foreground); font-weight:700;">TOTAL TRACKED SKUs</span><strong style="display:block; font-size:24px; margin-top:4px;">${rows.length}</strong><span style="font-size:11px; color:var(--muted-foreground);">Daily snapshot: ${esc(dateIst)}</span></div>
        <div class="coss-card" style="padding:14px; border-color:#FECACA; background:#FEF2F2;"><span style="font-size:11.5px; color:#B91C1C; font-weight:700;">🔴 RISKY / HIDDEN (&lt;10)</span><strong style="display:block; font-size:24px; margin-top:4px; color:#B91C1C;">${riskyTotal} <span style="font-size:13px;">(${hiddenTotal} hidden)</span></strong></div>
        <div class="coss-card" style="padding:14px; border-color:#FDE68A; background:#FFFBEB;"><span style="font-size:11.5px; color:#92400E; font-weight:700;">🟡 GOOD STOCK (26–60)</span><strong style="display:block; font-size:24px; margin-top:4px; color:#B45309;">${goodTotal}</strong></div>
        <div class="coss-card" style="padding:14px; border-color:#86EFAC; background:#ECFDF5;"><span style="font-size:11.5px; color:#166534; font-weight:700;">🟢 EXCELLENT (&gt;60)</span><strong style="display:block; font-size:24px; margin-top:4px; color:#15803D;">${excTotal}</strong></div>
      </div>

      <div class="coss-card" style="padding:18px; margin-bottom:16px;">
        <h3 style="font-size:16px; font-weight:800; margin-bottom:10px;">📊 Daily Segment-Wise Stock Health (${esc(dateIst)} IST)</h3>
        <div class="admin-table-wrap"><table class="admin-table">
          <thead><tr><th>Segment / Category</th><th>Daily Health</th><th>SKUs</th><th>Hidden (&lt;10)</th><th>🔴 Risky</th><th>🟡 Good</th><th>🟢 Excellent</th><th>Warehouse Qty</th><th>Supplier Uploaded</th><th>Total Available</th></tr></thead>
          <tbody>
            ${segHealth
              .map(
                (s) => `<tr>
                  <td><strong>${esc(s.segment)}</strong></td>
                  <td>${segBadge(s.status)}</td>
                  <td>${s.totalSkus}</td>
                  <td style="color:${s.hiddenCount ? "#B91C1C" : "var(--muted-foreground)"}; font-weight:700;">${s.hiddenCount}</td>
                  <td style="color:#DC2626; font-weight:700;">${s.riskyCount}</td>
                  <td style="color:#B45309; font-weight:700;">${s.goodCount}</td>
                  <td style="color:#15803D; font-weight:700;">${s.excellentCount}</td>
                  <td>${Number(s.warehouseQty || 0).toLocaleString("en-IN")}</td>
                  <td style="color:var(--primary); font-weight:700;">+${Number(s.supplierQty || 0).toLocaleString("en-IN")}</td>
                  <td><strong>${Number(s.totalAvailableQty || 0).toLocaleString("en-IN")}</strong></td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table></div>
      </div>

      <div class="coss-card" style="padding:18px;">
        <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:10px; margin-bottom:12px;">
          <div>
            <h3 style="font-size:16px; font-weight:800;">📦 Master SKU Inventory (${filtered.length} matching · showing top 100)</h3>
            <p style="font-size:12px; color:var(--muted-foreground);">Any SKU with Total Available Qty &lt; 10 is automatically hidden from customers on web &amp; mobile app.</p>
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <input type="search" id="admSkuHealthSearch" class="coss-input" placeholder="Search SKU ID or product..." value="${esc(state.skuHealthQuery)}" style="max-width:210px;" />
            <select id="admSkuHealthSeg" class="coss-select">
              <option value="All">All 11 Segments</option>
              ${CATEGORIES.map((c) => `<option value="${esc(c.name)}" ${state.skuHealthSegment === c.name ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
            </select>
            <select id="admSkuHealthBand" class="coss-select">
              <option value="All" ${state.skuHealthBand === "All" ? "selected" : ""}>All Health Bands</option>
              <option value="hidden" ${state.skuHealthBand === "hidden" ? "selected" : ""}>🚫 Hidden (&lt;10)</option>
              <option value="risky" ${state.skuHealthBand === "risky" ? "selected" : ""}>🔴 Risky (&le;25)</option>
              <option value="good" ${state.skuHealthBand === "good" ? "selected" : ""}>🟡 Good (26–60)</option>
              <option value="excellent" ${state.skuHealthBand === "excellent" ? "selected" : ""}>🟢 Excellent (&gt;60)</option>
            </select>
          </div>
        </div>
        <div class="admin-table-wrap"><table class="admin-table">
          <thead><tr><th>SKU ID</th><th>Product</th><th>Segment</th><th>Warehouse Qty</th><th>Supplier Uploaded</th><th>Total Available</th><th>Customer UI</th><th>Stock Health</th><th>Update Warehouse Qty</th></tr></thead>
          <tbody>
            ${filtered
              .slice(0, 100)
              .map(
                (r) => `<tr>
                  <td><code>${esc(r.id)}</code></td>
                  <td><strong>${esc(r.name)}</strong><br/><span style="font-size:11px; color:var(--muted-foreground);">${esc(r.weight)}</span></td>
                  <td>${esc(r.category)}</td>
                  <td><strong>${r.wh}</strong></td>
                  <td style="color:var(--primary); font-weight:700;">${r.sup > 0 ? `+${r.sup}` : "0"}</td>
                  <td><strong style="font-size:14px;">${r.total}</strong></td>
                  <td>${r.visibleOnUi ? `<span class="rule-badge badge-emerald">Visible</span>` : `<span style="font-size:11px; font-weight:800; color:#B91C1C;">Hidden (&lt;10)</span>`}</td>
                  <td>${rowBandBadge(r.band)}</td>
                  <td style="white-space:nowrap;">
                    <input type="number" min="0" step="1" class="coss-input adm-sku-qty-inp" data-sku="${esc(r.id)}" value="${r.wh}" style="width:74px; display:inline-block; padding:5px 8px;" />
                    <button type="button" class="btn-outline-sm adm-sku-save-btn" data-sku="${esc(r.id)}">Save</button>
                  </td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table></div>
      </div>
    `;

    const sInp = document.getElementById("admSkuHealthSearch");
    if (sInp) {
      sInp.addEventListener("input", (e) => { state.skuHealthQuery = e.target.value; renderSkuHealthTab(); });
    }
    const segSel = document.getElementById("admSkuHealthSeg");
    if (segSel) {
      segSel.addEventListener("change", (e) => { state.skuHealthSegment = e.target.value; renderSkuHealthTab(); });
    }
    const bandSel = document.getElementById("admSkuHealthBand");
    if (bandSel) {
      bandSel.addEventListener("change", (e) => { state.skuHealthBand = e.target.value; renderSkuHealthTab(); });
    }
    el.querySelectorAll(".adm-sku-save-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const skuId = btn.dataset.sku;
        const inp = el.querySelector(`.adm-sku-qty-inp[data-sku="${skuId}"]`);
        const newQty = Math.max(0, Number(inp ? inp.value : 0));
        btn.disabled = true;
        btn.textContent = "...";
        try {
          const res = await fetch("/api/inventory", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "admin_set_sku_stock", passcode: state.passcode, skuId, warehouseQty: newQty }),
          });
          const data = await res.json();
          if (res.ok && data.ok && state.inventoryOverview) {
            state.inventoryOverview.skuOverrides = data.skuOverrides || {};
            state.inventoryOverview.segmentHealth = data.segmentHealth || [];
            renderSkuHealthTab();
          }
        } catch {
          btn.disabled = false;
          btn.textContent = "Save";
        }
      });
    });
  }

  function renderDashboard() {
    renderKpis();
    renderUsersTab();
    renderLoginTrailsTab();
    renderStatsTab();
    renderOrdersTab();
    renderRiderTab();
    renderInventoryTab();
    renderSkuHealthTab();
    renderRatingsTab();
    renderCatalogAudit();
    renderAdminSimulator();
    // Restore persisted active tab visually
    document.querySelectorAll("#adminTabs [data-atab]").forEach((b) => b.classList.toggle("active", b.dataset.atab === state.activeTab));
    ["users", "trails", "stats", "orders", "rider", "inventory", "skuhealth", "ratings", "catalog", "simulator"].forEach((t) => {
      const sec = document.getElementById(`tab-${t}`);
      if (sec) sec.hidden = t !== state.activeTab;
    });
  }

  function showDashboard() {
    const inp = document.getElementById("adminPasscodeInput");
    if (inp) inp.value = "";
    const gate = document.getElementById("adminLoginGate");
    if (gate) gate.hidden = true;
    const sub = document.getElementById("adminHeaderSub");
    if (sub) sub.textContent = "Operations · Smart Fee Console";
    document.getElementById("adminDashboard").hidden = false;
    document.getElementById("adminRefreshBtn").hidden = false;
    document.getElementById("adminLogoutBtn").hidden = false;
    loadAdminData();
  }

  // Init category & competitor dropdowns
  const catSel = document.getElementById("adminCatalogCategory");
  catSel.innerHTML =
    `<option value="All">All 11 Categories (${PRODUCTS.length} SKUs)</option>` +
    CATEGORIES.map((c) => {
      const cnt = PRODUCTS.filter((p) => p.category === c.name).length;
      return `<option value="${esc(c.name)}">${esc(c.name)} (${cnt} SKUs)</option>`;
    }).join("");

  const compSel = document.getElementById("adminCatalogCompetitor");
  if (compSel) {
    compSel.innerHTML =
      `<option value="All">All 7 Competitors</option>` +
      ALL_COMPETITORS.map((name) => {
        const cnt = PRODUCTS.filter((p) => p.competitorPrices && p.competitorPrices[name] !== undefined).length;
        return `<option value="${esc(name)}">${esc(name)} (${cnt} SKUs)</option>`;
      }).join("");
    compSel.addEventListener("change", (e) => {
      state.catalogCompetitor = e.target.value;
      renderCatalogAudit();
    });
  }

  // Events
  document.getElementById("adminLoginBtn").addEventListener("click", async () => {
    const code = document.getElementById("adminPasscodeInput").value.trim();
    const errEl = document.getElementById("adminLoginError");
    const ok = await verifyAdminPasscode(code);
    if (!ok) {
      errEl.hidden = false;
      errEl.textContent = "Invalid Admin Passcode. Please try again.";
      return;
    }
    errEl.hidden = true;
    state.passcode = code;
    localStorage.setItem(ADMIN_SESSION_KEY, code);
    sessionStorage.setItem(ADMIN_SESSION_KEY, code);
    showDashboard();
  });

  document.getElementById("adminPasscodeInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") document.getElementById("adminLoginBtn").click();
  });

  document.getElementById("adminLogoutBtn").addEventListener("click", () => {
    localStorage.removeItem(ADMIN_SESSION_KEY);
    localStorage.removeItem(ADMIN_TAB_KEY);
    sessionStorage.removeItem(ADMIN_SESSION_KEY);
    state.passcode = "";
    state.activeTab = "users";
    const inp = document.getElementById("adminPasscodeInput");
    if (inp) inp.value = "";
    const sub = document.getElementById("adminHeaderSub");
    if (sub) sub.textContent = "Restricted Portal";
    document.getElementById("adminDashboard").hidden = true;
    document.getElementById("adminLoginGate").hidden = false;
    document.getElementById("adminRefreshBtn").hidden = true;
    document.getElementById("adminLogoutBtn").hidden = true;
  });

  document.getElementById("adminRefreshBtn").addEventListener("click", loadAdminData);

  document.getElementById("adminTabs").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-atab]");
    if (!btn) return;
    state.activeTab = btn.dataset.atab;
    localStorage.setItem(ADMIN_TAB_KEY, state.activeTab);
    document.querySelectorAll("#adminTabs [data-atab]").forEach((b) => b.classList.toggle("active", b === btn));
    ["users", "trails", "stats", "orders", "rider", "inventory", "skuhealth", "ratings", "catalog", "simulator"].forEach((t) => {
      const sec = document.getElementById(`tab-${t}`);
      if (sec) sec.hidden = t !== state.activeTab;
    });
  });

  document.getElementById("adminCatalogSearch").addEventListener("input", (e) => {
    state.catalogQuery = e.target.value;
    renderCatalogAudit();
  });
  catSel.addEventListener("change", (e) => {
    state.catalogCategory = e.target.value;
    renderCatalogAudit();
  });

  document.getElementById("admStoreFormatGroup").addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    state.sim.storeFormat = btn.dataset.format;
    document.querySelectorAll("#admStoreFormatGroup .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
    renderAdminSimulator();
  });
  document.getElementById("admCityTierGroup").addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    state.sim.cityTier = btn.dataset.tier;
    document.querySelectorAll("#admCityTierGroup .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
    renderAdminSimulator();
  });
  document.getElementById("admSmallRange").addEventListener("input", (e) => { state.sim.smallCutoff = Number(e.target.value); renderAdminSimulator(); });
  document.getElementById("admFreeRange").addEventListener("input", (e) => { state.sim.freeDeliveryCutoff = Number(e.target.value); renderAdminSimulator(); });
  document.getElementById("admLiftRange").addEventListener("input", (e) => { state.sim.nudgeLiftPct = Number(e.target.value); renderAdminSimulator(); });

  // Auto-open if already authenticated in this session
  if (state.passcode) {
    verifyAdminPasscode(state.passcode).then((ok) => {
      if (ok) showDashboard();
    });
  }
})();
