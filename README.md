# Fart — internet speed test

Fart is Danish for speed. A fast, no-login PWA internet speed test:
tap the gauge, get your download, upload and latency. No account,
no tracking, and your history stays on your device.

## How it measures

- **Primary: M-Lab NDT7** (official `@m-lab/ndt7` client). The app
  asks M-Lab Locate for the nearest server (with GPS coordinates
  when you allow them, otherwise by IP), then runs a ~10 s download
  test followed by a ~10 s upload test over WebSocket. Throughput
  comes from the server-side measurement when available, with the
  client-side measurement as fallback; latency is the smallest
  server TCP MinRTT seen. The Locate result is cached for 5 minutes
  — the standard endpoint is rate-limited.
- **Fallback: Cloudflare** (`speed.cloudflare.com/__down` and
  `__up`, undocumented public endpoints). Used only if NDT7 fails.
  Results say which engine ran them.

NDT7 uses a single connection, so on gigabit it can read lower than
multi-connection tests. The number is still a fair comparison run
to run.

## Privacy

M-Lab publishes every test result with the client IP address as
open data. The app shows a one-line notice and waits for you to
acknowledge it before the first test. History (per-location peak
and average download/upload plus individual runs) is stored in
IndexedDB on your device only — nothing is uploaded anywhere.

## Develop

```sh
pnpm install
pnpm start    # dev server on :8080
pnpm test     # lint runs first (pretest), then vitest
pnpm typecheck
pnpm build    # output in dist/
```

Stack: pnpm 12.18.0, Vite 8, Preact 11, TypeScript 7, vitest 5,
vite-plugin-pwa 2 (service worker, auto-update). Same stack and
conventions as Kuranz. See `AGENTS.md` for the working rules.

## Deploy

Vercel, production branch `master`. All work lands on `next`;
nothing merges to `master` without Ole's explicit word.
