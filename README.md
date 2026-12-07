<div align="center">
  <img src="apps/miniprogram/src/assets/logo.png" width="80" height="80" alt="LumiSense logo" />
  <h1>LumiSense</h1>
  <p>A WeChat Mini Program for turning everyday photos into AI-generated artwork.</p>
  <p><strong>English</strong> · <a href="README.zh-CN.md">简体中文</a></p>
</div>

---

Choose a style, upload a single photo, and turn everyday moments into artwork to keep in a private gallery or share with friends.

## Highlights

- **Interactive 2D Canvas Cover** — Tap the yarn ball on the home screen to redraw the cat across styles with synchronized color sweeps.
- **16 Curated Art Styles** — Upload a single photo; curated Seedream prompts and style references are attached automatically on the server.
- **Tactile Creation Flow** — Instant-camera print and paper-airplane animations track generation progress with idempotent submissions, automatic recovery, and safe retries.
- **Private Gallery & Card Album** — Browse saved creations grouped by date, flip through each day's card stack, save to the phone album, or export clean artwork.
- **Credits & Payments** — Daily free quota is applied before paid credits, and only successful generations deduct a credit. Includes WeChat Pay v3 JSAPI and a development mock payment flow.
- **Zero-Setup Local Development** — Ships with embedded PGlite PostgreSQL, local signed file storage, an embedded worker, dev auth, and a browser preview supporting 28 device screen profiles at `http://127.0.0.1:3000/preview`.

## Quick Start

### Prerequisites

- **Node.js** `>= 22.16`
- **pnpm** `11` (matching `packageManager` in [`package.json`](package.json); run `corepack enable` or use `corepack pnpm` if `pnpm` is not on your `PATH`)

### Run Locally

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm dev
```

When `pnpm dev` starts:

1. The Fastify API listens on port `3000` (`http://127.0.0.1:3000`).
2. SQL migrations in [`db/migrations/`](db/migrations/) (`001`–`017`) run automatically against an embedded PGlite PostgreSQL database in `.local/postgres`.
3. Uploaded and generated assets are stored locally in `.local/objects` and served via signed URLs.
4. An embedded background worker handles upload validation and image generation jobs, with dev authentication enabled for local testing.
5. Open **`http://127.0.0.1:3000/preview`** in a browser to inspect the real compiled Mini Program WXML/WXSS/TypeScript across 28 device screen profiles.

> You can browse all 16 style samples and preview the full Mini Program UI immediately without configuring any API keys.

### WeChat DevTools & Real Device Debugging

- Import the **repository root** into WeChat DevTools. [`project.config.json`](project.config.json) sets `miniprogramRoot` to `dist/miniprogram/` and defaults `"appid"` to `"touristappid"`.
- Run `pnpm build:mini` before opening the project in DevTools (and rerun it after editing WXML/WXSS while using `pnpm dev:mini`).
- The Mini Program build enforces a **1.8 MiB** local build budget (`dist/miniprogram/`), leaving headroom below WeChat's **2 MiB** upload package cap.

**Official device previews and releases.** Use your own Mini Program AppID. Register the HTTPS API domain for both request and uploadFile in WeChat, and register the host in signed image URLs for downloadFile. Set both `PUBLIC_BASE_URL` and `MINI_API_BASE_URL` to that URL, then run `pnpm build:mini` and recompile in DevTools. For real WeChat sign-in, configure `WECHAT_APP_ID` and `WECHAT_APP_SECRET` on the server only.

**Local Wi-Fi debugging (opt-in).** The simulator can reach the computer at `127.0.0.1`, but on a phone that address points back to the phone. On a trusted network where your WeChat debugging mode supports a LAN API, connect both devices to the same Wi-Fi, stop any existing `pnpm dev` process, and run `pnpm dev:lan`. It selects a private IPv4 address, builds the Mini Program, and starts the API with matching upload/file URLs. Recompile in DevTools and open a new device debugging session. If the network requires a registered HTTPS domain, use the official setup above.

If the wrong network adapter is selected, set `API_HOST=0.0.0.0`, `PUBLIC_BASE_URL=http://<LAN_IP>:3000`, and `MINI_API_BASE_URL=http://<LAN_IP>:3000` in your untracked local configuration, substituting the computer's Wi-Fi IPv4 address. Run `pnpm build:mini` and restart `pnpm dev`. Do not expose the development API to the public Internet.

## Enable AI Generation (Volcengine Ark · Seedream)

1. Copy [`.env.example`](.env.example) to `.env` in the repository root.
2. Fill in `ARK_API_KEY` with your Volcengine Ark API key. The default model is `doubao-seedream-5-0-flash-260915` (override via `SEEDREAM_MODEL`).
3. *(Optional)* Test a single authorized photo against a style directly from the CLI (private review outputs are written to `.local/capability/`):

   ```bash
   pnpm validate:seedream <photo-path> watercolor
   ```

4. Set `GENERATION_ENABLED=true` in `.env` and restart the server.

Users only upload one photo; each style's finalized prompt and ordered reference images under [`packages/providers/src/seedream/`](packages/providers/src/seedream/) are attached server-side.

## Credits & Payments

- **Quota & Daily Limits**: Controlled by `CREDITS_ENABLED` (defaults to `true` outside tests), `FREE_DAILY_CREDITS` (default `3`, reset daily by `CREDITS_TIME_ZONE`, default `Asia/Shanghai`), `USER_DAILY_LIMIT` (`20`), and `GLOBAL_DAILY_LIMIT` (`200`). Submission and upstream limits use rolling 24-hour windows. Free credits reset at midnight in the configured time zone. Local-only recovery can reuse a saved result.
- **Billing Order**: Daily free credits are consumed before purchased credits. Only **succeeded** generations deduct a credit; failed jobs are never charged.
- **Credit Packages**: Defined by `CREDIT_PACKAGES` in [`packages/contracts/src/index.ts`](packages/contracts/src/index.ts). Replace the placeholder pricing before launching in production.
- **Payment Providers (`PAYMENT_PROVIDER`)**:
  - `mock` — Default in `development` when no merchant ID is set; rejected in production.
  - `wechat` — WeChat Pay v3 JSAPI. Configure `WECHAT_PAY_MCH_ID`, `WECHAT_PAY_SERIAL_NO`, `WECHAT_PAY_PRIVATE_KEY_PATH` (or `WECHAT_PAY_PRIVATE_KEY`), 32-byte `WECHAT_PAY_API_V3_KEY`, and HTTPS `WECHAT_PAY_NOTIFY_URL` pointing to `POST /api/v1/payments/wechat/notify`. Configure the WeChat platform verification key via `WECHAT_PAY_PLATFORM_PUBLIC_KEY_PATH` (or `WECHAT_PAY_PLATFORM_PUBLIC_KEY`) and `WECHAT_PAY_PLATFORM_SERIAL` for response and notification verification.
  - `none` — Disables purchases while keeping generation and free credits available.

Users can check pending payments under **Profile → Usage history → Purchase orders**. The worker reconciles pending orders. If an externally issued WeChat refund notification is missed, run `pnpm payments:sync-refund <merchant-refund-number>` to import the verified refund. Credit adjustments reflect the cumulative refund amount. Available purchased credits are deducted first, and any remaining adjustment offsets future purchases.

## Production Deployment

1. **Provision Infrastructure**: Run PostgreSQL (`DATABASE_URL`) and private S3-compatible object storage (`STORAGE_DRIVER=s3`). See [`infra/compose.yaml`](infra/compose.yaml) for a local Docker Compose reference (Postgres 17 + MinIO; create the bucket before first run).
2. **Configure Production Environment**: Startup checks enforce these settings when `APP_ENV=production`:
   - `APP_ENV=production`, `EMBEDDED_WORKER=false`, `DEV_AUTH_ENABLED=false`
   - `DATABASE_URL` and `STORAGE_DRIVER=s3` (with `STORAGE_REGION`, `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY`, and `STORAGE_SECRET_KEY`. Custom S3 storage also uses an HTTPS `STORAGE_ENDPOINT`)
   - Independent random >=32-character secrets for `ASSET_SIGNING_SECRET` and `RESULT_ENCRYPTION_SECRET`
   - `WECHAT_APP_ID`, `WECHAT_APP_SECRET`, and HTTPS `PUBLIC_BASE_URL`
   - Client build settings: `MINI_API_BASE_URL` (HTTPS) and `MINI_DEV_AUTH=false` when running `pnpm build:mini`
   - Behind a reverse proxy, set `TRUSTED_PROXIES` to the IP addresses or CIDRs of your controlled proxies. Forwarded client headers should be set by that proxy. Login limits use the client IP and authenticated API limits use the account.
   - Signed image URLs must be reachable by WeChat clients and Seedream. If server operations use a private S3 endpoint, set `STORAGE_PUBLIC_ENDPOINT` to an HTTPS signer endpoint for the same bucket, preserving the signed host and path.
3. **Migrate & Run**:

   ```bash
   pnpm db:migrate
   node dist/server/api/src/server.js
   node dist/server/worker/src/main.js
   ```

   Always run from the repository root so migrations and bundled Seedream assets resolve correctly.
4. **Health Probes**:
   - `GET /health/live` — Liveness probe (`200`).
   - `GET /health/ready` — Verifies database connectivity and an active worker heartbeat within 60 seconds (`uploadProcessingReady`, `generationProcessingReady`).
5. **Upgrades**: Queued legacy jobs and retries that need a fresh upstream request adopt the current model and style configuration. Recovery of an existing upstream result uses its saved configuration.

## Scripts & Verification

Run `pnpm exec playwright install chromium` before the viewport checks. Set `LUMI_BROWSER_PATH` to the absolute path of an existing Chromium executable when available.

| Script | Description |
| --- | --- |
| `pnpm dev` | Start local API + embedded worker (embedded PGlite + local file storage) |
| `pnpm dev:lan` | Build the Mini Program and start the API for trusted same-Wi-Fi debugging |
| `pnpm dev:api` | Watch API source files during development |
| `pnpm dev:worker` | Run standalone worker (requires `DATABASE_URL`) |
| `pnpm dev:mini` | Watch Mini Program TypeScript files; rerun `pnpm build:mini` after WXML/WXSS edits |
| `pnpm build` | Build server, worker, Mini Program (`dist/miniprogram/`), and preview (`dist/preview/`) |
| `pnpm build:mini` | Build Mini Program and verify the 1.8 MiB package size budget |
| `pnpm build:mini:lan` | Build the Mini Program with LAN settings without starting the API |
| `pnpm db:migrate` | Apply database migrations against PostgreSQL or PGlite |
| `pnpm typecheck` | Run TypeScript checks for server packages and Mini Program |
| `pnpm test` | Build Mini Program + preview and run Vitest suites |
| `pnpm verify` | Run `typecheck`, `test`, and `build` |
| `pnpm check:native` | Validate all compiled WXML and WXSS using installed Windows WeChat DevTools compilers |
| `pnpm check:viewports` | Render and verify fixed-viewport layouts across 28 screen profiles into `.local/viewport-check` |
| `pnpm validate:seedream <photo> <style>` | Run a manual single-photo Ark Seedream check saved to `.local/capability/` |

## Repository Structure

**Tech Stack:** TypeScript · WeChat Native Mini Program · Fastify 5 · Zod 4 · Sharp · PostgreSQL / PGlite · S3 / Local Storage · esbuild · Vitest

| Directory | Purpose |
| --- | --- |
| [`apps/miniprogram/src/`](apps/miniprogram/src/) | Native Mini Program pages, components, Canvas cover art, styles, and client services |
| [`apps/api/`](apps/api/) | Fastify HTTP API, auth, uploads, job orchestration, gallery, credits, and `/preview` |
| [`apps/worker/`](apps/worker/) | Background worker for image upload validation and generation processing |
| [`packages/contracts/`](packages/contracts/) | Shared style copy (`STYLE_COPY`), API DTOs, credit packages, and viewport math |
| [`packages/domain/`](packages/domain/) | Crypto helpers, signing/verification, error types, and timezone utilities |
| [`packages/image-pipeline/`](packages/image-pipeline/) | Photo normalization, provider reference prep, and output post-processing |
| [`packages/providers/`](packages/providers/) | Ark Seedream integration, declarative style specs, prompts, and reference images |
| [`packages/runtime/`](packages/runtime/) | Environment config validation, database/PGlite runner, assets, and credit ledger |
| [`packages/storage/`](packages/storage/) | Local filesystem and S3-compatible object storage drivers |
| [`db/migrations/`](db/migrations/) | Sequential SQL schema and style migrations (`001`–`017`) |
| [`infra/`](infra/) | Docker Compose setup for local PostgreSQL and MinIO |
| [`scripts/`](scripts/) | Build scripts, WXML/native compiler checks, viewport checks, and CLI tools |
| [`tests/`](tests/) | Unit, integration, Seedream, viewport, and native compiler test suites |

## Security Notes

- Never commit `.env`, `project.private.config.json`, private keys, or a real WeChat AppID (keep `"appid": "touristappid"` in [`project.config.json`](project.config.json)).
- `MINI_API_BASE_URL` is compiled into the Mini Program bundle; keep `ARK_API_KEY`, `WECHAT_APP_SECRET`, payment credentials, and signing/encryption secrets strictly in server environment variables.
