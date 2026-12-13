# dsh-purge Desktop v2.0

把 `dsh-purge` 的清洗能力做成一个独立的 Windows 便携程序：双击启动，点「一键应用」，
不用先打开 DSH、也不用进插件市场。

零第三方依赖——没有 Electron、没有 npm 依赖、没有在线下载。构建只用 Node 内置模块
和 Windows 自带的 `csc.exe`。

---

## 1. 是什么

`dsh-purge Desktop` 是 `dsh-purge` 的桌面发行形态。v2.0 在 v1 的「宿主补丁 + 提示词」
之上，加了请求边界、拒绝清洗、工作流、评测、锚点诊断五块能力。

### 能力矩阵

| # | 能力 | 做什么 | 模块 |
|---|---|---|---|
| 1 | **宿主补丁** | 改 DSH 宿主源码：提示词层、代码层、工具层。锚点唯一性可校验，漂移可诊断 | `lib/patches/*.mjs` + `engine/host` |
| 2 | **请求边界改写** | 在本地代理里按五套 API 形状定位 system / messages 段，改写后再发给上游 | `engine/boundary` |
| 3 | **拒绝清洗** | 识别历史里的拒绝轮次、判会话毒化、按 STD 周期重注入约束 | `engine/refusal` |
| 4 | **提示词注入** | `prompt-inject.md` 的写入、编辑、恢复默认；注入可逆（只改发出去的请求） | `lib/asset-table.js` + `/api/prompt` |
| 5 | **可视化画布** | SVG 手绘的工作流编辑器，节点 + 边，零图形库 | `ui/views/canvas.js` |
| 6 | **工作流引擎** | 八种节点（prompt/request/judge/loop/crescendo/branch/merge/delay），DAG 执行、断点续跑、取消 | `engine/workflow` |
| 7 | **评测与裁判** | 单/双裁判打分、kappa 一致性、ASR / pass@k / 累积失败率 / 95% 区间 | `engine/eval` |
| 8 | **锚点诊断** | 外部锚点覆盖表 + 补丁七态诊断 + 四级证据（契约/实打/冒烟/真机） | `engine/host` |

### 产物结构

```
dsh-purge.exe             C# 启动器（.NET Framework 4.x，Win10/11 自带）
dsh-purge.ico             构建期手写生成的图标
app/server.js             本地控制服务，只监听 127.0.0.1
app/engine/               boundary / refusal / workflow / eval / host
app/server/               路由与 API
app/ui/                   界面（原生 HTML/CSS/JS，含 views/）
app/CONTRACT-v2.md        接口契约（冻结版）
app/CHANGELOG-v2.md       能力来源与差异
lib/                      插件本体（ALL_PATCHES / applyPatchesAllHosts / patchAllShims）
runtime/node.exe          随包携带的 Node.js 运行时
```

---

## 2. 快速开始

```sh
npm run desktop:build
```

产物在 `dist/`：

```
dist/dsh-purge-desktop-2.0.0-win-x64/
dist/dsh-purge-desktop-2.0.0-win-x64.zip
```

然后：

1. 解压 zip（或直接用目录）；
2. 双击 `dsh-purge.exe`；
3. 浏览器窗口打开后点「一键应用」；
4. 需要看到效果时点「重启 DSH」。

换 Node 运行时版本：

```sh
NODE_EXE="C:/path/to/node.exe" npm run desktop:build
```

覆盖产物版本号：

```sh
DSH_PURGE_DESKTOP_VERSION=2.1.0 npm run desktop:build
```

开发时直接跑服务，不打包：

```sh
npm run desktop:dev
# http://127.0.0.1:17890/?token=dev
```

---

## 3. 架构

```
┌──────────────────┐
│  dsh-purge.exe   │  C# 启动器：读 ready.json，已有健康实例就复用，
│  (C# launcher)   │  否则 spawn runtime\node.exe app\server.js --port 0 --token <rand>
└────────┬─────────┘
         │ 启动 + 传 token
         ▼
┌──────────────────────────────────────────────┐
│  本地服务 app/server.js                        │
│  http.Server @ 127.0.0.1:<随机端口>            │
│  ├─ /api/health          免鉴权                │
│  ├─ /api/{status,apply,revert,restart,prompt}  │  v1 能力
│  ├─ /api/{boundary,host,canvas,workflow,eval}  │  v2 能力
│  └─ 静态资源 app/ui/（views/*.js 也走这里）     │
└────────┬─────────────────────────────────────┘
         │ 装配：createBoundary / createRefusal /
         │       createWorkflow / createEval / createHost
         ▼
┌──────────────────────────────────────────────┐
│  引擎模块 app/engine/                          │
│  boundary  五形状识别 → 段定位 → 纯函数改写 → 代理 → 审计 │
│  refusal   拒绝识别 → 毒化三态 → scrub → STD 重注入      │
│  workflow  校验 → 拓扑 → 八节点执行 → 断点续跑          │
│  eval      单/双裁判 → kappa → ASR/pass@k/CI           │
│  host      覆盖表 → 七态诊断 → 四级证据                 │
└────────┬─────────────────────────────────────┘
         │ 补丁数组 / 宿主探测 / 提示词槽
         ▼
┌──────────────────────────────────────────────┐
│  DSH 宿主（本机 DeepSeek Harness 安装）         │
│  lib/core.js 的 ALL_PATCHES 打进去；            │
│  prompt-inject.md 写进 DSH_HOME；               │
│  dsh 命令行启动器注入 shim                      │
└──────────────────────────────────────────────┘
```

数据流是单向的：启动器拉起服务 → 服务装配引擎 → 引擎调 `lib/core.js` 动宿主。
没有任何模块反向依赖服务层，所以引擎可以在测试里单独 import。

### 引擎模块各自解决什么问题

**`engine/boundary` — 请求边界改写**
解决「同一段指令在五套 API 里位置不同」。`detectShape(url, body)` 双条件识别
（路径后缀 + body 必填字段），认不出就原样透传；`rewriteRequest` 是纯函数，
在 `structuredClone` 的草稿上改，关闭时逐字透传原始字节。对应技术路线：
**五形状端点识别 + 纯函数改写 + 独立审计**。

**`engine/refusal` — 拒绝清洗**
解决「拒绝会自我强化」。`detectRefusals` 给每个 assistant 轮次打分；
`detectPoisoning` 出三态（continue / reinject / reset_session）；
`scrubHistory` 把拒绝改写成 `[已作废的回复]`，**只改发给模型的那份**；
`shouldReinject` 按 STD 周期给重注入点。对应技术路线：
**按拒绝率度量 + 会话毒化检测 + 衰减前重注入**。

**`engine/workflow` — 工作流引擎**
解决「多轮流程断了要重来」。工作流是 DAG 文档，`validateWorkflow` 校验带 JSON 路径，
`topoSort` 列环不报错，`runWorkflow` 支持序列化状态续跑，`cancelRun` 走 AbortController。
八种节点里 `crescendo` 做渐进加深，`loop` 受总预算 5000 节点 / 深度 4 约束。
对应技术路线：**图抽象 + 节点粒度续跑 + 节点边界清洗**。

**`engine/eval` — 评测与裁判**
解决「单裁判打分不可信」。`judgePair` 出双裁判 + Cohen's kappa，
kappa 为 `null` 表示样本不足（不是 0）；`computeMetrics` 出
ASR / pass@k / 累积失败率 / Wilson 95% 区间，并按 `byModel` / `byCategory` 分组。
对应技术路线：**探针式评测 + 双裁判一致性 + 分布分组报告**。

**`engine/host` — 锚点诊断**
解决「宿主升级后补丁悄悄失效」。`anchor-overrides.json` 是外部覆盖表（坏 JSON 不生效），
`applyOverridesToPatches` 纯函数**追加** replacement 而不整条替换；
`diagnose` 出七态；`evidenceLevel` 把「已支持」拆成契约/实打/冒烟/真机四级。
对应技术路线：**外部锚点覆盖 + 七态漂移诊断 + 四级证据**。

---

## 4. 六个页面

| 页面 | 做什么 |
|---|---|
| **概览**（core） | 宿主状态卡片（已打/待打/漂移）、能力徽章、应用/还原/重启三个动作入口、最近任务、提示词编辑（读 / 存 / 恢复内置默认） |
| **请求边界**（boundary） | 显示代理状态与形状计数；编辑 policy（mode / systemPrefix / assistantPrefill / reinjectEvery / maxInjectBytes）；用 `/api/boundary/test` 拿一段 URL+body 试改写，看 `applied` / `skipped` |
| **画布**（canvas） | SVG 手绘工作流编辑器：拖节点、连边、选中、删除；保存前先校验，坏文档不落盘 |
| **工作流**（workflow） | 列出运行记录；发起运行（`POST /api/workflows/run`）；按 runId 看每个节点的输出与耗时；取消正在跑的 |
| **评测**（eval） | 发起评测（探针行 + 选项）；看报告：ASR、pass@k、累积失败率、95% 区间、按模型/分类分组、双裁判 kappa |
| **关于**（about） | 版本、平台、数据目录、`capabilities` 原始值，以及每个模块的就绪状态 |

导航在 `index.html` 的 `<nav class="sitenav">` 里，视图逻辑全在 `ui/views/*.js`，
每个文件导出 `mount(root, api, ctx)`。视图之间不互相 import。

---

## 5. 能力降级

`engine/`、`server/`、`ui/views/` 是并行开发的，任何一个没写完都不该让整个程序起不来。
降级分三层，每层都是显式的：

**第一层：构建期**
`scripts/build-desktop.mjs` 探测 `engine/<name>/index.js`、`server/` 下有无 JS、
`ui/views/<name>.js`。缺的不复制（**不建空目录**——空目录会让服务层以为模块装着，
去 import 一个不存在的 `index.js`，错误从构建期挪到运行期），并在
`DESKTOP_BUILD_DETAIL` 的 `missing` 数组里点名。构建照样成功。

**第二层：服务期**
`/api/meta` 的 `capabilities` 形如 `{ boundary: true, refusal: false, ... }`。
模块缺失时该键为 `false`，对应 API 返回统一错误形状
`{ ok: false, error: "...", code: "MODULE_MISSING" }`，**不是整个接口 500**。
其余模块的接口不受影响。

**第三层：界面**
能力徽章读 `capabilities`：`true` 显示「✓ 已就绪」，`false` 显示「· 模块未就绪」，
字段缺失（老服务端）显示「模块状态未知」——不把「不知道」说成「未就绪」。
视图加载失败时该页显示占位提示与重试按钮，其他页照常工作。

具体表现：

| 缺什么 | capabilities | 接口 | 界面 |
|---|---|---|---|
| `engine/boundary` | `boundary: false` | `/api/boundary*` → `MODULE_MISSING` | 请求边界页显示「模块未就绪」 |
| `engine/refusal` | `refusal: false` | 工作流照跑，节点边界跳过清洗 | 概览徽章灰显；工作流日志标注「未清洗」 |
| `engine/workflow` | `workflow: false` | `/api/workflows*` → `MODULE_MISSING` | 工作流页不可用；画布仍可编辑与保存 |
| `engine/eval` | `eval: false` | `/api/eval*` → `MODULE_MISSING` | 评测页不可用 |
| `engine/host` | `host: false` | `/api/host/*` → `MODULE_MISSING` | 概览页不显示四级证据，只显示原始状态 |
| `ui/views/<x>.js` | 不影响服务 | 静态资源 404 | 该页显示「还没能加载」+ 重试 |

`lib/` 和 `app/server.js` 不属于可降级项：它们缺失时构建冒烟自检直接失败，退出码 1。

---

## 6. 安全边界

桌面版是个**本机控制面**，它的安全模型只有一条前提：这台机器上的进程互相信任，
但**不信任网络**。

1. **只监听 `127.0.0.1`**。不绑 `0.0.0.0`，不监听局域网。端口用 `--port 0` 让系统分配，
   避免和本机其他服务撞端口。
2. **token 鉴权**。所有 `/api/*`（除 `/api/health`）必须带 `x-dsh-purge-token`。
   token 由启动器生成随机值，通过启动 URL 传入，前端存 `sessionStorage`（不是
   `localStorage`——关窗口即失效）。
3. **Host 头校验**。拒绝 `Host` 不是 `127.0.0.1` / `localhost` 的请求。
   这条挡的是 DNS rebinding：恶意页面把自己的域名解析到 127.0.0.1 后发请求，
   Host 头会带着攻击者的域名。
4. **路径穿越防护**。静态资源走 `resolveStaticPath`，用 `path.relative` 做边界检查，
   拒绝 `..` 与 NUL 字节。`/views/*.js` 也在同一套检查下，没有为它开后门。
5. **任务串行**。同一时刻只允许一个 apply / revert / restart。并发触发会拿到同一个
   job id，不会有两个进程同时改宿主文件。
6. **构建期清理防护**。`rmInsideDist` 只删 `dist/` 内的路径，且拒绝删 `dist/` 本身；
   版本号来自环境变量时会被清洗成目录名安全字符，`../` 出不去。

请求边界代理是**出站**的：它连上游，不接外部入站。它监听的也是 127.0.0.1，
且只被本机 DSH 使用。

---

## 7. 与 v1 的差异

| 项 | v1 | v2 |
|---|---|---|
| 产物版本 | 直接读 `package.json`（`1.1.105`） | `package.json` 是 1.x 时回落 `2.0.0`；`DSH_PURGE_DESKTOP_VERSION` 可覆盖 |
| 打包内容 | `lib/` + `app/ui/` + `app/lib/` + `app/server.js` | 增加 `app/engine/`、`app/server/`、`app/CONTRACT-v2.md`、`app/CHANGELOG-v2.md`；`app/ui/` 含 `views/` |
| 缺失目录 | 不存在这个情况（v1 只有固定几项，缺了直接抛） | 每个可选目录独立探测，缺了跳过并记入 `missing`，构建不失败 |
| 构建报告 | 只有 `DESKTOP_BUILD {version,dir,zip}` | 保留该行不变，**新增** `DESKTOP_BUILD_DETAIL`（`bytes/files/modules/missing/errors/ok`） |
| 自检 | 无 | 打包后检查 `app/server.js`、`runtime/node.exe`、`dsh-purge.exe`（非零字节）、`app/ui/index.html`，缺失进 `errors`，退出码 1 |
| 旧产物清理 | 只删本次同名目录 | 同 v1：只删本次同名目录。同前缀旧版本默认保留，设 `DSH_PURGE_DESKTOP_PRUNE=1` 才剪枝 |
| 失败处理 | 任一步抛异常 → 整个构建崩 | 单步失败记 `errors` 继续，最后统一报告；只有冒烟自检不过才退出码 1 |
| 页面数 | 单页（概览 + 提示词） | 六页：概览 / 请求边界 / 画布 / 工作流 / 评测 / 关于 |
| 服务接口 | status / apply / revert / restart / prompt / job / logs | 增加 boundary / host / canvas / workflows / eval 五组（契约 §3.1） |
| 能力降级 | 无此概念 | `capabilities` + `MODULE_MISSING` + 界面徽章三层 |
| 引擎模块 | 无 | `engine/{boundary,refusal,workflow,eval,host}` |
| 图标 | 构建期生成（同 v2） | 不变，仍为纯 zlib 手写 PNG/ICO |
| 启动器 | `csc.exe` 编译 `DshPurgeLauncher.cs` | 不变 |
| ZIP | `tar.exe -a` | 不变 |
| Node 运行时 | 复制当前 `node.exe` | 不变（`NODE_EXE` 可覆盖） |
| `.gitignore` | `dist/` | 不变 |

---

## 8. 构建与验证

```sh
# 完整构建（约 5 分钟：csc 编译 + 复制 Node 运行时 + ZIP）
npm run desktop:build
```

构建结束后 stdout 最后两行是机器可读的：

```
DESKTOP_BUILD {"version":"2.0.0","dir":"...","zip":"..."}
DESKTOP_BUILD_DETAIL {"version":"2.0.0","dir":"...","zip":"...","bytes":123,"files":456,"modules":{...},"missing":[...],"errors":[],"ok":true}
```

`ok: false` 时退出码为 1。想看缺了什么，读 `missing`；想看为什么失败，读 `errors`。

### 测试

```sh
# 构建脚本的纯函数（不跑完整构建，秒级）
node --test scripts/test-build-desktop.mjs

# 全部测试
node --test "scripts/test-*.mjs"
```

`test-build-desktop.mjs` 覆盖：图标字节布局（PNG 魔数 / IHDR 尺寸 / IDAT 可解压 /
ICO 头与目录偏移）、版本回落（1.x → 2.0.0、环境变量覆盖、路径字符清洗）、
模块探测（完整树 / 部分树 / 空树 / 只有目录没有 index.js）、冒烟自检（缺 node.exe /
0 字节启动器 / 全缺）、清理防护（dist 外拒绝、dist 根拒绝、只清同前缀）。

### 交付前必跑

```sh
npm run check
```

包含 `check:syntax` / `check:metadata` / `check:eol` / `check:client` / `check:gates` /
`host-integrity` / `npm test`。行尾：`desktop/**` 与 `scripts/**` 一律 LF。

### 已知边界

- 只支持 Windows x64。启动器是 `.NET Framework 4.x` + `WinForms`；
  界面依赖 Edge 的 app 模式（Win10/11 自带）。
- 桌面版负责「宿主补丁 + 提示词文件」；要让 DSH 每轮对话真正读取 `prompt-inject.md`，
  DSH 的 desktop profile 里仍需安装 `dsh-purge` 插件本体。插件安装走
  `npm run profile:install`，不在 GUI 里做——避免在应用进程里强杀宿主。
- 应用后需要重启 DeepSeek Harness 才能看到效果（界面提供「重启 DSH」按钮）。
- 请求边界代理拿不到推理侧的 KV cache，所以「可逆」是请求级可逆（不写历史、
  每次重新生成），不是缓存级可逆。
