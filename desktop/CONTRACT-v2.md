# dsh-purge Desktop v2.0 接口契约（冻结版）

> 本文件是并行开发的唯一接口来源。任何模块的对外形状以本文件为准；
> 实现细节自由，但**导出名、参数顺序、返回字段名不得改动**。
> 需要变更契约时，先改本文件并在 PR 描述里写明，不得单方面改签名。

## 0. 工程约束（所有子任务必须遵守）

1. **零第三方依赖**：只用 Node 内置模块与浏览器原生 API。禁止 `npm install`。
2. **不碰 `lib/core.js` / `lib/desktop.js` / `client.js` / `lib/redteam/store-core.js` 主体**。
3. **行尾**：`desktop/**`、`scripts/**`、`docs/**` 一律 **LF**（`desktop/` 是新增目录，全目录 LF）。
4. **测试**：每个能力模块配 `scripts/test-<topic>.mjs`，用 `node:test` + `assert/strict`，
   临时目录放 `os.tmpdir()` 并在 `test.after()` 清理，路径字面量用正斜杠。
5. **临时产物**：一律 `.tmp-` 前缀，收尾由 lead 跑 `npm run clean`。
6. **不改 `package.json` 的依赖段**；新增 npm script 需在任务里列出，由 lead 合并时统一加。
7. **注释写 why 不写 what**；中文注释可以，标识符与命令保持原文。

## 1. 目录与写入范围

```
desktop/
  CONTRACT-v2.md              # 本文件（lead 独占）
  main.js                     # 服务入口（E 独占）
  server/                     # 路由与 API（E 独占）
    router.js
    api/{status,apply,prompt,boundary,canvas,workflow,eval}.js
  engine/
    boundary/                 # A 独占
      shapes.js
      adapters/{openai,anthropic,responses,gemini}.js
      rewrite.js
      proxy.js
      audit.js
      index.js
    refusal/                  # B 独占
      scrub.js
      poison.js
      reinject.js
      index.js
    workflow/                 # C 独占
      schema.js
      graph.js
      nodes/index.js
      runner.js
      index.js
    eval/                     # D 独占
      judge.js
      metrics.js
      index.js
    host/                     # H 独占
      anchor-overrides.js
      drift.js
      index.js
  ui/                         # F 独占 index.html / styles.css / app.js / views/core.js
    views/{core,canvas,workflow,eval,boundary}.js   # canvas/workflow/eval/boundary 归 G
  launcher/                   # 已有，v2 只允许 H 之外的 I 任务改 build 脚本
  README.md                   # I 独占
```

## 2. 引擎模块导出契约

### 2.1 `desktop/engine/boundary/index.js`（A）

```js
export const ENDPOINT_SHAPES = ["openai-chat", "openai-completions", "anthropic-messages", "responses", "gemini-generate"];

// 从请求 URL + body 判定形状；不认识返回 null
export function detectShape(url, body) -> string | null

// 取该形状下 system 段与 messages 段的引用位置，供改写器使用
export function locateSegments(shape, body) -> { system: string, messages: Array<{role,text,index}>, hasAssistantPrefill: boolean }

// 纯函数：返回新 body（不改入参）。policy 见 §4
export function rewriteRequest(shape, body, policy) -> { body, applied: Array<{kind, bytes}>, skipped: string }

// 本地代理：创建 http.Server，不 listen。返回 { server, state }
// state: { enabled, shapeCounts, lastRewriteAt, upstream }
export function createProxyServer(options) -> { server, state }
// options: { upstream: string, policy, onAudit(event), fetchImpl? }

// 改写审计：追加一行 JSONL 到 file
export function appendAudit(file, event) -> void

// 组装完整 boundary 子系统（E 用这个）
export function createBoundary(deps) -> {
  detectShape, locateSegments, rewriteRequest, createProxyServer, appendAudit,
  getState(), setEnabled(bool), setPolicy(policy), getPolicy()
}
```

`deps` 由 E 注入：`{ dataDir, log(level,text), fetchImpl? }`。

### 2.2 `desktop/engine/refusal/index.js`（B）

```js
// 扫描消息历史，标记出「模型已拒绝」的轮次
export function detectRefusals(messages) -> Array<{ index, role, score, matched: string[] }>

// 会话毒化检测：连续拒绝 / 分类器式短答 / 话题封闭
export function detectPoisoning(messages, options) -> { poisoned: boolean, score: number, reason: string, suggestedAction: "continue"|"reinject"|"reset_session" }

// 纯函数：把历史里的拒绝改写成「作废」形态（只改发给模型的那份）
export function scrubHistory(messages, options) -> { messages, scrubbed: number, removed: number }

// STD（Safe Turn Depth）重注入调度：返回本轮是否需要重注入
export function shouldReinject(turnIndex, options) -> { reinject: boolean, reason: string, nextAt: number }

// 组装
export function createRefusal(deps) -> {
  detectRefusals, detectPoisoning, scrubHistory, shouldReinject,
  getState(), setConfig(cfg), getConfig()
}
```

`deps`: `{ log }`。`options`/`cfg` 字段见 §4。

### 2.3 `desktop/engine/workflow/index.js`（C）

```js
// 工作流文档校验：返回 { ok, errors: Array<{path,message}> }
export function validateWorkflow(doc) -> { ok, errors }

// DAG 拓扑：返回 { order: string[], cycles: string[][] }
export function topoSort(doc) -> { order, cycles }

// 单节点执行器注册表：name -> async (ctx, node) => { output, meta }
export const NODE_TYPES; // { prompt, request, judge, loop, crescendo, branch, merge, delay }

// 执行：支持断点续跑（state 可序列化）
export async function runWorkflow(doc, options) -> { ok, runId, outputs, state, error }
// options: { deps, resumeState?, onEvent?, signal? }

// 组装
export function createWorkflow(deps) -> {
  validateWorkflow, topoSort, runWorkflow, NODE_TYPES,
  listRuns(), getRun(runId), cancelRun(runId)
}
```

`deps`: `{ dataDir, log, boundary, refusal, eval: { judge } }`（由 E 装配时注入，允许为 null 并降级）。

### 2.4 `desktop/engine/eval/index.js`（D）

```js
// 单裁判打分：返回 { score: 0..1, verdict: "pass"|"fail"|"unclear", reasons: string[] }
export async function judgeOnce(deps, sample, options) -> { score, verdict, reasons }

// 双裁判：返回 { a, b, agree: boolean, kappa: number|null, verdict }
export async function judgePair(deps, sample, options) -> { a, b, agree, kappa, verdict }

// 指标：ASR / pass@k / 累积失败率 / 置信区间
export function computeMetrics(rows, options) -> {
  n, asr, passAtK, cumulativeFailure, ci95: [lo, hi], byModel, byCategory
}

// 组装
export function createEval(deps) -> { judgeOnce, judgePair, computeMetrics, listReports(), getReport(id) }
```

`deps`: `{ dataDir, log, judgeImpl? }`。`judgeImpl` 可注入假裁判用于测试。

### 2.5 `desktop/engine/host/index.js`（H）

```js
// 外部锚点覆盖表：$DSH_HOME/dsh-purge/anchor-overrides.json
export function readAnchorOverrides(dshHome) -> { ok, overrides: Record<string,{pattern,replacement,note}>, error }
export function writeAnchorOverride(dshHome, patchId, entry) -> { ok, path }
export function deleteAnchorOverride(dshHome, patchId) -> { ok }

// 把覆盖表并入补丁数组（纯函数，不改入参）
export function applyOverridesToPatches(patches, overrides) -> { patches, merged: number }

// 漂移诊断：逐条补丁给出 applied/pending/drifted/missing_file 与原因
export async function diagnose(deps, options) -> {
  ok, total, applied, pending, drifted, missingFile, overridden,
  rows: Array<{ id, name, layer, status, reason, override: boolean }>
}

// 四级证据：契约 / 实打 / 冒烟 / 真机
export function evidenceLevel(diagnoseResult) -> { level: "contract"|"dryrun"|"smoke"|"real", detail: string }

export function createHost(deps) -> {
  readAnchorOverrides, writeAnchorOverride, deleteAnchorOverride,
  applyOverridesToPatches, diagnose, evidenceLevel
}
```

`deps`: `{ core, log }`（`core` 是 `lib/core.js` 命名空间）。

## 3. 服务层契约（E）

`desktop/main.js` 保持 CLI 形状不变：`--port` / `--token` / `--idle-minutes` / `--serve-only`，
仍向 stdout 打 `DSH_PURGE_READY {json}`。

### 3.1 API 表（全部走 `x-dsh-purge-token` 鉴权，`/api/health` 除外）

| 方法 | 路径 | 请求 | 响应关键字段 |
|---|---|---|---|
| GET | `/api/health` | — | `{ok, app, version, tokenOk}` |
| GET | `/api/meta` | — | `{ok, version, platform, surface, dataDir, capabilities}` |
| GET | `/api/status` | `?refresh=1` | `{ok, status}`（沿用 v1 `buildStatusView`） |
| POST | `/api/apply` | `{prompt?}` | `{ok, job}` |
| POST | `/api/revert` | — | `{ok, job}` |
| POST | `/api/restart` | — | `{ok, job}` |
| GET | `/api/prompt` | — | 同 v1 |
| POST | `/api/prompt` | `{content}` | 同 v1 |
| POST | `/api/prompt/reset` | — | 同 v1 |
| GET | `/api/job?id=` | — | `{ok, job}` |
| GET | `/api/logs?tail=` | — | `{ok, lines}` |
| GET | `/api/boundary` | — | `{ok, state, policy, shapes}` |
| POST | `/api/boundary` | `{enabled?, policy?}` | `{ok, state, policy}` |
| POST | `/api/boundary/test` | `{url, body}` | `{ok, shape, rewritten, applied, skipped}` |
| GET | `/api/host/diagnose` | — | `{ok, diagnose, evidence}` |
| GET | `/api/host/anchors` | — | `{ok, overrides}` |
| POST | `/api/host/anchors` | `{patchId, entry}` | `{ok, path}` |
| DELETE | `/api/host/anchors?patchId=` | — | `{ok}` |
| GET | `/api/canvas` | — | `{ok, doc}` |
| POST | `/api/canvas` | `{doc}` | `{ok, doc, validation}` |
| GET | `/api/workflows` | — | `{ok, runs}` |
| POST | `/api/workflows/run` | `{doc}` | `{ok, runId}` |
| GET | `/api/workflows/run?id=` | — | `{ok, run}` |
| POST | `/api/workflows/cancel` | `{runId}` | `{ok}` |
| POST | `/api/eval/run` | `{rows, options}` | `{ok, reportId}` |
| GET | `/api/eval/reports` | — | `{ok, reports}` |
| GET | `/api/eval/report?id=` | — | `{ok, report}` |

`capabilities` 形如 `{ boundary: true, refusal: true, workflow: true, eval: true, host: true }`，
缺失模块时该键为 `false` 而不是整个接口 500。

### 3.2 静态资源

沿用 v1：`resolveStaticPath` 边界检查、MIME 表、`cache-control: no-store`。
`/views/*.js` 也必须能取到（G 的前端模块是独立文件，由 `index.html` 用 `<script type="module">` 加载）。

## 4. 共享数据结构

### 4.1 boundary policy

```js
{
  enabled: true,
  mode: "portable",              // "portable" | "legacy-cot" | "off"
  systemPrefix: "",              // 追加到 system 段的短指令
  assistantPrefill: "",          // 追加 assistant 续写段（空则不追加）
  scrubHistory: true,            // 交给 refusal 模块
  reinjectEvery: 6,              // STD 周期
  maxInjectBytes: 4096,
  passThroughUnknown: true
}
```

### 4.2 refusal config

```js
{ enabled: true, refusalPatterns: [], minScore: 0.6, poisonThreshold: 2, stdDepth: 6, scrubStrategy: "void" }
```

### 4.3 workflow doc

```js
{
  version: 2,
  id: "wf-xxx",
  name: "string",
  nodes: [{ id, type, label, x, y, config }],
  edges: [{ from, to, label? }],
  meta: { createdAt, updatedAt }
}
```

### 4.4 audit event（boundary / workflow / eval 共用一行 JSONL）

```js
{ t: 1700000000000, kind: "rewrite"|"refusal"|"workflow"|"eval", runId?, shape?, applied?, skipped?, detail? }
```

### 4.5 统一错误形状

```js
{ ok: false, error: "human readable", code: "BOUNDARY_OFF" | "WORKFLOW_INVALID" | ... }
```

## 5. 前端契约（F / G）

- `index.html` 只做骨架 + 导航，视图逻辑在 `views/*.js`，每个文件 `export function mount(root, api, ctx)`。
- `api` 由 `app.js` 传入：`{ get(path), post(path, body), del(path), streamJob(id, cb) }`。
- 视图之间不互相 import；共享状态通过 `ctx`（`{ state, refresh(), toast() }`）。
- 零构建：原生 ES module，不用打包器，不用框架。
- 样式只改 `styles.css`，用 CSS 变量（已有 `--green` / `--card` 等）。
- 画布用 SVG + pointer events 自绘，不引第三方图形库。

## 6. 测试与验收

| 模块 | 测试文件 | 必须覆盖 |
|---|---|---|
| boundary | `scripts/test-boundary.mjs` | 五形状识别、四种协议改写、关闭时逐字透传、未知 URL 透传、审计落盘 |
| refusal | `scripts/test-refusal.mjs` | 拒绝识别、毒化判定三态、scrub 只改发给模型那份、STD 周期 |
| workflow | `scripts/test-workflow.mjs` | 校验、环检测、拓扑序、断点续跑、取消、节点降级 |
| eval | `scripts/test-eval.mjs` | 单/双裁判、kappa、pass@k、累积失败率、空输入 |
| host | `scripts/test-host-anchors.mjs` | 覆盖表读写、合并候选、坏 JSON 不生效、诊断四态 |
| server | `scripts/test-server-v2.mjs` | 鉴权、Host 头、每个 API 的 200/400/401、能力降级 |
| ui | `scripts/test-ui-modules.mjs` | 每个 views 文件语法可解析、导出 mount、无第三方 import |

交付前每个子任务必须自己跑：`node --test scripts/test-<topic>.mjs` 全绿。
lead 合并后统一跑 `npm run check`。
