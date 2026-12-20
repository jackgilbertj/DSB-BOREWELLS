# DSB BOREWELLS — Fleet, Vehicle & Document Management System

A responsive, server-synced web application for managing commercial rigs, cars, bikes, drivers, and compliance documents with role-based access, an automated expiry engine, a bilingual (Tamil + English) voice/text Help Bot, and an Admin Smart Document Agent.

---

## Tech Stack

- **Frontend:** Semantic **HTML5** (`index.html`), **CSS3** (`css/style.css`) with CSS custom properties for theming and an 8px spacing grid, and **Vanilla JavaScript (ES6+)** (`js/script.js`).
- **Icons & Client Libraries:**
  - **Lucide Icons** (`lucide`) for UI iconography.
  - **PDF.js** (lazy-loaded on demand) for client-side PDF text extraction in the Smart Document Agent.
  - **Tesseract.js** (lazy-loaded on demand) for client-side OCR on uploaded document images.
- **Backend & Cloud Storage:**
  - **Vercel Serverless Functions** (`api/fleet.js`, Node.js ES Module).
  - **Vercel Blob** (`@vercel/blob` v2, private store) for persistent, globally shared fleet data, dynamic auth configuration, and login activity logs.

---

## Architecture & Online-Only Sync

- **100% Server-Backed Data:** Fleet data is stored in a private Vercel Blob (`dsb-fleet-data.json`) and served through `/api/fleet` with `Cache-Control: no-store`. Legacy `localStorage` fleet data keys are cleared on load so all devices read from the same source of truth.
- **Real-Time Multi-Device Sync:**
  - `saveData()` triggers `pushToCloud()` (`PUT /api/fleet`) whenever an Admin makes a change.
  - `startLiveSync()` polls `syncFromCloud()` (`GET /api/fleet`) every **5 seconds** and immediately on `visibilitychange` (tab focus), updating all connected desktop and mobile clients automatically.

---

## Authentication & Role-Based Access

Authentication is verified server-side in `api/fleet.js` using HTTP `Basic` authorization (`parseBasicAuth()`) against credentials stored in a private Vercel Blob (`dsb-auth-config.json`).

### Roles & Permissions

1. **Admin Role:**
   - Full read and write access across the entire application.
   - Can add, edit, and delete vehicles, drivers, and documents.
   - Can quick-move vehicles between categories via long-press or right-click.
   - Can import/export data and update company display settings.
   - Exclusive access to the **Admin Access** section.
2. **View-Only User Role:**
   - Can view Dashboard, Vehicle Sector, Vehicles, Drivers, Documents, preview/download attached documents, and query the DSB Help Bot.
   - Cannot add, edit, delete, import, or clear data:
     - **UI Enforcement:** Elements marked with `data-admin-only` are hidden when `body.role-user` is active (`body.role-user [data-admin-only] { display: none !important; }`).
     - **Client Guards:** Mutation functions check `isAdmin()` before executing.
     - **Server Enforcement:** `PUT`, `POST`, and `DELETE` requests to `/api/fleet` return `403 Forbidden` for non-admin sessions.

### Session Revocation & Live Password Management

- **Force Logout:** Admin can revoke an individual user's session or all user sessions (`POST /api/fleet` with `action: "forceLogout"`). Every non-admin sync request sends `X-DSB-Login-At`; if the session predates `revokedBefore`, `/api/fleet` returns `401 Unauthorized` and the client signs out immediately.
- **Live Credential Updates:** Admin can view account counts, User IDs, and passwords in **Admin Access → Login Creds** and update any password (`POST /api/fleet` with `action: "updatePassword"`), taking effect immediately across all devices.

---

## UI Structure, Tiles & Responsive Design

- **Login View (`#login-view`):**
  - Full-viewport layout with an animated background layer (`.login-bg-media` with `@keyframes loginBgMotion`, respecting `prefers-reduced-motion`), a showcase panel (`<aside class="login-brand-panel">`) displaying the centered circular emblem, and a dark frosted-glass login card (`.login-card` with `backdrop-filter: blur(18px)` and pill-shaped `.form-control` inputs).
- **Dashboard (`#view-dashboard`):**
  - **Top Category Tiles (`#dashboard-quick-categories`):** 4 compact `<button class="quick-category-tile">` tiles inside `.quick-category-grid` for **Trucks**, **Cars**, **Bikes**, and **Drivers**, displaying live counts and navigating directly to the filtered **Vehicle Sector** or **Drivers** view.
  - **Alerts & Recent Vehicles:** Two-column grid for **Expired & Urgent Alerts** and **Upcoming Renewals**, followed by **Recently Added Trucks**.
  - **Bottom Summary KPIs (`#dashboard-kpis`):** 5 `<button class="kpi-card">` tiles inside `.kpi-grid` showing **Total Vehicles** (with category breakdown), **Total Drivers**, **Active Insurance**, **Expiring Soon**, and **Expired Documents**.
- **Vehicle Sector (`#view-vehicle-sector`):**
  - Category filter tiles (`#vehicle-sector-tabs` rendered with `<button class="doc-chip-card">`) for **All Vehicles**, **Trucks**, **Two-Wheelers**, and **Cars**.
  - Clickable vehicle tiles (`<button class="kpi-card" data-open-truck="...">`) displaying vehicle type, category icon (`truck`, `car`, `bike`), number plate, vehicle name, and live insurance status badge.
  - **Quick Move Category (`#move-category-modal`):** Admin can **long-press** (`pointerdown` 500ms on mobile/touch) or **right-click** (`contextmenu` on desktop) any vehicle tile/row to move it between **Borewell Rig Truck**, **Compressor Truck**, **Car**, and **Bike**.
- **Vehicle Profile Quick-Access:**
  - `.profile-hero` includes `.profile-quick-docs` with direct **View Insurance Doc** and **Download** buttons right at the top of each vehicle profile for fast mobile access, backed by `openAttachmentPreview()` for inline PDF (`<iframe>`) and image (`<img>`) viewing.
- **Responsive Breakpoints (`css/style.css`):**
  - Adapts across large screens, laptops (`<=1280px`), tablets (`<=1024px` collapsible sidebar), and mobile phones (`<=768px`, `<=480px` 2-column compact grids, `16px` mobile inputs to prevent iOS auto-zoom, `100dvh` modals, and truncated breadcrumbs).
  - Respects `@media (prefers-reduced-motion: reduce)` across all animations.

---

## Automated Expiry Engine

`getExpiryInfo()` in `js/script.js` compares each document's ISO expiry date against the local calendar date (`getTodayLocal()`) and assigns live status badges:
- **Valid:** `> 30` days remaining
- **Expiring Soon:** `8–30` days remaining
- **Urgent:** `1–7` days remaining
- **Expired:** `<= 0` days remaining
- **Not Provided:** No expiry date recorded

---

## DSB Help Bot (Tamil + English Type & Voice Assistant)

Implemented in `initHelpBot()` (`js/script.js`) inside `<aside id="help-bot-panel">` (`index.html`):
- **Bilingual Understanding:** Handles English, Tamil, and Tanglish queries (`processHelpBotQuery()`), including ending plate digits (even spoken with spaces or filler words), vehicle categories (`cars`, `bikes`, `two-wheelers`), insurers, agents, fleet summaries, and expiring/expired policies.
- **Voice Input & Output:**
  - **Speech-to-Text:** Uses `window.SpeechRecognition || window.webkitSpeechRecognition` with a toggle between **English / Tanglish (`en-IN`)** and **தமிழ் (`ta-IN`)**.
  - **Text-to-Speech:** Optional spoken replies via `window.speechSynthesis`.
- **Interactive Results & Animations:** Renders live vehicle detail cards with **Open Truck Profile** and per-document **View** buttons, paired with avatar bounce/pulse/typing-dot animations while typing or speaking.

---

## Admin Access Panel (`#view-admin-access`)

Visible exclusively to Admin (`data-admin-only` + `navigateTo()` guard):
1. **Smart Document Agent (`initAdminAccess()`):**
   - Accepts drag-and-drop or selected PDFs and images.
   - Extracts text using **PDF.js** (PDFs) or **Tesseract.js** OCR (images, with `<canvas>` compression).
   - `analyzeDocumentText()` classifies the document type (**Insurance**, **Registration Certificate (RC)**, **Driver Licence**, **PUC**, **Fitness Certificate**, **Road Tax**, **National Permit**, **State Permit**, **Other**), detects registration plates, document/policy numbers, insurers/authorities, and issue/expiry dates.
   - Automatically saves and syncs recognized vehicle documents directly to the matching vehicle (or creates a new vehicle) on the live server, while keeping the parsed fields editable below.
2. **Login Activity Log (`renderAdminLoginLogs()`):**
   - Records every sign-in (`GET /api/fleet?login=1`) in `dsb-login-logs.json` with User ID, role badge, local date/time, and summarized device/OS (`summarizeUserAgent()`).
   - Includes **Refresh**, **Logout All Users**, per-row **Logout User**, and **Clear** controls.
3. **Login Creds (`renderAdminCreds()`):**
   - Displays total account and user counts, User IDs, roles, and editable password fields with live server-side updates.
