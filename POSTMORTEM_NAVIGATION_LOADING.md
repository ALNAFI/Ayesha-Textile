# Postmortem: every navigation shows the loading skeleton

**Reported on the live app:** Dashboard → Customer → Dashboard → same Customer shows the loading skeleton every time, even with no edits in between. Expected: a page already visited appears instantly, then refreshes quietly in the background.

**Status:** root cause found (this document), fix in "Claude Dev 2" (see "Fix" below).

---

## 1. Summary

Every click asks the server for the new page, and the app shows a loading screen until the server answers. The browser never reuses a page it has already shown. That is Next.js 16's default for dynamic pages (`staleTimes.dynamic = 0`), and every page in this app is dynamic. On the customer page the server answer also waits on Google Drive. The browser-side IndexedDB cache cannot help: it is only read by components that mount *after* the server answer arrives.

---

## 2. Exact cause

### 2.1 Next 16 client cache does not keep dynamic pages (`staleTimes.dynamic = 0`)

From `node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/staleTimes.md`:

- `dynamic`: "used when the page is neither statically generated nor fully prefetched … **Default: 0 seconds (not cached)**" (changed from 30 s to 0 s in v15).
- From the glossary (`04-glossary.md`, "Client Cache"): "Pages are not cached by default but are reused during browser back/forward navigation."

So a page is reused only on the browser **Back/Forward** buttons. Clicking a sidebar link, a mobile-nav link, a customer row (`router.push` in `src/components/customers/CustomersDesktopTable.tsx`) or a search result (`src/components/search/GlobalSearch.tsx`) **always** asks the server for the page again, even for a page shown a few seconds earlier. `next.config.ts` did not set `experimental.staleTimes`.

### 2.2 Every page is dynamic: `dynamic = "force-dynamic"`

- `src/app/(app)/layout.tsx` exports `dynamic = "force-dynamic"`, and so do the pages (`page.tsx` under `/`, `/customers`, `/customers/[id]`, `/files`, `/files/[id]`, `/data`, `/data/[id]`, `/settings`).
- Each page is therefore rendered per request and falls under the `dynamic` stale time of 0 s above.
- Pages are dynamic anyway: the auth cookie is checked in `src/proxy.ts`, and some pages read Google Drive while rendering. `force-dynamic` is not the bug on its own. Combined with `staleTimes.dynamic = 0`, though, nothing is ever reused.

### 2.3 `loading.tsx` is what the user sees while waiting

- `src/app/(app)/loading.tsx` ("Loading…") wraps every page in the `(app)` group in a Suspense boundary.
- `src/app/(app)/customers/[id]/loading.tsx` and `src/app/(app)/files/[id]/loading.tsx` are the grey skeletons.
- Per `loading.md`, the loading UI is prefetched and shown **immediately** on navigation, then replaced when the page's RSC payload arrives. With 2.1, that payload is fetched on every click, so the skeleton appears on every click, for as long as the server takes.
- `Link` prefetch on a dynamic page only prefetches down to the loading boundary, not the page data, so prefetching does not remove the skeleton.

### 2.4 Google Drive calls during the page render

Some pages call Google Drive inside the server component, before any HTML or RSC is sent, so the skeleton stays up for that whole time:

| Page | Drive work during render |
|---|---|
| `/customers/[id]` | `getCustomerDetail()` (`src/lib/customers/detail.ts`), called by both `generateMetadata` and the page (deduplicated by React `cache`) |
| `/files` | `getFilesListSnapshot()` → folder listing (cached 5 min per server instance) |
| `/files/[id]` | `getFilesListSnapshot()` (in `generateMetadata` and the page) + `getFilePreview()` (download + preview build, cached 5 min) |
| `/data` | `getFilesListSnapshot()` |
| `/settings` | `getDriveHealth()` → folder listing (cached 5 min) |

### 2.5 Claude Dev 1 fix 6 made the customer page slower to open

- Fix 6 made `getCustomerDetail()` always call Drive `files.get` (metadata) to compare `modifiedTime`, so a change made directly in Excel is never hidden.
- Before, a repeat visit within 5 minutes made **zero** Drive calls. Now **every** open of a customer page waits for one Drive round trip (about 100–400 ms from the function region to Google), and longer on a cold server (Google token, then the call).
- That check runs **before** the page can render, so it adds to the skeleton time on every visit. It belongs in the background.

---

## 3. What blocks each page on navigation (before the fix)

All times are estimates from the code paths, not measurements. "RSC" means the request for the page's server payload, about 280–320 ms as observed (see section 5). "Cold" means a new server instance: Google token plus folder listing or download from scratch.

| Page | Blocks rendering | Typical wait | Worst case |
|---|---|---|---|
| `/` Dashboard | RSC request only (no Drive). Then data comes from the client cache. | ~0.3 s | cold function start, 1–3 s |
| `/customers` | Same as `/` | ~0.3 s | 1–3 s |
| `/customers/[id]` | RSC + **Drive metadata call** every time + download/parse if changed | 0.5–0.8 s | changed file or cold: 1.5–4 s |
| `/files` | RSC + folder listing if the server's 5-min listing is stale | 0.3 s (warm) | ~1–2 s (list) / cold 2–4 s |
| `/files/[id]` | RSC + listing + preview download and build (5-min server cache) | 0.3 s (warm) | 1–4 s (large sheet, cold) |
| `/data` | RSC + listing (as `/files`) | 0.3 s | 1–2 s |
| `/data/[id]` | RSC (fast), then **its own spinner** while `GET /api/data/[id]` downloads and opens the workbook (never cached) | 0.3 s + 0.6–2 s | 3–5 s |
| `/favorites` | RSC only (no Drive) | ~0.3 s | 1–3 s |
| `/settings` | RSC + listing if stale | 0.3 s | 1–2 s |

Even the pages with no Drive work show the skeleton for one full RSC round trip on every click.

---

## 4. Why the IndexedDB cache does not prevent the skeleton

- `useSyncedData` (`src/hooks/use-synced-data.ts`) reads the saved dashboard and customer data synchronously from memory (`cachePeek` in `src/lib/client-cache.ts`). That part works: once `DashboardView` mounts, data shows without its own skeleton.
- But the skeleton the user sees is **not** `DashboardSkeleton`. It is the route-level `loading.tsx`, shown by the Next router **before** the page's client components exist. Those components (and the cache read inside them) only mount **after** the RSC payload for the page arrives.
- So the client cache can only help after the wait that causes the problem.
- The customer page does not use the client cache at all. Its data (`initialData`) comes from the server render, so nothing on the device can show it early.

---

## 5. Why a tiny RSC request still takes ~280–320 ms, and is it bom1?

A navigation RSC request for `/` does almost no work on the server (no Drive call), so its time is mostly network plus platform overhead:

1. Browser (Bangladesh) → nearest Vercel edge.
2. `src/proxy.ts` (Next 16 "proxy", formerly middleware) runs on every request, including RSC fetches, and verifies the session JWT. **Unclear:** whether Vercel runs the proxy at the edge or in the function region in this Next version; either way it is a separate step before the page function.
3. Page function in the **function region** renders the `(app)` page segment.
4. Response back the same way.

- From Dhaka, a function in **bom1** (Mumbai) should answer a tiny request in about **80–150 ms**.
- A function in **iad1** (Washington, the Vercel default) needs about **250–330 ms**, because one round trip Dhaka ↔ US East is ~220–280 ms on its own.
- **The observed 280–320 ms matches iad1, not bom1.**

**Could not confirm from here:** requests to `https://ayesha-textile.vercel.app` from this machine timed out (no answer within 20 s), so I could not read the live headers. Check it yourself in DevTools on any request: the response header `x-vercel-id` looks like `bom1::iad1::abc123-…`. The **first** part is the edge location; the **last region before the ID** is where the function ran. You want `…::bom1::…`.

**Likely reason if it still says iad1:** a region change in the Vercel dashboard applies to **new deployments only**. Redeploy (or push any commit) after changing the region. Also check that the setting is under Project → Settings → Functions → Function Region, and that the plan allows it.

---

## 6. Fix

Goal: a page already visited in this session appears instantly with no skeleton. The data shown first is the last known copy, a fresh copy is fetched in the background, and the screen changes only if the data actually changed. A first visit may still show a skeleton.

### 6.1 Keep visited pages in the Next client cache: `next.config.ts`

```ts
experimental: { staleTimes: { dynamic: 300 } }
```

- Next now keeps each visited page's server payload in memory for 5 minutes (the same lifetime as the server's own caches).
- Clicking back to a visited page re-uses it: no server request, no `loading.tsx`.
- This is the built-in Next 16 mechanism (`staleTimes.md`).
- I did not switch on Cache Components (`cacheComponents`). It is a larger migration (every page would need `"use cache"` / Suspense restructuring), and `staleTimes` solves this problem without it.

### 6.2 Customer page: no Drive call during render; data cached on the device

- `src/app/(app)/customers/[id]/page.tsx` no longer calls Drive. It renders `<CustomerDetailView fileId={id} />`, and the static title is "Customer"; the view sets the real title in the browser.
- `src/lib/customers/detail-cache.ts` (new) keeps the detail snapshot per file id in memory and IndexedDB, through the existing `src/lib/client-cache.ts`. It skips localStorage, so large previews cannot fill it.
- `src/components/customers/CustomerDetailView.tsx`:
  - shows the saved copy instantly;
  - asks `GET /api/customers/[id]` in the background, where the server does the `modifiedTime` check (Claude Dev 1 fix 6, now off the critical path);
  - replaces the screen only when `modifiedAt`, status, balance or message changed, then saves the new copy.
- With no saved copy (first visit) it shows the same skeleton as before, now from `src/components/customers/detail/CustomerDetailSkeleton.tsx`, which `loading.tsx` also uses.
- A server or Drive error never replaces good saved data. It shows the "server slow" note instead.
- "Recently opened" is now recorded by the view once data is known.

### 6.3 Small "Updating…" note instead of a skeleton

- `useSyncedData` now reports `"updating"` while it re-checks Drive in the background with saved data on screen.
- `SyncStatusBanner` shows a small **"Updating…"** pill for that state. It fades in only after 0.6 s, so quick checks do not flash it.
- The customer page uses the same pill during its background check.

### 6.4 Lists and file preview refresh in the background

- `/files`, `/data` and `/files/[id]` still render from the server, and the client cache keeps them for 5 minutes.
- When a re-used copy is older than 60 s, `src/hooks/use-background-revalidate.ts` (new) fetches it again in the background (`GET /api/files`, `GET /api/files/[id]`). It replaces the screen only if files or their `modifiedTime` changed.

### 6.5 Data entry: instant on return, still safe

- `src/components/data/DataEntryView.tsx` keeps the last loaded form and rows per file in memory for the session.
- Coming back to the same file shows them instantly and re-checks Drive in the background. The screen updates only if the file's `modifiedTime` changed, and then a note says so.
- Saving still sends the `modifiedTime` the user saw, so the server's existing 409 "file changed" check still protects writes.
- Write logic is unchanged.

### 6.6 Correct data after a row save

When the save queue finishes (`src/lib/data-entry/after-save.ts`, new):

1. The saved customer-detail copy for that file is deleted on this device, so the customer page fetches fresh data on the next visit.
2. A full background sync starts (`refreshSyncedData()`), so the dashboard and customer list are up to date by the next visit.
3. A small Server Action (`src/lib/data-entry/revalidate-action.ts`) calls `revalidatePath("/", "layout")`. Per `revalidatePath.md` this makes every previously visited page reload from the server on its next visit, so `/files`, `/files/[id]` and `/data` cannot show the old file times or contents from the 5-minute client cache.

Not changed: balance calculation, parser rules, data-entry write logic, Server-Timing headers.

### 6.7 Known limits

- **First visit** to a page in a session still shows `loading.tsx`. A first visit to a customer with no saved copy still shows the skeleton while the server answers.
- **Changes made outside the app** (someone edits Excel directly in Drive) appear:
  - on the customer page and dashboard on the next visit, via the background check;
  - on the files lists and file preview after up to ~1 minute (background re-fetch), and up to 5 minutes in the server's own caches, the same as before.
- **Data entry:** if the background check finds the file changed while the user is typing a new row, the form is reset to the latest rows and a note explains why.
- **Saved customer copies** on a device have no count limit (memory + IndexedDB). They are cleared on sign-out.
- **Server Action after a deploy:** the `revalidatePath` call may fail on a page that was open across a deploy. Those pages then refresh within 5 minutes, and the service worker reloads open windows after a deploy anyway.

### 6.8 Checks run

- `tsc --noEmit`: clean.
- `npm run build`: passes.
- `eslint .`: 11 problems (9 errors, 2 warnings), all in files and lines that already had them before this change (`set-state-in-effect`, `Date.now()` during render). One old warning is gone.
- **Not tested in a real browser** against the live Drive folder. Use "How to verify" below.

---

## 7. How to verify

1. **Revisit is instant.** Open Dashboard → a customer → Dashboard → the same customer, using the sidebar or links, not the Back button. The first visit to the customer shows the skeleton. The return visits show the customer at once, with at most a small "Updating…" pill at the top that disappears.
2. **No server request on revisit.** DevTools → Network, filter `?_rsc`. Revisiting a page within 5 minutes makes no new `_rsc` request. You will see `GET /api/customers/<id>` (background check) and `/api/drive-signature` instead.
3. **Background update works.** Open a customer, change that customer's Excel file directly in Google Drive, wait ~10 s, then open the customer again. The old copy shows first, then the new balance replaces it without a skeleton.
4. **After a row save.** In Data, add a row to a customer file. Then open Dashboard, the customer, and All Files. Each shows the new balance or modified time on that visit; the customer page fetches fresh because its copy was deleted.
5. **Offline.** In airplane mode, a customer opened earlier still shows from the saved copy, with the "You are offline" note.
6. **Region.** In DevTools, check the `x-vercel-id` response header on any request. It should contain `::bom1::` before the ID. If it shows `iad1`, redeploy after setting the region (see section 5).
