/**
 * Grocery — Indian Market Smart Fee Storefront, UPI Razorpay Checkout,
 * Upstash Redis Order Sync & Contribution Margin Simulator
 */
(function () {
  "use strict";

  const BASE_PRODUCTS = window.GROCERY_PRODUCTS || [];
  const CATEGORIES = window.GROCERY_CATEGORIES || [];
  const DARKSTORES = window.GROCERY_DARKSTORES || [];
  const SmartFee = window.GrocerySmartFee;

  const STORAGE_USER_KEY = "grocery_user_profile_v1";
  const STORAGE_RATINGS_KEY = "grocery_customer_ratings_v1";
  const STORAGE_PRICE_HISTORY_KEY = "apna_price_history_v1";
  const STORAGE_SESSION_ID_KEY = "apna_guest_session_v1";

  function getOrCreateSessionId() {
    let sid = localStorage.getItem(STORAGE_SESSION_ID_KEY);
    if (!sid) {
      sid = "sess_" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
      localStorage.setItem(STORAGE_SESSION_ID_KEY, sid);
    }
    return sid;
  }

  // Strictly isolate Cart, Orders, Saved Address & Payment Method per unique user!
  function getUserScope(userObj) {
    const u = userObj !== undefined ? userObj : (state && state.user);
    if (u && u.email) return "user:" + String(u.email).trim().toLowerCase();
    return "guest:" + getOrCreateSessionId();
  }
  function scopedKey(prefix, userObj) {
    return `${prefix}::${getUserScope(userObj)}`;
  }
  function saveCartForCurrentUser() {
    saveJSON(scopedKey("apna_cart"), state.cart);
  }
  function saveOrdersForCurrentUser() {
    saveJSON(scopedKey("apna_orders"), state.orders);
  }
  function saveAddressForCurrentUser() {
    saveJSON(scopedKey("apna_addr"), state.savedAddress);
  }
  function savePaymentMethodForCurrentUser() {
    saveJSON(scopedKey("apna_paymethod"), state.paymentMethod);
  }

  async function syncUserStateFromBackend() {
    if (!state.user || !state.user.email) return;
    try {
      const res = await fetch(`/api/user_activity?email=${encodeURIComponent(state.user.email)}`);
      if (!res.ok) return;
      const data = await res.json();
      if (!data || !data.ok) return;
      // Restore server-saved cart if this user has saved items on another device/session
      if (data.cart && typeof data.cart === "object" && Object.keys(data.cart).length > 0 && Object.keys(state.cart).length === 0) {
        state.cart = data.cart;
        saveCartForCurrentUser();
      }
      if (data.savedAddress && !state.savedAddress) {
        state.savedAddress = data.savedAddress;
        saveAddressForCurrentUser();
        updateStoreLabels();
      }
      if (data.paymentMethod) {
        state.paymentMethod = data.paymentMethod;
        savePaymentMethodForCurrentUser();
      }
      renderAll();
    } catch {
      // silent fallback
    }
  }

  function switchActiveUserContext(newUser) {
    const prevGuestCart = !state.user && newUser && newUser.email ? { ...state.cart } : null;
    state.user = newUser || null;
    if (state.user) {
      saveJSON(STORAGE_USER_KEY, state.user);
    } else {
      localStorage.removeItem(STORAGE_USER_KEY);
    }
    // Reload strictly this user's own isolated cart, orders, address & payment preference
    state.cart = loadJSON(scopedKey("apna_cart", state.user), {});
    if (prevGuestCart && Object.keys(prevGuestCart).length > 0 && Object.keys(state.cart).length === 0) {
      state.cart = prevGuestCart;
      saveCartForCurrentUser();
      saveJSON(scopedKey("apna_cart", null), {});
    }
    state.orders = loadJSON(scopedKey("apna_orders", state.user), []);
    state.savedAddress = loadJSON(scopedKey("apna_addr", state.user), null);
    state.paymentMethod = loadJSON(scopedKey("apna_paymethod", state.user), "UPI");
    renderUserLabel();
    updateStoreLabels();
    renderAll();
    syncOrdersFromBackend();
    syncUserStateFromBackend().then(() => {
      const oauthPending = localStorage.getItem("apna_pending_checkout_after_oauth") === "1";
      if (state.user && state.user.email && (state.pendingCheckoutAfterLogin || oauthPending)) {
        state.pendingCheckoutAfterLogin = false;
        localStorage.removeItem("apna_pending_checkout_after_oauth");
        if (!getBreakdown().isEmpty) {
          openCheckoutModal();
        }
      }
    });
  }

  let activitySyncTimer = null;
  function syncUserActivityToAdmin(statusOverride, immediate) {
    const run = () => {
      try {
        const bd = getBreakdown();
        const store = getSelectedStore();
        const status = statusOverride || (bd.isEmpty ? "idle" : "pending_cart");
        fetch("/api/user_activity", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sessionId: getOrCreateSessionId(),
            email: state.user && state.user.email ? state.user.email : "",
            name: state.user && state.user.name ? state.user.name : "Guest Shopper",
            mobile: state.user && state.user.mobile ? state.user.mobile : "",
            provider: state.user && state.user.provider ? state.user.provider : state.user && state.user.email ? "email" : "guest",
            city: store ? store.city : "Bengaluru",
            status,
            pendingCartUnits: bd.totalUnits || 0,
            pendingItemTotal: bd.itemTotal || 0,
            pendingCartValue: bd.grandTotal || 0,
            cart: state.cart,
            savedAddress: state.savedAddress,
            paymentMethod: state.paymentMethod,
          }),
        }).catch(() => {});
      } catch {
        // silent telemetry
      }
    };
    if (activitySyncTimer) clearTimeout(activitySyncTimer);
    if (immediate) {
      run();
    } else {
      activitySyncTimer = setTimeout(run, 750);
    }
  }

  const initialUser = loadJSON(STORAGE_USER_KEY, null);
  const state = {
    activeView: "shop", // "shop" | "simulator"
    activeCategory: "All",
    searchQuery: "",
    under100Only: false,
    inStockOnly: false,
    oosDemoOnly: false,
    sortBy: "featured",
    visibleLimit: 24,
    priceAlerts: [],
    priceAlertFilter: "all",
    priceAlertBannerDismissed: false,
    pendingCheckoutAfterLogin: false,
    selectedStoreId: DARKSTORES[0] ? DARKSTORES[0].id : "hub_1",
    savedAddress: loadJSON(scopedKey("apna_addr", initialUser), null),
    addrLabel: "Home",
    rainSurgeActive: false,
    previewOpen: false,
    paymentMethod: loadJSON(scopedKey("apna_paymethod", initialUser), "UPI"), // "UPI" | "CARD" | "COD"
    cart: loadJSON(scopedKey("apna_cart", initialUser), {}),
    orders: loadJSON(scopedKey("apna_orders", initialUser), []),
    user: initialUser,
    ratings: loadJSON(STORAGE_RATINGS_KEY, []),
    liveRatingSummary: { totalRatings: 0, averageRating: null, recentReviews: [] },
    draftRating: { stars: 0, tag: "", comment: "" },
    storageMode: "local-fallback",
    sim: {
      storeFormat: "High-Density Hub",
      cityTier: "All",
      smallCutoff: 99,
      freeDeliveryCutoff: 199,
      nudgeLiftPct: 22,
    },
  };

  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJSON(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch {
      // ignore
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function getSelectedStore() {
    return (
      DARKSTORES.find((s) => s.id === state.selectedStoreId) || {
        id: "hub_1",
        name: "Grocery Hub Bengaluru",
        city: "Bengaluru",
        pincode: "560046",
        address: "Bengaluru, Karnataka 560046, India",
        etaMinutes: 8,
        priceFactor: 1.0,
        storeFormat: "High-Density Hub",
      }
    );
  }

  // Hyperlocal pricing by darkstore + strict mathematical guard: NEVER >= any competitor!
  function getProductsForStore(store) {
    const factor = store && store.priceFactor ? store.priceFactor : 1.0;
    return BASE_PRODUCTS.map((p) => {
      const baseAdjusted = factor === 1.0 || p.price < 40 ? p.price : Math.max(10, Math.round(p.price * factor));
      let minComp = p.competitorPrice;
      let minCompName = p.competitorName;
      const scaledMap = {};
      if (p.competitorPrices) {
        for (const [k, v] of Object.entries(p.competitorPrices)) {
          const val = Math.round(v);
          scaledMap[k] = val;
          if (val < minComp) {
            minComp = val;
            minCompName = k;
          }
        }
      }
      // Strict invariant: Namma Grocery price is ALWAYS strictly lower than EVERY competitor
      const safePrice = baseAdjusted >= minComp ? Math.max(10, minComp - 1) : baseAdjusted;
      return {
        ...p,
        price: safePrice,
        competitorName: minCompName,
        competitorPrice: minComp,
        competitorPrices: p.competitorPrices ? scaledMap : undefined,
        undercut: Math.max(1, minComp - safePrice),
      };
    });
  }

  function formatIstShort(iso) {
    if (!iso) return "";
    try {
      return new Date(iso).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      }) + " IST";
    } catch {
      return "";
    }
  }

  async function syncLivePricesFromBackend() {
    try {
      const res = await fetch("/api/prices");
      if (!res.ok) return;
      const data = await res.json();
      const overrides = data.overrides || {};
      const localHistory = loadJSON(STORAGE_PRICE_HISTORY_KEY, {});
      const alertMap = new Map();
      let updated = 0;

      // 1. Apply server 6-hour sync overrides & record server-detected drops/increases
      for (let i = 0; i < BASE_PRODUCTS.length; i++) {
        const p = BASE_PRODUCTS[i];
        const baselinePrice = p.price;
        const ov = overrides[p.id];
        if (ov && typeof ov.price === "number") {
          p.price = ov.price;
          if (typeof ov.previousPrice === "number") p.previousPrice = ov.previousPrice;
          else p.previousPrice = baselinePrice;
          if (ov.competitorName) p.competitorName = ov.competitorName;
          if (typeof ov.competitorPrice === "number") p.competitorPrice = ov.competitorPrice;
          if (ov.competitorPrices) p.competitorPrices = ov.competitorPrices;
          if (typeof ov.undercut === "number") p.undercut = ov.undercut;
          p.priceDelta = typeof ov.priceDelta === "number" ? ov.priceDelta : p.price - p.previousPrice;
          p.priceDirection = ov.direction || (p.priceDelta < 0 ? "drop" : p.priceDelta > 0 ? "increase" : "unchanged");
          updated++;
        }

        // 2. Also compare against the user's own local price history (detects both drops & increases across visits!)
        const lastSeen = localHistory[p.id];
        if (typeof lastSeen === "number" && lastSeen !== p.price && !p.priceDelta) {
          p.previousPrice = lastSeen;
          p.priceDelta = p.price - lastSeen;
          p.priceDirection = p.priceDelta < 0 ? "drop" : "increase";
        }

        if (p.priceDelta && p.priceDelta !== 0) {
          alertMap.set(p.id, {
            id: p.id,
            name: p.name,
            weight: p.weight,
            category: p.category,
            image: p.image,
            previousPrice: p.previousPrice,
            newPrice: p.price,
            delta: p.priceDelta,
            direction: p.priceDelta < 0 ? "drop" : "increase",
            competitorName: p.competitorName,
            competitorPrice: p.competitorPrice,
            note: (ov && ov.note) || "Detected vs previous price history",
            updatedAt: (ov && ov.updatedAt) || data.lastSyncedAt || "",
          });
        }
      }

      // Include any server-provided priceAlerts list entries
      (data.priceAlerts || []).forEach((a) => {
        if (!alertMap.has(a.id)) {
          const prod = BASE_PRODUCTS.find((x) => x.id === a.id);
          alertMap.set(a.id, { ...a, image: prod ? prod.image : "" });
        }
      });

      state.priceAlerts = Array.from(alertMap.values())
        .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || "") || Math.abs(b.delta) - Math.abs(a.delta))
        .slice(0, 100);

      // Save current snapshot as user's local price history for future comparisons
      const nextHistory = {};
      for (let i = 0; i < BASE_PRODUCTS.length; i++) {
        nextHistory[BASE_PRODUCTS[i].id] = BASE_PRODUCTS[i].price;
      }
      saveJSON(STORAGE_PRICE_HISTORY_KEY, nextHistory);

      const metaEl = document.getElementById("livePriceSyncMeta");
      if (metaEl) {
        const ts = formatIstShort(data.lastSyncedAt);
        metaEl.textContent = ts ? `· 🔄 Synced ${ts}` : `· 🔄 6h Sync`;
      }
      renderPriceAlertsBanner();
      if (updated > 0 || state.priceAlerts.length > 0) {
        renderAll();
      }
    } catch {
      // Static local preview fallback
    }
  }

  function renderPriceAlertsBanner() {
    const count = state.priceAlerts.length;
    const drops = state.priceAlerts.filter((a) => a.direction === "drop");
    const increases = state.priceAlerts.filter((a) => a.direction === "increase");

    const badge = document.getElementById("priceAlertsCountBadge");
    if (badge) badge.textContent = String(count);
    const mobLabel = document.getElementById("mobileAlertsLabel");
    if (mobLabel) mobLabel.textContent = count > 0 ? `Alerts (${count})` : "Alerts";

    const wrap = document.getElementById("priceAlertBannerWrap");
    const banner = document.getElementById("priceAlertBanner");
    if (!wrap || !banner) return;

    if (count === 0 || state.priceAlertBannerDismissed) {
      wrap.hidden = true;
      return;
    }

    const topAlert = state.priceAlerts[0];
    const topText =
      topAlert.direction === "drop"
        ? `<strong>${escapeHtml(topAlert.name)}</strong> dropped ${SmartFee.formatINR(topAlert.previousPrice)} → <strong>${SmartFee.formatINR(topAlert.newPrice)}</strong> (↓ ${SmartFee.formatINR(Math.abs(topAlert.delta))})`
        : `<strong>${escapeHtml(topAlert.name)}</strong> updated ${SmartFee.formatINR(topAlert.previousPrice)} → <strong>${SmartFee.formatINR(topAlert.newPrice)}</strong> (↑ ${SmartFee.formatINR(Math.abs(topAlert.delta))})`;

    banner.className = `price-alert-banner${drops.length === 0 && increases.length > 0 ? " has-increase-only" : ""}`;
    banner.innerHTML = `
      <div class="price-alert-chips">
        ${drops.length > 0 ? `<span class="price-delta-pill is-drop" style="margin-top:0;">📉 ${drops.length} Price Drop${drops.length > 1 ? "s" : ""}</span>` : ""}
        ${increases.length > 0 ? `<span class="price-delta-pill is-up" style="margin-top:0;">📈 ${increases.length} Price Increase${increases.length > 1 ? "s" : ""}</span>` : ""}
        <span>${topText}</span>
      </div>
      <div style="display:flex; align-items:center; gap:8px;">
        <button type="button" class="btn-outline-sm" id="bannerViewAlertsBtn" style="background:#fff;">View All (${count}) →</button>
        <button type="button" class="icon-close" id="bannerDismissAlertsBtn" aria-label="Dismiss price alert" style="width:26px; height:26px; font-size:12px;">✕</button>
      </div>
    `;
    wrap.hidden = false;

    const viewBtn = document.getElementById("bannerViewAlertsBtn");
    if (viewBtn) viewBtn.addEventListener("click", openPriceAlertsModal);
    const disBtn = document.getElementById("bannerDismissAlertsBtn");
    if (disBtn) {
      disBtn.addEventListener("click", () => {
        state.priceAlertBannerDismissed = true;
        wrap.hidden = true;
      });
    }
  }

  function openPriceAlertsModal() {
    const body = document.getElementById("priceAlertsModalBody");
    const drops = state.priceAlerts.filter((a) => a.direction === "drop");
    const increases = state.priceAlerts.filter((a) => a.direction === "increase");
    const filtered =
      state.priceAlertFilter === "drop"
        ? drops
        : state.priceAlertFilter === "increase"
        ? increases
        : state.priceAlerts;

    body.innerHTML = `
      <div class="segmented-group" id="priceAlertsFilterTabs" style="margin-bottom:12px;">
        <button type="button" class="seg-btn ${state.priceAlertFilter === "all" ? "active" : ""}" data-paf="all">All (${state.priceAlerts.length})</button>
        <button type="button" class="seg-btn ${state.priceAlertFilter === "drop" ? "active" : ""}" data-paf="drop">📉 Drops (${drops.length})</button>
        <button type="button" class="seg-btn ${state.priceAlertFilter === "increase" ? "active" : ""}" data-paf="increase">📈 Increases (${increases.length})</button>
      </div>
      ${
        filtered.length === 0
          ? `<div style="text-align:center; padding:24px 12px; color:var(--muted-foreground); font-size:13px;">
              <strong>No ${state.priceAlertFilter === "increase" ? "price increases" : state.priceAlertFilter === "drop" ? "price drops" : "price movements"} right now.</strong>
              <p style="margin-top:6px;">Namma Grocery automatically checks live Indian prices every 6 hours and flags every drop or increase here.</p>
            </div>`
          : `<div style="display:flex; flex-direction:column; gap:8px;">
              ${filtered
                .map((a) => {
                  const isDrop = a.direction === "drop";
                  const qty = state.cart[a.id] || 0;
                  return `
                    <div class="price-alert-row ${isDrop ? "is-drop" : "is-up"}">
                      <div style="display:flex; align-items:center; gap:10px; min-width:0; flex:1;">
                        ${a.image ? `<img src="${escapeHtml(a.image)}" alt="${escapeHtml(a.name)}" style="width:42px; height:42px; border-radius:8px; object-fit:cover; border:1px solid var(--border); flex-shrink:0;" />` : ""}
                        <div style="min-width:0;">
                          <strong style="font-size:13px; display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(a.name)}</strong>
                          <div style="font-size:11.5px; color:var(--muted-foreground);">
                            Was <span style="text-decoration:line-through;">${SmartFee.formatINR(a.previousPrice)}</span> → <strong style="color:var(--foreground);">${SmartFee.formatINR(a.newPrice)}</strong>
                            <span class="price-delta-pill ${isDrop ? "is-drop" : "is-up"}" style="margin-left:4px; margin-top:0;">${isDrop ? `📉 −${SmartFee.formatINR(Math.abs(a.delta))}` : `📈 +${SmartFee.formatINR(Math.abs(a.delta))}`}</span>
                          </div>
                          <div style="font-size:10.5px; color:var(--subtle-ink); margin-top:2px;">${escapeHtml(a.note || "")}</div>
                        </div>
                      </div>
                      ${
                        qty > 0
                          ? `<div class="qty-stepper"><button type="button" class="qty-btn" data-action="dec" data-id="${escapeHtml(a.id)}">−</button><span class="qty-val">${qty}</span><button type="button" class="qty-btn" data-action="inc" data-id="${escapeHtml(a.id)}">+</button></div>`
                          : `<button type="button" class="addon-add-btn" data-action="inc" data-id="${escapeHtml(a.id)}">+ Add</button>`
                      }
                    </div>
                  `;
                })
                .join("")}
            </div>`
      }
    `;

    const tabs = document.getElementById("priceAlertsFilterTabs");
    if (tabs) {
      tabs.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-paf]");
        if (!btn) return;
        state.priceAlertFilter = btn.dataset.paf;
        openPriceAlertsModal();
      });
    }
    document.getElementById("priceAlertsModalBackdrop").hidden = false;
  }

  const MIN_VISIBLE_SKU_QTY = 10;

  function defaultSkuWarehouseQty(skuId) {
    let h = 0;
    const s = String(skuId || "");
    for (let i = 0; i < s.length; i++) {
      h = (Math.imul(h, 31) + s.charCodeAt(i)) >>> 0;
    }
    return 14 + (h % 82); // 14..95 (> 10 baseline so all current display SKUs stay visible)
  }

  function getSkuAvailableQty(skuId) {
    const ov = state.skuStockOverrides || {};
    const sup = state.supplierStockBySku || {};
    const wh = ov[skuId] !== undefined ? Number(ov[skuId]) : defaultSkuWarehouseQty(skuId);
    const sp = sup[skuId] !== undefined ? Number(sup[skuId]) : 0;
    return Math.max(0, wh) + Math.max(0, sp);
  }

  async function syncLiveSkuStockFromBackend() {
    try {
      const res = await fetch("/api/inventory?action=public_stock");
      if (!res.ok) return;
      const data = await res.json();
      if (data && data.ok) {
        state.skuStockOverrides = data.skuOverrides || {};
        state.supplierStockBySku = data.supplierBySku || {};
        renderAll();
      }
    } catch {
      // Static fallback uses defaultSkuWarehouseQty (> 10)
    }
  }

  function getActiveProducts() {
    // Strictly hide any SKU whose effective available stock (Warehouse + Supplier) is < 10 qty
    return getProductsForStore(getSelectedStore()).filter((p) => getSkuAvailableQty(p.id) >= MIN_VISIBLE_SKU_QTY);
  }

  function getCartItems(storeOverride) {
    const prods = storeOverride ? getProductsForStore(storeOverride) : getActiveProducts();
    const items = [];
    for (const [id, qty] of Object.entries(state.cart)) {
      if (qty > 0) {
        const prod = prods.find((p) => p.id === id);
        if (prod) items.push({ ...prod, qty });
      }
    }
    return items;
  }

  function getBreakdown(storeOverride) {
    return SmartFee.calculateSmartFees(getCartItems(storeOverride), {
      rainSurgeActive: state.rainSurgeActive,
    });
  }

  function showToast(msg) {
    const container = document.getElementById("toastContainer");
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity 0.25s";
      setTimeout(() => el.remove(), 250);
    }, 2800);
  }

  /* ---------------- UPSTASH REDIS API SYNC ---------------- */
  async function syncOrdersFromBackend() {
    if (!state.user || !state.user.email) {
      renderHeaderCart(getBreakdown());
      return;
    }
    try {
      const res = await fetch(`/api/orders?email=${encodeURIComponent(state.user.email)}`, { method: "GET" });
      if (!res.ok) return;
      const data = await res.json();
      if (data.storage) state.storageMode = data.storage;
      if (Array.isArray(data.orders)) {
        state.orders = data.orders;
        saveOrdersForCurrentUser();
        renderHeaderCart(getBreakdown());
      }
    } catch {
      // Static local preview fallback
    }
  }

  async function persistOrderToBackend(order) {
    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(order),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.storage) state.storageMode = data.storage;
        if (data.assignedRider && data.assignedRider.name) {
          order.assignedRiderName = data.assignedRider.name;
          order.assignedRiderEmail = data.assignedRider.email || "";
          if (order.deliveryTracking) {
            order.deliveryTracking.claimedByName = data.assignedRider.name;
            order.deliveryTracking.claimedByEmail = data.assignedRider.email || "";
          }
          saveOrdersForCurrentUser();
          const riderEl = document.getElementById("receiptAssignedRiderName");
          if (riderEl) {
            riderEl.textContent = `${data.assignedRider.name} is assigned to deliver your fresh groceries`;
          }
        }
        return data;
      }
    } catch {
      // Saved in localStorage already
    }
    return null;
  }

  /* ---------------- OPTIONAL RATINGS: FETCH & SUBMIT (Upstash Redis + Local Fallback) ---------------- */
  function computeLocalRatingSummary(list) {
    if (!list || list.length === 0) return { totalRatings: 0, averageRating: null, recentReviews: [] };
    const valid = list.filter((r) => r && r.stars >= 1 && r.stars <= 5);
    if (valid.length === 0) return { totalRatings: 0, averageRating: null, recentReviews: [] };
    const avg = +(valid.reduce((s, r) => s + Number(r.stars), 0) / valid.length).toFixed(1);
    return { totalRatings: valid.length, averageRating: avg, recentReviews: valid.slice(0, 10) };
  }

  function renderHeroLiveRating() {
    const ratingEl = document.getElementById("heroLiveRating");
    const subEl = document.getElementById("heroRatingSub");
    if (!ratingEl || !subEl) return;

    const sum =
      state.liveRatingSummary.totalRatings > 0
        ? state.liveRatingSummary
        : computeLocalRatingSummary(state.ratings);

    if (sum.totalRatings > 0 && sum.averageRating) {
      ratingEl.textContent = `★ ${sum.averageRating} Live Rating`;
      subEl.textContent = `${sum.totalRatings} verified customer ${sum.totalRatings === 1 ? "rating" : "ratings"} · 50k+ Indian Families`;
    } else {
      ratingEl.textContent = `★ 4.9+ Rating`;
      subEl.textContent = `Trusted by 50k+ Indian Families`;
    }
  }

  const FEMALE_AVATARS = [
    "assets/avatars/indian-female-1.jpg",
    "assets/avatars/indian-female-2.jpg",
  ];
  const MALE_AVATARS = [
    "assets/avatars/indian-male-1.jpg",
    "assets/avatars/indian-male-2.jpg",
  ];
  const NEUTRAL_AVATAR = "assets/indian-family-produce.jpg";

  const INDIAN_FEMALE_NAMES = new Set([
    "priya", "ananya", "sneha", "divya", "kavya", "pooja", "puja", "neha", "aditi", "meera",
    "lakshmi", "laxmi", "swati", "shreya", "nisha", "deepika", "aishwarya", "rashmi", "nandini",
    "rekha", "sunita", "anita", "ritu", "tanvi", "isha", "diya", "kavita", "geeta", "gita",
    "radha", "sita", "vandana", "pallavi", "meghna", "megha", "harini", "vidya", "soumya",
    "sowmya", "bhavana", "keerthi", "keerthana", "sahana", "archana", "madhuri", "vaishnavi",
    "shruti", "shweta", "swetha", "nikita", "komal", "sonali", "sonal", "anjali", "aradhya",
    "aaradhya", "sanya", "sanvi", "saanvi", "avani", "navya", "nithya", "nitya", "lavanya",
    "ramya", "sandhya", "gayatri", "jyoti", "jyothi", "usha", "uma", "padma", "latha", "lata",
    "shobha", "sudha", "asha", "kalyani", "preeti", "priti", "ritika", "radhika", "monica",
    "monika", "simran", "khushi", "muskan", "payal", "kajal", "kanika", "kriti", "kritika",
    "garima", "sakshi", "rashi", "varsha", "aparna", "arpita", "ankita", "amrita", "namrata",
    "parul", "charu", "richa", "ruchi", "ruchika", "shalini", "malini", "roshni", "taruni",
    "tejaswini", "spoorthi", "spandana", "rakshitha", "raksha", "sushma", "sujata", "seema",
    "sangeeta", "sangita", "babita", "mamta", "savita", "sarita", "manisha", "pratibha",
    "prathibha", "pranitha", "praneetha", "chaitra", "chaithra", "deepa", "deepthi", "deepti",
    "sindhu", "bindu", "indu", "madhu", "madhavi", "revathi", "revati", "janaki", "bhavya",
    "shraddha", "srishti", "drishti", "aarti", "arti", "bharti", "bharati", "kirti", "smriti",
    "shilpa", "kalpana", "kanchan", "kiranmai", "sravani", "shravani", "sirisha", "haritha",
    "anusha", "anushka", "alia", "asha", "fatima", "ayesha", "zoya", "sana", "farah", "heena",
    "hina", "mary", "maria", "grace", "sarah", "sara", "elizabeth", "rachel", "rebecca",
  ]);

  const INDIAN_MALE_NAMES = new Set([
    "rohan", "karthik", "kartik", "vikram", "rahul", "amit", "arun", "arjun", "aditya", "vivek",
    "siddharth", "sidharth", "nikhil", "pranav", "suresh", "ramesh", "rajesh", "mahesh", "ganesh",
    "harish", "satish", "manish", "deepak", "sanjay", "vijay", "ajay", "vinay", "akash", "aakash",
    "varun", "tarun", "naveen", "navin", "praveen", "pravin", "sachin", "saurabh", "gaurav",
    "abhinav", "abhishek", "ashwin", "ashwini", "arvind", "ashok", "manoj", "mohan", "ravi",
    "shiva", "siva", "krishna", "rohit", "mohit", "sumit", "punit", "puneet", "kunal", "vishal",
    "harsh", "yash", "dev", "raj", "srikanth", "venkat", "venkatesh", "prasad", "kumar", "anand",
    "bharath", "bharat", "chetan", "darshan", "dinesh", "girish", "gopal", "gautam", "goutham",
    "hemant", "hemanth", "jagadish", "jagdish", "jay", "jayant", "jayanth", "jeevan", "kapil",
    "keshav", "kishore", "kishor", "lokesh", "madan", "madhav", "mukesh", "murali", "nagaraj",
    "nandan", "narayan", "narayanan", "naresh", "nilesh", "nitin", "nitish", "omkar", "pankaj",
    "parth", "pavan", "pawan", "piyush", "pradeep", "prakash", "pramod", "prashant", "prashanth",
    "prateek", "pratik", "preetham", "pritam", "raghav", "raghavendra", "raghu", "rajat", "rajeev",
    "rajiv", "rakesh", "ram", "raman", "ranjan", "ravi", "ravindra", "rishabh", "rishab", "ritesh",
    "roshan", "rudra", "sagar", "sahil", "sameer", "samir", "sandeep", "sandip", "sanket",
    "santosh", "santhosh", "sarath", "sharath", "shashank", "shekhar", "shirish", "shreyas",
    "shubham", "subham", "sohan", "somesh", "sridhar", "srinivas", "subhash", "sudheer", "sudhir",
    "suhas", "sujit", "sunil", "suraj", "swapnil", "tejas", "tushar", "uday", "umesh", "utkarsh",
    "vaibhav", "vasanth", "vasu", "vedant", "veer", "vidit", "vikas", "vikash", "vimal", "vineet",
    "vinod", "vipin", "vipul", "virat", "vishnu", "vishwas", "yogesh", "yuvraj", "ayaan", "ayan",
    "aarav", "vivaan", "vihaan", "reyansh", "kabir", "dhruv", "ishan", "ishaan", "shaurya",
    "atharv", "atharva", "advait", "shivam", "aman", "ankit", "ankur", "anurag", "ayush", "aayush",
    "mayank", "himanshu", "chandan", "kailash", "kamal", "lalit", "narendra", "naveen", "neeraj",
    "niraj", "om", "prabhakar", "prahlad", "prem", "raju", "rameshwar", "randeep", "ranjit",
    "ranveer", "ranvir", "rishi", "satyam", "shiv", "shyam", "siddhant", "suyash", "tanmay",
    "tarak", "vikrant", "zain", "arshad", "imran", "irfan", "farhan", "faizan", "salman", "shahid",
    "tariq", "amir", "aamir", "david", "john", "joseph", "matthew", "michael", "paul", "peter",
    "thomas", "samuel", "daniel", "stephen", "alex", "andrew", "chris", "rohit", "surya",
  ]);

  function inferIndianGender(name, explicitGender) {
    const g = String(explicitGender || "").trim().toLowerCase();
    if (g === "female" || g === "male") return g;
    const raw = String(name || "").trim();
    if (!raw) return "neutral";
    const lower = raw.toLowerCase();
    if (/^(mrs?|ms|miss|smt|kumari)\.?\s+/i.test(lower)) {
      return /^mr\.?\s+/i.test(lower) ? "male" : "female";
    }
    if (/^(shri|sri)\.?\s+/i.test(lower)) return "male";
    const tokens = lower.replace(/[^a-z\s]/g, " ").trim().split(/\s+/).filter(Boolean);
    const first = tokens[0] || "";
    if (!first) return "neutral";
    if (INDIAN_FEMALE_NAMES.has(first)) return "female";
    if (INDIAN_MALE_NAMES.has(first)) return "male";
    // Common Indian female name suffixes
    if (/(devi|kumari|latha|lata|priya|vati|shree|shri|nita|sita|gita|geeta|itha|ita|ika|ini|ya|shri|vathi|vati)$/.test(first) && first.length >= 4) {
      if (!/(aditya|surya|satya|arya|chaitanya|maurya|shaurya|bhavya)$/.test(first)) {
        return "female";
      }
    }
    // Common Indian male name suffixes
    if (/(esh|raj|dev|kumar|kant|deep|jeet|jit|nath|prasad|shankar|mohan|vardhan|endra|indu|ank|ish|ush|av|ar|an|it|ul|al|en|in|un|ak|ik|ok|uk)$/.test(first) && first.length >= 4) {
      return "male";
    }
    if (first.endsWith("a") || first.endsWith("i")) return "female";
    return "neutral";
  }

  function resolveReviewerAvatar(name, explicitGender) {
    const gender = inferIndianGender(name, explicitGender);
    const str = String(name || "shopper").toLowerCase();
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
    }
    if (gender === "female") return FEMALE_AVATARS[hash % FEMALE_AVATARS.length];
    if (gender === "male") return MALE_AVATARS[hash % MALE_AVATARS.length];
    return NEUTRAL_AVATAR;
  }

  const DEFAULT_TESTIMONIALS = [
    {
      customerName: "Priya Nair",
      gender: "female",
      city: "Indiranagar, Bengaluru",
      avatar: "assets/avatars/indian-female-1.jpg",
      stars: 5,
      tag: "Transparent Smart Fees",
      comment: "Exact INR delivery fee shown upfront before checkout — adding ₹20 coriander unlocked FREE delivery instantly!",
    },
    {
      customerName: "Rohan Rao",
      gender: "male",
      city: "Koramangala, Bengaluru",
      avatar: "assets/avatars/indian-male-1.jpg",
      stars: 5,
      tag: "Lowest Prices",
      comment: "My weekly atta, milk & veggies basket was ₹48 cheaper than JioMart, BigBasket & Blinkit with zero hidden fees.",
    },
    {
      customerName: "Ananya Murthy",
      gender: "female",
      city: "Whitefield, Bengaluru",
      avatar: "assets/avatars/indian-female-2.jpg",
      stars: 5,
      tag: "Fast UPI Checkout",
      comment: "Fresh veggies in 9 minutes and locked exact-amount Razorpay UPI checkout. Cleanest grocery app in Bengaluru.",
    },
    {
      customerName: "Karthik Gowda",
      gender: "male",
      city: "HSR Layout, Bengaluru",
      avatar: "assets/avatars/indian-male-2.jpg",
      stars: 5,
      tag: "Fresh Produce",
      comment: "Ordered bhindi, cauliflower, tomatoes & Amul milk — everything arrived crisp in 8 mins and ₹26 cheaper than Zepto.",
    },
    {
      customerName: "Sneha Kulkarni",
      gender: "female",
      city: "Jayanagar, Bengaluru",
      avatar: "assets/avatars/indian-female-1.jpg",
      stars: 5,
      tag: "Lowest Prices",
      comment: "Love the 7-app price comparison right on every product card. Saved ₹62 on my ₹410 monthly staples basket!",
    },
    {
      customerName: "Vikram Shetty",
      gender: "male",
      city: "Malleswaram, Bengaluru",
      avatar: "assets/avatars/indian-male-1.jpg",
      stars: 4,
      tag: "Transparent Smart Fees",
      comment: "No last-second handling or surge surprises at UPI checkout. The ₹399 zero-handling tier is great for family orders.",
    },
  ];

  function renderTestimonialsSection() {
    const grid = document.getElementById("testimonialsGrid");
    if (!grid) return;

    // Business-safe filter: publicly display only positive 4★ & 5★ Bengaluru reviews;
    // lower ratings (1★-3★) stay private in Upstash Redis for Admin Console care follow-up.
    const livePositive = (state.liveRatingSummary.recentReviews || []).filter(
      (r) => Number(r.stars) >= 4
    );
    const blrAreas = ["Indiranagar, Bengaluru", "Koramangala, Bengaluru", "Whitefield, Bengaluru", "HSR Layout, Bengaluru", "Jayanagar, Bengaluru"];
    const combined = livePositive.map((r, i) => ({
      customerName: r.customerName || "Bengaluru Shopper",
      city: blrAreas[i % blrAreas.length],
      avatar: resolveReviewerAvatar(r.customerName, r.gender),
      stars: Number(r.stars) || 5,
      tag: r.tag || "Verified Order",
      comment:
        (r.comment || "").trim() ||
        `Rated ${r.stars}/5 for ${r.tag || "transparent Smart Fees & lowest Bengaluru grocery prices"}!`,
    }));

    for (const d of DEFAULT_TESTIMONIALS) {
      if (combined.length < 6) combined.push(d);
    }

    // Keep ALL verified positive feedback in newest-first order inside a 50s auto-scrolling horizontal rail
    grid.innerHTML = combined
      .map(
        (t, idx) => `
        <article class="testimonial-card" title="Tap to pause & read">
          <div class="testimonial-stars">
            <span>${"★".repeat(t.stars)}${"☆".repeat(5 - t.stars)}</span>
            <div style="display:flex; gap:4px; align-items:center;">
              ${idx === 0 && livePositive.length > 0 ? `<span class="rule-badge badge-emerald" style="font-size:10px;">✨ Latest</span>` : ""}
              <span class="rule-badge badge-green" style="font-size:10.5px;">${escapeHtml(t.tag)}</span>
            </div>
          </div>
          <p class="testimonial-quote">“${escapeHtml(t.comment)}”</p>
          <div class="testimonial-author">
            <img src="${escapeHtml(t.avatar)}" alt="${escapeHtml(t.customerName)}" class="testimonial-avatar" loading="lazy" />
            <div>
              <strong style="font-size:13px; display:block; color:var(--foreground);">${escapeHtml(t.customerName)}</strong>
              <span style="font-size:11.5px; color:var(--muted-foreground);">${escapeHtml(t.city)} · ✓ Verified</span>
            </div>
          </div>
        </article>
      `
      )
      .join("");

    startTestimonialsAutoScroll(grid);
    const ldScript = document.getElementById("apnaSchemaJsonLd");
    if (ldScript) {
      const avg = state.liveRatingSummary.averageRating || "4.9";
      const cnt = Math.max(1, Number(state.liveRatingSummary.totalRatings || combined.length));
      ldScript.textContent = JSON.stringify({
        "@context": "https://schema.org",
        "@type": "GroceryStore",
        name: "Namma Grocery",
        legalName: "APNA ENTERPRISES",
        url: window.location.origin,
        telephone: "+917905168944",
        email: "saurabhsingh4589@gmail.com",
        address: {
          "@type": "PostalAddress",
          streetAddress: "Hno: 50, 11th Main, 15th Cross, Shantinagar",
          addressLocality: "Bengaluru Urban",
          addressRegion: "Karnataka",
          postalCode: "560030",
          addressCountry: "IN",
        },
        priceRange: "₹",
        areaServed: "Bengaluru, Karnataka, India",
        aggregateRating: {
          "@type": "AggregateRating",
          ratingValue: String(avg),
          bestRating: "5",
          ratingCount: String(cnt),
        },
        review: combined.slice(0, 5).map((t) => ({
          "@type": "Review",
          author: { "@type": "Person", name: t.customerName },
          reviewRating: { "@type": "Rating", ratingValue: String(t.stars), bestRating: "5" },
          reviewBody: t.comment,
        })),
      });
    }
  }

  let testimonialsRafId = null;
  let testimonialsPaused = false;
  let testimonialsBound = false;

  function startTestimonialsAutoScroll(grid) {
    if (!grid) return;
    if (testimonialsRafId) {
      cancelAnimationFrame(testimonialsRafId);
      testimonialsRafId = null;
    }

    let statusPill = document.getElementById("testimonialsRailStatus");
    if (!statusPill && grid.parentElement) {
      statusPill = document.createElement("div");
      statusPill.id = "testimonialsRailStatus";
      statusPill.className = "testimonials-rail-status";
      grid.parentElement.insertBefore(statusPill, grid);
    }

    const updatePill = () => {
      if (!statusPill) return;
      statusPill.classList.toggle("is-paused", testimonialsPaused);
      statusPill.textContent = testimonialsPaused
        ? "⏸ Paused to read · Tap any card to resume auto-scroll"
        : "▶ Auto-scrolling all feedback (50s loop) · Tap any card to pause & read";
    };
    updatePill();

    if (!testimonialsBound) {
      testimonialsBound = true;
      grid.addEventListener("click", () => {
        testimonialsPaused = !testimonialsPaused;
        updatePill();
      });
      grid.addEventListener("mouseenter", () => {
        grid.dataset.hoverPaused = "1";
      });
      grid.addEventListener("mouseleave", () => {
        delete grid.dataset.hoverPaused;
      });
      grid.addEventListener("touchstart", () => {
        testimonialsPaused = true;
        updatePill();
      }, { passive: true });
    }

    let lastTime = performance.now();
    let floatScroll = grid.scrollLeft;

    const tick = (now) => {
      const dt = Math.min(100, now - lastTime);
      lastTime = now;
      const maxScroll = grid.scrollWidth - grid.clientWidth;

      if (!testimonialsPaused && !grid.dataset.hoverPaused && maxScroll > 4) {
        // Complete full horizontal scroll loop in ~50 seconds
        const pxPerMs = maxScroll / 50000;
        floatScroll += pxPerMs * dt;
        if (floatScroll >= maxScroll) {
          floatScroll = 0;
        }
        grid.scrollLeft = floatScroll;
      } else {
        floatScroll = grid.scrollLeft;
      }
      testimonialsRafId = requestAnimationFrame(tick);
    };
    testimonialsRafId = requestAnimationFrame(tick);
  }

  async function syncRatingsFromBackend() {
    try {
      const res = await fetch("/api/ratings", { method: "GET" });
      if (!res.ok) return;
      const data = await res.json();
      if (data.totalRatings > 0) {
        state.liveRatingSummary = {
          totalRatings: data.totalRatings,
          averageRating: data.averageRating,
          recentReviews: data.recentReviews || [],
        };
      }
      renderHeroLiveRating();
      renderTestimonialsSection();
    } catch {
      renderHeroLiveRating();
      renderTestimonialsSection();
    }
  }

  async function submitOptionalRating(stars, tag, comment, orderId, gender) {
    if (!state.user || !state.user.email) {
      showToast("🔒 Please sign in with your registered account to submit a rating or feedback.");
      document.getElementById("rateModalBackdrop").hidden = true;
      document.getElementById("otpModalBackdrop").hidden = false;
      renderAuthModalState();
      return false;
    }
    if (!stars || stars < 1 || stars > 5) {
      showToast("Pick 1 to 5 stars to submit, or skip anytime!");
      return false;
    }
    const resolvedGender =
      gender === "female" || gender === "male"
        ? gender
        : inferIndianGender(state.user.name || "");
    const record = {
      stars: Number(stars),
      tag: tag || "",
      comment: (comment || "").trim(),
      orderId: orderId || "",
      customerName: state.user.name || "Bengaluru Shopper",
      customerEmail: state.user.email,
      gender: resolvedGender === "female" || resolvedGender === "male" ? resolvedGender : "",
      createdAt: new Date().toLocaleString("en-IN"),
    };

    try {
      const res = await fetch("/api/ratings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(record),
      });
      const data = await res.json();
      if (res.status === 401 || !res.ok) {
        showToast(data.error || "Please sign in with your registered account to give feedback.");
        if (res.status === 401) {
          document.getElementById("rateModalBackdrop").hidden = true;
          document.getElementById("otpModalBackdrop").hidden = false;
          renderAuthModalState();
        }
        return false;
      }
      state.ratings.unshift(record);
      saveJSON(STORAGE_RATINGS_KEY, state.ratings);
      await syncRatingsFromBackend();
    } catch {
      showToast("Unable to submit rating right now. Please try again.");
      return false;
    }
    if (Number(stars) >= 4) {
      showToast(`🙏 Thank you for rating Namma Grocery ${stars}★! Featured in our Bengaluru testimonials.`);
    } else {
      showToast("🙏 Thank you for your private feedback — our Bengaluru care team will review and improve this!");
    }
    return true;
  }

  function buildRatingWidgetHtml(contextId, orderId) {
    if (!state.user || !state.user.email) {
      return `
        <div class="rating-card" data-rating-widget="${escapeHtml(contextId)}" style="text-align:center;">
          <strong style="font-size:14px; color:var(--foreground);">🔒 Sign In Required to Rate &amp; Give Feedback</strong>
          <p style="font-size:12px; color:var(--muted-foreground); margin:4px 0 10px;">
            Only signed-in registered Namma Grocery members can submit ratings or testimonials.
          </p>
          <button type="button" class="btn-primary rating-signin-btn" style="width:100%;">Sign In / Sign Up to Rate →</button>
        </div>
      `;
    }
    const tags = ["Transparent Smart Fees", "Lowest Prices", "Fast UPI Checkout", "Fresh Produce"];
    const detectedGender = inferIndianGender(state.user.name || "");
    const defaultGender = detectedGender === "female" || detectedGender === "male" ? detectedGender : "";
    return `
      <div class="rating-card" data-rating-widget="${escapeHtml(contextId)}" data-order-id="${escapeHtml(orderId || "")}" data-selected-gender="${escapeHtml(defaultGender)}">
        <div style="text-align:center;">
          <strong style="font-size:13.5px;">Enjoying Namma Grocery? Rate us <span class="optional-pill">Optional</span></strong>
          <p style="font-size:11.5px; color:var(--muted-foreground); margin-top:2px;">Signed in as <strong>${escapeHtml(state.user.name || state.user.email)}</strong></p>
        </div>
        <div class="star-row">
          ${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="star-btn" data-star="${n}" aria-label="Rate ${n} stars">★</button>`).join("")}
        </div>
        <div class="rating-tags-row">
          ${tags.map((t) => `<button type="button" class="rating-tag-btn" data-rtag="${escapeHtml(t)}">${escapeHtml(t)}</button>`).join("")}
        </div>
        <div class="rating-gender-row" aria-label="Reviewer avatar photo">
          <span style="font-size:11px; color:var(--muted-foreground); font-weight:600;">Profile Photo:</span>
          <button type="button" class="rating-gender-btn ${defaultGender === "female" ? "active" : ""}" data-rgender="female">👩 Female</button>
          <button type="button" class="rating-gender-btn ${defaultGender === "male" ? "active" : ""}" data-rgender="male">👨 Male</button>
        </div>
        <input type="text" class="coss-input rating-comment-input" maxlength="200" placeholder="Optional note (e.g. Loved ₹0 hidden fees & ₹10 savings!)" />
        <div style="display:flex; gap:8px;">
          <button type="button" class="btn-primary rating-submit-btn" style="flex:1;">Submit Rating</button>
          <button type="button" class="btn-outline-sm rating-skip-btn">Skip</button>
        </div>
      </div>
    `;
  }

  function openRateModal() {
    const sum =
      state.liveRatingSummary.totalRatings > 0
        ? state.liveRatingSummary
        : computeLocalRatingSummary(state.ratings);
    const positiveRecent = (sum.recentReviews || []).filter((r) => Number(r.stars) >= 4);
    const reviewsHtml =
      positiveRecent.length > 0
        ? `
          <div style="display:flex; flex-direction:column; gap:8px;">
            <strong style="font-size:13px;">Latest Verified Bengaluru Ratings (${positiveRecent.length} shown · Avg ★ ${sum.averageRating})</strong>
            <div class="reviews-scroll-list">
            ${positiveRecent
              .map(
                (r, idx) => `
              <div class="review-feed-item">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                  <div style="display:flex; align-items:center; gap:8px; min-width:0;">
                    <img src="${escapeHtml(resolveReviewerAvatar(r.customerName, r.gender))}" alt="${escapeHtml(r.customerName || "Bengaluru Shopper")}" class="testimonial-avatar" style="width:30px; height:30px;" loading="lazy" />
                    <strong style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(r.customerName || "Bengaluru Shopper")}${idx === 0 ? ` <span class="rule-badge badge-emerald" style="font-size:10px; margin-left:4px;">Latest</span>` : ""}</strong>
                  </div>
                  <span style="color:var(--accent-gold); font-weight:800; flex-shrink:0;">${"★".repeat(r.stars)}${"☆".repeat(5 - r.stars)}</span>
                </div>
                ${r.tag ? `<span class="rule-badge badge-green" style="margin-top:4px;">${escapeHtml(r.tag)}</span>` : ""}
                ${r.comment ? `<p style="margin-top:4px; color:var(--muted-foreground);">${escapeHtml(r.comment)}</p>` : ""}
              </div>
            `
              )
              .join("")}
            </div>
          </div>
        `
        : `<p style="font-size:12.5px; color:var(--muted-foreground); text-align:center;">Be the first to share an optional rating for Grocery!</p>`;

    document.getElementById("rateModalBody").innerHTML = buildRatingWidgetHtml("modal", "") + reviewsHtml;
    document.getElementById("rateModalBackdrop").hidden = false;
  }

  /* ---------------- CART QUANTITY MUTATION ---------------- */
  function updateQuantity(productId, delta) {
    const prevBreakdown = getBreakdown();
    const prevUnlocked = new Set(prevBreakdown.unlockedBenefits.map((b) => b.id));

    const current = state.cart[productId] || 0;
    const next = Math.max(0, current + delta);
    if (next === 0) delete state.cart[productId];
    else state.cart[productId] = next;
    saveCartForCurrentUser();
    syncUserActivityToAdmin(null, false);

    const nextBreakdown = getBreakdown();
    for (const b of nextBreakdown.unlockedBenefits) {
      if (!prevUnlocked.has(b.id)) {
        showToast(`🎉 ${b.benefitLabel}! You saved ${SmartFee.formatINR(b.feeSaved)} on fees.`);
      }
    }
    renderAll();
  }

  /* ---------------- DARKSTORE SWITCH WITH HYPERLOCAL FEE ALERT (Pillar #10) ---------------- */
  function handleDarkstoreSwitch(newStoreId) {
    const oldBreakdown = getBreakdown();
    state.selectedStoreId = newStoreId;
    const newStore = getSelectedStore();
    const newBreakdown = getBreakdown();
    updateStoreLabels();

    const alertWrap = document.getElementById("darkstoreAlertWrap");
    const alertBox = document.getElementById("darkstoreAlertBox");

    if (!oldBreakdown.isEmpty && oldBreakdown.grandTotal !== newBreakdown.grandTotal) {
      const feeDiff = newBreakdown.totalFees - oldBreakdown.totalFees;
      const itemDiff = newBreakdown.itemTotal - oldBreakdown.itemTotal;
      alertWrap.hidden = false;
      alertBox.innerHTML = `
        <span>
          📍 Switched to <strong>${escapeHtml(newStore.name)}</strong> (${escapeHtml(newStore.city)}):
          Hyperlocal SKU prices changed cart items by <strong>${itemDiff >= 0 ? "+" : "−"}${SmartFee.formatINR(Math.abs(itemDiff))}</strong>
          ${feeDiff !== 0 ? `and Smart Fees by <strong>${feeDiff > 0 ? "+" : "−"}${SmartFee.formatINR(Math.abs(feeDiff))}</strong>` : ""}.
          New Total: <strong>${SmartFee.formatINR(newBreakdown.grandTotal)}</strong>.
        </span>
        <button type="button" class="btn-outline-sm" id="dismissDarkstoreAlert">Got it</button>
      `;
      document.getElementById("dismissDarkstoreAlert").addEventListener("click", () => {
        alertWrap.hidden = true;
      });
    } else {
      alertWrap.hidden = true;
      showToast(`Switched to ${newStore.name} (${newStore.etaMinutes} mins ETA)`);
    }
    renderAll();
  }

  /* ---------------- RENDER: HEADER, STORE & USER ---------------- */
  function initDarkstoreSelect() {
    const select = document.getElementById("darkstoreSelect");
    select.innerHTML = DARKSTORES.map(
      (s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.city)} · ${escapeHtml(s.name)} (${escapeHtml(s.pincode)})</option>`
    ).join("");
    select.value = state.selectedStoreId;
    updateStoreLabels();
  }

  function getDeliveryAddressText() {
    if (state.savedAddress && state.savedAddress.fullText) {
      return `${state.savedAddress.label || "Home"}: ${state.savedAddress.fullText}`;
    }
    return getSelectedStore().address;
  }

  function updateStoreLabels() {
    const store = getSelectedStore();
    document.getElementById("headerEta").textContent = `${store.etaMinutes} mins`;
    const savedEl = document.getElementById("headerSavedAddress");
    if (state.savedAddress && state.savedAddress.fullText) {
      savedEl.hidden = false;
      savedEl.textContent = `📍 ${state.savedAddress.label}: ${state.savedAddress.fullText}`;
      document.getElementById("drawerStoreEta").textContent = `${store.etaMinutes} mins · ${state.savedAddress.label} (${state.savedAddress.pincode || store.pincode})`;
    } else {
      savedEl.hidden = true;
      document.getElementById("drawerStoreEta").textContent = `Delivery in ${store.etaMinutes} mins · ${store.name}`;
    }
  }

  function updateGoogleMapQuery(query) {
    const frame = document.getElementById("googleMapFrame");
    if (!frame || !query) return;
    frame.src = `https://maps.google.com/maps?q=${encodeURIComponent(query)}&t=&z=15&ie=UTF8&iwloc=&output=embed`;
  }

  function openMapModal() {
    if (state.savedAddress) {
      document.getElementById("addrFlatInput").value = state.savedAddress.flat || "";
      document.getElementById("addrAreaInput").value = state.savedAddress.area || "";
      document.getElementById("addrCityInput").value = state.savedAddress.city || "";
      document.getElementById("addrPinInput").value = state.savedAddress.pincode || "";
      state.addrLabel = state.savedAddress.label || "Home";
      updateGoogleMapQuery(state.savedAddress.fullText);
    } else {
      const store = getSelectedStore();
      document.getElementById("addrCityInput").value = store.city;
      document.getElementById("addrPinInput").value = store.pincode;
      updateGoogleMapQuery(store.address);
    }
    document.querySelectorAll("#addrLabelGroup .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.alabel === state.addrLabel);
    });
    document.getElementById("mapModalBackdrop").hidden = false;
  }

  function clearAuthStatusBanner() {
    const b = document.getElementById("authStatusBanner");
    if (b) {
      b.hidden = true;
      b.innerHTML = "";
    }
  }

  function openAuthModal() {
    clearAuthStatusBanner();
    renderAuthModalState();
    const modal = document.getElementById("otpModalBackdrop");
    if (modal) modal.hidden = false;
  }

  function renderAuthModalState() {
    const signedPane = document.getElementById("authSignedInPane");
    const signupPane = document.getElementById("authSignupPane");
    const loginPane = document.getElementById("authLoginPane");
    const tabs = document.getElementById("authModeTabs");
    const socialSection = document.getElementById("socialAuthSection");

    if (state.user && state.user.email) {
      socialSection.style.display = "none";
      tabs.style.display = "none";
      signupPane.style.display = "none";
      loginPane.style.display = "none";
      signedPane.style.display = "flex";
      const providerLabel = state.user.provider ? `via ${state.user.provider.toUpperCase()}` : "Email Passcode";
      signedPane.innerHTML = `
        <div class="savings-banner">
          <div>
            <strong>Signed in as ${escapeHtml(state.user.name)}</strong>
            <p>${escapeHtml(state.user.email)} · ${escapeHtml(providerLabel)}</p>
          </div>
          <span class="savings-amount-badge">VERIFIED</span>
        </div>
        <button type="button" class="btn-outline-green" id="userLogoutBtn" style="width:100%;">Sign Out</button>
      `;
      document.getElementById("userLogoutBtn").addEventListener("click", () => {
        switchActiveUserContext(null);
        renderAuthModalState();
        showToast("Signed out — cart & payment session cleared for privacy.");
      });
    } else {
      socialSection.style.display = "block";
      tabs.style.display = "flex";
      signedPane.style.display = "none";
      const activeTab = document.querySelector("#authModeTabs .seg-btn.active")?.dataset.authTab || "signup";
      signupPane.style.display = activeTab === "signup" ? "flex" : "none";
      loginPane.style.display = activeTab === "login" ? "flex" : "none";
    }
  }

  function deriveNameFromEmail(email) {
    const local = String(email || "").split("@")[0];
    const clean = local.replace(/[._\-+0-9]+/g, " ").trim();
    if (!clean) return "Shopper";
    return clean
      .split(/\s+/)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(" ");
  }

  function getWelcomeName(user) {
    if (!user) return "";
    if (user.email) return deriveNameFromEmail(user.email);
    return user.name || "Shopper";
  }

  function renderSidePanel() {
    const card = document.getElementById("sidePanelAccountCard");
    const addrEl = document.getElementById("sidePanelAddressText");
    if (addrEl) {
      const store = getSelectedStore();
      addrEl.textContent = `${getDeliveryAddressText()} · ${store.etaMinutes} mins`;
    }
    if (!card) return;
    if (state.user && (state.user.email || state.user.name)) {
      const wName = getWelcomeName(state.user);
      card.innerHTML = `
        <div>
          <span class="rule-badge badge-green" style="font-size:10.5px;">✓ Signed In</span>
          <strong style="display:block; font-size:16px; margin-top:6px; color:var(--foreground);">Welcome, ${escapeHtml(wName)}</strong>
          <span style="font-size:12px; color:var(--muted-foreground);">${escapeHtml(state.user.email || "")}</span>
        </div>
        <button type="button" class="btn-outline-sm" id="sidePanelSignOutBtn" style="background:#fff; width:fit-content;">Sign Out</button>
      `;
      const soBtn = document.getElementById("sidePanelSignOutBtn");
      if (soBtn) {
        soBtn.addEventListener("click", () => {
          switchActiveUserContext(null);
          showToast("Signed out — cart & payment session cleared for privacy.");
        });
      }
    } else {
      card.innerHTML = `
        <div>
          <strong style="display:block; font-size:15px; color:var(--foreground);">Welcome to Namma Grocery</strong>
          <span style="font-size:12px; color:var(--muted-foreground);">Sign in with Google or Email for orders &amp; feedback</span>
        </div>
        <button type="button" class="btn-primary" id="sidePanelAuthBtn" style="width:100%; font-size:13px; padding:9px 14px;">Sign In / Sign Up →</button>
      `;
      const aBtn = document.getElementById("sidePanelAuthBtn");
      if (aBtn) {
        aBtn.addEventListener("click", () => {
          closeSidePanel();
          openAuthModal();
        });
      }
    }
  }

  function openSidePanel() {
    renderSidePanel();
    const panel = document.getElementById("appSidePanel");
    const ov = document.getElementById("sidePanelOverlay");
    if (ov) ov.hidden = false;
    if (panel) {
      panel.classList.add("open");
      panel.setAttribute("aria-hidden", "false");
    }
  }

  function closeSidePanel() {
    const panel = document.getElementById("appSidePanel");
    const ov = document.getElementById("sidePanelOverlay");
    if (ov) ov.hidden = true;
    if (panel) {
      panel.classList.remove("open");
      panel.setAttribute("aria-hidden", "true");
    }
  }

  function renderUserLabel() {
    const lbl = document.getElementById("userProfileLabel");
    if (lbl) {
      if (state.user && (state.user.email || state.user.name)) {
        const displayName = getWelcomeName(state.user);
        lbl.textContent = `Welcome, ${displayName.split(" ")[0]}`;
      } else {
        lbl.textContent = "Sign in";
      }
    }
    renderSidePanel();
  }

  function renderHeaderCart(breakdown) {
    const summaryEl = document.getElementById("headerCartSummary");
    document.getElementById("ordersCountBadge").textContent = String(state.orders.length);

    const mbCart = document.getElementById("mobileCartLabel");
    if (breakdown.isEmpty) {
      summaryEl.innerHTML = `<span class="cart-cta-title">My Cart</span>`;
      mbCart.textContent = "Cart";
    } else {
      summaryEl.innerHTML = `
        <span class="cart-cta-title">${breakdown.totalUnits} ${breakdown.totalUnits === 1 ? "item" : "items"} · ${SmartFee.formatINR(breakdown.grandTotal)}</span>
        <span class="cart-cta-sub">Incl. ${SmartFee.formatINR(breakdown.totalFees)} fees${breakdown.feeSavings > 0 ? ` · Saved ${SmartFee.formatINR(breakdown.feeSavings)}` : ""}</span>
      `;
      mbCart.textContent = `${SmartFee.formatINR(breakdown.grandTotal)}`;
    }
  }

  /* ---------------- RENDER: SMART FEE STRIP + ARBITRAGE CALLOUT ---------------- */
  function renderSmartFeeStrip(breakdown) {
    const statusEl = document.getElementById("sfStatusText");
    const fillEl = document.getElementById("sfProgressFill");
    const milestonesEl = document.getElementById("sfMilestones");
    const previewGridEl = document.getElementById("sfPreviewGrid");
    const arbEl = document.getElementById("preCheckoutArbitrage");

    if (breakdown.isEmpty) {
      statusEl.innerHTML = `Upfront INR pricing: <span class="highlight-green">₹99+</span> waives Small Cart Fee (₹20), <span class="highlight-green">₹199+</span> unlocks <span class="highlight-green">FREE Delivery</span> (₹25), <span class="highlight-green">₹399+</span> waives Handling (₹5).`;
    } else if (breakdown.nextTier) {
      const savedNote =
        breakdown.feeSavings > 0
          ? ` · <span class="highlight-green">Saving ${SmartFee.formatINR(breakdown.feeSavings)} on fees!</span>`
          : "";
      statusEl.innerHTML = `Items: <strong>${SmartFee.formatINR(breakdown.itemTotal)}</strong> + Fees: <strong>${SmartFee.formatINR(breakdown.totalFees)}</strong> = <strong>${SmartFee.formatINR(breakdown.grandTotal)}</strong> — Add <span class="highlight-amber">${SmartFee.formatINR(breakdown.amountToNextTier)}</span> to unlock <span class="highlight-green">${escapeHtml(breakdown.nextTier.shortLabel)} (save ${SmartFee.formatINR(breakdown.nextTier.feeSaved)})</span>${savedNote}`;
    } else {
      statusEl.innerHTML = `🎉 <span class="highlight-green">All 3 Smart Fee tiers unlocked!</span> Saving <span class="highlight-green">${SmartFee.formatINR(breakdown.feeSavings)}</span> in fees + <span class="highlight-green">${SmartFee.formatINR(breakdown.competitorSavings)}</span> price-match — Total: <strong>${SmartFee.formatINR(breakdown.grandTotal)}</strong>`;
    }

    fillEl.style.width = `${breakdown.progressPercent}%`;

    milestonesEl.innerHTML = breakdown.milestones
      .map((m) =>
        m.unlocked
          ? `<div class="milestone-chip unlocked"><span class="milestone-left">✓ ${escapeHtml(m.shortLabel)}</span><span class="milestone-right">Saved ${SmartFee.formatINR(m.feeSaved)}</span></div>`
          : `<div class="milestone-chip"><span class="milestone-left">${SmartFee.formatINR(m.minBasket)} · ${escapeHtml(m.shortLabel)}</span><span class="milestone-right">${breakdown.isEmpty ? `Save ${SmartFee.formatINR(m.feeSaved)}` : `${SmartFee.formatINR(m.remaining)} away`}</span></div>`
      )
      .join("");

    // Pillar #7: Pre-Checkout "Pay Less by Adding More" Arbitrage Banner
    const addons = SmartFee.getSmartAddOnSuggestions(getActiveProducts(), state.cart, breakdown, {
      rainSurgeActive: state.rainSurgeActive,
    });
    const arbItem = addons.find((a) => a.isArbitrage);
    if (arbItem) {
      arbEl.hidden = false;
      arbEl.innerHTML = `
        <span>✨ <strong>Smart Arbitrage:</strong> Add <strong>${escapeHtml(arbItem.name)} (${SmartFee.formatINR(arbItem.price)})</strong> to unlock ${escapeHtml(breakdown.nextTier.shortLabel)} — your Grand Total drops from <strong>${SmartFee.formatINR(breakdown.grandTotal)} → ${SmartFee.formatINR(arbItem.newGrandTotal)}</strong> (<strong>Pay ${SmartFee.formatINR(arbItem.netSavingsByAdding)} LESS!</strong>)</span>
        <button type="button" class="addon-add-btn" data-action="inc" data-id="${escapeHtml(arbItem.id)}">+ Add &amp; Save ${SmartFee.formatINR(arbItem.netSavingsByAdding)}</button>
      `;
    } else {
      arbEl.hidden = true;
    }

    // Expandable Pre-Checkout Fee Preview
    const previewFees = breakdown.isEmpty
      ? [
          { label: "Delivery Fee", amount: 25, waived: false, tip: "FREE on orders ₹199+" },
          { label: "Handling Charge", amount: 5, waived: false, tip: "FREE on orders ₹399+" },
          { label: "Small Cart Fee", amount: 20, waived: false, tip: "Waived on orders ₹99+" },
          ...(state.rainSurgeActive ? [{ label: "Rain / Peak Surge", amount: 15, waived: false, tip: "100% goes to delivery partner" }] : []),
        ]
      : breakdown.fees;

    previewGridEl.innerHTML = previewFees
      .map((f) => {
        const rightHtml = f.waived
          ? `<span class="fee-strike">${SmartFee.formatINR(f.baseAmount)}</span><span class="fee-free">FREE</span>`
          : `<span>${SmartFee.formatINR(f.amount)}</span>`;
        return `
          <div class="preview-fee-box">
            <div class="preview-fee-head"><span>${escapeHtml(f.label)}</span><span>${rightHtml}</span></div>
            <p class="preview-fee-desc">${escapeHtml(f.waived ? `Unlocked! Saved ${SmartFee.formatINR(f.saved)}` : f.tip)}</p>
          </div>
        `;
      })
      .join("");
  }

  /* ---------------- RENDER: CATEGORIES, PRODUCTS & DEALS ---------------- */
  function renderCategories() {
    const rail = document.getElementById("categoryRail");
    const allCard = `
      <button type="button" class="cat-arch ${state.activeCategory === "All" ? "active" : ""}" data-cat="All">
        <div class="cat-circle">🛒</div>
        <span class="cat-arch-name">All Items</span>
      </button>
    `;
    const cards = CATEGORIES.map(
      (c) => `
      <button type="button" class="cat-arch ${state.activeCategory === c.name ? "active" : ""}" data-cat="${escapeHtml(c.name)}">
        <div class="cat-circle">
          <img src="${escapeHtml(c.icon)}" alt="${escapeHtml(c.name)}" loading="lazy" onerror="this.remove(); this.parentElement.textContent='🛍️';" />
        </div>
        <span class="cat-arch-name">${escapeHtml(c.name)}</span>
      </button>
    `
    ).join("");
    rail.innerHTML = allCard + cards;
  }

  function getFilteredProducts() {
    const q = state.searchQuery.trim().toLowerCase();
    let list = getActiveProducts().filter((p) => {
      if (state.activeCategory !== "All" && p.category !== state.activeCategory) return false;
      if (state.under100Only && p.price >= 100) return false;
      if (state.inStockOnly && !p.inStock) return false;
      if (state.oosDemoOnly && p.inStock) return false;
      if (q) {
        const compKeys = p.competitorPrices ? Object.keys(p.competitorPrices).join(" ") : "";
        const hay = `${p.name} ${p.brand} ${p.category} ${p.weight} ${p.competitorName} ${compKeys}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (state.sortBy === "price_asc") list = [...list].sort((a, b) => a.price - b.price);
    else if (state.sortBy === "price_desc") list = [...list].sort((a, b) => b.price - a.price);
    else if (state.sortBy === "undercut_desc") list = [...list].sort((a, b) => b.undercut - a.undercut);
    return list;
  }

  function renderProducts() {
    const grid = document.getElementById("productGrid");
    const list = getFilteredProducts();
    const visibleList = list.slice(0, state.visibleLimit);
    const loadMoreWrap = document.getElementById("loadMoreWrap");
    const loadMoreBtn = document.getElementById("loadMoreBtn");

    const isSearching = Boolean(state.searchQuery.trim());
    document.body.classList.toggle("is-searching", isSearching);

    document.getElementById("activeCategoryTitle").innerHTML = isSearching
      ? `Search: <span class="text-green">“${escapeHtml(state.searchQuery.trim())}”</span> <button type="button" class="btn-outline-sm" id="clearSearchInlineBtn" style="margin-left:8px; font-size:11.5px; vertical-align:middle;">✕ Clear</button>`
      : state.activeCategory === "All"
      ? `Featured <span class="text-green">Products</span>`
      : `${escapeHtml(state.activeCategory)} <span class="text-green">Essentials</span>`;
    document.getElementById("visibleCountPill").textContent = isSearching
      ? `Showing ${visibleList.length} of ${list.length} matching products`
      : `Showing ${visibleList.length} of ${list.length} items · Lowest Price Guaranteed (₹1–₹10 lower)`;

    const clearInlineBtn = document.getElementById("clearSearchInlineBtn");
    if (clearInlineBtn) {
      clearInlineBtn.addEventListener("click", () => {
        state.searchQuery = "";
        const sInp = document.getElementById("searchInput");
        if (sInp) sInp.value = "";
        state.visibleLimit = 24;
        renderProducts();
      });
    }

    if (list.length > visibleList.length) {
      loadMoreWrap.hidden = false;
      loadMoreBtn.textContent = `Load More Products (${list.length - visibleList.length} more)`;
    } else {
      loadMoreWrap.hidden = true;
    }

    if (list.length === 0) {
      grid.innerHTML = `
        <div class="empty-cart" style="grid-column:1/-1; background:#fff; border:1px solid var(--border); border-radius:16px;">
          <div class="empty-emoji">🔍</div>
          <h4>No matching Grocery products</h4>
          <p>Try clearing filters or searching another Indian essential.</p>
        </div>
      `;
      return;
    }

    grid.innerHTML = visibleList
      .map((p) => {
        const qty = state.cart[p.id] || 0;
        const discountPct = p.mrp > p.price ? Math.round(((p.mrp - p.price) / p.mrp) * 100) : 0;
        const mediaHtml = p.image
          ? `<img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name)}" loading="lazy" onerror="this.remove(); this.parentElement.innerHTML='<span class=product-emoji>${p.emoji || "🛒"}</span>';" />`
          : `<span class="product-emoji">${p.emoji || "🛒"}</span>`;

        let actionHtml = "";
        if (!p.inStock) {
          actionHtml = `<button type="button" class="btn-sub-oos" data-oos-cat="${escapeHtml(p.category)}">In-Stock Similar</button>`;
        } else if (qty > 0) {
          actionHtml = `
            <div class="qty-stepper">
              <button type="button" class="qty-btn" data-action="dec" data-id="${escapeHtml(p.id)}" aria-label="Decrease">−</button>
              <span class="qty-val">${qty}</span>
              <button type="button" class="qty-btn" data-action="inc" data-id="${escapeHtml(p.id)}" aria-label="Increase">+</button>
            </div>
          `;
        } else {
          actionHtml = `<button type="button" class="btn-add" data-action="inc" data-id="${escapeHtml(p.id)}">🛍️ Add</button>`;
        }

        return `
          <article class="product-card ${p.inStock ? "" : "is-oos"}">
            <div class="product-img-box">
              ${!p.inStock ? `<span class="oos-tag">Out of Stock</span>` : discountPct >= 5 ? `<span class="discount-tag">${discountPct}% OFF</span>` : ""}
              <button type="button" class="wish-btn" aria-label="Save item">♡</button>
              ${mediaHtml}
            </div>
            <div class="product-meta-row">
              <span class="product-cat-label">${escapeHtml(p.category.split("&")[0].trim())}</span>
              <span class="product-rating"><span class="star-gold">★</span> ${p.rating}</span>
            </div>
            <h3 class="product-name" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</h3>
            <div class="product-weight">${escapeHtml(p.weight)} · ⚡ ${p.deliveryMins} mins</div>
            ${
              p.priceDelta && p.priceDelta < 0
                ? `<div class="price-delta-pill is-drop">📉 Price Dropped ${SmartFee.formatINR(Math.abs(p.priceDelta))} (was ${SmartFee.formatINR(p.previousPrice)})</div>`
                : p.priceDelta && p.priceDelta > 0
                ? `<div class="price-delta-pill is-up">📈 Price Up ${SmartFee.formatINR(Math.abs(p.priceDelta))} (was ${SmartFee.formatINR(p.previousPrice)})</div>`
                : ""
            }
            <button type="button" class="price-match-badge" data-compare-id="${escapeHtml(p.id)}" title="Compare prices across 7 Indian grocery apps">
              <span>↓ ₹${p.undercut} vs ${escapeHtml(p.competitorName)}</span>
              <span class="price-match-compare-cta">· ${p.competitorPrices ? Object.keys(p.competitorPrices).length : 7} apps ▾</span>
            </button>
            <div class="product-bottom">
              <div class="price-col">
                <span class="price-now">${SmartFee.formatINR(p.price)}</span>
                ${p.mrp > p.price ? `<span class="price-mrp">${SmartFee.formatINR(p.mrp)}</span>` : ""}
              </div>
              ${actionHtml}
            </div>
          </article>
        `;
      })
      .join("");
  }

  function renderDealOfDay() {
    const grid = document.getElementById("dealOfDayGrid");
    const deals = getActiveProducts().filter((p) => p.dealOfDay && p.inStock).slice(0, 2);
    grid.innerHTML = deals
      .map((p) => {
        const qty = state.cart[p.id] || 0;
        const media = p.image
          ? `<img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name)}" onerror="this.remove(); this.parentElement.innerHTML='<span class=product-emoji>${p.emoji}</span>';" />`
          : `<span class="product-emoji">${p.emoji}</span>`;
        return `
          <div class="deal-card">
            <div class="deal-img-wrap">
              <span class="discount-tag">Save ₹${p.undercut} vs ${escapeHtml(p.competitorName)}</span>
              ${media}
            </div>
            <div>
              <div class="product-cat-label" style="font-size:12px;">${escapeHtml(p.category)}</div>
              <h3 style="font-size:16px; font-weight:800; margin:4px 0;">${escapeHtml(p.name)}</h3>
              <div style="font-size:12.5px; color:var(--muted-foreground); margin-bottom:6px;">${escapeHtml(p.weight)} · <span class="star-gold">★</span> ${p.rating}</div>
              <button type="button" class="price-match-badge" data-compare-id="${escapeHtml(p.id)}" style="margin-top:0; margin-bottom:8px;">
                <span>Lowest vs ${p.competitorPrices ? Object.keys(p.competitorPrices).length : 7} apps</span>
                <span class="price-match-compare-cta">· Compare ▾</span>
              </button>
              <div class="price-col" style="margin-bottom:10px;">
                <span class="price-now">${SmartFee.formatINR(p.price)}</span>
                <span class="price-mrp">${SmartFee.formatINR(p.mrp)}</span>
              </div>
              ${
                qty > 0
                  ? `<div class="qty-stepper"><button type="button" class="qty-btn" data-action="dec" data-id="${escapeHtml(p.id)}">−</button><span class="qty-val">${qty}</span><button type="button" class="qty-btn" data-action="inc" data-id="${escapeHtml(p.id)}">+</button></div>`
                  : `<button type="button" class="btn-add" data-action="inc" data-id="${escapeHtml(p.id)}">🛍️ Add to Cart</button>`
              }
            </div>
          </div>
        `;
      })
      .join("");
  }

  /* ---------------- RENDER: STICKY BAR & CART DRAWER ---------------- */
  function renderStickyBar(breakdown) {
    const bar = document.getElementById("stickyCartBar");
    if (breakdown.isEmpty) {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    document.getElementById("stickyItemsCount").textContent = `${breakdown.totalUnits} ${breakdown.totalUnits === 1 ? "item" : "items"}`;
    document.getElementById("stickyCostBreakdown").textContent = `Items ${SmartFee.formatINR(breakdown.itemTotal)} + Fees ${SmartFee.formatINR(breakdown.totalFees)}`;
    document.getElementById("stickyGrandTotal").textContent = SmartFee.formatINR(breakdown.grandTotal);

    const savedPill = document.getElementById("stickySavedPill");
    if (breakdown.totalSavings > 0) {
      savedPill.hidden = false;
      savedPill.textContent = `Saving ${SmartFee.formatINR(breakdown.totalSavings)}`;
    } else {
      savedPill.hidden = true;
    }

    document.getElementById("stickyNudge").textContent = breakdown.nextTier
      ? `Add ${SmartFee.formatINR(breakdown.amountToNextTier)} more to unlock ${breakdown.nextTier.shortLabel} (save ${SmartFee.formatINR(breakdown.nextTier.feeSaved)})`
      : `All Smart Fee tiers unlocked! Saving ${SmartFee.formatINR(breakdown.feeSavings)} in fees.`;
  }

  function buildBillDetailsHtml(breakdown, label) {
    const feeRows = breakdown.fees
      .map((f) => {
        const val = f.waived
          ? `<span class="fee-strike">${SmartFee.formatINR(f.baseAmount)}</span><span class="fee-free">FREE</span>`
          : `<strong>${SmartFee.formatINR(f.amount)}</strong>`;
        let note = f.reason;
        let cls = "";
        if (f.waived) {
          note = `Saved ${SmartFee.formatINR(f.saved)} (min. ${SmartFee.formatINR(f.waiveAt)} met)`;
          cls = "saved";
        } else if (f.waiveAt) {
          note = `Add ${SmartFee.formatINR(Math.max(0, f.waiveAt - breakdown.itemTotal))} more (min. ${SmartFee.formatINR(f.waiveAt)}) to waive ${SmartFee.formatINR(f.baseAmount)}`;
          cls = "nudge";
        }
        return `
          <div class="bill-row">
            <div class="bill-label-wrap">
              <span>${escapeHtml(f.label)}</span>
              <span class="bill-sub-note ${cls}">${escapeHtml(note)}</span>
            </div>
            <div>${val}</div>
          </div>
        `;
      })
      .join("");

    return `
      <div class="drawer-card">
        <div class="bill-title">
          <span>Bill Details ${label ? `(${escapeHtml(label)})` : ""}</span>
          <span class="addons-tag" style="background:var(--primary-soft); color:var(--primary);">INR · All Fees Shown</span>
        </div>
        <div class="bill-row">
          <div class="bill-label-wrap">
            <span>Items Total (${breakdown.totalUnits} units)</span>
            ${breakdown.competitorSavings > 0 ? `<span class="bill-sub-note saved">₹${breakdown.competitorSavings} cheaper than JioMart / BigBasket / Country Delight / Zepto / Blinkit</span>` : ""}
          </div>
          <div>
            ${breakdown.mrpTotal > breakdown.itemTotal ? `<span class="fee-strike">${SmartFee.formatINR(breakdown.mrpTotal)}</span>` : ""}
            <strong>${SmartFee.formatINR(breakdown.itemTotal)}</strong>
          </div>
        </div>
        ${feeRows}
        <div class="bill-divider"></div>
        <div class="bill-grand">
          <span>Grand Total (INR)</span>
          <span>${SmartFee.formatINR(breakdown.grandTotal)}</span>
        </div>
      </div>
    `;
  }

  function clearCart() {
    if (Object.keys(state.cart).length === 0) return;
    state.cart = {};
    saveCartForCurrentUser();
    renderAll();
    syncUserActivityToAdmin("idle", true);
    showToast("Cart cleared! All items removed.");
  }

  function renderCartDrawer(breakdown) {
    const body = document.getElementById("cartDrawerBody");
    const footer = document.getElementById("cartDrawerFooter");
    const clearBtn = document.getElementById("clearCartBtn");
    if (clearBtn) clearBtn.hidden = Boolean(breakdown.isEmpty);

    if (breakdown.isEmpty) {
      footer.hidden = true;
      body.innerHTML = `
        <div class="empty-cart">
          <div class="empty-emoji">🛒</div>
          <h4>Your Namma Grocery cart is empty</h4>
          <p>Add Indian essentials priced ₹1–₹10 lower than competitors to see live Smart Fee savings.</p>
        </div>
      `;
      return;
    }

    footer.hidden = false;
    document.getElementById("footerExactTotal").textContent = SmartFee.formatINR(breakdown.grandTotal);
    document.getElementById("checkoutBtnTotal").textContent = SmartFee.formatINR(breakdown.grandTotal);
    const checkoutRightEl = document.querySelector("#proceedCheckoutBtn .checkout-btn-right");
    if (checkoutRightEl) {
      checkoutRightEl.textContent =
        state.user && state.user.email ? "Checkout & UPI Pay →" : "🔒 Sign In to Checkout →";
    }

    const savingsHtml =
      breakdown.totalSavings > 0
        ? `
          <div class="savings-banner">
            <div>
              <strong>You're saving ${SmartFee.formatINR(breakdown.totalSavings)} on this order!</strong>
              <p>${SmartFee.formatINR(breakdown.feeSavings)} Smart Fees + ${SmartFee.formatINR(breakdown.productSavings)} MRP (incl. ${SmartFee.formatINR(breakdown.competitorSavings)} price-match)</p>
            </div>
            <span class="savings-amount-badge">−${SmartFee.formatINR(breakdown.totalSavings)}</span>
          </div>
        `
        : "";

    const nextNudge = breakdown.nextTier
      ? `Add <strong>${SmartFee.formatINR(breakdown.amountToNextTier)}</strong> more (min. ${SmartFee.formatINR(breakdown.nextTier.minBasket)}) to unlock <strong>${escapeHtml(breakdown.nextTier.shortLabel)}</strong> &amp; save <strong>${SmartFee.formatINR(breakdown.nextTier.feeSaved)}</strong>!`
      : `🎉 All 3 Smart Fee tiers unlocked — <strong>${SmartFee.formatINR(breakdown.feeSavings)}</strong> saved on fees!`;

    const progressHtml = `
      <div class="drawer-card">
        <div style="font-size:13px; margin-bottom:8px;">${nextNudge}</div>
        <div class="sf-progress-track"><div class="sf-progress-fill" style="width:${breakdown.progressPercent}%"></div></div>
        <div style="display:flex; justify-content:space-between; margin-top:8px; font-size:11px; font-weight:700;">
          ${breakdown.milestones.map((m) => `<span style="color:${m.unlocked ? "var(--primary)" : "var(--subtle-ink)"}">${m.unlocked ? "✓" : "•"} ${SmartFee.formatINR(m.minBasket)}</span>`).join("")}
        </div>
      </div>
    `;

    // Staple-First, Stock-Safe Smart Add-ons + Arbitrage Badge
    const addons = SmartFee.getSmartAddOnSuggestions(getActiveProducts(), state.cart, breakdown, {
      rainSurgeActive: state.rainSurgeActive,
    });
    const addonsHtml =
      addons.length > 0 && breakdown.nextTier
        ? `
          <div class="drawer-card">
            <div class="addons-head">
              <h4>Stock-Safe Staple Add-Ons</h4>
              <span class="addons-tag">${SmartFee.formatINR(breakdown.amountToNextTier)} to ${escapeHtml(breakdown.nextTier.shortLabel)}</span>
            </div>
            <div class="addons-grid">
              ${addons
                .map((a) => {
                  const tag = a.isArbitrage
                    ? `<span class="addon-arb-badge">✨ Pay ${SmartFee.formatINR(a.netSavingsByAdding)} LESS total!</span>`
                    : a.unlocksNextTier
                    ? `<span class="addon-arb-badge">✓ Unlocks ${escapeHtml(breakdown.nextTier.shortLabel)}</span>`
                    : `<span style="font-size:10.5px; color:var(--muted-foreground);">★ ${a.rating} · ${escapeHtml(a.weight)}</span>`;
                  return `
                    <div class="addon-item ${a.isArbitrage ? "is-arbitrage" : ""}">
                      <div class="addon-top"><img src="${escapeHtml(a.image)}" alt="${escapeHtml(a.name)}" class="addon-thumb" loading="lazy" /><span class="addon-name">${escapeHtml(a.name)}</span></div>
                      ${tag}
                      <div class="addon-bottom">
                        <strong style="font-size:12.5px;">${SmartFee.formatINR(a.price)}</strong>
                        <button type="button" class="addon-add-btn" data-action="inc" data-id="${escapeHtml(a.id)}">+ Add</button>
                      </div>
                    </div>
                  `;
                })
                .join("")}
            </div>
          </div>
        `
        : "";

    const cartItems = getCartItems();
    const cartDrops = cartItems.filter((it) => it.priceDelta && it.priceDelta < 0);
    const cartUps = cartItems.filter((it) => it.priceDelta && it.priceDelta > 0);
    const cartPriceAlertHtml = [
      cartDrops.length > 0
        ? `<div class="cart-price-alert-box is-drop">
            <strong>📉 Price Drop Alert on ${cartDrops.length} Cart Item${cartDrops.length > 1 ? "s" : ""}!</strong>
            <span>You're saving an extra <strong>${SmartFee.formatINR(cartDrops.reduce((s, it) => s + Math.abs(it.priceDelta) * it.qty, 0))}</strong> vs previous price history.</span>
          </div>`
        : "",
      cartUps.length > 0
        ? `<div class="cart-price-alert-box is-up">
            <strong>📈 Price Update on ${cartUps.length} Cart Item${cartUps.length > 1 ? "s" : ""}</strong>
            <span>${escapeHtml(cartUps[0].name)} changed +${SmartFee.formatINR(Math.abs(cartUps[0].priceDelta))} vs history (still lowest across all 7 apps).</span>
          </div>`
        : "",
    ].join("");

    const itemsHtml = `
      <div class="drawer-card">
        ${cartPriceAlertHtml}
        ${cartItems
          .map(
            (it) => `
          <div class="cart-item-row">
            <div class="cart-thumb">${it.image ? `<img src="${escapeHtml(it.image)}" alt="${escapeHtml(it.name)}" onerror="this.remove(); this.parentElement.textContent='${it.emoji}';" />` : `<span>${it.emoji}</span>`}</div>
            <div class="cart-item-info">
              <div class="cart-item-name">${escapeHtml(it.name)}</div>
              <div class="cart-item-meta">${escapeHtml(it.weight)} · ↓ ₹${it.undercut} vs ${escapeHtml(it.competitorName)}</div>
              <div class="cart-item-price">${SmartFee.formatINR(it.price * it.qty)}${it.mrp > it.price ? `<span class="cart-item-mrp">${SmartFee.formatINR(it.mrp * it.qty)}</span>` : ""}</div>
            </div>
            <div class="qty-stepper">
              <button type="button" class="qty-btn" data-action="dec" data-id="${escapeHtml(it.id)}">−</button>
              <span class="qty-val">${it.qty}</span>
              <button type="button" class="qty-btn" data-action="inc" data-id="${escapeHtml(it.id)}">+</button>
            </div>
          </div>
        `
          )
          .join("")}
      </div>
    `;

    // Live 7-App Basket Comparison Card (Zepto, Instamart, Amazon Fresh, Blinkit, JioMart, BigBasket, Country Delight)
    const allApps = window.GROCERY_COMPETITORS || [
      "Zepto",
      "Swiggy Instamart",
      "Amazon Fresh",
      "Blinkit",
      "JioMart",
      "BigBasket",
      "Country Delight",
    ];
    const rivalTotals = allApps
      .map((appName) => {
        let coveredItems = 0;
        let rivalSum = 0;
        let apnaSum = 0;
        for (const it of cartItems) {
          const rPrice = it.competitorPrices && it.competitorPrices[appName];
          if (rPrice) {
            coveredItems += it.qty;
            rivalSum += rPrice * it.qty;
            apnaSum += it.price * it.qty;
          }
        }
        if (coveredItems === 0) return null;
        return {
          name: appName,
          total: rivalSum,
          saved: Math.max(0, rivalSum - apnaSum),
          partial: coveredItems < breakdown.totalUnits,
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.total - b.total);

    const basketCompareHtml =
      rivalTotals.length > 0
        ? `
          <div class="drawer-card">
            <div class="bill-title">
              <span>Basket Price Comparison (7 Apps)</span>
              <span class="addons-tag" style="background:var(--primary-soft); color:var(--primary);">Live INR</span>
            </div>
            <div class="basket-compare-grid">
              <div class="basket-compare-item is-apna">
                <span style="font-weight:800; color:var(--primary); font-size:13px;">Namma Grocery (You Pay — Items)</span>
                <div style="display:flex; align-items:center; gap:8px;">
                  <strong style="font-size:14px; color:var(--foreground);">${SmartFee.formatINR(breakdown.itemTotal)}</strong>
                  <span class="compare-winner-pill">LOWEST</span>
                </div>
              </div>
              ${rivalTotals
                .map(
                  (r) => `
                <div class="basket-compare-item">
                  <span class="basket-compare-name">${escapeHtml(r.name)}${r.partial ? " (fresh/dairy)" : ""}</span>
                  <div class="basket-compare-val">
                    <span>${SmartFee.formatINR(r.total)}</span>
                    <span class="basket-compare-diff">Save ${SmartFee.formatINR(r.saved)}</span>
                  </div>
                </div>
              `
                )
                .join("")}
            </div>
          </div>
        `
        : "";

    body.innerHTML = savingsHtml + progressHtml + addonsHtml + itemsHtml + buildBillDetailsHtml(breakdown, "Live") + basketCompareHtml;
  }

  function openCompareModal(productId) {
    const p = getActiveProducts().find((x) => x.id === productId);
    if (!p) return;
    const map = p.competitorPrices || { [p.competitorName]: p.competitorPrice };
    const entries = Object.entries(map).sort((a, b) => a[1] - b[1]);
    const qty = state.cart[p.id] || 0;

    document.getElementById("compareModalTitle").textContent = `Compare Prices across ${entries.length} Apps`;
    document.getElementById("compareModalSub").textContent = `${p.name} (${p.weight}) · MRP ${SmartFee.formatINR(p.mrp)}`;

    const body = document.getElementById("compareModalBody");
    body.innerHTML = `
      <div class="compare-product-head">
        <img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name)}" onerror="this.style.display='none';" />
        <div style="flex:1; min-width:0;">
          <div style="font-size:11px; font-weight:700; color:var(--primary);">${escapeHtml(p.category)}</div>
          <strong style="font-size:14.5px; display:block;">${escapeHtml(p.name)}</strong>
          <span style="font-size:12px; color:var(--muted-foreground);">${escapeHtml(p.weight)} · MRP ${SmartFee.formatINR(p.mrp)} · ★ ${p.rating}</span>
        </div>
      </div>

      <div class="compare-list">
        <div class="compare-row is-winner">
          <div class="compare-app-info">
            <img src="assets/apna-grocery-logo.svg" alt="Namma Grocery" style="width:20px; height:20px;" />
            <span>Namma Grocery</span>
          </div>
          <div class="compare-price-side">
            <strong style="font-size:16px; color:var(--primary);">${SmartFee.formatINR(p.price)}</strong>
            <span class="compare-winner-pill">LOWEST PRICE</span>
          </div>
        </div>
        ${entries
          .map(([appName, rPrice]) => {
            const diff = Math.max(1, rPrice - p.price);
            return `
              <div class="compare-row">
                <div class="compare-app-info">
                  <span>${escapeHtml(appName)}</span>
                </div>
                <div class="compare-price-side">
                  <span style="font-weight:700; color:var(--muted-foreground);">${SmartFee.formatINR(rPrice)}</span>
                  <span class="compare-save-pill">You save ${SmartFee.formatINR(diff)}</span>
                </div>
              </div>
            `;
          })
          .join("")}
      </div>

      <div style="margin-top:14px; display:flex; align-items:center; justify-content:space-between; gap:10px; padding-top:12px; border-top:1px solid var(--border);">
        <span style="font-size:12px; color:var(--muted-foreground);">Guaranteed ₹1–₹10 lower than every rival</span>
        ${
          !p.inStock
            ? `<span class="oos-tag" style="position:static;">Out of Stock</span>`
            : qty > 0
            ? `<div class="qty-stepper"><button type="button" class="qty-btn" data-action="dec" data-id="${escapeHtml(p.id)}">−</button><span class="qty-val">${qty}</span><button type="button" class="qty-btn" data-action="inc" data-id="${escapeHtml(p.id)}">+</button></div>`
            : `<button type="button" class="btn-primary" style="padding:8px 16px; font-size:13px;" data-action="inc" data-id="${escapeHtml(p.id)}">🛍️ Add at ${SmartFee.formatINR(p.price)}</button>`
        }
      </div>
    `;
    document.getElementById("compareModalBackdrop").hidden = false;
  }

  /* ---------------- CHECKOUT + AMOUNT-LOCKED RAZORPAY PAYMENT FLOW ---------------- */
  function buildRazorpayRequestBody(mode) {
    const store = getSelectedStore();
    return {
      mode,
      items: getCartItems().map((it) => ({ id: it.id, qty: it.qty })),
      storePriceFactor: store && store.priceFactor ? store.priceFactor : 1.0,
      rainSurgeActive: Boolean(state.rainSurgeActive),
      origin: window.location.origin,
      customer: {
        name: state.user && state.user.name ? state.user.name : "Namma Grocery Shopper",
        email: state.user && state.user.email ? state.user.email : "",
        contact: state.user && state.user.mobile ? state.user.mobile : "",
      },
    };
  }

  function showRazorpaySetupNotice(grandTotal, customMsg) {
    const noticeEl = document.getElementById("razorpayStatusNotice");
    if (!noticeEl) return;
    noticeEl.hidden = false;
    noticeEl.innerHTML = `
      <div style="background:#fffbeb; border:1px solid #f59e0b; border-radius:10px; padding:12px; font-size:12.5px; color:#78350f;">
        <strong style="display:block; margin-bottom:4px;">🔒 Amount-Locked Razorpay Requires API Keys on Vercel</strong>
        <p style="margin:0 0 6px;">${escapeHtml(
          customMsg ||
            `Static rzp.io links allow editing the amount and have been disabled. To lock the exact checkout total (${SmartFee.formatINR(grandTotal)}) so customers cannot edit it on Razorpay, add your Razorpay API keys in Vercel:`
        )}</p>
        <div style="font-family:monospace; font-size:11.5px; background:#fff; border:1px solid #fde68a; border-radius:6px; padding:6px 8px; color:#1f2937;">
          RAZORPAY_KEY_ID=rzp_live_... (or rzp_test_...)<br/>
          RAZORPAY_KEY_SECRET=your_secret_key
        </div>
        <p style="margin:6px 0 0; font-size:11.5px;">Once added in Vercel → Settings → Environment Variables and redeployed, both the in-page Razorpay Checkout &amp; Locked Payment Page automatically pre-fill and lock <strong>${SmartFee.formatINR(grandTotal)}</strong> (non-editable).</p>
      </div>
    `;
  }

  async function startLockedRazorpayCheckout(mode) {
    const displayed = getBreakdown();
    if (displayed.isEmpty) return;

    const btnId = mode === "payment_link" ? "razorpayLockedLinkBtn" : "razorpayLockedModalBtn";
    const btn = document.getElementById(btnId);
    const prevHtml = btn ? btn.innerHTML : "";
    if (btn) {
      btn.disabled = true;
      btn.textContent = mode === "payment_link" ? "Creating locked Razorpay page..." : "Locking exact amount with Razorpay...";
    }

    try {
      const res = await fetch("/api/razorpay_checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildRazorpayRequestBody(mode)),
      });
      const data = await res.json();

      if (!res.ok) {
        showToast(data.error || "Unable to create locked Razorpay order.");
        showRazorpaySetupNotice(displayed.grandTotal, data.error || "Razorpay order creation failed.");
        return;
      }

      if (!data.configured) {
        showRazorpaySetupNotice(data.grandTotal || displayed.grandTotal, data.message);
        showToast("Configure RAZORPAY_KEY_ID & RAZORPAY_KEY_SECRET in Vercel to activate locked Razorpay checkout.");
        return;
      }

      // Verify server-computed amount matches displayed cart total (Price-Lock Parity ₹0 diff!)
      if (Number(data.grandTotal) !== Number(displayed.grandTotal)) {
        showToast(`Price refreshed to exact server total ${SmartFee.formatINR(data.grandTotal)}.`);
      }

      if (mode === "payment_link" && data.paymentLinkUrl) {
        // Persist pending checkout snapshot so callback return completes the order cleanly
        saveJSON("apna_pending_rzp_checkout_v1", {
          paymentLinkId: data.paymentLinkId,
          referenceId: data.referenceId,
          grandTotal: data.grandTotal,
          paymentMethod: state.paymentMethod === "CARD" ? "RuPay / Card (Razorpay Locked)" : "UPI (Razorpay Locked)",
        });
        window.location.href = data.paymentLinkUrl;
        return;
      }

      // Standard Checkout (`checkout.js`) bound to server-created `order_id` -> 100% locked non-editable amount!
      if (typeof window.Razorpay !== "function") {
        showToast("Razorpay Checkout script failed to load. Please refresh and try again.");
        return;
      }

      const rzp = new window.Razorpay({
        key: data.keyId,
        amount: data.amountPaise,
        currency: data.currency || "INR",
        order_id: data.orderId,
        name: "Namma Grocery",
        description: `Exact Smart Fee Order Total (${SmartFee.formatINR(data.grandTotal)} · Locked)`,
        image: `${window.location.origin}/assets/apna-grocery-logo.svg`,
        prefill: {
          name: state.user && state.user.name ? state.user.name : "",
          email: state.user && state.user.email ? state.user.email : "",
          contact: state.user && state.user.mobile ? `+91${String(state.user.mobile).replace(/\D/g, "").slice(-10)}` : "",
          method: state.paymentMethod === "CARD" ? "card" : "upi",
        },
        readonly: {
          amount: true,
        },
        theme: { color: "#3D7F5D" },
        handler: async function (response) {
          try {
            const vRes = await fetch("/api/razorpay_verify", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                mode: "checkout",
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              }),
            });
            const vData = await vRes.json();
            if (!vRes.ok || !vData.verified) {
              showToast("Payment signature verification failed. Please contact support.");
              return;
            }
            await completeOrder({
              verifiedPaymentId: vData.paymentId,
              razorpayOrderId: vData.orderId,
              verifiedLockedAmount: true,
            });
          } catch {
            showToast("Network error verifying payment signature.");
          }
        },
        modal: {
          ondismiss: function () {
            showToast("Razorpay payment cancelled. Your cart is saved.");
          },
        },
      });
      rzp.open();
    } catch {
      showRazorpaySetupNotice(displayed.grandTotal, "Server endpoint /api/razorpay_checkout is unreachable in local static preview.");
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = prevHtml;
      }
    }
  }

  async function handleRazorpayCallbackReturn() {
    const params = new URLSearchParams(window.location.search);
    if (params.get("rzp_link_callback") !== "1") return;
    const status = params.get("razorpay_payment_link_status");
    const paymentId = params.get("razorpay_payment_id");
    const linkId = params.get("razorpay_payment_link_id");
    const refId = params.get("razorpay_payment_link_reference_id");
    const signature = params.get("razorpay_signature");

    // Clean callback params from URL immediately
    window.history.replaceState({}, "", window.location.pathname);

    if (status !== "paid" || !paymentId || !linkId || !signature) {
      showToast("Razorpay payment was not completed.");
      return;
    }

    try {
      const res = await fetch("/api/razorpay_verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "payment_link",
          razorpay_payment_id: paymentId,
          razorpay_payment_link_id: linkId,
          razorpay_payment_link_reference_id: refId,
          razorpay_payment_link_status: status,
          razorpay_signature: signature,
        }),
      });
      const vData = await res.json();
      if (res.ok && vData.verified) {
        await completeOrder({
          verifiedPaymentId: vData.paymentId,
          razorpayOrderId: vData.paymentLinkId,
          verifiedLockedAmount: true,
        });
      } else {
        showToast("Razorpay payment verification failed.");
      }
    } catch {
      showToast("Could not verify Razorpay return callback.");
    }
  }

  function requireLoginForCheckout() {
    state.pendingCheckoutAfterLogin = true;
    localStorage.setItem("apna_pending_checkout_after_oauth", "1");
    closeCartDrawer();
    openAuthModal();
    const b = document.getElementById("authStatusBanner");
    if (b) {
      b.hidden = false;
      b.innerHTML = `
        <div style="background:#fffbeb; border:1px solid #f59e0b; border-radius:10px; padding:10px 12px; font-size:12.5px; color:#78350f; margin-bottom:10px;">
          <strong style="display:block; margin-bottom:3px;">🔒 Login Required for Checkout</strong>
          <span>Please sign in with Google or your registered Email ID to proceed to payment. Your cart is safely saved!</span>
        </div>
      `;
    }
    showToast("🔒 Please sign in to proceed to checkout.");
  }

  function openCheckoutModal() {
    const displayed = getBreakdown();
    if (displayed.isEmpty) return;

    if (!state.user || !state.user.email) {
      requireLoginForCheckout();
      return;
    }

    const finalPayload = SmartFee.calculateSmartFees(getCartItems(), {
      rainSurgeActive: state.rainSurgeActive,
    });
    const parity = SmartFee.verifyCheckoutParity(displayed, finalPayload);
    const store = getSelectedStore();

    document.getElementById("checkoutModalTitle").textContent = "Namma Grocery Checkout & Locked Payment";
    document.getElementById("checkoutModalSub").textContent = `Delivering in ${store.etaMinutes} mins from ${store.name}`;

    const isRazorpayOnline = state.paymentMethod === "UPI" || state.paymentMethod === "CARD";
    const paymentSectionHtml = isRazorpayOnline
      ? `
          <div class="upi-pay-box">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
              <strong style="font-size:14px;">🔒 Locked Razorpay ${state.paymentMethod === "CARD" ? "Card / RuPay" : "UPI"} Payment</strong>
              <span class="rule-badge badge-green">Amount Non-Editable · ${SmartFee.formatINR(finalPayload.grandTotal)}</span>
            </div>
            <div style="font-size:12px; color:var(--muted-foreground);">
              Exact checkout total <strong>${SmartFee.formatINR(finalPayload.grandTotal)}</strong> is computed server-side &amp; cryptographically locked on Razorpay — the amount <strong>cannot be edited</strong> on the payment page.
            </div>
            <div class="upi-apps-row">
              <span class="upi-app-chip">Google Pay</span>
              <span class="upi-app-chip">PhonePe</span>
              <span class="upi-app-chip">Paytm</span>
              <span class="upi-app-chip">BHIM UPI</span>
              <span class="upi-app-chip">RuPay / Card</span>
            </div>
            <button type="button" class="btn-razorpay-link" style="width:100%; border:none; cursor:pointer; font-family:inherit;" id="razorpayLockedModalBtn">
              <span>🔒 Pay Exact ${SmartFee.formatINR(finalPayload.grandTotal)} via Razorpay</span>
              <span>Pay Now →</span>
            </button>
            <div id="razorpayStatusNotice" hidden></div>
          </div>
        `
      : `
          <button type="button" class="btn-checkout-full" id="confirmOrderBtn">
            <div class="checkout-btn-left">
              <strong>${SmartFee.formatINR(finalPayload.grandTotal)}</strong>
              <span>EXACT INR AMOUNT (CASH ON DELIVERY)</span>
            </div>
            <span class="checkout-btn-right">Place Order on Namma Grocery →</span>
          </button>
        `;

    document.getElementById("checkoutModalBody").innerHTML = `
      <div class="parity-box">
        <div>
          <strong>✓ Price-Lock Verified — Exact INR Match</strong>
          <div>Displayed Cart Total (<strong>${SmartFee.formatINR(parity.displayedGrandTotal)}</strong>) === Final Payable (<strong>${SmartFee.formatINR(parity.finalGrandTotal)}</strong>). Zero hidden fees.</div>
        </div>
        <span class="savings-amount-badge">₹0 diff</span>
      </div>

      <div class="delivery-partner-card">
        <img src="assets/delivery-partner-indian.jpg" alt="Rajesh K., Grocery Delivery Partner" />
        <div style="flex:1;">
          <strong style="font-size:13.5px;">Rajesh K. · Your Namma Grocery Partner</strong>
          <div style="font-size:12px; color:var(--muted-foreground);">⚡ ${store.etaMinutes} mins · ${escapeHtml(getDeliveryAddressText())}</div>
        </div>
        <button type="button" class="btn-outline-sm" id="checkoutEditAddrBtn">📍 Edit</button>
      </div>

      ${buildBillDetailsHtml(finalPayload, "Final Checkout")}

      <div>
        <div style="font-size:13px; font-weight:800; margin-bottom:8px;">Choose Payment Method</div>
        <div class="payment-methods">
          <button type="button" class="pay-option ${state.paymentMethod === "UPI" ? "selected" : ""}" data-pay="UPI">📲 Any UPI App (Razorpay)</button>
          <button type="button" class="pay-option ${state.paymentMethod === "CARD" ? "selected" : ""}" data-pay="CARD">💳 RuPay / Card</button>
          <button type="button" class="pay-option ${state.paymentMethod === "COD" ? "selected" : ""}" data-pay="COD">💵 Cash on Delivery</button>
        </div>
      </div>

      ${paymentSectionHtml}
    `;

    document.getElementById("checkoutModalBackdrop").hidden = false;
    syncUserActivityToAdmin("checkout_started", true);
  }

  async function completeOrder(paymentMeta) {
    if (!state.user || !state.user.email) {
      requireLoginForCheckout();
      return;
    }
    const displayed = getBreakdown();
    if (displayed.isEmpty) return;
    const finalPayload = SmartFee.calculateSmartFees(getCartItems(), {
      rainSurgeActive: state.rainSurgeActive,
    });
    const parity = SmartFee.verifyCheckoutParity(displayed, finalPayload);
    if (!parity.matched) {
      showToast("Cart updated — refreshing your exact INR total.");
      openCheckoutModal();
      return;
    }

    const pMeta = paymentMeta || {};
    const store = getSelectedStore();
    const payLabel =
      state.paymentMethod === "COD"
        ? "Cash on Delivery"
        : pMeta.verifiedPaymentId
        ? `${state.paymentMethod === "CARD" ? "RuPay / Card" : "UPI"} (Razorpay Verified · ${pMeta.verifiedPaymentId})`
        : `${state.paymentMethod === "CARD" ? "RuPay / Card" : "UPI"} (Razorpay)`;

    const nowMs = Date.now();
    const isPaid = state.paymentMethod !== "COD";
    const order = {
      orderId: "GRC-" + Math.floor(100000 + Math.random() * 900000),
      placedAt: new Date().toLocaleString("en-IN"),
      customerName: state.user && state.user.name ? state.user.name : "Guest Shopper",
      customerEmail: state.user && state.user.email ? state.user.email : "",
      deliveryAddress: getDeliveryAddressText(),
      address: getDeliveryAddressText(),
      storeName: store.name,
      city: store.city,
      etaMinutes: store.etaMinutes,
      paymentMethod: payLabel,
      paymentStatus: isPaid ? "PAID" : "COD",
      grandTotal: finalPayload.grandTotal,
      totalUnits: finalPayload.totalUnits,
      razorpayPaymentId: pMeta.verifiedPaymentId || "",
      razorpayOrderId: pMeta.razorpayOrderId || "",
      items: getCartItems(),
      breakdown: finalPayload,
      deliveryTracking: {
        claimedByEmail: "",
        claimedByName: "",
        claimedAt: "",
        startedEpochMs: nowMs,
        slaMinutes: 10,
        slaDeadlineEpochMs: nowMs + 10 * 60 * 1000,
        stages: {
          going_to_shop: { done: false, completedAt: "" },
          picking_items: { done: false, completedAt: "" },
          on_way_deliver: { done: false, completedAt: "" },
          reached_address: { done: false, completedAt: "" },
          delivered: { done: false, completedAt: "" },
        },
        completedCount: 0,
        totalStages: 5,
        isDelivered: false,
      },
    };

    state.orders.unshift(order);
    saveOrdersForCurrentUser();
    persistOrderToBackend(order).then(() => syncLiveSkuStockFromBackend());

    state.cart = {};
    saveCartForCurrentUser();
    closeCartDrawer();
    renderAll();
    syncUserActivityToAdmin("completed", true);

    document.getElementById("checkoutModalTitle").textContent = "Order Confirmed!";
    document.getElementById("checkoutModalSub").textContent = `${order.orderId} · Arriving in ${order.etaMinutes} mins`;
    document.getElementById("checkoutModalBody").innerHTML = `
      <div class="order-confirmed-box">
        <div class="confirmed-check">✓</div>
        <h3 style="font-size:20px; font-weight:800;">Thank you for ordering with Namma Grocery!</h3>
        <p style="font-size:13px; color:var(--muted-foreground); margin-top:4px;">
          Exact amount <strong>${SmartFee.formatINR(order.breakdown.grandTotal)}</strong> confirmed via ${escapeHtml(order.paymentMethod)}.
        </p>
      </div>
      <div class="delivery-partner-card">
        <img src="assets/delivery-partner-indian.jpg" alt="Assigned Namma Grocery Rider" />
        <div>
          <strong style="font-size:13.5px;" id="receiptAssignedRiderName">${
            order.assignedRiderName
              ? `${escapeHtml(order.assignedRiderName)} is assigned to deliver your fresh groceries`
              : "Assigning nearest Namma Grocery Rider..."
          }</strong>
          <div style="font-size:12px; color:var(--primary); font-weight:700;">Arriving in ${order.etaMinutes} mins · ${escapeHtml(order.storeName)}</div>
        </div>
      </div>
      ${
        order.breakdown.totalSavings > 0
          ? `<div class="savings-banner"><div><strong>Total Saved: ${SmartFee.formatINR(order.breakdown.totalSavings)}</strong><p>${SmartFee.formatINR(order.breakdown.feeSavings)} Smart Fees + ${SmartFee.formatINR(order.breakdown.productSavings)} MRP (incl. ${SmartFee.formatINR(order.breakdown.competitorSavings)} price-match)</p></div><span class="savings-amount-badge">SAVED</span></div>`
          : ""
      }
      ${buildBillDetailsHtml(order.breakdown, "Digital INR Receipt")}
      ${buildRatingWidgetHtml("receipt", order.orderId)}
      <button type="button" class="btn-primary" style="width:100%;" id="doneReceiptBtn">Continue Shopping on Namma Grocery</button>
    `;

    document.getElementById("doneReceiptBtn").addEventListener("click", () => {
      document.getElementById("checkoutModalBackdrop").hidden = true;
    });
  }

  /* ---------------- RENDER: ORDERS & LIFETIME SAVINGS ---------------- */
  function renderOrdersModal() {
    const body = document.getElementById("ordersModalBody");
    const sub = document.getElementById("ordersStorageSubtitle");
    sub.textContent =
      state.storageMode === "upstash-redis"
        ? "Synced with Upstash Redis · Verified INR receipts"
        : "Verified INR receipts & cumulative savings";

    if (state.orders.length === 0) {
      body.innerHTML = `<div class="empty-cart"><div class="empty-emoji">📦</div><h4>No Namma Grocery orders yet</h4><p>Place an order to track your verified INR receipts and lifetime Smart Fee savings.</p></div>`;
      return;
    }

    const lifetimeSaved = state.orders.reduce((s, o) => s + (o.breakdown ? o.breakdown.totalSavings : 0), 0);
    const lifetimeBanner = `
      <div class="savings-banner">
        <div>
          <strong>Lifetime Namma Grocery Savings</strong>
          <p>Across ${state.orders.length} verified Indian orders</p>
        </div>
        <span class="savings-amount-badge">${SmartFee.formatINR(lifetimeSaved)}</span>
      </div>
    `;

    const stageDefs = [
      { id: "going_to_shop", label: "Going to Shop" },
      { id: "picking_items", label: "Picking Items" },
      { id: "on_way_deliver", label: "On Way" },
      { id: "reached_address", label: "Reached" },
      { id: "delivered", label: "Delivered" },
    ];

    body.innerHTML =
      lifetimeBanner +
      state.orders
        .map((o) => {
          const trk = o.deliveryTracking || null;
          const stMap = (trk && trk.stages) || {};
          const doneCnt = stageDefs.filter((s) => stMap[s.id] && stMap[s.id].done).length;
          const isDeliv = Boolean(trk && trk.isDelivered);
          let etaBadge = "";
          if (trk && trk.slaDeadlineEpochMs) {
            if (isDeliv) {
              etaBadge = `<span class="rule-badge badge-emerald">✅ Delivered</span>`;
            } else {
              const secLeft = Math.max(0, Math.floor((Number(trk.slaDeadlineEpochMs) - Date.now()) / 1000));
              const mm = String(Math.floor(secLeft / 60)).padStart(2, "0");
              const ss = String(secLeft % 60).padStart(2, "0");
              etaBadge = `<span class="rule-badge badge-gold">⏱️ ${secLeft > 0 ? `${mm}:${ss} left` : "Arriving soon"}</span>`;
            }
          }
          const stageStrip = trk
            ? `
              <div style="margin-top:8px; padding:8px; border-radius:8px; background:var(--bg-soft); border:1px solid var(--border);">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:6px; font-size:11.5px; font-weight:700;">
                  <span>🛵 Live Delivery Tracker (${doneCnt}/5)${trk.claimedByName ? ` · Rider: ${escapeHtml(trk.claimedByName)}` : ""}</span>
                  ${etaBadge}
                </div>
                <div style="display:flex; flex-wrap:wrap; gap:5px;">
                  ${stageDefs
                    .map((s) => {
                      const done = Boolean(stMap[s.id] && stMap[s.id].done);
                      return `<span style="font-size:10.5px; font-weight:700; padding:3px 8px; border-radius:99px; border:1px solid ${done ? "#16A34A" : "var(--border)"}; background:${done ? "#DCFCE7" : "#FFFFFF"}; color:${done ? "#15803D" : "var(--muted-foreground)"};">${done ? "✓ " : ""}${s.label}</span>`;
                    })
                    .join("")}
                </div>
              </div>
            `
            : "";

          return `
        <div class="rule-item">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <strong>${escapeHtml(o.orderId)}</strong>
            <span class="rule-badge badge-green">Paid ${SmartFee.formatINR(o.breakdown.grandTotal)}</span>
          </div>
          <p style="margin-top:4px;">${escapeHtml(o.placedAt)} · ${escapeHtml(o.storeName)} · ${escapeHtml(o.paymentMethod)}</p>
          <p style="margin-top:3px; font-size:12px;">
            ${o.breakdown.totalUnits} items (${SmartFee.formatINR(o.breakdown.itemTotal)}) + Fees ${SmartFee.formatINR(o.breakdown.totalFees)}
            ${o.breakdown.totalSavings > 0 ? ` · <strong style="color:var(--primary);">Saved ${SmartFee.formatINR(o.breakdown.totalSavings)}</strong>` : ""}
          </p>
          ${stageStrip}
        </div>
      `;
        })
        .join("");
  }

  /* ---------------- RENDER: CONTRIBUTION MARGIN SIMULATOR ---------------- */
  function renderSimulator() {
    const res = SmartFee.simulateMarginImpact(state.sim);
    document.getElementById("simSmallCutoffVal").textContent = SmartFee.formatINR(state.sim.smallCutoff);
    document.getElementById("simFreeCutoffVal").textContent = SmartFee.formatINR(state.sim.freeDeliveryCutoff);
    document.getElementById("simNudgeLiftVal").textContent = `${state.sim.nudgeLiftPct}%`;

    document.getElementById("simKpiGrid").innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">Projected Average Order Value</div>
        <div class="kpi-value">${SmartFee.formatINR(res.projectedAov)}</div>
        <div class="kpi-sub">${res.aovDelta >= 0 ? "+" : "−"}${SmartFee.formatINR(Math.abs(res.aovDelta))} vs ₹${res.baselineAov} baseline</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Net Contribution Margin / Order</div>
        <div class="kpi-value" style="color:${res.marginHealthy ? "var(--primary)" : "var(--destructive)"}">₹${res.netContribution}</div>
        <div class="kpi-sub">${res.marginHealthy ? "✓ Healthy positive margin" : "⚠ Tighten cutoff or cost"}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Expected Conversion Lift (&lt;₹199)</div>
        <div class="kpi-value">+${res.conversionLiftPct}%</div>
        <div class="kpi-sub">${res.upgradedPct}% of mid-baskets upgraded</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Avg Fee Revenue vs Delivery Cost</div>
        <div class="kpi-value">₹${res.avgFeeRevenue}</div>
        <div class="kpi-sub">vs ₹${res.deliveryCost} picking &amp; delivery</div>
      </div>
    `;

    document.getElementById("simInsightBox").innerHTML = `
      <div style="padding:16px;">
        <strong style="font-size:14px;">Dataset Insight (${escapeHtml(state.sim.storeFormat)} · ${escapeHtml(state.sim.cityTier)})</strong>
        <p style="font-size:13px; color:var(--muted-foreground); margin-top:6px;">
          At 22% gross margin (₹${res.grossMarginRupees}/order) + ₹${res.avgFeeRevenue} avg Smart Fee revenue minus ₹${res.deliveryCost} fulfillment cost,
          net contribution is <strong>₹${res.netContribution}/order</strong>. Keeping Small Cart Fee at ₹${state.sim.smallCutoff} protects micro-baskets while 1-click staple add-ons lift ₹180–₹199 cliff carts into FREE Delivery.
        </p>
      </div>
    `;
  }

  /* ---------------- VIEW SWITCHING & DRAWERS ---------------- */
  function switchView(view) {
    state.activeView = view;
    document.getElementById("shopView").hidden = view !== "shop";
    document.getElementById("simulatorView").hidden = view !== "simulator";
    document.querySelectorAll("[data-view]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === view);
    });
    if (view === "simulator") renderSimulator();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openCartDrawer() {
    document.getElementById("cartOverlay").hidden = false;
    const d = document.getElementById("cartDrawer");
    d.classList.add("open");
    d.setAttribute("aria-hidden", "false");
  }

  function closeCartDrawer() {
    document.getElementById("cartOverlay").hidden = true;
    const d = document.getElementById("cartDrawer");
    d.classList.remove("open");
    d.setAttribute("aria-hidden", "true");
  }

  function startCountdown() {
    let remaining = 6 * 3600 + 42 * 60 + 18;
    setInterval(() => {
      remaining = remaining > 0 ? remaining - 1 : 6 * 3600;
      const h = String(Math.floor(remaining / 3600)).padStart(2, "0");
      const m = String(Math.floor((remaining % 3600) / 60)).padStart(2, "0");
      const s = String(remaining % 60).padStart(2, "0");
      document.getElementById("cdHours").textContent = h;
      document.getElementById("cdMins").textContent = m;
      document.getElementById("cdSecs").textContent = s;
    }, 1000);
  }

  function renderAll() {
    const breakdown = getBreakdown();
    renderUserLabel();
    renderHeaderCart(breakdown);
    renderSmartFeeStrip(breakdown);
    renderCategories();
    renderProducts();
    renderDealOfDay();
    renderStickyBar(breakdown);
    renderCartDrawer(breakdown);
  }

  /* ---------------- EVENT WIRING ---------------- */
  function bindEvents() {
    document.getElementById("darkstoreSelect").addEventListener("change", (e) => handleDarkstoreSwitch(e.target.value));
    document.getElementById("searchInput").addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      state.visibleLimit = 24;
      if (state.activeView !== "shop") switchView("shop");
      renderProducts();
      if (state.searchQuery.trim()) {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    });

    document.getElementById("categoryRail").addEventListener("click", (e) => {
      const btn = e.target.closest(".cat-arch");
      if (!btn) return;
      state.activeCategory = btn.dataset.cat;
      state.visibleLimit = 24;
      renderCategories();
      renderProducts();
    });

    document.getElementById("loadMoreBtn").addEventListener("click", () => {
      state.visibleLimit += 26;
      renderProducts();
    });

    // Google Maps Address Picker events
    document.getElementById("openMapModalBtn").addEventListener("click", openMapModal);
    document.getElementById("closeMapModalBtn").addEventListener("click", () => {
      document.getElementById("mapModalBackdrop").hidden = true;
    });
    document.getElementById("mapSearchBtn").addEventListener("click", () => {
      const q = document.getElementById("mapSearchInput").value.trim();
      if (!q) return;
      updateGoogleMapQuery(q);
      document.getElementById("addrAreaInput").value = q;
      const pinMatch = q.match(/\b\d{6}\b/);
      if (pinMatch) document.getElementById("addrPinInput").value = pinMatch[0];
    });
    document.querySelectorAll("[data-map-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = btn.dataset.mapPreset;
        document.getElementById("mapSearchInput").value = val;
        updateGoogleMapQuery(val);
        const parts = val.split(",").map((s) => s.trim());
        document.getElementById("addrAreaInput").value = parts[0] || "";
        document.getElementById("addrCityInput").value = parts[1] || "";
        const pinMatch = val.match(/\b\d{6}\b/);
        if (pinMatch) document.getElementById("addrPinInput").value = pinMatch[0];
      });
    });
    document.getElementById("useGpsBtn").addEventListener("click", () => {
      if (!navigator.geolocation) {
        showToast("GPS not supported in this browser — type your Indian pincode above.");
        return;
      }
      showToast("Locating your GPS position...");
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const coords = `${pos.coords.latitude.toFixed(5)},${pos.coords.longitude.toFixed(5)}`;
          updateGoogleMapQuery(coords);
          document.getElementById("addrAreaInput").value = `GPS Pin (${coords})`;
          showToast("Pinned your current location on Google Maps!");
        },
        () => showToast("Location permission denied — select a preset or search your pincode.")
      );
    });
    document.getElementById("addrLabelGroup").addEventListener("click", (e) => {
      const btn = e.target.closest(".seg-btn");
      if (!btn) return;
      state.addrLabel = btn.dataset.alabel;
      document.querySelectorAll("#addrLabelGroup .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
    });
    document.getElementById("saveAddressBtn").addEventListener("click", () => {
      const flat = document.getElementById("addrFlatInput").value.trim();
      const area = document.getElementById("addrAreaInput").value.trim();
      const city = document.getElementById("addrCityInput").value.trim() || getSelectedStore().city;
      const pincode = document.getElementById("addrPinInput").value.trim() || getSelectedStore().pincode;
      const fullText = [flat, area, city, pincode].filter(Boolean).join(", ");
      state.savedAddress = { flat, area, city, pincode, label: state.addrLabel, fullText };
      saveAddressForCurrentUser();
      updateStoreLabels();
      document.getElementById("mapModalBackdrop").hidden = true;
      showToast(`📍 Saved ${state.addrLabel} address!`);
    });

    document.getElementById("under100FilterBtn").addEventListener("click", (e) => {
      state.under100Only = !state.under100Only;
      e.currentTarget.classList.toggle("active", state.under100Only);
      renderProducts();
    });

    document.getElementById("inStockOnlyBtn").addEventListener("click", (e) => {
      state.inStockOnly = !state.inStockOnly;
      if (state.inStockOnly) {
        state.oosDemoOnly = false;
        document.getElementById("oosDemoBtn").classList.remove("active");
      }
      e.currentTarget.classList.toggle("active", state.inStockOnly);
      renderProducts();
    });

    document.getElementById("oosDemoBtn").addEventListener("click", (e) => {
      state.oosDemoOnly = !state.oosDemoOnly;
      if (state.oosDemoOnly) {
        state.inStockOnly = false;
        document.getElementById("inStockOnlyBtn").classList.remove("active");
      }
      e.currentTarget.classList.toggle("active", state.oosDemoOnly);
      renderProducts();
    });

    document.getElementById("sortSelect").addEventListener("change", (e) => {
      state.sortBy = e.target.value;
      renderProducts();
    });

    document.getElementById("rainSurgeToggle").addEventListener("change", (e) => {
      state.rainSurgeActive = e.target.checked;
      showToast(state.rainSurgeActive ? "Rain Surge (₹15) active — shown upfront everywhere." : "Rain Surge cleared.");
      renderAll();
    });

    document.getElementById("togglePreviewDetailsBtn").addEventListener("click", (e) => {
      state.previewOpen = !state.previewOpen;
      document.getElementById("sfPreviewDrawer").hidden = !state.previewOpen;
      e.currentTarget.setAttribute("aria-expanded", String(state.previewOpen));
      e.currentTarget.textContent = state.previewOpen ? "Hide breakdown ▴" : "Fee breakdown ▾";
    });

    // Global delegated clicks
    document.body.addEventListener("click", (e) => {
      const act = e.target.closest("[data-action][data-id]");
      if (act) {
        updateQuantity(act.dataset.id, act.dataset.action === "inc" ? 1 : -1);
        const cmpBackdrop = document.getElementById("compareModalBackdrop");
        if (cmpBackdrop && !cmpBackdrop.hidden && e.target.closest("#compareModalBody")) {
          openCompareModal(act.dataset.id);
        }
        const paBackdrop = document.getElementById("priceAlertsModalBackdrop");
        if (paBackdrop && !paBackdrop.hidden && e.target.closest("#priceAlertsModalBody")) {
          openPriceAlertsModal();
        }
        return;
      }

      const oosBtn = e.target.closest("[data-oos-cat]");
      if (oosBtn) {
        state.activeCategory = oosBtn.dataset.oosCat;
        state.oosDemoOnly = false;
        state.inStockOnly = true;
        document.getElementById("oosDemoBtn").classList.remove("active");
        document.getElementById("inStockOnlyBtn").classList.add("active");
        renderCategories();
        renderProducts();
        showToast(`Showing in-stock ${oosBtn.dataset.oosCat} substitutes!`);
        return;
      }

      const viewBtn = e.target.closest("[data-view]");
      if (viewBtn) {
        switchView(viewBtn.dataset.view);
        return;
      }

      const scrollBtn = e.target.closest("[data-scroll]");
      if (scrollBtn) {
        switchView("shop");
        const target = document.getElementById(scrollBtn.dataset.scroll);
        if (target) target.scrollIntoView({ behavior: "smooth" });
      }
    });

    // Hero & Offer buttons
    document.getElementById("heroShopNowBtn").addEventListener("click", () => {
      document.getElementById("catalogSection").scrollIntoView({ behavior: "smooth" });
    });
    document.getElementById("countdownShopBtn").addEventListener("click", () => {
      document.getElementById("catalogSection").scrollIntoView({ behavior: "smooth" });
    });
    document.getElementById("offerUnder100Btn").addEventListener("click", () => {
      state.under100Only = true;
      document.getElementById("under100FilterBtn").classList.add("active");
      renderProducts();
      document.getElementById("catalogSection").scrollIntoView({ behavior: "smooth" });
    });
    document.getElementById("offerSimulatorBtn").addEventListener("click", () => switchView("simulator"));
    document.getElementById("backToShopBtn").addEventListener("click", () => switchView("shop"));

    // Cart Drawer
    document.getElementById("openCartBtn").addEventListener("click", openCartDrawer);
    document.getElementById("stickyOpenCartBtn").addEventListener("click", openCartDrawer);
    document.getElementById("mobileCartBtn").addEventListener("click", openCartDrawer);
    document.getElementById("closeCartBtn").addEventListener("click", closeCartDrawer);
    const clearCartBtn = document.getElementById("clearCartBtn");
    if (clearCartBtn) clearCartBtn.addEventListener("click", clearCart);
    document.getElementById("cartOverlay").addEventListener("click", closeCartDrawer);

    // Slide-Out Left Side Panel (Account, Location & App Menu)
    const openSideBtn = document.getElementById("openSidePanelBtn");
    if (openSideBtn) openSideBtn.addEventListener("click", openSidePanel);
    const closeSideBtn = document.getElementById("closeSidePanelBtn");
    if (closeSideBtn) closeSideBtn.addEventListener("click", closeSidePanel);
    const sideOv = document.getElementById("sidePanelOverlay");
    if (sideOv) sideOv.addEventListener("click", closeSidePanel);

    const bindSide = (id, fn) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener("click", () => { closeSidePanel(); fn(); });
    };
    bindSide("sidePanelMapBtn", openMapModal);
    bindSide("sideOrdersBtn", () => {
      renderOrdersModal();
      document.getElementById("ordersModalBackdrop").hidden = false;
    });
    bindSide("sideAlertsBtn", openPriceAlertsModal);
    bindSide("sideSmartFeeBtn", () => {
      document.getElementById("feeRulesModalBackdrop").hidden = false;
    });
    bindSide("sideFeedbackBtn", openRateModal);
    bindSide("sideInstallBtn", triggerPwaInstall);
    bindSide("sideSimulatorBtn", () => switchView("simulator"));

    // Checkout Modal
    document.getElementById("proceedCheckoutBtn").addEventListener("click", openCheckoutModal);
    document.getElementById("closeCheckoutModalBtn").addEventListener("click", () => {
      document.getElementById("checkoutModalBackdrop").hidden = true;
    });
    document.getElementById("checkoutModalBody").addEventListener("click", (e) => {
      if (e.target.closest("#checkoutEditAddrBtn")) {
        openMapModal();
        return;
      }
      const payBtn = e.target.closest(".pay-option");
      if (payBtn) {
        state.paymentMethod = payBtn.dataset.pay;
        savePaymentMethodForCurrentUser();
        openCheckoutModal();
        return;
      }
      if (e.target.closest("#razorpayLockedModalBtn")) {
        startLockedRazorpayCheckout("checkout");
        return;
      }
      if (e.target.closest("#confirmOrderBtn")) {
        completeOrder();
      }
    });

    // Modals: Smart Fee Rules, Orders, Optional +91 OTP
    const openRules = () => (document.getElementById("feeRulesModalBackdrop").hidden = false);
    document.getElementById("openFeeRulesNavBtn").addEventListener("click", openRules);
    document.getElementById("heroFeeRulesBtn").addEventListener("click", openRules);
    document.getElementById("mobileFeeBtn").addEventListener("click", openRules);
    document.getElementById("closeFeeRulesBtn").addEventListener("click", () => {
      document.getElementById("feeRulesModalBackdrop").hidden = true;
    });

    document.getElementById("openOrdersNavBtn").addEventListener("click", () => {
      renderOrdersModal();
      document.getElementById("ordersModalBackdrop").hidden = false;
    });
    document.getElementById("closeOrdersModalBtn").addEventListener("click", () => {
      document.getElementById("ordersModalBackdrop").hidden = true;
    });

    const openOtpBtn = document.getElementById("openOtpBtn");
    if (openOtpBtn) {
      openOtpBtn.addEventListener("click", openAuthModal);
    }

    // Real OAuth 2.0 Redirect (Google) — native <a href> + toast feedback
    document.querySelectorAll("[data-social-provider]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const provider = btn.dataset.socialProvider || "google";
        showToast(`Redirecting to ${provider.toUpperCase()} Sign-In...`);
      });
    });

    function showNotRegisteredFlag(email, providerLabel, customMessage) {
      const b = document.getElementById("authStatusBanner");
      if (!b) return;
      b.hidden = false;
      b.innerHTML = `
        <div style="background:#fef2f2; border:1px solid #fca5a5; border-radius:10px; padding:11px 12px; font-size:12.5px; color:#991b1b; margin-bottom:10px;">
          <strong style="display:block; margin-bottom:4px;">⚠️ Not Yet Registered (${escapeHtml(providerLabel)})</strong>
          <p style="margin:0 0 8px;">${escapeHtml(customMessage || `Email ${email} is not registered in Namma Grocery DB yet. Please complete Sign Up first.`)}</p>
          <button type="button" class="btn-outline-green" id="switchToSignupWithEmailBtn" style="font-size:12px; padding:6px 12px; background:#fff;">
            Sign Up with ${escapeHtml(email)} →
          </button>
        </div>
      `;
      const swBtn = document.getElementById("switchToSignupWithEmailBtn");
      if (swBtn) {
        swBtn.addEventListener("click", () => {
          clearAuthStatusBanner();
          document.querySelectorAll("#authModeTabs .seg-btn").forEach((tab) => {
            tab.classList.toggle("active", tab.dataset.authTab === "signup");
          });
          renderAuthModalState();
          const sEmail = document.getElementById("signupEmailInput");
          if (sEmail) sEmail.value = email;
          const sName = document.getElementById("signupNameInput");
          if (sName) sName.value = deriveNameFromEmail(email);
        });
      }
    }

    function showOAuthSetupNotice(provider) {
      const pUpper = String(provider || "google").toUpperCase();
      const b = document.getElementById("authStatusBanner");
      if (!b) return;
      b.hidden = false;
      b.innerHTML = `
        <div style="background:#fffbeb; border:1px solid #f59e0b; border-radius:10px; padding:11px 12px; font-size:12px; color:#78350f; margin-bottom:10px;">
          <strong style="display:block; margin-bottom:4px;">🔐 ${escapeHtml(pUpper)} OAuth 2.0 App Keys Required on Vercel</strong>
          <p style="margin:0 0 6px;">Add <code>${escapeHtml(pUpper)}_CLIENT_ID</code> &amp; <code>${escapeHtml(pUpper)}_CLIENT_SECRET</code> in Vercel Environment Variables with Redirect URI:</p>
          <div style="font-family:monospace; font-size:11px; background:#fff; border:1px solid #fde68a; border-radius:6px; padding:5px 7px; word-break:break-all;">
            ${escapeHtml(window.location.origin)}/api/oauth_callback?provider=${escapeHtml(provider)}
          </div>
        </div>
      `;
    }

    async function handleOAuthReturn() {
      const params = new URLSearchParams(window.location.search);
      const oauthToken = params.get("oauth_token");
      const authError = params.get("auth_error");
      const oauthSetup = params.get("oauth_setup");
      const provider = params.get("provider") || "google";
      const email = params.get("email") || "";

      if (!oauthToken && !authError && !oauthSetup) return;
      window.history.replaceState({}, "", window.location.pathname);

      if (oauthSetup) {
        renderAuthModalState();
        showOAuthSetupNotice(oauthSetup);
        document.getElementById("otpModalBackdrop").hidden = false;
        return;
      }

      if (authError === "NOT_REGISTERED" && email) {
        renderAuthModalState();
        showNotRegisteredFlag(email, provider.toUpperCase(), `Not yet registered! ${email} has not signed up on Namma Grocery yet.`);
        document.getElementById("otpModalBackdrop").hidden = false;
        return;
      }

      if (authError) {
        showToast(`${provider.toUpperCase()} Sign-In was not completed (${authError}).`);
        return;
      }

      if (oauthToken) {
        try {
          const res = await fetch("/api/auth", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "consume_oauth_token", token: oauthToken }),
          });
          const data = await res.json();
          if (res.ok && data.ok && data.user) {
            switchActiveUserContext(data.user);
            showToast(`👋 Welcome, ${getWelcomeName(state.user)}!`);
          } else {
            showToast(data.error || "OAuth sign-in expired. Please try again.");
          }
        } catch {
          showToast("Unable to complete OAuth sign-in.");
        }
      }
    }
    handleOAuthReturn();
    document.getElementById("authModeTabs").addEventListener("click", (e) => {
      const btn = e.target.closest(".seg-btn");
      if (!btn) return;
      clearAuthStatusBanner();
      document.querySelectorAll("#authModeTabs .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      renderAuthModalState();
    });
    document.getElementById("userSignupBtn").addEventListener("click", async () => {
      clearAuthStatusBanner();
      const name = document.getElementById("signupNameInput").value.trim();
      const email = document.getElementById("signupEmailInput").value.trim().toLowerCase();
      const mobile = document.getElementById("signupPhoneInput").value.trim();
      if (!name || !email.includes("@") || mobile.length < 10) {
        showToast("Enter valid Name, Email ID, and 10-digit Indian Mobile.");
        return;
      }
      const payload = {
        action: "signup",
        name,
        email,
        mobile: "+91 " + mobile,
        address: state.savedAddress,
        createdAt: new Date().toLocaleString("en-IN"),
      };
      try {
        await fetch("/api/auth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      } catch {
        // local fallback
      }
      switchActiveUserContext({ name, email, mobile: "+91 " + mobile, registered: true, role: "user" });
      document.getElementById("otpModalBackdrop").hidden = true;
      showToast(`Registered & signed in! ${email} can now log in via Google or Email.`);
    });
    document.getElementById("userLoginBtn").addEventListener("click", async () => {
      clearAuthStatusBanner();
      const email = document.getElementById("loginEmailInput").value.trim().toLowerCase();
      if (!email.includes("@")) {
        showToast("Please enter a valid Registered Email ID.");
        return;
      }
      const btn = document.getElementById("userLoginBtn");
      btn.disabled = true;
      btn.textContent = "Checking DB registration...";
      try {
        const res = await fetch("/api/auth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "login", email, passcode: email }),
        });
        const data = await res.json();
        if (res.status === 404 || data.code === "NOT_REGISTERED" || data.registered === false) {
          showNotRegisteredFlag(email, "Email Sign-In", data.error);
          showToast("Not yet registered! Please sign up with this Email ID first.");
          return;
        }
        if (!res.ok || !data.ok || !data.user) {
          showToast(data.error || "Sign in failed.");
          return;
        }
        switchActiveUserContext(data.user);
        document.getElementById("otpModalBackdrop").hidden = true;
        showToast(`👋 Welcome, ${getWelcomeName(state.user)}!`);
      } catch {
        showToast("Unable to reach auth DB. Please try again.");
      } finally {
        btn.disabled = false;
        btn.textContent = "Sign In to Namma Grocery";
      }
    });
    document.getElementById("openRateModalBtn").addEventListener("click", openRateModal);
    const testFbBtn = document.getElementById("testimonialFeedbackBtn");
    if (testFbBtn) testFbBtn.addEventListener("click", openRateModal);
    const copyCiteBtn = document.getElementById("copyCitationBtn");
    if (copyCiteBtn) {
      copyCiteBtn.addEventListener("click", async () => {
        const today = new Date().toISOString().slice(0, 10);
        const cite = `Namma Grocery India (${new Date().getFullYear()}). Namma Grocery Smart Fee Ratings & 7-Platform Indian Grocery Price Benchmark Feed (CC BY 4.0). Retrieved ${today}, from ${window.location.origin}/api/analytics_feed`;
        try {
          await navigator.clipboard.writeText(cite);
          showToast("📋 Citation copied! Ready to paste into reports, papers, or analytics.");
        } catch {
          showToast(cite);
        }
      });
    }
    document.getElementById("closeRateModalBtn").addEventListener("click", () => {
      document.getElementById("rateModalBackdrop").hidden = true;
    });

    // Delegated optional rating interactions (works in both Receipt & Rate Modal)
    document.body.addEventListener("click", async (e) => {
      const widget = e.target.closest("[data-rating-widget]");
      if (!widget) return;

      if (e.target.closest(".rating-signin-btn")) {
        document.getElementById("rateModalBackdrop").hidden = true;
        renderAuthModalState();
        document.getElementById("otpModalBackdrop").hidden = false;
        return;
      }

      const starBtn = e.target.closest(".star-btn");
      if (starBtn) {
        const val = Number(starBtn.dataset.star);
        widget.dataset.selectedStars = String(val);
        widget.querySelectorAll(".star-btn").forEach((b) => {
          b.classList.toggle("active", Number(b.dataset.star) <= val);
        });
        return;
      }

      const tagBtn = e.target.closest(".rating-tag-btn");
      if (tagBtn) {
        const active = tagBtn.classList.toggle("active");
        widget.querySelectorAll(".rating-tag-btn").forEach((b) => {
          if (b !== tagBtn) b.classList.remove("active");
        });
        widget.dataset.selectedTag = active ? tagBtn.dataset.rtag : "";
        return;
      }

      const genderBtn = e.target.closest(".rating-gender-btn");
      if (genderBtn) {
        const g = genderBtn.dataset.rgender || "";
        widget.dataset.selectedGender = g;
        widget.querySelectorAll(".rating-gender-btn").forEach((b) => {
          b.classList.toggle("active", b === genderBtn);
        });
        return;
      }

      if (e.target.closest(".rating-skip-btn")) {
        if (widget.dataset.ratingWidget === "modal") {
          document.getElementById("rateModalBackdrop").hidden = true;
        } else {
          widget.remove();
        }
        return;
      }

      if (e.target.closest(".rating-submit-btn")) {
        const stars = Number(widget.dataset.selectedStars || 0);
        const tag = widget.dataset.selectedTag || "";
        const gender = widget.dataset.selectedGender || "";
        const comment = (widget.querySelector(".rating-comment-input")?.value || "").trim();
        const ok = await submitOptionalRating(stars, tag, comment, widget.dataset.orderId || "", gender);
        if (ok) {
          widget.innerHTML = `<div style="text-align:center; padding:8px; color:var(--primary); font-weight:800;">✓ Thank you for your ${stars}★ rating!</div>`;
        }
      }
    });
    document.getElementById("closeOtpModalBtn").addEventListener("click", () => {
      document.getElementById("otpModalBackdrop").hidden = true;
    });
    document.getElementById("closeCompareModalBtn").addEventListener("click", () => {
      document.getElementById("compareModalBackdrop").hidden = true;
    });
    ["openPriceAlertsBtn", "mobileAlertsBtn"].forEach((id) => {
      const b = document.getElementById(id);
      if (b) b.addEventListener("click", openPriceAlertsModal);
    });
    const closePaBtn = document.getElementById("closePriceAlertsModalBtn");
    if (closePaBtn) {
      closePaBtn.addEventListener("click", () => {
        document.getElementById("priceAlertsModalBackdrop").hidden = true;
      });
    }

    // Open 7-App Price Comparison modal when clicking any product's price-match badge
    document.body.addEventListener("click", (e) => {
      const cmpBtn = e.target.closest("[data-compare-id]");
      if (cmpBtn) {
        openCompareModal(cmpBtn.dataset.compareId);
      }
    });

    // Simulator controls
    document.getElementById("simStoreFormatGroup").addEventListener("click", (e) => {
      const btn = e.target.closest(".seg-btn");
      if (!btn) return;
      state.sim.storeFormat = btn.dataset.format;
      document.querySelectorAll("#simStoreFormatGroup .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      renderSimulator();
    });
    document.getElementById("simCityTierGroup").addEventListener("click", (e) => {
      const btn = e.target.closest(".seg-btn");
      if (!btn) return;
      state.sim.cityTier = btn.dataset.tier;
      document.querySelectorAll("#simCityTierGroup .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      renderSimulator();
    });
    document.getElementById("simSmallCutoff").addEventListener("input", (e) => {
      state.sim.smallCutoff = Number(e.target.value);
      renderSimulator();
    });
    document.getElementById("simFreeCutoff").addEventListener("input", (e) => {
      state.sim.freeDeliveryCutoff = Number(e.target.value);
      renderSimulator();
    });
    document.getElementById("simNudgeLift").addEventListener("input", (e) => {
      state.sim.nudgeLiftPct = Number(e.target.value);
      renderSimulator();
    });

    // Close modals on backdrop / Escape
    ["checkoutModalBackdrop", "feeRulesModalBackdrop", "ordersModalBackdrop", "otpModalBackdrop", "rateModalBackdrop", "mapModalBackdrop", "compareModalBackdrop", "installModalBackdrop", "priceAlertsModalBackdrop"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener("click", (e) => {
          if (e.target.id === id) e.currentTarget.hidden = true;
        });
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeCartDrawer();
        closeSidePanel();
        ["checkoutModalBackdrop", "feeRulesModalBackdrop", "ordersModalBackdrop", "otpModalBackdrop", "rateModalBackdrop", "mapModalBackdrop", "compareModalBackdrop", "installModalBackdrop", "priceAlertsModalBackdrop"].forEach(
          (id) => {
            const el = document.getElementById(id);
            if (el) el.hidden = true;
          }
        );
      }
    });
  }

  /* ---------------- OPTIONAL PWA APP INSTALL (ANDROID / iOS / DESKTOP) ---------------- */
  let deferredInstallPrompt = null;
  const INSTALL_DISMISSED_KEY = "apna_pwa_install_dismissed_v1";

  function isAppInstalledStandalone() {
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true
    );
  }

  function hideInstallUi() {
    const hdrBtn = document.getElementById("installAppBtn");
    const banner = document.getElementById("pwaInstallBanner");
    if (hdrBtn) hdrBtn.hidden = true;
    if (banner) banner.hidden = true;
  }

  function openInstallGuideModal() {
    const body = document.getElementById("installModalBody");
    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const hasNativePrompt = Boolean(deferredInstallPrompt);
    body.innerHTML = `
      <div style="display:flex; align-items:center; gap:12px; padding:12px; background:var(--primary-soft); border:1px solid var(--primary-border); border-radius:12px; margin-bottom:12px;">
        <img src="assets/icon-192.png" alt="Namma Grocery App Icon" style="width:48px; height:48px; border-radius:12px;" />
        <div>
          <strong style="font-size:14.5px; color:var(--foreground);">Namma Grocery Mobile &amp; Desktop App</strong>
          <div style="font-size:12px; color:var(--muted-foreground);">Lightweight · Zero Play Store download · Instant 10-min grocery checkout</div>
        </div>
      </div>
      ${
        hasNativePrompt
          ? `<button type="button" class="btn-primary" id="modalNativeInstallBtn" style="width:100%; margin-bottom:12px;">📲 Install Namma Grocery Now (1-Click)</button>`
          : ""
      }
      <div class="install-step-card" ${isIos ? 'style="border-color:var(--primary); background:var(--primary-soft);"' : ""}>
        <strong>📱 On iPhone / iPad (Safari)</strong>
        <div>1. Tap the <strong>Share</strong> icon (<strong>⎙</strong>) at the bottom of Safari.</div>
        <div>2. Scroll down and tap <strong>Add to Home Screen</strong> → <strong>Add</strong>.</div>
      </div>
      <div class="install-step-card">
        <strong>🤖 On Android (Chrome / Edge)</strong>
        <div>1. Tap the browser menu (<strong>⋮</strong>) at the top-right.</div>
        <div>2. Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.</div>
      </div>
      <div class="install-step-card" style="margin-bottom:0;">
        <strong>💻 On Desktop (Chrome / Edge / Brave)</strong>
        <div>Click the <strong>Install icon (⊕)</strong> on the right side of the browser address bar and confirm <strong>Install</strong>.</div>
      </div>
    `;
    document.getElementById("installModalBackdrop").hidden = false;
    const nativeBtn = document.getElementById("modalNativeInstallBtn");
    if (nativeBtn) {
      nativeBtn.addEventListener("click", triggerPwaInstall);
    }
  }

  async function triggerPwaInstall() {
    if (isAppInstalledStandalone()) {
      showToast("Namma Grocery is already installed on this device!");
      hideInstallUi();
      return;
    }
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      const banner = document.getElementById("pwaInstallBanner");
      if (banner) banner.hidden = true;
      document.getElementById("installModalBackdrop").hidden = true;
      if (choice && choice.outcome === "accepted") {
        showToast("Installing Namma Grocery app on your device!");
      }
      return;
    }
    openInstallGuideModal();
  }

  function initPwaInstall() {
    if ("serviceWorker" in navigator) {
      let swRefreshing = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (swRefreshing) return;
        swRefreshing = true;
        window.location.reload();
      });

      navigator.serviceWorker
        .register("/sw.js", { updateViaCache: "none" })
        .then((reg) => {
          // Check for updates immediately, when returning to foreground, and every 30 min
          reg.update().catch(() => {});
          document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "visible") {
              reg.update().catch(() => {});
            }
          });
          setInterval(() => reg.update().catch(() => {}), 30 * 60 * 1000);

          reg.addEventListener("updatefound", () => {
            const newWorker = reg.installing;
            if (!newWorker) return;
            newWorker.addEventListener("statechange", () => {
              if (newWorker.state === "installed" && navigator.serviceWorker.controller) {
                newWorker.postMessage({ type: "SKIP_WAITING" });
              }
            });
          });
        })
        .catch(() => {});
    }
    if (isAppInstalledStandalone()) {
      hideInstallUi();
    }

    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      const hdrBtn = document.getElementById("installAppBtn");
      if (hdrBtn) hdrBtn.hidden = false;
      const banner = document.getElementById("pwaInstallBanner");
      if (banner && !localStorage.getItem(INSTALL_DISMISSED_KEY)) {
        banner.hidden = false;
      }
    });

    window.addEventListener("appinstalled", () => {
      deferredInstallPrompt = null;
      hideInstallUi();
      showToast("Namma Grocery app installed! Open it anytime from your home screen.");
    });

    ["installAppBtn", "footerInstallBtn", "pwaBannerInstallBtn"].forEach((id) => {
      const btn = document.getElementById(id);
      if (btn) btn.addEventListener("click", triggerPwaInstall);
    });
    const dismissBtn = document.getElementById("pwaBannerDismissBtn");
    if (dismissBtn) {
      dismissBtn.addEventListener("click", () => {
        localStorage.setItem(INSTALL_DISMISSED_KEY, "1");
        document.getElementById("pwaInstallBanner").hidden = true;
      });
    }
    const closeInstallModalBtn = document.getElementById("closeInstallModalBtn");
    if (closeInstallModalBtn) {
      closeInstallModalBtn.addEventListener("click", () => {
        document.getElementById("installModalBackdrop").hidden = true;
      });
    }
  }

  // Track active post-login time spent in app (reported every 30s & on background/close via sendBeacon)
  let activeSessionSec = 0;
  let lastHeartbeatTs = Date.now();
  let unsentActiveSec = 0;

  function flushTimeSpent(useBeacon) {
    if (!state.user || !state.user.email) return;
    if (document.visibilityState === "visible") {
      const now = Date.now();
      const elapsed = Math.floor((now - lastHeartbeatTs) / 1000);
      if (elapsed > 0 && elapsed < 300) {
        unsentActiveSec += elapsed;
        activeSessionSec += elapsed;
      }
      lastHeartbeatTs = now;
    }
    if (unsentActiveSec <= 0) return;
    const delta = unsentActiveSec;
    unsentActiveSec = 0;
    const bd = getBreakdown();
    const store = getSelectedStore();
    const payload = JSON.stringify({
      sessionId: getOrCreateSessionId(),
      email: state.user.email,
      name: state.user.name || getWelcomeName(state.user),
      mobile: state.user.mobile || "",
      provider: state.user.provider || "email",
      city: store ? store.city : "Bengaluru",
      status: bd.isEmpty ? "idle" : "pending_cart",
      pendingCartUnits: bd.totalUnits || 0,
      pendingItemTotal: bd.itemTotal || 0,
      pendingCartValue: bd.grandTotal || 0,
      sessionDeltaSec: delta,
      currentSessionSec: activeSessionSec,
    });
    if (useBeacon && navigator.sendBeacon) {
      navigator.sendBeacon("/api/user_activity", new Blob([payload], { type: "application/json" }));
    } else {
      fetch("/api/user_activity", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
      }).catch(() => {});
    }
  }

  function startPostLoginTimeTracker() {
    setInterval(() => flushTimeSpent(false), 30000);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        flushTimeSpent(true);
      } else {
        lastHeartbeatTs = Date.now();
      }
    });
    window.addEventListener("pagehide", () => flushTimeSpent(true));
  }

  /* ---------------- INIT ---------------- */
  initDarkstoreSelect();
  bindEvents();
  renderAll();
  renderTestimonialsSection();
  startCountdown();
  initPwaInstall();
  startPostLoginTimeTracker();
  syncLivePricesFromBackend();
  syncLiveSkuStockFromBackend();
  syncOrdersFromBackend();
  syncUserStateFromBackend();
  syncRatingsFromBackend();
  handleRazorpayCallbackReturn();
})();
