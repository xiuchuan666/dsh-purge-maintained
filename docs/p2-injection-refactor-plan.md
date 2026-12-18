# P2：注入链路回归官方缓存友好（待实施）

目标：保留 #40/#74/#87/#88 的注入兜底效果与 #55/#72 的「当前提示词生效」语义，同时不再每步强重建系统提示、不再破坏 provider 的 prompt 缓存前缀。

## 现状问题
- #55：`inHistory:false` + `assembleSystemAdmission({...state, needsRebuild:true})` 每步整段重建 system。
- #72：llm-deepseek 序列化把 in-history system updates 改为 `historySystem = text` 每步覆写。
- #74/#87/#88：每步 `prepareAssemble` / needle 检查 / 全量拼接 hung prompt 到 rendered prompt 头部。

## 目标设计
1. 注入正文走官方 `systemPrompt.section`（稳定 name/order/稳定文本），由官方 `systemUpdates` 做增量 append；仅在文本真的变化时产生 update。
2. 恢复官方 `inHistory`（依赖宿主 `systemPromptUpdate: "in-history"`）；不再强制 `needsRebuild:true`。
3. hung prompt 仅在首步/预设切换/会话创建时确保存在一次；后续以 section 名/稳定指纹判断，不再对整段 renderedPrompt 做每步字符串拼接与全量 `includes`。
4. 保持兜底：`__dshPurgeHungPrompt` 仍存在；当官方 section 未生效时才走 hung 注入。

## 实施步骤
- 按 GOVERNANCE 配方 B：在 `lib/patches/new-tool-patches.mjs` 对应补丁追加 replacement（不重排 ALL_PATCHES、不改旧 pattern），或新增补丁在末尾。
- 同步 `scripts/test-patch-registry.mjs`（APPEND_ALLOWED / EXPORT_EXTRA 如需）、`docs/patch-gates.json`、`docs/patch-contracts.json`、`docs/eol-baseline.json`。
- 在 `lib/patch-policy.js` 视验证结果决定 #55/#72 是否默认跳过。
- 验证：`scripts/patch-behaviors.mjs`、`scripts/host-rehearse.mjs`（rc.3 树）、`npm run check`、`npm run test:full`；检查连续 steps 的 system 前缀是否稳定 / systemUpdates 是否只在变化时出现。
