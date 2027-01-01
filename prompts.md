# Project Prompt Log — Namma Grocery (`apna-grocery-app`)

> **Organization:** APNA ENTERPRISES (Operating **Namma Grocery**)  
> **Live Application:** https://apna-grocery-app.vercel.app  
> **Repository:** https://github.com/YODHAA/apna-grocery-app  
> **Scope:** Complete chronological record of all 81 user prompts from project inception through production release. No prompt has been excluded; closely related, repeated, or confirmation prompts are thoughtfully merged with full traceability (`Prompts #1–#81`).

---

## Phase 1 — Product Discovery, Dataset Analysis & Strategic Design (`Prompts #1–#18`)

### 1. Core Product Brief & Smart Fee Acceptance Criteria (`Prompt #1`)
Define the **Smart Fee** product initiative to eliminate unexpected checkout fees on small grocery baskets while protecting contribution margin:
- **User Story:** *"As a customer, I want to know the complete delivery cost before placing my order so that I can make an informed purchasing decision."*
- **Acceptance Criteria:**
  1. Display all applicable fees clearly upfront.
  2. Show minimum basket requirements for every fee waiver/benefit.
  3. Update charges dynamically as basket value changes.
  4. Highlight savings whenever customers qualify for a benefit.
  5. Guarantee exact parity between displayed charges and final checkout totals.

### 2. Local Dataset Analysis & Requirement-First Workflow (`Prompts #2–#3`)
- Analyze all files inside the `data-set/` folder to extract empirical insights, SKU catalog structure, and customer behavior patterns.
- Pause implementation until all product, design, and technical requirements are gathered for a seamless web and mobile-app experience.

### 3. Strategy Selection, Design System & Indian Market Localization (`Prompts #4–#7`, `#13`)
- Adopt all 6 strategic recommendations and document design guidelines in `design-system.md`.
- Rebrand initially from Blinkit to **Grocery** (later **Apna Grocery**, and finally **Namma Grocery**).
- Support **Tier 1, Tier 2, and Tier 3 Indian cities** with full mobile + desktop responsiveness.
- Apply **INR (`₹`)** currency everywhere, use authentic **Indian shopper imagery and avatars**, enforce a **100% light background** across all pages and mobile screens, align with Google's clean theme, reference the supplied `Images/` visual assets, and draw modern UI component patterns from `https://coss.com/ui`.

### 4. GitHub Repository Setup & Professional Documentation (`Prompts #8–#9`)
- Create a new GitHub repository (`apna-grocery-app`) and push all project assets while strictly excluding keys, credentials, and confidential PII data.
- Author a comprehensive, professional `README.md` covering the architecture, strategy, and setup.

### 5. Hidden Data Pattern Discovery & Strategy Expansion (`Prompts #10–#12`)
- Surface additional undiscovered strategic patterns hidden in the dataset (e.g., store-format velocity gaps, surge/small-basket behaviors) and incorporate all approved findings into the strategy.

### 6. Go-To-Market Prioritization (RICE), Product Specs & PRD (`Prompts #14–#18`)
- Prioritize features and capabilities into a structured Go-To-Market roadmap scored using the **RICE** prioritization framework.
- Document all product logic, data insights, and specification decisions inside `feature-derive-logic.md` and synchronize updates into `design-system.md`.
- Push documentation updates to GitHub, clarify what an **SKU** (Stock Keeping Unit) is, and author a complete **Product Requirements Document (PRD)** while asking for any missing inputs.

---

## Phase 2 — Initial Build, Pricing Strategy, Payments & Hosting (`Prompts #19–#24`)

### 7. Razorpay UPI Checkout Integration (`Prompt #19`)
- Add a UPI checkout payment flow supporting any Indian UPI app via Razorpay at the checkout section.

### 8. Full-Stack Build, Vercel Deployment & Lowest-Price Strategy (`Prompts #20–#23`)
- Build and deploy the application on **Vercel** backed by a lightweight cloud database (**Upstash Redis**), asking for user input whenever multiple architectural options exist.
- Enforce a strict **₹1–₹10 Lowest Price Guarantee** on every product compared against major Indian quick-commerce platforms (**Zepto, Amazon Fresh, Swiggy Instamart, Blinkit**) to drive customer footfall.
- Confirm approved technical decisions and push all build changes to GitHub.

### 9. Optional Customer Ratings & Feedback (`Prompt #24`)
- Add an optional (non-mandatory) customer rating and feedback mechanism that fetches live ratings and lets shoppers share reviews if they choose to.

---

## Phase 3 — Authentication, Catalog Accuracy, Branding & Autonomous Pricing (`Prompts #25–#39`)

### 10. Separate User & Admin Portals, Google Maps Location & Expanded Catalog (`Prompts #25–#26`)
- Build separate **User** and **Admin** experiences:
  - Normal user signup with name, email, and mobile number, using a streamlined single-field sign-in flow (removing duplicate email/passcode prompts).
  - Admin console protected by dedicated admin passcode (`ADMIN5050`).
- Integrate **Google Maps** location selection and address editing for delivery addresses.
- Expand the catalog with ~50 Indian market products per segment alongside the Excel dataset while maintaining the lowest-price guarantee.

### 11. Product Image Accuracy, Visual Tagging & Creative Sourcing (`Prompts #27–#28`, `#30`, `#33–#34`)
- Replace generic icons/avatars with realistic product photography matching exact SKU names.
- Use curated internet product creatives whenever AI image generation is unavailable.
- Audit and fix mismatched product images and name tags (specifically resolving Organic Green Chilli, Mint Leaves, Curry Leaves, Bitter Gourd, Lauki, Beetroot, Chakki Atta, Surf Excel Matic Top Load Liquid, Fresh Cauliflower, Green Cabbage, Lady Finger/Bhindi, Green Peas/Matar, and full catalog-wide image-to-name tagging).

### 12. Multi-Provider OAuth & Brand Identity (`Prompts #29`, `#31–#32`)
- Add OAuth login support (Google, Microsoft, Yahoo) for users with existing accounts.
- Update the brand name from *Grocery* to **Apna Grocery** and design a custom SVG brand logo and app icon.

### 13. 7-Competitor Price Benchmarking & Autonomous 6-Hour Live Price Sync (`Prompts #35–#36`)
- Expand price comparison to include **JioMart, BigBasket, and Country Delight** (7 Indian competitors total).
- Enforce that **no product is ever priced higher than any of the 7 Indian competitors**, and run an **autonomous 6-hour scheduled backend sync** from live internet sources without requiring manual triggers.

### 14. Amount-Locked Razorpay Checkout, Clear Cart & Installable PWA (`Prompts #37–#43`, `#45`)
- Redesign Razorpay checkout so the exact server-computed INR total is **pre-filled and non-editable** inside an in-page locked UPI/Card modal, triggered only after the customer moves from checkout to payment.
- Guide configuration of `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` in Vercel Production environment variables and verify server IP details.
- Add a one-click **Clear Cart** button and an optional **Install App (PWA)** prompt.

---

## Phase 4 — Live Price Alerts, Bengaluru Reviews, Open Analytics & OAuth Hardening (`Prompts #44`, `#46–#61`)

### 15. Strict Database Registration Check on OAuth Login (`Prompt #44`, `#52–#56`)
- Verify via Upstash Redis whether an OAuth user's email has completed signup; if not registered, flag *"not yet registered"* rather than silently creating an account.
- Use real **Google OAuth** sign-in (focused on Google Login first), automatically deriving the user's welcome display name from their Google profile/email without extra popups, and redeploy after configuring OAuth credentials.

### 16. Price Drop / Increase Alerts Across Web & App (`Prompt #46`)
- Display live alerts for both **price drops** and **price increases** compared against historical prices, keeping look-and-feel synchronized across webpage and mobile app modes.

### 17. Bengaluru-Only Testimonials, Open Citable Analytics & Auto-Scrolling Rail (`Prompts #47–#50`, `#57`, `#61`)
- Prompt signed-in users for feedback and display positive testimonials at the bottom of the page in a business-safe manner (preventing negative feedback from hurting storefront conversion while routing it privately to Admin).
- Restrict public reviews strictly to **Bengaluru** shoppers (seeded with at least 5 Bengaluru reviews).
- Expose anonymized ratings and price-benchmark data as an **open, citable analytics feed** (`CC BY 4.0` JSON/CSV/RSS + Schema.org JSON-LD) usable by external researchers and companies.
- Enforce **mandatory sign-in** before submitting ratings or feedback.
- Present all received positive feedback in a **50-second horizontal auto-scrolling rail** (newest first) that pauses on tap to read, with a scrollable review list in the modal.
- Polish mobile app-mode visual hierarchy to match the desktop design system with cleaner front-page density.

### 18. Admin Telemetry, UPI Diagnostics, Auto-Updating PWA & Secure Git Sync (`Prompts #51`, `#58–#60`)
- Track every logged-in user in Admin with pending/completed cart transaction values, unique entry timestamps, and multi-parameter analytics metrics.
- Diagnose why real personal UPI IDs return *"UPI ID invalid"* during Razorpay Test Mode (`rzp_test_...` requires `success@razorpay` until Live keys are activated).
- Upgrade the PWA Service Worker so installed app users receive **automatic silent updates** on every new deployment without ever needing to reinstall.
- Push all changes cleanly to GitHub with zero keys, credentials, or PII exposed.

---

## Phase 5 — 1,500-SKU Scale-Up, UX Overhaul, User Isolation & Security Gates (`Prompts #62–#75`)

### 19. Locked-Down Admin Gate & Side-Panel Mobile App UX (`Prompts #62`, `#64`, `#67–#70`)
- Hide all internal Admin Console information until the admin key is entered, and clear the passcode field upon unlock.
- Redesign mobile app & web navigation with a modern quick-commerce **Slide-Out Side Panel (`☰`)**, keeping **only one Sign-In entry** inside the Side Panel for both web and app, ensuring every Side Panel action works reliably, and fixing Google OAuth sign-in trigger bugs.
- Implement **Clean Search-Only Mode** so that while searching, only matching products are displayed and non-essential banners, price-change badges, and sections are hidden.

### 20. 1,500+ Verified Indian Grocery Catalog (`Prompt #63`)
- Expand the Indian grocery catalog to **~1,500+ daily-ordered SKUs** across all segments with verified product names, accurate image-to-name tagging, and 7-competitor lowest-price compliance.

### 21. Strict Per-User Isolation & Cross-Session Cart Persistence (`Prompts #65–#66`)
- Enforce complete per-user isolation across carts, addresses, payment methods, and orders so two simultaneously logged-in users can never see each other's carts, payments, or order history, while preserving each user's saved cart state across sessions and devices.

### 22. Deduplicated Admin Login Trails & Active Time-Spent Metrics (`Prompt #71`)
- Replace repetitive per-login rows in Admin with a deduplicated **unique-user login trail** showing total login count, latest login timestamp (IST), and total **post-login active time spent** in the app.

### 23. Mandatory Login Before Checkout & 100-Alert Cap (`Prompts #72–#74`)
- Enforce **mandatory user login** (frontend + backend) before accessing checkout or placing an order on both web and mobile app.
- Cap the latest price drop/increase alerts displayed across APIs, storefront, and analytics feeds to **100 max**, and verify git sync.

### 24. Gender-Matched Reviewer Avatars (`Prompt #75`)
- Assign authentic, gender-appropriate Indian portrait avatars to customer reviews (with smart Indian name detection plus an optional 1-tap Female/Male selector in the review form).

---

## Phase 6 — Razorpay KYC Compliance, Rebranding & Partner Operations Portals (`Prompts #76–#80`)

### 25. Rebrand to Namma Grocery & Add Razorpay KYC Business Details (`Prompt #76`)
- Address Razorpay KYC verification requirements by adding the registered business details clearly in the website/app footer and Schema.org metadata:
  - **Business Name:** `APNA ENTERPRISES` *(holds the Namma Grocery company)*
  - **Registered Physical Address:** `Hno: 50, 11th Main, 15th Cross, Shantinagar, Bengaluru Urban, 560030`
  - **Business Contact No:** `+917905168944`
  - **Business Email ID:** `saurabhsingh4589@gmail.com`
- Rename **Apna Grocery** to **Namma Grocery** across all user-facing pages, modals, manifest, and APIs, and redeploy with no other changes.

### 26. Separate Rider Tracking Dashboard, Shopkeeper Inventory Portal & Persistent State (`Prompts #77–#79`)
- Gather all requirements first, then build and deploy two dedicated partner portals linked from the `☰` Side Panel and integrated into `/admin`:
  - **Driver / Rider Tracking Dashboard (`/rider`):** Strictly gated behind **both** Google (Gmail) Sign-In and a **daily backend-generated passcode** displayed in Admin; tracks paid orders across **5 stages** (`Going to Shop (Pickup)` → `Picking Items` → `On Way to Deliver` → `Reached Delivery Address` → `Delivered`) turning green when ticked, with a live **10-minute SLA countdown** synced to Customer's *My Orders* and Admin.
  - **Shopkeeper Inventory Dashboard (`/inventory`):** Strictly gated behind **both** Google (Gmail) Sign-In and a **unique permanent shop passcode** created once per tied-up shop in Admin; pre-seeded with **20 synthetic sample items** across 4 Bengaluru partner shops; lets shopkeepers update quantity and price per unit with automatic total price calculation synced to Admin for review.
  - **Persistent Dashboard State:** Maintain full session, filter, tab, and draft state in each dashboard (`/rider`, `/inventory`, `/admin`) across reloads until the user explicitly logs out.

### 27. Project Prompt Documentation (`Prompt #80`)
- Compile all project prompts from start to present into `prompts.md` in a clean, professional format without excluding any requirement.

### 28. Vercel Hobby Plan Serverless Function Limit (`Prompt #81`)
- Strictly enforce a maximum of **12 Serverless Functions** (`api/*.py`) across the repository so deployments never fail on Vercel's Hobby plan infrastructure; consolidate any new backend endpoints into unified router functions (such as `api/portal.py`) with `vercel.json` rewrites.
