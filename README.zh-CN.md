<div align="center">
  <img src="apps/miniprogram/src/assets/logo.png" width="80" height="80" alt="映感 LumiSense logo" />
  <h1>映感 LumiSense</h1>
  <p>把日常照片变成 AI 艺术画作的微信小程序。</p>
  <p><a href="README.md">English</a> · <strong>简体中文</strong></p>
</div>

---

选一种喜欢的画风，上传一张照片，就能把日常片刻变成可以珍藏在私人作品库、或导出分享给朋友的画作。

## 核心亮点

- **交互式 2D Canvas 封面** — 首页点击毛线球即可切换画风，小猫随之以不同笔触重绘，底部色块同步扫色过渡。
- **16 种精选画风** — 用户只需上传一张照片，各风格的 Seedream 提示词与固定参考素材由服务端自动拼装。
- **手感细腻的创作过程** — 以拍立得出片与纸飞机动画呈现生成进度，支持幂等提交、断网恢复与安全重试。
- **私人作品库与卡册** — 按日期分组查看历史画作，左右翻阅当天卡册，支持保存原图到相册或导出分享。
- **次数与支付系统** — 每天优先消耗免费额度，再扣除已购次数，仅在生成成功时计次；支持微信支付 v3 JSAPI 与开发环境模拟支付。
- **开箱即用的本地开发** — 内置嵌入式 PGlite 数据库、本地签名文件存储、内置任务处理进程与开发登录，浏览器打开 `http://127.0.0.1:3000/preview` 即可在 28 种屏幕尺寸下预览界面。

## 画风一览

16 种画风统一配置在 [`packages/providers/src/seedream/index.ts`](packages/providers/src/seedream/index.ts)，内置示例图位于 [`apps/miniprogram/src/assets/`](apps/miniprogram/src/assets/)。

<table>
  <tr>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/watercolor.jpg" width="160" alt="风景成诗 · 水彩留白" /><br />
      <strong>风景成诗 · 水彩留白</strong><br />
      <code>watercolor</code> · 跟随原图比例（相近 2K）
    </td>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/lineart.jpg" width="160" alt="心动画页 · 线稿手账" /><br />
      <strong>心动画页 · 线稿手账</strong><br />
      <code>lineart</code> · 跟随原图比例（相近 2K）
    </td>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/collage.jpg" width="160" alt="纸上时光 · 纸纹海报" /><br />
      <strong>纸上时光 · 纸纹海报</strong><br />
      <code>collage</code> · <code>3:4</code> (1728×2304)
    </td>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/doodle.jpg" width="160" alt="涂鸦漫游 · 手绘涂鸦照" /><br />
      <strong>涂鸦漫游 · 手绘涂鸦照</strong><br />
      <code>doodle</code> · <code>3:4</code> (1728×2304)
    </td>
  </tr>
  <tr>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/blackboard.jpg" width="160" alt="粉笔旧时 · 黑板粉笔画" /><br />
      <strong>粉笔旧时 · 黑板粉笔画</strong><br />
      <code>blackboard</code> · <code>3:4</code> (1728×2304)
    </td>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/crayon.jpg" width="160" alt="蜡笔拾光 · 粗蜡笔手账" /><br />
      <strong>蜡笔拾光 · 粗蜡笔手账</strong><br />
      <code>crayon</code> · 跟随原图比例（相近 2K）
    </td>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/oilpaint.jpg" width="160" alt="油彩留光 · 颜料油画" /><br />
      <strong>油彩留光 · 颜料油画</strong><br />
      <code>oilpaint</code> · <code>3:4</code> (1728×2304)
    </td>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/tag.jpg" width="160" alt="纸间心意 · 北欧手绘吊牌" /><br />
      <strong>纸间心意 · 北欧手绘吊牌</strong><br />
      <code>tag</code> · <code>3:4</code> (1728×2304)
    </td>
  </tr>
  <tr>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/tile.jpg" width="160" alt="窗映旅途 · 彩色玻璃窗" /><br />
      <strong>窗映旅途 · 彩色玻璃窗</strong><br />
      <code>tile</code> · <code>3:4</code> (1728×2304)
    </td>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/newspaper.jpg" width="160" alt="小事头版 · 报纸风" /><br />
      <strong>小事头版 · 报纸风</strong><br />
      <code>newspaper</code> · <code>3:4</code> (1728×2304)
    </td>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/gentle-sign.jpg" width="160" alt="路边小事 · 温柔警示牌" /><br />
      <strong>路边小事 · 温柔警示牌</strong><br />
      <code>gentle-sign</code> · <code>3:4</code> (1728×2304)
    </td>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/comic-angel.jpg" width="160" alt="天使入镜 · 实景漫画天使" /><br />
      <strong>天使入镜 · 实景漫画天使</strong><br />
      <code>comic-angel</code> · <code>3:4</code> (1728×2304)
    </td>
  </tr>
  <tr>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/red-masthead.jpg" width="160" alt="红字封面 · 红字杂志封面" /><br />
      <strong>红字封面 · 红字杂志封面</strong><br />
      <code>red-masthead</code> · <code>2:3</code> (1664×2496)
    </td>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/sugar-rush.jpg" width="160" alt="糖分过载 · 糖分过载海报" /><br />
      <strong>糖分过载 · 糖分过载海报</strong><br />
      <code>sugar-rush</code> · <code>3:4</code> (1728×2304)
    </td>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/sketch-diary.jpg" width="160" alt="手绘小记" /><br />
      <strong>手绘小记</strong><br />
      <code>sketch-diary</code> · <code>3:4</code> (1728×2304)
    </td>
    <td align="center" width="25%">
      <img src="apps/miniprogram/src/assets/geometric-storybook.jpg" width="160" alt="蜡笔小像 · Q 版手绘胸像" /><br />
      <strong>蜡笔小像 · Q 版手绘胸像</strong><br />
      <code>geometric-storybook</code> · <code>3:4</code> (1728×2304)
    </td>
  </tr>
</table>

## 快速开始

### 环境要求

- **Node.js** `>= 22.16`
- **pnpm** `11`（与 [`package.json`](package.json) 中的 `packageManager` 一致；若终端尚未将 `pnpm` 加入 `PATH`，可先执行 `corepack enable` 或使用 `corepack pnpm`）

### 本地运行

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm dev
```

启动 `pnpm dev` 后：

1. Fastify API 默认监听 `3000` 端口（`http://127.0.0.1:3000`）。
2. [`db/migrations/`](db/migrations/) 下的 SQL 迁移（`001`–`016`）会自动执行到 `.local/postgres` 的嵌入式 PGlite PostgreSQL 数据库中。
3. 上传与生成的图片保存在 `.local/objects`，通过签名地址读取。
4. 内置后台 Worker 自动处理图片校验与生成任务，开发环境默认启用开发登录。
5. 浏览器打开 **`http://127.0.0.1:3000/preview`**，可直接预览构建后的小程序 WXML / WXSS / TypeScript 页面，并切换 28 种设备屏幕尺寸。

> 无需配置 API 密钥，即可直接预览完整小程序界面并浏览全部 16 种画风示例。

### 微信开发者工具与真机调试

- 用微信开发者工具导入**仓库根目录**。根目录 [`project.config.json`](project.config.json) 已将 `miniprogramRoot` 指向 `dist/miniprogram/`，默认 `"appid"` 为 `"touristappid"`（游客模式）。
- 打开项目前先运行 `pnpm build:mini`（使用 `pnpm dev:mini` 监听 TypeScript 时，改动 WXML 或 WXSS 后也需重新执行一次 `pnpm build:mini`）。
- 小程序构建对 `dist/miniprogram/` 强制检查 **1.8 MiB** 体积预算，为微信上传 **2 MiB** 代码包上限留出编译余量。
- 真机联调步骤：
  1. 填入你自己的 `wx...` 小程序 AppID（推荐写入不入库的 `project.private.config.json` 或本地配置）。
  2. 若启用真实微信登录，在服务端 `.env` 中填入同款 `WECHAT_APP_ID` 与 `WECHAT_APP_SECRET`。
  3. 将 `MINI_API_BASE_URL` 设为在微信后台配置的合法 HTTPS 域名（或局域网调试时设为本机局域网 IP，并配合服务端 `API_HOST=0.0.0.0`），然后重新构建 `dist/miniprogram/`。

## 启用 AI 生图（火山方舟 · Seedream）

1. 将项目根目录下的 [`.env.example`](.env.example) 复制为 `.env`。
2. 在 `ARK_API_KEY` 中填入你的火山方舟 API 密钥。默认模型为 `doubao-seedream-5-0-flash-260915`（可通过 `SEEDREAM_MODEL` 覆盖）。
3. *（可选）* 使用命令行以授权照片单独验证某款画风效果（结果保存在私有的 `.local/capability/` 目录）：

   ```bash
   pnpm validate:seedream <照片路径> watercolor
   ```

4. 在 `.env` 中设置 `GENERATION_ENABLED=true` 并重启服务。

用户端只需上传一张照片；各风格位于 [`packages/providers/src/seedream/`](packages/providers/src/seedream/) 的最终提示词与参考图由服务端按顺序自动附加。

## 生成次数与支付

- **额度与上限**：通过 `CREDITS_ENABLED`（测试环境外默认为 `true`）、`FREE_DAILY_CREDITS`（默认每日 `3` 次，按 `CREDITS_TIME_ZONE` 默认 `Asia/Shanghai` 重置）、`USER_DAILY_LIMIT`（`20`）与 `GLOBAL_DAILY_LIMIT`（`200`）控制。
- **扣费规则**：每天优先使用免费次数，再用已购次数；仅在**生成成功**后扣除 1 次，生成失败不扣次。
- **次数包定价**：由 [`packages/contracts/src/index.ts`](packages/contracts/src/index.ts) 中的 `CREDIT_PACKAGES` 定义，当前价格为占位值，上线前请替换为实际商业定价。
- **支付方式（`PAYMENT_PROVIDER`）**：
  - `mock` — 开发环境未配置商户号时的默认值（不产生真实扣款，生产环境拒绝启用）。
  - `wechat` — 微信支付 v3 JSAPI，需配置 `WECHAT_PAY_MCH_ID`、`WECHAT_PAY_SERIAL_NO`、`WECHAT_PAY_PRIVATE_KEY_PATH`（或 `WECHAT_PAY_PRIVATE_KEY`）、32 位 `WECHAT_PAY_API_V3_KEY` 以及指向 `POST /api/v1/payments/wechat/notify` 的 HTTPS `WECHAT_PAY_NOTIFY_URL`。
  - `none` — 关闭充值购买，仅保留免费次数或后台发放次数。

## 生产环境部署

1. **准备基础设施**：部署 PostgreSQL（`DATABASE_URL`）与私有 S3 兼容对象存储（`STORAGE_DRIVER=s3`）。本地容器联调可参考 [`infra/compose.yaml`](infra/compose.yaml)（Postgres 17 + MinIO，需提前建好存储桶）。
2. **配置生产环境变量**：当 `APP_ENV=production` 时，启动校验强制要求：
   - `APP_ENV=production`、`EMBEDDED_WORKER=false`、`DEV_AUTH_ENABLED=false`
   - 有效的 `DATABASE_URL`、`STORAGE_DRIVER=s3` 及存储连接参数（`STORAGE_ENDPOINT`、`STORAGE_REGION`、`STORAGE_BUCKET`、`STORAGE_ACCESS_KEY`、`STORAGE_SECRET_KEY`）
   - 两份彼此独立、长度不少于 32 字符的随机密钥：`ASSET_SIGNING_SECRET` 和 `RESULT_ENCRYPTION_SECRET`
   - `WECHAT_APP_ID`、`WECHAT_APP_SECRET` 以及 HTTPS 的 `PUBLIC_BASE_URL`
   - 构建小程序前设置 HTTPS 的 `MINI_API_BASE_URL` 且 `MINI_DEV_AUTH=false`
3. **执行迁移与启动进程**：

   ```bash
   pnpm db:migrate
   node dist/server/api/src/server.js
   node dist/server/worker/src/main.js
   ```

   请在仓库根目录运行上述进程，以确保迁移脚本和 Seedream 风格资源路径正常解析。
4. **健康检查接口**：
   - `GET /health/live` — 存活探针（`200`）。
   - `GET /health/ready` — 检查数据库连通性与 60 秒内活跃的 Worker 心跳（返回 `uploadProcessingReady`、`generationProcessingReady`）。
5. **版本升级兼容性**：若旧版失败任务在重试时需要重新请求上游模型，会自动升级为当前画风版本执行；已生成保存的历史作品保持不变。

## 常用脚本

| 命令 | 说明 |
| --- | --- |
| `pnpm dev` | 启动本地 API 与内置 Worker（嵌入式 PGlite + 本地存储） |
| `pnpm dev:api` | 监听模式启动 API 服务 |
| `pnpm dev:worker` | 独立运行 Worker（要求配置 `DATABASE_URL`） |
| `pnpm dev:mini` | 监听小程序 TypeScript 改动；修改 WXML/WXSS 后需重跑 `pnpm build:mini` |
| `pnpm build` | 构建服务端、Worker、小程序（`dist/miniprogram/`）与开发预览（`dist/preview/`） |
| `pnpm build:mini` | 构建小程序并校验 1.8 MiB 体积预算 |
| `pnpm db:migrate` | 执行数据库迁移（PostgreSQL 或本地 PGlite） |
| `pnpm typecheck` | 运行服务端与小程序 TypeScript 类型检查 |
| `pnpm test` | 构建小程序与预览产物并运行 Vitest 回归测试 |
| `pnpm verify` | 依次运行 `typecheck`、`test` 与 `build` |
| `pnpm check:native` | 调用 Windows 本机已安装的微信开发者工具编译器校验全量 WXML/WXSS |
| `pnpm check:viewports` | 在 28 种设备屏幕尺寸下渲染检查固定视角布局，截图保存至 `.local/viewport-check` |
| `pnpm validate:seedream <照片> <风格>` | 对单张照片调用 Ark Seedream 进行人工验证，结果存入 `.local/capability/` |

## 项目结构

**技术栈：** TypeScript · 微信小程序原生框架 · Fastify 5 · Zod 4 · Sharp · PostgreSQL / PGlite · S3 / 本地文件存储 · esbuild · Vitest

| 目录 | 职责说明 |
| --- | --- |
| [`apps/miniprogram/src/`](apps/miniprogram/src/) | 小程序页面、自定义组件、Canvas 封面绘制、样式令牌与客户端服务 |
| [`apps/api/`](apps/api/) | Fastify HTTP 接口、鉴权、上传、任务调度、作品库、次数与 `/preview` |
| [`apps/worker/`](apps/worker/) | 后台 Worker，负责上传图片校验与 AI 生图处理 |
| [`packages/contracts/`](packages/contracts/) | 共享风格文案（`STYLE_COPY`）、接口 DTO、次数包配置与视口计算 |
| [`packages/domain/`](packages/domain/) | 哈希与签名校验、统一错误类与时区工具 |
| [`packages/image-pipeline/`](packages/image-pipeline/) | 照片归一化、参考图预处理与成片后处理 |
| [`packages/providers/`](packages/providers/) | 火山方舟 Seedream 接入、风格声明配置、提示词与参考图 |
| [`packages/runtime/`](packages/runtime/) | 环境变量校验、数据库/PGlite 驱动、资产服务与次数账本 |
| [`packages/storage/`](packages/storage/) | 本地文件系统与 S3 兼容对象存储实现 |
| [`db/migrations/`](db/migrations/) | 顺序执行的数据库结构与画风迁移（`001`–`016`） |
| [`infra/`](infra/) | 本地 PostgreSQL 与 MinIO Docker Compose 配置 |
| [`scripts/`](scripts/) | 构建脚本、WXML 与原生编译器检查、视口检查及 CLI 验证工具 |
| [`tests/`](tests/) | 单元、集成、Seedream、视口适配与微信原生编译测试套件 |

## 安全注意事项

- 请勿提交 `.env`、`project.private.config.json`、支付私钥文件或真实微信小程序 AppID（[`project.config.json`](project.config.json) 请保持 `"appid": "touristappid"`）。
- `MINI_API_BASE_URL` 会打包进小程序客户端代码；`ARK_API_KEY`、`WECHAT_APP_SECRET`、支付密钥以及签名/加密密钥请务必只保存在服务端环境变量中。
