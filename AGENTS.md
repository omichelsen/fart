# Fart — agent notes

No-login PWA internet speed test. Project intro is in `README.md`;
working rules live here.

## Branches and deploys

- Work lands directly on `master` — Ole dropped the `next`
  branch for this app 2026-12-08; a push to `master` is a
  production deploy, so verify before pushing. Vercel project
  `fart`, production branch `master`.
- Vercel, not Netlify (Ole is done with Netlify rate limits).

## Measurement

- Primary: M-Lab NDT7 via the official `@m-lab/ndt7` client. The
  app does its own Locate call (GPS coords when available, else IP),
  fresh for every test run, and passes the chosen server's hostname
  as `config.server` so the library skips its own Locate. Locate's
  URLs carry an `access_token` the server requires (it lives ~60 s,
  hence no caching); the query parameters from Locate's download
  URL go through `config.metadata`, which the library puts on the
  measurement URLs. Passing only the hostname builds tokenless
  URLs, every connection is refused, and the app silently falls
  back to Cloudflare — that was the bug until 2026-12-08.
- The library runs download/upload in classic web workers loaded
  by URL (`new Worker(filename)`), so the worker scripts
  (`ndt7-download-worker.js`, `ndt7-upload-worker.js`) are copied
  out of the installed package to the site root by
  `vite-plugin-static-copy` and passed as
  `config.downloadworkerfile` / `uploadworkerfile`. Do not bundle
  them as modules — the library needs them as plain files.
- Throughput prefers the server-side AppInfo measurement, falls
  back to client MeanClientMbps. Latency is the smallest server
  TCPInfo MinRTT (microseconds).
- `config.userAcceptedDataPolicy` must be true for the library to
  run. There is no on-screen disclaimer — Ole removed it 2026-12-08
  (personal app; he knows M-Lab publishes results with the client
  IP as open data).
- Fallback: Cloudflare `speed.cloudflare.com/__down` / `__up`,
  undocumented and can change — plan B only, and results are
  labelled with the engine that ran them.
- NOT in scope: Ookla (Speedtest Custom, $5,000/yr) and LibreSpeed
  (no public server network).

## Layout — two-page snap pager (Banetid pattern)

- Page 1 is the gauge, page 2 is history. The pager is a scroll
  container with `scroll-snap-type: y mandatory`,
  `scroll-snap-stop: always` and `overscroll-behavior: contain` —
  that snap is the swipe resistance, copied from Banetid's in-race
  pager (`LapTimer.tsx` / `styles.css` in `omichelsen/banetid`):
  a half-hearted swipe snaps back, a full one lands on the next
  page. Dots + a "History ↓" / "↑ Back to test" button jump
  between pages; the active page is derived from the scroll
  position (`src/pager.ts`, pure and unit-tested). Touch scrolls
  natively; a mouse drag scrolls the pager directly (dragging from
  a button still taps it).
- One deliberate deviation from Banetid: pages are
  `min-height: 100%`, not `height: 100%` — the gauge page grows
  when the result panel pushes it past the viewport on short
  screens instead of clipping.
- Page 1 keeps the gauge vertically centred: a flex spacer above
  it and the results/button zone below it share the leftover
  space equally, so the gauge sits at the page's midpoint (the
  History button still pins to the bottom of the lower zone).
  Only the spacer may shrink below its share — with results
  showing on a short screen the gauge rides above centre instead
  of the lower zone collapsing under its content.

## Service worker updates

- `src/offline.ts` registers the worker itself
  (`injectRegister: false`) and polls `registration.update()`
  hourly and on `visibilitychange` to visible, reloading when a
  new worker installs over an old one — the regex-mobile setup
  (PR #599 there). Without the polling, a deployed build sits
  undetected while the app stays open or installed, since the
  browser only checks on navigation / every 24 h.

## History

- IndexedDB (`fart` db, `runs` store), plain API, no wrapper
  dependency — one object store, a handful of calls. Grouping by
  location and peak/average stats are pure functions in
  `src/history.ts` so they are testable without a database.
- Location label is the device's city when GPS was on: the GPS
  coordinates are reverse-geocoded via Nominatim (no key, one
  request per run, cached per ~1 km, 5 s timeout, best-effort —
  see `src/geocode.ts`) and history groups by that city, so home
  (Mercer Island) and work (Bellevue) stay apart even though both
  hit the same Seattle-area server. Without GPS, or when the lookup
  fails, the label falls back to the nearest test server's city
  (from Locate) or the Cloudflare datacenter code, and the UI says
  so ("nearest server"). Geolocation permission is optional and
  never blocks a test.

## Stack — aligned with Ole's other projects

- Vite 8, Preact 11 (`react`/`react-dom` aliased to preact/compat),
  pnpm 12, TypeScript 7. Tests: vitest 5 (same setup as Kuranz:
  `globals: true`, a node project for unit tests and a jsdom
  project for component tests, v8 coverage). Component tests use
  @testing-library/preact (the Preact adapter) — NOT
  @testing-library/react. Test behaviour and logic, not
  implementation details. Tests must never hit live M-Lab or
  Cloudflare — stub fetch and the ndt7 client.
- Linting is Ole's shared `eslint-config-omichelsen`, wired as a
  flat config in `eslint.config.mjs`. `pnpm lint` runs it, and
  `pnpm test` runs it first via `pretest`.
- When bumping versions, check the CURRENT latest release tags and
  pin those — never copy major versions from memory. Conventional
  commit messages; one commit per significant area of change on
  `next`.
- Dark mode only — no light mode.

## Commands

`pnpm install`, `pnpm start` (:8080), `pnpm test` (vitest; lint
runs first via `pretest`, typecheck is a separate `pnpm
typecheck`), `pnpm build` (output in `dist/`).
