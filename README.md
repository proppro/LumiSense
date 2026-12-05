# 映感 LumiSense

LumiSense 是一款 AI 照片创作微信小程序。用户可以上传照片，选择水彩、线稿、蜡笔等风格，并在私人作品库中保存或导出画作。这个仓库提供小程序前端、所需素材、客户端接口类型和构建脚本。

## 本地构建

使用 Node.js 22.16 或以上版本和 pnpm 11。

```bash
pnpm install --frozen-lockfile
pnpm build:mini
```

用微信开发者工具导入仓库根目录。构建输出在 `dist/miniprogram/`，默认使用 `touristappid`。运行 `pnpm typecheck` 检查 TypeScript。Windows 上安装微信开发者工具后，可以运行 `pnpm check:native` 检查 WXML 和 WXSS。

## 连接后端

如需联调，将 `.env.example` 复制为本地 `.env`，填入自己部署的兼容后端地址，再重新构建。AI 生图、登录、上传、作品库和购买需要后端服务。真机联调使用自己的小程序 AppID 和微信允许的 HTTPS 域名；生产构建设 `APP_ENV=production` 和 `MINI_DEV_AUTH=false`。

`MINI_API_BASE_URL` 会写入客户端构建产物。模型密钥、微信 AppSecret 和支付凭证应只保存在服务端。
