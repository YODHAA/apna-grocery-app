# Apna Grocery — Smart Fee (Indian Quick-Commerce Web & Mobile PWA)

**Live Production App:** https://apna-grocery-app.vercel.app  
**Orders API (Upstash Redis):** https://apna-grocery-app.vercel.app/api/orders  
**UPI Checkout Link (Razorpay):** https://rzp.io/rzp/HiDVZ6Ln

A transparent, contribution-margin-aware grocery storefront and **Smart Fee** pricing system built for the **Indian market (`INR` / `₹`)**. Every SKU is guaranteed **₹1–₹10 lower** than Zepto, Swiggy Instamart, Amazon Fresh, Blinkit, **JioMart**, **BigBasket** & **Country Delight**, designed to work seamlessly across **desktop webpages** and **mobile app experiences** with a strictly **light-surface** visual system inspired by fresh organic grocery design, Google Material 3 clarity, and `coss.com/ui`.

---

## Product Overview

| Field | Details |
|---|---|
| **Product** | Grocery Smart Fee |
| **Market & Currency** | India — `INR (₹)` everywhere (`en-IN` formatting, Indian cities/pincodes, UPI / RuPay / Cards / COD) |
| **Problem** | Customers experience unexpected checkout costs, particularly on small baskets, causing cart abandonment and lower repeat trust. |
| **Objective** | Improve checkout conversion and customer retention **without damaging contribution margin**. |
| **User Story** | *"As a Grocery customer, I want to know the complete delivery cost before placing my order so that I can make an informed purchasing decision."* |

### Acceptance Criteria
1. **Display all applicable fees clearly** — Itemize Delivery Fee, Handling Charge, Small Cart Fee, and any active Surge Fee upfront before checkout and inside Cart/Checkout.
2. **Show the minimum basket requirement for any fee benefit** — Surface exact rupee thresholds (`₹99`, `₹199`, `₹399`) and exact remaining rupee gap dynamically.
3. **Update charges dynamically when basket value changes** — Instantaneous recalculation on every add, remove, quantity change, add-on, or surge toggle.
4. **Show savings when customers qualify for a benefit** — Display struck-through original fees (`~~₹25~~ FREE`), savings banners, and combined Smart Fee + MRP savings.
5. **Ensure final checkout charges match the displayed amount** — Single deterministic pricing engine shared across all views with runtime **Price-Lock Parity Verification (`₹0 diff`)**.

---

## 3-Tier Smart Fee Schedule & Strategy

| Fee Component | Base Fee | Waived At (Min. Basket) | Customer Benefit | Margin Rationale |
|---|---:|---:|---|---|
| **Small Cart Fee** | ₹20 | **₹99+** | Save ₹20 | Protects darkstore picking & dispatch economics on micro-baskets |
| **Delivery Fee** | ₹25 | **₹199+** | **FREE Delivery** (Save ₹25) | Nudges high-volume ₹99–₹198 baskets into a profitable AOV band |
| **Handling Charge** | ₹5 | **₹399+** | **Zero Fees** (Save ₹50 total) | Rewards stock-up baskets with zero fees + priority delivery |
| **Rain / Peak Surge** *(conditional)* | ₹15 | Never hidden | Shown upfront everywhere | 100% passes to delivery partner during monsoon / peak demand |

### 11 Data-Driven Strategy Pillars
**Core Product Pillars (1–6):**
1. **Live Pre-Checkout Fee Preview & Milestone Progress Bar** — Visible while browsing (`Items ₹X + Fees ₹Y = Total ₹Z`) with expandable fee breakdown.
2. **1-Click Smart Add-ons** — Contextual low-cost essentials inside the Cart Drawer/Sheet that cross the next fee threshold in a single tap.
3. **Darkstore / Pincode Selector with Out-of-Stock Handling** — Real Bengaluru, Ahmedabad, and Vijayawada darkstores with ETA and in-stock substitute flows.
4. **Rain / Peak Surge Upfront Toggle & Price-Lock Checkout Parity** — Upfront surge transparency and verified `Displayed Total === Final Payable (₹0 diff)`.
5. **Order History, Digital Receipts & Savings Tracker** — Persisted receipts with itemized fee breakdown and cumulative Smart Fee + MRP savings.
6. **Contribution Margin & AOV Impact Simulator** — Stakeholder view powered by the 8,523-row Indian grocery dataset to model AOV, conversion lift, and net margin per order across Tier 1/2/3 cities.

**Data-Discovered Pattern Pillars (7–11):**
7. **"Pay Less by Adding More" Arbitrage Callout** — Capitalizes on the **982 SKUs clustered at `₹180–₹199`** (70% drop above `₹199`) by flagging when adding a `₹14–₹24` item lowers the final payable bill via the `₹25` delivery waiver.
8. **Store-Format Margin Guardrails** — Models the **10.9× velocity gap** between `Supermarket Type3` (`₹3,694/SKU`) and neighborhood `Grocery Store` outlets (`₹339.8/SKU`) inside the Margin Simulator.
9. **Stock-Safe Smart Add-Ons** — Mitigates the **promo-driven stockout trap** (OOS SKUs average `30.2%` discount vs. `16.0%` in-stock; Ahmedabad `82.8%` OOS vs. Bengaluru `63.2%`) by filtering add-ons strictly to high-stock staples.
10. **Darkstore Switch Fee-Impact Alert** — Protects against **hyperlocal price dispersion** (up to `₹84` spread on identical SKUs across darkstores) by alerting customers immediately if a darkstore switch changes their Smart Fee tier.
11. **Staple-First Add-On Ranking** — Addresses the **visibility paradox** (high-visibility SKUs average `25.6%` lower sales than low/zero-visibility staples) by ranking add-ons on repeat staple velocity & rating (`Health & Hygiene 3.99★`, `Baking Goods 3.98★`, `Dairy`, `Fruits & Veg`).

---

## Dataset Analysis (`data-set/`)

All product economics and fee thresholds are grounded in the 5 files inside [`data-set/`](./data-set):

| File | Format | Records | Key Role |
|---|---|---:|---|
| `blinkit_record.xlsx` | CSV *(saved as `.xlsx`)* | 50 rows × 24 cols | Live darkstore SKU scrape across 21 darkstores (Ahmedabad, Bengaluru, Vijayawada) |
| `grocery_icon.xlsx` | Excel `.xlsx` | 11 rows × 2 cols | Category-to-icon URL mapping for the storefront |
| `grocery_data_1.xlsx` | Excel `.xlsx` | 8,523 rows × 12 cols | Grocery catalog & sales dataset (`Item_MRP` + `Item_Outlet_Sales`) |
| `grocery_date_2.xlsx` | CSV *(saved as `.xlsx`)* | 8,523 rows × 8 cols | Star-schema fact table (`ItemContentKey`, `ItemKey`, `OutletKey`, `Sales`, `Rating`) |
| `grocery_data_3.xlsx` | Excel `.xlsx` (2 sheets) | 8,523 rows × 12 cols | Denormalized grocery analytics table with customer `Rating` (avg `3.97 / 5.0`) |

### Key Analytical Findings
- **Small-Basket Exposure:** **28.1%** (2,398 items) are priced `< ₹99` and **54.7%** (4,660 items) fall in `₹99–₹198` — meaning **82.8% of single-item orders** are below the `₹199` FREE Delivery threshold (median item price `₹143.01`; live darkstore median `₹157`).
- **Tier 2/3 Dominance:** Tier 3 (`39.3%`) and Tier 2 (`32.7%`) generate **72%** of total volume, underscoring the need for transparent, surprise-free checkout pricing.
- **Top Categories (65.4% of volume):** Fruits & Vegetables (`₹1,78,124`), Snack Foods (`₹1,75,434`), Household (`₹1,35,977`), Frozen Foods (`₹1,18,559`), and Dairy (`₹1,01,276`).
- **Stockout Bottleneck:** **76.0%** (38/50) of live darkstore SKU listings are `Out Of Stock`, reinforcing the need for instant in-stock substitute recommendations.
- **Data Quality Guardrails:** Normalization for inconsistent fat-content labels (`LF`, `low fat`, `reg`), missing `Item_Weight` (`17.2%`), `N/A` live prices (`22%`), and CSV-in-`.xlsx` file handling.

---

## Design System & Visual Direction

Full specification and visual tokens are documented in [`design-system.md`](./design-system.md), derived from the reference screens in [`Images/`](./Images):

- **Design Reference:** Combines the organic grocery visual system from [`Images/`](./Images), Google Material 3 clarity, and [**coss ui**](https://coss.com/ui) component craft (semantic CSS tokens, opaque hairline borders with subtle bottom micro-shadows, accessible dialogs/sheets/badges/sliders).
- **Strictly Light Surfaces Everywhere:** `#FFFFFF` primary canvas, `#F7F9F8` section bands, `#EFF6F1` soft-mint offer containers, and crisp light modals/drawers/bottom sheets.
- **Palette:** Organic Forest Green (`#3D7F5D`), Warm Gold (`#F4B400`), Google Blue Info (`#1A73E8`), Alert Red (`#D93025`).
- **Localization:** Indian `INR (₹)` formatting with `tabular-nums`, Indian shopper/customer/delivery-partner avatars, and local Indian grocery catalog.
- **Responsive Web + Mobile App (PWA):** Desktop storefront + mobile bottom-tab navigation shell, bottom-sheet cart/checkout, and `>= 44px` touch targets.

---

## Repository Structure

```text
apna-grocery-app/
├── README.md                 # Project overview, strategy, dataset insights & setup
├── design-system.md          # Complete design system, visual tokens & build spec
├── .gitignore                # Strict exclusions for keys, secrets, .env & PII
├── index.html                # Storefront, Smart Fee bar, Cart Drawer & Checkout UI
├── styles.css                # Responsive styling & design tokens
├── pricing-engine.js         # Pure Smart Fee calculation & checkout parity engine
├── catalog-data.js           # Generated product, category & darkstore catalog
├── app.js                    # Interactive storefront, cart, add-ons & checkout logic
├── scripts/
│   └── build_catalog.py      # Extracts products, darkstores & icons from data-set/
├── data-set/                 # Grocery datasets & category icon mappings
└── Images/                   # Reference UI theme screenshots
```

---

## Getting Started (Zero-Build Local Run)

No Node.js or build step is required.

1. **Clone the repository:**
   ```bash
   git clone https://github.com/YODHAA/apna-grocery-app.git
   cd apna-grocery-app
   ```

2. **Start a local HTTP server:**
   ```bash
   python3 -m http.server 8090 --bind 127.0.0.1
   ```
   Then open [http://127.0.0.1:8090](http://127.0.0.1:8090) in your browser (or open `index.html` directly).

3. **Regenerate catalog data from `data-set/` (optional):**
   ```bash
   python3 scripts/build_catalog.py
   ```

---

## Security & Privacy

- [`.gitignore`](./.gitignore) strictly excludes `.env*`, API keys/certificates (`*.key`, `*.pem`, `*secret*`, `*credential*`, service-account JSONs), and confidential/PII exports (`*pii*`, `*confidential*`, `*.db`, `*.sqlite`).
- No personal customer PII or private credentials are stored in this repository.
