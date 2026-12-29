# Product Requirements Document (PRD): Apna Grocery Smart Fee

| Metadata | Value |
|---|---|
| **Product / Brand** | **Apna Grocery** (`apna-grocery-app`) |
| **Feature** | **Apna Grocery Smart Fee** (3-Tier Transparent Delivery & Fee Experience) |
| **Document Version** | `v1.0` — Combined Executive & Engineering PRD |
| **Target Market** | India (`INR` / `₹` everywhere, `en-IN` locale) |
| **Platforms** | Responsive **Desktop Webpage** + **Mobile App Experience (PWA)** |
| **Status** | Approved Specification — Ready for Build |
| **Related Docs** | [`design-system.md`](./design-system.md) · [`feature-derive-logic.md`](./feature-derive-logic.md) · [`README.md`](./README.md) |

---

## 1. Executive Summary

### 1.1 Problem Statement
Quick-commerce customers in India frequently experience **unexpected checkout costs**—particularly on small baskets—when delivery, handling, small-cart, or surge fees appear only at the final payment screen. This creates checkout shock, drives cart abandonment, and erodes long-term repeat trust.

### 1.2 Objective
**Improve cart-to-order conversion and customer retention without damaging contribution margin** by making every fee transparent upfront, showing exact minimum basket requirements to waive fees, nudging small baskets over profitable thresholds via smart add-ons, and guaranteeing zero discrepancy between displayed and charged amounts.

### 1.3 Core User Story
> *"As a Grocery customer, I want to know the complete delivery cost before placing my order so that I can make an informed purchasing decision."*

### 1.4 Acceptance Criteria (Release Gates)
| AC # | Acceptance Criterion | Verification Gate |
|---|---|---|
| **AC 1** | Display all applicable fees clearly. | Delivery (`₹25`), Handling (`₹5`), Small Cart (`₹20`), and active Surge (`₹15`) itemized upfront before checkout and in Cart/Checkout. |
| **AC 2** | Show the minimum basket requirement for any fee benefit. | Exact `₹99`, `₹199`, and `₹399` thresholds + exact remaining `₹` gap visible on storefront and cart. |
| **AC 3** | Update charges dynamically when basket value changes. | `< 16ms` live recalculation across header, Smart Fee strip, sticky bar, cart drawer/sheet, and checkout on every quantity or surge change. |
| **AC 4** | Show savings when customers qualify for a benefit. | Struck-through original fees (`~~₹25~~ FREE`), green savings banners, and combined Smart Fee + MRP savings in `₹`. |
| **AC 5** | Ensure final checkout charges match the displayed amount. | Single deterministic pricing engine + runtime `verifyCheckoutParity()` asserting **`₹0 diff`** between cart preview, checkout, and final receipt. |

---

## 2. Data-Backed Market Case (Evidence from `data-set/`)

Analysis of 8,523 grocery SKU–outlet records (`grocery_data_1.xlsx`, `grocery_date_2.xlsx`, `grocery_data_3.xlsx`) and 50 live darkstore records (`blinkit_record.xlsx`) proves why Smart Fee is high-leverage:

1. **82.8% Single-Item Small-Basket Exposure:** **28.1%** (2,398 SKUs) are priced `< ₹99` and **54.7%** (4,660 SKUs) are priced `₹99–₹198` (median `₹143.01`; live darkstore median `₹157`).
2. **The `₹180–₹199` Price Cliff:** **982 SKUs** cluster tightly in `₹180–₹199` before volume drops **70%** in `₹200–₹219` (301 SKUs) — creating massive arbitrage opportunities where adding a `₹14–₹24` item lowers the customer's total bill.
3. **Price-Sensitive Tier 2/3 Majority:** Tier 3 (**39.3%**) + Tier 2 (**32.7%**) drive **72%** of total sales vs. Tier 1 (**28.0%**).
4. **10.9× Store Velocity Gap:** At the same `~₹140` MRP, `Supermarket Type3` averages **₹3,694/SKU** vs. neighborhood `Grocery Store` outlets at **₹339.8/SKU** — requiring store-format-aware margin guardrails.
5. **76.0% Live Darkstore Stockout Rate & Promo Trap:** Out-of-stock SKUs average **30.2% discount** vs. **16.0%** for in-stock SKUs (Ahmedabad **82.8% OOS** vs. Bengaluru **63.2% OOS**).
6. **Up to `₹84` Hyperlocal Price Dispersion:** Identical SKUs sell at different prices across darkstores (e.g., `PID 628897` at `₹65` Bengaluru vs. `₹149` Ahmedabad), requiring darkstore-switch fee-impact alerts.

---

## 3. Target Personas

1. **Aarav / Priya — Urban Quick-Replenishment Shopper (Bengaluru, Tier 1):** Orders 1–3 essentials (`₹60–₹185`) for 10-minute delivery; hates surprise fees at UPI checkout; happily adds a `₹20` staple if it unlocks FREE Delivery.
2. **Rohan / Neha — Value-Conscious Family Shopper (Ahmedabad / Tier 2–3):** Compares MRP discounts and delivery fees closely; responds strongly to visible `₹` savings banners and predictable `₹199` / `₹399` thresholds.
3. **Pricing & Growth PM (Internal Stakeholder):** Monitors cart-to-order conversion, AOV upgrades, and contribution margin per order across High-Density Hubs vs. Neighborhood Micro-Stores.

---

## 4. Scope: v1 Launch vs. v2 Roadmap

### In Scope (v1 — Pure Basket-Threshold Smart Fee)
- 3-tier basket-threshold Smart Fee (`₹99` / `₹199` / `₹399`) + upfront Rain/Peak Surge (`₹15`)
- All 11 data-driven strategy pillars (P0, P1, P2)
- Guest-first instant browsing & checkout + optional Indian Mobile (`+91`) OTP sign-in for Order History
- Dedicated **UPI Payment Page** at Checkout supporting **any UPI app** (Google Pay, PhonePe, Paytm, BHIM, Amazon Pay) via Razorpay Payment Link (`https://rzp.io/rzp/HiDVZ6Ln`), plus RuPay / Credit / Debit Card & Cash on Delivery
- Responsive Desktop Webpage + Mobile App (PWA) with 100% light backgrounds, `Images/` Forest Green theme, Google Material 3 clarity, `coss.com/ui` craft, and Indian avatars/imagery
- Contribution Margin & Store-Format AOV Simulator backed by the 8,523-row dataset

### Out of Scope for v1 (Deferred to v2)
- **Grocery Pass / Loyalty Membership** (e.g., `₹99/month` Free Delivery exemption) — intentionally excluded from v1 to isolate pure basket-threshold elasticity first
- Automated server-side Razorpay webhook settlement & real SMS OTP gateway (v1 uses the live Razorpay Payment Link `https://rzp.io/rzp/HiDVZ6Ln` for UPI checkout + client-side receipt confirmation & simulated `+91` OTP)
- Live GPS delivery partner map tracking & backend warehouse ERP sync

---

## 5. Functional Requirements (11 Strategy Pillars)

### 5.1 Pre-Checkout Smart Fee Transparency & 3-Tier Progress (P0)
- **FR-01:** Display a persistent **Smart Fee Transparency Card** on the storefront showing:
  - Live basket total (`₹`), total fees (`₹`), and complete Grand Total (`₹`).
  - 3-tier visual progress bar with milestone nodes: **`₹99` No Small Cart Fee** (`Save ₹20`), **`₹199` FREE Delivery** (`Save ₹25`), **`₹399` Zero Handling** (`Save ₹5`, total `₹50`).
  - Exact remaining `₹` needed for the next unlocked tier.
  - Expandable pre-checkout **Fee Breakdown** showing every fee line, its reason, and its waiver threshold.

### 5.2 Single Pricing Engine & Price-Lock Checkout Parity (P0)
- **FR-02:** All UI surfaces (Header Cart CTA, Smart Fee Strip, Sticky Bottom Bar, Cart Drawer/Sheet, Checkout Modal, Order Receipt) MUST consume the exact same pure function `calculateSmartFees(items, options)`.
- **FR-03:** Opening Checkout and clicking **Place Order** MUST execute `verifyCheckoutParity(displayed, final)`. If `discrepancy !== 0`, checkout blocks submission and refreshes the bill. When `discrepancy === 0`, display a green/blue **Price-Lock Verified (`₹0 diff`)** badge.

### 5.3 Savings Celebration & Fee Waiver Callouts (P0)
- **FR-04:** When any tier is unlocked, render struck-through base fees (`~~₹20~~ FREE`, `~~₹25~~ FREE`, `~~₹5~~ FREE`), a celebratory toast on newly unlocked tiers, and a green **Total Savings Banner** itemizing `₹` saved on Smart Fees + `₹` saved on MRP.

### 5.4 "Pay Less by Adding More" Arbitrage & Staple-First Stock-Safe Add-Ons (P0)
- **FR-05:** Inside the Cart Drawer/Sheet, recommend up to 4 **high-stock, high-rating everyday staples** (Fruits & Veg, Dairy, Health & Hygiene, Snacks — never OOS or low-stock deep-discount promos).
- **FR-06:** For each candidate add-on, compute $\Delta G = G_{\text{after}} - G_{\text{now}}$. If $\Delta G < 0$, prominently display **`✨ Pay ₹|ΔG| less total!`** so customers immediately see net-cheaper arbitrage on `₹180–₹199` carts.

### 5.5 Darkstore / Pincode Selector, OOS Substitutes & Price-Change Fee Alert (P1)
- **FR-07:** Allow selecting real Indian darkstores (Bengaluru, Ahmedabad, Vijayawada) with pincode and delivery ETA (`8–12 mins`).
- **FR-08:** Out-of-stock SKUs display an `Out of Stock` badge and a 1-click **"Show In-Stock Similar"** button surfacing available substitutes in the same category.
- **FR-09:** If switching darkstore/pincode alters local SKU prices enough to change the cart's Smart Fee tier, immediately display a **Darkstore Price & Fee Impact Alert** detailing the exact `₹` change.

### 5.6 Upfront Rain / Peak Surge Transparency (P1)
- **FR-10:** Provide an interactive **Rain / Peak Surge (`₹15`)** toggle (simulating live weather/demand feeds). When active, the `₹15` surge appears upfront in the storefront preview, sticky bar, cart bill, and checkout with the explanation *"100% goes to your Grocery delivery partner."*

### 5.7 Guest-First Checkout, UPI Razorpay Payment Page, Optional `+91` OTP & Digital Receipts (P0/P2)
- **FR-11:** Customers can browse, add to cart, and complete checkout as a **Guest** with zero login walls.
- **FR-12 (Dedicated UPI Razorpay Payment Page):** At the Checkout section, selecting **Pay via Any UPI App (GPay / PhonePe / Paytm / BHIM)** opens a clean, light-themed **UPI Payment Page** showing:
  - Price-Lock Verified exact payable amount (`₹GrandTotal`, `₹0 diff`) and itemized Smart Fee summary.
  - Supported UPI app pills (`Google Pay`, `PhonePe`, `Paytm`, `BHIM`, `Any UPI App`).
  - Primary **"Pay `₹GrandTotal` securely via Razorpay UPI"** CTA linking directly to **`https://rzp.io/rzp/HiDVZ6Ln`** (`target="_blank" rel="noopener noreferrer"`).
  - Post-payment **"I've Completed UPI Payment → View Receipt"** confirmation action to generate the itemized `GRC-XXXXXX` digital receipt and record lifetime savings.
- **FR-13:** Offer an optional **Sign in with `+91` Mobile OTP** modal (simulated 4-digit OTP) to label and persist customer profile & Order History (`GRC-XXXXXX`), itemized INR digital receipts, delivery partner card (with Indian delivery partner avatar), and **Cumulative Lifetime INR Savings**.

### 5.8 Contribution Margin & Store-Format AOV Simulator (P2)
- **FR-14:** Provide a dedicated **Margin Simulator** tab/modal backed by the 8,523-row dataset. Controls:
  - **Store Format:** `High-Density Hub (Supermarket Type3)` vs. `Neighborhood Micro-Store (Grocery Store)`
  - **City Tier:** `All` / `Tier 1` / `Tier 2` / `Tier 3`
  - **Sliders:** `Small Cart Cutoff (₹50–₹149)`, `Free Delivery Cutoff (₹149–₹299)`, `Expected Add-On Nudge Lift (0%–40%)`
  - **Live Outputs (INR):** Projected AOV, Cart-to-Order Conversion Lift, Avg Fee Revenue/Order, and Net Contribution Margin/Order (`₹`).

---

## 6. Unit Economics & Contribution Margin Model (INR)

Illustrative per-order unit economics assuming **22% blended gross margin**, **₹32 average delivery + picking cost** in a standard darkstore:

| Scenario | Basket Value | Gross Margin (22%) | Fees Collected | Delivery & Picking Cost | **Net Contribution / Order** | Customer Experience |
|---|---:|---:|---:|---:|---:|---|
| **Micro-Basket (`< ₹99`)** | ₹85 | ₹18.70 | ₹50 (`₹20+₹25+₹5`) | −₹32.00 | **+₹36.70** | Full ₹50 fee shown upfront; nudged to ₹99 |
| **Pre-Nudge Cliff (`₹185`)** | ₹185 | ₹40.70 | ₹30 (`₹25+₹5`) | −₹32.00 | **+₹38.70** | Shown arbitrage: add ₹19 item & pay ₹6 less! |
| **Post-Nudge (`₹204`)** | ₹204 | ₹44.88 | ₹5 (`Handling`) | −₹32.00 | **+₹17.88** *(positive!)* | **FREE Delivery unlocked** — high conversion & repeat trust |
| **Stock-Up (`₹410`)** | ₹410 | ₹90.20 | ₹0 (`Zero Fees`) | −₹35.00 | **+₹55.20** | **₹50 saved in fees** — highest LTV & retention |

> **Margin Takeaway:** The `₹20` Small Cart Fee protects micro-basket economics, while nudging `₹180–₹199` carts across `₹199` preserves healthy positive contribution margin (`+₹17.88` to `+₹55.20`) while eliminating checkout abandonment.

---

## 7. Technical Contract & Edge Cases

### 7.1 `calculateSmartFees(items, options)` Return Schema
```json
{
  "isEmpty": false,
  "totalUnits": 3,
  "mrpTotal": 240,
  "itemTotal": 204,
  "productSavings": 36,
  "fees": [
    { "id": "delivery", "label": "Delivery Fee", "baseAmount": 25, "amount": 0, "waived": true, "waiveAt": 199, "saved": 25 },
    { "id": "handling", "label": "Handling Charge", "baseAmount": 5, "amount": 5, "waived": false, "waiveAt": 399, "saved": 0 },
    { "id": "small_cart", "label": "Small Cart Fee", "baseAmount": 20, "amount": 0, "waived": true, "waiveAt": 99, "saved": 20 }
  ],
  "totalFees": 5,
  "feeSavings": 45,
  "totalSavings": 81,
  "grandTotal": 209,
  "nextTier": { "id": "zero_handling", "minBasket": 399, "feeSaved": 5 },
  "amountToNextTier": 195,
  "progressPercent": 68,
  "pricingVersion": "smart-fee-v1"
}
```

### 7.2 Edge-Case Handling
| Edge Case | Required System Behavior |
|---|---|
| **Exact boundary values (`₹99`, `₹199`, `₹399`)** | Inclusive waiver (`>=`): `₹99` waives Small Cart Fee; `₹199` unlocks FREE Delivery; `₹399` waives Handling Charge. |
| **Cart reduced to 0 items** | All fees reset to `₹0`; sticky bar hides; Smart Fee strip returns to default upfront rules state. |
| **Surge toggled while Cart/Checkout is open** | Immediately recalculates all visible totals; Checkout parity re-verifies before order placement. |
| **Darkstore switched with active cart** | Re-prices store-specific SKUs; if a fee tier flips (e.g., `₹204 → ₹188`), displays a prominent Darkstore Fee-Impact Alert. |
| **OOS item clicked** | `ADD` button disabled; displays `Show In-Stock Similar` which filters/highlights available substitutes. |

---

## 8. Non-Functional & Design Requirements

- **100% Light Background:** Pure `#FFFFFF` / `#F7F9F8` / `#EFF6F1` surfaces across every page, modal, drawer, sticky summary bar, and mobile bottom sheet (zero dark backgrounds).
- **Theme & Component Craft:** Forest Green (`#3D7F5D`), Soft Mint (`#EFF6F1`), Warm Gold (`#F4B400`), Google Blue (`#1A73E8`), opaque 1px borders + subtle bottom micro-shadows (`coss.com/ui`), `tabular-nums`, and Indian customer/shopper/delivery-partner avatars.
- **Responsive PWA:** Desktop top navigation + right Cart Drawer (`>= 1024px`); Mobile fixed light bottom-tab navigation + bottom-sheet Cart/Checkout (`< 768px`); `>= 44×44px` touch targets; `manifest.json` installable.
- **Security & Privacy:** Strict `.gitignore` blocking `.env*`, keys, credentials, and PII exports; zero external tracking or unencrypted PII storage.

---

## 9. Phased Go-To-Market (GTM) Rollout & KPIs

### Rollout Schedule
- **Phase 1 — Bengaluru Pilot (Weeks 1–2 | P0 #1–#6):** Launch in Bengaluru darkstores (lower OOS at `63.2%`), ramping 20% → 50% → 100% A/B test vs. legacy checkout.
- **Phase 2 — Ahmedabad & Tier 2/3 Expansion (Weeks 3–4 | P1 #7–#8):** Roll out OOS Substitutes, Hyperlocal Price-Change Alerts, and Upfront Surge communication to high-OOS and price-sensitive Tier 2/3 markets (`72%` of volume).
- **Phase 3 — Retention & Margin Governance (Weeks 5–6 | P2 #9–#10):** Enable optional `+91` OTP Order History + Lifetime Savings Tracker and deploy the Store-Format Contribution Margin Simulator to pricing ops.

### Success Metrics & Guardrails
| KPI | Type | Target |
|---|---|---|
| `< ₹199` Cart-to-Order Conversion Rate | North Star | **+8% to +15% lift** |
| `%` of `₹99–₹198` Baskets Upgraded to `₹199+` | Growth / AOV | **+18% to +25%** |
| Contribution Margin per Order (`₹`) | Financial Guardrail | **≥ Baseline (non-negative)** |
| Checkout Price Discrepancy Rate | Trust Guardrail | **0.00% (`₹0 diff`)** |
| D30 Repeat Order Rate (Tier 2 & 3) | Retention | **+5% to +10% lift** |

---

## 10. Risks & Mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| **Delivery fee waivers erode margin on low-density stores** | High | Keep `₹20` Small Cart Fee `< ₹99` and use Store-Format Margin Simulator to monitor `Grocery Store` micro-outlets separately from `Supermarket Type3` hubs. |
| **OOS add-ons frustrate users trying to hit `₹199`** | High | Enforce Stock-Safe Add-On filtering (exclude OOS and low-stock high-discount promos) + 1-click in-stock substitutes. |
| **Upfront Small Cart Fee causes initial bounce** | Medium | Pair with immediate `₹99` progress bar and `₹14–₹24` staple add-ons so waiving the fee feels effortless. |
| **Hyperlocal price shift on darkstore change breaks trust** | Medium | Surface instant Darkstore Fee-Impact Alert and re-run `verifyCheckoutParity()` before payment. |

---

## 11. QA Acceptance Test Matrix

| Test ID | Scenario | Expected Result | AC Covered |
|---|---|---|---|
| **QA-01** | Load storefront with empty cart; expand `Fee breakdown` | Shows Delivery `₹25` (FREE `₹199+`), Handling `₹5` (FREE `₹399+`), Small Cart `₹20` (Waived `₹99+`). | AC 1, AC 2 |
| **QA-02** | Add single `₹27` item (basket `< ₹99`) | Fees = `₹50` (`₹25+₹5+₹20`), Grand Total = `₹77`, prompt shows `₹72` away from `₹99`. | AC 1, AC 2, AC 3 |
| **QA-03** | Increase basket to exactly `₹99` | Small Cart Fee flips to `~~₹20~~ FREE`, Fees = `₹30`, Savings Banner shows `₹20` fee saved. | AC 2, AC 3, AC 4 |
| **QA-04** | Set basket to `₹185` (`₹180–₹199` cliff) | Cart shows `₹19` add-on with **"Pay ₹6 less total!"** arbitrage badge (`₹215 → ₹209`). | AC 2, AC 3, AC 4 |
| **QA-05** | Click 1-click Smart Add-on to cross `₹199` | Delivery Fee flips to `~~₹25~~ FREE`, total fee savings = `₹45`, toast celebrates unlock. | AC 3, AC 4 |
| **QA-06** | Push basket to `₹399+` | Handling Charge flips to `~~₹5~~ FREE`, total fees = `₹0`, total fee savings = `₹50`. | AC 3, AC 4 |
| **QA-07** | Toggle Rain Surge (`₹15`) ON | `₹15` surge appears immediately in storefront preview, sticky bar, cart, and checkout. | AC 1, AC 3 |
| **QA-08** | Proceed to Checkout & Place Order | Price-Lock badge shows **`₹0 diff`**; Order Receipt charged amount === Cart Grand Total. | AC 5 |
| **QA-09** | Switch darkstore dropping subtotal below `₹199` | Darkstore Fee-Impact Alert appears explaining exact price & fee change. | AC 1, AC 3, AC 5 |
| **QA-10** | Resize viewport to mobile (`375px`) | Light mobile bottom-tab shell & bottom-sheet cart render cleanly with zero horizontal overflow. | UX / PWA |
