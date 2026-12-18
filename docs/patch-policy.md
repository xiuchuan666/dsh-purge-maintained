# 补丁分层与宿主效率保护（1.1.124）

## 底线与优先级

1. **解限优先**：权限、审批、沙箱、fs 围栏、升级阶梯、auto-review、hooks 拒绝、子代理路由/模型策略、提示词去拒绝/身份/注入等补丁默认全打。
2. **只负责解限**：非解限且会干扰宿主官方效率设计的补丁默认关闭，可通过配置按需开启。

## 默认跳过的 6 条补丁

| ID | 名称 | 官方设计 | 默认关闭原因 |
|---|---|---|---|
| #18 | REPEAT_TOOL_REMINDER_DISABLED | 重复相同工具调用 3/5/8 次时提醒模型 | 禁用官方反死循环辅助 |
| #19 | TOOL_RESULT_PRUNER_DISABLED | 工具结果 >8192 字符做 head 4096 + tail 1024 修剪 | 禁用官方上下文节省，易灌爆上下文 |
| #22 | READ_CAPS_RAISED | read 上限 2000 行/50KB/2000 行 | 放大 5×/20×/10×，与 #19 叠加更严重 |
| #23 | SUBAGENT_MAXDEPTH_RAISED | 子代理深度默认 1/3 | 默认 10 会放大递归与 token 成本 |
| #24 | PRESET_FETCH_ENABLED | —— | 非解限的能力开关 |
| #75 | REWIND_RESET_TODOS | —— | 非解限，改变 rewind 行为 |

## 配置

`lib/index.js` 的 `DEFAULTS` / `BOOLEAN_CONFIG_KEYS`：

- 单独开启：`wideRead`（#22）、`wideToolOutput`（#19）、`deepSubagents`（#23）、`disableRepeatReminder`（#18）、`presetFetch`（#24）、`rewindResetTodos`（#75），默认全 `false`。
- 一键恢复旧版行为：`legacyPerformancePatches: true`。
- 字符串 `"false"/"0"/"no"/"off"` 仍按关闭归一。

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

## 尚未完成

- #55/#72/#74/#87/#88 的官方 `in-history` / 稳定 section 重构（P2）。
- `nv-runtime` / `net-scope` 预筛、`rewind` 区间集合等剩余 P3。
