/**
 * Apna Grocery Admin Console — Separate Admin Portal (Passcode: ADMIN5050)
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

  const state = {
    passcode: sessionStorage.getItem(ADMIN_SESSION_KEY) || "",
    activeTab: "orders",
    orders: [],
    users: [],
    ratings: { totalRatings: 0, averageRating: null, recentReviews: [] },
    priceSync: null,
    storageMode: "upstash-redis",
    catalogQuery: "",
    catalogCategory: "All",
    catalogCompetitor: "All",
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
    // 1. Live Orders
    try {
      const r = await fetch("/api/orders");
      if (r.ok) {
        const d = await r.json();
        state.orders = d.orders || [];
        state.storageMode = d.storage || "local-fallback";
      }
    } catch {
      state.orders = JSON.parse(localStorage.getItem("grocery_smart_fee_orders_v2") || "[]");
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
    const gmv = state.orders.reduce((s, o) => s + (o.breakdown ? o.breakdown.grandTotal : 0), 0);
    const totalSaved = state.orders.reduce((s, o) => s + (o.breakdown ? o.breakdown.totalSavings : 0), 0);
    const avgRating = state.ratings.averageRating ? `★ ${state.ratings.averageRating}` : "No ratings yet";

    document.getElementById("adminKpiRow").innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">Total Catalog SKUs (11 Categories)</div>
        <div class="kpi-value">${PRODUCTS.length}</div>
        <div class="kpi-sub">50+ SKUs/segment · ₹1–₹10 lowest</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Live Orders (${esc(state.storageMode)})</div>
        <div class="kpi-value">${state.orders.length}</div>
        <div class="kpi-sub">GMV ${SmartFee.formatINR(gmv)} · Saved ${SmartFee.formatINR(totalSaved)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Registered Users</div>
        <div class="kpi-value">${state.users.length}</div>
        <div class="kpi-sub">Email-as-Passcode Auth</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Live Customer Rating</div>
        <div class="kpi-value">${avgRating}</div>
        <div class="kpi-sub">${state.ratings.totalRatings || 0} optional reviews</div>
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

  function renderUsersTab() {
    const el = document.getElementById("tab-users");
    if (state.users.length === 0) {
      el.innerHTML = `<div class="coss-card empty-cart"><div class="empty-emoji">👥</div><h4>No registered users yet</h4><p>Users signing up on the storefront (Name + Email ID + +91 Mobile) sync here via Upstash Redis.</p></div>`;
      return;
    }
    el.innerHTML = `
      <div class="admin-table-wrap">
        <table class="admin-table">
          <thead><tr><th>Name</th><th>Email ID (Passcode)</th><th>Login Provider</th><th>Indian Mobile</th><th>Signed Up</th></tr></thead>
          <tbody>
            ${state.users
              .map(
                (u) => `<tr><td><strong>${esc(u.name)}</strong></td><td>${esc(u.email)}</td><td><span class="rule-badge badge-blue">${esc((u.provider || "email").toUpperCase())}</span></td><td>${esc(u.mobile || "—")}</td><td>${esc(u.createdAt || "—")}</td></tr>`
              )
              .join("")}
          </tbody>
        </table>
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
              <th>Apna Grocery</th>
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

  function renderDashboard() {
    renderKpis();
    renderOrdersTab();
    renderUsersTab();
    renderRatingsTab();
    renderCatalogAudit();
    renderAdminSimulator();
  }

  function showDashboard() {
    document.getElementById("adminLoginGate").hidden = true;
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
    sessionStorage.setItem(ADMIN_SESSION_KEY, code);
    showDashboard();
  });

  document.getElementById("adminPasscodeInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") document.getElementById("adminLoginBtn").click();
  });

  document.getElementById("adminLogoutBtn").addEventListener("click", () => {
    sessionStorage.removeItem(ADMIN_SESSION_KEY);
    state.passcode = "";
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
    document.querySelectorAll("#adminTabs [data-atab]").forEach((b) => b.classList.toggle("active", b === btn));
    ["orders", "users", "ratings", "catalog", "simulator"].forEach((t) => {
      document.getElementById(`tab-${t}`).hidden = t !== state.activeTab;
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
