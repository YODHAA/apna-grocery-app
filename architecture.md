# System Architecture — Namma Grocery (`apna-grocery-app`)

> **Legal Entity:** APNA ENTERPRISES (Operating **Namma Grocery**)  
> **Registered Address:** Hno: 50, 11th Main, 15th Cross, Shantinagar, Bengaluru Urban, 560030  
> **Production Storefront & PWA:** https://apna-grocery-app.vercel.app  
> **Partner Portals:** `/rider` · `/inventory` · `/admin`  
> **Repository:** https://github.com/YODHAA/apna-grocery-app  
> **Hosting & Database:** Vercel (Hobby Plan — strictly **12 Serverless Functions**) + Upstash Redis REST API

---

## 1. High-Level System Overview

Namma Grocery is a **four-portal, serverless Indian quick-commerce platform** designed for Tier 1, Tier 2, and Tier 3 Indian cities (headquartered in Bengaluru). It combines a zero-build static/PWA frontend (100% light theme, INR `₹`, mobile-app and desktop responsive) with **12 Python Serverless Functions** on Vercel and **Upstash Redis** for real-time persistence, isolation, and operational telemetry.

```mermaid
flowchart TB
    subgraph Clients["Frontend Portals (100% Light Theme · Web + Auto-Updating PWA)"]
        Store["🛒 Customer Storefront & PWA<br/>index.html + app.js + sw.js"]
        Rider["🛵 Rider Tracking Dashboard<br/>/rider (rider.html + rider.js)"]
        Inv["🏪 Shopkeeper Inventory<br/>/inventory (inventory.html + inventory.js)"]
        Admin["🔐 Operations Admin Console<br/>/admin (admin.html + admin.js)"]
    end

    subgraph Edge["Vercel Edge & Routing (vercel.json)"]
        Rewrites["Clean URLs & API Rewrites<br/>/api/rider → /api/portal?module=rider<br/>/api/inventory → /api/portal?module=inventory"]
        Schedule["Native Vercel Schedule<br/>apna-price-sync-6h (0 */6 * * * IST)"]
    end

    subgraph APIs["12 Python Serverless Functions (api/*.py)"]
        Auth["OAuth & Auth<br/>oauth_start · oauth_callback · auth"]
        Commerce["Orders & Payments<br/>orders · razorpay_checkout · razorpay_verify"]
        Pricing["Pricing & Alerts<br/>price_sync · prices"]
        Portal["Unified Partner & Stock Router<br/>portal (Rider + Inventory + Master SKU Stock)"]
        Telemetry["Engagement & Open Feed<br/>ratings · user_activity · analytics_feed"]
    end

    subgraph External["External Services & Data Store"]
        Redis[("Upstash Redis<br/>KV_REST_API_URL")]
        Google["Google OAuth 2.0<br/>accounts.google.com"]
        Rzp["Razorpay Orders API<br/>& checkout.js"]
        OpenPrices["Live Market Price Sources<br/>(Open Prices India + 7-App Floors)"]
    end

    Clients --> Rewrites --> APIs
    Schedule --> Pricing
    Auth --> Google
    Commerce --> Rzp
    Pricing --> OpenPrices
    APIs --> Redis
```

---

## 2. Frontend Four-Portal Architecture

All four portals share a unified design system ([styles.css](file:///Users/apple/Documents/AI%20Eval/Grocery_App/styles.css), [design-system.md](file:///Users/apple/Documents/AI%20Eval/Grocery_App/design-system.md)) featuring a **100% light background**, mint-emerald Google/coss.com-inspired surfaces, INR (`₹`) formatting, and persistent state across reloads until explicit logout.

| Portal | Route | Entry Files | Access Gate | State Persistence |
| :--- | :--- | :--- | :--- | :--- |
| **Customer Storefront & PWA** | `/` | `index.html`, `app.js`, `catalog-data.js`, `pricing-engine.js`, `sw.js`, `manifest.json` | Browse open; **Mandatory Login** before Checkout, Orders & Ratings | Per-user scoped `localStorage` (`user:<email>` / `guest:<id>`) + Upstash Redis cross-device sync |
| **Driver / Rider Dashboard** | `/rider` | `rider.html`, `rider.js` | **Dual-Gate:** Google OAuth **AND** Daily Backend IST Passcode (from Admin) | `localStorage` (`namma_rider_portal_state_v1`) + auto-revalidates daily code until **Log Out** |
| **Shopkeeper Inventory** | `/inventory` | `inventory.html`, `inventory.js` | **Dual-Gate:** Google OAuth **AND** Unique Permanent Shop Passcode (created once in Admin) | `localStorage` (`namma_inventory_portal_state_v1`) including search filters & form drafts until **Log Out** |
| **Operations Admin Console** | `/admin` | `admin.html`, `admin.js` | **Strict Passcode Gate** (`ADMIN5050`); zero internal data shown before unlock | `localStorage` (`grocery_admin_passcode_v1` + active tab) until **Sign Out** |

### Key Storefront UX & PWA Mechanics
- **Single Sign-In Entry (`☰` Side Panel):** Unified slide-out navigation drawer across desktop web and mobile app containing account sign-in/profile, Google Maps delivery location picker, My Orders, Price Alerts, Smart Fee Rules, Bengaluru Feedback, App Install, Contribution Margin Simulator, and links to `/rider`, `/inventory`, and `/admin`.
- **Clean Search-Only Mode:** Typing in the search bar toggles `body.is-searching`, hiding hero banners, Smart Fee cards, price-delta pills, categories, testimonials, and footer so shoppers focus solely on matching products.
- **Auto-Updating Installable PWA ([sw.js](file:///Users/apple/Documents/AI%20Eval/Grocery_App/sw.js), [manifest.json](file:///Users/apple/Documents/AI%20Eval/Grocery_App/manifest.json)):** Uses network-first fetches with `cache: "no-store"` for HTML/JS/CSS, `updateViaCache: "none"`, and `SKIP_WAITING` auto-reload so installed app users receive every new deployment automatically without reinstalling.

---

## 3. Serverless Backend Architecture (Strictly ≤ 12 Functions)

To comply permanently with Vercel Hobby Plan's **12 Serverless Function maximum**, the backend is structured into exactly **12** Python `BaseHTTPRequestHandler` endpoints under `api/`, with `vercel.json` rewrites routing `/api/rider` and `/api/inventory` into the unified `api/portal.py` module.

| # | File | Public Route(s) | Core Responsibility |
| :-: | :--- | :--- | :--- |
| 1 | `api/oauth_start.py` | `/api/oauth_start` | Initiates Google OAuth 2.0 with portal-prefixed CSRF state (`store__`, `rider__`, `inventory__`) |
| 2 | `api/oauth_callback.py` | `/api/oauth_callback` | Exchanges OAuth code, enforces DB registration for `store`, issues 180s one-time token & routes back to target portal |
| 3 | `api/auth.py` | `/api/auth` | User signup/login, Admin login (`ADMIN5050`), email registration checks, OAuth token consumption (`consume_oauth_token`) |
| 4 | `api/orders.py` | `/api/orders` | Strictly user-isolated orders (`GET ?email=` / Admin global), active-rider auto-assignment, automatic SKU stock decrement |
| 5 | `api/razorpay_checkout.py` | `/api/razorpay_checkout` | Server-recomputed Smart Fee grand total + amount-locked Razorpay Order creation (`readonly: { amount: true }`) |
| 6 | `api/razorpay_verify.py` | `/api/razorpay_verify` | Server-side HMAC-SHA256 Razorpay payment signature verification |
| 7 | `api/price_sync.py` | `/api/price_sync` | Autonomous 6-hour scheduled (`0 */6 * * * IST`) 1,504-SKU price audit against 7 Indian competitors + up to 100 latest alerts |
| 8 | `api/prices.py` | `/api/prices` | Serves live synced price overrides, audit history, and capped (≤100) price drop/increase alerts |
| 9 | `api/portal.py` | `/api/rider`, `/api/inventory` | Unified router for: Rider daily passcode + 5-stage tracking + COD confirmation + Daily/Lifetime Ledger + Admin delete; Shopkeeper shops/items + Master 1,504-SKU stock + Daily 11-segment health |
| 10 | `api/ratings.py` | `/api/ratings` | Auth-gated optional ratings & reviews with gender metadata persisted to Redis |
| 11 | `api/user_activity.py` | `/api/user_activity` | Per-user isolated cart/address/payment sync, 30s post-login active-time heartbeats, deduplicated Admin Login Trails & KPIs |
| 12 | `api/analytics_feed.py` | `/api/analytics_feed` | Open citable analytics dataset (`CC BY 4.0`, zero PII) in JSON, CSV, and RSS formats |

---

## 4. Authentication, Privacy & Multi-Portal Security

```mermaid
sequenceDiagram
    participant U as User / Rider / Shopkeeper
    participant P as Portal (/ , /rider , /inventory)
    participant OS as /api/oauth_start
    participant G as Google OAuth 2.0
    participant OC as /api/oauth_callback
    participant R as Upstash Redis
    participant A as /api/auth

    U->>P: Click "Sign in with Google"
    P->>OS: GET ?provider=google&portal=<portal>
    OS->>R: SET grocery:oauth_state:<portal>__<rand> (600s)
    OS-->>U: 302 accounts.google.com
    U->>G: Authenticate Gmail account
    G-->>OC: 302 ?code=...&state=<portal>__<rand>
    OC->>G: Exchange code → verified email & name
    alt portal == "store"
        OC->>R: HGET grocery:users <email>
        Note over OC,R: Rejects with NOT_REGISTERED if signup not completed
    else portal in ("rider", "inventory")
        Note over OC: Accepts any verified Google account;<br/>dashboard stays locked until backend Passcode passes
    end
    OC->>R: SET grocery:oauth_session:<token> (180s)
    OC-->>P: 302 /<portal>?oauth_token=<token>
    P->>A: POST action=consume_oauth_token
    A->>R: GET + DEL grocery:oauth_session:<token>
    A-->>P: Verified identity {email, name}
```

### Security & Isolation Invariants
- **Strict Per-User Isolation:** Carts, saved addresses, payment preferences, and orders are isolated per authenticated email (`grocery:orders:user:<email>`, `grocery:user_state:<email>`). Unauthenticated requests to `/api/orders` return `[]`; global order lists require `role=admin&passcode=ADMIN5050`.
- **Mandatory Login Gates (Frontend + Backend):** Checkout (`POST /api/razorpay_checkout`, `POST /api/orders`) and Ratings (`POST /api/ratings`) strictly reject unauthenticated requests with `401 AUTH_REQUIRED`.
- **Dual-Gate Partner Security:** `/rider` requires **Google OAuth + Daily IST Backend Passcode**; `/inventory` requires **Google OAuth + Unique Permanent Shop Passcode**. If either check fails, the API returns `401` and exposes zero operational data.
- **Zero-Secret Hygiene:** All credentials (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `CRON_SECRET`, `KV_REST_API_TOKEN`) live exclusively in Vercel encrypted environment variables; `.env*` and `.vercel` are excluded via `.gitignore`.

---

## 5. Core Domain Engines

### 5.1 Smart Fee Engine & Tamper-Proof Razorpay Checkout
- **3-Tier Transparent Smart Fee (`pricing-engine.js` & `api/razorpay_checkout.py`):**
  - `< ₹99`: Small Cart Fee (`₹20`) + Delivery (`₹25`) + Handling (`₹5`)
  - `₹99 – ₹198`: Small Cart Fee **WAIVED** (`Save ₹20`)
  - `₹199 – ₹398`: **FREE Delivery** (`Save ₹45`)
  - `₹399+`: **Zero Handling** (`Save ₹50`)
  - Optional Rain Surge (`₹15`) shown transparently upfront with zero last-second checkout surprises.
- **Amount-Locked Payment:** `api/razorpay_checkout.py` recomputes the exact Smart Fee total server-side from `api/catalog_index.json` + live price overrides, creates a locked Razorpay Order, opens the in-page `checkout.js` modal (`readonly: { amount: true }`), and verifies the payment via HMAC-SHA256 in `api/razorpay_verify.py`.

### 5.2 1,504-SKU Catalog & Autonomous 6-Hour 7-Competitor Price Sync
- **Catalog:** 1,504 verified Indian SKUs across 11 categories (`scripts/build_catalog.py` → `catalog-data.js` + `api/catalog_index.json`), matched with verified local/curated imagery.
- **Lowest-Price Invariant:** Every SKU is guaranteed **₹1–₹10 strictly lower** than all 7 Indian competitors (**Zepto, Swiggy Instamart, Amazon Fresh, Blinkit, JioMart, BigBasket, Country Delight**).
- **Autonomous Cron (`vercel.json` → `apna-price-sync-6h`):** Runs every 6 hours (`0 */6 * * *`, `Asia/Kolkata`, `jitter: 15`) hitting `POST /api/price_sync` (`CRON_SECRET` verified), pulling live benchmarks, enforcing 0 violations, writing overrides to Redis, and storing up to the **100 latest** price drop/increase alerts.

### 5.3 Master 1,504-SKU Inventory, `< 10 Qty` Customer Visibility Gate & Daily Segment Health
- **Unified Stock Calculation:**
  $$\text{Total Available Qty} = \text{Warehouse Qty} + \text{Supplier Uploaded Qty}$$
  - All 1,504 SKUs initialize with a deterministic baseline `Warehouse Qty > 10` (`14–95`), overridden live via Redis `grocery:sku_stock`.
  - Supplier-uploaded stock from `/inventory` (`grocery:inventory:items`) automatically merges by SKU ID or normalized product name.
- **Automatic Order Decrement:** Every customer order (`POST /api/orders`) decrements each ordered SKU's `Warehouse Qty` in Upstash Redis.
- **Customer UI Visibility Gate (`app.js`):** `getActiveProducts()` filters out any SKU with `Total Available Qty < 10`, hiding it across the storefront grid, deals, search, and add-ons until restocked.
- **Daily 11-Segment Stock Health (IST Snapshot in Redis):**
  - **🔴 Risky Stock:** `< 10` (Hidden on Customer UI) or `10–25` units
  - **🟡 Good Stock:** `26–60` units
  - **🟢 Excellent Stock:** `> 60` units
  - Highlighted daily in `/admin` (**📦 Master SKU Stock & Daily Health** tab with inline qty editor) and surfaced as restock alerts on `/inventory`.

### 5.4 Rider Auto-Assignment, Persistent 5-Stage Tracking & Operations Ledger
- **Active Rider Auto-Assignment:** Verified riders active on `/rider` register in `grocery:rider:active_roster`. New orders (both **Razorpay Paid** and **COD**) auto-assign the least-busy active rider and show their **real name** on the customer confirmation screen and inside **My Orders**.
- **Persistent 5-Stage Green Tracker + 10-Min SLA Countdown:**
  1. `🛵 Going to Shop (Pickup)`
  2. `🛍️ Picking Items`
  3. `🚀 On Way to Deliver`
  4. `📍 Reached Delivery Address`
  5. `✅ Delivered` *(requires `💵 Confirm COD ₹[total] Cash Collected` checkbox for COD orders)*
  - Orders persist on `/rider` and `/admin` until completed through **Delivered** or explicitly deleted by Admin (`action=admin_delete_order`).
- **Daily & Lifetime Rider Database Ledger (`grocery:rider:ledgers`):** Atomically records per-rider daily (IST) and lifetime completed trips, total delivered order value (`₹` split into Prepaid vs COD Cash-in-Hand), and rider payout (`₹30 / delivery`) with a structured completed-trips log for future operations and payroll calculations.

### 5.5 Bengaluru Reviews, Gender-Matched Avatars & Open Citable Feed
- **Business-Safe Testimonials:** Signed-in shoppers rate orders (`1★–5★`); `4★–5★` Bengaluru reviews display in a **50-second horizontal auto-scrolling rail** (tap to pause) with authentic gender-matched Indian portrait avatars (`assets/avatars/indian-female-*.jpg`, `indian-male-*.jpg` via Indian name inference + optional 1-tap selector). Lower ratings (`1★–3★`) route privately to Admin for service recovery.
- **Open Analytics Feed (`CC BY 4.0`):** `/api/analytics_feed` serves zero-PII benchmark and rating data in JSON, CSV, and RSS alongside Schema.org `GroceryStore` JSON-LD (including `APNA ENTERPRISES` KYC legal identity, address, phone, and email).

---

## 6. Upstash Redis Data Model

| Redis Key Pattern | Data Type | Purpose |
| :--- | :--- | :--- |
| `grocery:users` | Hash (`email → JSON`) | Registered storefront user profiles, login counts, timestamps |
| `grocery:login_events` | List (capped 200) | Recent authentication audit trail |
| `grocery:user_state:<email>` | String (JSON) | Isolated per-user cart, saved address, payment method, active time spent |
| `grocery:orders` | List (capped 200) | Admin & Rider global order ledger (Paid + COD + 5-stage tracking) |
| `grocery:orders:user:<email>` | List (capped 50) | Strictly isolated per-customer order history & live stage tracker |
| `grocery:oauth_state:<token>` | String (TTL 600s) | CSRF OAuth state + portal routing payload |
| `grocery:oauth_session:<token>` | String (TTL 180s) | One-time verified OAuth session exchange token |
| `grocery:live_prices` / `grocery:price_sync_meta` / `grocery:price_sync_log` | String / List | 6-hour autonomous price overrides, ≤100 alerts, sync audit log |
| `grocery:ratings` | List (capped 200) | Verified customer ratings, Bengaluru comments & gender metadata |
| `grocery:rider:daily_passcode:<YYYY-MM-DD>` | String (TTL 36h) | Auto-generated daily IST Rider Passcode (`NG-XXXX`) |
| `grocery:rider:active_roster` | Hash (`email → JSON`) | Currently active riders for checkout auto-assignment |
| `grocery:rider:ledgers` | Hash (`email → JSON`) | Per-rider Daily & Lifetime trips, Prepaid/COD value, ₹30/trip payout & trip log |
| `grocery:inventory:shops` | String (JSON Array) | Onboarded partner shops & their unique one-time permanent passcodes |
| `grocery:inventory:items` | String (JSON Array) | Shopkeeper-uploaded inventory items (`qty`, `pricePerUnit`, `totalPrice`) |
| `grocery:sku_stock` | Hash (`skuId → int`) | Live warehouse stock overrides & order auto-decrements across 1,504 SKUs |
| `grocery:inventory:daily_health:<YYYY-MM-DD>` | String (TTL 7d) | Daily IST 11-segment stock health snapshot (`risky` / `good` / `excellent`) |

---

## 7. Platform-Agnostic Multi-Cloud Deployment & Compliance

The codebase is **100% platform-agnostic** (zero third-party Python dependencies, dynamic `APP_BASE_URL` / `Host` resolution for OAuth & payment callbacks, and standard container/Procfile entrypoints) while staying fully compatible with Vercel Hobby Plan (**≤ 12 Serverless Functions**):

- **Generic HTTP Server ([server.py](file:///Users/apple/Documents/AI%20Eval/Grocery_App/server.py)):** Pure Python 3.9+ `ThreadingHTTPServer` listening on `0.0.0.0:$PORT`, serving static/clean URLs (`/`, `/admin`, `/rider`, `/inventory`), dispatching all `/api/*` routes to `api/*.py`, exposing `/healthz`, and supporting an optional built-in 6-hour price sync thread (`ENABLE_INTERNAL_SCHEDULER=true`).
- **Container & PaaS Support:**
  - **Docker / Cloud Run / Fly.io / AWS App Runner / Azure Container Apps / Kubernetes:** Build and run directly via [Dockerfile](file:///Users/apple/Documents/AI%20Eval/Grocery_App/Dockerfile) + [.dockerignore](file:///Users/apple/Documents/AI%20Eval/Grocery_App/.dockerignore).
  - **Render / Railway / Heroku / Buildpacks:** Deploy directly via [Procfile](file:///Users/apple/Documents/AI%20Eval/Grocery_App/Procfile) (`web: python3 server.py`).
  - **Vercel:** Continues deploying seamlessly via `vercel.json` (`vercel --prod --yes`) with 12 serverless functions.
- **Environment Configuration:** All required variables are documented in [.env.example](file:///Users/apple/Documents/AI%20Eval/Grocery_App/.env.example) (zero secrets committed).
- **Razorpay KYC Footer & Schema.org:** Registered business name (`APNA ENTERPRISES`), holding relationship (`Namma Grocery`), Bengaluru Urban physical postal address (`560030`), contact phone (`+917905168944`), and email (`saurabhsingh4589@gmail.com`) embedded across all portals.
- **Companion Docs:**
  - [README.md](file:///Users/apple/Documents/AI%20Eval/Grocery_App/README.md) — Project overview & setup
  - [PRD.md](file:///Users/apple/Documents/AI%20Eval/Grocery_App/PRD.md) — Product Requirements Document
  - [design-system.md](file:///Users/apple/Documents/AI%20Eval/Grocery_App/design-system.md) — Visual theme, tokens & UI guidelines
  - [feature-derive-logic.md](file:///Users/apple/Documents/AI%20Eval/Grocery_App/feature-derive-logic.md) — Data-driven strategy & RICE logic
  - [prompts.md](file:///Users/apple/Documents/AI%20Eval/Grocery_App/prompts.md) — Complete chronological prompt history
