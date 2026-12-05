# LumiSense

**English** · [简体中文](README.zh-CN.md)

LumiSense is a WeChat Mini Program for turning everyday photos into AI-generated artwork. Choose a style, upload a single photo, and create something to keep or share.

## Features

- Browse all 16 style samples in the Inspiration page, including watercolor, line art, crayon journals, chalk drawings, and oil painting.
- Upload a photo and follow the generation progress. An instant-camera print and a paper airplane animate as the artwork develops.
- Browse a private gallery by date, flip through a day's creations, and save artwork to your device or export it to share.

## Run locally

Use Node.js 22.16 or later and pnpm 11.

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm dev
```

The API starts on port 3000 and runs database migrations automatically. Local development uses an embedded PGlite database, local file storage, and an embedded generation worker. Open [the browser preview](http://127.0.0.1:3000/preview) or import the repository root into WeChat DevTools to load `dist/miniprogram/`. The project uses `touristappid` by default.

- `pnpm dev:mini` watches TypeScript changes. Rerun `pnpm build:mini` after editing WXML or WXSS.
- `pnpm verify` runs type checking, regression tests, and the full build.
- `pnpm check:native` validates WXML and WXSS with WeChat DevTools installed on Windows.

## Enable AI generation

Copy [.env.example](.env.example) to `.env` in the repository root. Fill in `ARK_API_KEY` with your Volcengine Ark API key, set `GENERATION_ENABLED=true`, and restart the API and worker. You can browse the style samples and preview the interface before adding a key.

Keep the API key, WeChat AppSecret, and payment credentials in the server environment. On a real device, use your own Mini Program AppID and set `MINI_API_BASE_URL` to the HTTPS API domain registered with WeChat. Rebuild the Mini Program after changing its API address. Production uses PostgreSQL, private S3-compatible storage, and a separate worker, with `APP_ENV=production`, `EMBEDDED_WORKER=false`, `DEV_AUTH_ENABLED=false`, and `MINI_DEV_AUTH=false`.

Builds use the checked-in Mini Program artwork; no design exports are required. Historical style drafts are not shipped. A failed legacy job that needs a new provider request uses the current style version; existing published works are not changed.

## Repository layout

| Directory | Contents |
| --- | --- |
| [`apps/miniprogram/src/`](apps/miniprogram/src/) | Mini Program pages, components, assets, and API client |
| [`apps/api/`](apps/api/) and [`apps/worker/`](apps/worker/) | API server and background image generation jobs |
| [`packages/contracts/src/`](packages/contracts/src/) | Style definitions, API types, and viewport calculations |
| [`packages/providers/`](packages/providers/) and [`packages/image-pipeline/`](packages/image-pipeline/) | Seedream integration, style prompts and references, and image processing |
| [`db/migrations/`](db/migrations/) | Database schema and style migrations |
| [`scripts/`](scripts/) and [`tests/`](tests/) | Build, preview, and regression checks |
