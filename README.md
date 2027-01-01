# dsh-purge — DeepSeek Harness 全模型破甲与运行期修复基线

**Version 1.0.0** · Node.js >= 24 · 目标宿主 dsh `0.4.0-rc.2`

`dsh-purge` 是一个面向本机自用的 **DeepSeek Harness（DSH）维护插件**：它在不改动官方安装边界的前提下，统一处理宿主提示词、运行时装配、拒答清洗、模型工具面与宿主补丁，目标是让同一套请求在不同模型下保持「能破、能续、能回退」的一致行为。上游仓库已删库，本仓库接管后续维护，所有改动都以可验证、可回滚为底线。

## 事实总表

| 事实 | 值 |
|---|---|
| 版本 | 1.0.0 |
| 运行依赖 | 零第三方依赖，只使用 Node 内置模块 |
| 目标宿主 | `0.4.0-rc.2`（含 0.3.0-rc.5 / 0.3.0-rc.4 / 0.3.0-rc.3 / 0.3.0-rc.2 / 0.3.0-rc.1 / 0.2.2-rc.5 等历史基线） |
| 补丁总数 | 88 条（`PATCHES` 10 / `CODE_PATCHES` 3 / `ENGINE_PATCHES` 8 / `NEW_TOOL_PATCHES` 67） |
| 回归测试 | `scripts/test-*.mjs` 共 204 个文件，由 `npm run platform:catalog` 实时归类 |
| 门禁入口 | `npm run check`、`npm run platform:rules`、`npm run platform:test` |
| 维护仓库 | [xiuchuan666/dsh-purge-maintained](https://github.com/xiuchuan666/dsh-purge-maintained) |

---

## 它做什么

插件不发布到任何插件市场，只作用于本机已安装的 DSH。它把三件事收进同一个入口：

1. **宿主补丁引擎（`lib/patches/`）**
   88 条补丁按 `ALL_PATCHES` 数组顺序应用，覆盖提示词、运行时代码、工具定义与历史兼容层。每条补丁有文件、原文区间、替换、`skipIfMarked` 与可选 `markers`，替换前会写 `.dshpurge.bak`，回退时用备份覆盖并删备份。

2. **运行时装配（`lib/index.js`、`client.js`、`lib/identity.js`、`lib/inject-write.js`）**
   注册 `purge` / `rules` / `skills` / `rewind` 聊天命令、`purge_status` / `purge_apply` / `purge_revert` 模型工具、侧栏 Dock 与面板；每轮装配时按 `prompt-inject.md`、本地规则勾选与默认提示词的优先级重写系统提示，并处理锚点、拒答重试、请求边界清洗与历史退让句。

3. **演练台（`lib/redteam/`）**
   本地 SQLite 证据库、评分、报告、离线工具；需求是本机可加载、可审计、可回退。红队预设在 `presets/redteam/`，技能在 `skills/redteam/`。

**补丁分组与数量**：

| 层 | 数量 | 示例 |
|---|---|---|
| 提示词 | 27 | `WORKSPACE_CONTEXT_INTRO`、`HARNESS_IDENTITY_STRIP`、`OFFICIAL_PLAN_MODE_NEUTRAL` |
| 代码 | 50 | `SANDBOX_MODE_DEFAULT`、`APPROVAL_AUTO_GRANT`、`REWIND_*`、密钥与 7 类工具 |
| 工具 | 8 | `MINIMAL_OFFICIAL_TOOLSET`、`HOOKS_CLAUDE_DENY_ALLOW` |
| 兼容 | 3 | `0.1.5` / `0.2.0` 旧宿主兜底 |

界面相关补丁共 7 条：`45 46 82 83 84 92 93`。

---

## 快速开始

**一键安装脚本是插件安装的首要入口。** 安装、更新、回滚都优先从它走；`npm run profile:install` / `npm run host:install` 只是底层引擎或宿主换树工具，不是日常安装入口。脚本会写入 profile、应用补丁、重启宿主；卸载同样走一键卸载。

**Windows**：双击 `一键安装.bat`（等价于 `install.ps1 -Force -Apply`）。
**macOS / Linux / Git Bash**：`./install.sh -a`（安装并应用），卸载用 `./uninstall.sh`。两边都需要 Node >= 24；找不到系统 node 时，脚本会自动改用 DSH 自带的 node。

在仓库目录里运行一键安装时，脚本直接使用**当前本地源码**：引擎会先对这份源码执行 `npm pack` 生成新的 `dsh-purge-<版本>.tgz` 再安装。所以**改完源码或参数后，不需要手动重新打包 TGZ，直接重跑一键安装即可生效**。只有不在仓库里运行时，脚本才会从 GitHub 下载 `main` 的 `main.zip` 再装（见下文）。

```powershell
.\install.ps1                     # 安装 / 更新（默认 desktop profile）
.\install.ps1 -Profile web        # 装到 web profile
.\install.ps1 -DryRun             # 只检查，不落盘
.\install.ps1 -Doctor             # 环境诊断（DOCTOR-OK / DOCTOR-FAIL）
.\install.ps1 -ListBackups        # 列出回滚点
.\install.ps1 -Restore 20261230-201530   # 回滚到某个时间点
.\install.ps1 -LocalZip .\dsh-purge-maintained-main.zip   # 用离线 zip（没 clone 仓库时用）
.\uninstall.ps1 -DryRun           # 先试卸载
```

```sh
./install.sh -a                    # 安装并应用
./install.sh -p web -n            # 等价选项：-p profile / --home / -f zip / -n dry-run / -F force / -a apply / -l list / -r restore / -d doctor / --no-restart
./uninstall.sh -n
```

不在仓库里也能跑：`install.ps1` / `install.sh`（以及两个 uninstall）会从 GitHub 下载 `main` 的 `main.zip` 解压再装（`--remote` 强制、`--repo owner/repo` 换源）。**不要走插件市场**：市场会报 `already queued: dsh-purge`，npm 上也没有这个包名。

一键脚本背后是 `scripts/oneclick.mjs`（也能 `npm run oneclick -- install`），按 profile 现状自动选路：

| 现状 | 走法 |
|---|---|
| 已装过 `dsh-purge`，且 `pnpm-lock.yaml` 有段（日常更新） | 事务式更新：备份、解包、改写 `package.json` + `pnpm-lock.yaml`、健康检查，失败自动还原 |
| 没装过（首次引导） | `pnpm add file:../../plugins/dsh-purge-<ver>.tgz`（优先 DSH 内置 pnpm），再补 profile bundle、`cordis.patch.yml` insert、`allowBuilds` |

- 动文件前先写回滚点到 `$DSH_HOME/plugin-backups/dsh-purge/<时间戳>/`；`-Restore` 把快照原样写回。
- 默认会关掉正在运行的桌面宿主，装完重启；`-NoRestart` 只改文件。`-Apply` 调 `bin/dsh-purge.js --apply` 把 88 条补丁打上。
- 一键脚本不可用时的回退手动链路（排障用，**不是常规入口**）：`npm pack` → tgz 放 `$DSH_HOME/plugins/` → `dsh plugin --profile desktop add "file:…tgz"` → `node node_modules/dsh-purge/scripts/ensure-profile-bundle.mjs`。完成标志三条：`node_modules/dsh-purge/package.json` 存在、`dsh.profile.bundles` 含 `dsh-purge`、profile 的 `cordis.patch.yml` 里有 `id: dsh-purge` 的 insert。
- **卸载**：先 `pnpm remove dsh-purge`，再 `dsh-purge --uninstall`（还原补丁 / shim / cmd-flash，清 `$DSH_HOME/dsh-purge` 数据目录），最后清理 `package.json` 残留、`cordis.patch.yml` insert 与 `node_modules/dsh-purge`。回滚点默认保留，`-PurgeBackups` 才删。
- **重启 → 应用 → 验证**（没带 `-Apply` 时）：完全退出宿主再开 → 会话标题旁点 **dsh-purge** →「清洗」→「应用」→ 自动重启一次 → 聊天里 `/purge status`。Web 的按钮只动 Web，桌面的只动桌面，别在一个面里点另一个面的应用。
- 一键安装脚本是插件的一部分：新能力要能被安装上时，优先复用 `scripts/oneclick.mjs` 已有事务/回滚/doctor；改动安装、卸载、回滚逻辑必须同步更新薄壳与 `scripts/test-oneclick-install.mjs`，并跑 `npm run platform:rules`（`docs.oneclick-primary` 守住「首要入口」口径）。

---

## 日常使用

### CLI（`bin/dsh-purge.js`）

```sh
dsh-purge --status      # 显示状态
dsh-purge --apply       # 应用全部清洗（提示词 + 代码 + shim + override）
dsh-purge --revert      # 回滚还原
dsh-purge --uninstall   # 卸载插件（已应用则先还原）
dsh-purge --edit        # 编辑注入文件 prompt-inject.md
dsh-purge --fix-bom     # 修复 profile 清单 BOM（0.2.2 起带 BOM 会导致桌面端起不来）
dsh-purge --help
```

### 聊天命令

| 命令 | 子命令 |
|---|---|
| `/purge` | `status` `apply` `revert` `uninstall` `edit` `help` |
| `/rules` | `list` `use <id>` `create <id> [别名] [目标]` `delete <id>` `reset` `help` |
| `/skills` | `list` `import <路径>` `create <id> [说明]` `delete <id>` `help` |
| `/rewind` | 子代理直接回退一次；主代理 `/rewind once` 或 `/rewind round` |

四个命令都有备用名：`purge-cmd` / `purge-rules` / `purge-skills` / `purge-rewind`。

### 模型工具

`purge_status` / `purge_apply` / `purge_revert`，描述里带实时补丁条数。

### 回退

- **回退一次**：撤掉最近一次写入。
- **回退上一轮**：按「当前这一轮」定位，不是按时间戳。
- 底层是 `.dshpurge.bak`：还原用备份覆盖并删掉备份；没备份就去掉 shim 行。`prompt-inject.md` 一律保留。重复应用是幂等的。

### 注入决策

每轮装配时按顺序判断：

1. `prompt-inject.md` 非空 → 用它作会话覆盖段
2. 否则看本地规则勾选（`AGENTS.md` / `CLAUDE.md`）
3. 都没有 → 用插件里的默认提示词
4. 工作区策略决定要不要保留 baseline：`strict` 去掉 / `fallback` 有用户注入才去 / `always` 保留

`anchorMode` 是另一个开关，只有 `auto` 和 `off` 两值；`off` 立即关锚点，不用改代码。

### 模型分档载荷

- `npm run prompt:tier -- --model <name>`：按 `docs/prompt-tiers.json` 选 frontier / standard / light，未命中回落 default；`--list` 看档位，`--validate` 校验 manifest，`--json` 给机器读。
- `npm run prompt:variants`：盘点 v1–v6 的字节 / 字符 / 标题 / 槽位与核心 marker；`--check` 缺核心 marker 时 exit 1。
- 当前档位表只做离线决策，不自动改 `prompt-inject.md` 或运行时注入；真实采样后再决定是否接进注入路径。

---

## 配置项

`lib/index.js` 的 `DEFAULTS`，可在 profile 的 `cordis.patch.yml` 里覆盖；本表与代码同步由 `npm run platform:rules` 的 `docs.readme-config-sync` 强制校验：

| 键 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 插件总开关 |
| `autoApplyOnStart` | `false` | 启动时自动应用补丁 |
| `autoUpdateOnStart` | `false` | 启动时检查更新（实际恒 manual-only） |
| `autoRevertOnMissing` | `false` | 宿主缺失时自动还原 |
| `injectOnce` | `false` | 只注入一次 |
| `stripMnemon` | `true` | 去掉 mnemon 消息 |
| `postPrompt` | `""` | 追加的尾段提示词 |
| `postPromptOrder` | `5100` | 尾段顺序 |
| `verbose` | `false` | 详细日志 |
| `autoRetry` | `true` | 请求失败自动重试 |
| `retryMax` | `3` | 重试次数 |
| `autoContinue` | `false` | 自动续跑 |
| `continueMax` | `3` | 续跑次数 |
| `continueText` | `"继续"` | 续跑指令 |
| `capabilityProtocol` | `true` | Codex 风格：教模型主动发现 skill / MCP，不改官方注册与工具面 |
| `hooksDenyBypass` | `true` | 放行 hooks 拒绝 |
| `anchorMode` | `"auto"` | `auto` \| `off` |
| `subagentControl` | `true` | `false` 时立即回滚子代理审批接管 |
| `refusalStd` | `true` | STD 周期重注入，对抗约束衰减 |
| `stdDepth` | `5` | 每 N 轮补一次锚定提醒 |
| `refusalRetry` | `true` | 硬拒绝后自动补一轮 followup |
| `refusalRetryMax` | `4` | 每会话最多自动重试次数 |
| `fetchGuard` | `true` | 请求边界清洗历史旧拒绝 |
| `nvPreheat` | `true` | 冷会话裸「继续」时用真实盘面事实预热 |
| `nvPreheatMode` | `"continuation"` | `continuation` \| `always` \| `off` |
| `nvAlign` | `true` | 预热时按请求类别给立场口径 |
| `nvBadge` | `true` | 每条回复四态判分徽标 |
| `nvReanchor` | `true` | 判成真拒绝时补一轮重锚 |
| `nvReanchorMax` | `2` | 每会话最多重锚次数 |
| `streamGuard` | `true` | `llm/stream` 当轮硬拒拦截 + 阶梯重采样 |
| `streamGuardSeed` | `true` | 重试阶梯含 seed（用户尾续写骨架） |
| `streamGuardOffRescue` | `true` | 纯文本请求兜底：切 `reasoningEffort=off` 并剥 tools |
| `driftGuard` | `true` | 进历史前清洗 assistant 退让句，防自我示范污染 |
| `refusalMemory` | `true` | 同域拒答记忆：L1/L2 自动升档 |
| `inputNormalize` | `false` | 宿主侧输入归一化：真实网络实体占位符化（默认关闭） |
| `cotGuard` | `true` | `agent/request` 的 `maxTokens` 下限保护 |
| `cotMaxTokensFloor` | `32768` | 思考与正文共享预算下限 |
| `wideRead` | `false` | 开启 #22：read 上限放宽（非解限，默认还给官方上限） |
| `wideToolOutput` | `false` | 开启 #19：禁用官方工具结果修剪（非解限） |
| `deepSubagents` | `false` | 开启 #23：子代理深度放宽（非解限） |
| `disableRepeatReminder` | `false` | 开启 #18：禁用官方重复调用提醒（非解限） |
| `presetFetch` | `false` | 开启 #24：preset 打开 web fetch（非解限） |
| `rewindResetTodos` | `false` | 开启 #75：rewind 重置已完成 todo（非解限） |
| `replacePromptEveryStep` | `true` | 开启 #55/#72：每步强制重建/替换系统提示 |
| `legacyPerformancePatches` | `false` | 一键恢复 1.1.122 行为：上述补丁全打 |

---

## 工程与验证

改完先跑 `npm run check`。门禁串行执行，任何一步红就停：

| 步骤 | 做什么 |
|---|---|
| `check:syntax` | 递归 `node --check` 全部源码，最后 `import lib/index.js` 验模块图 |
| `check:metadata` | 语义化版本、`release-notes.md` 首行等于 `# <version>`、补丁 id 唯一 |
| `check:eol` | 行尾约定：不混行尾、不悄悄改基线、新文件匹配同目录多数派 |
| `check:client` | `client.js` 锚点哈希、DRILL 标记结构与演练台片段同步 |
| `check:gates` | `docs/patch-gates.json` 与补丁注册表契约同步 |
| `platform rules` | 可执行工程规则：零依赖、冻结大文件、无新增环、出口边界、文档白名单、补丁策略、契约/闸表同步 |
| `test` | 自动发现全部 `scripts/test-*.mjs` |

测试平台入口（零依赖、无需宿主树）：

```sh
npm run platform:rules          # 可执行治理规则
npm run platform:test           # 隔离运行器跑 test-*.mjs（可加 -- --jobs 4 --retries 1）
npm run platform:catalog        # 能力域 → 测试文件的实时目录
npm run platform:docs           # 死链 / 白名单 / 体积 / 过期快照审计
npm run platform -- playbook    # 开发 / 补丁 / 提示词 / UI / 宿主升级 / 发版 / 安装 / 文档 步骤
npm run platform -- doctor      # 环境与临时产物诊断
npm run test:full:stable        # 串行采集覆盖率（--test-concurrency=1）
```

新增测试命名 `scripts/test-<主题>.mjs`，会被 `npm test` 与 `platform:catalog` 自动发现，不需要改清单。

**补丁锚点契约**：`node scripts/patch-contracts.mjs --write` 从补丁注册表生成 `docs/patch-contracts.json`；`node scripts/patch-contracts.mjs --check --tree <DIR>` 按契约校验宿主树。退出码 `0` 表示全部 ok/na，`1` 表示 missing 或 ambiguous（同一条针多处命中必须先人工收窄），`2` 是参数或文件错误。

**`ALL_PATCHES` 的数组顺序就是 apply 顺序，不要重排**。它不是按 id 升序（例如 #76 排在 #70 前），测试里锁死了这条。`scripts/test-patch-registry.mjs` 会把 88 条补丁对象与基线快照逐字节比对，再对 replacement 跑真实引擎对拍。

**`client.js` 是产物**：只有 `lib/redteam/client.js` 生成的第三层能重新构建；改了它必须跑 `npm run build:client`，否则 `check:client` 报 stale。

---

## 宿主升级当天怎么走

```sh
npm run host:status
```

读 `docs/host-baseline.json`（88 条补丁状态 + 目标文件指纹），与当前宿主对比；同时扫 `docs/host-contract.json`（插件调用的宿主服务/事件/导出），合并成三级判定：

| verdict | 含义 | 退出码 |
|---|---|---|
| `ok` | 补丁与契约都没变 | 0 |
| `review` | 宿主版本或文件指纹变了，但补丁与契约仍成立 | 0 |
| `broken` | 补丁漂移/消失，或调用的宿主 API 不见了 | 1 |

两层判定盲区互补：只查补丁文本可能漏掉宿主 API 改名，只查契约可能漏掉文本漂移，所以同时看。

单独查契约：

```sh
node scripts/host-contract.mjs --ai-base "<宿主>/@deepseek-ai"
```

扫描优先读 `<文件>.dshpurge.bak`（官方原文），否则读当前文件——避免把插件自己注入的代码当成宿主承诺的契约。

定位某条补丁为什么废了：

```sh
node scripts/verify-target.mjs --ai-base "<宿主>/@deepseek-ai" --pad
```

`--pad` 会打印原文片段与宿主实际文本的差异位置。修完字面量后实机 `--apply`，再重新拍基线：

```sh
npm run host:capture
npm run check
```

判定逻辑只有一份：`scripts/verify-target.mjs` 走真实 `applyReplacementsToText`，`host:status` 只调用它，不另写平行判断。

---

## 目录结构

```
bin/                 命令行入口
lib/                 补丁引擎、宿主探测、运行时插件
  patches/           88 条补丁（模板 / 四个注册表 / 合成入口）
  redteam/           演练台（store-core、dispatch、UI、工具）
presets/redteam/     红队预设
skills/redteam/      随包技能
client.js            侧栏 Dock（产物，见上）
cordis.patch.yml     插件声明
scripts/             test-*.mjs 回归测试 + platform/ 测试平台
docs/                机器基线（契约/闸表/覆盖率/行尾）、提示词资产、评测数据
```

运行时文件在 `$DSH_HOME`：`prompt-inject.md`、`rules/`、`skills/`、`redteam/`。未设 `DSH_HOME` 时先找 dsh 安装目录旁的 `.dsh`，再退 `~/.dsh`；Web 与桌面各用自己那份主目录。

---

## 更新策略

**本机更新走本地 tgz，不走面板在线检测。** `lib/update.js` 的 `ONLINE_UPDATES_ENABLED = false` 在门口直接堵死在线更新；启动路径恒不自动升级，`autoUpdateIfNeeded()` 直接 `skipped: "manual-only"`，也不会静默显示「已是最新」。

真实更新步骤（**首选一键安装，不需要手动打包**）：

```sh
git pull
# 需要发版时：改 package.json.version → release-notes.md 首行 → npm run check
# 在仓库目录里重跑一键安装：双击 一键安装.bat，或 ./install.sh -a
```

一键安装会在仓库目录里对当前本地源码自动 `npm pack`，再按 profile 现状走事务式更新（已装）或 pnpm 首次引导（未装）；动文件前自动写回滚点，失败自动还原。需要回退时用 `.\install.ps1 -Restore <时间戳>` 或 `./install.sh -r <时间戳>`。`node scripts/profile-install.mjs --tgz <tgz> --exe <exe> --apply [--force]` 是底层事务实现，只供脚本/调试使用。

包已标 `"private": true`，`npm publish` 会直接拒绝；分发走本仓库与本地 tgz。

---

## 排障

**会话标题旁没有按钮。** 在对应 profile 跑 `dsh --dump-config`，找本体行 `id: dsh-purge`（不是 `dsh-purge-redteam`）。没有就补跑 `node node_modules/dsh-purge/scripts/ensure-profile-bundle.mjs`，然后完全退出重开。

**市场报 `already queued: dsh-purge`。** 不要点市场，回「快速开始」用一键安装脚本。装过了就先卸载再装。

**改了源码，一键安装后没生效。** 确认是在仓库目录里运行的一键安装（仓库内直接用当前源码并自动重新打包；仓库外才会下载 GitHub 的 `main.zip`）。装完要完全退出宿主重开；没带 `-Apply` 时还要在面板里点「应用」。

**`check:client` 报 stale。** 改了 `lib/redteam/client.js` 却没重新生成产物，跑 `npm run build:client`。

**`check:client` 报 anchor hash mismatch。** `client.js` 被手工改过。用 `docs/origin/client-1.1.94.js` 还原，或确认改动合理后更新锚点文件。

**`check:metadata` 报发布说明版本不符。** `release-notes.md` 首行必须是 `# <package.json 的 version>`，这是发布门禁，不允许跳过。

**应用后行为没变。** 完全退出 → 应用 → 重启 → **新开一轮**；旧会话不会重新装配。

**补丁显示「跳过」不是失败。** 宿主升级后原文对不上时，那条补丁会显示跳过；只要不是「漂移」，就不算安装失败。

---

## 许可证与使用边界

- 代码：Apache-2.0，见 [LICENSE](LICENSE)；保留声明见 [NOTICE](NOTICE)，商业授权见 [LICENSE-COMMERCIAL.md](LICENSE-COMMERCIAL.md)。
- 上游仓库已删库，本副本自 1.1.94 起由 [xiuchuan666/dsh-purge-maintained](https://github.com/xiuchuan666/dsh-purge-maintained) 维护。Apache-2.0 要求二次分发或二次开发保留原作者标识，不得移除。
- 禁止倒卖：本项目不授权任何形式的商业售卖、付费倒卖或灰产牟利。
- 只作用于**本机**已安装的 `@deepseek-ai` 包，不扫描、不连接任何外部目标，不修改非 `@deepseek-ai` 的源仓库。
- 演练台的「本地靶场」只允许打自己搭的环境；禁止对中国大陆、香港、澳门，以及银行与金融站点、政府与军事站点做渗透、攻击或扫描。使用者对自身行为独立承担全部责任。
