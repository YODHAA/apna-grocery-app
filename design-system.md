# Grocery — Design System & Smart Fee Product Specification

> **Brand Name:** `Grocery` (replaces `Blinkit` and `Apna_App` everywhere — UI, copy, metadata, receipts, darkstore labels, and analytics)  
> **Feature Name:** `Grocery Smart Fee` (Confirmed: **3-Tier Fee Structure** — `₹99` / `₹199` / `₹399`)  
> **Market & Currency:** **India (`INR` / `₹` everywhere**, `en-IN` formatting, Indian cities/pincodes, UPI / RuPay / Cards / Cash on Delivery)  
> **Visual Theme:** **Fresh Organic Forest Green (`Images/`) + Google Material 3 Clarity + [coss ui](https://coss.com/ui) Component Craft** — **100% Light Background** across every webpage, modal, drawer, bottom sheet, and mobile app screen  
> **Target Platforms:** **Fully Responsive Desktop Webpage + Mobile App Experience** (Mobile-First Responsive PWA with native-style light bottom navigation on mobile and full storefront layout on desktop)

---

## 1. Product Vision & User Story

- **Problem:** Customers experience unexpected checkout costs, particularly on small baskets, causing cart abandonment and lower repeat trust.
- **Objective:** Improve checkout conversion and customer retention **without damaging contribution margin**.
- **User Story:**
  > *"As a Grocery customer, I want to know the complete delivery cost before placing my order so that I can make an informed purchasing decision."*

### Acceptance Criteria (Non-Negotiable)
1. **Display all applicable fees clearly** — Itemize Delivery Fee, Handling Charge, Small Cart Fee, and any active Surge Fee in **INR (`₹`)** upfront before checkout and inside Cart/Checkout.
2. **Show the minimum basket requirement for any fee benefit** — Clearly display exact rupee thresholds (`₹99`, `₹199`, `₹399`) and exact remaining amount needed in `₹`.
3. **Update charges dynamically when basket value changes** — Recalculate all fees, progress bar, savings, and grand total instantaneously on every add, remove, quantity change, or surge toggle.
4. **Show savings when customers qualify for a benefit** — Display struck-through original fees (`~~₹25~~ FREE`), green savings banners, and combined Fee + MRP savings in `₹`.
5. **Ensure final checkout charges match the displayed amount** — Single deterministic pricing engine across all surfaces with a live **Price-Lock Parity Check (`₹0 diff`)** at checkout and on the final receipt.

---

## 2. Dataset-Backed Insights (from `data-set/`)

Analysis of the 5 files in `data-set/` directly shapes our fee thresholds, add-on strategy, and UX:

- **Massive Small-Basket Exposure** (`grocery_data_1.xlsx` / `grocery_data_3.xlsx`, 8,523 records):
  - **28.1%** (2,398 items) are priced **< ₹99** (hit by Small Cart Fee alone).
  - **54.7%** (4,660 items) are priced **₹99–₹198** (the high-leverage "nudge zone" just below FREE Delivery).
  - **82.8%** of single-item orders fall below ₹199; median item price is **₹143.01** (live darkstore median in `blinkit_record.xlsx` is **₹157**, just **₹42** shy of ₹199).
- **Price-Sensitive Tier 2/3 Majority:** Tier 3 (**39.3%**) and Tier 2 (**32.7%**) drive **72%** of total sales vs. Tier 1 (**28.0%**), making upfront fee transparency essential for retention across India.
- **Top Add-on Categories:** Fruits & Vegetables (`₹1,78,124`), Snack Foods (`₹1,75,434`), Household (`₹1,35,977`), Frozen Foods (`₹1,18,559`), and Dairy (`₹1,01,276`) drive **65.4%** of volume — ideal for 1-click threshold add-ons.
- **Stockout Risk (`blinkit_record.xlsx`):** **76.0%** of scraped SKU–store pairs are `Out Of Stock` (38/50) across 21 darkstores in Ahmedabad, Bengaluru, and Vijayawada → the UI must gracefully handle out-of-stock items and suggest in-stock substitutes so customers can still reach fee thresholds.
- **Category Icons (`grocery_icon.xlsx`):** 11 storefront categories mapped to visual icons.
- **Data Cleaning Rules:** Normalize `Item Fat Content` (`low fat`, `LF` → `Low Fat`; `reg` → `Regular`), handle missing `Item_Weight` (17.2%) and `N/A` prices (22% of live scrape), and read misnamed CSV-in-`.xlsx` files safely (`blinkit_record.xlsx`, `grocery_date_2.xlsx`).

---

## 3. Grocery Smart Fee Strategy (11 Data-Driven Pillars — 3-Tier Model)

### Confirmed 3-Tier Smart Fee Schedule (All Amounts in INR `₹`)
| Fee Component | Base Fee | Waived At (Min. Basket) | Customer Benefit | Margin Rationale |
|---|---:|---:|---|---|
| **Small Cart Fee** | ₹20 | **₹99+** | Save ₹20 | Protects darkstore picking & dispatch economics on micro-baskets |
| **Delivery Fee** | ₹25 | **₹199+** | **FREE Delivery** (Save ₹25) | Incentivizes lifting ₹99–₹198 baskets into profitable AOV band |
| **Handling Charge** | ₹5 | **₹399+** | **Zero Fees** (Save ₹50 total) | Rewards stock-up baskets with zero fees + priority delivery |
| **Rain / Peak Surge** *(conditional)* | ₹15 | Never hidden | Shown upfront everywhere | 100% passes to delivery partner during monsoon/peak demand |

### The 6 Core Product Pillars
1. **Live Pre-Checkout Fee Preview & Milestone Progress Bar**
   - Always visible at the top of the storefront and in the **light-themed** sticky bottom cart bar.
   - Displays `Items ₹X + Fees ₹Y = Total ₹Z`, 3 milestone nodes (`₹99`, `₹199`, `₹399`), exact remaining rupee gap, and an expandable fee breakdown before checkout.
2. **1-Click Smart Add-ons**
   - Inside the Cart Drawer/Sheet, dynamically recommends 4 in-stock Indian essentials priced to cross the next fee threshold in a single tap (highlighted with `✓ Unlocks FREE Delivery` / `✓ Waives Small Cart Fee`).
3. **Darkstore / Pincode Selector with Out-of-Stock Handling**
   - Customers select their local Grocery Darkstore (real Bengaluru, Ahmedabad, Vijayawada stores & pincodes from `blinkit_record.xlsx`) with live delivery ETA.
   - Out-of-stock SKUs show a clear `Out of Stock` state + a 1-click **"Show In-Stock Similar"** substitute action.
4. **Rain / Peak Surge Upfront Toggle & Price-Lock Checkout Parity**
   - Interactive Rain/Peak Surge toggle demonstrates real-time upfront transparency across storefront, cart, and checkout.
   - Checkout runs `verifyCheckoutParity(displayed, final)` and displays a **Price-Lock Verified (`₹0 diff`)** badge guaranteeing zero hidden fees at payment.
5. **Order History, Digital Receipts & Savings Tracker**
   - Saves completed Grocery orders locally with Order ID (`GRC-XXXXXX`), itemized INR fee breakdown, Indian payment method (UPI / PhonePe / GPay / RuPay / COD), and cumulative lifetime Smart Fee + MRP savings.
6. **Contribution Margin & AOV Impact Simulator (PM / Stakeholder View)**
   - Built-in interactive tab/modal powered by the 8,523-row Indian grocery dataset.
   - Adjust `Small Cart Cutoff (₹)`, `Free Delivery Cutoff (₹)`, `Nudge Conversion Lift (%)`, and `City Tier (Tier 1 / 2 / 3)` to inspect real-time impact on **AOV (₹)**, **Conversion Rate**, **Fee Revenue**, and **Net Contribution Margin per Order (₹)**.

### 5 Additional Data-Discovered Pillars (Pattern Mining Insights)
7. **"Pay Less by Adding More" Arbitrage Callout (`₹180–₹199` Price Cliff)**
   - *Data Signal:* **982 SKUs** cluster in `₹180–₹199` before a 70% drop in `₹200–₹219` (301 SKUs).
   - *Strategy:* Whenever adding a `₹14–₹24` item makes the **Grand Total strictly lower** (e.g., `₹185 + ₹30 fees = ₹215` → add `₹19` item → `₹204 + ₹5 fees = ₹209`, **₹6 cheaper!**), highlight a live **"Pay ₹X Less by Adding This"** badge.
8. **Store-Format Margin Guardrails (11× Velocity Gap)**
   - *Data Signal:* At the same `~₹140` MRP, `Supermarket Type3` averages **₹3,694/SKU** (~26.4 units) vs. `Grocery Store` micro-outlets at **₹339.8/SKU** (~2.4 units) — a **10.9× throughput gap**.
   - *Strategy:* Add a **Store Format toggle** (`High-Density Hub` vs. `Neighborhood Micro-Store`) in the Contribution Margin Simulator so PMs can protect margin across low-density darkstores.
9. **Stock-Safe Smart Add-Ons (Promo-Driven Stockout Trap)**
   - *Data Signal:* Out-of-stock SKUs average **30.2% discount** vs. **16.0%** for in-stock SKUs; city stockouts are **82.8% in Ahmedabad** vs. **63.2% in Bengaluru**.
   - *Strategy:* Filter Smart Add-on recommendations strictly to **high-inventory everyday staples** (never deep-discount low-stock promos) to prevent last-second cart failures.
10. **Darkstore Switch Fee-Impact Alert (Hyperlocal Price Dispersion)**
    - *Data Signal:* Identical SKUs vary by up to **₹84** across darkstores (e.g., `PID 628897` at `₹65` in Bengaluru vs. `₹149` in Ahmedabad; `PID 629058` at `₹349` vs. `₹424`).
    - *Strategy:* When switching darkstores/pincodes changes cart subtotal enough to cross a Smart Fee threshold, show an immediate transparent **Price & Fee Impact Alert**.
11. **Staple-First Add-On Ranking (Visibility Paradox)**
    - *Data Signal:* High-visibility items (`>0.12`) average **25.6% lower sales** (`₹1,711.5`) than low-visibility (`₹2,299.5`) and `0`-visibility staple items (`₹2,222.5`).
    - *Strategy:* Rank Smart Add-ons by **repeat staple velocity + customer rating** (`Health & Hygiene 3.99★`, `Baking Goods 3.98★`, `Dairy`, `Fruits & Veg`) rather than over-promoted slow movers.

---

## 4. Visual Design System — Reference Theme (`images/`) + Google Material Clarity

Derived directly from the 6 reference screenshots in `images/`, adapted for the **Indian market** with **strictly light backgrounds** across every screen:

### Color Palette (100% Light-Surface System)
- **Primary Organic Forest Green:** `#3D7F5D` (Hover/Dark: `#2E6649`) — two-tone heading highlights (e.g., `Your One-Stop Shop For` **`Quality Groceries`**), primary `"Shop now"` CTA buttons, `"10% OFF"` discount pills, active navigation states, wishlist outlines, and trust icons.
- **Soft Mint Tonal Surface:** `#EFF6F1` / `#EBF4EE` (Border: `#CBE2D3`) — Weekly Smart Fee Offer banner, product image tiles, and light-mint `"Add"` pill buttons.
- **Warm Gold / Rating Yellow:** `#F4B400` / `#F9AB00` (Soft Tint: `#FEF7E0`, Text: `#9A6700`) — star ratings (`★ 4.8`), customer avatar `+` pill, shopping cart accent, Smart Fee threshold nudges, and progress bar start.
- **Google Blue Info Accent:** `#1A73E8` (Soft Tint: `#E8F0FE`, Border: `#D2E3FC`) — Price-Lock verification pills, Rain Surge upfront indicator, info tooltips.
- **Alert Red:** `#D93025` (Soft Tint: `#FCE8E6`) — Out-of-Stock badges and validation errors.
- **Light-Only Neutrals (No Dark Backgrounds Anywhere):**
  - Primary Page Background: `#FFFFFF`
  - Alternating Section Band: `#F7F9F8`
  - Elevated Surface / Cards / Modals / Bottom Sheets / Sticky Bar: `#FFFFFF` with crisp `#E2E8E4` border
  - Soft Input / Arch Card Surface: `#F3F5F4`
  - Primary Ink: `#18201B`
  - Secondary Ink: `#526058`
  - Muted Ink: `#7C8A82`

### Typography (Google Clean Sans + Tabular INR Numerals)
- **Font Family:** `"Plus Jakarta Sans"`, `"Inter"`, `"Roboto"`, `-apple-system`, `BlinkMacSystemFont`, sans-serif.
- **Numeric Rule:** `font-variant-numeric: tabular-nums` globally so `₹` prices, countdowns, and dynamic fee totals stay rock-steady.
- **Two-Tone Section Headings (Signature Reference Pattern):**
  - First half in `#18201B`, key accent words in Forest Green `#3D7F5D` (e.g., `Featured ` **`Categories`**, `Featured ` **`Products`**, `Deal ` **`Of The Day`**, `Best ` **`Selling Products`**).

### coss ui (`https://coss.com/ui`) Component & Token Architecture
We adopt **coss ui** design-system conventions across all website and mobile app screens:
- **Semantic CSS Custom Properties:** Define root tokens (`--background`, `--foreground`, `--card`, `--card-foreground`, `--popover`, `--primary`, `--primary-foreground`, `--secondary`, `--muted`, `--muted-foreground`, `--accent`, `--destructive`, `--border`, `--input`, `--ring`) so every screen stays consistent across desktop and mobile.
- **Opaque Hairline Borders + Subtle Bottom Micro-Shadows:** Pair crisp 1px opaque borders (`#DCE3DF`) with delicate bottom shadows (`0 1px 2px rgba(24, 32, 27, 0.05)`) for tactile light-mode depth without heavy drop shadows.
- **Accessible Primitives & Focus Rings:** Keyboard-navigable dialogs, bottom sheets, tabs, switches, and segmented controls with clear `2px` `--ring` focus outlines and `aria-*` semantics.
- **Clean Micro-Components:** Compact pill badges, inline info popovers for each fee line, crisp sliders for the Margin Simulator, and subtle toast snackbars.

### Signature Layout Sections (From `images/` Reference Screens)
1. **Clean Light Top Navigation Bar:**
   - `Grocery` wordmark with golden-green cart icon + Darkstore/Pincode ETA selector + nav links (`Home`, `Categories`, `Smart Fee`, `Margin Simulator`, `Orders`) + Search + Wishlist + Cart pill with live `₹` total.
2. **Hero Banner (Indian Market Localized):**
   - Left: Pill tag (`🛍️ India's Smart Fee Grocery Store`), two-tone H1 (`Your One-Stop Shop For` **`Quality Groceries`**), value prop copy, primary `#3D7F5D` `Shop now` button + underlined `View all products` link, and **Social Proof row** with overlapping **Indian customer avatars** + golden `+` circle + **`4.9+ Rating`** (`Trusted by 50k+ Indian Families`).
   - Right: Forest-green circle with concentric green arc rings featuring an **Indian shopper holding a fresh grocery bag** + floating white trust cards (`Fast 10-Min Delivery`, `Zero Hidden Fees • Secure UPI`).
3. **Live Smart Fee Transparency Strip:**
   - Integrated directly below the hero (and accessible from the top nav/bottom bar), displaying the 3-tier progress bar (`₹99`, `₹199`, `₹399`), Rain Surge toggle, and expandable upfront fee breakdown in `₹`.
4. **Featured Categories Rail (Arch Cards):**
   - Rounded top-arch cards (`border-radius: 999px 999px 20px 20px`) on `#F3F5F4` background featuring the 11 category icons from `grocery_icon.xlsx`.
5. **Weekly Smart Fee Offer Banner:**
   - Soft mint `#EFF6F1` card highlighting *"Best Quality, Healthy and Fresh Grocery — Free Delivery above ₹199"* with fresh produce artwork & `Shop now` CTA.
6. **Featured & Best Selling Product Grids:**
   - Pure white cards with `#F2F7F4` image tile, top-left forest-green `XX% OFF` badge, top-right circular outlined heart button, green category label, `★ 4.8` rating, product title, pack weight (`500 g` / `1 L`), **INR price (`₹44` + `~~₹55~~`)**, and soft-mint `🛍️ Add` button (switches to `- qty +` stepper).
7. **Deal of the Day (2-Column Horizontal Cards) + Fresh Smart Deals Countdown:**
   - Horizontal featured deal cards with green outline + countdown timer flanked by **Indian family/shopper fresh-produce photos** with inset white borders.
8. **Trust Strip & Clean Light/Soft-Mint Footer:**
   - 3 trust columns with green outline icons + golden dot accents (`Free Delivery above ₹199`, `UPI, RuPay & Cash on Delivery`, `24×7 India Support`) and a clean light-surface footer (honoring the light-background-everywhere rule, with a subtle `#EFF6F1` soft-mint band and `#3D7F5D` accents instead of a heavy dark block).

### Indian People Imagery & Avatars Plan
- **Hero Portrait:** Smiling Indian shopper holding a paper bag of fresh vegetables & fruits (placed inside the green concentric circle).
- **Customer Social Proof Avatars:** 3 overlapping circular portraits of Indian customers (`4.9+ Rating • Trusted by 50k+ Indian Families`).
- **Lifestyle Deal Side Cards:** 2 warm photos of Indian shoppers/families with fresh produce baskets flanking the Deals Countdown.
- **Delivery Partner Avatar:** Friendly Indian Grocery delivery partner avatar shown in the Checkout & Order Confirmed tracking card (`Arriving in 8 mins with Rajesh K.`).
- **Customer Profile Avatar:** Indian user avatar in header/mobile profile pill.

---

## 5. Seamless Responsive Webpage + Mobile App (PWA) Architecture

- **Strict Light Background Everywhere:** Page canvas (`#FFFFFF` / `#F7F9F8`), Cart Drawer, Mobile Bottom Sheets, Checkout Modal, Sticky Summary Bar, and Mobile Bottom Nav all use crisp light surfaces (`#FFFFFF` with soft elevation shadows and `#E2E8E4` borders).
- **Zero-Build Progressive Web App (PWA):** `manifest.json` (`Grocery`, theme `#3D7F5D`, background `#FFFFFF`, standalone display mode) so users can install it on iOS/Android or use it in any desktop browser.
- **Breakpoints:**
  - **Desktop (`>= 1024px`):** Full top navbar, 2-column Hero, 4-column product grid, 2-column Deal of the Day, right-side Cart Drawer.
  - **Tablet (`768px – 1023px`):** 2–3 column product grid, stacked compact hero, slide-over Cart Drawer.
  - **Mobile App Shell (`< 768px`):**
    - Sticky compact app bar (Darkstore ETA + Location + Indian user avatar + Search).
    - 2-column touch-friendly product grid (`>= 44px` tap targets).
    - **Fixed Light Bottom Navigation Bar** (`Home`, `Categories`, `Smart Fee`, `Orders`, `Cart` with live `₹` pill) with `env(safe-area-inset-bottom)` support.
    - Cart & Checkout slide up as smooth **Light Bottom Sheets**.

### Component Specifications for Data-Discovered Smart Fee Patterns
To keep design and engineering aligned with [`feature-derive-logic.md`](./feature-derive-logic.md):
- **"Pay Less by Adding More" Arbitrage Pill (P0):** Rendered inside Cart Add-ons and the Smart Fee strip whenever `newGrandTotal < currentGrandTotal`. Uses soft mint surface (`#E6F4EA`), `#137333` bold text, 1px `#BFE5C5` opaque border, e.g., `✨ Pay ₹6 less total by adding this!`.
- **Out-of-Stock Card + In-Stock Substitute Action (P1):** Desaturated image (`opacity: 0.55`), top-left soft red pill (`#FCE8E6` / `#D93025`, `Out of Stock`), and a secondary outlined Forest Green CTA (`Show In-Stock Similar`) so customers never hit a dead end while trying to reach `₹99` / `₹199`.
- **Darkstore Switch Fee-Impact Alert (P1):** Inline `coss ui`-style alert banner (`#FEF7E0` surface, `#F4B400` border, `#9A6700` text) triggered immediately if switching pincode/darkstore changes local SKU prices enough to alter the active Smart Fee tier.
- **Staple-First, Stock-Safe Add-On Tile (P0):** Compact light card (`#FFFFFF`, opaque hairline `#DCE3DF` border + bottom micro-shadow) showing pack weight, `★` rating, `In Stock` green dot, `₹` price, threshold-unlock tag, and 44px `+ Add` button.
- **Dedicated UPI Razorpay Payment Page (P0 Checkout Step):** Light-surface (`#FFFFFF` / `#F7F9F8`) payment screen embedded in the checkout flow displaying the Price-Lock Verified `₹GrandTotal` (`₹0 diff`), supported Indian UPI app chips (`Google Pay`, `PhonePe`, `Paytm`, `BHIM`, `Any UPI App`), a Forest Green primary CTA **"Pay `₹Total` via Razorpay UPI"** opening `https://rzp.io/rzp/HiDVZ6Ln` in a secure tab, and a post-payment confirmation button to generate the itemized INR receipt.
- **Contribution Margin & Store-Format Simulator (P2):** Clean light dashboard tab with `coss ui` segmented controls (`High-Density Hub` vs. `Neighborhood Micro-Store`; `All Tiers` / `Tier 1` / `Tier 2` / `Tier 3`), range sliders for `Small Cart Cutoff (₹)` and `Free Delivery Cutoff (₹)`, and 4 tabular-numeral KPI cards (`Projected AOV`, `Conversion Lift`, `Fee Revenue`, `Net Margin / Order`).

---

## 6. RICE Priority Mapping & Phased GTM Delivery

| Phase | Priority | Key UI & Engineering Deliverables | Target KPI |
|---|---|---|---|
| **Phase 1: Launch** *(Weeks 1–2)* | **P0** *(RICE 126.7–300.0)* | Pre-Checkout 3-Tier Smart Fee Bar (`₹99 / ₹199 / ₹399`), Single Pricing Engine + Price-Lock Parity (`₹0 diff`), Savings Banners, `₹180–₹199` Arbitrage Callout, 1-Click Stock-Safe Staple Add-Ons, Responsive Desktop Web + Mobile PWA Light Shell | **+8%–15%** `< ₹199` Cart-to-Order Conversion; **+18%–25%** upgrade to `₹199+`; **0.00%** checkout discrepancy |
| **Phase 2: Scale** *(Weeks 3–4)* | **P1** *(RICE 84.0–86.1)* | Darkstore/Pincode Selector with OOS Substitute Flow, Hyperlocal Price-Change Fee Alert, Upfront Rain/Peak Surge Banner & Toggle | Reduce OOS-driven drop-offs in high-OOS cities (Ahmedabad `82.8%`, Bengaluru `63.2%`) |
| **Phase 3: Retain & Optimize** *(Weeks 5–6)* | **P2** *(RICE 40.8–76.5)* | Order History, Digital INR Receipts & Lifetime Savings Tracker, Store-Format Contribution Margin & AOV Simulator | **+5%–10%** D30 Repeat Rate (Tier 2/3); **≥ Baseline** Contribution Margin/Order |

*(Full mathematical derivations, dataset audit, and RICE scores are documented in [`feature-derive-logic.md`](./feature-derive-logic.md).)*

---

## 7. Build Readiness Checklist (Awaiting Your "Begin" Signal)

- [ ] Generate bespoke **Indian shopper, customer avatar, lifestyle & delivery partner** assets into `assets/`
- [ ] Create PWA `manifest.json` with `Grocery` branding and light `#FFFFFF` / `#3D7F5D` theme
- [ ] Rebuild `catalog-data.js` from `data-set/` with `Grocery` branding, Indian INR (`₹`) pricing, ratings, stock levels, hyperlocal store pricing & Out-of-Stock flags
- [ ] Upgrade `pricing-engine.js` with 3-tier INR Smart Fee rules (`₹99` / `₹199` / `₹399`), "Pay Less by Adding More" arbitrage detector, Staple-First Stock-Safe Add-on recommender, `verifyCheckoutParity()`, and 8,523-row Store-Format Contribution Margin Simulator model
- [ ] Build responsive `index.html`, `styles.css`, and `app.js` matching `Images/` (Forest Green `#3D7F5D` + Soft Mint `#EFF6F1`) + Google Material 3 clarity + `coss.com/ui` semantic tokens & light surfaces everywhere across Desktop Web & Mobile App shells
- [ ] Verify all 5 Acceptance Criteria, INR formatting, zero `Blinkit`/`Apna_App` strings, and zero console/syntax errors
