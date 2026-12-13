# v2 引擎融合状态（2026-12-10）

对比分支：`dsh-purge-v2-engine`（提交 `dd70079` + `6d106c7`）与本仓 `main`。

## 已融合进本仓（源码级）

| v2 模块 | 本仓落点 | 状态 |
|---|---|---|
| `desktop/engine/refusal/scrub.js` | `lib/refusal-scrub.js`（原样移植）+ `lib/fetch-guard.js` | ✅ |
| `desktop/engine/refusal/poison.js` / `reinject.js` | `lib/refusal-guard.js` + `lib/prompt-std.js` | ✅ 等价实现 |
| `desktop/engine/boundary/*` | `lib/fetch-guard.js`：OpenAI Chat / Anthropic Messages / Gemini generateContent / OpenAI Responses 四形状 + 策略提升 + 历史清洗 + 诊断日志；完整引擎源码在 `desktop/engine/boundary/` | ✅ 源码已合入 |
| `desktop/engine/eval/*`（judge/metrics） | `desktop/engine/eval/`（源码与 42 单测已合入） | ✅ 源码已合入 |
| `desktop/engine/workflow/*` | `desktop/engine/workflow/`（源码与 47 单测已合入） | ✅ 源码已合入 |
| `desktop/engine/host/*`（anchor-overrides/drift） | `desktop/engine/host/`（源码已合入） | ✅ 源码已合入 |
| `desktop/server/*` | `desktop/server/`（源码已合入） | ✅ 源码已合入 |
| `desktop/ui/*` + 四视图 | `desktop/ui/`（15 单测已合入） | ✅ 源码已合入 |
| 模型画像 | `lib/model-profile.js`（源码与测试已合入） | ✅ |
| 桌面构建 | `npm run desktop:build` → `dist/dsh-purge-desktop-2.0.0-win-x64.zip`（34.4 MB，172 文件，所有模块 true） | ✅ 构建通过 |

## 测试

- v2 引擎测试：boundary 24、eval 42、ui 15、workflow 47、desktop-app 8，全部 pass。
- 全仓：4438 用例 / 4434 pass / 0 fail（4 skip）。
- 桌面构建：`modules` 全部 true，`missing=[]`，`errors=[]`。

## 运行时接入状态

- 插件 1.1.113 已接入：`fetch-guard`（四形状 + 策略提升 + 历史清洗）、`refusal-taxonomy`、`refusal-retry`、`prompt-std`。
- 桌面 2.0.0 是独立应用（C# 启动器 + 本地服务 + UI），不替换插件本体；插件负责宿主补丁/提示词，桌面负责引擎编排与可视化。
- 1.1.113 已热安装到 desktop profile，**重启宿主后生效**。

## 尚未完成

- 双裁判已可通过 `node scripts/dual-judge.mjs --report <json>` 对任意报告复评（规则裁判 + 一致率 + Cohen kappa）；尚未接入 eval CLI 的自动闸门。
- `desktop/engine/host` 的 anchor-overrides 尚未接进 `lib/patches` 的 apply 流程。
- 桌面 2.0 的 UI 尚未实机逐页点检（本轮只做了构建与模块测试）。
