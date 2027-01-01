/**
 * Namma Grocery Shopkeeper Inventory Dashboard
 * - Strict dual-gate: Google (Gmail) OAuth + Unique Shop Passcode (created once in Admin)
 * - Maintains ALL session, filter & draft form state in localStorage until explicit Log Out
 * - Calculates Total Price = Qty × Price/Unit automatically & syncs to Upstash Redis + Admin Console
 */
(function () {
  "use strict";

  const STORAGE_KEY = "namma_inventory_portal_state_v1";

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
    googleUser: saved.googleUser || null,
    shopPasscode: saved.shopPasscode || "",
    verified: Boolean(saved.verified),
    shop: saved.shop || null,
    items: [],
    summary: { totalSkus: 0, totalQty: 0, totalValue: 0 },
    segmentHealth: [],
    dateIst: "",
    searchQuery: saved.searchQuery || "",
    categoryFilter: saved.categoryFilter || "All",
    draft: saved.draft || { itemId: "", name: "", category: "Vegetables", unit: "1 kg", qty: "", pricePerUnit: "" },
  };

  function persistState() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          googleUser: state.googleUser,
          shopPasscode: state.shopPasscode,
          verified: state.verified,
          shop: state.shop,
          searchQuery: state.searchQuery,
          categoryFilter: state.categoryFilter,
          draft: state.draft,
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }

  function clearPersistedAndLogout() {
    state.googleUser = null;
    state.shopPasscode = "";
    state.verified = false;
    state.shop = null;
    state.items = [];
    state.summary = { totalSkus: 0, totalQty: 0, totalValue: 0 };
    state.searchQuery = "";
    state.categoryFilter = "All";
    state.draft = { itemId: "", name: "", category: "Vegetables", unit: "1 kg", qty: "", pricePerUnit: "" };
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore
    }
    const pInp = document.getElementById("invPasscodeInput");
    if (pInp) pInp.value = "";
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

  function fmtINR(n) {
    return `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  }

  function showGateError(msg) {
    const el = document.getElementById("invGateError");
    if (!el) return;
    if (!msg) {
      el.hidden = true;
      el.textContent = "";
    } else {
      el.textContent = msg;
      el.hidden = false;
    }
  }

  function showFormMsg(msg, isErr) {
    const el = document.getElementById("invFormMsg");
    if (!el) return;
    if (!msg) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.hidden = false;
    el.style.color = isErr ? "var(--destructive)" : "var(--primary)";
    el.textContent = msg;
  }

  function renderGateStatus() {
    const gStep = document.getElementById("invGoogleStep");
    const gBadge = document.getElementById("invGoogleBadge");
    const gOut = document.getElementById("invGoogleSignedOut");
    const gIn = document.getElementById("invGoogleSignedIn");
    const pInp = document.getElementById("invPasscodeInput");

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
    if (pInp && state.shopPasscode && !pInp.value) {
      pInp.value = state.shopPasscode;
    }
  }

  function showGate() {
    document.getElementById("invGate").hidden = false;
    document.getElementById("invDashboard").hidden = true;
    document.getElementById("invRefreshBtn").hidden = true;
    document.getElementById("invLogoutBtn").hidden = true;
    document.getElementById("invHeaderSub").textContent = "Shopkeeper Inventory · Locked";
    renderGateStatus();
  }

  function hydrateFormFromDraft() {
    const d = state.draft || {};
    document.getElementById("invEditItemId").value = d.itemId || "";
    document.getElementById("invNameInput").value = d.name || "";
    document.getElementById("invCatInput").value = d.category || "Vegetables";
    document.getElementById("invUnitInput").value = d.unit || "1 kg";
    document.getElementById("invQtyInput").value = d.qty !== undefined ? d.qty : "";
    document.getElementById("invPriceInput").value = d.pricePerUnit !== undefined ? d.pricePerUnit : "";
    document.getElementById("invFormTitle").textContent = d.itemId
      ? `Editing Item (${d.name || d.itemId})`
      : "Upload / Update Inventory Item";
    document.getElementById("invResetFormBtn").hidden = !d.itemId;
    updateAutoTotalPreview();
  }

  function updateAutoTotalPreview() {
    const q = Math.max(0, Number(document.getElementById("invQtyInput").value || 0));
    const p = Math.max(0, Number(document.getElementById("invPriceInput").value || 0));
    document.getElementById("invAutoTotalBox").textContent = fmtINR(Math.round(q * p * 100) / 100);
  }

  function captureDraft() {
    state.draft = {
      itemId: document.getElementById("invEditItemId").value || "",
      name: document.getElementById("invNameInput").value || "",
      category: document.getElementById("invCatInput").value || "Vegetables",
      unit: document.getElementById("invUnitInput").value || "1 kg",
      qty: document.getElementById("invQtyInput").value || "",
      pricePerUnit: document.getElementById("invPriceInput").value || "",
    };
    persistState();
    updateAutoTotalPreview();
  }

  function showDashboard() {
    document.getElementById("invGate").hidden = true;
    document.getElementById("invDashboard").hidden = false;
    document.getElementById("invRefreshBtn").hidden = false;
    document.getElementById("invLogoutBtn").hidden = false;
    document.getElementById("invHeaderSub").textContent = state.shop ? state.shop.shopName : "Shopkeeper Inventory";
    document.getElementById("invSearchInput").value = state.searchQuery;
    document.getElementById("invFilterCat").value = state.categoryFilter;
    hydrateFormFromDraft();
    renderInventory();
  }

  async function verifyAndLoadShop(passcode) {
    showGateError("");
    if (!state.googleUser || !state.googleUser.email) {
      showGateError("Step 1 required: Please sign in with Google first.");
      return false;
    }
    const cleanCode = String(passcode || "").trim().toUpperCase();
    if (!cleanCode) {
      showGateError("Step 2 required: Enter the unique Shop Passcode shared by Namma Grocery Admin.");
      return false;
    }
    try {
      const res = await fetch("/api/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify",
          shopkeeperEmail: state.googleUser.email,
          shopPasscode: cleanCode,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        state.verified = false;
        persistState();
        showGateError(data.error || "Invalid Shop Passcode.");
        return false;
      }
      state.shopPasscode = cleanCode;
      state.verified = true;
      state.shop = data.shop;
      state.items = data.items || [];
      state.summary = data.summary || { totalSkus: 0, totalQty: 0, totalValue: 0 };
      if (Array.isArray(data.segmentHealth)) state.segmentHealth = data.segmentHealth;
      if (data.dateIst) state.dateIst = data.dateIst;
      persistState();
      return true;
    } catch {
      showGateError("Unable to reach inventory server. Please retry.");
      return false;
    }
  }

  async function saveItem() {
    showFormMsg("", false);
    const name = (document.getElementById("invNameInput").value || "").trim();
    const category = document.getElementById("invCatInput").value || "Vegetables";
    const unit = (document.getElementById("invUnitInput").value || "1 kg").trim();
    const qty = Number(document.getElementById("invQtyInput").value);
    const pricePerUnit = Number(document.getElementById("invPriceInput").value);
    const itemId = document.getElementById("invEditItemId").value || "";

    if (!name) {
      showFormMsg("Please enter Item Name.", true);
      return;
    }
    if (Number.isNaN(qty) || qty < 0 || Number.isNaN(pricePerUnit) || pricePerUnit < 0) {
      showFormMsg("Please enter valid Quantity and Price per Unit.", true);
      return;
    }

    const btn = document.getElementById("invSaveItemBtn");
    btn.disabled = true;
    btn.textContent = "Saving...";
    try {
      const res = await fetch("/api/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "upsert_item",
          shopkeeperEmail: state.googleUser.email,
          shopPasscode: state.shopPasscode,
          itemId,
          name,
          category,
          unit,
          qty,
          pricePerUnit,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        showFormMsg(data.error || "Could not save item.", true);
      } else {
        state.items = data.items || [];
        state.summary = data.summary || state.summary;
        if (Array.isArray(data.segmentHealth)) state.segmentHealth = data.segmentHealth;
        state.draft = { itemId: "", name: "", category: "Vegetables", unit: "1 kg", qty: "", pricePerUnit: "" };
        persistState();
        hydrateFormFromDraft();
        renderInventory();
        showFormMsg(`✓ Saved "${name}" (Total: ${fmtINR(qty * pricePerUnit)}) & synced to Admin Console for review.`, false);
      }
    } catch {
      showFormMsg("Network error while saving item.", true);
    } finally {
      btn.disabled = false;
      btn.textContent = "Save Item";
    }
  }

  async function deleteItem(itemId) {
    try {
      const res = await fetch("/api/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "delete_item",
          shopkeeperEmail: state.googleUser.email,
          shopPasscode: state.shopPasscode,
          itemId,
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        state.items = data.items || [];
        state.summary = data.summary || state.summary;
        if (Array.isArray(data.segmentHealth)) state.segmentHealth = data.segmentHealth;
        renderInventory();
      }
    } catch {
      // Ignore
    }
  }

  function renderInventory() {
    const banner = document.getElementById("invShopBanner");
    const kpiRow = document.getElementById("invKpiRow");
    const wrap = document.getElementById("invTableWrap");
    if (!banner || !kpiRow || !wrap) return;

    const shop = state.shop || {};
    const personName = state.googleUser?.name || state.googleUser?.email?.split("@")[0] || "Partner";
    const g = getGreetingOfDay();
    banner.style.background = "linear-gradient(135deg, #F0FDF4, #FFFFFF)";
    banner.style.borderColor = "#86EFAC";
    banner.innerHTML = `
      <div>
        <div style="font-size:18px; font-weight:800; color:#14532D; margin-bottom:4px;">${g.icon} Hello ${esc(personName)}, ${g.text}!</div>
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <span class="rule-badge badge-emerald">✓ VERIFIED PARTNER SHOP</span>
          <strong style="font-size:15px; color:var(--foreground);">${esc(shop.shopName || "Partner Shop")}</strong>
        </div>
        <p style="font-size:12.5px; color:var(--muted-foreground); margin-top:4px;">
          Owner: <strong>${esc(shop.ownerName || "—")}</strong> · ${esc(shop.area || "Bengaluru")} · Logged in as <strong>${esc(state.googleUser?.email || "")}</strong>
        </p>
      </div>
      <div style="text-align:right;">
        <span style="font-size:11px; color:var(--muted-foreground); display:block;">SHOP PASSCODE</span>
        <code style="font-size:14px; font-weight:800; color:var(--primary); background:var(--primary-soft); padding:4px 10px; border-radius:8px;">${esc(state.shopPasscode)}</code>
      </div>
    `;

    const segCard = document.getElementById("invSegmentHealthCard");
    if (segCard && Array.isArray(state.segmentHealth) && state.segmentHealth.length > 0) {
      segCard.hidden = false;
      const riskySegs = state.segmentHealth.filter((s) => s.status === "risky");
      const badgeStyle = (st) =>
        st === "risky"
          ? "background:#FEF2F2; border:1px solid #FECACA; color:#B91C1C;"
          : st === "excellent"
          ? "background:#ECFDF5; border:1px solid #86EFAC; color:#15803D;"
          : "background:#FFFBEB; border:1px solid #FDE68A; color:#B45309;";
      const labelTxt = (st) => (st === "risky" ? "🔴 Risky" : st === "excellent" ? "🟢 Excellent" : "🟡 Good");
      segCard.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; margin-bottom:8px;">
          <strong style="font-size:13.5px;">📊 Daily Segment Stock Health (${esc(state.dateIst || "Today")}) ${riskySegs.length ? `· ${riskySegs.length} Segment(s) Need Urgent Restock` : ""}</strong>
          <span style="font-size:11.5px; color:var(--muted-foreground);">SKUs &lt; 10 qty are hidden from customers until restocked</span>
        </div>
        <div style="display:flex; flex-wrap:wrap; gap:6px;">
          ${state.segmentHealth
            .map(
              (s) => `<span style="font-size:11.5px; font-weight:700; padding:4px 9px; border-radius:99px; ${badgeStyle(s.status)}">${labelTxt(s.status)} · ${esc(s.segment)} (${s.riskyCount} risky${s.hiddenCount ? `, ${s.hiddenCount} hidden` : ""})</span>`
            )
            .join("")}
        </div>
      `;
    }

    kpiRow.innerHTML = `
      <div class="coss-card" style="padding:14px;">
        <span style="font-size:11.5px; color:var(--muted-foreground); font-weight:700;">UPLOADED ITEMS</span>
        <strong style="display:block; font-size:24px; margin-top:4px;">${state.summary.totalSkus || 0}</strong>
      </div>
      <div class="coss-card" style="padding:14px;">
        <span style="font-size:11.5px; color:var(--muted-foreground); font-weight:700;">TOTAL QUANTITY (UNITS)</span>
        <strong style="display:block; font-size:24px; margin-top:4px;">${Number(state.summary.totalQty || 0).toLocaleString("en-IN")}</strong>
      </div>
      <div class="coss-card" style="padding:14px;">
        <span style="font-size:11.5px; color:var(--muted-foreground); font-weight:700;">TOTAL INVENTORY VALUE</span>
        <strong style="display:block; font-size:24px; margin-top:4px; color:var(--primary);">${fmtINR(state.summary.totalValue || 0)}</strong>
      </div>
    `;

    const q = state.searchQuery.trim().toLowerCase();
    const filtered = state.items.filter((it) => {
      if (state.categoryFilter !== "All" && it.category !== state.categoryFilter) return false;
      if (q && !String(it.name || "").toLowerCase().includes(q)) return false;
      return true;
    });

    if (!filtered.length) {
      wrap.innerHTML = `<p style="padding:20px; text-align:center; color:var(--muted-foreground);">No inventory items match this filter yet. Add one above!</p>`;
      return;
    }

    const filteredTotal = filtered.reduce((s, i) => s + Number(i.totalPrice || 0), 0);
    wrap.innerHTML = `
      <table class="inv-table">
        <thead>
          <tr>
            <th>Item Name</th>
            <th>Category</th>
            <th>Unit</th>
            <th>Qty</th>
            <th>Price / Unit</th>
            <th>Total Price</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          ${filtered
            .map(
              (it) => `
            <tr>
              <td><strong>${esc(it.name)}</strong></td>
              <td><span class="rule-badge badge-green">${esc(it.category)}</span></td>
              <td>${esc(it.unit)}</td>
              <td><strong>${Number(it.qty || 0)}</strong></td>
              <td>${fmtINR(it.pricePerUnit)}</td>
              <td><strong style="color:var(--primary);">${fmtINR(it.totalPrice)}</strong></td>
              <td style="white-space:nowrap;">
                <button type="button" class="btn-outline-sm inv-edit-btn" data-id="${esc(it.itemId)}">Edit</button>
                <button type="button" class="btn-outline-sm inv-del-btn" data-id="${esc(it.itemId)}" style="color:var(--destructive);">Delete</button>
              </td>
            </tr>
          `
            )
            .join("")}
        </tbody>
        <tfoot>
          <tr style="background:var(--bg-soft); font-weight:800;">
            <td colspan="5" style="padding:11px 12px; text-align:right;">Total Value for Shown Items (${filtered.length}):</td>
            <td colspan="2" style="padding:11px 12px; color:var(--primary); font-size:14px;">${fmtINR(filteredTotal)}</td>
          </tr>
        </tfoot>
      </table>
    `;
  }

  async function handleOAuthReturn() {
    const params = new URLSearchParams(window.location.search);
    const token = params.get("oauth_token");
    const authErr = params.get("auth_error");
    if (!token && !authErr) return;

    window.history.replaceState({}, document.title, window.location.pathname);
    if (authErr) {
      showGateError(`Google Sign-In did not complete (${authErr}). Please try again.`);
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
        showGateError(data.error || "Google Sign-In session expired. Please sign in again.");
      }
    } catch {
      showGateError("Unable to complete Google Sign-In. Please retry.");
    }
  }

  function bindEvents() {
    document.getElementById("invUnlockBtn").addEventListener("click", async () => {
      const code = document.getElementById("invPasscodeInput").value;
      const ok = await verifyAndLoadShop(code);
      if (ok) showDashboard();
    });

    document.getElementById("invPasscodeInput").addEventListener("input", (e) => {
      state.shopPasscode = e.target.value.trim().toUpperCase();
      persistState();
    });

    document.getElementById("invPasscodeInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") document.getElementById("invUnlockBtn").click();
    });

    document.getElementById("invRefreshBtn").addEventListener("click", async () => {
      const ok = await verifyAndLoadShop(state.shopPasscode);
      if (ok) renderInventory();
    });

    document.getElementById("invLogoutBtn").addEventListener("click", clearPersistedAndLogout);
    document.getElementById("invSaveItemBtn").addEventListener("click", saveItem);

    ["invNameInput", "invCatInput", "invUnitInput", "invQtyInput", "invPriceInput"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener("input", captureDraft);
      if (el && el.tagName === "SELECT") el.addEventListener("change", captureDraft);
    });

    document.getElementById("invResetFormBtn").addEventListener("click", () => {
      state.draft = { itemId: "", name: "", category: "Vegetables", unit: "1 kg", qty: "", pricePerUnit: "" };
      persistState();
      hydrateFormFromDraft();
      showFormMsg("", false);
    });

    document.getElementById("invSearchInput").addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      persistState();
      renderInventory();
    });

    document.getElementById("invFilterCat").addEventListener("change", (e) => {
      state.categoryFilter = e.target.value;
      persistState();
      renderInventory();
    });

    document.getElementById("invTableWrap").addEventListener("click", (e) => {
      const editBtn = e.target.closest(".inv-edit-btn");
      if (editBtn) {
        const it = state.items.find((x) => x.itemId === editBtn.dataset.id);
        if (it) {
          state.draft = {
            itemId: it.itemId,
            name: it.name,
            category: it.category,
            unit: it.unit,
            qty: String(it.qty),
            pricePerUnit: String(it.pricePerUnit),
          };
          persistState();
          hydrateFormFromDraft();
          window.scrollTo({ top: 0, behavior: "smooth" });
        }
        return;
      }
      const delBtn = e.target.closest(".inv-del-btn");
      if (delBtn) {
        deleteItem(delBtn.dataset.id);
      }
    });
  }

  async function init() {
    bindEvents();
    await handleOAuthReturn();

    // Auto-restore persisted session & draft state until explicit Log Out
    if (state.googleUser?.email && state.shopPasscode && state.verified) {
      const ok = await verifyAndLoadShop(state.shopPasscode);
      if (ok) {
        showDashboard();
        return;
      }
    }
    showGate();
  }

  init();
})();
