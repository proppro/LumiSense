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

## Art Styles

All 16 styles are configured in [`packages/providers/src/seedream/index.ts`](packages/providers/src/seedream/index.ts) with bundled sample previews in [`apps/miniprogram/src/assets/`](apps/miniprogram/src/assets/).

<table>
  <tr>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/watercolor.jpg" width="160" alt="Watercolor" /><br />
      <strong>Watercolor</strong><br />
      <code>watercolor</code> · Follows photo (closest 2K)
    </td>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/lineart.jpg" width="160" alt="Line Art Journal" /><br />
      <strong>Line Art Journal</strong><br />
      <code>lineart</code> · Follows photo (closest 2K)
    </td>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/collage.jpg" width="160" alt="Paper Collage Poster" /><br />
      <strong>Paper Collage Poster</strong><br />
      <code>collage</code> · <code>3:4</code> (1728×2304)
    </td>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/doodle.jpg" width="160" alt="Hand-Drawn Doodle" /><br />
      <strong>Hand-Drawn Doodle</strong><br />
      <code>doodle</code> · <code>3:4</code> (1728×2304)
    </td>
  </tr>
  <tr>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/blackboard.jpg" width="160" alt="Chalk Blackboard" /><br />
      <strong>Chalk Blackboard</strong><br />
      <code>blackboard</code> · <code>3:4</code> (1728×2304)
    </td>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/crayon.jpg" width="160" alt="Crayon Journal" /><br />
      <strong>Crayon Journal</strong><br />
      <code>crayon</code> · Follows photo (closest 2K)
    </td>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/oilpaint.jpg" width="160" alt="Impasto Oil Painting" /><br />
      <strong>Impasto Oil Painting</strong><br />
      <code>oilpaint</code> · <code>3:4</code> (1728×2304)
    </td>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/tag.jpg" width="160" alt="Nordic Hand-Drawn Tag" /><br />
      <strong>Nordic Hand-Drawn Tag</strong><br />
      <code>tag</code> · <code>3:4</code> (1728×2304)
    </td>
  </tr>
  <tr>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/tile.jpg" width="160" alt="Stained Glass Window" /><br />
      <strong>Stained Glass Window</strong><br />
      <code>tile</code> · <code>3:4</code> (1728×2304)
    </td>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/newspaper.jpg" width="160" alt="Vintage Newspaper" /><br />
      <strong>Vintage Newspaper</strong><br />
      <code>newspaper</code> · <code>3:4</code> (1728×2304)
    </td>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/gentle-sign.jpg" width="160" alt="Gentle Street Sign" /><br />
      <strong>Gentle Street Sign</strong><br />
      <code>gentle-sign</code> · <code>3:4</code> (1728×2304)
    </td>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/comic-angel.jpg" width="160" alt="Comic Angel" /><br />
      <strong>Comic Angel</strong><br />
      <code>comic-angel</code> · <code>3:4</code> (1728×2304)
    </td>
  </tr>
  <tr>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/red-masthead.jpg" width="160" alt="Red Masthead Cover" /><br />
      <strong>Red Masthead Cover</strong><br />
      <code>red-masthead</code> · <code>2:3</code> (1664×2496)
    </td>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/sugar-rush.jpg" width="160" alt="Sugar Rush Poster" /><br />
      <strong>Sugar Rush Poster</strong><br />
      <code>sugar-rush</code> · <code>3:4</code> (1728×2304)
    </td>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/sketch-diary.jpg" width="160" alt="Sketch Diary" /><br />
      <strong>Sketch Diary</strong><br />
      <code>sketch-diary</code> · <code>3:4</code> (1728×2304)
    </td>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/geometric-storybook.jpg" width="160" alt="Crayon Chibi Bust" /><br />
      <strong>Crayon Chibi Bust</strong><br />
      <code>geometric-storybook</code> · <code>3:4</code> (1728×2304)
    </td>
  </tr>
</table>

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
2. SQL migrations in [`db/migrations/`](db/migrations/) (`001`–`016`) run automatically against an embedded PGlite PostgreSQL database in `.local/postgres`.
3. Uploaded and generated assets are stored locally in `.local/objects` and served via signed URLs.
4. An embedded background worker handles upload validation and image generation jobs, with dev authentication enabled for local testing.
5. Open **`http://127.0.0.1:3000/preview`** in a browser to inspect the real compiled Mini Program WXML/WXSS/TypeScript across 28 device screen profiles.

> You can browse all 16 style samples and preview the full Mini Program UI immediately without configuring any API keys.

### WeChat DevTools & Real Device Debugging

- Import the **repository root** into WeChat DevTools. [`project.config.json`](project.config.json) sets `miniprogramRoot` to `dist/miniprogram/` and defaults `"appid"` to `"touristappid"`.
- Run `pnpm build:mini` before opening the project in DevTools (and rerun it after editing WXML/WXSS while using `pnpm dev:mini`).
- The Mini Program build enforces a **1.8 MiB** local build budget (`dist/miniprogram/`), leaving headroom below WeChat's **2 MiB** upload package cap.
- For real-device testing:
  1. Set your own `wx...` Mini Program AppID (for example in an untracked `project.private.config.json` or your local config).
  2. Configure `WECHAT_APP_ID` and `WECHAT_APP_SECRET` in `.env` on the server if using real WeChat sign-in.
  3. Set `MINI_API_BASE_URL` to your WeChat-registered HTTPS API domain (or your LAN IP with `API_HOST=0.0.0.0` for local Wi-Fi debugging) and rebuild `dist/miniprogram/`.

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

- **Quota & Daily Limits**: Controlled by `CREDITS_ENABLED` (defaults to `true` outside tests), `FREE_DAILY_CREDITS` (default `3`, reset daily by `CREDITS_TIME_ZONE`, default `Asia/Shanghai`), `USER_DAILY_LIMIT` (`20`), and `GLOBAL_DAILY_LIMIT` (`200`).
- **Billing Order**: Daily free credits are consumed before purchased credits. Only **succeeded** generations deduct a credit; failed jobs are never charged.
- **Credit Packages**: Defined by `CREDIT_PACKAGES` in [`packages/contracts/src/index.ts`](packages/contracts/src/index.ts). Replace the placeholder pricing before launching in production.
- **Payment Providers (`PAYMENT_PROVIDER`)**:
  - `mock` — Default in `development` when no merchant ID is set; rejected in production.
  - `wechat` — WeChat Pay v3 JSAPI. Configure `WECHAT_PAY_MCH_ID`, `WECHAT_PAY_SERIAL_NO`, `WECHAT_PAY_PRIVATE_KEY_PATH` (or `WECHAT_PAY_PRIVATE_KEY`), 32-byte `WECHAT_PAY_API_V3_KEY`, and HTTPS `WECHAT_PAY_NOTIFY_URL` pointing to `POST /api/v1/payments/wechat/notify`.
  - `none` — Disables purchases while keeping generation and free credits available.

## Production Deployment

1. **Provision Infrastructure**: Run PostgreSQL (`DATABASE_URL`) and private S3-compatible object storage (`STORAGE_DRIVER=s3`). See [`infra/compose.yaml`](infra/compose.yaml) for a local Docker Compose reference (Postgres 17 + MinIO; create the bucket before first run).
2. **Configure Production Environment**: Startup checks enforce these settings when `APP_ENV=production`:
   - `APP_ENV=production`, `EMBEDDED_WORKER=false`, `DEV_AUTH_ENABLED=false`
   - `DATABASE_URL` and `STORAGE_DRIVER=s3` (with `STORAGE_ENDPOINT`, `STORAGE_REGION`, `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`)
   - Independent random >=32-character secrets for `ASSET_SIGNING_SECRET` and `RESULT_ENCRYPTION_SECRET`
   - `WECHAT_APP_ID`, `WECHAT_APP_SECRET`, and HTTPS `PUBLIC_BASE_URL`
   - Client build settings: `MINI_API_BASE_URL` (HTTPS) and `MINI_DEV_AUTH=false` when running `pnpm build:mini`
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
5. **Upgrades**: If an existing failed legacy job requires a fresh provider request on retry, it upgrades automatically to the current style version. Previously generated works remain untouched.

## Scripts & Verification

| Script | Description |
| --- | --- |
| `pnpm dev` | Start local API + embedded worker (embedded PGlite + local file storage) |
| `pnpm dev:api` | Watch API source files during development |
| `pnpm dev:worker` | Run standalone worker (requires `DATABASE_URL`) |
| `pnpm dev:mini` | Watch Mini Program TypeScript files; rerun `pnpm build:mini` after WXML/WXSS edits |
| `pnpm build` | Build server, worker, Mini Program (`dist/miniprogram/`), and preview (`dist/preview/`) |
| `pnpm build:mini` | Build Mini Program and verify the 1.8 MiB package size budget |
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
| [`db/migrations/`](db/migrations/) | Sequential SQL schema and style migrations (`001`–`016`) |
| [`infra/`](infra/) | Docker Compose setup for local PostgreSQL and MinIO |
| [`scripts/`](scripts/) | Build scripts, WXML/native compiler checks, viewport checks, and CLI tools |
| [`tests/`](tests/) | Unit, integration, Seedream, viewport, and native compiler test suites |

## Security Notes

- Never commit `.env`, `project.private.config.json`, private keys, or a real WeChat AppID (keep `"appid": "touristappid"` in [`project.config.json`](project.config.json)).
- `MINI_API_BASE_URL` is compiled into the Mini Program bundle; keep `ARK_API_KEY`, `WECHAT_APP_SECRET`, payment credentials, and signing/encryption secrets strictly in server environment variables.
