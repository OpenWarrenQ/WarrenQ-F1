# WarrenQ F1 Web (`web/`)

单服务网关：Rust 一个进程 + React UI，对浏览器提供同源服务，后端另行运行 app-server。
浏览器唯一入口 `http://127.0.0.1:21956`，后续鉴权/数据存储/转发都在 `server/` 加。
索引版见 `agents/02-web-map.md`（路由/文件/RPC 清单以那边为准）。

```
web/
  server/  # Rust (axum 单服务网关)：静态托管 + /rpc 反向代理 + /api/* + /healthz|/readyz
    src/main.rs              # 启动组装（路由表在此，校验脚本扫这里）+ 优雅退出/回收 Vite 子进程
    src/infra/               # config.rs（端口/上游/Vite/鉴权配置 + env 回退）、state.rs（AppState 装配点）、auth.rs（可选 Bearer 鉴权）
    src/store/               # workspace.rs（工作区小表 JSON 存储，后续换 sqlite 只改这里）
    src/handlers/            # 一域一文件：health.rs / workspace.rs / config.rs / rpc.rs / gildata.rs / file_proxy.rs（新域按此加文件）
    src/gateway/             # proxy.rs（WS 对泵）、frontend.rs（prod 静态 / dev 代理 + HMR 专线）、dev.rs（--dev 拉起 pnpm dev）
    dist/    # vite 构建产物（gitignored），prod 运行时托管目录
  ui/      # React 18 + Vite 6 + TS 5.6 + zustand + quill
    src/
      app/              # main.tsx / App.tsx / router.tsx / store.ts（应用装配、路由和状态）
      pages/chat/       # ChatView.tsx
      features/composer/ # Composer.tsx（Home/Chat 共用输入框）
      pages/skills/     # SkillsPanel.tsx
      pages/mcp/        # McpPanel.tsx
      pages/settings/   # SettingsPanel.tsx
      features/shell/   # Sidebar.tsx（工作区/线程列表）
      features/approval/ # ApprovalModal.tsx（审批阻断弹窗）
      entities/         # 认证、专家、技能、渠道等业务实体
      shared/styles/    # index.css
      api/              # ws-client.ts（JSON-RPC）+ codex.ts + workspaces.ts + types.ts + items.ts
      codex-protocol/   # GENERATED（`pnpm gen:protocol` 从 `codex app-server generate-ts --experimental` 生成），禁止手写
```

## 架构（单服务网关，四通道）

```text
Browser ──同源 single-origin─────── web/server (axum, :21956，唯一入口) ──反向代理──▶ 上游 app-server ws://127.0.0.1:18705
  │  A. REST:  GET/POST /api/workspaces, DELETE /api/workspaces/{id}, GET /api/config, /healthz|/readyz
  │  B. WS:    ws(s)://<host>/rpc  →  原样透传 app-server JSON-RPC（camelCase 线形协议）
  │  C. dev:   前端 HTTP 代理到 Vite :5173 + WS /__vite_hmr 专线代理（保存即 HMR，无需 build，dev-only）
  │  D. files: GET/HEAD /group1/* → {GILDATA origin}/group1/*（默认）；更多 /{prefix}/* 可配置
  └── 静态:   prod /assets/* + SPA fallback index.html（产物在 web/server/dist/，gitignored，缺失只 warn 占位）
```

浏览器通过同源 `/rpc` 连接网关，网关再与 app-server 建立服务器端 WebSocket 连接。

## 端口

* `web/server` 默认 `21956`，可配置：`--port / $PORT`。
* 上游 app-server 默认 `ws://127.0.0.1:18705`，可配置：
  `--app-server-ws / $CODEX_APP_SERVER_WS`。
* 浏览器只连同源 `ws(s)://<host:21956>/rpc`（`web/server` 反向代理）；
  直连上游仅调试用：`VITE_CODEX_WS_URL`。
* 工作台使用 `#/login`，提供密码登录、短信登录和个人注册。`#/login-legacy` 保留旧入口，`#/test-login` 重定向至主登录页。
* `GILDATA_LOGIN_ENV` 与 `GILDATA_BASE_URL` 使用同一部署环境。注册短信、开户和租户查询由 `/api/upstream/platform/*` 转发到平台网关。正式账号将登录环境配置为 `production`。
* `GILDATA_FRONT_BASE_URL` 用于问卷和交易日历。Web 网关支持 `--gildata-base-url` 和 `--gildata-front-base-url` 覆盖环境变量。

* 图片和附件由同源 `/group1/...` 提供，默认转发到 `GILDATA_BASE_URL` 的 origin。使用 `CODEX_WEB_PROXY_TARGETS` 或重复传入 `--proxy-target` 来配置其他前缀，格式为 `prefix=目标基址`。
* 启动上游示例：`codex app-server --listen ws://127.0.0.1:18705 -c forced_login_method=api`

## 运行（单服务，单端口）

从仓库根按[源码快速开始](../README.zh-CN.md#从源码快速开始)启动 app-server，并为两个进程配置同一服务环境。

开发模式在 `web/server` 下执行以下命令，网关会启动 Vite 并代理 HMR。

```sh
cargo run --locked -- --dev --port 21956 --app-server-ws ws://127.0.0.1:18705
```

静态部署先在仓库根运行 `pnpm --dir web/ui build`，再在 `web/server` 下启动网关。

```sh
cargo run --locked -- --port 21956 --app-server-ws ws://127.0.0.1:18705
```

浏览器入口为 `http://127.0.0.1:21956`。网关静态托管目录为 `web/server/dist/`。

鉴权（可选，默认关闭）：`--auth-token xxx / $CODEX_AUTH_TOKEN`，
开启后 `/api/*` 与 `/rpc` 需 `Authorization: Bearer xxx`；
`/healthz`、`/readyz`、静态与 HMR 保持放行。
统一 IO 日志写入 `log/io-requests-YYYY-MM-DD.log`。通过 `CODEX_LOG_DIR` 指定目录，`CODEX_IO_LOG=0` 关闭统一 IO 日志，`CODEX_IO_LOG_BODY_MAX` 控制正文上限。日志可能含请求与响应的片段，分享前需检查内容。旧版转发日志仍可写入 `log/gildata-forward-YYYY-MM-DD.log`。数据流向详见[隐私说明](../PRIVACY.md)。

后端路由（以 `src/main.rs` 为准）：

| 方法 | 路径 | handler |
|---|---|---|
| `GET` | `/healthz`、`/readyz` | `handlers/health.rs` |
| `GET` | `/api/config` → `{upstreamWs, rpcPath}` | `handlers/config.rs` |
| `GET` | `/rpc`（WS 升级，对泵上游） | `handlers/rpc.rs` → `gateway/proxy.rs` |
| `GET` | `/api/workspaces` | `handlers/workspace.rs` |
| `POST` | `/api/workspaces` | `handlers/workspace.rs` |
| `DELETE` | `/api/workspaces/{id}` | `handlers/workspace.rs` |
| `GET` | `/api/skills/local?cwd=` | `handlers/skills.rs`（扫描 `.agents/skills` + `$WQCODE_DOT_DIR/skills`（缺省 `.wqcode/skills`），返回 origin/版本） |
| `POST` | `/api/skills/install?cwd=&slug=&version=&dirName=&source=&root=&force=` | `handlers/skills.rs`（原始 zip body；安全解压 + `SKILL.md` 校验 + 原子落盘 + `.market/origin.json`） |
| `POST` | `/api/skills/uninstall` | `handlers/skills.rs`（`{cwd, dirName, root}`；只删技能根下直接子目录） |
| `GET/POST/PUT/PATCH/DELETE` | `/api/upstream/{*rest}`（单一入口纯转发） | `handlers/gildata.rs`（首段 `auth/platform/skill/openSkill/expert/openExperts/terminal` 定上游族，其余路径前端配置；上游 `--gildata-base-url`/`$GILDATA_BASE_URL`） |
| `GET/HEAD` | `/group1/{*rest}`（默认）及配置的 `/{prefix}/{*rest}` | `handlers/file_proxy.rs`（按规则转发到目标基址同路径，免鉴权、流式响应） |
| `POST` | `/api/gildata/login`、`/api/gildata/login/sms-code` | `handlers/zd_login.rs` |
| `GET/POST` | `/api/mcp/servers` | `handlers/mcp.rs` |
| `GET` | `/__vite_hmr`（dev-only WS 专线） | `gateway/frontend.rs` |

## 前端结构

* `app/router.tsx` 声明登录和工作台路由。前端使用相同的服务地址访问 REST 接口和 `/rpc`。
* `api/ws-client.ts` 管理 app-server 的 JSON-RPC 连接。`api/items.ts` 将 turn/item 事件转换为消息状态。
* `entities/auth/personalApi.ts` 封装当前登录和注册流程。`entities/skillMarket/`、`entities/expert/` 分别维护目录和本地安装操作。

## 工作区 = 工作目录

* 后端无 workspace 实体，只有 `thread.cwd`
 （`codex-rs/app-server-protocol/src/protocol/v2/thread_data.rs:204`，`cwd:264`）。
* `web/server` 只存一张小表 `{id,name,cwd}` → `web-workspaces.json`：
  `GET/POST/DELETE /api/workspaces`，新建时校验绝对路径存在。
* 前端切换工作区 → `thread/list {cwd}` 重查；新建对话 → `thread/start {cwd}`。

## 对话与模型

* 打开对话即 `thread/resume`：服务端只给已挂接的连接推 turn/item
  事件（`thread_created` 时自动挂接当时在线的连接），不 resume
  就只能收到广播、看不到流式与完成。新对话创建时自动挂接。
* 新建对话 → `thread/start {cwd, model?}`（model 为 `preferredModel`，
  默认取服务端 `isDefault`；无工作区时先引导建工作区）。
  服务端列表会省略无历史的新对话，前端乐观置顶、服务端收录后去重；
  `thread/list` 必须传 `modelProviders: []`（camelCase）否则按服务端默认
  provider 过滤掉其他 provider 的对话。
* 聊天头部的模型下拉：`model/list`（`Model{model,displayName,isDefault,hidden}`，
  过滤 hidden）→ 切换调 `thread/settings/update {threadId, model}`，
  后续 turn 生效；同时更新新建对话的默认模型。
* 发消息：`turn/start {threadId, input: [{type:"text", text}]}`（`UserInput` 数组线形）。
  流式 `*/delta` 按 `itemId` 拼气泡，`item.completed` 定稿，
  `turn.completed/failed` 与线程回 idle 都会解卡。
* 注意：整条线是 camelCase（`threadId/turnId/itemId/updatedAt/…`），
  读字段统一走 `field(o, "camel", "snake")`
  （`web/ui/src/api/types.ts`），不要手写蛇形。

## 审批流

服务端反向 `ServerRequest` 经 `/rpc` 原样透传；前端 `ApprovalModal`
阻断确认，回包线形 `{id, result: {decision}}`
（应答路径：`handlers/rpc.rs` → `gateway/proxy.rs` 对泵，`ws-client.ts` 的
`respondToServer` 发 `{id, result}`）。

* 弹窗处理的方法（`features/approval/ApprovalModal.tsx` + `codex-protocol/ServerRequest.ts`）：
  `item/commandExecution/requestApproval`、
  `item/fileChange/requestApproval`、
  `item/permissions/requestApproval`、
  legacy `applyPatchApproval` / `execCommandApproval`。
* decision：v2 用 `accept/acceptForSession/decline/cancel`
 （协议另有 amendment 变体，见 `v2/CommandExecutionApprovalDecision.ts`）；
  legacy 映射为 `approved/denied`。

## 地图维护

* 改路由/加文件/增减 RPC 后同步 `agents/02-web-map.md`，跑
  `python agents/scripts/check-all.py`（仓库根执行）确认通过。
* 后端协议升级后跑 `pnpm --dir web/ui gen:protocol`（只更新 GENERATED 目录）。
