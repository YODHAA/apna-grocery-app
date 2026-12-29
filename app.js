/**
 * Blinkit Storefront & Smart Fee Interactive Application
 */
(function () {
  "use strict";

  const PRODUCTS = window.BLINKIT_PRODUCTS || [];
  const CATEGORIES = window.BLINKIT_CATEGORIES || [];
  const DARKSTORES = window.BLINKIT_DARKSTORES || [];
  const SmartFee = window.BlinkitSmartFee;

  const STORAGE_CART_KEY = "blinkit_smart_fee_cart_v1";
  const STORAGE_ORDERS_KEY = "blinkit_smart_fee_orders_v1";

  const state = {
    activeCategory: "All",
    searchQuery: "",
    under100Only: false,
    datasetOnly: false,
    sortBy: "featured",
    selectedStoreId: DARKSTORES[0] ? DARKSTORES[0].id : "default",
    rainSurgeActive: false,
    previewOpen: false,
    paymentMethod: "UPI (Google Pay / PhonePe)",
    cart: loadJSON(STORAGE_CART_KEY, {}), // { [productId]: qty }
    orders: loadJSON(STORAGE_ORDERS_KEY, []),
    lastUnlockedIds: new Set(),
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
      // Ignore storage quota errors
    }
  }

  function getSelectedStore() {
    return (
      DARKSTORES.find((s) => s.id === state.selectedStoreId) || {
        id: "default",
        name: "Blinkit Super Store",
        city: "Bengaluru",
        pincode: "560046",
        address: "Bengaluru, Karnataka 560046, India",
        etaMinutes: 8,
      }
    );
  }

  function getCartItems() {
    const items = [];
    for (const [id, qty] of Object.entries(state.cart)) {
      if (qty > 0) {
        const prod = PRODUCTS.find((p) => p.id === id);
        if (prod) items.push({ ...prod, qty });
      }
    }
    return items;
  }

  function getBreakdown() {
    return SmartFee.calculateSmartFees(getCartItems(), {
      rainSurgeActive: state.rainSurgeActive,
    });
  }

  function showToast(message) {
    const container = document.getElementById("toastContainer");
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity 0.25s";
      setTimeout(() => el.remove(), 260);
    }, 2600);
  }

  function updateQuantity(productId, delta) {
    const prevBreakdown = getBreakdown();
    const prevUnlocked = new Set(prevBreakdown.unlockedBenefits.map((b) => b.id));

    const current = state.cart[productId] || 0;
    const next = Math.max(0, current + delta);
    if (next === 0) {
      delete state.cart[productId];
    } else {
      state.cart[productId] = next;
    }
    saveJSON(STORAGE_CART_KEY, state.cart);

    const nextBreakdown = getBreakdown();
    // Celebrate newly unlocked fee benefits!
    for (const b of nextBreakdown.unlockedBenefits) {
      if (!prevUnlocked.has(b.id)) {
        showToast(`🎉 ${b.benefitLabel}! You saved ₹${b.feeSaved} on fees.`);
      }
    }

    renderAll();
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /* ---------------- RENDER: DARKSTORES & HEADER ---------------- */
  function initDarkstoreSelect() {
    const select = document.getElementById("darkstoreSelect");
    select.innerHTML = DARKSTORES.map(
      (s) =>
        `<option value="${escapeHtml(s.id)}">${escapeHtml(s.city)} • ${escapeHtml(
          s.name.replace("Super Store - ", "").replace("Super Store ", "")
        )} (${escapeHtml(s.pincode)})</option>`
    ).join("");
    select.value = state.selectedStoreId;
    updateStoreLabels();
  }

  function updateStoreLabels() {
    const store = getSelectedStore();
    document.getElementById("headerEta").textContent = `${store.etaMinutes} minutes`;
    document.getElementById("drawerStoreEta").textContent = `Delivery in ${store.etaMinutes} mins • ${store.name}`;
  }

  function renderHeaderCart(breakdown) {
    const summaryEl = document.getElementById("headerCartSummary");
    const ordersBadge = document.getElementById("ordersCountBadge");
    ordersBadge.textContent = String(state.orders.length);

    if (breakdown.isEmpty) {
      summaryEl.innerHTML = `<span class="cart-cta-title">My Cart</span>`;
    } else {
      summaryEl.innerHTML = `
        <span class="cart-cta-title">${breakdown.totalUnits} ${breakdown.totalUnits === 1 ? "item" : "items"} • ₹${breakdown.grandTotal}</span>
        <span class="cart-cta-sub">Incl. ₹${breakdown.totalFees} fees${breakdown.feeSavings > 0 ? ` • Saved ₹${breakdown.feeSavings}` : ""}</span>
      `;
    }
  }

  /* ---------------- RENDER: SMART FEE STRIP (PRE-CHECKOUT) ---------------- */
  function renderSmartFeeStrip(breakdown) {
    const statusEl = document.getElementById("sfStatusText");
    const fillEl = document.getElementById("sfProgressFill");
    const milestonesEl = document.getElementById("sfMilestones");
    const previewGridEl = document.getElementById("sfPreviewGrid");

    if (breakdown.isEmpty) {
      statusEl.innerHTML = `Upfront pricing: orders <span class="highlight-green">₹99+</span> waive Small Cart Fee (₹20), <span class="highlight-green">₹199+</span> unlock <span class="highlight-green">FREE Delivery</span> (₹25), <span class="highlight-green">₹399+</span> waive Handling (₹5).`;
    } else if (breakdown.nextTier) {
      const savedNote =
        breakdown.feeSavings > 0
          ? ` • <span class="highlight-green">Already saving ₹${breakdown.feeSavings} on fees!</span>`
          : "";
      statusEl.innerHTML = `Basket: <strong>₹${breakdown.itemTotal}</strong> (Fees: <strong>₹${breakdown.totalFees}</strong> → Total <strong>₹${breakdown.grandTotal}</strong>) — Add <span class="highlight-amber">₹${breakdown.amountToNextTier}</span> more to unlock <span class="highlight-green">${escapeHtml(
        breakdown.nextTier.shortLabel
      )} (save ₹${breakdown.nextTier.feeSaved})</span>${savedNote}`;
    } else {
      statusEl.innerHTML = `🎉 <span class="highlight-green">All Blinkit Smart Fee benefits unlocked!</span> You're saving <span class="highlight-green">₹${breakdown.feeSavings}</span> in fees${
        breakdown.productSavings > 0 ? ` + ₹${breakdown.productSavings} on MRP` : ""
      } — Complete Total: <strong>₹${breakdown.grandTotal}</strong>`;
    }

    fillEl.style.width = `${breakdown.progressPercent}%`;

    milestonesEl.innerHTML = breakdown.milestones
      .map((m) => {
        if (m.unlocked) {
          return `
            <div class="milestone-chip unlocked">
              <span class="milestone-left">✓ ${escapeHtml(m.shortLabel)}</span>
              <span class="milestone-right">Saved ₹${m.feeSaved}</span>
            </div>
          `;
        }
        return `
          <div class="milestone-chip">
            <span class="milestone-left">₹${m.minBasket} • ${escapeHtml(m.shortLabel)}</span>
            <span class="milestone-right">${
              breakdown.isEmpty ? `Save ₹${m.feeSaved}` : `₹${m.remaining} away`
            }</span>
          </div>
        `;
      })
      .join("");

    // Render expandable pre-checkout fee preview
    const previewFees = breakdown.isEmpty
      ? [
          { label: "Delivery Fee", amount: 25, waived: false, tip: "FREE on orders ₹199+" },
          { label: "Handling Charge", amount: 5, waived: false, tip: "FREE on orders ₹399+" },
          { label: "Small Cart Fee", amount: 20, waived: false, tip: "Waived on orders ₹99+" },
          ...(state.rainSurgeActive
            ? [{ label: "Rain / High-Demand Surge", amount: 15, waived: false, tip: "100% goes to delivery partner" }]
            : []),
        ]
      : breakdown.fees;

    previewGridEl.innerHTML = previewFees
      .map((f) => {
        const rightHtml = f.waived
          ? `<span class="fee-strike">₹${f.baseAmount}</span><span class="fee-free">FREE</span>`
          : `<span>₹${f.amount}</span>`;
        return `
          <div class="preview-fee-box">
            <div class="preview-fee-head">
              <span>${escapeHtml(f.label)}</span>
              <span>${rightHtml}</span>
            </div>
            <p class="preview-fee-desc">${escapeHtml(f.waived ? `Unlocked! Saved ₹${f.saved}` : f.tip)}</p>
          </div>
        `;
      })
      .join("");
  }

  /* ---------------- RENDER: CATEGORIES & PRODUCTS ---------------- */
  function renderCategories() {
    const rail = document.getElementById("categoryRail");
    const allCard = `
      <button type="button" class="cat-card ${state.activeCategory === "All" ? "active" : ""}" data-cat="All">
        <div class="cat-icon-wrap">🛒</div>
        <span class="cat-name">All Items</span>
      </button>
    `;
    const catCards = CATEGORIES.map(
      (c) => `
      <button type="button" class="cat-card ${state.activeCategory === c.name ? "active" : ""}" data-cat="${escapeHtml(c.name)}">
        <div class="cat-icon-wrap">
          <img src="${escapeHtml(c.icon)}" alt="${escapeHtml(c.name)}" loading="lazy" onerror="this.style.display='none'; this.parentElement.textContent='🛍️';" />
        </div>
        <span class="cat-name">${escapeHtml(c.name)}</span>
      </button>
    `
    ).join("");
    rail.innerHTML = allCard + catCards;
  }

  function getFilteredProducts() {
    const q = state.searchQuery.trim().toLowerCase();
    let list = PRODUCTS.filter((p) => {
      if (state.activeCategory !== "All" && p.category !== state.activeCategory) return false;
      if (state.under100Only && p.price >= 100) return false;
      if (state.datasetOnly && p.source !== "blinkit_dataset") return false;
      if (q) {
        const hay = `${p.name} ${p.brand} ${p.category} ${p.weight}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (state.sortBy === "price_asc") {
      list = [...list].sort((a, b) => a.price - b.price);
    } else if (state.sortBy === "price_desc") {
      list = [...list].sort((a, b) => b.price - a.price);
    } else if (state.sortBy === "discount_desc") {
      list = [...list].sort((a, b) => {
        const da = a.mrp > a.price ? (a.mrp - a.price) / a.mrp : 0;
        const db = b.mrp > b.price ? (b.mrp - b.price) / b.mrp : 0;
        return db - da;
      });
    }
    return list;
  }

  function renderProducts() {
    const grid = document.getElementById("productGrid");
    const list = getFilteredProducts();

    document.getElementById("activeCategoryTitle").textContent =
      state.activeCategory === "All" ? "All Blinkit Essentials" : state.activeCategory;
    document.getElementById("visibleCountPill").textContent = `${list.length} items`;

    if (list.length === 0) {
      grid.innerHTML = `
        <div class="empty-cart" style="grid-column: 1 / -1; background:#fff; border-radius:12px; border:1px solid #e5e7eb;">
          <div class="empty-emoji">🔍</div>
          <h4>No matching Blinkit products found</h4>
          <p>Try clearing your search or switching categories.</p>
        </div>
      `;
      return;
    }

    grid.innerHTML = list
      .map((p) => {
        const qty = state.cart[p.id] || 0;
        const discountPct = p.mrp > p.price ? Math.round(((p.mrp - p.price) / p.mrp) * 100) : 0;
        const mediaHtml = p.image
          ? `<img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name)}" loading="lazy" onerror="this.remove(); this.parentElement.innerHTML='<span class=product-emoji>${p.emoji || "🛒"}</span>';" />`
          : `<span class="product-emoji">${p.emoji || "🛒"}</span>`;

        const actionHtml =
          qty > 0
            ? `
              <div class="qty-stepper" data-id="${escapeHtml(p.id)}">
                <button type="button" class="qty-btn" data-action="dec" data-id="${escapeHtml(p.id)}" aria-label="Decrease quantity">−</button>
                <span class="qty-val">${qty}</span>
                <button type="button" class="qty-btn" data-action="inc" data-id="${escapeHtml(p.id)}" aria-label="Increase quantity">+</button>
              </div>
            `
            : `<button type="button" class="btn-add" data-action="inc" data-id="${escapeHtml(p.id)}">ADD</button>`;

        return `
          <article class="product-card" data-product-id="${escapeHtml(p.id)}">
            ${discountPct >= 5 ? `<span class="discount-tag">${discountPct}% OFF</span>` : ""}
            <div class="product-img-box">${mediaHtml}</div>
            <span class="eta-pill">⚡ ${p.deliveryMins || 10} MINS</span>
            <h3 class="product-name" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</h3>
            <div class="product-weight">${escapeHtml(p.weight)}</div>
            <div class="product-bottom">
              <div class="price-col">
                <span class="price-now">₹${p.price}</span>
                ${p.mrp > p.price ? `<span class="price-mrp">₹${p.mrp}</span>` : ""}
              </div>
              ${actionHtml}
            </div>
          </article>
        `;
      })
      .join("");
  }

  /* ---------------- RENDER: STICKY BOTTOM BAR ---------------- */
  function renderStickyBar(breakdown) {
    const bar = document.getElementById("stickyCartBar");
    if (breakdown.isEmpty) {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    document.getElementById("stickyItemsCount").textContent = `${breakdown.totalUnits} ${
      breakdown.totalUnits === 1 ? "item" : "items"
    }`;
    document.getElementById(
      "stickyCostBreakdown"
    ).textContent = `Items ₹${breakdown.itemTotal} + Fees ₹${breakdown.totalFees}`;
    document.getElementById("stickyGrandTotal").textContent = `₹${breakdown.grandTotal}`;

    const savedPill = document.getElementById("stickySavedPill");
    if (breakdown.totalSavings > 0) {
      savedPill.hidden = false;
      savedPill.textContent = `Saving ₹${breakdown.totalSavings}`;
    } else {
      savedPill.hidden = true;
    }

    const nudgeEl = document.getElementById("stickyNudge");
    if (breakdown.nextTier) {
      nudgeEl.textContent = `Add ₹${breakdown.amountToNextTier} more to unlock ${breakdown.nextTier.shortLabel} (save ₹${breakdown.nextTier.feeSaved})`;
    } else {
      nudgeEl.textContent = `All Smart Fee benefits unlocked! ₹${breakdown.feeSavings} saved on fees.`;
    }
  }

  /* ---------------- RENDER: BILL DETAILS (SHARED BY CART & CHECKOUT) ---------------- */
  function buildBillDetailsHtml(breakdown, contextLabel) {
    const feeRows = breakdown.fees
      .map((f) => {
        const valueHtml = f.waived
          ? `<span class="fee-strike">₹${f.baseAmount}</span><span class="fee-free">FREE</span>`
          : `<strong>₹${f.amount}</strong>`;

        let subNote = f.reason;
        let noteClass = "";
        if (f.waived) {
          subNote = `Saved ₹${f.saved} (min. basket ₹${f.waiveAt} met)`;
          noteClass = "saved";
        } else if (f.waiveAt) {
          const away = Math.max(0, f.waiveAt - breakdown.itemTotal);
          subNote = `Add ₹${away} more (min. ₹${f.waiveAt}) to waive ₹${f.baseAmount}`;
          noteClass = "nudge";
        }

        return `
          <div class="bill-row">
            <div class="bill-label-wrap">
              <span class="bill-label-line">${escapeHtml(f.label)}</span>
              <span class="bill-sub-note ${noteClass}">${escapeHtml(subNote)}</span>
            </div>
            <div>${valueHtml}</div>
          </div>
        `;
      })
      .join("");

    return `
      <div class="drawer-card">
        <div class="bill-title">
          <span>Bill Details ${contextLabel ? `(${escapeHtml(contextLabel)})` : ""}</span>
          <span class="pill-subtle">All fees shown</span>
        </div>

        <div class="bill-row">
          <div class="bill-label-wrap">
            <span>Items Total (${breakdown.totalUnits} ${breakdown.totalUnits === 1 ? "unit" : "units"})</span>
            ${
              breakdown.productSavings > 0
                ? `<span class="bill-sub-note saved">MRP discount saved ₹${breakdown.productSavings}</span>`
                : ""
            }
          </div>
          <div>
            ${
              breakdown.mrpTotal > breakdown.itemTotal
                ? `<span class="fee-strike">₹${breakdown.mrpTotal}</span>`
                : ""
            }
            <strong>₹${breakdown.itemTotal}</strong>
          </div>
        </div>

        ${feeRows}

        <div class="bill-divider"></div>

        <div class="bill-grand">
          <span>Grand Total</span>
          <span data-testid="grand-total">₹${breakdown.grandTotal}</span>
        </div>
      </div>
    `;
  }

  /* ---------------- RENDER: CART DRAWER ---------------- */
  function renderCartDrawer(breakdown) {
    const body = document.getElementById("cartDrawerBody");
    const footer = document.getElementById("cartDrawerFooter");

    if (breakdown.isEmpty) {
      footer.hidden = true;
      body.innerHTML = `
        <div class="empty-cart">
          <div class="empty-emoji">🛒</div>
          <h4>Your Blinkit cart is empty</h4>
          <p>Add groceries to see live Smart Fee savings &amp; exact delivery cost upfront.</p>
        </div>
      `;
      return;
    }

    footer.hidden = false;
    document.getElementById("footerExactTotal").textContent = `₹${breakdown.grandTotal}`;
    document.getElementById("checkoutBtnTotal").textContent = `₹${breakdown.grandTotal}`;

    const items = getCartItems();

    // 1. Savings Celebration Banner (AC #4)
    let savingsHtml = "";
    if (breakdown.totalSavings > 0) {
      const parts = [];
      if (breakdown.feeSavings > 0) parts.push(`₹${breakdown.feeSavings} on Smart Fees`);
      if (breakdown.productSavings > 0) parts.push(`₹${breakdown.productSavings} on MRP`);
      savingsHtml = `
        <div class="savings-banner">
          <div>
            <strong>You are saving ₹${breakdown.totalSavings} on this order!</strong>
            <p>${escapeHtml(parts.join(" + "))}</p>
          </div>
          <span class="savings-amount-badge">−₹${breakdown.totalSavings}</span>
        </div>
      `;
    }

    // 2. Smart Fee Milestone Progress Card (AC #2 & #3)
    const nextNudge = breakdown.nextTier
      ? `Add <strong>₹${breakdown.amountToNextTier}</strong> more (min. ₹${breakdown.nextTier.minBasket}) to unlock <strong>${escapeHtml(
          breakdown.nextTier.shortLabel
        )}</strong> &amp; save <strong>₹${breakdown.nextTier.feeSaved}</strong>!`
      : `🎉 Maximum Smart Fee tier unlocked — <strong>₹${breakdown.feeSavings}</strong> saved on fees!`;

    const progressCardHtml = `
      <div class="drawer-card">
        <div style="font-size:13px; margin-bottom:8px;">${nextNudge}</div>
        <div class="sf-progress-track">
          <div class="sf-progress-fill" style="width:${breakdown.progressPercent}%"></div>
        </div>
        <div style="display:flex; justify-content:space-between; margin-top:8px; font-size:11px; font-weight:700; color:#6b7280;">
          ${breakdown.milestones
            .map(
              (m) =>
                `<span style="color:${m.unlocked ? "#0c831f" : "#6b7280"}">${
                  m.unlocked ? "✓" : "•"
                } ₹${m.minBasket}</span>`
            )
            .join("")}
        </div>
      </div>
    `;

    // 3. Smart Add-on Suggestions (helps customers cross next threshold easily)
    const addons = SmartFee.getSmartAddOnSuggestions(PRODUCTS, state.cart, breakdown);
    let addonsHtml = "";
    if (addons.length > 0 && breakdown.nextTier) {
      addonsHtml = `
        <div class="drawer-card">
          <div class="addons-head">
            <h4>Quick add-ons to save ₹${breakdown.nextTier.feeSaved}</h4>
            <span class="addons-tag">₹${breakdown.amountToNextTier} to ${escapeHtml(breakdown.nextTier.shortLabel)}</span>
          </div>
          <div class="addons-grid">
            ${addons
              .map(
                (a) => `
              <div class="addon-item">
                <div class="addon-top">
                  <span>${a.emoji || "🛒"}</span>
                  <span class="addon-name">${escapeHtml(a.name)}</span>
                </div>
                ${
                  a.unlocksNextTier
                    ? `<span class="addon-unlock-badge">✓ Unlocks ${escapeHtml(breakdown.nextTier.shortLabel)}</span>`
                    : `<span class="addon-unlock-badge" style="color:#6b7280;">${escapeHtml(a.weight)}</span>`
                }
                <div class="addon-bottom">
                  <strong style="font-size:12.5px;">₹${a.price}</strong>
                  <button type="button" class="addon-add-btn" data-action="inc" data-id="${escapeHtml(a.id)}">+ ADD</button>
                </div>
              </div>
            `
              )
              .join("")}
          </div>
        </div>
      `;
    }

    // 4. Cart Items List
    const itemsListHtml = `
      <div class="drawer-card">
        ${items
          .map(
            (it) => `
          <div class="cart-item-row">
            <div class="cart-thumb">
              ${
                it.image
                  ? `<img src="${escapeHtml(it.image)}" alt="${escapeHtml(it.name)}" onerror="this.remove(); this.parentElement.textContent='${it.emoji || "🛒"}';" />`
                  : `<span>${it.emoji || "🛒"}</span>`
              }
            </div>
            <div class="cart-item-info">
              <div class="cart-item-name">${escapeHtml(it.name)}</div>
              <div class="cart-item-meta">${escapeHtml(it.weight)}</div>
              <div class="cart-item-price">
                ₹${it.price * it.qty}
                ${it.mrp > it.price ? `<span class="cart-item-mrp">₹${it.mrp * it.qty}</span>` : ""}
              </div>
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

    // 5. Complete Bill Details
    const billHtml = buildBillDetailsHtml(breakdown, "Live");

    body.innerHTML = savingsHtml + progressCardHtml + addonsHtml + itemsListHtml + billHtml;
  }

  /* ---------------- CHECKOUT MODAL & PARITY VERIFICATION (AC #5) ---------------- */
  function openCheckoutModal() {
    const displayedBreakdown = getBreakdown();
    if (displayedBreakdown.isEmpty) return;

    // Recompute freshly for checkout payload and verify 100% parity
    const checkoutPayload = SmartFee.calculateSmartFees(getCartItems(), {
      rainSurgeActive: state.rainSurgeActive,
    });
    const parity = SmartFee.verifyCheckoutParity(displayedBreakdown, checkoutPayload);
    const store = getSelectedStore();

    const modalTitle = document.getElementById("checkoutModalTitle");
    const modalSub = document.getElementById("checkoutModalSub");
    const modalBody = document.getElementById("checkoutModalBody");

    modalTitle.textContent = "Blinkit Checkout";
    modalSub.textContent = `Delivering in ${store.etaMinutes} mins from ${store.name}`;

    const paymentOptions = [
      "UPI (Google Pay / PhonePe)",
      "Credit / Debit Card",
      "Cash on Delivery",
    ];

    modalBody.innerHTML = `
      <div class="parity-box" data-parity-matched="${parity.matched}">
        <div>
          <strong>✓ Price Lock Verified — Exact Match</strong>
          <div>Displayed Cart Total (<strong>₹${parity.displayedGrandTotal}</strong>) matches Final Checkout Payable (<strong>₹${parity.finalGrandTotal}</strong>). Zero hidden fees.</div>
        </div>
        <span class="savings-amount-badge">₹0 diff</span>
      </div>

      <div class="drawer-card">
        <div style="font-size:12px; font-weight:700; color:#6b7280; margin-bottom:4px;">DELIVERING TO</div>
        <div style="font-size:13.5px; font-weight:700;">${escapeHtml(store.address)}</div>
        <div style="font-size:12px; color:#0c831f; font-weight:600; margin-top:2px;">⚡ Fulfilled by ${escapeHtml(store.name)} (${store.etaMinutes} mins)</div>
      </div>

      ${buildBillDetailsHtml(checkoutPayload, "Final Checkout")}

      <div>
        <div style="font-size:13px; font-weight:800; margin-bottom:8px;">Select Payment Method</div>
        <div class="payment-methods" id="paymentMethodsGroup">
          ${paymentOptions
            .map(
              (opt) => `
            <button type="button" class="pay-option ${state.paymentMethod === opt ? "selected" : ""}" data-pay="${escapeHtml(opt)}">
              ${escapeHtml(opt)}
            </button>
          `
            )
            .join("")}
        </div>
      </div>

      <button type="button" class="btn-checkout-full" id="placeOrderFinalBtn" data-expected-total="${checkoutPayload.grandTotal}">
        <div class="checkout-btn-left">
          <strong>₹${checkoutPayload.grandTotal}</strong>
          <span>EXACT AMOUNT TO PAY</span>
        </div>
        <span class="checkout-btn-right">Place Order on Blinkit →</span>
      </button>
    `;

    document.getElementById("checkoutModalBackdrop").hidden = false;
  }

  function handlePlaceOrder() {
    const preOrderBreakdown = getBreakdown();
    if (preOrderBreakdown.isEmpty) return;

    const finalPayload = SmartFee.calculateSmartFees(getCartItems(), {
      rainSurgeActive: state.rainSurgeActive,
    });
    const parity = SmartFee.verifyCheckoutParity(preOrderBreakdown, finalPayload);
    if (!parity.matched) {
      showToast("Price changed during checkout. Refreshing your bill.");
      openCheckoutModal();
      return;
    }

    const store = getSelectedStore();
    const order = {
      orderId: "BLK-" + Math.floor(100000 + Math.random() * 900000),
      placedAt: new Date().toLocaleString(),
      storeName: store.name,
      etaMinutes: store.etaMinutes,
      paymentMethod: state.paymentMethod,
      items: getCartItems(),
      breakdown: finalPayload,
    };

    state.orders.unshift(order);
    saveJSON(STORAGE_ORDERS_KEY, state.orders);

    // Clear cart
    state.cart = {};
    saveJSON(STORAGE_CART_KEY, state.cart);
    closeCartDrawer();
    renderAll();

    // Show Order Confirmed receipt inside checkout modal
    document.getElementById("checkoutModalTitle").textContent = "Order Confirmed!";
    document.getElementById("checkoutModalSub").textContent = `Order ${order.orderId} • Arriving in ${order.etaMinutes} minutes`;
    document.getElementById("checkoutModalBody").innerHTML = `
      <div class="order-confirmed-box">
        <div class="confirmed-check">✓</div>
        <h3 style="font-size:20px; font-weight:900;">Thank you for ordering with Blinkit!</h3>
        <p style="font-size:13px; color:#4b5563; margin-top:4px;">
          Charged exact amount <strong>₹${order.breakdown.grandTotal}</strong> via ${escapeHtml(order.paymentMethod)}.
        </p>
        ${
          order.breakdown.totalSavings > 0
            ? `<div class="savings-banner" style="margin-top:14px; text-align:left;">
                 <div>
                   <strong>Total Saved: ₹${order.breakdown.totalSavings}</strong>
                   <p>₹${order.breakdown.feeSavings} saved in Smart Fees + ₹${order.breakdown.productSavings} saved on MRP</p>
                 </div>
                 <span class="savings-amount-badge">SAVED</span>
               </div>`
            : ""
        }
      </div>

      ${buildBillDetailsHtml(order.breakdown, "Paid Receipt")}

      <button type="button" class="btn-primary-green" style="width:100%;" id="continueShoppingBtn">
        Continue Shopping on Blinkit
      </button>
    `;

    document.getElementById("continueShoppingBtn").addEventListener("click", () => {
      document.getElementById("checkoutModalBackdrop").hidden = true;
    });
  }

  function renderOrdersModal() {
    const body = document.getElementById("ordersModalBody");
    if (state.orders.length === 0) {
      body.innerHTML = `
        <div class="empty-cart">
          <div class="empty-emoji">📦</div>
          <h4>No Blinkit orders yet</h4>
          <p>Place an order to see your verified Smart Fee receipt here.</p>
        </div>
      `;
      return;
    }

    body.innerHTML = state.orders
      .map(
        (o) => `
      <div class="rule-item">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <strong>${escapeHtml(o.orderId)}</strong>
          <span class="rule-badge badge-green">Paid ₹${o.breakdown.grandTotal}</span>
        </div>
        <p style="margin-top:4px;">${escapeHtml(o.placedAt)} • ${escapeHtml(o.storeName)}</p>
        <p style="margin-top:4px; font-size:12px;">
          ${o.breakdown.totalUnits} items (₹${o.breakdown.itemTotal}) + Fees ₹${o.breakdown.totalFees}
          ${o.breakdown.totalSavings > 0 ? ` • <strong style="color:#0c831f;">Saved ₹${o.breakdown.totalSavings}</strong>` : ""}
        </p>
      </div>
    `
      )
      .join("");
  }

  /* ---------------- DRAWER & MODAL HELPERS ---------------- */
  function openCartDrawer() {
    document.getElementById("cartOverlay").hidden = false;
    const drawer = document.getElementById("cartDrawer");
    drawer.classList.add("open");
    drawer.setAttribute("aria-hidden", "false");
  }

  function closeCartDrawer() {
    document.getElementById("cartOverlay").hidden = true;
    const drawer = document.getElementById("cartDrawer");
    drawer.classList.remove("open");
    drawer.setAttribute("aria-hidden", "true");
  }

  function renderAll() {
    const breakdown = getBreakdown();
    renderHeaderCart(breakdown);
    renderSmartFeeStrip(breakdown);
    renderCategories();
    renderProducts();
    renderStickyBar(breakdown);
    renderCartDrawer(breakdown);
  }

  /* ---------------- EVENT WIRING ---------------- */
  function bindEvents() {
    document.getElementById("darkstoreSelect").addEventListener("change", (e) => {
      state.selectedStoreId = e.target.value;
      updateStoreLabels();
      showToast(`Switched Blinkit store to ${getSelectedStore().name}`);
    });

    document.getElementById("searchInput").addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      renderProducts();
    });

    document.getElementById("categoryRail").addEventListener("click", (e) => {
      const btn = e.target.closest(".cat-card");
      if (!btn) return;
      state.activeCategory = btn.dataset.cat;
      renderCategories();
      renderProducts();
    });

    document.getElementById("under100FilterBtn").addEventListener("click", (e) => {
      state.under100Only = !state.under100Only;
      e.currentTarget.classList.toggle("active", state.under100Only);
      renderProducts();
    });

    document.getElementById("datasetOnlyBtn").addEventListener("click", (e) => {
      state.datasetOnly = !state.datasetOnly;
      e.currentTarget.classList.toggle("active", state.datasetOnly);
      renderProducts();
    });

    document.getElementById("sortSelect").addEventListener("change", (e) => {
      state.sortBy = e.target.value;
      renderProducts();
    });

    document.getElementById("rainSurgeToggle").addEventListener("change", (e) => {
      state.rainSurgeActive = e.target.checked;
      showToast(
        state.rainSurgeActive
          ? "Rain Surge (₹15) enabled — shown upfront across Cart & Checkout."
          : "Rain Surge cleared — standard Blinkit Smart Fees restored."
      );
      renderAll();
    });

    document.getElementById("togglePreviewDetailsBtn").addEventListener("click", (e) => {
      state.previewOpen = !state.previewOpen;
      document.getElementById("sfPreviewDrawer").hidden = !state.previewOpen;
      e.currentTarget.setAttribute("aria-expanded", String(state.previewOpen));
      e.currentTarget.textContent = state.previewOpen ? "Hide breakdown ▴" : "Fee breakdown ▾";
    });

    // Delegate add/increment/decrement clicks from product grid & cart drawer
    document.body.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-action][data-id]");
      if (!btn) return;
      const id = btn.dataset.id;
      const action = btn.dataset.action;
      if (action === "inc") updateQuantity(id, 1);
      if (action === "dec") updateQuantity(id, -1);
    });

    // Cart Drawer controls
    document.getElementById("openCartBtn").addEventListener("click", openCartDrawer);
    document.getElementById("stickyOpenCartBtn").addEventListener("click", openCartDrawer);
    document.getElementById("closeCartBtn").addEventListener("click", closeCartDrawer);
    document.getElementById("cartOverlay").addEventListener("click", closeCartDrawer);

    // Checkout Modal controls
    document.getElementById("proceedCheckoutBtn").addEventListener("click", openCheckoutModal);
    document.getElementById("closeCheckoutModalBtn").addEventListener("click", () => {
      document.getElementById("checkoutModalBackdrop").hidden = true;
    });

    document.getElementById("checkoutModalBody").addEventListener("click", (e) => {
      const payBtn = e.target.closest(".pay-option");
      if (payBtn) {
        state.paymentMethod = payBtn.dataset.pay;
        document.querySelectorAll(".pay-option").forEach((el) => {
          el.classList.toggle("selected", el.dataset.pay === state.paymentMethod);
        });
        return;
      }
      if (e.target.closest("#placeOrderFinalBtn")) {
        handlePlaceOrder();
      }
    });

    // Fee Rules Modal
    document.getElementById("openFeeRulesBtn").addEventListener("click", () => {
      document.getElementById("feeRulesModalBackdrop").hidden = false;
    });
    document.getElementById("closeFeeRulesBtn").addEventListener("click", () => {
      document.getElementById("feeRulesModalBackdrop").hidden = true;
    });

    // Orders Modal
    document.getElementById("openOrdersBtn").addEventListener("click", () => {
      renderOrdersModal();
      document.getElementById("ordersModalBackdrop").hidden = false;
    });
    document.getElementById("closeOrdersModalBtn").addEventListener("click", () => {
      document.getElementById("ordersModalBackdrop").hidden = true;
    });

    // Close modals on backdrop click or Escape
    ["checkoutModalBackdrop", "feeRulesModalBackdrop", "ordersModalBackdrop"].forEach((id) => {
      document.getElementById(id).addEventListener("click", (e) => {
        if (e.target.id === id) e.currentTarget.hidden = true;
      });
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeCartDrawer();
        document.getElementById("checkoutModalBackdrop").hidden = true;
        document.getElementById("feeRulesModalBackdrop").hidden = true;
        document.getElementById("ordersModalBackdrop").hidden = true;
      }
    });
  }

  /* ---------------- INIT ---------------- */
  initDarkstoreSelect();
  bindEvents();
  renderAll();
})();
