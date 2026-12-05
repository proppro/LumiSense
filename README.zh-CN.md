# 映感 LumiSense

**简体中文** · [English](README.md)

映感是一款 AI 照片创作微信小程序。选一种喜欢的画风，上传一张照片，就能把日常片刻做成可以收藏和分享的画作。

## 功能

- 在灵感页浏览 16 种风格示例，包括水彩、线稿、蜡笔手账、粉笔画和油画。
- 上传照片并查看生成进度。生成页用拍立得出片和纸飞机动画呈现创作过程。
- 在私人作品库按日期浏览作品，打开当天卡册，也可以把画作保存到相册或导出分享。

## 本地运行

使用 Node.js 22.16 或以上版本和 pnpm 11。

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm dev
```

API 默认在 3000 端口启动，并自动执行数据库迁移。本地开发使用嵌入式 PGlite 数据库、本地文件存储和内置生成任务处理进程。可以打开[浏览器预览](http://127.0.0.1:3000/preview)，或用微信开发者工具导入仓库根目录，加载 `dist/miniprogram/`。项目默认使用 `touristappid`。

- `pnpm dev:mini` 监听 TypeScript 改动。修改 WXML 或 WXSS 后，重新运行 `pnpm build:mini`。
- `pnpm verify` 运行类型检查、回归测试和完整构建。
- `pnpm check:native` 使用 Windows 上已安装的微信开发者工具检查 WXML 和 WXSS。

## 启用 AI 生图

将 [.env.example](.env.example) 复制为项目根目录下的 `.env`。在 `ARK_API_KEY` 填入你的火山方舟 API 密钥，设置 `GENERATION_ENABLED=true`，然后重启 API 和任务处理进程。配置密钥前也可以浏览内置风格示例、预览界面。

API 密钥、微信 AppSecret 和支付凭证保存在服务端环境中。真机联调使用自己的小程序 AppID，并将 `MINI_API_BASE_URL` 设为在微信登记的 HTTPS 请求域名。修改接口地址后重新构建小程序。生产环境使用 PostgreSQL、私有 S3 兼容存储和独立 Worker，并设置 `APP_ENV=production`、`EMBEDDED_WORKER=false`、`DEV_AUTH_ENABLED=false` 和 `MINI_DEV_AUTH=false`。

构建直接使用仓库内的小程序素材，无需另行下载设计稿。仓库不包含历史画风稿。旧版失败任务在需要重新请求生图时使用当前画风版本，已保存的作品不受影响。

## 项目结构

| 目录 | 内容 |
| --- | --- |
| [`apps/miniprogram/src/`](apps/miniprogram/src/) | 小程序页面、组件、素材和客户端请求 |
| [`apps/api/`](apps/api/) 和 [`apps/worker/`](apps/worker/) | API 服务和后台生成任务 |
| [`packages/contracts/src/`](packages/contracts/src/) | 风格定义、接口类型和视口计算 |
| [`packages/providers/`](packages/providers/) 和 [`packages/image-pipeline/`](packages/image-pipeline/) | Seedream 接入、风格提示词和参考素材、图像处理 |
| [`db/migrations/`](db/migrations/) | 数据库与风格迁移 |
| [`scripts/`](scripts/) 和 [`tests/`](tests/) | 构建、预览和回归测试 |
