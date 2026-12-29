# Apna Grocery Smart Fee — Feature Derivation, Data Logic, RICE & GTM Reference

This document captures all product specifications, dataset analyses, hidden pattern discoveries, pricing/arbitrage math, RICE prioritization, and Go-To-Market (GTM) decisions discussed for **Grocery (`apna-grocery-app`)**.

---

## 1. Product Decision Log & Requirements Baseline

| Decision Area | Final Locked Choice | Rationale |
|---|---|---|
| **Brand & Feature Name** | **Grocery** / **Grocery Smart Fee** *(replaces `Apna_App` & `Blinkit` everywhere)* | Consistent Indian consumer grocery brand identity across all screens, receipts, and metadata. |
| **Target Market & Currency** | **India (`INR` / `₹` everywhere)**, `en-IN` formatting, Indian cities/pincodes, **Any UPI App via Razorpay Payment Link (`https://rzp.io/rzp/HiDVZ6Ln`)** + RuPay / Cards / COD | Built specifically for Indian quick-commerce shopping habits, instant UPI checkout, and price sensitivity. |
| **Visual Theme & Surfaces** | **100% Light Background** across all webpages, modals, drawers, bottom sheets & mobile screens; **Forest Green (`#3D7F5D`) + Soft Mint (`#EFF6F1`)** from `Images/` + **Google Material 3** clarity + [**coss ui**](https://coss.com/ui) component craft (semantic CSS tokens, opaque hairline borders, subtle bottom micro-shadows) | High-trust, clean, readable Indian grocery aesthetic with crisp modern UI depth. |
| **Imagery & Avatars** | **Indian people imagery & avatars** (hero shopper portrait, overlapping Indian customer rating avatars, lifestyle deal photos, Indian delivery partner avatar) | Authentic local market resonance and social trust. |
| **Platforms** | **Fully Responsive Desktop Webpage + Mobile App (PWA)** with light bottom-tab navigation on mobile & full desktop storefront | Seamless experience on both mobile and desktop without requiring a separate native install. |
| **Smart Fee Model** | **3-Tier Schedule (`₹99` / `₹199` / `₹399`)** + Upfront Rain/Peak Surge (`₹15`) | Balances small-basket contribution margin protection with strong AOV nudge incentives. |
| **Strategy Scope** | **11 Data-Driven Pillars** (6 Core Product Pillars + 5 Data-Discovered Pattern Pillars) | Maximizes conversion and retention while defending contribution margin. |

### User Story & 5 Acceptance Criteria
> *"As a Grocery customer, I want to know the complete delivery cost before placing my order so that I can make an informed purchasing decision."*

1. **Display all applicable fees clearly** (Delivery, Handling, Small Cart, and active Surge) upfront before checkout and in Cart/Checkout.
2. **Show the minimum basket requirement for any fee benefit** (`₹99`, `₹199`, `₹399`) and exact remaining rupee gap.
3. **Update charges dynamically when basket value changes** across header, pre-checkout strip, sticky bar, cart drawer/sheet, and checkout.
4. **Show savings when customers qualify for a benefit** (`~~₹25~~ FREE`, savings banner, combined Fee + MRP savings in `₹`).
5. **Ensure final checkout charges match the displayed amount** via a single deterministic pricing engine + runtime `verifyCheckoutParity()` (`₹0 diff`).

---

## 2. Dataset Analysis & Data Quality Audit (`data-set/`)

### File Inventory
| File | Actual Format | Rows | Cols | Role & Key Findings |
|---|---|---:|---:|---|
| `blinkit_record.xlsx` | **CSV** *(saved as `.xlsx`)* | 50 | 24 | Live darkstore scrape across 21 darkstores (Ahmedabad: 29, Bengaluru: 19, Vijayawada: 2). **76.0% Out of Stock** (38/50). Median selling price **₹157**, avg discount **25.8%** (max **56.8%**). |
| `grocery_icon.xlsx` | Excel `.xlsx` | 11 | 2 | 11 storefront category-to-icon URL mappings. |
| `grocery_data_1.xlsx` | Excel `.xlsx` (1 sheet) | 8,523 | 12 | Full catalog + sales: `Item_MRP` (min `₹31.29`, median `₹143.01`, mean `₹140.99`, max `₹266.89`), `Item_Outlet_Sales` (total `₹1,85,91,125.41`, mean `₹2,181.29`). |
| `grocery_date_2.xlsx` | **CSV** *(saved as `.xlsx`)* | 8,523 | 8 | Star-schema fact table (`ItemContentKey`, `ItemKey`, `OutletKey`, `Sales`, `Rating`). |
| `grocery_data_3.xlsx` | Excel `.xlsx` (2 sheets) | 8,523 | 12 | Denormalized analytics table (`Sales` = `Item_MRP` from `data_1`, total `₹12,01,681.49`, avg `Rating` = **3.97 / 5.0**, median `4.0`). |

### Data Quality Issues & Cleaning Rules
- **Extension mismatch:** `blinkit_record.xlsx` and `grocery_date_2.xlsx` are plain CSV files; parsers must read them as UTF-8 CSV rather than ZIP/OOXML.
- **Fat content normalization:** `grocery_data_1` has 5 variants (`Low Fat`, `low fat`, `LF`, `Regular`, `reg`); `grocery_data_3` still retains `112` lowercase `low fat` rows → normalize all to `Low Fat` / `Regular`.
- **Missing / zero values:** `Item_Weight` missing in **1,463 rows (17.2%)**; `Outlet_Size` missing in **2,410 rows (28.3%)** of `data_1`; `Item_Visibility = 0` in **526 rows (6.2%)**; `mrp`/`Selling_price = N/A` in **11/50 rows (22.0%)** of `blinkit_record.xlsx`.

---

## 3. Hidden Data Patterns → Derived Feature Logic

| # | Data Pattern Discovered | Exact Evidence from `data-set/` | Derived Product Feature & Logic |
|---|---|---|---|
| **1** | **Small-Basket Exposure** | **28.1%** (2,398 SKUs) `< ₹99`; **54.7%** (4,660 SKUs) in `₹99–₹198`; **82.8%** of single items `< ₹199`. Tier 2 (`32.7%`) + Tier 3 (`39.3%`) = **72%** of volume. | **3-Tier Smart Fee (`₹99 / ₹199 / ₹399`)** with live pre-checkout progress bar showing exact remaining `₹` gap. |
| **2** | **The `₹180–₹199` Price Cliff** | **982 SKUs** cluster in `₹180–₹199`, then drop **70%** in `₹200–₹219` (only 301 SKUs). Live darkstore median is `₹157`. | **"Pay Less by Adding More" Arbitrage Callout:** Automatically flag any recommended add-on where `newGrandTotal < currentGrandTotal` (e.g., `₹185 + ₹30 fees = ₹215` → add `₹19` item → `₹204 + ₹5 fees = ₹209`, **₹6 cheaper**). |
| **3** | **10.9× Store Velocity Gap** | At the same `~₹140` MRP: `Supermarket Type3` = **₹3,694/SKU** (~26.4 units), `Supermarket Type1` = **₹2,316/SKU**, `Grocery Store` = **₹339.8/SKU** (~2.4 units). | **Store-Format Margin Guardrails:** Add `High-Density Hub` vs. `Neighborhood Micro-Store` toggle inside the Contribution Margin Simulator to model density-adjusted fee thresholds. |
| **4** | **Promo-Driven Stockout Trap** | OOS SKUs average **30.2% discount** vs. **16.0%** for In-Stock SKUs. City OOS asymmetry: **Ahmedabad 82.8% OOS** vs. **Bengaluru 63.2% OOS**. | **Stock-Safe Smart Add-Ons + OOS Substitutes:** Filter Smart Add-ons strictly to high-inventory everyday staples (never low-stock promo items); show 1-click in-stock substitutes for OOS products. |
| **5** | **Hyperlocal Price Dispersion** | Same SKU varies up to **₹84** across darkstores (`PID 628897`: `₹65` Bengaluru vs. `₹149` Ahmedabad; `PID 629058`: `₹349` vs. `₹424`). | **Darkstore Switch Fee-Impact Alert:** When switching darkstore/pincode changes cart subtotal across a fee threshold, trigger an immediate transparent price & fee delta alert. |
| **6** | **The Visibility Paradox** | High-visibility SKUs (`>0.12`) average **₹1,711.5** sales — **25.6% lower** than low-visibility (`₹2,299.5`) and `0`-visibility staples (`₹2,222.5`). Top low-price rated categories: `Health & Hygiene (3.99★)`, `Baking Goods (3.98★)`. | **Staple-First Add-On Ranking:** Rank Smart Add-on suggestions by repeat staple demand + customer rating + threshold proximity rather than over-promoted slow movers. |

---

## 4. Core Pricing Engine & Verification Math

### Fee Calculation Rules (`calculateSmartFees(items, options)`)
- **Item Total:** $I = \sum (\text{price}_i \times \text{qty}_i)$
- **MRP Savings:** $S_{\text{mrp}} = \max(0, \sum (\text{mrp}_i - \text{price}_i) \times \text{qty}_i)$
- **Small Cart Fee:** $F_{\text{small}} = 20$ if $0 < I < 99$, else $0$ (saved $= 20$ when $I \ge 99$)
- **Delivery Fee:** $F_{\text{del}} = 25$ if $0 < I < 199$, else $0$ (saved $= 25$ when $I \ge 199$)
- **Handling Charge:** $F_{\text{hand}} = 5$ if $0 < I < 399$, else $0$ (saved $= 5$ when $I \ge 399$)
- **Rain / Peak Surge:** $F_{\text{surge}} = 15$ if `rainSurgeActive === true` and $I > 0$, else $0$
- **Total Fees:** $F_{\text{total}} = F_{\text{small}} + F_{\text{del}} + F_{\text{hand}} + F_{\text{surge}}$
- **Grand Total:** $G = I + F_{\text{total}}$
- **Fee Savings:** $S_{\text{fee}} = (20\text{ if }I\ge99) + (25\text{ if }I\ge199) + (5\text{ if }I\ge399)$ (max **₹50**)
- **Total Savings:** $S_{\text{total}} = S_{\text{mrp}} + S_{\text{fee}}$

### Arbitrage Detection Formula ("Pay Less by Adding More")
For any candidate in-stock add-on with price $p$:
- Let $G_{\text{now}}$ be current Grand Total and $G_{\text{after}}$ be Grand Total with item $p$ added.
- **Net Delta:** $\Delta G = G_{\text{after}} - G_{\text{now}}$
- If $\Delta G < 0$, the customer **strictly pays `₹|ΔG|` LESS** by adding the item! Display badge: `"Pay ₹|ΔG| less total!"`.
- If $0 \le \Delta G \le 5$ and a fee tier is unlocked, display badge: `"Unlock ₹25 FREE Delivery for just ₹ΔG extra!"`.

### Checkout Parity Contract (`verifyCheckoutParity`)
- Both Cart Preview and Checkout Payload invoke `calculateSmartFees()`.
- Parity passes if and only if:
  - `displayed.grandTotal === final.grandTotal` (`discrepancy === 0`)
  - `displayed.totalFees === final.totalFees`
  - `displayed.itemTotal === final.itemTotal`

---

## 5. RICE Prioritization Matrix

$$\text{RICE} = \frac{\text{Reach} \times \text{Impact} \times \text{Confidence}}{\text{Effort}}$$

| Priority | Feature / Capability | Reach | Impact | Conf. | Effort (PW) | **RICE** | GTM Phase |
|---:|---|---:|---:|---:|---:|---:|---|
| **P0 — #1** | Live Pre-Checkout Smart Fee Bar & 3-Tier Progress (`₹99 / ₹199 / ₹399`) | 100 | 3.0 | 1.00 | 1.00 | **300.0** | Phase 1 (Launch) |
| **P0 — #2** | Single Pricing Engine & Price-Lock Checkout Parity (`₹0 diff`) | 100 | 3.0 | 1.00 | 1.00 | **300.0** | Phase 1 (Launch) |
| **P0 — #3** | Savings Celebration Banner & Struck-Through `FREE` Fee Callouts | 72 | 2.0 | 0.95 | 0.50 | **273.6** | Phase 1 (Launch) |
| **P0 — #4** | "Pay Less by Adding More" Arbitrage Callout (`₹180–₹199` Cliff) | 55 | 3.0 | 0.90 | 0.75 | **198.0** | Phase 1 (Launch) |
| **P0 — #5** | 1-Click Staple-First, Stock-Safe Smart Add-Ons | 83 | 3.0 | 0.85 | 1.25 | **169.3** | Phase 1 (Launch) |
| **P0 — #6** | Responsive Desktop Web + Mobile App (PWA) Light-Surface Shell | 100 | 2.0 | 0.95 | 1.50 | **126.7** | Phase 1 (Launch) |
| **P1 — #7** | Darkstore Selector + OOS Substitutes & Hyperlocal Price-Change Alert | 76 | 2.0 | 0.85 | 1.50 | **86.1** | Phase 2 (Scale) |
| **P1 — #8** | Upfront Rain / Peak Surge Transparency Banner & Toggle | 35 | 2.0 | 0.90 | 0.75 | **84.0** | Phase 2 (Scale) |
| **P2 — #9** | Order History, Digital INR Receipts & Lifetime Savings Tracker | 60 | 1.5 | 0.85 | 1.00 | **76.5** | Phase 3 (Retain) |
| **P2 — #10** | Contribution Margin & Store-Format AOV Simulator (PM View) | 20 | 3.0 | 0.85 | 1.25 | **40.8** | Phase 3 (Optimize) |

---

## 6. Phased Go-To-Market (GTM) Plan & KPIs

### Rollout Phases
1. **Phase 1 — Trust & AOV Launch (Weeks 1–2 | P0 #1–#6):** Launch in **Bengaluru** darkstores first (lower OOS rate `63.2%`), ramping 20% → 50% → 100% A/B vs. legacy checkout, then roll into Tier 2/3 markets (`72%` of volume).
2. **Phase 2 — Hyperlocal Resilience & Peak Transparency (Weeks 3–4 | P1 #7–#8):** Expand to high-stockout & price-dispersed zones (**Ahmedabad**, **Vijayawada**) with OOS substitute cards, darkstore price-shift alerts, and upfront surge communication.
3. **Phase 3 — Retention Loop & Margin Governance (Weeks 5–6 | P2 #9–#10):** Activate Lifetime INR Savings Tracker in Orders/Receipts and deploy Store-Format Contribution Margin Simulator for pricing ops.

### North Star & Guardrail KPIs
- **North Star:** Cart-to-Order Conversion Rate on `< ₹199` carts → **+8% to +15% lift**.
- **AOV Lift:** % of `₹99–₹198` baskets upgraded to `₹199+` → **+18% to +25%**.
- **Margin Guardrail:** Contribution Margin per Order (`₹`) → **≥ Baseline (non-negative)**.
- **Trust Guardrail:** Checkout Price Discrepancy Rate → **0.00% (`₹0 diff`)**.
- **Retention:** D30 Repeat Order Rate (Tier 2 & Tier 3) → **+5% to +10% lift**.
