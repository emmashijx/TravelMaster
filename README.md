# TravelMaster

TravelMaster 是一个中文旅行规划工具。同行成员可以在同一个空间里安排每日行程、记录支出，以及管理交通、住宿和门票预订。

新版 Web、Android 和 GCP 的交付范围与分工见[一期开发计划](docs/development-plan.md)。

## 新版骨架

使用 Node.js 24 和 pnpm 11.2.2。在仓库根目录运行：

```sh
pnpm install --frozen-lockfile
pnpm dev:web
```

打开 `http://127.0.0.1:5173`。Web 默认在浏览器内模拟 API。切换身份可检查所有者、可编辑、仅查看、非成员空列表及未登录状态。创建的数据保存在当前页面的内存中。

联调模式用两个终端。第一个运行 `pnpm dev:api`，第二个用 `pnpm dev:web:api` 启动 Web，浏览器仍访问同一地址。Vite 会把请求代理到本地 Fastify。Fastify 监听 `127.0.0.1:3001`，进程重启后恢复样例数据。模拟账号由 `x-travelmaster-demo-user` 请求头选择，取值为 `owner`、`editor`、`viewer` 或 `outsider`，省略该头即为未登录。

- [OpenAPI](packages/contracts/openapi.json) 定义 `GET` 和 `POST /api/v1/trips`，含成功、空列表和错误示例。`403` 示例留给后续单趟旅行的受限操作。
- [共享样例](packages/contracts/src/demo.ts) 同时供浏览器和本地 API 使用。项目负责人确认接口变更后，运行 `pnpm openapi` 重新生成契约文件。
- `pnpm check` 检查 TypeScript 和契约是否同步，`pnpm build` 同时构建新版 Web。调试账号和内存数据用于本地开发。正式认证、数据库、Android 安装包和 GCP 部署在后续里程碑完成。

## Sites 原型功能

- 创建多趟旅行，按日期和时段查看行程。
- 记录金额、分类和付款人，并按币种汇总支出。
- 集中查看预订日期、订单号和确认状态。
- 已登录成员共享同一套旅行记录。保存或删除时会检查记录版本，避免覆盖其他成员刚提交的修改。

## Sites 原型运行

需要 Node.js 22.13 或更高版本。首次运行时，安装锁定的依赖、构建站点，再初始化本地 Cloudflare D1 数据库。

```sh
cd sites/travelmaster
npm run install:ci
npm run build
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0000_lively_amphibian.sql
npm run dev -- --hostname 127.0.0.1
```

在开发服务器输出的地址上打开 `/signin-with-chatgpt?return_to=/`，以本地模拟账号进入旅行空间。初始迁移只需对同一个本地数据库执行一次。

## 仓库结构

| 路径 | 内容 |
| --- | --- |
| [`sites/travelmaster/app/`](sites/travelmaster/app/) | 旅行界面、登录辅助模块和记录 API |
| [`sites/travelmaster/db/`](sites/travelmaster/db/) · [`drizzle/`](sites/travelmaster/drizzle/) | D1 数据结构和 SQL 迁移 |
| [`sites/travelmaster/README.md`](sites/travelmaster/README.md) | Vinext、Cloudflare Worker 和 Sites 运行说明 |
| [`openspec/`](openspec/) | OpenSpec 配置与规格目录 |
| [`docs/chatgpt/`](docs/chatgpt/) | [「旅行网站原型 czech」对话存档](docs/chatgpt/czech-travel-website-prototype.md) |

旅行记录保存在运行环境的 D1 数据库中。托管版本通过 ChatGPT Sites 验证用户身份，空间成员共享数据，成员范围由站点的访问设置控制。

## 漫游手记界面同步

新版 Web 的旅行工作区已同步「漫游手记」的每日行程、预约与凭证、待办、记账筛选和 JSON 备份导出。左侧增加旅行切换与新建入口，新建旅行继续使用原有国家多选、日期和时区表单。每趟旅行的行程与支出使用独立的浏览器存储，和参考站点相同；这些记录当前不通过共享 API 同步。参考站点的浏览器记录不会自动迁移。

`apps/web/src/notebook-template.ts` 保留参考页面的样式与交互，工作区以同源独立文档隔离样式。Vite 的部署子路径为 `/travelmaster/`。现有旅行列表 API 仍需单独提供；当前仓库的 API 仅供本地模拟使用。

生产同步包由 `apps/web/scripts/patch-live-notebook.mjs <baseline-js> <output-dir>` 在本地生成。脚本校验既有线上 bundle 的 SHA-256，并复用该版本的认证与旅行 API 客户端。输出目录还需复制原发布包的 `index-DVPSr3XY.css` 和 `trip-form-c6f77d657ea7.css`。已部署至 `/srv/emma/apps/travelmaster/dist/`，访问地址为 `https://emma.ey-cn.com/travelmaster/`。独立 Caddy 路由的更新前备份位于 `/srv/emma/travelmaster/releases/travelmaster-before-notebook-20261203.caddy`，原静态目录仍保留。

## 共享旅行清单与票据

启动 `pnpm dev:api` 和 `pnpm dev:web:api`，在浏览器打开 `http://127.0.0.1:5173/travelmaster/`。切换「所有者」「同行编辑者」「仅查看成员」可验证共享和权限。运行 `pnpm test:workspace` 检查共享、版本冲突、票据确认和 Gmail 授权流程。

- 每日行程显示旅行当地时间的「今天剩余」和「明天」。行程详情里可保存经纬度或在地图上选点，地图按天筛选。没有标记的行程保留在日期列表。
- 旅行清单支持负责人、截止日、关联行程、全队勾选、每位编辑成员独立勾选和三种模板。
- 预约与凭证支持 PDF、JPEG、PNG、WebP，单次合计 8 MB。邮件正文或文件进入识别预览，确认后才对同行可见。手机「拍照记账」使用相同流程。预订价格和实付账目可分别确认。
- 旧版浏览器数据通过「导入到共享旅行」迁移。生产中旧 API 的已有旅行记录也会作为首次保存的起点。

生产 API 镜像在现有共享决定镜像上使用 `apps/api/deploy/notebook.Dockerfile` 构建。继续使用现有 API 与 PostgreSQL，启动时添加旅行手记、私人凭证及 Gmail 配对表。Web 继续使用 `patch-live-notebook.mjs` 从固定基线本地生成 `/travelmaster/` 发布包。票据图像识别由服务端 `TRAVELMASTER_RECEIPT_API_KEY` 启用，可选 `TRAVELMASTER_RECEIPT_MODEL`。部署环境的密钥写入权限为 `600` 的 `.env`。没有识别服务时，文本 PDF 和邮件仍可用文本规则预填，图片可以继续手动关联。Gmail 安装和配对见 [扩展说明](apps/gmail/README.md)。

## 从 PDF 制作 Apple Wallet 票券

登录后打开「钱包制票」，即使没有旅行也可以使用。已有 PDF 可从「预约与凭证」的草稿、已保存凭证或关联行程详情中点「制成钱包票券」。单独制票时，只有确认导入当前旅行才会将原件传给原有的预约识别流程，沿用其 8 MB 限制及共享规则。

- 浏览器使用本地 PDF.js 和 ZXing 逐页读码，同页多码分别生成预览，重复内容合并，网址默认不选。独立制票上限为 10 MB、30 页和 40 张票。
- 支持 QR、Aztec、PDF417 和 Code 128 的可打印 ASCII 静态码。Code 128 上限 80 个字符，其余上限 1024。扫描件可以读码，票面文字需手动核对。动态码、二进制码和无法保真的内容请使用原件。
- 确认后才把选中项的票码和票面字段交给 WalletWallet 签发和保存。只用[全方案开放的字段](https://www.walletwallet.dev/docs/)和预设颜色生成通用个人副本。请保留原票，修改显示信息不会改变原票的座位或入场权限。
- 单张下载 `.pkpass`，多张按每包最多 10 张生成 `.pkpasses`。在 iPhone 上打开并确认添加。服务端按账号在内存中缓存签发结果最多 20 分钟，共 128 张，重启或容量不足时会提前失效。相同请求命中缓存时不会重新签发。

仅在 API 的 `.env` 中配置 `WALLETWALLET_API_KEY`（权限 600），缺少密钥时仍支持预览和编辑。开发时从仓库根目录执行 `node --env-file=.env apps/api/src/dev.ts` 和 `pnpm dev:web:api`。运行 `pnpm test:workspace` 使用模拟签发器检查免费字段、账号隔离、限流响应、重复请求和批量文件，不占用签发额度。

生产 API 继续使用 `notebook.Dockerfile`。在本机安装锁定依赖后，从仓库根目录运行下列命令生成最小构建上下文。解包后以该目录为 Docker 构建上下文，`-h` 会把 pnpm 链接的 fflate 复制成实际文件。通过现有 API 服务的 `env_file` 注入密钥，密钥文件保留在构建目录之外。前端同步包需保留生成的所有脚本、PDF worker 和 WASM 资源。

```sh
COPYFILE_DISABLE=1 tar -chzf /tmp/travelmaster-notebook-api.tgz \
  apps/api/src/{wallet,workspace,workspace-postgres,receipts,receipt-types,receipt-recognition,gmail-receipts}.ts \
  apps/api/deploy/{register-notebook.mjs,notebook.Dockerfile} \
  packages/contracts/src/{wallet,trip-notebook}.ts apps/api/node_modules/fflate
```
