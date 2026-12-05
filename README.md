# LumiSense

**English** · [简体中文](README.zh-CN.md)

LumiSense is a WeChat Mini Program for turning everyday photos into AI-generated artwork. Choose a style, upload a single photo, and create something to keep or share.

## Features

- Browse style samples in the Inspiration page, including watercolor, line art, crayon journals, chalk drawings, and oil painting.
- Connect to a generation service to upload a photo and follow its progress. An instant-camera print and a paper airplane animate as the artwork develops.
- Browse a private gallery by date, flip through a day's creations, and save artwork to your device or export it to share.

## Build locally

Use Node.js 22.16 or later and pnpm 11.

```bash
pnpm install --frozen-lockfile
pnpm build:mini
```

Import the repository root into WeChat DevTools. The build outputs to `dist/miniprogram/`, and the project uses `touristappid` by default. You can preview the interface and browse the bundled style samples.

- `pnpm dev:mini` watches TypeScript changes. Rerun `pnpm build:mini` after editing WXML or WXSS.
- `pnpm typecheck` checks TypeScript types.
- `pnpm check:native` validates WXML and WXSS with WeChat DevTools installed on Windows.

## Connect a backend

Sign-in, uploads, AI generation, the private gallery, and purchases require a compatible backend. Copy `.env.example` to a local `.env`, set `MINI_API_BASE_URL` to your backend address, and rebuild. To test on a device, use your own Mini Program AppID and an HTTPS request domain configured in WeChat. For production builds, set `APP_ENV=production` and `MINI_DEV_AUTH=false`.

`MINI_API_BASE_URL` is included in the client bundle. Keep AI model keys, the WeChat AppSecret, and payment credentials on the server.

## Repository layout

| Directory | Contents |
| --- | --- |
| [`apps/miniprogram/src/`](apps/miniprogram/src/) | Mini Program pages, components, assets, and API client |
| [`packages/contracts/src/`](packages/contracts/src/) | Style definitions, API types, and viewport calculations |
| [`scripts/`](scripts/) | Mini Program build scripts and native compilation checks |
