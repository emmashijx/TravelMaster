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
