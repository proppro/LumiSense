# 映感 LumiSense

**简体中文** · [English](README.en.md)

映感是一款 AI 照片创作微信小程序。选一种喜欢的画风，上传一张照片，就能把日常片刻做成可以收藏和分享的画作。

## 功能

- 在灵感页浏览风格示例，包括水彩、线稿、蜡笔手账、粉笔画和油画。
- 连接创作服务后，上传照片并查看生成进度。生成页用拍立得出片和纸飞机动画呈现创作过程。
- 在私人作品库按日期浏览作品，打开当天卡册，也可以把画作保存到相册或导出分享。

## 本地构建

使用 Node.js 22.16 或以上版本和 pnpm 11。

```bash
pnpm install --frozen-lockfile
pnpm build:mini
```

用微信开发者工具导入仓库根目录。构建输出在 `dist/miniprogram/`，默认使用 `touristappid`。可以先预览界面和内置风格示例。

- `pnpm dev:mini` 监听 TypeScript 改动。修改 WXML 或 WXSS 后，重新运行 `pnpm build:mini`。
- `pnpm typecheck` 检查 TypeScript 类型。
- `pnpm check:native` 使用 Windows 上已安装的微信开发者工具检查 WXML 和 WXSS。

## 连接后端

登录、上传、AI 生图、作品库和购买都需要连接兼容的后端。将 `.env.example` 复制为本地 `.env`，把 `MINI_API_BASE_URL` 改为你的服务地址，再重新构建。真机联调需要填入自己的小程序 AppID，并使用微信已配置的 HTTPS 请求域名。生产构建设置 `APP_ENV=production` 和 `MINI_DEV_AUTH=false`。

`MINI_API_BASE_URL` 会写入客户端构建产物。AI 模型密钥、微信 AppSecret 和支付凭证应只保存在服务端。

## 项目结构

| 目录 | 内容 |
| --- | --- |
| [`apps/miniprogram/src/`](apps/miniprogram/src/) | 小程序页面、组件、素材和客户端请求 |
| [`packages/contracts/src/`](packages/contracts/src/) | 风格定义、接口类型和视口计算 |
| [`scripts/`](scripts/) | 小程序构建和原生编译检查 |
