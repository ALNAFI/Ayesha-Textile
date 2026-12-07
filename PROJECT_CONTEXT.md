# PROJECT_CONTEXT.md — Ayesha Textile

> Written for an AI assistant (or developer) who has never seen this project.
> Based on reading the actual code on branch `main` (last commit `a74fda3`, 2026-11-16).
> Where something could not be confirmed from code, it is marked **Unclear:**.

---

## 1. Project Overview

**What it is:** A private, internal web app (installable PWA) for a textile/clothing wholesale business called **Ayesha Textile** (Bangladesh — amounts are in Taka `৳`, and the UI supports Bengali text).

**The core idea:** The business keeps its customer accounts ("due ledgers") as **Excel files in one Google Drive folder**. This app has **no database**. It reads those Excel files through a Google service account, works out each customer's balance, and shows:

- A dashboard (total amount due, number of customers, recent files, issues)
- A customer list with balances and status (Due / Paid / Advance)
- A customer detail page (transactions, statement you can print as PDF, raw Excel preview, share balance)
- A browser for all Excel files, with a read-only spreadsheet preview
- A **data entry** screen that adds, edits or deletes rows **directly in the Excel file on Drive**

**Who uses it:** Shop staff. There is **one shared login** (username + password from env vars). No per-user accounts.

**Live URL:** **Unclear:** none found. `APP_URL` exists in `.env.example` but is never used in code. Git history ("Netlify to Vercel") and `scripts/stamp-sw.mjs` (reads `VERCEL_DEPLOYMENT_ID`) show it is deployed on **Vercel**, but the domain is not in the repo.

---

## 2. Tech Stack

| Area | What is used | Version (package.json) |
|---|---|---|
| Framework | **Next.js App Router** (v16 — note: `src/proxy.ts` is the new name for middleware) | `next 16.4.6` |
| UI library | React | `19.3.0` |
| Language | TypeScript (strict) | `^5` |
| Node | Node 22 | `engines.node: 22.x` |
| Styling | Tailwind CSS v4 (CSS-first config in `src/app/globals.css`, loaded via `@tailwindcss/turbopack`) | `4.3.3` |
| Class helper | `clsx` + `tailwind-merge` → `cn()` in `src/lib/utils/cn.ts` | |
| Icons | `lucide-react` | `^1.72.0` |
| Animation | `motion` (Framer Motion successor) | `^14.14.0` |
| Theme | `next-themes` (light / dark / system, class-based) | `^0.4.6` |
| Fonts | `next/font/google`: Geist, Geist Mono, Noto Sans Bengali | |
| Excel reading | `xlsx` (SheetJS) — parsing and preview | `^0.18.5` |
| Excel writing | `exceljs` — used for edits because it keeps styles, formulas, merges | `^4.4.0` |
| Google Drive | `googleapis` (Drive v3, service-account JWT) | `^189.0.0` |
| Auth tokens | `jose` (HS256 JWT in an httpOnly cookie) | `^6.2.17` |
| Client storage | `idb-keyval` (IndexedDB) + localStorage | `^6.3.0` |
| Linting | ESLint 9 + `eslint-config-next` (core-web-vitals + typescript) | |

- **Database / ORM:** none. Google Drive Excel files are the only data source. Server caching is in-memory per server instance.
- **State management:** no library. React state + custom hooks (`useSyncedData`, `useFavorites`, `useRecentOpens`) + a React context for search (`SearchProvider`).
- **Third-party services:** Google Drive API only. No payments, email, analytics, or error tracking.

---

## 3. Folder Structure

```
.
├── AGENTS.md                 # Note: "This is NOT the Next.js you know" – read node_modules/next/dist/docs before coding
├── README.md                 # Default create-next-app boilerplate (not project-specific)
├── .env.example              # Env var names (see section 8)
├── next.config.ts            # Security headers, no-store for /api, exceljs as external pkg, Tailwind turbopack loader
├── eslint.config.mjs
├── tsconfig.json             # "@/*" -> "./src/*"   (currently has an uncommitted change narrowing "include" to src/)
├── scripts/
│   └── stamp-sw.mjs          # prebuild: writes a new CACHE_VERSION into public/sw.js
├── public/
│   ├── sw.js                 # Hand-written service worker (offline + caching)
│   └── icons/                # PWA icons
└── src/
    ├── proxy.ts              # Next 16 "proxy" (old middleware): auth gate for pages and /api
    ├── app/
    │   ├── layout.tsx        # Root: fonts, metadata, ThemeProvider, PwaClient
    │   ├── manifest.ts       # PWA manifest
    │   ├── not-found.tsx
    │   ├── globals.css       # Tailwind v4 theme tokens (light/dark), print styles, animations
    │   ├── login/page.tsx    # Public sign-in page
    │   ├── logout/route.ts   # GET: emergency sign-out that wipes SW, caches, IndexedDB, storage
    │   ├── (app)/            # Route group for all signed-in pages (wrapped in AppShell)
    │   │   ├── layout.tsx, loading.tsx
    │   │   ├── page.tsx                 # Dashboard  "/"
    │   │   ├── customers/page.tsx       # "/customers"
    │   │   ├── customers/[id]/page.tsx  # "/customers/:driveFileId"
    │   │   ├── files/page.tsx           # "/files"
    │   │   ├── files/[id]/page.tsx      # "/files/:driveFileId"
    │   │   ├── data/page.tsx            # "/data"  (pick a file to edit)
    │   │   ├── data/[id]/page.tsx       # "/data/:driveFileId"  (add/edit/delete rows)
    │   │   ├── favorites/page.tsx       # "/favorites"
    │   │   └── settings/page.tsx        # "/settings"
    │   └── api/              # Route handlers (section 6)
    ├── components/
    │   ├── auth/             # LoginForm, LoginPanel, LoginVisual, LogoutButton
    │   ├── layout/           # AppShell, Sidebar, Header, MobileNav, PageTransition
    │   ├── dashboard/        # DashboardView, StatCards, RecentFiles, RecentSearches, FavoriteCustomers, IssuesBox, FavoritesView, skeleton
    │   ├── customers/        # CustomersView (+ desktop table / mobile cards), CustomerDetailView, transactions, statement (print), Excel preview, badges
    │   │   └── detail/       # Detail page sub-parts: avatar, action bar, balance card, file info, stat tile
    │   ├── files/            # FilesView (+ table / cards), FilePreviewView
    │   ├── data/             # DataView (file picker), DataEntryView (row editor)
    │   ├── preview/          # SpreadsheetPreview (grid with merged cells)
    │   ├── search/           # GlobalSearch (Ctrl/Cmd+K palette), SearchProvider
    │   ├── settings/         # SettingsView
    │   ├── shared/           # ThemeProvider/Toggle, FavoriteToggle, SyncStatusBanner, RecordRecentOpen, BrandMark, PagePlaceholder (unused)
    │   ├── pwa/              # PwaClient: registers SW, offline banner, auto-logout on 401
    │   └── ui/               # rubber-segment.tsx: animated segmented control
    ├── config/               # site.ts (name/description), navigation.ts (nav items)
    ├── hooks/                # use-synced-data.ts, use-favorites.ts, use-recent-opens.ts
    ├── lib/
    │   ├── auth/             # JWT, session cookie, password check, login throttle, server actions, API guard
    │   ├── drive/            # Google Drive client, folder listing, download, write/upload, signature
    │   ├── excel/            # Ledger types + balance rules, SheetJS parser, preview extraction
    │   ├── data-entry/       # ExcelJS row add/update/delete, shared types, client optimistic updates
    │   ├── customers/        # List snapshot, detail snapshot, status, sort, search
    │   ├── dashboard/        # Filename classification, dashboard snapshot, formatters
    │   ├── files/            # File list snapshot, preview snapshot, sort, search
    │   ├── favorites/        # getFavoriteCatalog (unused)
    │   ├── settings/         # Drive health check + hard refresh
    │   ├── search/rank.ts    # Fuzzy search ranking (Levenshtein)
    │   ├── client-cache.ts   # IndexedDB + localStorage + memory cache for synced data
    │   ├── page-cache.ts     # Asks the SW to clear cached pages
    │   └── utils/            # cn()
    ├── types/index.ts        # Old shared types (not imported anywhere)
    └── data/                 # Empty (.gitkeep)
```

---

## 4. Features (what currently works)

### Navigation
Defined in `src/config/navigation.ts`. Desktop: collapsible sidebar (state saved in localStorage `ayesha-sidebar-collapsed`). Mobile: bottom nav (Settings is desktop-sidebar/header only — `mobile: false`).

### Pages

| Route | What it does | Main files |
|---|---|---|
| `/login` | Username + password form. Redirects to `?next=` path after login. Not indexed by search engines. | `app/login/page.tsx`, `components/auth/LoginForm.tsx`, `lib/auth/actions.ts` |
| `/` Dashboard | Stat cards (Total Due, number of customers, other files), 5 most recently modified files, "recently opened" (localStorage), favorite customers, an Issues box (Drive unavailable / offline / partial sync / ledgers with unreliable balance, with links). Refresh button. | `components/dashboard/*`, data via `useSyncedData("dashboard")` |
| `/customers` | Customer list with search (name/location), status filter (All / Due / Paid), sort (name, due high/low, newest/oldest), favorite star, "outdated" flag (file not modified in 90 days). Desktop table + mobile cards. | `components/customers/CustomersView.tsx` + tables/cards, `lib/customers/*` |
| `/customers/[id]` | One customer: balance, opening balance, totals, transactions table (searchable), tab with raw Excel preview, actions: Favorite, Refresh, Share (Web Share API or copy text for WhatsApp), PDF (browser print of a statement layout), copy balance. Records "recently opened". | `components/customers/CustomerDetailView.tsx`, `CustomerStatement.tsx`, `CustomerTransactions.tsx`, `lib/customers/detail.ts` |
| `/files` | All Excel files in the Drive folder, filter (all / customer / other), search, sort, outdated flag. Customer files link to `/customers/[id]`, others to `/files/[id]`. | `components/files/FilesView.tsx`, `lib/files/list.ts` |
| `/files/[id]` | Read-only spreadsheet preview of a non-customer file (all sheets, merged cells, capped at 1500 rows × 40 cols). Redirects to `/customers/[id]` if it is a customer file. | `components/files/FilePreviewView.tsx`, `components/preview/SpreadsheetPreview.tsx`, `lib/files/preview.ts` |
| `/data` | Pick any Excel file to edit. | `components/data/DataView.tsx` |
| `/data/[id]` | **Edit the Excel file on Drive.** Ledger files get a fixed form (Date, Description, File No, Debit, Credit) and auto running balance. Other files get one text field per header column. Shows the last 5 rows; click a row to edit or delete it. Changes show instantly (optimistic) and are sent to the server one at a time in a queue; on error, the screen reloads from Drive. Warns before closing the tab while saving. Only `.xlsx` can be edited. | `components/data/DataEntryView.tsx`, `lib/data-entry/*`, `app/api/data/[id]/route.ts` |
| `/favorites` | Customers starred in this browser (localStorage, max 50), with balance/status from cached data. | `components/dashboard/FavoritesView.tsx`, `hooks/use-favorites.ts` |
| `/settings` | Theme (System/Light/Dark), Google Drive connection status + "check connection", "Full resync" (clears all server caches and re-downloads every file), Sign out, app version. | `components/settings/SettingsView.tsx`, `lib/settings/drive-health.ts` |
| `/logout` (GET) | Emergency reset page: signs out and deletes service workers, Cache Storage, IndexedDB, local/session storage. | `app/logout/route.ts` |
| Global search | `Ctrl/Cmd + K` command palette over all files (customers + others), fuzzy ranking, keyboard navigation. | `components/search/*`, `lib/search/rank.ts` |
| PWA / offline | Installable app; offline banner; pages and static assets cached by `public/sw.js`; customer data kept in IndexedDB so the dashboard and customer list work offline. On a new deploy, open windows reload automatically. | `public/sw.js`, `components/pwa/PwaClient.tsx`, `lib/client-cache.ts` |

### Business rules (important)

- **Which file is a "customer"?** Decided by **file name only**: `Name - Location.xlsx` (exactly one `" - "` separator). See `lib/dashboard/classify.ts`. Everything else is an "Other file".
- **Which file is a "ledger"?** Decided separately by **header detection** in `lib/excel/parser.ts` (`detectLedgerHeaders`): within the first 8 rows, a row containing Date, Description, Debit, Credit and Balance columns (File No optional). It accepts misspellings and Bengali (e.g. "Discriptio", "Cradit", "Dabit", "তারিখ", "জের").
- **Balance rule** (`lib/excel/ledger.ts`): `balance = previous + credit − debit`. Credit = goods given (increases due), Debit = payment (decreases due). A row starting with "Sabek / সাবেক / opening / forward / prev", or a balance-only row before any movement, is the opening balance. Total/subtotal rows ("Total", "মোট") are skipped.
- **Reliability check:** if the sheet's written Balance column differs from the calculated balance by more than 1, the ledger is marked `balanceReliable: false`, its balance shows as "Unavailable", and it is left out of Total Due.
- **Status:** balance > 0 → "Due" (outstanding), 0 → "Paid" (settled), < 0 → "Advance". Negative balances count as 0 in the dashboard Total Due.
- **Outdated:** file not modified for 90 days.

### User roles

There is **only one role**: the shared staff account. Anyone signed in can view everything **and** edit any `.xlsx` file in the Drive folder. No admin/viewer split.

---

## 5. Data Model

There is **no database**. Data comes from Excel files in one Google Drive folder. Below are the in-app TypeScript shapes.

### Source: Google Drive folder
- All non-trashed files directly inside `GOOGLE_DRIVE_FOLDER_ID` (no sub-folders) whose name ends `.xlsx`/`.xls` or has an Excel MIME type.
- Identity of a customer/file = **Drive file id** (used in URLs).

### Parsed workbook (`src/lib/excel/ledger.ts`)

**`LedgerEntry`**
| Field | Type | Notes |
|---|---|---|
| id | string | `${fileId}-row-${rowIndex}` |
| date | string | `DD/MM/YYYY` |
| description | string | |
| fileNo | string | "File No" column (invoice/memo no.) |
| debit | number | payment, lowers due |
| credit | number | sale, raises due |
| balance | number? | running balance |

**`CustomerLedger`** (`isDueFile: true`): id, fileName, customerName, shopName, location, phone, fileNo, lastModified, fileSize, sheetCount, initialBalance, entries: `LedgerEntry[]`, totalDebit, totalCredit, outstandingBalance, balanceReliable?.
- Note: `phone` is hard-coded `"+880 1712-000000"`, `shopName` is `"<name> & Bastra Bitan"`, `fileNo` is a fake hash `AT-LDG-xxx`. These are leftovers from a legacy version; **not shown in the UI**.

**`GeneralExcelFile`** (`isDueFile: false`): id, fileName, category (always `"catalog"`), description, lastModified, fileSize, sheetCount, sheets: `{ sheetName, headers[], rows[][] }[]`.

### API snapshot types (what the UI receives)

| Type | File | Key fields |
|---|---|---|
| `DashboardSnapshot` | `lib/dashboard/types.ts` | available, status (`ready`/`not_configured`/`error`), message, refreshedAt(Iso), stats {totalOutstanding, totalCustomers, otherFiles, outstandingIncomplete, incompleteCustomerCount}, recentFiles[], searchItems[] (`DashboardFileItem`) |
| `DashboardFileItem` | same | id, fileName, kind (`customer`/`other`), customerName?, location?, lastModified, modifiedAt, href, outstandingBalance?, balanceAvailable |
| `CustomerListSnapshot` | `lib/customers/types.ts` | available, status, message, totalCount, statusCounts {all, outstanding, settled, advance, unavailable}, items: `CustomerListItem[]` (id, fileName, customerName, location, lastModified, modifiedAt, href, outdated, balance, balanceAvailable, status) |
| `CustomerDetailSnapshot` | `lib/customers/detail-types.ts` | status (`ready`/`not_configured`/`missing`/`error`), customerName, location, balance, financialStatus, openingBalance, totalCredit, totalDebit, transactions[], sheets (preview) |
| `FileListSnapshot` | `lib/files/types.ts` | totalCount, customerCount, otherCount, items: `FileListItem[]` |
| `FilePreviewSnapshot` | `lib/files/preview-types.ts` | fileName, extension, kind, size, sheets: `PreviewSheet[]` |
| `PreviewSheet` / `PreviewMerge` | `lib/excel/preview-types.ts` | rows of display strings, merged ranges |
| `EntrySchema`, `EntryAppendResult`, bodies | `lib/data-entry/types.ts` | mode (`ledger`/`general`), sheetName, fields[], currentBalance, nextRow, tail (last 5 rows), modifiedTime |
| `DriveHealth` | `lib/settings/types.ts` | status (`connected`/`disconnected`/`error`), message, fileCount, lastSyncedAt |

### Browser-side storage
| Key | Where | Content |
|---|---|---|
| `ayesha-cache` DB, store `kv`: keys `dashboard`, `customers`, `last-partial-at` | IndexedDB (mirrored into localStorage `ayesha-cache:*` and memory) | `{ v: 1, data: <snapshot>, sig: <drive signature or "" if partial> }` |
| `ayesha-favorite-customers` | localStorage | `FavoriteCustomer[]` (max 50) |
| `ayesha-recent-opens` | localStorage | `RecentOpenItem[]` (max 5) |
| `ayesha-sidebar-collapsed` | localStorage | `"true"/"false"` |
| `ayesha-static-<ver>`, `ayesha-pages-<ver>` | Cache Storage (SW) | static assets and page HTML |

Favorites and recent items are **per browser**, not synced between devices.

---

## 6. API / Backend

All route handlers use `runtime = "nodejs"`, `dynamic = "force-dynamic"`, mostly `maxDuration = 60`, and return `Cache-Control: private, no-store`. All `/api/*` routes need a valid session (checked twice: in `src/proxy.ts` and with `requireApiSession()` inside each handler), except `/api/auth/logout`, which needs no session to work but is still behind the proxy check.

| Method | Path | What it does | Used by UI? |
|---|---|---|---|
| POST | `/api/auth/logout` | Clears the session cookie. Plain route (not a server action) so old cached pages can still log out. | Yes (`LogoutButton`) |
| GET | `/api/drive-signature` | Lists the folder and returns `{ signature, count }` — a 16-char SHA-1 of all Excel `id:modifiedTime` pairs. Cheap "has anything changed?" check. | Yes (`useSyncedData`) |
| POST | `/api/sync` | Downloads/parses changed files (reuses parsed copies when `modifiedTime` unchanged) and returns `{ signature, complete, failedFiles, dashboard, customers }`. | Yes (main data load) |
| GET / POST | `/api/dashboard` | Dashboard snapshot (POST = force refresh). | **No** — client uses `/api/sync` instead |
| GET / POST | `/api/customers` | Customer list snapshot (POST = force refresh). | **No** |
| GET / POST | `/api/customers/[id]` | Customer detail (downloads that one file). POST clears its cache first. | Yes (detail Refresh) |
| GET / POST | `/api/files` | File list (metadata only, no parsing). POST = force refresh. | Yes (Files, Data pages) |
| GET / POST | `/api/files/[id]` | Spreadsheet preview for one file. POST clears cache. | Yes |
| GET | `/api/data/[id]` | Opens the `.xlsx` for editing and returns `EntrySchema` (form fields + last 5 rows). | Yes |
| POST | `/api/data/[id]` | Append a row. Body `{ values, expectedModifiedTime }`. | Yes |
| PATCH | `/api/data/[id]` | Update a row. Body `{ rowNumber, values, expectedModifiedTime }`. | Yes |
| DELETE | `/api/data/[id]` | Delete a row (rows below move up; balances recalculated). Body `{ rowNumber, expectedModifiedTime }`. | Yes |
| GET / POST | `/api/settings/drive` | Drive health (POST = re-list). | Yes |
| POST | `/api/settings/refresh` | Clears **all** server caches (parsed workbooks, listings, details, previews), then checks health. | Yes (Full resync) |

**Server action:** `loginAction` (and an unused-by-UI `logoutAction`) in `src/lib/auth/actions.ts`.

**Write safety for `/api/data/[id]`** (`src/lib/drive/write.ts`, `src/lib/data-entry/workbook.ts`):
- Requires `Content-Type: application/json` (blocks simple cross-site form posts).
- File id must match `^[a-zA-Z0-9_-]+$`; file must be inside the configured folder, not trashed, named `.xlsx`, and editable.
- Per-file in-memory queue (`runExclusive`) so two saves on the same server instance don't overlap.
- Optimistic concurrency: rejects with **409** if the file's `modifiedTime` differs from what the client saw, and checks again just before upload.
- Refuses to append if a "Total" or note row sits below the last data row (409).
- After a write, clears server caches for lists, details and previews.
- Uses ExcelJS to keep styles/formulas; copies the previous row's look; keeps balance as a formula if the sheet used formulas.

**Server caching** (all in memory, per server instance, lost on cold start):
| Cache | File | TTL |
|---|---|---|
| Folder listing (shared by all callers, de-duplicated in-flight) | `lib/drive/folder-list.ts` | 5 min |
| Whole workspace bundle | `lib/drive/service.ts` (`memoryCache`) | 5 min |
| Parsed workbook per file id (re-used while `modifiedTime` unchanged) | `lib/drive/service.ts` (`parsedById`) | until changed / full resync |
| Metadata list | `lib/drive/list.ts` | until invalidated |
| Customer detail / file preview per id | `lib/customers/detail.ts`, `lib/files/preview.ts` | 5 min |

Drive calls: 15 s timeout, one retry (`withDriveRetry`), download concurrency 8.

---

## 7. Authentication & Authorization

**Login flow**
1. `/login` form → server action `loginAction` (`src/lib/auth/actions.ts`).
2. Input checks: both fields required; username ≤ 128, password ≤ 256 chars.
3. Throttle (`src/lib/auth/throttle.ts`): per IP (first `x-forwarded-for` value, else `x-real-ip`), 8 failures in 15 min → locked 15 min. **In-memory per server instance** (the code comment admits this is not shared across Vercel instances).
4. `verifyCredentials` (`src/lib/auth/password.ts`): compares username with `APP_USERNAME` (timing-safe). Password: if `APP_PASSWORD_HASH` is set, verifies scrypt hash (`scrypt$N$r$p$saltHex$hashHex`); else compares to plain `APP_PASSWORD` (timing-safe).
5. On success: `createSession` signs an **HS256 JWT** with `SESSION_SECRET` (`jose`), claims `{ username, displayName: "Ayesha Textile Staff" }`, 7-day expiry, stored in cookie **`ayesha_session`** (`httpOnly`, `sameSite=lax`, `secure` in production, `path=/`, maxAge 7 days). Then redirects to sanitized `next`.

**Session checks**
- `src/proxy.ts` runs on every request (except `_next/static`, `_next/image`). Public: `/login`, `/sw.js`, manifest, icons, images, static file extensions. Everything else (including all `/api/*`) needs a valid JWT. Pages redirect to `/login?next=…`; APIs return 401 JSON. A signed-in user visiting `/login` is redirected away.
- Each API handler also calls `requireApiSession()` (`src/lib/auth/api.ts`).
- On the client, `PwaClient` wraps `window.fetch`: any 401 from `/api/*` clears cached pages and does a full reload to `/login`.
- `sanitizeRedirectPath` (`src/lib/auth/redirect.ts`) blocks open redirects (`//`, backslashes, non-`/` paths, `/login`).
- In production, `SESSION_SECRET` must be ≥ 32 chars or every token check throws (treated as logged out).

**Logout:** `LogoutButton` → `POST /api/auth/logout`, then clears IndexedDB/localStorage cache and SW page cache, then full reload to `/login`. `/logout` (GET) is a "nuclear" reset for stuck devices.

**Authorization / roles:** None. Any valid session can read and write everything. Sessions are stateless JWTs — there is no way to revoke one except changing `SESSION_SECRET` (which logs everyone out).

**Google Drive auth:** service account via JWT. Reads use scope `drive.readonly`; writes (`lib/drive/write.ts` only) use full `drive` scope. The Drive folder must be shared with the service account as **Editor** for data entry to work (Viewer is enough for read-only).

---

## 8. Environment Variables

All are server-only (none use `NEXT_PUBLIC_`). Values are **not** listed here.

| Name | Required | Used for |
|---|---|---|
| `APP_USERNAME` | Yes | The single shared login username |
| `APP_PASSWORD` | One of these two | Plain-text shared password (fallback) |
| `APP_PASSWORD_HASH` | One of these two (preferred) | scrypt hash of the password; generate with `hashPassword()` from `src/lib/auth/password.ts` |
| `SESSION_SECRET` | Yes | HMAC key for session JWTs (≥ 32 chars in production) |
| `GOOGLE_DRIVE_FOLDER_ID` | Yes | Drive folder id **or** full folder URL (id is extracted) |
| `GOOGLE_CLIENT_EMAIL` | Yes* | Service account email |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | Alt. | Fallback name for the email (read in `lib/drive/service.ts`, not in `.env.example`) |
| `GOOGLE_PRIVATE_KEY` | Yes* | Service account PEM private key (`\n` escapes are handled; detects if a key *id* was pasted by mistake) |
| `GOOGLE_SERVICE_ACCOUNT_KEY` | Alt. | Whole service-account JSON instead of email + key |
| `APP_URL` | Optional | Listed in `.env.example` but **not used anywhere in code** |
| `VERCEL_DEPLOYMENT_ID` | Auto (Vercel) | Used by `scripts/stamp-sw.mjs` as the SW cache version |
| `NODE_ENV` | Auto | Secure cookie, SW registration only in production, secret length check |

\* Either `GOOGLE_CLIENT_EMAIL` + `GOOGLE_PRIVATE_KEY`, or `GOOGLE_SERVICE_ACCOUNT_KEY`.

---

## 9. Deployment & Scripts

**Hosting:** Vercel (from commit "Netlify to Vercel", `VERCEL_DEPLOYMENT_ID` usage, comments in `throttle.ts`). No `vercel.json`, no Dockerfile, no CI config in the repo. `.vercel` is git-ignored.

**npm scripts** (`package.json`)
| Script | What it does |
|---|---|
| `npm run dev` | `next dev` (Turbopack). Service worker is **not** registered in dev. |
| `npm run build` | First runs `prebuild` → `node scripts/stamp-sw.mjs` (rewrites `CACHE_VERSION` in `public/sw.js`), then `next build`. |
| `npm start` | `next start` (production server) |
| `npm run lint` | `eslint` |

There is **no test script**.

**Run locally**
1. Node 22, then `npm install`.
2. `cp .env.example .env` and fill in the values (section 8). Share the Drive folder with the service account email (Editor if you want data entry).
3. `npm run dev` → http://localhost:3000 → sign in with `APP_USERNAME` / password.
4. Without Drive credentials the app still runs; pages show "not configured" messages.

**Note:** `npm run build` modifies the tracked file `public/sw.js` every time, so a local build leaves a git change.

**Security headers** (`next.config.ts`): `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options: DENY`, `Permissions-Policy`, `X-DNS-Prefetch-Control`. `/api/*` → `private, no-store`. `/sw.js` → `max-age=0, must-revalidate`. No Content-Security-Policy.

---

## 10. Code Conventions

- **Files:** components in `PascalCase.tsx` (one main export, named export, no default export — except Next pages/layouts which use default export). Hooks/libs in `kebab-case.ts` (`use-synced-data.ts`). Exception: `components/ui/rubber-segment.tsx`.
- **Imports:** always via the `@/` alias.
- **Server vs client:** server-only modules start with `import "server-only"`. Client components start with `"use client"`. Shared types live in separate `*-types.ts` / `types.ts` files so client code can import them without pulling server code.
- **Page pattern:** `app/(app)/x/page.tsx` is a thin server component that sets `metadata`, `dynamic = "force-dynamic"`, optionally loads an initial snapshot on the server, then renders a client `XView` component that owns state and refresh.
- **Data fetching — two styles:**
  1. **Synced data** (dashboard, customers, favorites, search): `useSyncedData(key)` reads IndexedDB/localStorage first (instant paint), then checks `/api/drive-signature`; only if the signature changed does it `POST /api/sync`. Uses Web Locks + BroadcastChannel so only one tab syncs; 10 s refresh cooldown; 5 min cool-down after a partial sync. Re-checks when the tab becomes visible.
  2. **Server-rendered + manual refresh** (files, file preview, customer detail, data, settings): the page passes `initialData`; the client calls `fetch(…, { method: "POST" })` to refresh.
- **"Snapshot" objects:** every read API returns a snapshot with `available`, `status`, `message` instead of throwing. Errors become user-readable messages.
- **Error handling:** server code catches Drive errors and returns friendly text; write path uses custom error classes with HTTP status (`EntryInputError`, `DriveWriteError`) mapped in a `fail()` helper. Client refreshes often ignore non-OK responses silently.
- **Logging:** `console.log/warn/error` with prefixes like `[DriveService]`, `[drive]`, `[data-entry]`. Emails and folder ids are masked in logs.
- **Styling:** Tailwind utility classes with CSS-variable tokens (`bg-surface`, `text-muted`, `border-border`, `rounded-[var(--radius-md)]`, `duration-[var(--motion-fast)]`). Responsive: desktop tables + mobile cards as separate components. Print styles for the customer statement.
- **Comments:** short, plain-English "why" comments. Several modules say "Preserved from legacy Ayesha Textile …" (ported from an older app).
- **Text tone:** UI copy is simple English aimed at shop staff ("Pick a row first.", "Reload the page and try again.").

---

## 11. Current Status & Gaps

### TODO / FIXME
- No `TODO`, `FIXME`, `HACK` or `XXX` comments found in `src/`, `scripts/` or `public/sw.js`.
- Two `eslint-disable` lines: `src/components/pwa/PwaClient.tsx:97`, `src/components/ui/rubber-segment.tsx:200`.
- Comment in `src/proxy.ts`: "Public health-style endpoints can be added later".

### Incomplete / dead code
- `src/lib/favorites/catalog.ts` → `getFavoriteCatalog()` is never used (FavoritesView uses the synced `customers` cache instead).
- `src/components/shared/PagePlaceholder.tsx` — unused.
- `src/types/index.ts` — not imported anywhere (old types: `PageId`, `UserSession`, `SyncState`, `DriveStatus`).
- `GET/POST /api/dashboard` and `/api/customers` — not called by the UI. `useSyncedData(key, path)` ignores `path` (`void path;`).
- `getDriveFiles`, `getDriveFileById` in `lib/drive/service.ts`, `requireSession`, `logoutAction` — unused.
- Parser fills fake `phone`, `shopName`, `fileNo` fields (legacy placeholders).
- `GeneralExcelFile.category` is always `"catalog"` — the other categories are never detected.
- `APP_URL` env var is unused. `.env.example`/`password.ts` mention a `node -e` helper for hashing that is not actually documented.
- `README.md` is the default create-next-app text.
- Customers page has **no "Advance" filter** even though the status exists and is counted.
- `.xls` files are listed and previewed but **cannot be edited** (only `.xlsx`).

### Possible bugs
- **Two different "is this a customer?" rules.** Filename (`Name - Location`) decides customer vs other; headers decide ledger vs not. A correctly formatted ledger with a different file name (e.g. `Rahim-Dhaka.xlsx`, or a name with two `" - "`) is treated as an "Other file" and is left out of Total Due. A file named `X - Y` without ledger headers shows as a customer with "Balance Unavailable".
- **Header scan differs between read and write.** Parser (SheetJS) looks at the first 8 *non-blank* rows; the editor (ExcelJS) looks at the first 12 rows. A sheet could be a ledger in one and "general" in the other.
- **Delete row** (`deleteRowFromWorkbook`) copies values/styles up and splices the last row. It does not update merged cells, formulas in other columns that reference moved rows, or conditional formatting — could corrupt complex sheets.
- **Race across serverless instances:** `runExclusive` is per instance. The `modifiedTime` re-check before upload narrows but does not close the window (Drive upload is not conditional), so two near-simultaneous saves on different instances could overwrite each other.
- **Queued edits and row numbers:** handled — `applyOptimistic` (`lib/data-entry/optimistic.ts`) renumbers rows below a deleted row on screen, and the queue sends ops in order, so later ops use the same row numbers the server will have. It relies on nobody else editing the file meanwhile (the 409 `modifiedTime` check covers that).
- `public/sw.js` header comment says navigation timeout is 3 s; code uses `NAV_TIMEOUT_MS = 6000`.
- Client refresh handlers (`CustomerDetailView.refresh`, `DataView.refresh`, `FilesView`, `FilePreviewView`) silently do nothing on a failed request — the user gets no error message.
- Settings "Full resync" re-downloads and parses every file inside one request with `maxDuration = 60`; a large folder may time out.

### Security notes
- Single shared password; no per-user identity, so the `[data-entry] … by <username>` log always shows the same user. No audit trail besides server logs.
- Every signed-in user can edit/delete rows in any `.xlsx` in the folder. No undo except Google Drive version history.
- Stateless JWT (7 days) — cannot revoke one session; changing the password does not log out existing sessions.
- Login throttle is in memory, per instance — weak on Vercel.
- Drive error messages include the **full service account email** (`lib/drive/service.ts`, 404/403 messages), which reaches the UI via snapshot `message`. Low risk (signed-in users only) but inconsistent with masking elsewhere.
- No Content-Security-Policy header.
- Service worker caches authenticated **page HTML** (including server-rendered customer detail data) in Cache Storage on the device. It is cleared on logout, but stays on the device if the user never logs out.
- Write client uses the full `drive` scope; limited in code to files inside the folder, but the key itself can do more.

### Performance
- Every cold start re-downloads and re-parses all Excel files (in-memory caches only). Fine for tens of files; slow for hundreds.
- Spreadsheet preview capped at 1500 rows × 40 columns.
- `localStorage` mirror of the cache is skipped above ~3.5 MB.

### Missing things
- **No tests** at all (no test runner, no CI).
- No input schema library (manual validation only).
- No `error.tsx` error boundaries (only `not-found.tsx` and `loading.tsx`).
- No monitoring / error tracking.
- Accessibility: many `aria-label`s and `role="status"` are present, but no formal audit. **Unclear** how keyboard focus is handled in the search dialog beyond arrow keys/Enter/Escape.
- SEO: not needed (private app); login page is `noindex`. Other pages have no `robots` meta, but they are behind auth.
- No user-facing way to create a new customer file — must be done in Google Drive.

---

## 12. Suggestions

1. **Unify customer detection.** Use one rule (e.g. "has ledger headers" OR "Name - Location") in one function, and show files that fail one of the checks in the Issues box so staff can rename/fix them.
2. **Add tests for the money logic first.** `lib/excel/parser.ts` (header detection, opening balance, reliability check), `lib/data-entry/workbook.ts` (append/update/delete with formulas), and `lib/data-entry/optimistic.ts`. Use small sample `.xlsx` fixtures. This is where a bug costs real money.
3. **Per-user accounts + audit log.** Even a small list of users (env or a tiny DB like Vercel Postgres/KV) with roles "viewer" and "editor", and a log of who added/changed/deleted which row.
4. **Shared rate limit + session revocation.** Move the login throttle to Vercel KV/Upstash; add a session version number so a password change logs everyone out.
5. **Show errors on failed refreshes** in the client views, and add `error.tsx` boundaries for the `(app)` route group.
6. **Clean up dead code:** `getFavoriteCatalog`, `PagePlaceholder`, `src/types/index.ts`, unused API routes (or use them), fake ledger fields, unused `APP_URL`; replace README with real setup docs.
7. **Customer features:** "Advance" filter tab, aging report (how long each due has been unpaid), payment reminders via WhatsApp share link with the amount, date-range filter on statements.
8. **Create a new customer** from the app (copy a template ledger into the Drive folder with the right file name).
9. **Persist parsed data across cold starts** (e.g. Vercel KV / Blob keyed by file id + modifiedTime) so the first load after a deploy is fast and Full resync cannot time out.
10. **Safer deletes:** soft-delete (mark the row) or require typing to confirm, and add a link to the file's Drive version history after each write. Consider `.xls` → `.xlsx` conversion guidance in the UI.
