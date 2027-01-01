/**
 * Namma Grocery Driver / Rider Tracking Dashboard
 * - Strict dual-gate: Google (Gmail) OAuth + Daily Backend Passcode (from Admin Console)
 * - Maintains ALL session & UI state in localStorage until explicit Log Out
 * - Tracks paid orders across 5 stages with green completion highlights + 10-min SLA countdown
 */
(function () {
  "use strict";

  const STORAGE_KEY = "namma_rider_portal_state_v1";
  const DEFAULT_STAGES = [
    { id: "going_to_shop", label: "Going to Shop (Pickup)", icon: "🛵" },
    { id: "picking_items", label: "Picking Items", icon: "🛍️" },
    { id: "on_way_deliver", label: "On Way to Deliver", icon: "🚀" },
    { id: "reached_address", label: "Reached Delivery Address", icon: "📍" },
    { id: "delivered", label: "Delivered", icon: "✅" },
  ];

  function loadPersisted() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  const saved = loadPersisted();
  const state = {
    googleUser: saved.googleUser || null, // { email, name, provider }
    passcode: saved.passcode || "",
    verified: Boolean(saved.verified),
    dateIst: saved.dateIst || "",
    filter: saved.filter || "all",
    orders: [],
    riderLedger: null,
    payoutPerDelivery: 30,
    stagesMeta: DEFAULT_STAGES,
    pollTimer: null,
    countdownTimer: null,
  };

  function persistState() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          googleUser: state.googleUser,
          passcode: state.passcode,
          verified: state.verified,
          dateIst: state.dateIst,
          filter: state.filter,
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }

  function clearPersistedAndLogout() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    if (state.countdownTimer) clearInterval(state.countdownTimer);
    state.googleUser = null;
    state.passcode = "";
    state.verified = false;
    state.dateIst = "";
    state.filter = "all";
    state.orders = [];
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore
    }
    const inp = document.getElementById("riderPasscodeInput");
    if (inp) inp.value = "";
    showGate();
  }

  function esc(s) {
    return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function getGreetingOfDay() {
    const h = new Date().getHours();
    if (h >= 5 && h < 12) return { text: "Good Morning", icon: "☀️" };
    if (h >= 12 && h < 17) return { text: "Good Afternoon", icon: "🌤️" };
    if (h >= 17 && h < 22) return { text: "Good Evening", icon: "🌆" };
    return { text: "Good Night", icon: "🌙" };
  }

  function fmtTimeShort(iso) {
    if (!iso) return "";
    try {
      return new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    } catch {
      return iso;
    }
  }

  function formatCountdown(deadlineMs, isDelivered) {
    if (isDelivered) return { text: "✅ Delivered on time", cls: "done" };
    const diffSec = Math.floor((Number(deadlineMs || 0) - Date.now()) / 1000);
    if (diffSec <= 0) {
      const over = Math.abs(diffSec);
      const m = Math.floor(over / 60);
      const s = over % 60;
      return { text: `⏰ Overdue +${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`, cls: "overdue" };
    }
    const m = Math.floor(diffSec / 60);
    const s = diffSec % 60;
    const cls = diffSec <= 120 ? "warn" : "";
    return { text: `⏱️ ${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")} left`, cls };
  }

  function showError(msg) {
    const el = document.getElementById("riderGateError");
    if (!el) return;
    if (!msg) {
      el.hidden = true;
      el.textContent = "";
    } else {
      el.textContent = msg;
      el.hidden = false;
    }
  }

  function renderGateStatus() {
    const gStep = document.getElementById("riderGoogleStep");
    const gBadge = document.getElementById("riderGoogleBadge");
    const gOut = document.getElementById("riderGoogleSignedOut");
    const gIn = document.getElementById("riderGoogleSignedIn");
    const pInp = document.getElementById("riderPasscodeInput");

    if (state.googleUser && state.googleUser.email) {
      gStep.classList.add("is-done");
      gBadge.textContent = "✓ Verified";
      gBadge.className = "rule-badge badge-emerald";
      gOut.hidden = true;
      gIn.hidden = false;
      gIn.innerHTML = `Signed in as <strong>${esc(state.googleUser.name || state.googleUser.email)}</strong> (${esc(state.googleUser.email)})`;
    } else {
      gStep.classList.remove("is-done");
      gBadge.textContent = "Required";
      gBadge.className = "rule-badge badge-gold";
      gOut.hidden = false;
      gIn.hidden = true;
    }
    if (pInp && state.passcode && !pInp.value) {
      pInp.value = state.passcode;
    }
  }

  function showGate() {
    document.getElementById("riderGate").hidden = false;
    document.getElementById("riderDashboard").hidden = true;
    document.getElementById("riderRefreshBtn").hidden = true;
    document.getElementById("riderLogoutBtn").hidden = true;
    document.getElementById("riderHeaderSub").textContent = "Rider Tracking Portal · Locked";
    renderGateStatus();
  }

  function showDashboard() {
    document.getElementById("riderGate").hidden = true;
    document.getElementById("riderDashboard").hidden = false;
    document.getElementById("riderRefreshBtn").hidden = false;
    document.getElementById("riderLogoutBtn").hidden = false;
    const riderName = state.googleUser?.name || state.googleUser?.email?.split("@")[0] || "Rider";
    const g = getGreetingOfDay();
    document.getElementById("riderHeaderSub").textContent = `${riderName} · ${state.dateIst || "Today"}`;
    const greetEl = document.getElementById("riderGreetingBanner");
    if (greetEl) {
      greetEl.innerHTML = `
        <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px;">
          <div>
            <div style="font-size:18px; font-weight:800; color:#14532D;">${g.icon} Hello ${esc(riderName)}, ${g.text}!</div>
            <div style="font-size:12.5px; color:var(--muted-foreground); margin-top:2px;">
              Logged in as <strong>${esc(state.googleUser?.email || "")}</strong> · Verified Rider Portal (${esc(state.dateIst || "Today")})
            </div>
          </div>
          <span class="rule-badge badge-emerald">✓ Active Rider Session</span>
        </div>
      `;
    }

    document.querySelectorAll("#riderFilterChips .coss-chip").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.rfilter === state.filter);
    });
    renderOrders();
    startTimers();
  }

  async function verifyCredentials(passcode) {
    showError("");
    if (!state.googleUser || !state.googleUser.email) {
      showError("Step 1 required: Please sign in with Google first.");
      return false;
    }
    const cleanCode = String(passcode || "").trim().toUpperCase();
    if (!cleanCode) {
      showError("Step 2 required: Enter today's daily rider passcode shared by Admin.");
      return false;
    }
    try {
      const res = await fetch("/api/rider", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify",
          riderEmail: state.googleUser.email,
          riderName: state.googleUser.name || "",
          passcode: cleanCode,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        state.verified = false;
        persistState();
        showError(data.error || "Invalid daily rider passcode.");
        return false;
      }
      state.passcode = cleanCode;
      state.verified = true;
      state.dateIst = data.dateIst || "";
      if (Array.isArray(data.stagesMeta) && data.stagesMeta.length) {
        state.stagesMeta = data.stagesMeta;
      }
      persistState();
      return true;
    } catch {
      showError("Unable to reach rider verification server. Please check connection.");
      return false;
    }
  }

  async function fetchPaidOrders() {
    if (!state.verified || !state.googleUser?.email || !state.passcode) return;
    try {
      const res = await fetch("/api/rider", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "orders",
          riderEmail: state.googleUser.email,
          riderName: state.googleUser.name || "",
          passcode: state.passcode,
        }),
      });
      const data = await res.json();
      if (res.status === 401) {
        // Daily passcode rotated at midnight IST -> lock cleanly and ask for today's code
        state.verified = false;
        state.passcode = "";
        persistState();
        showGate();
        showError(data.error || "Today's daily rider passcode has rotated. Enter the new code from Admin.");
        return;
      }
      if (res.ok && data.ok) {
        state.orders = data.orders || [];
        if (data.riderLedger) state.riderLedger = data.riderLedger;
        if (data.payoutPerDelivery) state.payoutPerDelivery = Number(data.payoutPerDelivery);
        if (Array.isArray(data.stagesMeta) && data.stagesMeta.length) {
          state.stagesMeta = data.stagesMeta;
        }
        const meta = document.getElementById("riderSyncMeta");
        if (meta) {
          meta.textContent = `Synced ${new Date().toLocaleTimeString("en-IN")} · ${state.orders.length} order(s) (Paid + COD)`;
        }
        renderOrders();
      }
    } catch {
      // Keep existing UI state on transient network glitch
    }
  }

  async function performOrderAction(action, orderId, stageId, codConfirmed) {
    try {
      const res = await fetch("/api/rider", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          orderId,
          stageId: stageId || "",
          codConfirmed: Boolean(codConfirmed),
          riderEmail: state.googleUser.email,
          riderName: state.googleUser.name || "",
          passcode: state.passcode,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || "Could not update delivery stage.");
        renderOrders();
        return;
      }
      if (data.ok && data.order) {
        const idx = state.orders.findIndex((o) => o.orderId === orderId);
        if (idx >= 0) state.orders[idx] = data.order;
        if (data.riderLedger) state.riderLedger = data.riderLedger;
        renderOrders();
      }
    } catch {
      renderOrders();
    }
  }

  function renderLedgerSummary() {
    const el = document.getElementById("riderLedgerCard");
    if (!el) return;
    const led = state.riderLedger || { lifetime: {}, daily: {} };
    const todayKey = state.dateIst || new Date().toISOString().slice(0, 10);
    const day = (led.daily && led.daily[todayKey]) || { trips: 0, totalOrderAmount: 0, prepaidAmount: 0, codAmount: 0, payoutEarned: 0 };
    const lt = led.lifetime || { trips: 0, totalOrderAmount: 0, prepaidAmount: 0, codAmount: 0, payoutEarned: 0 };
    const fmt = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

    el.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
        <div>
          <strong style="font-size:15px;">📊 My Delivery Ledger (Saved in DB for Operations)</strong>
          <div style="font-size:12px; color:var(--muted-foreground);">Daily (${esc(todayKey)}) &amp; Lifetime trips, COD cash-in-hand &amp; ₹${state.payoutPerDelivery}/trip payout</div>
        </div>
        <span class="rule-badge badge-green">Synced to Upstash Redis</span>
      </div>
      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(150px, 1fr)); gap:10px;">
        <div style="background:var(--bg-soft); padding:10px 12px; border-radius:10px; border:1px solid var(--border);">
          <span style="font-size:11px; color:var(--muted-foreground); font-weight:700;">TODAY'S TRIPS</span>
          <strong style="display:block; font-size:20px; margin-top:2px; color:#15803D;">${day.trips || 0}</strong>
          <span style="font-size:11px; color:var(--muted-foreground);">Lifetime: ${lt.trips || 0} trips</span>
        </div>
        <div style="background:var(--bg-soft); padding:10px 12px; border-radius:10px; border:1px solid var(--border);">
          <span style="font-size:11px; color:var(--muted-foreground); font-weight:700;">TODAY'S DELIVERED ₹</span>
          <strong style="display:block; font-size:20px; margin-top:2px;">${fmt(day.totalOrderAmount)}</strong>
          <span style="font-size:11px; color:var(--muted-foreground);">Lifetime: ${fmt(lt.totalOrderAmount)}</span>
        </div>
        <div style="background:#FFFBEB; padding:10px 12px; border-radius:10px; border:1px solid #FDE68A;">
          <span style="font-size:11px; color:#92400E; font-weight:700;">TODAY'S COD CASH-IN-HAND</span>
          <strong style="display:block; font-size:20px; margin-top:2px; color:#B45309;">${fmt(day.codAmount)}</strong>
          <span style="font-size:11px; color:#92400E;">Lifetime COD: ${fmt(lt.codAmount)}</span>
        </div>
        <div style="background:#ECFDF5; padding:10px 12px; border-radius:10px; border:1px solid #86EFAC;">
          <span style="font-size:11px; color:#166534; font-weight:700;">TODAY'S PAYOUT (₹${state.payoutPerDelivery}/TRIP)</span>
          <strong style="display:block; font-size:20px; margin-top:2px; color:#15803D;">${fmt(day.payoutEarned)}</strong>
          <span style="font-size:11px; color:#166534;">Lifetime: ${fmt(lt.payoutEarned)}</span>
        </div>
      </div>
    `;
  }

  function renderOrders() {
    renderLedgerSummary();
    const kpiRow = document.getElementById("riderKpiRow");
    const grid = document.getElementById("riderOrdersGrid");
    if (!kpiRow || !grid) return;

    const totalOrders = state.orders.length;
    const delivered = state.orders.filter((o) => o.deliveryTracking?.isDelivered).length;
    const active = totalOrders - delivered;
    const mine = state.orders.filter(
      (o) => (o.deliveryTracking?.claimedByEmail || "").toLowerCase() === (state.googleUser?.email || "").toLowerCase()
    ).length;

    kpiRow.innerHTML = `
      <div class="coss-card" style="padding:14px;">
        <span style="font-size:11.5px; color:var(--muted-foreground); font-weight:700;">ALL ORDERS (PAID + COD)</span>
        <strong style="display:block; font-size:24px; margin-top:4px;">${totalOrders}</strong>
      </div>
      <div class="coss-card" style="padding:14px;">
        <span style="font-size:11.5px; color:var(--muted-foreground); font-weight:700;">ACTIVE DELIVERIES</span>
        <strong style="display:block; font-size:24px; margin-top:4px; color:#D97706;">${active}</strong>
      </div>
      <div class="coss-card" style="padding:14px;">
        <span style="font-size:11.5px; color:var(--muted-foreground); font-weight:700;">ASSIGNED / CLAIMED BY ME</span>
        <strong style="display:block; font-size:24px; margin-top:4px; color:var(--primary);">${mine}</strong>
      </div>
      <div class="coss-card" style="padding:14px;">
        <span style="font-size:11.5px; color:var(--muted-foreground); font-weight:700;">DELIVERED ✅</span>
        <strong style="display:block; font-size:24px; margin-top:4px; color:#15803D;">${delivered}</strong>
      </div>
    `;

    const myEmail = (state.googleUser?.email || "").toLowerCase();
    const filtered = state.orders.filter((o) => {
      const trk = o.deliveryTracking || {};
      if (state.filter === "active") return !trk.isDelivered;
      if (state.filter === "delivered") return Boolean(trk.isDelivered);
      if (state.filter === "mine") return (trk.claimedByEmail || "").toLowerCase() === myEmail;
      return true;
    });

    if (!filtered.length) {
      grid.innerHTML = `
        <div class="coss-card" style="grid-column:1/-1; padding:28px; text-align:center;">
          <strong style="font-size:15px;">No orders in this view yet</strong>
          <p style="font-size:13px; color:var(--muted-foreground); margin-top:6px;">
            Both Razorpay Paid and Cash on Delivery (COD) orders appear here automatically and persist until Delivered or deleted by Admin.
          </p>
        </div>
      `;
      return;
    }

    grid.innerHTML = filtered
      .map((o) => {
        const trk = o.deliveryTracking || {};
        const stages = trk.stages || {};
        const completed = Number(trk.completedCount || 0);
        const totalSt = state.stagesMeta.length;
        const pct = Math.round((completed / totalSt) * 100);
        const cd = formatCountdown(trk.slaDeadlineEpochMs, trk.isDelivered);
        const isClaimed = Boolean(trk.claimedByEmail);
        const isMine = (trk.claimedByEmail || "").toLowerCase() === myEmail;
        const isCod = String(o.paymentMode || o.paymentStatus || "").toUpperCase() === "COD";
        const orderAmt = Number(o.grandTotal || (o.breakdown && o.breakdown.grandTotal) || 0);
        const itemsSummary = Array.isArray(o.items)
          ? o.items.map((it) => `${it.name} ×${it.qty}`).join(", ")
          : `${o.totalUnits || 1} item(s)`;

        return `
          <article class="coss-card rider-order-card ${trk.isDelivered ? "is-delivered" : ""}">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
              <div>
                <strong style="font-size:15px;">${esc(o.orderId)}</strong>
                <div style="font-size:12px; color:var(--muted-foreground); margin-top:2px;">
                  ${esc(o.customerName || "Customer")} · <strong>₹${orderAmt}</strong> ·
                  ${isCod ? `<span class="rule-badge badge-gold">💵 COD · Collect ₹${orderAmt}</span>` : `<span class="rule-badge badge-emerald">PAID</span>`}
                </div>
              </div>
              <span class="countdown-pill ${cd.cls}" data-countdown-deadline="${esc(trk.slaDeadlineEpochMs)}" data-countdown-done="${trk.isDelivered ? "1" : "0"}">${esc(cd.text)}</span>
            </div>

            <div style="font-size:12px; color:var(--muted-foreground); background:var(--bg-soft); padding:9px 11px; border-radius:var(--radius-sm);">
              <div><strong>📍 Drop Address:</strong> ${esc(o.address || o.deliveryAddress || "Bengaluru")}</div>
              <div style="margin-top:4px;"><strong>🧺 Items:</strong> ${esc(itemsSummary)}</div>
            </div>

            <div>
              <div style="display:flex; justify-content:space-between; font-size:11.5px; font-weight:700; margin-bottom:5px;">
                <span>Stage Progress (${completed}/${totalSt})</span>
                <span style="color:#15803D;">${pct}%</span>
              </div>
              <div class="stage-progress-bar">
                <div class="stage-progress-fill" style="width:${pct}%;"></div>
              </div>
            </div>

            ${
              !isClaimed
                ? `<button type="button" class="btn-primary rider-claim-btn" data-order-id="${esc(o.orderId)}" style="width:100%;">🛵 Accept / Claim Order</button>`
                : `<div style="font-size:11.5px; color:${isMine ? "#15803D" : "var(--muted-foreground)"}; font-weight:700;">
                     Assigned Rider: ${esc(trk.claimedByName || trk.claimedByEmail)} ${isMine ? "(You)" : ""} ${trk.autoAssigned ? "· Auto-assigned" : ""}
                   </div>`
            }

            ${
              isCod && !trk.isDelivered
                ? `<label style="display:flex; align-items:center; gap:8px; padding:8px 10px; border-radius:8px; background:#FFFBEB; border:1px solid #FDE68A; font-size:12px; font-weight:700; color:#92400E; cursor:pointer;">
                     <input type="checkbox" class="cod-confirm-chk" data-order-id="${esc(o.orderId)}" />
                     <span>💵 Confirm COD ₹${orderAmt} Cash Collected (required for Delivered)</span>
                   </label>`
                : isCod && trk.codCollected
                ? `<div style="font-size:11.5px; font-weight:700; color:#15803D; background:#ECFDF5; padding:6px 10px; border-radius:8px; border:1px solid #86EFAC;">✓ COD Cash ₹${orderAmt} Collected &amp; Logged in Ledger</div>`
                : ""
            }

            <div class="stage-list">
              ${state.stagesMeta
                .map((st, i) => {
                  const stData = stages[st.id] || {};
                  const done = Boolean(stData.done);
                  return `
                    <button type="button" class="stage-row-btn ${done ? "is-done" : ""}" data-order-id="${esc(o.orderId)}" data-stage-id="${esc(st.id)}" data-is-cod="${isCod ? "1" : "0"}" ${done ? "disabled" : ""}>
                      <span style="display:flex; align-items:center; gap:9px;">
                        <span class="stage-check-circle">${done ? "✓" : i + 1}</span>
                        <span style="font-size:13px; font-weight:700;">${st.icon} ${esc(st.label)}</span>
                      </span>
                      <span style="font-size:11px; font-weight:700; color:${done ? "#15803D" : "var(--muted-foreground)"};">
                        ${done ? fmtTimeShort(stData.completedAt) || "Done" : "Tap to tick"}
                      </span>
                    </button>
                  `;
                })
                .join("")}
            </div>
          </article>
        `;
      })
      .join("");
  }

  function startTimers() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    if (state.countdownTimer) clearInterval(state.countdownTimer);
    state.pollTimer = setInterval(fetchPaidOrders, 20000);
    state.countdownTimer = setInterval(() => {
      document.querySelectorAll("[data-countdown-deadline]").forEach((el) => {
        const isDone = el.dataset.countdownDone === "1";
        const cd = formatCountdown(Number(el.dataset.countdownDeadline), isDone);
        el.textContent = cd.text;
        el.className = `countdown-pill ${cd.cls}`;
      });
    }, 1000);
  }

  async function handleOAuthReturn() {
    const params = new URLSearchParams(window.location.search);
    const token = params.get("oauth_token");
    const authErr = params.get("auth_error");
    if (!token && !authErr) return;

    window.history.replaceState({}, document.title, window.location.pathname);
    if (authErr) {
      showError(`Google Sign-In did not complete (${authErr}). Please try again.`);
      return;
    }
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "consume_oauth_token", token }),
      });
      const data = await res.json();
      if (res.ok && data.ok && data.user && data.user.email) {
        state.googleUser = {
          email: data.user.email,
          name: data.user.name || data.user.email.split("@")[0],
          provider: data.user.provider || "google",
        };
        persistState();
      } else {
        showError(data.error || "Google Sign-In session expired. Please sign in again.");
      }
    } catch {
      showError("Unable to complete Google Sign-In. Please retry.");
    }
  }

  function bindEvents() {
    document.getElementById("riderUnlockBtn").addEventListener("click", async () => {
      const code = document.getElementById("riderPasscodeInput").value;
      const ok = await verifyCredentials(code);
      if (ok) {
        showDashboard();
        await fetchPaidOrders();
      }
    });

    document.getElementById("riderPasscodeInput").addEventListener("input", (e) => {
      state.passcode = e.target.value.trim().toUpperCase();
      persistState();
    });

    document.getElementById("riderPasscodeInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") document.getElementById("riderUnlockBtn").click();
    });

    document.getElementById("riderRefreshBtn").addEventListener("click", fetchPaidOrders);
    document.getElementById("riderLogoutBtn").addEventListener("click", clearPersistedAndLogout);

    document.getElementById("riderFilterChips").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-rfilter]");
      if (!btn) return;
      state.filter = btn.dataset.rfilter;
      persistState();
      document.querySelectorAll("#riderFilterChips .coss-chip").forEach((b) => {
        b.classList.toggle("active", b === btn);
      });
      renderOrders();
    });

    document.getElementById("riderOrdersGrid").addEventListener("click", async (e) => {
      const claimBtn = e.target.closest(".rider-claim-btn");
      if (claimBtn) {
        claimBtn.disabled = true;
        await performOrderAction("claim", claimBtn.dataset.orderId);
        return;
      }
      const stageBtn = e.target.closest(".stage-row-btn");
      if (stageBtn && !stageBtn.disabled) {
        const oid = stageBtn.dataset.orderId;
        const sid = stageBtn.dataset.stageId;
        const isCod = stageBtn.dataset.isCod === "1";
        let codConfirmed = false;
        if (sid === "delivered" && isCod) {
          const card = stageBtn.closest(".rider-order-card");
          const chk = card ? card.querySelector(".cod-confirm-chk") : null;
          if (chk && !chk.checked) {
            alert("💵 Please tick 'Confirm COD Cash Collected' before marking this COD order as Delivered.");
            chk.focus();
            return;
          }
          codConfirmed = true;
        }
        stageBtn.disabled = true;
        await performOrderAction("tick_stage", oid, sid, codConfirmed);
      }
    });
  }

  async function init() {
    bindEvents();
    await handleOAuthReturn();

    // Auto-restore persisted session until explicit Log Out (re-verifies today's IST passcode silently)
    if (state.googleUser?.email && state.passcode && state.verified) {
      const ok = await verifyCredentials(state.passcode);
      if (ok) {
        showDashboard();
        await fetchPaidOrders();
        return;
      }
    }
    showGate();
  }

  init();
})();
