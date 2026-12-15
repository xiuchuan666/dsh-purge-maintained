# 宿主 0.3.0（rc.1 / rc.2）适配记录：限制点、落点搬家与升级前置

> 1.1.115 适配 DSH 0.3.0-rc.1、1.1.116 复验 0.3.0-rc.2 时实测（官方 nightly 安装包 → 7z → `scripts/extract-asar.mjs`）。
> rc.2 与 rc.1 的补丁锚点逐条一致：rc.1 采的契约基线直接在 rc.2 树上 0 missing / 0 ambiguous，闸门 60/60。
> 这份只记「换版本时要知道的事实」，补丁本身的字面量在 `lib/patches/*.mjs`，门禁/契约在 `docs/patch-*.json`。

## 一、0.3.0-rc.1 新增或复活的限制点

| # | 位置 | 拦什么 | 处置 |
|---|---|---|---|
| 1 | `dsh-host-webserver/lib/index.js` `authPolicy/authorize` | **新**：路由缺省 `auth:"required"`，无凭据 401/403/503。旧版 `WebRoute` 根本没有 auth | 插件 13 条 exact + 2 条 prefix + `/redteam/api` 全部显式 `auth:"anonymous"`，准入仍由 `allowPluginRequest` / `bridgeGate` 把关（`lib/index.js`、`lib/http-routes.js`、`lib/redteam/ui.js`） |
| 2 | `dsh-sandbox/lib/index.js` 三连 throw + `approver.request` | 沙箱升级阶梯与授信（#13/#14 的旧锚点被上游改写） | 追加 0.3.0 形态的 replacement |
| 3 | `dsh-tools/lib/shared-<hash>.js` `serviceAsk` | 无审批服务/无 agent/无通道 → deny（#62 的落点从 `pipeline.js` 搬进带哈希的 shared 块） | `targetFiles` 改登记 shared 块（readdir 扫描）；旧 replacement 原样命中 |
| 4 | `dsh-tool-registry-ptc/lib/{index,types/ptc}.js` | run_code 沙箱加宽说明与教学句（#60 的包改名） | `targetFiles` 的 `tool-executor-ptc{,-types}` 键同时认新旧包；旧 replacement 原样命中 |
| 5 | `dsh-tool-subagent/lib/index.js` | 子代理显式选模型 / 列模型被策略拦（#91/#94 文案与错误类型换新） | 追加 0.3.0 形态的 replacement |
| 6 | `dsh-repeat-tool-reminder/lib/index.js` | 重复工具提醒重新注入（#18 回调签名变化） | 追加 0.3.0 形态的 replacement |
| 7 | `dsh-system-prompt/lib/index.js` | complete 段顶掉全部 section（#40 形态变化）；system 文本渲染从 `agent-loop` 搬到这里（#55/#87） | 追加 replacement；#55/#87 的 `file` 加 `system-prompt` 键 + `softFiles` |
| 8 | `dsh-system-prompt` 新增 `static inject = ['sessionProjections']` | **新**：组合里缺 `dsh-session-projection` 时 systemPrompt 永不挂载，插件 fiber 一直 pending（不报错） | 部署侧确认组合含该包；插件侧无改动 |
| 9 | `dsh-subagent/lib/index.js` `maxDepth` 默认 3→1 | **上游收紧**子代理深度 | #23 仍命中（改成 10） |
| 10 | `dsh-exec-host/lib/daemon.js` 沙箱判定 | 执行主机守护进程自带「无 runner 就拒绝裸跑 / 写按 writableRoots 围栏」 | 不补：策略驱动，#7 默认 danger-full-access 时 `runSandbox` 返回 enforcement none |

## 二、落点搬家（`lib/core.js` 的 `targetFiles`）

- `tool-executor-ptc` / `tool-executor-ptc-types`：同时认 `dsh-tool-executor-ptc`（≤0.2.2）与 `dsh-tool-registry-ptc`（0.3.0）。两棵树各自只存在一个包，不产生假漂移。
- `dsh-tools-pipeline`：0.3.0 的 `lib/pipeline.js` 只剩 2 行 re-export，真正实现在 `lib/shared-<hash>.js`（文件名带内容哈希）。新增 `dshToolsPipelineTargets()`：`pipeline.js` 仍是实现时照旧登记它（0.2.2-rc.5 也有一个不含审批逻辑的 shared 块），退化成垫片时改登记 shared 块。
- `system-prompt`：#55/#87 的落点从 `agent-loop` 搬来，两个键都进 `softFiles`（旧树/新树各自只命中一半，谁都不算漂移）。#88 追加一条 0.3.0 独有的 trace，避免 `after:[87]` 链在新树上永久 pending（pending 会让 reapply 每次启动都认为有活要干）。

## 三、升级宿主到 0.3.0-rc.1 的前置清单

1. **用户 profile 里引用了 0.3.0 已移除的包**：`~/.dsh/cordis.patch.yml` 的 `tool-office` 行（`@deepseek-ai/dsh-tool-office`，0.3.0 改名 `dsh-tool-document`，工具名 `office_*` → `document_*`）。不改会在加载 profile 时报错。0.3.0 另已移除 `dsh-tool-working-directory`、`dsh-client-ui-settings-plugins`、`dsh-personalized-recommendations`（本机其余 profile 未引用）。
2. **换树前跑契约闸门**：`npm run patch:contracts -- --check --tree <新 app 树>`（0.3.0-rc.1 用 `docs/patch-contracts.json`；0.2.2-rc.5 的树要加 `--contracts docs/patch-contracts-0.2.2-rc.5.json`）。
3. **换树只走 `npm run host:install`**（见 `docs/install-process.md`）；补丁在新树上由插件 Apply 写入，不要手工拷 `resources/app`。
4. **本机当前宿主仍是 0.2.2-rc.5**：1.1.115 同时支持两者（`dshTargets` 含 0.3.0-rc.1 + 全部旧版本），在旧宿主上 `verify-target` 仍 0 drifted。

## 四、怎么重新拿一棵 0.3.0-rc.1 树做验证

```bash
# 1) 官方 nightly feed 给出安装包与 sha512
curl -s https://download.deepseek.com/dsh-desk/feeds/win-x64/nightly.yml
# 2) 下载 + 校验 + 解包 + 解 asar（都在 .tmp- 前缀下，验完 npm run clean）
node scripts/extract-asar.mjs --asar <包>/resources/app.asar --dest .tmp-host030/asar --clean
# 3) 三件套
DSH_HOME=<空目录> node scripts/verify-target.mjs --ai-base .tmp-host030/asar/dsh/node_modules/@deepseek-ai --pad
node scripts/e2e-apply.mjs --src .tmp-host030/asar/dsh/node_modules/@deepseek-ai
DSH_HOME=<空目录> node scripts/patch-contracts.mjs --check --tree .tmp-host030/asar
```

> `DSH_HOME` 指到空目录是为了让 `preset-unrestricted` 这类用户层文件键不参与判定（否则本机 `unrestricted` 骨架会让 #76 报 drifted——那是既有问题，与 0.3.0 无关）。
