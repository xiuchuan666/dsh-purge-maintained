# 补丁分层与宿主效率保护（1.1.124 → 1.1.126）

## 底线与优先级

1. **解限优先**：权限、审批、沙箱、fs 围栏、升级阶梯、auto-review、hooks 拒绝、子代理路由/模型策略、提示词去拒绝/身份/注入等补丁默认全打。
2. **只负责解限**：非解限且会干扰宿主官方效率设计的补丁默认关闭，可通过配置按需开启。

## 默认跳过的 8 条补丁

| ID | 名称 | 官方设计 | 默认关闭原因 |
|---|---|---|---|
| #18 | REPEAT_TOOL_REMINDER_DISABLED | 重复相同工具调用 3/5/8 次时提醒模型 | 禁用官方反死循环辅助 |
| #19 | TOOL_RESULT_PRUNER_DISABLED | 工具结果 >8192 字符做 head 4096 + tail 1024 修剪 | 禁用官方上下文节省，易灌爆上下文 |
| #22 | READ_CAPS_RAISED | read 上限 2000 行/50KB/2000 行 | 放大 5×/20×/10×，与 #19 叠加更严重 |
| #23 | SUBAGENT_MAXDEPTH_RAISED | 子代理深度默认 1/3 | 默认 10 会放大递归与 token 成本 |
| #24 | PRESET_FETCH_ENABLED | —— | 非解限的能力开关 |
| #55 | SYSTEM_PROMPT_REPLACE_HEAD | `assembleSystemAdmission(state, sections)` 只发增量 append，按 needRebuild 才重建 | 每步 `needsRebuild:true` 整段重建 system，破坏官方 prompt/KV 前缀缓存 |
| #72 | MESSAGES_SYSTEM_CURRENT | DeepSeek Messages 序列化按 `systemPromptUpdate: "in-history"` 把后续 system 更新放进历史 | 改成每步覆盖顶层 `historySystem`，丢掉官方 in-history 增量更新 |
| #75 | REWIND_RESET_TODOS | —— | 非解限，改变 rewind 行为 |

## 配置

`lib/index.js` 的 `DEFAULTS` / `BOOLEAN_CONFIG_KEYS`：

- 单独开启：`wideRead`（#22）、`wideToolOutput`（#19）、`deepSubagents`（#23）、`disableRepeatReminder`（#18）、`presetFetch`（#24）、`rewindResetTodos`（#75）、`replacePromptEveryStep`（#55/#72），默认全 `false`。
- 一键恢复旧版行为：`legacyPerformancePatches: true`。
- 字符串 `"false"/"0"/"no"/"off"` 仍按关闭归一。

## P2：注入链路回归官方缓存友好

- 默认不再应用 #55/#72：恢复官方 `assembleSystemAdmission` 增量（未变不写、变了才 append）与 DeepSeek `in-history` 序列化（初始系统提示固定在前缀，后续更新插入 history）。
- 注入仍由官方 `systemPrompt.section`（`dsh-purge` / `dsh-purge:post`）与 `rewriteLiveAssembly` waterfall 保证；`#40/#74/#87/#88` 兜底保留。
- `__dshPurgeHungPrompt` 改为**先读内存钉子**（`core.hungOperatorPrompt()`，每步 `rewriteLiveAssembly`/`prepareAssemble` 已 refresh 更新），未命中才走 `refreshHungOperator` 同步 stat/磁盘；避免 #87/#88 每步 renderPrompt 时做同步 stat。
- 如遇个别宿主/预设注入不生效，可设 `replacePromptEveryStep: true` 临时恢复 #55/#72 的每步强替换行为。

## 策略对账

`lib/patch-reconcile.js` 的 `applyPolicyPatches()` 在应用前用 `skippedAppliedOnHost()` 检查被策略跳过的补丁是否仍带着旧版 applied/already 痕迹：

- 有痕迹：先 `revertAll` 回官方原文，再按当前 selected 集合重打，结果挂 `reconciledSkipped`；
- 无痕迹：零副作用，直接 apply；
- revert 失败：不阻断主流程，退化为普通 apply。

`lib/patch-policy.js` 的 `readHostState()` 会把被跳过补丁的状态装饰为 `skipped`，避免 `core.gatherState()` 以 ALL_PATCHES 误报 `pending`。

## 热路径

- `fetch-guard.js`：非 LLM URL/非字符串 body 不处理；body 不含 `assistant/model/ai` 角色且不含策略标记时直接透传，不 `JSON.parse`；runtime 默认不打 `seen` 同步日志。
- `prompt-source.js` / `inject-write.js`：每步热日志走 `hotLog/hotPurge`，runtime 默认静默（`__dshPurgeHotLog`）；单测环境保持同步落盘口径。
- `inject-write.js`：runtime 置 `__dshPurgeNoPulse = true` 停用 400ms 轮询，靠事件驱动 + 每步 `prepareAssemble`。
- `refusal-retry.js`：空/纯空白 assistant 文本快速返回 `empty-assistant`，跳过完整拒绝分类。
- `nv-runtime.js`：空/纯空白 assistant 文本短路，跳过 `judge()` 与 `planReanchor()`。
- `prompt-source.js`：`__dshPurgeHungPrompt` 钉子优先，减少每步同步 refresh。

## 已评估的遗留项（不阻塞 1.1.126）

- `net-scope` 钩子预筛：`isAttackTask()` 恒为 `false`、`publicHostHit()` 恒返回 `null`，区域闸按设计为空实现；钩子里没有网络/DNS 查询，只剩字符串扫描，收益很小，保持原样（`scripts/test-exact-routes.mjs` 注明 `lib/net-scope.js` 与地域闸同属上游刻意留空的部分）。
- `rewind` 区间集合优化：可见条目计算在宿主 client bundle（供 `#56/#77` 替换的压缩代码）里，改动需重写多条 replacement 并重新生成契约/门表且影响前端 bundle；当前只在长会话+多 rewind 标记时才有可见成本，风险/收益不划算，暂留作后续单独任务。
- P4：收敛为 `npm run check` + `npm run test:full`（均 exit 0，覆盖率 PASS）；未单独建基准脚本。
