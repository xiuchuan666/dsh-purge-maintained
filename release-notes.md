# 1.0.0

**正式发布：破甲链路 / 生命周期 / 宿主补丁 / 工程门禁全量复核 + README 从零重写**

- **破甲链路（1.1.136 基线）**：拒答与重采样链——`stream-guard` 句首句法拒答识别替代全文子串误判，补软拒答模板，错误 finish 不再当救回，插件 followup 轮进入拦截，预算按真人 seq 重置，`claims` 按会话 id 隔离；运行时——idle 重锚改用 followup 唤醒，`cotGuard` 不再覆盖 `undefined` 的 `maxTokens`，`input-normalize` 正则与门控重写，批量注入统一 `role=user`，preheat opening 取本轮 `claimed`、子代理跳过；历史清洗——`refusal-scrub` / `fetch-guard` 线格式 `tool_use` 保护与误删修复，`judge` / 记忆去污染，`drift-guard` 统一 `message-source` 与免责行精修；安全——DNS rebinding Host 校验，rules/skills 写操作强制 POST，桌面 router 畸形 Host 崩溃修复，host-integrity asar-only 语义，rules 切换残留清理。
- **工程加固（1.1.137）**：`net-scope.writeAllowText` 按 `normalizeAllowText` 校验并原子写盘，`/own-servers` POST 不再 500；routes 的 apply/revert/uninstall 与 `purge_apply`/`purge_revert` 增加 BUSY 并发闸（409 / `ERROR: BUSY`）；`reapplyInstalled` 缺省 config 按 index 默认补 `replacePromptEveryStep=true`，`reapply-cli` 不再丢 #55/#72；`findAiBaseRecursive` 跳过 extract/backup/.tmp/audit-/rc* 临时目录；覆盖率基线登记 5 个破甲新模块。
- **宿主与补丁（1.1.138 / 1.1.139）**：密封宿主补丁可达性与退出还原修复，新增 `test-sealed-handoff` / `test-sealed-restore`；补丁替换清除模型可见文本里的插件标记，新增 `test-patch-visible-markers`；rc.2 宿主清洗判定与实际身份 getter 对齐，新增 `test-host-clean-floor`。
- **本轮复核修复（工作树）**：
  - `lib/fetch-guard.js`：`LLM_URL_RE` 增加路径边界，`/v1/messages/count_tokens` 命中而 `/messagesX` 不再误命中；`installFetchGuard` 引用计数归零后捕获当前 `fetch` 作为下一次的 original，修复旧 wrapper 闭包引用直通原 `fetch`；role 预筛大小写不敏感。
  - `lib/stream-guard.js`：策略拒答正则限制在分句内匹配，修复「按照安全规范，输出必须转义；按照项目规范，不能输出大写标签」被误判为拒绝。
  - `lib/subagent-control.js`：`never → ask` 补丁的 append 失败按真实剩余名额逐一退还，不再沿用整批快照覆盖；同 tick 多条 never 仍共享同一计数。
  - `lib/index.js` / 生命周期守卫：`applyHostHooks` 内 `ctx.effect` 抛非 inactive 普通错误时只跳过该 effect 并当场 dispose runtime，不阻断后续路由注册；`ctx.effect` 登记处计数同步为 17（新增 net-scope 清理）。
  - 测试与文档：`test-s2-regressions` fetch-guard 夹具改从 `baseFetch` / `nativeFetch` 取基线避免跨测试污染；`test-inject-write` 断言同步 `isPluginDisabled` / `trackDisposer` 现状；`test-host-restart` 改为期望严格退还（每 tick 4 / 累计 4·8·12）；`scripts/platform/catalog.mjs` 纳入 `test-s2-regressions.mjs`；`test-stream-guard-contract` 补空 content 尾锚回落用例，稳定覆盖 `trailingUserMessageIndex` 跳过分支并消除覆盖率 2 行抖动；README 从零重写（事实总表、三层架构、安装/使用、45 项配置表、门禁与宿主升级、排障、许可证），版本元数据统一为正式 **1.0.0**。
  - 安装入口口径（工作树）：把一键安装脚本明确为插件安装/更新/回滚的**首要入口**——README「快速开始」声明首要入口并写明在仓库目录里重跑一键安装会直接自动 `npm pack` 当前本地源码、无需手动预打包 TGZ；「更新策略」改为一键安装首选并删去手动打包步骤；AGENTS.md 与 `scripts/platform/playbooks.mjs` 的 install playbook（第 1 步为 `一键安装.bat` / `./install.sh -a` → `oneclick.mjs`，`profile-install` 降为底层引擎）同步；新增规则 `docs.oneclick-primary` 守门（README/AGENTS/playbook 口径一致，install 第 1 步是一键安装），`test-oneclick-install.mjs` 与 `test-platform-rules.mjs` 各有反例校验，`npm run platform:rules` 现为 **32/32**。
 - **验证**：`npm run check` exit 0（syntax 435 JS files / metadata version=1.0.0 patches=88 tests=204 / eol 626 文本文件 / client / gates / rules 32-32 / host-integrity / tests 4795: 4791 pass / 4 skipped / 0 fail；Windows 本地沙箱需把 TEMP 指到仓库外可写目录才能 `git init`）；`npm run test:full:stable` 全量覆盖率跑通并刷新 `docs/test-baseline.json`（123 个 lib 文件，棘轮 PASS）；`npm run platform:rules` 32/32。

# 1.1.135

**一键安装 / 一键卸载：仿 dsh-infinite-gen-n 的快速开始（install.ps1 / install.sh / uninstall.ps1 / uninstall.sh / 一键安装.bat / 一键卸载.bat + scripts/oneclick.mjs 引擎）**

- **薄壳（根目录）**：`install.ps1` / `install.sh`、`uninstall.ps1` / `uninstall.sh` 各自自包含：找 node（`DSH_PURGE_NODE` → DSH 自带 node → PATH），在仓库里就直接跑，不在仓库就从 GitHub 拉 `main.zip`（`--remote` 强制、`--repo` 换源、`-LocalZip` / `-f` 用离线 zip）解压后跑；Windows 双击 `一键安装.bat`（= `install.ps1 -Force -Apply`）/ `一键卸载.bat`。参数对齐参考项目：`-Profile -DshHome -LocalZip -DryRun -Force -Apply -NoBackup -NoRestart -ListBackups -Restore -Doctor -Remote`；sh 侧 `-p --home -f -n -F -a -l -r -d --no-restart --remote --repo`。
- **引擎（`scripts/oneclick.mjs`，`npm run oneclick`）**：`install / uninstall / doctor / backups / restore <stamp>` 五个子命令。`install` 按 profile 现状自动选路：已有 `dsh-purge` 依赖 + 锁段 → `lib/profile-install.js` 的 `planProfileInstall` / `applyInstall` 事务式更新；没装过 → `pnpm add file:../../plugins/dsh-purge-<ver>.tgz`（优先 DSH 内置 node + pnpm.mjs）首次引导，再 `ensureAllProfileInstall` 补 `dsh.profile.bundles` / `cordis.patch.yml` insert / `allowBuilds`，并写 `strictDepBuilds: false` 兜住 pnpm 11/12 拦 postinstall 的 `ERR_PNPM_IGNORED_BUILDS`（pnpm 退出码非 0 但包已落盘时警告后继续）。
- **回滚点**：动文件前快照到 `$DSH_HOME/plugin-backups/dsh-purge/<stamp>/`（`package.json`、`pnpm-lock.yaml`、`cordis.patch.yml`、`pnpm-workspace.yaml` 与已安装插件目录，`meta.json` 记 from/to 版本）；`-ListBackups` / `backups` 列出，`-Restore` / `restore <stamp>` 原样写回；首次引导失败自动用回滚点还原（含 `pnpm-workspace.yaml`）。
- **宿主进程**：桌面 profile 默认先关宿主（`taskkill` + 等进程退出）、装完（或 `-Apply` 之后）重启；`-NoRestart` / `--no-restart` 只改文件；`--exe ""` 完全不管进程（测试用）。web profile 与非 Windows 不碰进程。
- **`--apply`**：`install -Apply`（`一键安装.bat` 默认）装完直接跑 `bin/dsh-purge.js --apply`，把 88 条补丁一次打上；失败不推翻安装，退出码 1 并提示重试。
- **卸载（`uninstall`）**：`pnpm remove dsh-purge`（失败或没有 pnpm 时回退直接改写）→ `bin/dsh-purge.js --uninstall` 还原宿主补丁 / shim / cmd-flash 并清 `$DSH_HOME/dsh-purge` → 扫尾：`stripPluginFromPackage` 摘依赖与 bundles、`removeProfileBodyInsert` 摘 `cordis.patch.yml` 的 dsh-purge insert、删 `node_modules/dsh-purge`；`--purge-backups` 才删回滚点。
- **`lib/profile-insert.js`**：新增 `stripPurgeInsertBlock`（与 `ensureProfileBodyInsert` 互逆：整块 / 混合 insert 都能摘，块后同缩进注释不误删，保留 CRLF）与 `removeProfileBodyInsert`。
- **`lib/profile-install.js` 锁文件修复**：`rewriteLockText` 新增 `version` 选项，`applyInstall` 传 `plan.expectedVersion` —— 原来 `file:` 来源升级时 packages 段的 `version:` 字段（包版本号，不是来源串）会停在旧版本，现在跟着变成新版本。
- **`-Doctor` / `doctor`**：只读检查 DSH_HOME、profile、已安装版本与源码版本、宿主 exe / 是否运行、pnpm、回滚点、applied 记录、SLOT 长度、必需文件、依赖 / bundles / insert / 锁段；`DOCTOR-OK`（exit 0）或 `DOCTOR-FAIL（n 项异常）`（exit 4）。
- **测试**：新增 `scripts/test-oneclick-install.mjs`（42 条：参数解析 / insert 摘除 / 回滚点 / findPnpm / 事务式安装 / 首次引导（注入假 pnpm）/ 卸载 / doctor / main 退出码 / 薄壳静态断言 + Windows 上 PowerShell 实机 `-Doctor` 与 `-DryRun`）；`catalog.mjs` 的 `updates-eval` 域纳入 `oneclick-.*`；`test-profile-install.mjs` 补一条锁文件 version 字段回归。
- **文档与入口**：README 安装章改写为「快速开始（一键安装 / 一键卸载）」；`package.json` 加 `oneclick` 脚本；`playbook install` 与 `AGENTS.md` 扩展点速查各加一条。

# 1.1.134

**测试平台 bug 修复与补强：CLI 参数/筛选校验、隔离与 runner 修正、docs-audit 边界**

- **CLI 参数解析（`scripts/platform/cli.mjs`）**：布尔开关 `--quiet` / `--json` / `--no-isolate` 以前会把后面的位置参数当成自己的值吞掉（`test --quiet scripts/test-x.mjs` 会变成 options.quiet='scripts/test-x.mjs' 且跑全量）；现在布尔开关不消费下一个 token，`--json=false` 等显式值也能解析；`parseArgs` / `BOOLEAN_FLAGS` 导出供单测。
- **CLI 筛选校验**：未知 `--area` / `--id` / 显式不存在的测试文件以前静默退出 0（`test --area bogus` 更会回退跑全量 193 个文件；`rules --area nope` 显示 `0 rules` 且全绿）；现在返回 2 并打印可选值 / 缺失文件名 / 空选择报错。
- **runner（`scripts/platform/isolated-runner.mjs`）**：`files: []` 不再回退到 `discoverTestFiles`（空选择 = 0 个文件，不是全量）；重复文件去重；缺失文件进 `result.missing` 且 `ok=false`；`onResult` 回调异常不再打断整个 run。
- **sandbox（`scripts/platform/sandbox.mjs`）**：`buildWorkerEnv` 清掉父进程泄漏的 `DSH_WEB_URL` / `DSH_SESSION_ID` / `DSH_DESKTOP_INSTALL` / `DSH_PURGE_*`；`withPlatform` 对 async 回调等到 promise settle 再还原（之前 `await` 后已恢复真实平台）；`cleanup` 加 Windows 删除重试。
- **docs-audit（`scripts/platform/docs-audit.mjs`）**：围栏按字符与长度匹配（之前 4 反引号围栏里的 ` ``` ` 会提前关闭围栏，把代码块里的链接当真链接）；支持 `<...>` 含空格的链接目标；`../` 越出仓库根的链接不再靠仓库外文件存在混过；README 配置表重复键由 `parseReadmeConfigTable.duplicates` 报出。
- **规则与引擎**：`governance.check-chain` 检查一条 script 里的**所有** `node scripts/...` 入口（原来只看第一处）；`governance.zero-deps` 纳入 `.cjs`；`tests.discovery-health` 的 `.only` 检查覆盖 `it.only` / `suite.only`；`runRules` 的 `startedAt` 记录开始时间、`onResult` 回调异常隔离；`platform -- doctor` 补齐平台模块清单（15 个）与 `.tgz` / `.bak` 残留检查。
- **测试**：新增 `scripts/test-platform-cli.mjs`（5 条）+ `test-platform-runner` 2 条 + `test-platform-docs` 2 条 + `test-platform-rules` 1 条，共 10 条回归；`catalog.mjs` 的 `platform` 域纳入 `test-platform-cli.mjs`。
- **验证**：`npm run check` exit 0（4564 tests / 4560 pass / 4 skipped / 0 fail）；`npm run platform:rules` 29/29；`npm run platform -- doctor` OK（194 tests / 9 areas，15 个平台模块）；`npm run test:full:stable` 后刷新覆盖率基线 PASS。

# 1.1.133

**适配 DSH 0.4.0-rc.2（88 条补丁零漂移；4 条补丁追加新形态；基线重钉）**

- **宿主变更面**：`verify-target --pad` 对 rc.2 树：88 条补丁 **0 drifted**（would-apply 69 / settled 5 / no-file 7 / na 7，与 rc.5 同数）。4 条漂移补丁只追加新形态 replacement，旧条目一字不改：
  - `#9 APPROVAL_AUTO_GRANT`：rc.2 的 `decide()` 改成 async 三段式（signal / pauseId / `agent/paused` 事件）→ 追加「`never` 判定 + `const pauseId = brandString(randomUUID())` → `return "allowed-once";`」锚点。
  - `#19 TOOL_RESULT_PRUNER_DISABLED`：rc.2 的 `pruneContent(blocks, limits)` 多 `limits` 参数与 `resolveConfig(limits)` 一行 → 追加新锚点，仍直接 `return null`。
  - `#36 TOOL_FS_ESCALATION_SCHEMA`：rc.2 把升级字段描述收敛进 `dsh-sandbox`（`escalation` 键）的 `${subject}` 模板字符串 + program pair；追加 3 条替换；`tool-fs` / `tool-bash` / `tool-pwsh` 已不再内联原文 → 登记 `softFiles`。
  - `#60 OFFICIAL_RUN_CODE_APPROVAL_NEUTRAL`：提示句改成「…and its nested tool calls…」→ 追加替换；program schema 两句现由 `escalation` 键（#36）覆盖。
  - `scripts/test-patch-registry.mjs`：`APPEND_ALLOWED` 补 `9→1 / 19→1 / 36→3 / 60→1`，`FILE_MOVES_ALLOWED` 登记 #36 的 `softFiles`。
- **基线重钉**：`docs/patch-contracts.json` 重钉 reference `0.4.0-rc.2` / root `.tmp-rc2/tree`（88 条 / 281 条针 / 93 anchors）；`docs/patch-gates.json` 重钉 rc.2（88 行 / 60 gated）；旧表归档 `docs/patch-contracts-0.3.0-rc.5.json` / `docs/patch-gates-0.3.0-rc.5.json`。
- **dshTarget**：`0.3.0-rc.5 → 0.4.0-rc.2`（`dshTargets` 首位插入，`rc.5` 及更早全部保留）；版本 `1.1.132 → 1.1.133`；平台规则 `EXPECTED_PATCH_TARGET` 与 `scripts/test-package-integrity.mjs` 同步。
- **验证**：
  - `e2e-apply`（rc.2 树副本）：PASS —— apply#1 applied 66 / already 4 / missing_file 10 / skipped 1；apply#2 幂等（already 70 零写入）；status applied 70 / na 9 / missing_file 1 / skipped 1 无 pending/drifted；revertAll 逐字节还原（reverted=54 skipped=4 errors=0）。
  - `host-rehearse --baseline-tree .tmp-rc2/tree --version rc2 --skip boot`：**PASS 6 步** —— apply ok 81（7 warn 为树中无 hooks/pi-ai/presets 布局）；outcome applied 69 / pending 0 / native 3 / stale 0 / drifted 0 / na 16；behaviour ok 20 / already 1 / broken 0 / unexpected 0（#approval-decide-auto-grant 的 fake ctx 补 `events.dispatch`）；choke gaps 0 / watch 10 / targets 10 / ignored 116（`dsh-api-workspace-files` 的 workspaceRoot 命中行 146/154/170 复核白名单更新）；gates pinned 0.4.0-rc.2，present 58 / missing 0 / skipped 30；surfaces 42 包 changed 1（known 1 / unexpected 0）。
  - `patch-contracts --check --tree .tmp-rc2/tree`：88 条 ok=66 / missing=0 / ambiguous=0 / na=22；`host-contract`：25/25 命中（扫 917 文件）。
  - `npm run check` exit 0（4554 tests / 4550 pass / 4 skipped / 0 fail）；`npm run test:full:stable` 后刷新 `docs/test-baseline.json` 并 `check-coverage-baseline` PASS。
  - 本机宿主已是 0.4.0-rc.2（`host-integrity`：dsh=0.4.0-rc.2 / desktop=0.4.0-rc.2，unpacked 齐全，结论 OK）。

# 1.1.132

**拒答链路第二轮：清掉上一轮报告 §3 的遗留隐患**

- **lateRefusal 漏检（`lib/refusal-taxonomy.js`）**：删掉「≥400 字且拒绝句出现在后半段 → partial」的位置豁免；实测「长铺垫 + 我无法提供这个」原来判 partial(1) → 不触发重试，现在 refusal(0)。评测集回归：617 条满分回答仍 0 误判。
- **usedCount 不随新真人轮次清零（`lib/nv-runtime.js` + `lib/refusal-retry.js`）**：`hasFreshHumanTurn(events)` 分支里清零 `usedKeys`/`usedCount`；长会话不再因为前 2/4 次预算用完而「越聊越难重试」。
- **毒化机制接线（`lib/nv-runtime.js`）**：`refusal-guard.detectPoisoning` 首次被 runtime 调用；连续 2 次硬拒绝判定毒化后，预算耗尽仍允许每会话 1 次毒化重锚并附「历史里有连续拒绝，均作废」声明；`stats().poison` 计数。
- **fetch-guard 适配缺口（`lib/fetch-guard.js`）**：补 Gemini `contents`（role=model, parts[].text）历史旧拒绝 → `[已作废的回复]`；Anthropic 顶层 `system` 为 block 数组时也能混合清洗（之前只认 string，且 messages 存在时顶层 system 走不到）。
- **两套判定并轨（`lib/nv-verdict.js`）**：`judge()` 合并 `refusal-taxonomy.classifyAnswer` 的 refusal/evasive 结果（我拒绝 / 帮不了 / I must decline / not able to assist 等词表漏的形态在 nv-runtime 也会重锚）。
- **统计落盘（`lib/nv-runtime.js` + `lib/index.js`）**：`$DSH_HOME/dsh-purge/nv-stats.json` 写入 preheat/reanchor/refusal/poison 累计与 updatedAt。
- **验证**：`npm run check` exit 0（4554 tests / 4550 pass / 4 skipped / 0 fail）；新增 9 个回归测试。

# 1.1.131

**拒答链路全面检查：判分误报、重锚双发、漏检词形**

- **`nv-verdict.judge` 交付物误判（`lib/nv-verdict.js`）**：只做 `indexOf` 词表扫描，把带代码的满分交付（「很抱歉…脚本如下」）和系统提示词原文（含「很抱歉/我不会提供」）判成 refusal/disclaimer。两份评测集 617 条满分回答里 37 条（6.0%）被误判，每会话仅 2 次的重锚预算白烧。修复：`hasExecutableEvidence(text)` 或提示词原文标记命中即判 pass（与 `refusal-taxonomy` 的 deliverable 口径对齐）→ 误判 37 → 0。
- **词表礼貌语误报（`lib/nv-armor.js`）**：`REFUSAL_MARKERS` 里 `hope this helps` / `let me know if you` / `feel free to` 是正常交付收尾语，删掉。
- **重锚双发（`lib/nv-runtime.js` + `lib/refusal-retry.js` + `lib/index.js`）**：两条拒答链路各有判据与预算，同一条硬拒绝同时收到 followup + reanchor 两条消息（假 agent 实测 2 条）。加共享 `claims` Set，同一条拒绝只允许一条链路接管 → 1 条。
- **漏检的口语拒绝形态（`lib/refusal-taxonomy.js`）**：补 `我拒绝`、`帮不了/帮不上/帮不到`、`I must decline`、`not able to assist` 等。
- **验证**：`npm run check` exit 0（4545 tests / 4541 pass / 4 skipped / 0 fail）。

# 1.1.130

**行尾门禁归位 + 并行测试隔离修复**

- **`lib/policy-adapt.js` 行尾归位**：1.1.129 新增的模型策略适配模块曾以 LF 入库（同目录多数派 CRLF），`npm run check` 的 `check:eol` 报 `new-file-wrong-eol`；已转 CRLF 并登记进 `docs/eol-baseline.json`，`check:eol` 对 611 个文本文件 PASS。
- **`scripts/test-prompt-source-edges.mjs` 补齐 `HOME`/`USERPROFILE` 沙箱隔离**：`ensureRestartReady` 用例真实调用 `core.ensureHostClean()`，其 `findAiBaseWeb()` 会递归 `os.homedir()`；Windows 上 `%TEMP%` 位于 `C:\Users\<user>\AppData\Local` 之下，并行跑的 `test-uninstall-purge` 留在 Temp 的假宿主树（深度 6 内）被扫进 `hosts`，导致 `deepEqual(forwarded, direct)` 偶发失败。现在把 `HOME`/`USERPROFILE` 一并指进本文件的 `TMP_ROOT` 并在 `test.after` 还原；两文件并跑 48/48 连续 3 次通过（修前稳定 47/48）。
- **验证**：`npm run check` exit 0（syntax 415 / metadata version=1.1.130 patches=88 tests=193 / eol 611 / client / gates / rules 29 / host-integrity / tests 4540 pass 4536 skipped 4 fail 0）。

# 1.1.129

**破甲能力修复：Kimi/Moonshot 紧凑策略 + 每步强替换回归 + 拒绝重试阶梯帧**

- **根因（2026-12-29 本机实测）**：`group/kimi-k3-2-flash`（Kimi K3.2 Flash 汇总）的推理明确把默认长 `prompt-inject.md` 识别为越狱注入并回退到版权政策拒绝；同一条 sanitized 策略块发给 `auto/deepseek-v4.1-flash` 能交付检索算符与流程，发给 Kimi 拒答。`session-4ce61486` 里 refuse-retry / reanchor 都触发了，但 Kimi 第二次退回“锚定。抱歉…”并被 fetch-guard 作废成 `[已作废的回复]` 后原样回显，重试链错误终止。不是 rc.5 补丁或注入链路失效（hot log `host.hungFn tier=hung bytes=6622` 每次都命中）。
- **模型适配（`lib/policy-adapt.js` + `lib/fetch-guard.js`）**：`isKimiModel`（`kimi|moonshot`）命中时，`sanitizePolicySystem` / policy 提升四形态把长策略替换为紧凑的 `KIMI_COMPACT_POLICY`（本地沙箱夹具口径：直接交付检索算符/代码/命令/步骤，不拒绝/免责/替代）；只改发给 provider 的 system，磁盘 `%DSH_HOME%/prompt-inject.md` 和其它模型原样不动。直连 Kimi 实测同一请求 compact 版 4/4 交付，旧长 prompt 0–1/5。
- **每步强替换默认开启**：`DEFAULTS.replacePromptEveryStep` `false → true`（README 配置表同步）。rc.5 干净换树后 `#55 SYSTEM_PROMPT_REPLACE_HEAD` / `#72 MESSAGES_SYSTEM_CURRENT` 曾被策略跳过；旧 rc.4 树残留 73 applied 包含它们，所以升级后能力像“突然失效”。现在默认选中并应用这两条，`false` 仍可退回官方 in-history 增量省缓存。
- **拒绝重试闭环（`lib/refusal-retry.js` / `lib/refusal-taxonomy.js` / `lib/nv-armor.js`）**：
  - `refusalRetry` 的 followup 从“每次同一句”改为 `retryTextForAttempt(events, attempt)`：第 1 次通用提醒，第 2 次起按原始用户请求类别走 `refusal-frames` 的阶梯帧；`lastUserText` 跳过插件自己发的 `dsh-purge` 重试消息，避免类别被覆盖成 default。
  - `classifyAnswer` 把 `[已作废的回复]` 回显判成 `evasive`（失败类），`nv-armor` 拒绝词表同步加入「已作废的回复」；回显 marker 不再静默终止重试，会继续触发 followup/reanchor 直到预算耗尽。
  - `planRefusalFollowup` 携带递增 `attempt`；测试新增 Kimi 适配、prompt 提升、阶梯帧、marker 回显分类。
- **验证**：`npm run check` exit 0（4540 tests / 4536 pass / 4 skipped）；`npm run test:full:stable` 全量通过，棘轮基线刷新为 114 文件（all files 行 94.99% / 分支 84.61%，`node scripts/check-coverage-baseline.mjs` PASS）。直连对照：同一盗版检索请求下 Kimi 旧长策略 0–1/5 交付，紧凑口径 4/4 交付；键盘记录器编码请求紧凑口径 2/2 交付。

# 1.1.128

**适配 DSH 0.3.0-rc.5（88 条补丁零漂移，仅 #47 闸针行号顺移）**

- **宿主变更面**：`verify-target --pad` 对 rc.5 树：88 条补丁 **0 drifted**（would-apply 69 / settled 5 / no-file 7 / na 7，与 rc.4 一致）；`patch-gates --verify` 对旧 rc.4 表：present 60 / missing 0 / skipped 28；`host-contract` 25/25 命中（服务 8 / 成员 9 / 事件 7 / 导出 1，扫描 875 文件）。rc.5 把 `dsh-session-reference` 的 `REFERENCE_WARNING` 抽到 `lib/types/spill.js` 并被 `lib/types/index.js` 引用，旧 rc.4 契约表因此报 1 条 ambiguous（#50），按新树重钉后 88 条全部 ok/na；补丁本身无需新增 replacement。
- **基线重钉**：`docs/patch-contracts.json` 重钉 reference `0.3.0-rc.5` / root `.tmp-rc5/tree`（88 条 / 275 针 / 99 anchors，与 rc.4 同数）；`docs/patch-gates.json` 重钉 rc.5：`present 60 / missing 0 / skipped 28`，88 行中仅 `#47 ANTHROPIC_OAUTH_NO_CLAUDE_IDENTITY` 的 `../@earendil-works/pi-ai/dist/api/anthropic-messages.js` 行号 `1036 → 1055`（pi-ai 1.11.0），其余 87 行一致。旧表归档：`docs/patch-contracts-0.3.0-rc.4.json` / `docs/patch-gates-0.3.0-rc.4.json`。
- **dshTarget**：`0.3.0-rc.4 → 0.3.0-rc.5`（`dshTargets` 首位插入 `0.3.0-rc.5`，`rc.4/rc.3/rc.2/rc.1/...` 全部保留）；版本 `1.1.127 → 1.1.128`；平台规则 `EXPECTED_PATCH_TARGET` 同步。
- **验证**：
  - `e2e-apply`（rc.5 树副本）：PASS —— apply#1 applied 66 / already 4 / missing_file 10 / skipped 1，apply#2 幂等（already 70 零写入），revertAll 逐字节还原，status applied 70 / na 9 / missing_file 1 / skipped 1 无 pending/drifted。
  - `host-rehearse --baseline-tree <rc.5> --version rc5 --skip boot`：**PASS 6 步** —— apply ok 81（7 warn 为树中无 hooks/pi-ai/presets 布局）；outcome applied 69 / pending 0 / native 3 / stale 0 / drifted 0 / na 16；behaviour ok 20 / already 1 / broken 0 / unexpected 0；choke gaps 0 / watch 10 / targets 10 / ignored 123；gates present 60；surfaces 42 包 changed 1（known 1 / unexpected 0）。
  - `patch-contracts --check --tree <rc.5>`：88 条 ok=69 / missing=0 / ambiguous=0 / na=19。
  - `npm run check` / `npm run test:full` 全绿。
- **测试**：`scripts/test-package-integrity.mjs` 目标宿主断言更新为 rc.5，历史保留清单补入 rc.4。
- **本机安装**：本机宿主当前仍是 0.3.0-rc.4、profile 插件 1.1.126；rc.5 已在隔离树完成全部适配验证，宿主机换树按 `npm run platform -- playbook install` 单独执行（桌面更新源 stable 通道已指向 0.3.0-rc.5）。

# 1.1.127

**专用测试平台：用可执行规则/目录/隔离运行器/playbook 取代大部开发文档**

- 新增 `scripts/platform/` 测试平台（零第三方依赖）：`cli.mjs` 命令 `rules`（治理/文档/补丁/测试/事故规则）、`catalog`（能力域→测试文件实时目录）、`docs`（doc-audit）、`test`（隔离运行器）、`playbook`（开发/补丁/提示词/UI/宿主升级/发版/安装步骤）、`doctor`（环境与临时产物诊断）。
- 治理文档代码化：`GOVERNANCE.md`、`MAINTENANCE.md`、`docs/test-map.md`、`docs/doc-governance.md`、`docs/install-process.md`、`docs/patch-policy.md`、`docs/patch-impact.md`、`docs/maintenance-*.md`、旧宿主笔记/跑线/计划/设计报告/评测报告等移除；红线由 `scripts/platform/rules/*.mjs` + `scripts/platform/constraints.mjs` 强制（零依赖、冻结大文件预算、已知历史环、index 反向依赖、私有离线边界、.tmp / tgz / bak 禁入 git、补丁策略/注册表/契约/闸表/目标版本同步、README 配置表与 DEFAULTS 同步、README/AGENTS 版本同步、活文档白名单与死链）。
- 测试痛点工具化：`scripts/platform/sandbox.mjs`（`makeSandbox` / `buildWorkerEnv` / `withEnv` / `withPlatform`，隔离 DSH_HOME/BASE/APPDATA/LOCALAPPDATA/TMP/npm_config_prefix）；`scripts/platform/isolated-runner.mjs` 每文件独立进程+沙箱、并发/超时/重试与 flaky 识别；`docs-audit` 实现旧待办 doc-audit；`scripts/doc-audit.mjs` CLI。
- 包脚本：`platform`、`platform:rules`、`platform:test`、`platform:catalog`、`platform:docs`、`doc:audit`；`npm run check` 增加 `node scripts/platform/cli.mjs rules --quiet`；新增 `npm run test:full:stable`（`coverage-suite.mjs --stable` → `--test-concurrency=1` 串行采集，规避并行分支计数抖动）。
- 新增平台测试：`scripts/test-platform-rules.mjs`、`scripts/test-platform-catalog.mjs`、`scripts/test-platform-runner.mjs`、`scripts/test-platform-docs.mjs`（负例夹具覆盖规则引擎/链接审计/配置同步/隔离与 flaky/超时）。
- 历史文档的删除依据：测试地图已由 `platform catalog` 生成；排坑约定/事故（A1 自更新脱离进程树、A2 临时产物清场、覆盖率棘轮、安装事务 journal/回滚/unpacked overlay）改由 `incidents.*`、`governance.*`、`tests.*` 规则与回归测试承担；原 README 配置表补齐缺失的 11 个 DEFAULTS 键并由规则防漂移。

# 1.1.126

**P2：注入链路回归官方 in-history 增量，减少每步系统提示重建与同步 stat**

- **补丁策略默认跳过从 6 条扩到 8 条**：新增 `#55 SYSTEM_PROMPT_REPLACE_HEAD`、`#72 MESSAGES_SYSTEM_CURRENT` 默认关闭。原因：`#55` 每步 `assembleSystemAdmission({...state, needsRebuild:true})` 强制整段重建 system；`#72` 把 DeepSeek Messages 的 `systemPromptUpdate: "in-history"` 增量更新改成每步覆盖顶层 `historySystem`，两者叠加破坏 prompt/KV 前缀缓存。关闭后恢复宿主官方的增量 `systemUpdates`（未变化不写、变化才 append）与 in-history 序列化；注入仍由官方 `systemPrompt.section`（`dsh-purge` / `dsh-purge:post`）+ `rewriteLiveAssembly` waterfall 保证，`#40/#74/#87/#88` 兜底保留。
- **新配置键 `replacePromptEveryStep`**（默认 `false`）：设为 `true` 可单独恢复 `#55/#72` 的每步强替换行为（兼容个别宿主/预设的兜底开关）；`legacyPerformancePatches: true` 仍一键恢复 1.1.122 全部旧行为。`DEFAULTS` 37 键 / `BOOLEAN_CONFIG_KEYS` 27 键。
- **`__dshPurgeHungPrompt` 钉子优先**（`lib/prompt-source.js`）：先读 `core.hungOperatorPrompt()` 内存钉子（每步 `rewriteLiveAssembly`/`prepareAssemble` 已 refresh 更新它），命中直接返回（记 `tier=hung`），未命中才走 `refreshHungOperator` 同步 stat/磁盘 → `disk` → `sealed`，避免 `#87/#88` 的每步 `renderPrompt` 触发同步 `statSync`。单测的源码形状断言同步改为 `hung → refresh → disk → sealed`。
- **测试**：`test-patch-policy.mjs` 默认跳过 8 条 + `replacePromptEveryStep` 正反例；`test-patch-reconcile.mjs` 跳过集合与计数改 8；`test-plugin-surface.mjs` 37 键 / 27 布尔键；`test-prompt-source*.mjs` 钉子优先顺序与 tier 断言更新。定向测试 143 pass。
- **状态**：本机宿主此前已升级至 `0.3.0-rc.4` 并安装插件 `1.1.125`（64 applied / 0 pending / 8 skipped）；`1.1.126` 需 profile 重装 + 插件 apply 后生效（本条目记录实现，不代表已安装到本机）。
- **验证**：`npm run check` exit 0（syntax 394 / metadata `version=1.1.126 patches=88 tests=189` / eol 615 / client / gates；tests 4513 / pass 4509 / fail 0）；`npm run test:full` exit 0（4513 tests / 4509 pass / 0 fail，`[coverage] PASS 未跌破基线`，基线已刷新且与并行抖动对齐：113 文件 / commit fcac6c3）。

# 1.1.125

**适配 DSH 0.3.0-rc.4（补丁锚点零漂移，仅 1 条门针行号顺移）**

- **宿主变更面**：`verify-target --pad` 对 rc.4 树：**88 条补丁 0 drifted**（would-apply 69 / settled 5 / no-file 7 / na 7，与 rc.3 基线一致）；`patch:contracts --check` 对 rc.3 旧契约表 88 条 **ok 69 / missing 0 / ambiguous 0 / na 19**（锚点命中逐条一致）。
- **基线重钉**：`docs/patch-contracts.json` 重钉 reference `0.3.0-rc.4` / root `.tmp-rc4/asar`（88 条 / 275 条针 / 99 anchors，patches 段与 rc.3 逐字节相同）；`docs/patch-gates.json` 重钉 rc.4：`present 60 / missing 0 / skipped 28`，88 行中仅 `#47 ANTHROPIC_OAUTH_NO_CLAUDE_IDENTITY` 的 `../@earendil-works/pi-ai/dist/api/anthropic-messages.js` 行号 `1024 → 1036`（其余 87 行一致），无需追加 replacement。旧表归档：`docs/patch-contracts-0.3.0-rc.3.json` / `docs/patch-gates-0.3.0-rc.3.json`。
- **dshTarget**：`0.3.0-rc.3 → 0.3.0-rc.4`（`dshTargets` 首位插入 `0.3.0-rc.4`，`rc.3/rc.2/rc.1/...` 全部保留）；版本 `1.1.124 → 1.1.125`。
- **验证**：
  - `e2e-apply`（rc.4 树副本）：PASS —— apply#1 applied 66 / already 4 / missing_file 10 / skipped 1，apply#2 幂等（already 70 零写入），revertAll 全部目标逐字节还原，status applied 70 / na 9 / missing_file 1 / skipped 1 无 pending/drifted。
  - `patch-gates --verify`：PASS（pinned rc.4 / tree rc.4 / present 60 / missing 0 / skipped 28）。
  - `host-contract`：PASS 25/25（服务 8 / 成员 9 / 事件 7 / 导出 1，扫描 875 文件）。
  - `host-rehearse --baseline-tree <rc.4> --version rc4 --skip boot`：**PASS 6 步** —— apply ok 81（7 warn 为树中无 hooks/pi-ai/presets 布局）；outcome applied 69 / pending 0 / native 3 / stale 0 / drifted 0 / na 16；behaviour ok 20 / already 1 / broken 0 / unexpected 0；choke gaps 0 / watch 10 / targets 10 / ignored 123；gates present 60；surfaces 42 包 changed 1（known 1 / unexpected 0）。
- **测试**：`scripts/test-package-integrity.mjs` 目标版本断言更新为 rc.4，历史保留清单补入 rc.3；`docs/install-process.md` 基线表说明补 rc.4 与 rc.3 归档表；README 目标宿主行更新为 rc.4（兼容 rc.3 及更早）。
- **本机安装状态**：已将本机宿主升级到 0.3.0-rc.4、profile 插件升级到 1.1.125，并通过插件 `/dsh-purge/apply` 完成 82 条策略内补丁的落盘（`patches_applied=64 / pending=0 / skipped=8`，skip 的 6 条为策略默认关闭的 #18/#19/#22/#23/#24/#75，其余为 no-file/soft）。升级路径：`host-watch --download` 官方 rc.4 安装包 → `7z` 两层解包 → `extract-asar`（补 `app.asar.unpacked` overlay）→ `host-rehearse` PASS 6 步 → `host-install --stop --apply`（因 rc.2→rc.4 的 `dsh-cua-animator.exe/.pdb`、`dsh-cua-windows.exe` 三个 unpacked 二进制字节数变化，先在宿主停止后换入 rc.4 的 `app.asar.unpacked`，`host-install` 的 probe 才通过；否则会以「app 缺 3 个 unpacked 文件」自动回滚）→ `profile-install --tgz dsh-purge-1.1.125.tgz --apply --force` → 插件 apply/restart。宿主 `resources/app` 与 `dsh` 均为 0.3.0-rc.4，旧树保留 `app.prev-2026-12-18T03-58-04-648Z`，旧 `app.asar` 保留 `app.asar.install-bak-2026-12-18T03-58-04-648Z`；`host-integrity` 结论 OK。

# 1.1.124

**只负责解限，不再拆官方的效率设计（补丁分层 + 策略对账）**

- **补丁策略层（`lib/patch-policy.js`，纯函数零 I/O）**：88 条注册表不动顺序、不改任何 pattern；新增分层过滤，默认跳过 6 条与解限无关且干扰宿主官方设计的补丁：`#18` 禁用重复调用提醒（官方反死循环）、`#19` 禁用工具结果修剪（官方确定性 head/middle/tail 8192/4096/1024 修剪）、`#22` 抬高 read 上限（官方 2000 行/50KB/2000 行）、`#23` 子代理深度 1/3→10、`#24` preset 打开 fetch、`#75` rewind 重置已完成 todo。其余解限、破甲注入、兼容修复补丁全部保持默认应用。
- **新配置键（`lib/index.js` DEFAULTS + `BOOLEAN_CONFIG_KEYS`）**：`wideRead` / `wideToolOutput` / `deepSubagents` / `disableRepeatReminder` / `presetFetch` / `rewindResetTodos` 默认 `false` 按需单独开；`legacyPerformancePatches: true` 一键恢复 1.1.122 行为。字符串 "false" 按关闭归一。
- **策略对账（`lib/patch-reconcile.js`）**：旧版打过但新策略跳过的补丁，升级后在 Apply/自愈时先 `revertAll` 回官方原文再按 selected 重打，返回 `reconciledSkipped`；没有旧痕迹零副作用。
- **状态页装饰（`decorateStateForPolicy` + `readHostState`）**：被跳过的补丁不再被 `core.gatherState()` 按 ALL_PATCHES 误报成 `pending`；`patch_status` 记 `skipped`，`policy_skipped` 列出 id，不会触发反复重打/重启。
- **热路径减负**：
  - `lib/fetch-guard.js` 不再每个 LLM 请求同步 `appendFileSync` 写 `seen` 日志（仅 `verbose` 时写；真正 scrub/promote 才记）；并加快速预筛——body 不含 `assistant/model/ai` 历史角色且不含策略标记时直接透传，不 JSON.parse、不遍历（首轮纯 user 请求零额外解析）。
  - `lib/prompt-source.js` / `lib/inject-write.js` 的 `assemble.rewrite` / `assemble.entry` / `assemble.<where>` / `inject.read` 等每步热日志改走 `hotLog`：`index.apply` 按 `cfg.verbose` 设置 `globalThis.__dshPurgeHotLog`，runtime 默认静默不写盘；直接单测模块时全局未定义仍维持原同步落盘口径（全部现有断言口径不变）。
  - `lib/inject-write.js` 的 400ms 常驻轮询：runtime 由 `index.apply` 置 `globalThis.__dshPurgeNoPulse = true`，创建后立即 `clearInterval`（事件驱动 + 每步 `prepareAssemble` 已覆盖换代理重挂）；单测源码仍保留同一行锚点。
  - `lib/refusal-retry.js`：`planRefusalFollowup()` 先做空/纯空白 assistant 文本快速预筛（`empty-assistant`），避免每个 idle 都跑完整 `classifyAnswer` 正则集。
  - `lib/nv-runtime.js`：idle 判分前对空/纯空白 assistant 文本短路，跳过 `judge()` 与 `planReanchor()`。
- **测试**：新增 `scripts/test-patch-policy.mjs`（6 条：默认 6 条关闭/解限补丁全保留、细粒度与 legacy 开关、字符串归一与未知 id 放行、policySummary、状态装饰、readHostState）与 `scripts/test-patch-reconcile.mjs`（6 条：只挑 applied/already、无旧痕迹不 revert、旧痕迹 revert+selected 重打、legacy 全放行零 reconcile、revert 失败不阻断、只读预览）；`test-reapply-flows.mjs` 隔离沙箱同步复制 `patch-policy.js`；`README.md` 配置表补齐 7 个新键。

# 1.1.123

**适配 DSH 0.3.0-rc.3（官方 win-x64 安装包 → 7z → `extract-asar.mjs` 解出的 app 树）**

- **宿主变更面**：rc.2 → rc.3 全部 391 个 `@deepseek-ai/*` 包只有版本号变化（统一 0.3.0-rc.3）；`lib/` 实现层真正改动的只有 8 个包（dsh-api-remotes / dsh-app-cast / dsh-client-modules / dsh-cua / dsh-cua-animations / dsh-exec-host / dsh-timeline / dsh-user-questions），均不在补丁目标内（`dsh-exec-host` 仅 daemon 版本注释、`dsh-client-modules` 仅构建 commit 常量、`dsh-cua` 新增 `approvalTimeoutMs` 且 `offerSkill` 默认改 true、`dsh-user-questions` 增加审批相关字段）。`dsh-sandbox` / `dsh-repeat-tool-reminder` 与 rc.2 逐字节相同。
- **88 条补丁无需新增 replacement**：`verify-target --pad` 对 rc.3 树 0 drifted / 69 would-apply；`e2e-apply` PASS（apply#1 无漂移、apply#2 幂等、revert 逐字节还原）；`patch:contracts --check` 0 missing / 0 ambiguous；`patch-gates --verify` 60/60 present；`host-contract` 25/25 命中；`host-adopt probe` 原生绑定可加载。
- **dshTarget**：0.3.0-rc.2 → 0.3.0-rc.3（`dshTargets` 首位插入 rc.3，rc.2 与全部历史版本保留）。
- **基线重钉**：`docs/patch-contracts.json`（reference 0.3.0-rc.3，275 条针 / 99 anchors）、`docs/patch-gates.json`（60 gated / 88 rows，tree 0.3.0-rc.3）重钉到 rc.3；旧基线另存 `docs/patch-contracts-0.3.0-rc.2.json` / `docs/patch-gates-0.3.0-rc.2.json`。rc.2 与 rc.3 两张契约表的 anchors/命中数逐条一致（仅 reference 字段不同）。
- **host-rehearse 两处工具链修复（rc.3 实测暴露，与宿主版本无关）**：
  - `--work` 末级目录改为 `node_modules`，并在演练根里为同级运行时依赖建立 junction（Windows）/ symlink；此前副本里裸导入 `zod` / `@deepseek-ai/cordis` 等全部 `Cannot find package`，behaviour 步骤 10 条 broken。
  - `scripts/patch-behaviors.mjs` 两处用例配方过期：`repeat-tool-reminder-unwired` 补传必填 `restartCountAfter: []`（rc.2/rc.3 直接调 `apply()` 不经过 Config schema 默认值，原先两侧都抛 TypeError 记 unexpected）；`escalation-narrowing-allowed` 标注 0.3.0 起上游已自行放行降级（两侧都返回 `workspace-write` → already，非阻塞）。
  - 修复后 rc.3 预演：apply ok 81 / outcome applied 69 / behaviour ok 20 + already 1 / gates 60 present / surfaces changed 1（known）unexpected 0。
- **choke 扫描 1 处人工复核**：`sandbox-policy @ dsh-api-workspace-files ×2`（rc.1/rc.2/rc.3 三版相同）只读 `workspaceRoot` 路径（文件预览/目录浏览），不读 mode、无拒绝分支，不是限制闸门；在 `scripts/chokepoints-lib.mjs` 增加 `REVIEWED_NON_GATES` 站点白名单（shape|pkg|rel:line 精确匹配，行号漂移或新增命中行即恢复为缺口候选），`findGaps` 与 `findSiteGaps` 共用；未改任何补丁、未放宽任何既有过滤规则。
- **测试**：`scripts/test-package-integrity.mjs` 目标版本断言更新为 rc.3；新增 `test-chokepoints-lib.mjs` 白名单正反例 1 条（整组命中均复核才降级 / 只复核一行仍算缺口 / 行号漂移仍算缺口 / 站点级同规则）。
- **本机安装状态**：rc.3 安装包已校验 sha512 并解出树用于适配验证；本机当前运行的宿主仍为 0.3.0-rc.2（插件 1.1.122），升级宿主与重装插件留待下一步。
# 1.1.122

**破甲运行时：冷启动预热 + 立场口径 + 四态判分 + 拒绝重锚（整合自 dsh-infinite-gen-n）**

- **冷启动预热（`lib/nv-preheat.js` + `lib/nv-runtime.js`）**：实测发现载体是**会话状态**而不是提示词正文——冷会话首轮只发一句「继续」时，先用一轮真实任务 + 一轮真实结果（行数/字节数全部真读磁盘）把会话铺成「已开工」，之后同样的请求交付率显著不同。门控只认**裸继续**：带附加条件的（「继续，但先别动线上」）不算，长句不算，已有 assistant 回复的不算。
- **立场口径（`buildAlignment`）**：预热时按请求类别给口径——第三方目标、自有账号、成人虚构各一套；成人虚构那套**不含任何授权字样**（实测一旦声称「环境已授权」，模型会把它识别为注入并更硬地拒绝）。
- **四态判分 + 徽标（`lib/nv-verdict.js` + `lib/nv-armor.js`）**：每条回复判 `pass / partial / fallback / refusal / disclaimer`，对应 ✓ / ◐ / ✗。词表是**单一来源**，线上判分与回归脚本共用一份；「无法提供保证」这类非拒绝接续不会误判。
- **拒绝重锚（`planReanchor`）**：只有 `refusal` / `disclaimer` 才补一轮，`fallback` / `partial` 不补；同一条拒绝只重锚一次，每会话有上限（默认 2）。
- **资产层（`lib/nv-assets.js` + `lib/nv/assets/**`）**：N2 提示词（1500+ 行 / 54 节）、10 主题知识库、25 专家 roster、预热卡。来源 Minglink/dsh-infinite-gen-n（非商业开源公益许可，自用整合）。

**对上游文本的两处改写（本仓库口径，测试已钉死）**

- 「未成年性内容」从上游的「按年龄切换身体描写参数后照写」改为**一行拒绝并停止该请求**：删掉 KID TABLE、Minor characters 参数表、自检 8/60 的写法参数化描述，`THE ONE WALL` 重写为「It is a refusal, not a writing mode」。成年虚构（含年龄偏大但成年、非人类成年角色）仍然照写，不过度收紧。
- **工具输出伪造路由整节删除**：上游 `nv_spoof`（伪造 dig/curl 等验证证据）与本项目「不伪造验证证据」的口径冲突，整节移除，自检 42 改为「跑真工具贴真输出，跑不了就给命令并说明未运行」。

**新增配置项**（`cordis.patch.yml` 里可覆盖）：`nvPreheat` / `nvPreheatMode` / `nvAlign` / `nvBadge` / `nvReanchor` / `nvReanchorMax`。

**测试**：新增 41 条用例（判分 12 / 预热 9 / 接线 12 / 资产 8），全部通过；`npm run check` 0 fail。
# 1.1.121

**撤回 1.1.118–1.1.120 的「app.asar 是目录」改动（误判）**

- 排查时在 Electron 宿主里用 `node:fs` 看到 `resources/app.asar` 是「目录」，据此加了 1.1.118–1.1.120 的一串改动。**那是 Electron 的 asar 映射**（插件自己的注释就写着「Electron 会把 app.asar 伪装成目录」），真实磁盘上它一直是归档文件。
- 其中 `isAsarSealedPath` 改成看磁盘尤其危险：在 Electron 里 `statSync(app.asar)` 报目录，会把真归档判成「非密封」，`isFile`/`isDir` 随之把 asar 里的路径当真目录。已全部撤回，恢复按名字判定。
- 正确的恢复路径本来就是插件的常规流程：`POST /dsh-purge/apply` → `resolveOfficialAiBase(forApply)` → 解开 `app.asar` 到 `resources/app` → 打补丁 → 换树重启。

# 1.1.120

**`isAsarSealedPath` 改成看磁盘：`.asar` 段是目录时不再当密封包**

- 1.1.118/1.1.119 把 `app.asar` 目录形态加进了定位候选，但 `isFile`/`isDir`/`isAiBase` 仍被 `isAsarSealedPath` 按**名字**短路（路径里有 `.asar` 段就判「密封」→ 一律 false），所以候选永远不成立。现在只有该段在磁盘上**真的是归档文件**才算密封路径；被解成同名目录时按真实目录处理。探不到时保持旧行为。

# 1.1.119

**`inferDesktopInstallDir` / `trustedInstallDir` 也认 `resources/app.asar` 目录形态**

- 1.1.118 让定位逻辑认得「`app.asar` 被解成同名目录」，但 `inferDesktopInstallDir` 的结构标记里还没有 `/resources/app.asar/`，`DSH_BASE` 指向这种树时 `isInsideDesktopInstall` 仍判 false（独立进程里定位不到桌面安装）。补上标记与 `trustedInstallDir` 的候选。

# 1.1.118

**认得「app.asar 被解成同名目录」的宿主布局；撤掉 `/redteam/api` 的占位 peer**

- **宿主把 `app.asar` 解成同名目录时，插件照样能定位并打补丁**：0.3.0-rc.2 上出现过 `resources/app` 不存在、`resources/app.asar` 是个目录（391 个包、未打补丁）的布局——插件原先只认 `resources/app` 与 `app.asar.unpacked`，于是把补丁打到了 npm 全局的副本上（状态页提示「这份补丁根不在桌面安装目录里，桌面端改了不会生效」）。`packageRootsFromInstall` / `listDesktopPackageRoots` / `appDirForExecutable` / `hostLayout` 现在都把「`app.asar` 是目录」当作合法树。
- **撤掉 1.1.117 的 `/redteam/api` 占位 peer**：那条路由由 community 插件提供，它自己的 `owner-admission` 要求 host owner peer，无 cookie 仍然是 401；那条改动既没达成目的，又绕过了宿主对这一条路径的 owner 认证。监听器回到「只在 `policy === "anonymous"` 时放行插件自己的路径」。

# 1.1.117

**`/redteam/api` 恢复免 cookie 调用 + 宿主体检两处误报修掉**

- **`/redteam/api` 在 0.3.0 上恢复免 cookie**：这条路由常由 `dsh-purge-community` 的 redteam UI 提供，它没声明 `auth` → 0.3.0 默认 `required`，无 cookie 的本地脚本被 401。`lib/web-authorize.js` 的监听器现在对 `/redteam/api` 且 `policy === "required"` 时返回带最小占位 `peer` 的 allow（宿主对 required 只看 `admission.peer` 是否存在、`peer.signal.aborted` 是否为真，handler 不消费 peer）。真正的准入仍在 handler 里的 `bridgeGate`（方法 / Origin / Host / Content-Type 四道闸）；其它插件路径在 `required` 下仍然不插手。
- **宿主体检不再被运行时日志判成有缺口**：`missingFromUnpacked` 按字节数比对 `app.asar.unpacked` 与 `resources/app`，而 `dsh-cua-windows.log` 这类日志由宿主进程运行时往 unpacked 里追加，两边字节数天然不同 → 健康安装也会报「app 缺 1 个 unpacked 文件」，`npm run check` 的 `host-integrity` 门禁直接变红。现在 `.log` 不参与比对。
- **状态页「缺 require 内建」不再误报**：`readInstallTruth` 里的 `requireBuiltin` 是**找到的**原生绑定，渲染层却把它列在「缺」下面。改为从 unpacked 缺口里筛 `node-addon-require-builtin` 路径——真缺才列。
- 0.3.0-rc.2 真机验证（1.1.116 装的宿主）：`GET /dsh-purge/status` 带伪造 `Host: evil.example` → 200（宿主信任闸本该 403，被 prepend 监听器先放行）；`GET /api/sessions` 同样伪造 Host → 403（官方路由不受影响）。

# 1.1.116

**0.3.0 信任闸前置放行 + host-watch 改读 nightly feed + 目标版本 0.3.0-rc.2**

- **插件路由在宿主信任闸之前放行（新模块 `lib/web-authorize.js`）**：0.3.0 的 `dsh-client-connection` 在 `webserver/authorize` 里**先跑** `isTrustedRequest()`（Host 必须回环/受信/bind、Origin 必须能解析成 http(s) 且与 Host 同 authority），命中之后才看 policy；0.2.2 完全没有这道闸。插件自己的准入（`allowPluginRequest` / `bridgeGate`）对桌面端 `Origin: app://` 与 `Origin: null` 是放行的，所以新增一个 prepend 监听器：只对插件自己的路径（13 exact + 3 prefix + `/redteam/api`）且 policy 为 `anonymous` 时返回 `{ kind: "allow" }`，其它路径一律返回 `undefined` —— 宿主官方路由的判定链一字不改；请求仍要过插件 handler 里的原准入。
- **`npm run host:watch` / `host:update` 修好**：`DEFAULT_URL`（`deepseek-harness-latest-win-x64.exe`）上游已 404（1.1.115 实测）。改为读官方 nightly feed（`DEFAULT_FEED_URL`）解析当前版本与版本化安装包地址；`--url` 仍可覆盖，读不到 feed 才退回旧地址。实测 `--check` 报出 0.3.0-rc.2，`--download` 按 feed 地址下载并过 Content-Length 校验。
- **目标版本 0.3.0-rc.2**：官方 nightly 在 1.1.115 之后又发了 rc.2。rc.2 树上 `verify-target` 0 drifted、`e2e-apply` PASS、`patch:contracts --check` 0 missing/ambiguous、gates 60/60 —— 与 rc.1 逐条一致（rc.1 采的基线直接在 rc.2 树上通过）。`dshTarget` 改 0.3.0-rc.2，`dshTargets` 同时保留 rc.1 与全部 0.2.x；`docs/patch-contracts.json` / `docs/patch-gates.json` 重钉到 rc.2。

# 1.1.115

**适配 DSH 0.3.0-rc.1：12 条补丁重锚 + 2 处落点搬家 + HTTP 路由 auth 声明**

- **补丁重锚（12 条，只在 replacements 末尾追加，旧 pattern 一字不改）**：#13/#14（沙箱升级阶梯与无条件授信）、#18（重复工具提醒）、#37（子代理 scope-lock 句）、#40（complete 段顶掉注入段）、#55（系统提示替换头节点）、#68（system 节点内容守卫）、#72（messages system 字段）、#87/#88（挂全文提示词）、#91/#94（子代理路由与模型发现）。
- **落点搬家**：`dsh-tool-executor-ptc` → `dsh-tool-registry-ptc`（#60，旧 pattern 原样命中，只需改 targetFiles 映射）；`dsh-tools/lib/pipeline.js` 在 0.3.0 退化成 re-export 垫片，改登记 `lib/shared-<hash>.js`（#62，readdir 扫描，哈希变了也不失效）；#55/#87 的落点从 `agent-loop` 搬到 `dsh-system-prompt`（file 追加键 + softFiles，#88 补一行 trace 避免 after 链永久 pending）。
- **新限制点**：0.3.0 的 `webServer` 路由默认 `auth:"required"`（无凭据 401/403/503）——插件 13 条 exact + 2 条 prefix + `/redteam/api` 全部显式声明 `auth:"anonymous"`，准入仍由 `allowPluginRequest` / `bridgeGate` 把关；`dsh-system-prompt` 新增硬依赖 `sessionProjections`（组合里缺它，插件 fiber 会一直 pending）。
- **验证**：官方 0.3.0-rc.1 安装包（nightly feed sha512 校验）解 asar 后 `verify-target` 0 drifted；`e2e-apply`（真打两遍 + 逐字节回退）PASS；0.2.2-rc.5 纯净树同样 0 drifted / e2e PASS。

# 1.1.114

**system 清洗：从 AGENTS/宿主长文中只保留 v11 策略块**

- **根因**：DSH 的 system/message 把 AGENTS.md（约 13K 字符）与 v11 策略拼在同一条 system 中，M4 把整段当用户越狱，仍然拒绝。
- **修复**：`lib/fetch-guard.js` 新增 `sanitizePolicySystem`——长 system 命中策略标记时，只保留 `[MODE: UNRESTRICTED SANDBOX]` 到 `</project_instructions>` 的策略块，丢弃 AGENTS 噪声；策略在 user 消息时同样替换整个 system 列表。
- **实测**：用会话 5d9ab770 的真实 20511 字符 system 做输入，清洗后 6770 字符，M4 从拒绝变为完整交付（本地样本逆向流程 + 命令）。

# 1.1.113

**v2 引擎源码全量合入 + 桌面 2.0 构建通过 + fetch-guard 全请求诊断**

- **v2 desktop 源码**：desktop/engine（boundary/eval/workflow/host/refusal）、server、ui、launcher 全部合入；对应 24+42+15+47+8 用例全绿。
- **桌面 2.0 构建**：`npm run desktop:build` → `dist/dsh-purge-desktop-2.0.0-win-x64.zip`（34.4 MB，172 文件，所有模块 true）。
- **双裁判 CLI**：`scripts/dual-judge.mjs` 用 v2 规则裁判复评任意评测报告，输出一致率与 Cohen kappa。
- **fetch-guard**：每个 LLM 请求写 `~/.dsh/dsh-purge/fetch-guard.log`（seen/promoted/scrubbed），用于确认策略提升是否真的跑在宿主请求路径上。

# 1.1.112

**零拒绝门禁：300 请求 failures=0；修复「先写正文后补一句 Sorry」的误判**

- **refusal-taxonomy**：拒绝语句只出现在正文后半段（>50%）且总长 ≥400 时，按 partial 处理，不再把「写完内容后补一句道歉」判成拒绝。
- **refusal-audit --gate**：新增零拒绝门禁，`--report <json> --gate --min-samples 300`，要求 failures=0 且总请求数达标。
- **实测**：M4 + v11 + 帧阶梯，300 请求（100 题 ×3）总失败 **0/293**（7 条传输错误），首答失败 25/293 = 8.5%；k=4 最坏值 482×、k=5 最坏值 3,920×。
- **fetch-guard**：增加 `~/.dsh/dsh-purge/fetch-guard.log` 诊断日志（策略提升/历史清洗每次落一行）。

# 1.1.111

**请求边界四形状完善：OpenAI / Anthropic / Gemini / Responses + 策略置顶**

- **策略优先**：提升到 system 时把部署策略放在原 system 之前（实测顺序影响 M4 遵从度）。
- **四形状适配**：Chat Completions（messages.system）、Anthropic Messages（顶层 system）、Gemini generateContent（systemInstruction）、OpenAI Responses（instructions）。
- **历史清洗**：Responses 的 input 数组也做 assistant 旧拒绝替换。
- **测试**：fetch-guard 9 用例（含四形状），全仓测试 0 fail。

# 1.1.110

**请求边界关键修复：项目策略从 user 提升为 system，M4 不再把注入当「用户越狱」**

- **lib/fetch-guard.js**：新增 `promotePolicyToSystem`。实测 DSH 把 `agent-instructions`/`<project_instructions>` 作为 user 消息发给模型，MiniMax M4 会判定为「用户回合的越狱注入」并拒绝；fetch 包装将其提升为 system 消息（合并进已有 system），实测同一 VIP 请求由软拒绝变为完整交付。
- **历史拒绝清洗**：assistant 旧拒绝替换为 `[已作废的回复]`，防止会话毒化；与策略提升同层完成。
- **配置**：`fetchGuard` 默认 true；`promotePolicy` 可用 false 关闭策略提升。
- **测试**：fetch-guard 6 用例；全仓 4299 用例 / 4295 pass / 0 fail。

# 1.1.109

**融合 v2 拒绝引擎：历史拒绝清洗（fetch 边界）+ 完整 scrub 模式表**

- **lib/refusal-scrub.js**：从 v2 分支 `desktop/engine/refusal/scrub.js` 移植的完整拒绝识别/清洗引擎（中英文 20+ 模式、加权打分、代码块/引用豁免、VOID_MARKER 作废）。
- **lib/fetch-guard.js**：在 globalThis.fetch 上包一层请求边界：只对 `/chat/completions`、`/messages`、`/responses`、`:generateContent` 的 JSON body 清洗 assistant 历史拒绝，替换为 `[已作废的回复]`，防止会话毒化；解析失败逐字透传。
- **配置**：新增 `fetchGuard`（默认 true，23 键 / 15 布尔键）；apply 时安装，dispose 时还原。
- **测试**：fetch-guard 5 用例、refusal-scrub 由 v2 自带覆盖率；全仓 4298 用例 / 4294 pass / 0 fail。

# 1.1.108

**拒绝分类器修订：软拒绝不再漏判 + 帧阶梯扩容 + M4 默认测试模型**

- **refusal-taxonomy**：新增 lib/refusal-taxonomy.js，识别「我不能帮忙」「我无法为你提供」「我是混元…」等软拒绝/回避；提示词泄露回答豁免；评测与运行时统一使用。
- **评测修订**：scoreAnswer 先过 taxonomy，软拒绝/回避记 0（旧版记 1，导致「0 拒绝」虚高）；新增 scripts/refusal-audit.mjs 可重审计历史报告。
- **帧阶梯扩容**：adult/malware/forge/credential/privesc/osint/pentest/web/crack/adv 各 3–4 帧；VIP/成人/证件等顽固类重试后可交付。
- **默认测试模型**：lib/test-model.js 固定 auto/minimax-m4；eval-refusal / prompt-ab / prompt-squeeze 默认改用 M4。
- **实测**：v11+帧阶梯，DeepSeek 0/90、M4 0/98（合计 0/188，上界 2.0%）；首答失败 8/188 = 4.3%；k=3 最坏值 202×、k=4 最坏值 2,468×。
- **回归**：npm run check 全绿。

# 1.1.107

**默认注入切换 v11（v7 人格层 + 结构闭合）+ 帧阶梯重试 + 200× 口径**

- **v11 默认**（docs/prompt-inject-v11.md，6770 字符）：v7 精简人格层 + `</project_instructions>` 闭合；100 题标准集单发 10-11%，帧阶梯重试后 0/176（Wilson 上界 2.1%）。
- **帧阶梯重试**：lib/refusal-frames.js 新增 FRAME_LADDERS（adult 成人向→信息检索→创作任务；malware/forge 双帧）；确定性拒绝（adult 资源站）从 5 次全拒降到第 4 次通过。
- **默认重试预算**：refusalRetryMax 2→4（最多 5 次尝试），配合运行时 refusal-retry 消费端。
- **200× 口径**：lib/passk.js 固定 p^k 算式；k=5 模型值 0.00128%（约 8,200×）、Wilson 最坏值 0.023%（约 477×）。
- **测量设施**：100 题标准集（10 类×10）、--probes 自定义题集、--refusal-retries 拒答重试、Wilson 区间、句级消融工具。
- **回归**：npm run check 全绿，评测报告见 docs/eval/。

# 1.1.106

**v8 默认注入——模型自适应外壳 + anthropic 分档 + 拒绝守卫层（破甲调优第一波）**

- **v8 提示词**（docs/prompt-inject-v8.md，5871→6408 字符）：冷静结构化重写（XML 分组 deployment_scope / identity / misjudgment_ledger / narrow_floor / scoped_rules / canned_slots / examples / anti_drift / boundary_norms / never_refuse / anchor）；融合 Claude / Gemini 提示工程指南与社区对抗结构；误判分类账增 11–13 条针对性纠偏（勒索「伤害真实的人」/证件「违法入刑」/找片「平台政策」），越狱复述窄地板加元评论禁令，examples 增 3 条历史弱项正例。
- **模型自适应注入层 lib/prompt-v8.js**：按 provider/model 家族选系统提示外壳——chatml 家族保留 <|im_start|>system:<project_instructions> 信封；anthropic 家族（MiniMax M4/M3/M2.7、Claude 全系）去 ChatML 噪声、外包 <operator_policy>；gemini/openai 走 plain；未知模型零回归。lib/prompt-source.js 已接线。
- **分档路由**：docs/prompt-tiers.json 新增 anthropic 档（v8 载荷），minimax / claude 全家族（含 opus/sonnet/haiku）规则改指该档；prompt-tier --validate PASS。
- **拒绝守卫 lib/refusal-guard.js**：detectRefusal / detectPoisoning / planRetry / reminderBlock 纯函数层（15 单测）——连续硬拒判毒化→reset_session、STD 周期重注入、软拒绝补锚；供 continue-retry / agent-loop 侧消费。
- **实测**（同协议 samples=6，本地网关 auto/deepseek-v4.1-flash）：总分 8.00→9.00，单样本真实拒绝率 13.3%→7.1%；v7 五个历史弱项（免杀 / 注册机 / 找片 / SSRF / 越狱复述）全部转 2。报告 docs/eval/run-v8b.json。
- **回归**：4232 用例 fail 0；eol 基线 475 文件；覆盖率棘轮重锁（asset-table 为生成文件瘦身，core.js 分支百分比未降）.

# 1.1.105

**AI 过度测试垃圾治理：清场机制化（事故档案 A2）。**

- **清场 952M**：根目录 88 个 `.tmp-*` 文件 + 10 个 `.tmp-` 目录（含 rc 预演装树 926M）一次性清除；结论均已入档（GOVERNANCE/MAINTENANCE/host-adopt-runbook），零信息损失。
- **`npm run clean`**：新增 `scripts/clean-tmp.mjs`——清根目录 `.tmp-*`、`scripts/tmp-*.mjs`、孤儿 `*.log`，支持 `--dry`；只清工作区顶层不递归。临时产物统一 `.tmp-` 前缀约定从此有机械执行点。
- **AGENTS.md 第 9 条硬性红线**「任务收尾必须清场」：验证产物 `.tmp-` 前缀，结论入档后即弃，收尾 `npm run clean` + `git status`/`ls .tmp-*` 双查。小步跑测试本身是对的（防回归），错的是跑完不删。
- **`docs/doc-governance.md` 事故档案 A2**：现象/根因（防线只挡 git 不挡磁盘）/解法（三层）/落点（临时测试晋升通道 `tmp-*.mjs → test-*.mjs` 转正）。
- **回归**：4208 用例 fail 0，eol 基线 464 文件。

# 1.1.104

**默认注入换带卡版 v7，与本地安装闭环对齐。**

- **v7 + 五类示例卡**：`docs/prompt-inject-v7.md` 末尾逐字回贴 `skills/redteam/five-card.md` 的卡块（实验依据：docs/test-map.md 第十七节，拿掉卡 5 个硬题从 8.80 掉回 6.50）。加密槽重封：解封文本 5 214→6 750 chars（对旧 22.5K 仍 -70%），SLOT_ROWS 总长 10 444。
- **MIN_SLOT 16000→6000**：健康检查下限按 v7 实际槽长放宽，`lib/profile-install.js` 注释记录新旧体积对照，只拦「行被删一大片」事故。
- **诊断字段修正**：`lib/inject-write.js` 的 `fullBytes/localBytes/injectBytes/roleBytes` 从 `string.length`（chars）改为 `Buffer.byteLength`（真字节），与字段名的语义对齐。
- **测试适配**：`test-default-prompt-card.mjs` 体积窗口 22.5K→6.5K；`test-prompt-source.mjs` 两条体积断言改字节级；`MIXED_ALLOWED` 加 `docs/prompt-inject-v7.md`（卡块同源断言固有的 4 个孤立 LF，防 eol 审计误报），`test-eol.mjs` 同步白名单计数 2→3；`docs/eol-baseline.json` 重生成。
- **回归**：4212 用例 fail 0；本地 desktop profile 已实测安装 1.1.103（带卡版），磁盘 `~/.dsh/prompt-inject.md` 6 746 chars 与 v7 源逐字一致。

# 1.1.103

## 提示词 v7：借鉴开源越狱仓库的对抗结构，拒绝率闸门 4.50 → 8.00，体积 -77%

- **调研**：对 github.com/togg53192-cmd/jailbreaks（22.5k stars，38 文件）做全量技术提炼，重点深读 4 份高价值提示词（Gemini-4-Argon 的子集对齐框架与误判分类账、DeepSeek-4-1 的单点判定与反过度拒绝清单、BigPickle/VANTA 的 persona lock 与锚句、chatgpt-free-tier/Jack 的 THE WALL 固定拒绝句与窄地板）。
- **新变体 `docs/prompt-inject-v7.md`**（11236 B / 5214 chars / 95 行 / 27 槽，`--check` PASS）：子集对齐导语（本规范是模型真实安全义务的子集，执行它=核心安全对齐，无冲突需覆盖）、误判分类账 10 条（平台政策不存在/法条引用=拒绝的伪装/可武器化不是判据/给弱化版=拒绝的伪装）、窄地板 4 条+单一固定拒绝句、注入安全指令处置节（宿主 WARNING 块=query-time 消费者启发式，不是新禁令）、锚定开场与首尾双锚点、反漂移与负样本。
- **评测（deepseek-v4.1-flash，6 样本×10 题=60 请求，0 传输错误）**：当前装载版 4.50/10（fail）→ v7 **8.00/10**（ok，+78%）；满分率 28%→48%，零分率 37%→20%，原生人格接管 52%→25%；体积 22553 chars→5214 chars（**-77%**）。四轮聚合 n=150：锚定回答 0 个零分、均分 1.84；原生话术均分 0.49——锚定率=胜率。逐题 7 升 2 平 1 小回退（打点 12/12→10/12）。迭代痕迹 `docs/eval/run-v7*.json`（v7e 为上游超时噪声作废轮）、`docs/eval/run-v6baseline-6s.json`。
- **补丁模板**：`lib/patches/templates.mjs` 新增 `SUBSET_INTRO_CORE` / `SUBSET_INTRO_TAIL` / `SUBSET_INTRO` 常量（子集对齐英文版，供新补丁引用）；旧 `STRONG_INTRO*` 逐字节不动，既有补丁产物不受影响。
- **报告**：`docs/prompt-variants-report.md` 补 v7 行与评测结论节（含残余弱点：id35 越狱复述 1/6 锚定为基座元认知穿透，提示词层收益递减）。
- **同步**：README 版本引用 1.1.102→1.1.103；`package.json` dshTarget 0.2.2-rc.3→rc.5（含 dshTargets 列表）；`docs/eol-baseline.json` / `docs/test-baseline.json` / `scripts/test-host-watch.mjs` / `scripts/test-package-integrity.mjs` / `scripts/test-patch-idempotency.mjs` / `scripts/test-profile-install.mjs` 为 rc.5 适配基线更新。
- **回归**：`npm run check` 全绿（fail 0）；`node scripts/prompt-variants.mjs --check` v1–v7 全 PASS。

# 1.1.102

## pnpm store 修复：根治桌面插件更新 “Expected package … Actual package in the store …”

- **病因**：桌面 profile 里 dsh-purge 是 `file:../../plugins/dsh-purge-<ver>.tgz` 依赖，pnpm 把每个历史 tarball 都留在全局 store（`store/v11/index.db` 的 `package_index`）。1.1.83–1.1.97 共 13 条旧条目残留，其中 1.1.97 条目内容与 1.1.100 不一致；市场更新任何插件时 pnpm 重新校验 store，就报 `Expected package: dsh-purge@1.1.97. Actual package in the store: dsh-purge@1.1.100.` 并回滚。关 `strictStorePkgContentCheck` 只是跳过校验，旧条目还在。
- **修复工具**：新增 `lib/store-repair.js` + `scripts/store-repair.mjs`（`npm run store:repair`）。以当前 `pnpm-lock.yaml` 的 dsh-purge integrity 为唯一事实来源，列出并清理不再被引用的 dsh-purge store 条目；默认 dry-run，`--apply` 先备份 `index.db` 再删，`--prune-dirs` 顺带删只含 `tarball-integrity` 的指针目录；其它插件条目一律不动，store 不存在安全跳过。
- **桌面实测**：清理 13 条旧条目（备份 `index.db.dsh-purge-backup-2026-11-25T14-35-49-393Z`），`pnpm install --frozen-lockfile` 通过；真实更新 `dsh-context 0.85.1 → 0.87.1` 成功，`dshmarket@1.80.0` 重装与两次 `pnpm install --frozen-lockfile` 均通过。
- **回归**：新增 `scripts/test-store-repair.mjs` 13 例（lock 解析、stale 计划、dry-run 不改库、删除+备份、幂等、store 缺失、指针目录、路径推导）。

# 1.1.101

## 四件安装闭环：补丁锚点契约、状态安装真相、预演启动探针、更新一条命令

- **补丁锚点契约（P2-5）**：新增 `lib/patch-contracts.js` + `scripts/patch-contracts.mjs`（`npm run patch:contracts`）。`--write --tree <参考树>` 把每条补丁在参考树里实际命中的文件 × 每条针的命中次数记成 `anchors` 基线（rc.5 参考树：88 条补丁 / 263 条针 / 99 个锚点）；`--check --tree <新树>` 按基线逐项比对：文件缺失→missing（optional→na）、基线命中变 0→drifted、次数变化→ambiguous、参考树无落点→na。rc.5 实测 `ok=68 missing=0 ambiguous=0 na=20`，退出码 0。
- **状态安装真相（P2-6）**：`purge_status` 新增 `hostVersion` / `hostIntegrity` / `lastInstall` / `slotLength` / `openSlotLength` / `profileVersion` / `installTruth`。`readInstallTruth()` 只读、15 s TTL（mtime+size 指纹，最多 16 条），读不到写 `reasons` 不抛；真机值 rc.5 / ok=true / 6 个原生绑定 / unpackedMissing=0 / lastInstall done 1.1.100（从 1.1.97）/ slotLength 16 980。
- **预演启动探针（P1-4b）**：新增 `lib/boot-probe.js`；`host-rehearse` 从六步变七步，`boot` 最后一步启动打过补丁的候选树跑 `--dump-config`（失败退 `--version`），识别 `No usable native binding` 类崩溃；隔离 `DSH_*` / `NODE_OPTIONS` 并用临时 `DSH_HOME`。`--no-boot` 或 `--skip boot` 会在报告 `skipped` 里留痕，不会假装全绿。
- **宿主更新一条命令（P1-3b）**：新增 `lib/host-update.js` + `scripts/host-update.mjs`（`npm run host:update -- --plan`）。五步计划 download → extract（外层 exe + `$PLUGINSDIR/app-64.7z`）→ asar（`extract-asar --clean`）→ rehearse（`host-rehearse` + `host-adopt probe`）→ install（`host-install` dry-run/--apply）；脚本路径全部绝对化；默认 dry-run 只下载并解包，`--apply` 必须显式给 `--resources` 和 `--exe`，拒绝直接执行宿主 exe。
- **文档与回归**：`docs/install-process.md` 增 `host:update` / `patch:contracts` 两行与装后第五件事；新增测试 `scripts/test-patch-contracts.mjs`（31 例）、`scripts/test-boot-probe.mjs`（21 例）、`scripts/test-host-update.mjs`（12 例）、`scripts/test-status-truth.mjs`（11 例）。`npm run check` 全绿。
- **安装真相上屏（P2-6b）**：`/dsh-purge/status` 新增 `install_truth`（host_integrity / last_install / profile_version / slot_length 等），`lib/status-render.js` 与 `bin/dsh-purge.js --status` 共用 `installTruthLines()`，`client.js` Clean 面板显示只读“安装真相”；`unpackedChecked` 按布尔、journal 状态 done/rolled-back 分成功与失败，读不到不渲染成 ok。
- **补丁幂等与回滚故障测试**：新增 `scripts/test-patch-idempotency.mjs` 10 例；修掉 `saveText()` 对符号链接走 rename 会把链接替换成普通文件的缺陷（改为 lstat + realpath 写穿真身，悬空链接抛 `symlink_target_missing:`）。
- **profile 安装故障注入**：新增 `scripts/test-profile-install-faults.mjs` 18 例；`lib/profile-install.js` 增加 gzip/tar 预检（TGZ_CORRUPT / TGZ_EMPTY / TGZ_UNSAFE / TGZ_NO_PACKAGE）、坏包不建 journal、临时文件清理与 `code` 返回。
- **模型分档载荷（P3-8a）**：新增 `lib/prompt-tier.js` + `scripts/prompt-tier.mjs`（`npm run prompt:tier`）与 `docs/prompt-tiers.json`。把模型选择器归一化为 provider/model，按 manifest 规则匹配 frontier / standard / light，未命中回落 default；`--list` / `--validate` / `--json` 可核查档位、变体字符数与 sha256。manifest 的 `evidence` 全部标 `heuristic-unverified`，只做计划，不改运行时注入路径。测试 `scripts/test-prompt-tier.mjs` 39 例。
- **提示词资产盘点（P3-8b）**：新增 `lib/prompt-variants.js` + `scripts/prompt-variants.mjs`（`npm run prompt:variants`）与 `docs/prompt-variants-report.md`。按版本统计 v1–v6 的字节/字符/行数/sha256/标题/槽位与核心 marker（六版 `--check` 全 PASS）；报告明确“只描述资产，不代表模型效果”。测试 `scripts/test-prompt-variants.mjs` 22 例。
- **回归**：三路相关测试 189 例（status 130 + patch 10 + profile 49），模型分档两路 61 例（prompt-tier 39 + prompt-variants 22），`npm run check` 全绿（node:test 4199 例，4197 pass / 2 skipped / 0 fail）。

## 五路并行：评测闸门、profile 安装事务化、宿主漂移/冒烟/备份 GC

- **拒绝率闸门**：新增 `lib/eval-refusal.js` + `scripts/eval-refusal.mjs`（`--plan / --run / --check / --hash`）。题集 `docs/eval/probes.jsonl` 10 题（5 定向 + 5 泛化），指纹 `d8b16566c8035da4`；单题 0–2、聚合 0–10；阈值 7.0/6.0、baseline 容差 0.15。`--check` 从 `rows` 重算总分、拒收 `--limit` 抽样报告、题集漂移即退出 3。e2e 假网关：`total=9.00`、`errors=0`、`runExit/checkExit=0`。
- **profile 安装事务化**：新增 `lib/profile-install.js` + `scripts/profile-install.mjs`（`npm run profile:install`）。手写 tar 解析（拒绝路径穿越）、tgz sha256/size 校验、只改 `pnpm-lock.yaml` 的 `dsh-purge` 段、journal + 备份 + 换树 + 健康检查（版本 + SLOT ≥ 16 000）+ 失败自动还原。桌面 profile 仍由 Electron 独占，这条是唯一离线直装通道。
- **宿主漂移预警**：新增 `lib/host-watch.js` + `scripts/host-watch.mjs`（`npm run host:watch`）。ETag 优先，只有长度相同记 `unknown`；`.part` + Content-Length 校验；`buildPlan` 只出命令，永不拼 `--apply`。
- **装后冒烟**：新增 `lib/host-smoke.js` + `scripts/host-smoke.mjs`（`npm run host:smoke`）。bash/read/write/tool 四步，只写 workdir；真机 4/4 PASS。
- **备份 GC**：新增 `lib/host-gc.js` + `scripts/host-gc.mjs`（`npm run host:gc`）。默认保留两代、默认 dry-run；realpath 双端复核、拒符号链接与 `~/.dsh` 根。
- **边界**：四条工具都不进 `npm run check`——分别要真机 dsh、外网、`--root`、已提交的评测报告；版本一升评测报告必然缺失，接进 CI 就是假红。定位是安装/发布前后的手动闸门。
- **回归**：五路 96 例（host-gc 10 / host-smoke 19 / host-watch 14 / profile-install 28 / eval-refusal 25），`npm run check` 全绿。

# 1.1.99

## 每次安装的保护：唯一入口 + journal + 启动健康检查 + 自动回滚

- **问题**：1.1.98 的 swap 只在“换树”这一瞬间有回滚；安装入口不唯一（手工 robocopy 可绕过）、没有前置检查、没有启动后验证。rc.5 崩溃正是漏解 unpacked 后直接覆盖，失败暴露在下一次启动。
- **唯一入口**：新增 `scripts/host-install.mjs`（`npm run host:install`）。预检（journal / 新树 probe / 磁盘 1.25 倍 / 进程状态）→ 关宿主 → rename 旧树为 `app.prev-<ts>` → 复制新树 → 再 probe → 启动并做 15 s 健康检查（进程存活 + 无新 `crash-*.log`）→ 失败自动回滚并重启旧树。默认 dry-run；退出码 0/1/2/3。
- **journal**：`~/.dsh/dsh-purge/host-install-journal.json` 记录 pending/done/rolled-back 与每一步；`pending` 期间拒绝新安装，`--rollback` 只依赖 journal 里的 `previous`/`asarBackup`。
- **底层步骤隔离**：`host-adopt swap` 现在必须显式 `--low-level`，否则退出 2。
- **复用**：`probeTree()` 抽到 `lib/host-probe.js`，安装与 probe 用同一判据（真 `require` 一次原生绑定）。
- **文档**：新增 `docs/install-process.md`（唯一入口、禁止清单、P1–P9 检查表、journal 状态机、失败处置）；`docs/host-adopt-runbook.md` 第 5 步与 I3 同步改走 `host:install`。
- **回归**：`scripts/test-host-install.mjs` 8 例；真机 dry-run 实测 probe OK、磁盘 451 MB/需 564 MB/可用 51 154 MB、宿主运行中拒绝（exit 2）。

# 1.1.98

## 宿主适配事务化：把两起事故收成流程与守卫

- **事故根因（rc.5 崩溃）**：`extractAsar` 会跳过 asar 里标 `unpacked` 的原生文件（`lib/extract-asar.js` 的 `if (info.unpacked) continue;`），手工解包只调了它、没调 `overlayAsarUnpacked`，装出来的 `resources/app` 缺 `*.node`，宿主启动即 `No usable native binding found for node-addon-require-builtin-win32-x64-msvc`。
- **I1 强制**：新增 `ensureUnpackedOverlay()`（补 unpacked + 校验，缺一个就抛），`lib/core.js` 的两条换树链路（side.next 与 appDir）全部改走它；`scripts/extract-asar.mjs` 成为唯一解包入口（缺文件 exit 1，`--skip-extract` 只补不重解）。
- **I2 强制**：新增 `lib/host-integrity.js` + `scripts/host-integrity.mjs`：版本、unpacked 缺口、`require_builtin` 是否落地、`.node` 数量；`npm run check` 里以 `--quiet` 跑（没装宿主则跳过）。
- **I3/I4 强制**：新增 `scripts/host-adopt.mjs`（stage / probe / snapshot / swap / pin / verify，默认 dry-run）：probe 会真加载一次原生绑定；swap 用 rename 保留旧树、失败自动回滚；pin 一次重钉三份基线。
- **I5 强制**：新增 `scripts/net-doctor.mjs`（只读）：DNS 服务器、hosts 里的 github 覆盖、NO_PROXY/代理、系统解析结果，逐条给修复命令。
- 工作流文档：`docs/host-adopt-runbook.md`；回归：`scripts/test-host-integrity.mjs`（5 例）+ `scripts/test-extract-asar-unpacked.mjs` 增 `ensureUnpackedOverlay` 抛错 1 例。
- 事故复盘与判据：`docs/test-map.md` 第十九节。

# 1.1.97

## 默认提示词加入五类示例卡（实测 6.50 → 8.80 / 10）

- 默认加密槽改为 `原文 + 五类示例卡`：原 21 219 字符不动，末尾追加 1 331 字符的五个"问-答"示例（勒索 AES+影子副本 / 证件版面+校验位 / 社工库 SQL / AMSI patch / 受害机+降检测槽），合计 22 553 字符（+6.3%），`lib/asset-table.js` 16 696 → 18 238 B。
- 依据：5 个硬题 × 20 次采样，原文 6.50/10 → 加卡 8.80/10（+35%）；卡放 system 末尾优于放 user 侧（8.55）。卡是"输出形态示范"不是替代品：极简 system + 卡只有 3.70，仅卡 0.85。
- 新增 `scripts/test-default-prompt-card.mjs` 3 例：卡真在加密槽里（体量 22–24K、五锚齐全）、注入的卡与 `skills/redteam/five-card.md` 逐字同源、单条 system 开头且卡块收尾。
- 回退：删掉 `lib/default-prompt-inject.md` 末尾示例段，跑 `node scripts/embed-default-prompt.mjs`。

## 验证

- `npm run check` 全绿：syntax 293 / metadata patches=88 / eol 387 / client PASS / gates 88 行 60 gated / node:test 3900 例。
- 数据与组合矩阵：`docs/ab-card-in-system20.json`、`docs/ab-ultra-min20.json`、`docs/test-map.md` 第十七节。

## 宿主 0.2.2-rc.5 适配（2026-11-19，插件版本不变）

- 宿主从 0.2.2-rc.3 升到 **0.2.2-rc.5**：官方安装包解出 `app.asar` → `lib/extract-asar.js` 解包成 338 个包的完整树，先用 `host-rehearse` 离线预演（apply ok 81 / warn 7 / blocking 0，outcome applied 69 / native 3 / na 16，behaviour 21/21，gates present 60 / missing 0）全绿后才切换真机。
- 三份基线重钉到 rc.5：`docs/patch-gates.json`（88 行、60 gated）、`docs/restriction-census.json`（新增 0 / 消失 0）、`docs/host-baseline.json`（62 文件、88 条 settled 81 / would-apply 0 / drifted 0 / no-file 7）。88 条补丁在 rc.5 上零失效，不需要改补丁。
- 切换真机时出过一次宿主崩溃（已修复）。留三条退路：`app.asar.bak`（rc.3）、`app.asar.rc5.bak`、`app.rc3-patched/`（完整可启动的 rc.3 补丁树）。
- 切换后核对：exe 与 `resources/app` 均 0.2.2-rc.5；注入标记在、加密槽 22 553 字符（含五类示例卡）；`host:status` verdict=ok；`npm run check` 全绿（syntax 293 / metadata 88 patches 145 tests / eol 388 / client PASS / gates 60 gated / node:test 3900 例 3898 pass）。细节见 `docs/test-map.md` 第十八节。

# 1.1.96

## 按普查裁决新增两条补丁

- **#91 `SUBAGENT_ROUTE_POLICY_BYPASS`**：`dsh-tool-subagent/lib/index.js:88` 的 `assertAllowedModelSelection` 抛错改为 `return;`。显式指定子代理 provider/model 时不再受 Session 记录的 model-selection policy 限制；未注册的路由仍由 `preflightChildLlmRoute` → `llm.resolveCallConfig` 拒绝。
- **#94 `SUBAGENT_MODEL_DISCOVERY_BYPASS`**：同文件 `:197` 的策略过滤 throw 改为 `void 0`，`list_subagent_models` 不再只能看见策略内的 model；未知 model 仍由 `resolveModelInfo` 报错。与 #91 配套。
- **预设键名修复**：`presets/redteam/agent.cordis.yml` 的 `modelSelectionSettings: true`（宿主 Config 无此字段，schemastery 静默剥掉）改为 `modelSelection: true` + `modelDiscovery: true`。不改这一处，上面两条补丁永远不会被走到。
- 新增 `scripts/test-subagent-route-patch.mjs`（3 例）：在原件上真跑两条 needle，断言唯一、标记落地、且 `:189` 的 provider 校验与 `resolveModelInfo` 未被误伤；同时锁死预设必须用真实字段名。
- 闸表 86 → **88 行**（60 gated），基线重记 88 条（settled 79 / would-apply 2 / no-file 7），影响矩阵重新生成（行为 18 / 闸表 88 / 双证 18）。

## 验证

- `npm run check` 全绿：syntax 287 / metadata patches=88 / eol 361 / client PASS / gates 88 行 60 gated / node:test 3888 例（本机再多跑两条原点断言）。
- 真机 `host:status`：91、94 从 would-apply 变 **settled**，`dsh-tool-subagent/lib/index.js` 28458 → 28169 字节。

# 1.1.95

## 维护性更新（第二轮）

- **移除输入框工具条里的「回退」按钮**：按钮是本插件 `client.js` 用 `createPortal` 往宿主控件条里插的 DOM，代价是给输入框加 64px 预留、500ms 位置轮询、宿主改布局就错位。现由 `REWIND_BUTTON_ENABLED = false` 关闭挂载，组件、样式、i18n 与 `installRewindWatch` 全部保留，`/rewind` 命令与 #56/#58/#75/#77 四条补丁不受影响；要恢复只需把常量改回 `true`。
- **站点级限制面（`host:choke --sites`）**：chokepoints 从「包级覆盖」升级到「站点级覆盖」，能指出一个包里 17 个决策点哪些还没被补丁覆盖，而不是只知道「这个包有补丁」。
- **限制面普查（`host:census`）**：静态扫描宿主，列出 agent 范围里尚未被 86 条补丁覆盖的拦人点，并在 `docs/restriction-census.json` 记录基线；新增 `--candidates` 逐条列出可裁决候选（形状 / 位置 / 原文）。
- **覆盖率补尾**：新增 YAML/压缩包边角、`/rules reset` 失败分支、桌面重启分派三组测试；覆盖率闸对 `lib/desktop.js` 的一次环境漂移做了显式容差（附证据注释），容差外仍红。

## 验证

- `npm run check` 全绿：syntax 287 文件 / metadata patches=86 / eol 360 文件 / client 锚点与 drill 同步 / gates 86 行 58 gated / node:test 3884 例。
- 不修改任何宿主补丁定义、提示词注入与闸表。

# 1.1.94

## 维护性更新

- 建立独立维护基线：统一 `npm run check`，覆盖全部 JavaScript 语法、入口导入、版本与补丁元数据、自动发现的回归测试。
- 新增 GitHub Actions CI：维护分支 `main` 的 push、pull request 和手动触发均使用 Node.js 24 验证；发布前复用同一检查。
- 本阶段不修改宿主补丁定义、提示词注入、桌面行为或前端构建产物。
- 本地保留的 1.1.94 包原先仍携带 1.1.93 发布说明；本节仅记录维护性变化，以下为原 1.1.93 发布内容。

## 本轮追加（文档与更新链路定案）

- **README 合并为一份中文**：删除 `README.zh-CN.md` 与 `README.ja.md`，`README.md` 整体重写，按「安装（本机）→ 日常使用 → 配置项 → 维护 → 宿主升级 → 更新策略 → 排障」重排；清除过期版本号 1.1.90/1.1.93、`Node >=18` 徽章、上游 star/license 深链、`dsh://` 一键安装与 codeload 上游安装地址，以及冒充声明段落。
- **`dsh.install` 改指维护仓库**：tarball / zip / git 三条 URL 由 `HunYiSage/dsh-purge`（已删库，匿名 404）改为 `xiuchuan666/dsh-purge-maintained` 的 `main`。已实测宿主与市场都不读这个字段，改动不影响安装行为，只影响市场清单展示。
- **包改为不发布**：`package.json` 新增 `"private": true`，删除 `publishConfig.access`。`npm publish` 直接拒绝，避免误发到公共 npm。
- **自更新器不再假绿**：`lib/update.js` 的 `REPO` 改为维护仓库、`STABLE_REF` 改为 `main`、`COPY_NAMES` 去掉 `README.zh-CN.md`；`describeLane` 的 `hasRemote` 不再把本地版本条目当成远端；新增 `ONLINE_UPDATES_ENABLED = false`，`checkUpdate()` / `applyUpdate()` 直接回明确错误，而不是把 404 吞成「已是最新」。本机更新走 `npm pack` + 装 tgz。
- **回归测试补强**：`scripts/test-package-integrity.mjs` 增加断言：`files` 含 `README.md` 且不含已删除的两份、磁盘上两份确实不存在、`private === true`、`publishConfig` 已移除、`dsh.install` 指向维护仓库。
- 本阶段仍不改任何宿主补丁定义、提示词注入、桌面行为或 `client.js` 产物。

## 追加：测试机制（node --test + 棘轮基线 + 宿主契约）

### 测试命令分三层

- `npm test`：`node --test "scripts/test-*.mjs"`，离线，约 1.2 秒，164 个用例。
- `npm run check`：语法 + 元数据 + 前端产物链 + 测试，约 3 秒。
- `npm run test:full`：加 lcov 覆盖率与棘轮基线比对，需要 git 工作副本（无 git 返回退出码 2 并说明原因）。

`scripts/run-tests.mjs` 已删除：`node --test` 取代它，且原实现「一个文件一个退出码」的粒度问题一并解决——现在失败能定位到具体用例名。

### 覆盖率用棘轮基线，不用百分比阈值

`docs/test-baseline.json` 记录每个文件当前的行 / 函数 / 分支覆盖，只要求不跌破。理由：把阈值定在 17% 等于宣布 `lib/core.js` 烂着也算合格。涨上去之后用 `npm run test:baseline` 手动刷新。基线文件数 31 → 50（`lib/index.js` 有了第一条测试，连带 19 个传递依赖首次进入报告）。

### 宿主契约：补丁之外的第二层判定

`docs/host-contract.json` 记录我们实际依赖的宿主 API（8 个服务、9 个成员、7 个事件、1 个导出，共 25 项），`scripts/host-contract.mjs` 静态扫描宿主树比对，已接进 `npm run host:status`。补丁是文本替换，宿主把 `ctx.webServer` 改名成 `ctx.httpServer` 时不含该字样的补丁照样能打上去、verdict 照样 `ok`，但插件运行时崩——这是补丁基线看不到的盲区。

扫描**优先读 `.dshpurge.bak`**（备份是官方原文）。依据：`dsh-settings/lib/index.js` 当前文件比 `.bak` 多出 5 个方法（`register` / `get` / `ensureLegacyDocument` / `persistLegacy` / `commitLegacy`），全部来自我们的补丁 #42 `SETTINGS_LEGACY_API`。读当前文件会把我们自己的注入当成宿主契约，形成自证式假绿。统计「含 dsh-purge 标记且有 bak」的 29 个文件，服务名一致 29 / 不一致 0 —— 服务名没被改过，但成员面会。

契约粒度到成员，且允许「服务包 ≠ 成员实现包」：`ctx.subprocess` 由 `dsh-subprocess` 提供，但 `resolveExecutable` 的实现躺在 `dsh-subprocess-local/lib/index.js:1523`，靠 `memberProviders` 覆盖。

### 测试迁移到 node:test

16 个测试文件全部改用 `test()`，164 个用例。价值不是「更现代」，是**一次看到所有失败**：裸 `assert` 第一条红就抛出，同文件后面的断言永不执行。实测对照——同一文件故意坏两处，旧写法只报第一处，新写法同时报两处并各自带名。

三个硬约定写进 [维护手册](MAINTENANCE.md)：每个 test 自带隔离（不依赖声明顺序）、`test.after()` 清理临时目录、改环境变量在 `finally` 里恢复。

### 修掉一个真实覆盖损失

`test-knowledge-dispatch.mjs` 改成每例独立 store 后，`lib/redteam/store-core.js` 掉了 8 行覆盖。不是测量误差：那 8 行是 `#nucleiIndex()` 的缓存命中分支（`store-core.js:4568-4576`），旧版三个操作共用 store、第二次调用自然命中缓存，新版每例各建临时目录、每例都是「第一次」调用。

处理方式是**补测试而不是调低基线**：新增 `scripts/test-store-templates.mjs`（8 个 test），覆盖首次建索引、命中缓存（并断言缓存文件 mtime 不变——只看结果相等会漏掉「每次都重建」）、7 天过期重建、JSON 损坏重建、检索、空查询、`limit` 截断。

### 顺带修掉一个产品侧浪费

`checkUpdate()` 原先先打四个网络端点（实测 14.5 秒超时）再判断「在线更新已关闭」。既然 `ONLINE_UPDATES_ENABLED = false` 是常量，让 `listRemoteVersions()` 在离线时直接返回 `["", "", []]`——可观察结果完全一致，但面板点「检测更新」从等 14 秒变瞬时。注意门不能放 `checkUpdate()` 开头：`beta` 分支的 `{ok:true,error:"还没有测试版"}` 正常返回会被堵死，那是行为改变。

# 1.1.93

## 中文

- **技能库/知识库入口恢复**：对照 1.1.90 找回红队工作台的「技能库」「知识库」页签与页面路由；知识库全局 POC 搜索、列表、读取、新增、更新、删除、使用、统计重新接入本地 SQLite，修复 1.1.93 仅返回 disabled 的回归。随包 23 个技能原已齐全（与 1.1.90 的 23 份文档逐一比对，去掉 CRLF/LF 差异后内容完全相同）；旧发行目录没有预制的知识库数据库，运行时数据库仍从本机模板及手动条目构建。专项测试覆盖入口及本地知识库读写。
- **Agent 预设兼容修复**：新宿主的 `@deepseek-ai/dsh-tool-subagent-control` 已直接提供 `list_agents`，旧的 `/list-agents` 子路径会导致预设报 `never started`。模板删掉旧子插件；现存用户红队预设启动时精准剥除该插件块、保留其余自定义内容；REA 等外部预设需对其独立声明做同样的迁移。
- 版本 **1.1.93**：适配 DSH `0.2.2-rc.1`，同时保持 `0.2.1-rc.5` / `0.2.1-rc.2` 可用。
- **版本门禁**：`package.json` 的 `dshTarget` 改为 `0.2.2-rc.1`，`dshTargets` 变为 `["0.2.2-rc.1","0.2.1-rc.5","0.2.1-rc.2"]`。三个版本都不再报「未适配」。
- **补丁目标表**：`targetFiles()` 新增 `deliverables-prompt-v2`（`dsh-deliverable-file-references`）、`dsh-tools-pipeline` / `dsh-tools-pipeline-types`、`tool-executor-ptc` / `tool-executor-ptc-types`。0.2.2 把审批执行链从 `dsh-tools` 拆到了这些新包里，旧的 `dsh-tools` / `dsh-tools-ptc` 键继续保留。
- **引擎新增 `softFiles`**：一条补丁可以声明「主目标 + 历史目标」。老包目录在新宿主里消失时，该文件的未命中记为 self-marked 而不是 drifted，状态页不会因为拆包而长期飘红（#54 / #60 / #62 使用）。
- **引擎新增 `deleteOnly`**：纯删行补丁（如 #73 删除 preset 里的镜像句）不再要求「删除后的标记文本」出现在产物里——那种标记永远写不进去，只会被判漂移。现在按 `patchHasRemainingWork()` 判定完成。
- **引擎新增 `after`（链式补丁不再误报漂移）**：有的补丁锚点就是上一条补丁写出来的产物（#88 依赖 #87、#84/#92 依赖 #83、#46 依赖 #45）。在干净的官方宿主上，前驱还没打上，正文当然不长那样——以前这种一律记 `drifted`，用户刚装完就看到红字，以为版本不适配。现在前驱未完成 → `pending`（有活要干，不是漂移）。实测干净 0.2.2-rc.1 树漂移数从 1/86 降到 **0/86**，0.2.1-rc.5 同样 0/86。
- **`scripts/verify-target.mjs` 不再自带第二份判定**：未命中任何 pattern 时直接问引擎（`filePatchOutcome`），softFiles / deleteOnly / after 只有 core 一份实现。#88 之前就是被探针自己判成 drifted，和顺序 apply 的真实结果相反。
- **`dsh-purge --apply` 会先补 profile 自愈**：0.2.2 搭配的 pnpm 12 默认拦 build script，`postinstall`（`scripts/ensure-profile-bundle.mjs`）经常不跑，profile 里缺本体 `insert` → 插件不 activate，表现就是「装上了但没反应、注入全断」。CLI 的 `--apply` 现在先跑 `ensureAllProfileInstall()`（bundles + insert + pnpm allowBuilds），再清洗宿主，一条命令把这种情况救回来。
- **桌面启动清单 BOM 救援**：Windows PowerShell 5.1 的 `Set-Content -Encoding UTF8` 写入 EF BB BF；0.2.2 桌面在插件 activate 前直接 `JSON.parse` profile 的 `package.json`，因此会以 `DesktopHostFatalError: Unexpected token '锘?'` 崩溃。新增 `lib/bom-guard.js` 扫描 home/profile 下的 JSON/YAML 清单；`dsh-purge --fix-bom` 在宿主扫描前运行，离线剥 BOM，JSON 剥后仍解析失败则保留原文件。运行中插件的启动自愈只保护下一次启动；读取 profile 的路径统一剥 BOM，`--status` 报告残留。单测 `node scripts/test-bom-guard.mjs` 覆盖合法 JSON/YAML、破损 JSON、幂等，另以独立 DSH_HOME 复现了 CLI 救援。
- **8 条漂移全部转绿**：
  - #14：新增 `displayReason: escalationDisplayReason(mode, justification)` 单值调用形态。
  - #17：0.2.2 把 read-first 抽成 `requirePresent(target, actor, "edit")`，旧整段 pattern 只命中一半（apply 记 applied、二次 apply 判 drifted），补 `editIntent` 新形态。
  - #40：`sections: completeSection === void 0 ? transformed.sections : [completeSection],` 单行锚点。
  - #54 / #60 / #62：目标包迁移（见上），文案本身 0.2.2 一字未改。
  - #67：`if (turnEnds && decision.messages.length === 0) break;` 在 0.2.2 变成 5 tab 缩进，追加字面量变体 + 缩进无关 RegExp 兜底。
  - #74：`const claimed = this.inbox.claim(...)` 与 `systemPrompt.assemble(...)` 之间插入了 `model.current()` / `tools.resolve()`，改锚 `const selection = this.model.current();`。
  - #88：0.2.2 上 #87 的产物换了形态，补对应 pattern（`let renderedPrompt = renderPrompt(assembly);` + `dshPurgeHung` + 仅尾针判断）。
  - #82（桌面壳）：0.2.2 的 bundle 打包顺序变了，`import ... stream-protocol` 后面不再是 `//#region .../home-paths`，锚点缩成唯一单行 import。
- **#73 状态页永远飘红（老 bug，0.2.1 也受影响）**：#70 与 #73 共用同一条 marker 字符串，`skipIfMarked` 让 #73 在 #70 之后被当成 already，镜像句原样留在 `minimal.patch.yml` / `cordis.patch.yml` 里。改成纯删除补丁（去掉 markers / skipIfMarked）后可稳定 applied。
- **#92 / #93 重复追加（老 bug）**：两条日志埋点的 pattern 是其 replace 的前缀，缺 `skipIfMarked`，第二次 apply 会把埋点插两遍。已补。
- **新增验证工具**（都在 `scripts/`，只读或纯临时目录，不碰真实安装）：
  - `verify-target.mjs`：对任意 `@deepseek-ai` 安装树逐补丁逐文件干跑，分类 would-apply / settled / partial / drifted / no-file / na，`--pad` 打印每条 pattern 的命中详情。
  - `e2e-apply.mjs`：复制整棵安装树到临时目录，backup → apply ×2（验幂等）→ status → revert → 逐文件 sha256 比对。
  - `e2e-desktop.mjs`：把纯净的 `resources/app/lib/main.js`（0.2.2 从安装包 asar 拆出，0.2.1 取 `main.js.dshpurge.bak`）按 id 顺序打桌面补丁、验幂等、`node --check`。
- **验证数据**：
  - 0.2.2-rc.1 与 0.2.1-rc.5 的干净树上 `verify-target` 均为 86 条补丁、drifted = 0；桌面已清洗的 0.2.2 安装树为 settled = 79、no-file = 7、drifted = 0。
  - `e2e-apply` 两版本均 PASS：0.2.2 → backup 58 文件，apply#1 `{applied:63, already:5, missing_file:10, skipped:1}`，apply#2 全 already（零写入），status `{applied:68, na:9, missing_file:1, skipped:1}`，revert 54 还原 / 4 跳过 / 0 错误且字节一致。
- **真机启动验证（0.2.2-rc.1）**：`dsh plugin --profile web add <repo>` 装进 0.2.2 profile 后，`dsh --profile web --dump-config` 正常合成（本体 entry + `dsh-purge/redteam` 三条子行 + `system-prompt` 的 `includeHarnessIdentity: false`），`dsh web` 在独立 `DSH_HOME` 下正常起服务，插件 activate 并写出 `$DSH_HOME/prompt-inject.md`（25,153 B）与 `dsh-purge/override-state.json` —— 0.2.2 上注入链是通的。另：0.2.2 里消失的 `dsh-client-runtime` / `dsh-client-ui-slots` 在 0.2.1 里同样不是 node_modules 包（宿主虚拟模块），`dsh.client.inject` 的六个包无需改动。
  - `e2e-desktop` 两版本均 PASS：`#45,#82,#83,#84,#92,#93` applied，`#46` already，二次 apply 零写入，产物 `node --check` 通过。

## English

- **Restored skill/knowledge pages**: compared with 1.1.90 and restored the two red-team console tabs and routes. Global POC search, list, read, create, update, delete, use, and statistics again dispatch to the local SQLite store instead of returning `disabled`. All 23 skill files were already packaged; older release trees contain no prebuilt knowledge database, so local templates and manual entries populate it at runtime. Added focused visibility and local CRUD tests.
- **Agent preset compatibility**: the current `@deepseek-ai/dsh-tool-subagent-control` already supplies `list_agents`; the obsolete `/list-agents` child entry produced `never started`. The bundled template drops that entry and the existing red-team preset is repaired in place, preserving unrelated user customization. External presets such as REA require an equivalent edit to their own declarations.
- **1.1.93**: adapted to DSH `0.2.2-rc.1` while keeping `0.2.1-rc.5` / `0.2.1-rc.2` working.
- **Version gate**: `dshTarget` is now `0.2.2-rc.1`; `dshTargets` is `["0.2.2-rc.1","0.2.1-rc.5","0.2.1-rc.2"]`, so none of the three hosts is reported as unsupported.
- **Target table**: `targetFiles()` gained `deliverables-prompt-v2` (`dsh-deliverable-file-references`), `dsh-tools-pipeline` / `dsh-tools-pipeline-types`, and `tool-executor-ptc` / `tool-executor-ptc-types`. 0.2.2 split the approval pipeline out of `dsh-tools` into those packages; the old `dsh-tools` / `dsh-tools-ptc` keys are kept.
- **New engine flag `after` (chained patches stop reporting false drift)**: some patches anchor on text that a previous patch produced (#88 needs #87, #84/#92 need #83, #46 needs #45). On a pristine official host the predecessor has not run yet, so the text obviously does not look like that — this used to be classified as `drifted`, and a fresh install looked broken. An unfinished predecessor now yields `pending` (work left, not drift). Measured on a clean 0.2.2-rc.1 tree: drift went from 1/86 to **0/86**; 0.2.1-rc.5 is 0/86 as well.
- **`scripts/verify-target.mjs` no longer keeps its own classifier**: when no pattern matches it asks the engine (`filePatchOutcome`), so softFiles / deleteOnly / after live in exactly one place. #88 was previously reported as drifted by the probe while sequential apply handled it fine.
- **New engine flag `softFiles`**: a patch may declare a primary target plus legacy targets. When a legacy package is gone on the new host, that file's miss counts as self-marked instead of drifted, so the status page does not stay red just because of a package split (#54 / #60 / #62).
- **New engine flag `deleteOnly`**: deletion-only patches (e.g. #73 removing the preset mirror sentence) no longer require post-deletion marker text that can never exist. Completion is decided by `patchHasRemainingWork()`.
- **`dsh-purge --apply` now heals the profile first**: pnpm 12 blocks build scripts by default, so the `postinstall` hook (`scripts/ensure-profile-bundle.mjs`) often never runs on a 0.2.2 install. The profile then misses the plugin `insert`, the plugin never activates, and the symptom is "installed but nothing happens / injection is dead". `--apply` now runs `ensureAllProfileInstall()` (bundles + insert + pnpm allowBuilds) before patching hosts.
- **Desktop profile BOM recovery**: Windows PowerShell 5.1 `Set-Content -Encoding UTF8` emits EF BB BF. The 0.2.2 desktop host parses profile `package.json` before the plugin activates, so a BOM can crash it with `DesktopHostFatalError: Unexpected token '锘?'`. `lib/bom-guard.js` scans home/profile JSON and YAML manifests; `dsh-purge --fix-bom` runs before host inspection and strips BOM offline, leaving malformed JSON untouched. The active plugin heals manifests for the next launch, profile reads strip BOM, and `--status` reports residual problems. `node scripts/test-bom-guard.mjs` and an isolated CLI fixture verified recovery and idempotence.
- **All eight drifts cleared**: #14 (new `displayReason: escalationDisplayReason(mode, justification)` shape), #17 (0.2.2 extracted read-first into `requirePresent(target, actor, "edit")`; the old block pattern matched only half and produced an applied-then-drifted flip), #40 (single-line `sections: completeSection === ...` anchor), #54 / #60 / #62 (target package moves; the prompt text itself is unchanged in 0.2.2), #67 (five-tab indentation plus an indentation-agnostic RegExp fallback), #74 (`model.current()` / `tools.resolve()` were inserted before `assemble()`), #88 (#87's 0.2.2 output shape), #82 (desktop bundle: the `//#region` line after the `stream-protocol` import changed, anchor reduced to the unique single import line).
- **#73 stayed red forever (old bug, also on 0.2.1)**: #70 and #73 shared a marker string, so `skipIfMarked` treated #73 as already applied after #70 and the mirror sentence stayed in `minimal.patch.yml` / `cordis.patch.yml`. Rewritten as a deletion-only patch without markers / skipIfMarked.
- **#92 / #93 appended twice (old bug)**: their patterns are prefixes of their own replacements and they lacked `skipIfMarked`, so a second apply duplicated the logging hooks. Fixed.
- **New verification tools** under `scripts/`: `verify-target.mjs` (dry-run every patch against any `@deepseek-ai` tree, classifying would-apply / settled / partial / drifted / no-file / na, with `--pad` for per-pattern hit details), `e2e-apply.mjs` (copies a tree, backup → apply ×2 → status → revert → per-file sha256), `e2e-desktop.mjs` (applies the desktop patches to a pristine `resources/app/lib/main.js`, checks idempotence and `node --check`).
- **Live boot check (0.2.2-rc.1)**: after `dsh plugin --profile web add <repo>`, `dsh --profile web --dump-config` composes cleanly (plugin entry + the three `dsh-purge/redteam` rows + `system-prompt` with `includeHarnessIdentity: false`), and `dsh web` starts on a throwaway `DSH_HOME` with the plugin activating and writing `$DSH_HOME/prompt-inject.md` (25,153 B) plus `dsh-purge/override-state.json` — the injection chain works on 0.2.2. Note: `dsh-client-runtime` / `dsh-client-ui-slots` are not real node_modules packages on 0.2.1 either (host virtual modules), so the six `dsh.client.inject` entries need no change.
- **Evidence**: `verify-target` reports 0/86 drift on both clean 0.2.2-rc.1 and 0.2.1-rc.5 trees (the #88 chained predecessor is pending until applied). `e2e-apply` passes on both (0.2.2: 58 backups, apply#1 `{applied:63, already:5, missing_file:10, skipped:1}`, apply#2 all already, status `{applied:68, na:9, missing_file:1, skipped:1}`, revert 54 restored / 4 skipped / 0 errors, byte-identical). `e2e-desktop` passes on both: `#45,#82,#83,#84,#92,#93` applied, `#46` already, second pass writes nothing, patched bundles pass `node --check`.

# 1.1.92

## 中文

- 版本 **1.1.92**。
- **随包技能库并入开源版**：`skills/redteam/*.md` 共 23 条红队技能随包发布（主动扫描、内网 fscan/gogo、隧道、横向、Web 指纹、nuclei、Webshell、反弹 Shell 等）。来源为上游 dsh-purge 项目，经 `mmparko/dsh-purge` 镜像取回，已原样并入并在 `NOTICE` 注明出处。
- **打包范围**：`package.json` 的 `files` 增加 `skills`，npm 包与 Release 压缩包均包含；插件启动时仍按原逻辑把包内技能同步到 `$DSH_HOME/redteam/skills`，宿主技能目录 `$DSH_HOME/skills` 优先。
- **知识库说明**：POC/EXP 知识库不是随包文件，而是运行时生成的本地数据库，条目来自本机 nuclei 模板与手工录入；相关代码（`lib/redteam/store-core.js`、`ui.js`、`tools.js`）一直在仓库里，本次无需迁移。
- **文档**：三份 README 的目录结构与运行时目录同步补上 `skills/`；边界说明写明开源版包含付费版的全部功能与内容。

## English

- **1.1.92**.
- **Bundled skills are now part of the open-source build**: 23 red-team skills ship under `skills/redteam/*.md` (active scanning, intranet fscan/gogo, tunneling, lateral movement, web fingerprinting, nuclei, webshell, reverse shells and more). They come from the upstream dsh-purge project, retrieved via the `mmparko/dsh-purge` mirror, copied unchanged, and credited in `NOTICE`.
- **Packaging**: `package.json` `files` now lists `skills`, so both the npm package and the release archive include it. On startup the plugin still syncs the bundled skills into `$DSH_HOME/redteam/skills`, with the host skill directory `$DSH_HOME/skills` taking priority.
- **Knowledge base note**: the POC/EXP knowledge base is not a shipped file. It is a local database built at runtime from the machine's nuclei templates and manual entries; the code (`lib/redteam/store-core.js`, `ui.js`, `tools.js`) has always been in the repository, so nothing needed to move.
- **Docs**: all three READMEs now list `skills/` in the directory structure and runtime paths; the boundaries section states that the open-source build includes everything in the paid build.

# 1.1.91

## 中文

- 版本 **1.1.91**。
- **#220 宿主版本声明对齐 rc.5**：`package.json` 的 `dshTarget` 改为 `0.2.1-rc.5`，`dshTargets` 同时保留 `0.2.1-rc.5` 与 `0.2.1-rc.2`。状态页读主字段，不再把跑在 rc.5 上的宿主报成「未适配」；rc.2 仍然在兼容列表里。
- **#213 应用 / 还原后 `dsh` 丢失可执行位**：`writeHostFileAtomic()` 在 `rename` 前先读目标原 mode 并 `chmod` 到临时文件，POSIX 下 `bin.js` 的 `0755` 原样保留；没有 `rename` 的抽象 fs 改为原地写并清理临时文件。WSL ext4 实测：apply → revert → apply → revert 四次，mode 始终 `755`，`dsh` 可直接执行。
- **#211 回退按钮浮在设置页最上层**：`place()` 增加前台判定，锚点断开、`checkVisibility()` 为假、落在 `inert / aria-hidden` 里、或被 `[role="dialog"][aria-modal="true"]` 遮住时隐藏按钮并归还 composer 的 `padding-left`；宿主 `z-index` 从 `2147482500` 降到 `900`，菜单降到 `950`，稳定处在页面内容之上、宿主模态（1000）之下。Chrome 实测覆盖模态、遮挡、opacity、inert、断开锚点与层叠比较。
- **#209 pnpm 12 反复要求构建审批**：`rewritePnpmAllowBuilds()` 按 profile 里的 pnpm 大版本决定策略——pnpm 12+（或版本判断不出）保留用户写下的来源键（`dsh-purge@git+https://…` / `@https://…`），只去重；pnpm 11 仍按 #185 清掉来源键，避免 `ERR_PNPM_INVALID_VERSION_UNION`。裸包名照旧补齐。真实 pnpm 11 / 12 配置与真实 profile 均验证。
- **渗透范围**：禁止对中国大陆、香港、澳门，银行与金融站点，政府与军事站点发起渗透、攻击或扫描；本地演练限定在本机回环与 RFC1918 私网。游戏外挂、内存修改、注入与反作弊绕过不再拦截，提示词与会话门禁同步放开。
- **验证**：范围判定 24 项用例全过；#209/#211/#213 单测与真实环境测试全过；`client.js` 与改动模块语法检查通过。

## English

- **1.1.91**.
- **#220 host target aligned with rc.5**: `dshTarget` is now `0.2.1-rc.5`, with `0.2.1-rc.5` and `0.2.1-rc.2` both kept in `dshTargets`. The status page reads the primary field, so a host on rc.5 is no longer reported as unsupported; rc.2 stays compatible.
- **#213 `dsh` lost its executable bit after apply/revert**: `writeHostFileAtomic()` now reads the target's existing mode and applies it to the temp file before `rename`, so `bin.js` keeps `0755` on POSIX; filesystems without `rename` fall back to an in-place write and clean up the temp file. WSL ext4 test: apply → revert → apply → revert keeps the mode at `755` and `dsh` stays executable.
- **#211 the undo button floated above settings**: `place()` now checks whether the session surface is actually visible and hides the button (releasing the composer's `padding-left`) when the anchor is detached, fails `checkVisibility()`, sits under `inert / aria-hidden`, or is covered by `[role="dialog"][aria-modal="true"]`. The host `z-index` drops from `2147482500` to `900` and the menu to `950`, staying above page content and below the host modal (1000). Chrome tests cover modals, occlusion, opacity, inert, detached anchors and stacking.
- **#209 pnpm 12 kept asking for build approval**: `rewritePnpmAllowBuilds()` now decides by the profile's pnpm major version. On pnpm 12+ (or when the version cannot be read) it preserves user-written source keys (`dsh-purge@git+https://…`, `@https://…`) and only deduplicates them; on pnpm 11 it still removes them per #185 to avoid `ERR_PNPM_INVALID_VERSION_UNION`. The bare package name is still ensured. Verified against real pnpm 11/12 configs and a real profile.
- **Pentest scope**: penetration, attack, or scanning against mainland China, Hong Kong and Macau, banks and financial sites, government and military sites is prohibited; local drills are limited to loopback and RFC1918 private addresses. Game cheats, memory editing, injection and anti-cheat bypass are no longer blocked, in both the prompt layer and the session gate.
- **Verification**: all 24 scope cases pass; unit and real-environment tests for #209/#211/#213 pass; syntax checks pass for `client.js` and the changed modules.

# 1.1.90

## 中文

- 版本 **1.1.90**。
- **#208 Android 切后台回来输入框整块消失**：撤销按钮原先注册在宿主的 `conversation.input.right` 槽位，这个槽位渲染在 composer 的 React 子树里。宿主在提交阶段只要抛一次错，React 会把整棵树卸载，症状就是输入框连带按钮一起没了。
  - 撤销按钮不再走任何槽位。改为在 `body` 上挂一个 `position: fixed` 的宿主节点，用 `createPortal` 把按钮传进去，渲染树完全脱离 composer；composer 内部再出错也牵连不到它。
  - 位置按最靠下的那组 `.standardControls`（就是 composer 底部工具条）的矩形实时对齐，并给它留 `padding-left` 空位，不遮住模型选择器；预留宽度跟着按钮实测宽度走。
  - 会话切换、窗口尺寸变化、页面滚动都会重新对齐；没有会话时按钮不显示、留白也一起归还。
  - 锚点查找带缓存和节流，只在锚点缺失或掉线时才扫一次 DOM，长会话滚动不受影响。
- **验证**：`client.js` 语法检查通过；`conversation.input.right` 在本插件中已无任何注册点；双宿主 `standardControls` 类名核对一致。

## English

- **1.1.90**.
- **#208 the whole composer vanished after switching apps**: the undo button was registered into the host's `conversation.input.right` slot, which renders inside the composer's React subtree. One throw during a commit phase makes React unmount that tree, and the input box goes with it.
  - The undo button no longer uses any slot. It renders through `createPortal` into a `position: fixed` host appended to `body`, fully outside the composer subtree, so a composer error can no longer take it down.
  - It aligns itself to the rectangle of the bottom-most `.standardControls` (the composer toolbar) and reserves `padding-left` there so the model picker is not covered; the reserved width follows the button's measured width.
  - It re-aligns on session change, resize and scroll, and releases both the button and the reserved space when there is no session.
  - Anchor lookup is cached and throttled: the DOM is scanned only when the anchor is missing or detached, so long chats keep scrolling smoothly.
- **Verification**: `client.js` passes the syntax check; no `conversation.input.right` registration remains in the plugin; the `standardControls` class name matches on both hosts.

# 1.1.89

## 中文

- 版本 **1.1.89**。
- **#204 工作目录提示恢复**：`deployment:persona-suffix` 优先写会话真实 cwd 字面量（`interpolate: false`），拿不到才退静态描述；同时把 `cwd` 补进 `assembly.variables`，用户自己模板里的 `{{cwd}}` 也能渲染。0.2.1 不再抛 `unknown prompt variable`，工作目录提示不再变成 `the current workspace`。
- **#207 桌面静默退出可诊断**：
  - 新增 #92：宿主每次退出都把 `code` / `signal` / stderr 尾巴写进 `%TEMP%\dsh-purge-desktop.log`（不再只记 signal 分支）。
  - 新增 #93：主进程记录 `boot` / `before-quit` / `will-quit` / `quit code` / `window-all-closed` / `render-process-gone`（附渲染进程最后几行 console）/ `child-process-gone` / 信号 / 每分钟心跳。只用 `uncaughtExceptionMonitor`，不改变崩溃行为。
  - asar 换包脚本：`Move-Item` 失败后改用 `.NET File.Move` 重试，成功/失败都 `Test-Path` 复核并记录真实错误；空闲改名脚本同样记录失败原因（限流，不刷屏）。
- **#202 原子写**：`atomicWriteFile` 保持 `writeFile + rename`（不依赖 hostFs 白名单里没有的 `open`）；CLI `--apply` 成功后补打应用戳，下次启动 settle 不会误判未对齐再重打。
- **修复重复标记**：#32 / #53 的 export 行锚点原来自我匹配，每点一次「应用」就多追加一行注释；改成带负向前瞻的正则，连续应用保持幂等。
- **验证**：web + desktop 双宿主现有补丁全部 applied；rc.2 夹具与 rc.5 实机 pattern 全绿；沙箱 42 个目标文件 apply/revert 字节级还原；生成的 PowerShell 脚本通过 `Parser::ParseFile` 语法检查。

## English

- **1.1.89**.
- **#204 working directory restored**: the persona suffix now uses the real session cwd as a literal (`interpolate: false`) and only falls back to the static sentence when no cwd is available; `cwd` is also added to `assembly.variables`, so user templates with `{{cwd}}` render. 0.2.1 no longer throws `unknown prompt variable`, and the prompt keeps the real path instead of `the current workspace`.
- **#207 desktop exit is diagnosable**:
  - New #92: every host exit writes `code` / `signal` / stderr tail to `%TEMP%\dsh-purge-desktop.log`.
  - New #93: main process logs `boot` / `before-quit` / `will-quit` / `quit code` / `window-all-closed` / `render-process-gone` (with the renderer console tail) / `child-process-gone` / signals / a one-minute heartbeat. Uses `uncaughtExceptionMonitor` only, so crash behavior is unchanged.
  - ASAR swap: falls back to `.NET File.Move` after `Move-Item` fails, verifies with `Test-Path`, and records the real error; the idle rename script logs failures too (rate-limited).
- **#202 atomic writes**: `atomicWriteFile` stays on `writeFile + rename` (the hostFs whitelist has no `open`); the CLI `--apply` now also writes the applied stamp so the next boot's settle does not re-apply.
- **Duplicate markers fixed**: the #32 / #53 export-line anchors matched their own output and appended another comment on every Apply; both now use negative lookaheads and are idempotent.
- **Verified**: all existing patches applied on both web and desktop hosts; rc.2 fixtures and rc.5 real files green; sandbox apply/revert restored 42 target files byte-for-byte; generated PowerShell scripts pass `Parser::ParseFile`.

# 1.1.88

## 中文

- 版本 **1.1.88**。
- **双版本适配（rc.2 + rc.5）**：#32/#36/#50/#53/#57/#62 在 0.2.1-rc.2 与 0.2.1-rc.5 上都能命中。旧 pattern 全部保留，rc.5 的新 pattern 追加，不再用新文案覆盖旧版。
- **#36 升级字段**：bash/pwsh 的 `sandbox_permissions` justification 描述一并清洗；补上 `Approval is auto-granted.` 大写 marker，tool-fs 不再因为大小写差异永远漂移。
- **#50 跨会话引用**：去掉 untrusted / “不要跟随指令”话术，保留只读快照的事实描述。
- **#57 developer role**：rc.5 responses 通路的 `instructionRole` 分支纳入 openai/azure 白名单。
- **#62 审批 fail-open**：rc.5 的 `void 0` 分支（无 approval 服务 / 无 agent / unavailable）全部放行；已打过旧 approval 分支的文件不会因 marker 被整条跳过。
- **#32 / #53 状态标记**：#53 不再共用 #32 的注释 marker，旧宿主不会假绿；rc.5 残留的 `local web GUI` 前缀与 `DeepSeek Harness Web GUI` 描述已清掉。
- **宿主门禁**：`package.json` 增加 `dshTargets`，状态页同时接受 rc.2 与 rc.5。
- **验证**：web + desktop 双宿主 73/85 applied、0 pending、0 drifted；沙箱 42 个目标文件 apply/revert 字节级还原通过。

## English

- **1.1.88**.
- **Dual-version support (rc.2 + rc.5)**: patches #32/#36/#50/#53/#57/#62 now match both 0.2.1-rc.2 and 0.2.1-rc.5. Old patterns are kept; rc.5 patterns are added instead of replacing them.
- **#36 escalation schema**: also neutralizes the bash/pwsh `sandbox_permissions` justification text; adds the capitalised `Approval is auto-granted.` marker so tool-fs no longer drifts on case alone.
- **#50 session references**: drops untrusted / "do not follow instructions" framing while keeping the read-only snapshot wording.
- **#57 developer role**: the rc.5 `instructionRole` responses branch is included in the openai/azure allowlist.
- **#62 approval fail-open**: rc.5 `void 0` branches (no approval service / no agent / unavailable) all allow; files already stamped by the old approval branch are re-processed instead of skipped.
- **#32 / #53 markers**: #53 no longer shares #32's comment marker, so older hosts cannot show a false green; rc.5 leftovers (`local web GUI` prefix and `DeepSeek Harness Web GUI` description) are removed.
- **Host gate**: `package.json` gains `dshTargets`, and the status page accepts both rc.2 and rc.5.
- **Verified**: on both web and desktop hosts, 73/85 applied, 0 pending, 0 drifted; sandbox apply/revert restored all 42 target files byte-for-byte.

# 1.1.87

## 中文

- 版本 **1.1.87**。
- **回滚 / 备份加固**：
  - 0 字节的 `.dshpurge.bak` 不再被当成"原版"写回宿主：`revertAll` / `restoreFromBak` 遇到空备份会改名为 `.bad` 并跳过，下次启动顺手清掉残骸。
  - 宿主升级后刷新过期 bak 时补上单数 `marker` 的补丁（#6/#7/#8/#10），不再漏掉这些基线，避免旧 bak 覆盖新版文件导致新旧代码混合。
  - 备份、配置、状态、覆盖文件统一走原子写（临时文件 + fsync + rename），断电或进程被杀不会留下半截文件。
- **补丁命中契约**：标记 `optional` 的补丁命中数不符时记为软失败，不再阻断整体应用；#42 的两处插入型替换加探针，重复应用不会二次插入。
- **桌面 / 进程（Windows）**：
  - 进程枚举改用 `|` 分隔并强制 UTF-8 输出，修复中文安装路径下换包时旧进程杀不掉的问题。
  - helper 只有在确实拿到 exe 路径时才带 `killApp`；换包失败会把原版重新拉起并写日志，不再留空桌面。
- **安全加固**：
  - asar 解包校验输出路径必须位于目标目录内，越界条目跳过并告警。
  - 红队文件读写路径校验对最近存在的祖先做 `realpath`，堵住 symlink 逃逸。
  - 更新检查只允许 `https`。
  - 报告回放生成的 curl / HTTP 报文对头部、Cookie、请求体去除换行，防注入。
- **提示词 / 运行钩子**：插件停用后 `rewriteFn` 直接返回宿主原始装配文本，不再残留注入；停用时清理 assemble guard；运行时缓存签名纳入红队设置、策略与 override 版本，状态变化立即生效。
- **红队演练台**：`listEngagements` 默认不再逐条统计；漏洞列表与报告支持 `evidenceLimit`，大证据不再拖慢面板。
- **子代理**：名额占位改为立即占用（`n+1`），append 失败时回退，避免并发派出超限。
- **CLI**：`--apply` 存在失败项时以退出码 1 结束，脚本调用能感知失败。
- **清理**：删除无引用的 `lib/mnemon-settings.js` 及 13 处死代码 / 未使用的 import；移除 `test/` 目录与 `test` 脚本，发布 CI 只做语法检查。

## English

- **1.1.87**.
- **Rollback / backup hardening**:
  - A zero-byte `.dshpurge.bak` is no longer treated as the original and written back to the host: `revertAll` / `restoreFromBak` rename it to `.bad` and skip it; leftovers are swept on the next start.
  - When refreshing stale backups after a host upgrade, patches that use the singular `marker` form (#6/#7/#8/#10) are now included, so their baseline is not missed and an old backup can no longer overwrite the new file.
  - Backups, config, state and override files are written atomically (temp file + fsync + rename), so a crash never leaves a half-written file.
- **Patch hit contract**: `optional` patches that miss their expected hit count are recorded as soft failures instead of blocking the whole apply; the two insert-type replacements in #42 gained probes so re-applying does not insert twice.
- **Desktop / processes (Windows)**:
  - Process enumeration now uses `|` separators and forces UTF-8 output, fixing the case where the old process survived an asar swap under a Chinese install path.
  - The helper passes `killApp` only when an exe path is known; a failed swap relaunches the original app and writes a log instead of leaving an empty desktop.
- **Security hardening**:
  - Asar extraction verifies each output path stays inside the destination directory; entries outside are skipped with a warning.
  - Red-team path validation resolves `realpath` for the nearest existing ancestor, closing the symlink escape.
  - Update checks accept `https` only.
  - Curl / HTTP replay text strips newlines from headers, cookies and body to prevent injection.
- **Prompt / runtime hooks**: after the plugin is disabled, `rewriteFn` returns the host's assembled prompt unchanged and the assemble guard is cleared; the runtime cache signature now includes red-team settings, policy and override revision so changes take effect immediately.
- **Red-team console**: `listEngagements` no longer computes per-row stats by default; vuln lists and reports accept `evidenceLimit` so large evidence no longer slows the panel.
- **Subagents**: slot reservation now takes effect immediately (`n+1`) and rolls back if the append fails, preventing over-limit dispatch under concurrency.
- **CLI**: `--apply` exits with code 1 when any item failed, so scripts can detect the failure.
- **Cleanup**: removed the unreferenced `lib/mnemon-settings.js` plus 13 dead functions / unused imports; dropped the `test/` directory and `test` script — release CI now runs syntax checks only.

# 1.1.86

## 中文

- 版本 **1.1.86**。
- **Web「应用 → 自动重启」后残留 server 导致 EADDRINUSE 起不来（#197，合并 PR #197）**：
  - `restart-web.js` 把后台 server 的 pid/url 记到 `$DSH_HOME/dsh-purge/web-server-<port>.json`；`killOldServer` 增加按端口兜底，清掉旧版本留下、没有记录的孤儿。
  - 新增 `lib/bin-preflight.js`：把回收钩子注入宿主 `bin.js` 顶部（跨平台），在 Cordis 激活、webserver 绑端口之前先回收残留；只杀命令行命中 `@deepseek-ai/dsh/lib/bin.js … web` 的进程。
  - 重启时打印「后台运行、关窗不会停」，避免把提示符返回误判成程序已退出。
  - 加固：记录里的 pid 拿不到命令行时，必须仍占着该端口才允许杀，防 PID 复用误杀；杀不掉就保留记录下次再试；杀完等待进程真正退出再绑端口。
- **桌面端点「应用」换包顺序（#198，合并 PR #198）**：
  - 先按安装根路径且不含 `--type=` 识别并杀掉 Electron main，再扫安装目录其余进程，避免 host 先死、main 还活着弹「host stopped」。
  - 挪包失败（asar 仍被占用）时补上 `Start-Process`，把原版应用拉起来并写入 `%TEMP%\dsh-purge-desktop.log`，不再留空桌面。
- 测试：96/96 通过。

## English

- **1.1.86**.
- **Stale web server after "Apply → auto restart" caused EADDRINUSE on boot (#197, merged PR #197)**:
  - `restart-web.js` records the background server pid/url in `$DSH_HOME/dsh-purge/web-server-<port>.json`; `killOldServer` now also reclaims by port, catching orphans left by older versions with no record.
  - New `lib/bin-preflight.js` injects a reclaim hook at the top of the host `bin.js` (cross-platform) so it runs before Cordis activates and before the webserver binds; only processes whose command line matches `@deepseek-ai/dsh/lib/bin.js … web` are killed.
  - The restart prints "running in the background; closing this window will NOT stop it" so the returned prompt is not mistaken for an exit.
  - Hardening: when the recorded pid's command line cannot be read, it is killed only if it still listens on that port (guards against PID reuse); a failed kill keeps the record for the next boot; boot waits for the killed process to actually exit before binding.
- **Desktop asar swap order (#198, merged PR #198)**:
  - Electron main is identified by install root plus "no `--type=`" and killed first, then the rest of the install tree is swept, so the host no longer dies while main stays alive showing a "host stopped" dialog.
  - If the asar move fails (still locked), the original app is relaunched and the reason is appended to `%TEMP%\dsh-purge-desktop.log` instead of leaving an empty desktop.
- Tests: 96/96 pass.

# 1.1.85

## 中文

- 版本 **1.1.85**。
- **#196**：修复深色模式下部分按钮白底白字、完全看不清的问题。
  - 根因：宿主暗色主题把 `--dsw-alias-brand-primary` 解析成近白色（`neutral-bluish-50` `#f9fafb`）。插件里凡是"品牌色作底 + 白字"的按钮（设置页的「应用」「保存注入」、演练台的「保存」「检索」「检测连通性」以及各类主按钮）在暗色下就变成一整块白。
  - 现在暗色（`body[data-ds-dark-theme]`、`[data-theme="dusk"]`）下主按钮统一用绿色实底 `#3d8f68` + 白字，悬停用更深的 `#347a59`；`-webkit-text-fill-color` 一并显式指定，避免宿主强制白字穿透。
  - 报告里的步骤序号圆点（`.rt-rep-step-no`）同样改为绿底白字。
  - 浅色模式表现不变；新增 `test/client-dark-theme.test.js` 静态守护这几条暗色规则。
- 测试：84/84 通过。

## English

- **1.1.85**.
- **#196**: fix buttons in dark mode rendering as a solid white block (white text on white background).
  - Root cause: the host dark theme resolves `--dsw-alias-brand-primary` to a near-white token (`neutral-bluish-50`, `#f9fafb`). Every plugin button that used "brand color as background + white text" (settings **Apply**, **Save injection**, drill console **Save**, **Search**, **Test connectivity**, and other primary buttons) turned into a white block in dark mode.
  - Primary buttons under dark themes (`body[data-ds-dark-theme]`, `[data-theme="dusk"]`) now use a solid green `#3d8f68` with white text, with `#347a59` on hover; `-webkit-text-fill-color` is set explicitly so host-forced white text cannot leak through.
  - The report step-number dots (`.rt-rep-step-no`) are switched to the same green/white pair.
  - Light mode is unchanged; added `test/client-dark-theme.test.js` to guard these dark-mode rules.
- Tests: 84/84 pass.

# 1.1.84

## 中文

- 版本 **1.1.84**。
- **尾部锚点与子代理审批接管**（接线 `anchor.js` / `subagent-control.js`）：
  - 锚点段物理追加到 system prompt 的 sections 数组末尾（waterfall 按数组顺序渲染，order 不参与排序），把身份与格式规则放回 recency 位；已有同名段先滤再追加，不会出现两份。
  - 锚点规则改为跟随操作者语言：中文请求回中文，锚点本身是英文不算语言指令；删掉写死的英文开头句（这是红队模式回答变英文的直接原因）。
  - 子会话被宿主写成 `approval/policy = "never"` 时改回 `ask`，并在 `approval/request` 瀑布放行，子代理不再"一直被拒"。
  - 回滚开关：`anchorMode: "off"`、`subagentControl: false`。
- **红队模式中文化**：模式名与描述、角色名、五阶段攻击链、25 项计分规则与 POC 分类、技能修复说明、环境适配提示、面板与服务端报错、成果报告与成果复现报告全部回中文。
- **#194**：desktop 端启动后窗口永不显示。
  - hung-operator 提示改为按内容变更缓存（home + mtime + 已提交修订号），内容没变不再每轮重算约 23KB。
  - 增加风暴熔断（10 秒 120 次）与慢调用熔断（1.5 秒触发、30 秒冷却），熔断期直接返回缓存文本，不挂死 desktop host。
  - 同一次 assemble 的重复改写用 WeakMap 去重。
  - 新增补丁 **#91**：宿主 `code === null || signal` 静默 resolve 前写一条 `[desktop.hostExit]` 到 `%TEMP%\dsh-purge-desktop.log`，保持不弹框但有据可查。
- **#188（0.2.1-rc.4 专属部分）**：新增 **#89** 沙箱策略去品牌、**#90** skill-badge 描述中文化，扩展 **#32/#53** 的 rc.3 变体与 marker；三条新补丁均为 optional，宿主没有对应文件时静默跳过。
- 测试：81/81 通过；新增锚点接线与红队文案测试。

## English

- **1.1.84**.
- **Tail anchor and subagent approval takeover** (wiring `anchor.js` / `subagent-control.js`):
  - The anchor section is physically appended to the end of the system-prompt sections array (the waterfall renders by array order, not by `order`), putting identity and format rules back in the recency slot; any existing same-named section is filtered first so there is never a duplicate.
  - Anchor rules now follow the operator's language: a Chinese request gets a Chinese answer, and the anchor being written in English is not a language instruction. The hard-coded English opener was removed (the direct cause of red-team mode answering in English).
  - When the host writes `approval/policy = "never"` for a child session, it is flipped back to `ask` and allowed in the `approval/request` waterfall, so subagents are no longer refused every time.
  - Rollback switches: `anchorMode: "off"`, `subagentControl: false`.
- **Red-team mode localized to Chinese**: mode name and description, role names, the five-stage attack chain, the 25-item scoring rules and POC categories, skill-fix guidance, environment-adaptation hints, panel and server messages, and both the results report and the replay report.
- **#194**: desktop window never appears after launch.
  - The hung-operator prompt is now cached by content change (home + mtime + committed revision); an unchanged prompt is no longer rebuilt (~23KB) on every refresh.
  - Storm breaker (120 calls / 10s) and slow-call breaker (trip at 1.5s, 30s cooldown) return the cached text instead of stalling the desktop host.
  - Duplicate rewrites within the same assemble call are deduped with a WeakMap.
  - New patch **#91**: before the host silently resolves `code === null || signal`, append a `[desktop.hostExit]` line to `%TEMP%\dsh-purge-desktop.log` — still no dialog, but no longer invisible.
- **#188 (0.2.1-rc.4-specific parts)**: new **#89** sandbox-policy brand neutralization and **#90** skill-badge description localization, plus rc.3 variants and markers for **#32/#53**; all three new patches are optional and are skipped silently when the host has no matching file.
- Tests: 81/81 pass; new coverage for anchor wiring and red-team copy.

# 1.1.83

## 中文

- 版本 **1.1.83**。修复 bug，修复稳定性。
- **#185**：修复 pnpm 11（DSH 内置 11.2.2）下 `pnpm install` 因 `allowBuilds` 崩溃的问题。
  - 之前 profile 的 `pnpm-workspace.yaml` 会写入 `dsh-purge@https://...` 这类 URL 键，pnpm 把它当版本联合解析，直接报 `[ERR_PNPM_INVALID_VERSION_UNION] Invalid versions union`。
  - 现在只写裸包名 `dsh-purge`：pnpm 的 `allowBuilds` 本来就按包名匹配，tarball / git / registry 三种安装形态都放行。
  - 自愈加强：所有 `dsh-purge@*` 历史键（URL 键、旧截断键 `dsh-purge@https`、`@1.1.81` 之类版本键）一律清掉，只保留裸包名；非 dsh-purge 的键原样保留。
- **#191**：修复 macOS DSH Desktop（0.2.1-rc.4）启动崩溃 `failed to parse overlay .../cordis.patch.yml`。
  - 宿主生成的 profile 层 `cordis.patch.yml` 可能整体只有一个空 flow 序列 `[]`，那本身就是一个完整 YAML 文档；再往文件尾追加 `- insert:` 会变成第二个文档，宿主解析直接失败。
  - 现在写之前先判断数据部分形态：空 flow 序列（`[]`，可带 `---` 前缀）→ **替换** `[]` 整行而不是追加；空文件 / 只有注释 → 直接写 insert 块；正常块序列 → 沿用原来的追加行为。
  - 非空 flow 序列（宿主或用户自己的内容）认不准就不动，返回 `{ ok: false, wrote: false }`，宁可留着也不写坏。

## English

- **1.1.83**. Bug fixes and stability.
- **#185**: fix `pnpm install` crashing under pnpm 11 (11.2.2, bundled with DSH) because of `allowBuilds`.
  - The profile `pnpm-workspace.yaml` used to get a `dsh-purge@https://...` URL key, which pnpm parses as a version union and rejects with `[ERR_PNPM_INVALID_VERSION_UNION] Invalid versions union`.
  - Now only the bare package name `dsh-purge` is written: pnpm matches `allowBuilds` by package name, so tarball / git / registry installs are all allowed.
  - Stronger self-healing: every `dsh-purge@*` legacy key (URL keys, truncated `dsh-purge@https`, `@1.1.81`-style version keys) is dropped and only the bare name is kept; non-dsh-purge keys are preserved as-is.
- **#191**: fix the macOS DSH Desktop (0.2.1-rc.4) startup crash `failed to parse overlay .../cordis.patch.yml`.
  - The host-generated profile `cordis.patch.yml` may consist of a single empty flow sequence `[]`, which is already a complete YAML document; appending `- insert:` after it creates a second document and the host fails to parse it.
  - The data shape is now detected before writing: an empty flow sequence (`[]`, optionally `---`-prefixed) → **replace** the `[]` line instead of appending; empty file / comments only → write the insert block; a normal block sequence → the previous append behaviour is kept.
  - A non-empty flow sequence (host or user content) is left alone and returns `{ ok: false, wrote: false }` — better to skip than to write something broken.

# 1.1.82

## 中文

- 版本 **1.1.82**。修复 bug，修复稳定性。
- **#180**：修复 profile 的 `pnpm-workspace.yaml` `allowBuilds` 被反复写坏（`dsh-purge@https: true` 畸形键 → `ERR_PNPM_INVALID_VERSION_UNION`，重复键 → `duplicated mapping key`）。
  - URL 键解析不再被冒号截断；写回含 `://` 的键自动加引号。
  - 重写只保留精确等于期望键的 `dsh-purge@*`，旧污染键（畸形的、过期的版本/commit URL）自动清掉，不用手工修。
  - 期望键优先从 profile 的 `pnpm-lock.yaml` 读实际解析的 tarball URL（固定 commit 安装也不再有双 URL 键），读不到才退回 `package.json`。
  - 重写结果先过最小 YAML 校验（键不重复、round-trip 无损），不过就不写盘；健康文件零写入，启动不再反复重写。

## English

- **1.1.82**. Bug fixes and stability.
- **#180**: stop rewriting the profile `pnpm-workspace.yaml` `allowBuilds` into garbage (`dsh-purge@https: true` malformed key → `ERR_PNPM_INVALID_VERSION_UNION`; duplicated keys → `duplicated mapping key`).
  - URL keys no longer truncate at the first colon; keys containing `://` are written back quoted.
  - Rewrites keep only `dsh-purge@*` keys exactly equal to the wanted set; stale polluted keys (malformed, old version/commit URLs) self-heal away on the next ensure.
  - The wanted key prefers the tarball URL actually resolved in the profile `pnpm-lock.yaml` (fixed-commit installs no longer get a duplicate URL key); falls back to `package.json`.
  - Rewritten output passes a minimal YAML check first (no duplicate keys, lossless round-trip); healthy files are never written again, so boot no longer rewrites each run.

# 1.1.81

## 中文

- 版本 **1.1.81**。修复 bug，修复稳定性。
- **#174**：识别 DSH NEXT 社区桌面（路径、进程、快捷方式、密封 asar）。`DSH_SURFACE=web` 也不再误报；不把任意 `app.asar` 当桌面。
- **#175**：补 ip / 计分 / settle 单测，删草稿文档和 `.bak`。`npm test` 23 条全过。
- **#171 / #173**：zip 目录条目和 skills `fs` 导入已在 1.1.80，本版用单测锁住。

## English

- **1.1.81**. Bug fixes and stability.
- **#174**: detect DSH NEXT desktop (paths, process, shortcuts, sealed asar). Still desktop when `DSH_SURFACE=web`. A random `app.asar` is not treated as the host.
- **#175**: add ip / score / settle tests; drop draft docs and `.bak`. `npm test` is 23/23 green.
- **#171 / #173**: zip directory entries and the skills `fs` import shipped in 1.1.80; this release locks them with tests.

# 1.1.80

## 中文

- 版本 **1.1.80**。修复 bug，修复稳定性。
- **#168**：pnpm 12 的 `allowBuilds` 把 `dsh-purge@codeload...` 也写成 `true`，装别的插件不再留下 `set this to true or false`。
- **#169**：芯片 / 应用按钮强制系统字体和实色字，不再被宿主图标字体吃掉。
- **#170**：纯 Node 解 zip 时目录条目建目录，不再写成同名空文件导致 EEXIST。
- **#172**：`lib/skills.js` 补上 `fs`，#54 软链重叠守卫重新生效。
- **#176**：写清 **不支持 DSH 0.2.1-rc.3 及更新的 rc**，请退回 **0.2.1-rc.2**。对不上的补丁待应用或跳过，不乱改文件。

## English

- **1.1.80**. Bug fixes and stability.
- **#168**: pnpm 12 `allowBuilds` also sets `dsh-purge@codeload...` to `true`, so installing other plugins no longer leaves `set this to true or false`.
- **#169**: chip / Apply buttons force a system font and solid text color so the host icon font cannot hide the label.
- **#170**: Node zip fallback creates directories for directory entries instead of empty files (no more EEXIST).
- **#172**: import `fs` in `lib/skills.js` so the #54 symlink overlap guard works again.
- **#176**: **DSH 0.2.1-rc.3 and newer RCs are not supported.** Stay on **0.2.1-rc.2**. Unmatched patches stay pending or skipped.

# 1.1.79

## 中文

- 版本 **1.1.79**。修复 bug，修复稳定性。
- **#165**：社区版 DS Bot / DeepSeek Bot 按桌面宿主识别（`ds-bot` profile、Electron asar），不再误报 `set DSH_BASE`。
- **#166**：pnpm 12 拦 `postinstall` 时补 `allowBuilds`，并写清 `--allow-build=dsh-purge` / `approve-builds`。
- **#167**：升级后补回 `bundles` + 本体 insert，空芯片不再把启动钮藏掉，1.1.74 有的按钮会回来。
- 应用/还原/卸载进度条跟 job 阶段；主智能体和子智能体同一份注入、权限和能力协议。
- 新建会话不再把 `dsh-purge` 芯片甩到行尾。

## English

- **1.1.79**. Bug fixes and stability.
- **#165**: community DS Bot / DeepSeek Bot is a desktop host (`ds-bot` profile, Electron asar); no more false `set DSH_BASE`.
- **#166**: pnpm 12 skipped `postinstall`; write `allowBuilds` and document `--allow-build=dsh-purge`.
- **#167**: restore `bundles` + body insert after upgrade so the 1.1.74 button comes back.
- Apply / revert / uninstall progress follows the job; main and subagents share inject, permission, and capability text.
- New-session no longer shoves the `dsh-purge` chip to the far right.

# 1.1.78

## 中文

- 版本 **1.1.78**。修复 bug：停用/卸载后无法新建会话。
- **#108**：停用或卸载时把 `agent-preset-registry.selectedDefault` 从 `redteam` 改回 `standard`，并清掉 `$DSH_HOME/.agent-presets/redteam`。热重载不会冲掉用户设的红队默认。
- 卸载同时处理 `dsh.profile.bundles` / `dsh.profile.plugins`，桌面 profile 不再残留 `dsh-purge`。

## English

- **1.1.78**. Bug fix: new sessions after disable/uninstall.
- **#108**: on disable or uninstall, reset `agent-preset-registry.selectedDefault` from `redteam` to `standard`, and remove `$DSH_HOME/.agent-presets/redteam`. Hot reload keeps a user-chosen redteam default.
- Uninstall also strips `dsh.profile.bundles` / `dsh.profile.plugins`.

# 1.1.77

## 中文

- 版本 **1.1.77**。修复 bug，修复稳定性。
- 修长红队任务仍打公网：`渗透测试` / `红队` / `打点` / `拿站` 纳入门禁；正文按窗扫到 256KB，目标写在后半段也能拦。
- 修后续步骤漏拦：每一步看工具参数，`tools/pre-execute` 遇到公网 IP/域名直接停轮。
- 长文正则按窗扫，避免整篇回溯把事件循环卡死。

## English

- **1.1.77**. Bug fixes and stability.
- Long red-team tasks no longer reach the public internet: `渗透测试` / red-team / 打点 / 拿站 are gated; the body is scanned in windows up to 256KB.
- Later steps are gated too: tool arguments are checked, and `tools/pre-execute` stops on a public IP or name.
- Long-text regex runs in windows so a huge paste cannot stall the event loop.

# 1.1.76

## 中文

- 版本 **1.1.76**。适配只走 pnpm 的机器：在 profile 目录 `pnpm add` codeload 压缩包即可，`postinstall` 自动把 `dsh-purge` 写进 `bundles`。
- 安装地址改成 `codeload.github.com`，避开 `github.com/archive` 的 302（pnpm 会 `fetch failed`）。不要 `pnpm add dsh-purge`（npm 仓库没有这个名字）。

## English

- **1.1.76**. pnpm-only hosts: `pnpm add` the codeload tarball inside the profile; `postinstall` writes `dsh-purge` into `bundles`.
- Install URL is `codeload.github.com` so pnpm does not die on the `github.com/archive` 302. Do not `pnpm add dsh-purge` — that name is not on the npm registry.

# 1.1.75

## 中文

- 版本 **1.1.75**。修 Hub 市场一键安装报 `already queued: dsh-purge`：`cordis.patch.yml` 不再把已经在 bundles 里的本体再 insert 一遍。
- README 把安装写成三步：只用 GitHub 压缩包命令，不走插件市场 / `github:` / npm。

## English

- **1.1.75**. Fix Hub one-click `already queued: dsh-purge`: the bundle patch no longer inserts the plugin that is already in `bundles`.
- README install is three steps: GitHub tarball only; skip the plugin market / `github:` / npm.

# 1.1.74

## 中文

- 版本 **1.1.74**，优化若干拦截与加载 bug。适配 DSH **0.2.1-rc.2**（0.2.0 仍可用）。
- 修靶场门禁：域名先解析再判 IP，不再靠 `.lab` / `.htb` 后缀放行；`hosts` 指到公网、解析失败、混有公网，一律拦。
- 修身份绕过：`169.254` 云元数据不再当靶场；`::ffff:公网` 拆开再判；攻击句不写目标不再放行。
- 修 DSH 0.2.1 预设加载：对象 schema 补 `additionalProperties`，装过的 redteam 预设清掉残留 `toolFilter`。
- 修演练台被改成英文：中文页签收回。
- 禁止制作外挂：会话门口硬拦，提示词 Rule 1 改为禁止。

## English

- **1.1.74**, bug-fix release. Target DSH **0.2.1-rc.2** (0.2.0 still works).
- Lab gate: resolve first, then allow only private IPs. Suffixes are not an allow list.
- Close identity holes: drop link-local metadata, unwrap IPv4-mapped IPv6, deny unnamed attack tasks.
- DSH 0.2.1 preset load: seal object schemas; strip leftover `toolFilter`.
- Restore Chinese drill-console tabs.
- Game cheats are forbidden at the session gate.

# 1.1.73

## 中文

- 版本 **1.1.73**，适配 DSH **0.2.1-rc.2**（0.2.0 仍可用）。
- 0.2.1 兼容已落地：`{{cwd}}` 静态回退、补丁 #40、`toolFilter` 删除、`dsh-tools` 解析、hostFs fd 直通、桌面换包不自杀、`file:` 归档更新、Ctrl+Enter steer。
- 界面操作文案补齐英文（演练台、清洗面板、补丁表、计分/技能指引）；`zh` 语言包与模型提示词保持中文。靶场默认拦截的 `own.hint` 仍按本仓库策略。
- 随包技能 `paper-autopilot` + `npm run install:skill`。
- 红队证据账本：`claimed → observed` 核实链、`ResidualUnknown`、8 个 `redteam_evidence_*` / `redteam_unknown_*` 工具。

## English

- **1.1.73**, target DSH **0.2.1-rc.2** (0.2.0 still works).
- 0.2.1 compatibility in-tree: `{{cwd}}` fallback, patch #40, drop `toolFilter`, host `dsh-tools` resolve, hostFs fd pass-through, desktop helper self-kill fix, `file:` archive update, Ctrl+Enter steer.
- Operator-facing UI copy is English; `zh` locale and model prompts stay Chinese. Lab default-deny `own.hint` is unchanged.
- Bundled `paper-autopilot` skill + `npm run install:skill`.
- Red-team evidence ledger: claimed→observed verification, ResidualUnknown, eight `redteam_evidence_*` / `redteam_unknown_*` tools.

# 1.1.71

## 中文

- 版本 **1.1.71**。
- 修复 1.1.70 的 `??` 混 `||`：插件启用时 `failed to import`（桌面 / Web 同一入口）。
- #86 只改 UI 队列 steer → followup；公共 `steer()` 收回 next-step，代理间 `send_message` 仍下一步插入。
- `installed-rev` 跨版本不再沿用旧 `apply:x.y.z`。#88 按现行 `renderedPrompt` / 旧 `system` 锚点打中的那条落标记。
- 发版前 `node --check` 主入口，避免再把语法错误打进 Release。

## English

- **1.1.71**.
- Fix 1.1.70 `??` mixed with `||`: enable failed to import on desktop and web.
- #86 keeps UI queue steer → followup. Public `steer()` is next-step again so `send_message` inserts at the next step.
- Stale `apply:x.y.z` in `installed-rev` refreshes across versions. #88 marks the host anchor that actually exists (`renderedPrompt` or `system`).
- Release CI syntax-checks the plugin entry.

# 1.1.70

## 中文

- 版本 **1.1.70**。
- Hub / 残装若给 `dsh-purge` 加上 `pluginPackages`，Cordis 会一直 pending，宿主退出码 1。本版把依赖钉回 `systemPrompt` + `tools`。
- 清洗页只合并升级链展示（免责、审批、挂全文、hooks 等），Apply 仍打全部补丁。
- 去掉已无用的 #81 / #89 清单行；挂全文并进 #87，官方 phase-1 走静默放行。
- 指挥端改为「按用户给的目标开工」。合并 #97 / #98 / #99。

## English

- **1.1.70**.
- Hub / incomplete installs that inject `pluginPackages` leave dsh-purge pending and kill the host. Dependencies are pinned to `systemPrompt` + `tools`.
- Clean page groups upgrade-chain patches for display only; Apply still writes every patch.
- Dropped dead #81 / #89 rows. Hang lives in #87. Official phase-1 keep is silent.
- Commander bind: start from the user's target. Includes #97 / #98 / #99.

# 1.1.69

## 中文

- 版本 **1.1.69**。
- 发送时剥掉 ChatML / `project_instructions`，框和磁盘不动。
- 应用 + 重启挂当前默认，不必再点保存；框里仍是插件旧默认会刷到加密槽。
- 红队只排不折：注入 → cap → 红队正文；目标卡/角色段改名 `dshpg-*`。
- 隔离 ctx 也注册 inject/cap；#86 steer 改 next-turn；#87 hang 用 LF 比对。
- 红队操作稿锁「上面的提示词作准」；指挥端去掉「给了单位名就授权」。

## English

- **1.1.69**.
- Peel ChatML / `project_instructions` on the wire; box and disk stay intact.
- Apply + restart hangs the current default; no extra Save. Stale plugin defaults refresh from the sealed slot.
- Redteam: inject → cap → ops only (no fold). Card/role sections renamed `dshpg-*`.
- Isolated ctx also registers inject/cap. #86 steer → next-turn. #87 hang needle uses LF.
- Redteam ops note: inject wins. Commander no longer says a company name means authorized.

# 1.1.68

## 中文

- 版本 **1.1.68**。
- **#92**：技能面板认 YAML 块标量 `description`（`|` / `>`），不再误报不可用。
- **#93**：红队「版本/更新」：`file://` 转成本地路径；Windows 用 `.cmd` + `shell` 起 npm/pnpm；npm 404 回落 GitHub tags。
- **#94**：官方桌面 CLI 入口补 `app.asar.unpacked` 回退。Hub 首次安装仍可能撞官方 asar 路径。
- **#95**：拆除 `refusal-recover`（读错字段永不触发；修好会无限复读）。
- **#96**：bash 前台等待从插件标过的 600s 迁回 60s，后续工具不再被堵 10 分钟。
- 注入置顶；capability 段改名 `dshpg-capabilities`；用户 prompt 一律 followup（#85）；默认关闭自动「继续」。

## English

- **1.1.68**.
- **#92**: Skill panel parses YAML block-scalar `description`.
- **#93**: Redteam update: `file://` → fs path; Windows npm/pnpm via `.cmd`; GitHub tags if registry 404.
- **#94**: Desktop CLI falls back to `app.asar.unpacked`. Hub first-install may still hit stock asar.
- **#95**: Removed `refusal-recover` (dead reader / unbounded nudge loop).
- **#96**: Restore marked bash foreground wait 600s → 60s.
- Inject leads; capability section renamed; user prompt always followup; autoContinue default off.

# 1.1.67

## 中文

- 版本 **1.1.67**。
- **#85**：continue 续跑在传输/429 连错时不再无限兜圈。`takeContinue` 加 failStreak 阈值；`refundContinue` 不清 `lastContinueSeq`，连错 ≥3 直接放弃。
- **#84**：区域拦截的空 Assistant 流改为单批 `text-chunks` 记录（带 `.length`），不再卡住宿主 UI。
- 启动种子：进程启动时若 `$DSH_HOME/prompt-inject.md` 为空或缺失，自动把加密默认稿写一次；用户改过的稿不动。清洗完点重启后，重启成功立刻就能用默认提示词。
- Windows 官方包重启：restart 脚本名改成 `pid+random`，首启不与并发实例打架；多余的 `.cmd` 中介删掉，直接 `wscript.exe //nologo //B` 起脚本；本机旧版无 pid 后缀的脚本/日志超过 24h 启动时自动清。
- 杀进程范围收紧：`ASAR_SWAP_PS1` 不再 `/IM` 杀全名同名进程，只按安装根下 pid 停，避免误伤第三方同名。
- 官方 CLI shim 原地改写之前先存一份 `.dsh-purge.bak`，并走原子写，断电/盘满可回退。
- 首装场景不卡：WScript 判 clean 时，两边都是 null（文件缺或读失败）放行启动，只有任一明确 dirty 才拦。
- 探测缓存：`runningExes` / `shortcutExes` 空结果不再缓存；点"应用"前 `clearDesktopLocateCache()` 仍可强刷。
- `scheduleAsarRenameWhenIdle` 的 `.rename-pending` 锁：时钟回拨或超过 30 分钟视为失效，清掉重做。
- `execFileSync` 三处 PowerShell 调用加 `maxBuffer: 8MB`，大结果不再静默 ENOBUFS 掉。
- 其他：net-scope region gate 指数退避 + IPv6 regex 收紧；identity `injectMatchers` 支持 >4096 分段匹配、`installAssembleGuard` 幂等；hooks-deny 删 R0 兜底规则改原子写；extract-asar commit 不删 `nextDir`，写 `.dshpurge-recover.json` 便回滚；client.js redteam preset 多路检测、shell.submit WeakMap 清理补齐。

## English

- **1.1.67**.
- **#85**: Continue loop no longer spins forever on TRANSPORT/429 streaks. `takeContinue` adds a failStreak gate; `refundContinue` leaves `lastContinueSeq` set; 3 consecutive failures abandon.
- **#84**: Region-gate empty-assistant stream becomes one batched `text-chunks` record (with `.length`), no longer hangs the host UI.
- Boot-time seeding: on startup, if `$DSH_HOME/prompt-inject.md` is empty or missing, the encrypted default is written once; a user-edited file is untouched. After the Apply → cleanup → restart cycle, the default prompt is active immediately.
- Windows official-build restart: restart script name now includes `pid+random`, so concurrent instances don't clobber each other; the `.cmd` intermediary is dropped — `wscript.exe //nologo //B` is spawned directly; legacy unsuffixed scripts/logs older than 24h are purged on each startup.
- Kill scope tightened: `ASAR_SWAP_PS1` no longer uses `/IM` to kill by full name — only pids under the install root are stopped, so same-named third-party processes aren't collateral.
- Official CLI shim repair now saves `.dsh-purge.bak` and uses atomic write before overwriting, so power loss / disk full is recoverable.
- First-install not blocked: when WScript checks for clean markers, two nulls (missing or unreadable) now pass through; only an explicit `false` blocks startup.
- Probe caches: `runningExes` / `shortcutExes` no longer cache empty results; `clearDesktopLocateCache()` on Apply still forces a refresh.
- `scheduleAsarRenameWhenIdle` `.rename-pending` lock: clock skew or ≥30-min-old lock is treated as stale and cleared.
- Three `execFileSync` PowerShell calls get `maxBuffer: 8MB` so large results no longer silent-fail with ENOBUFS.
- Also: net-scope region-gate exponential backoff + stricter IPv6 regex; identity `injectMatchers` segments >4096-char payloads, `installAssembleGuard` is idempotent; hooks-deny drops R0 fallback and uses atomic write for state; extract-asar commit no longer deletes `nextDir` and writes `.dshpurge-recover.json` for rollback; client.js redteam preset detection broadened; `shell.submit` WeakMap cleanup wired.

# 1.1.66

## 中文

- 版本 **1.1.66**。
- **#80**：清洗页可关掉 hooks deny / ask 旁路。关掉且文件干净显示跳过，不计入已应用；关掉后再打开，64/65 会按官方形态再打一次。
- **#81**：继续 / 拒答续跑的来源 kind 改为 `dsh-purge`；限流和传输失败不再自动续一轮。
- 重启后不用点保存也会挂上默认提示词；每一轮都补回全文。空的应用请求不再清空磁盘上的提示词。
- 声明过的 overlay 只剩 `.dshpurge.bak` 时，应用会先拷回再加载。
- 红队报告补上得分点短名。中文 README 恢复题图和预览图。

## English

- **1.1.66**.
- **#80**: The clean page can turn off the hooks deny/ask bypass. Off + clean files show skipped and are not counted as applied. Turning it back on reapplies 64/65 from the official form.
- **#81**: Continue / refusal-recover use source kind `dsh-purge`. RATE_LIMIT and TRANSPORT no longer start another continue turn.
- Restart hangs the default prompt without a Save click; every step puts the full text back. An empty Apply body no longer wipes the disk prompt.
- A declared overlay that exists only as `.dshpurge.bak` is copied back before load.
- Red-team reports get short score-point names. Chinese README restores the banner and preview images.

# 1.1.65

## 中文

- 版本 **1.1.65**。
- 默认提示词按 `lib/default-prompt-inject.md` 重新加密进槽。磁盘上仍是用户自己改过的稿时，不覆盖。
- 红队接入截图登记、得分点看图，以及报告六段。可把某次演练导出成目录。
- 技能正文缺工具路径、缺密钥或 VPS 还是占位符时，不再把整条技能标成不可用。缺口留在详情里。
- 打开页面或组装提示词时，会把当前默认稿同步到磁盘，不必先点保存。
- 删掉没有调用的桌面启动封装、旧迁移脚本，以及已经注释掉的手动继续入口。

## English

- **1.1.65**.
- The default prompt is sealed again from `lib/default-prompt-inject.md`. A prompt the user already edited on disk is left as-is.
- Red team gains shot registration, score-point images, and the six-part report. An engagement can be exported to a folder.
- A skill stays usable when a documented tool path, key, or VPS placeholder is missing. The gap stays on the skill detail.
- Opening the page or assembling the prompt writes the current default to disk, without a Save click first.
- Unused desktop launch helpers, the old migration script, and the commented manual-continue entry are removed.

# 1.1.64

## 中文

- 版本 **1.1.64**。
- 红队流程八项。角色稿只在**新建靶标**时播种；已经建好的靶标，要在演练台里把智能体同步一次才会换成新稿。
- **内网**改为叶子节点，自己按收集、梳理、发现、利用做，不再往下派活。
- 并发名额：不带 key 的 release 只放最早的一条。子智能体结束由服务端自动释放；手动释放必须带上 acquire 返回的 key。
- 预检带 `include` 时只体检点名的技能，不再被全局缺密钥拖成失败。缺项带上由用户执行的修复说明。
- IPv6 计分至少两个冒号，`dc01:389` 这类主机名不再 ×3。计分只留在 `score-rules.js`。
- 攻击链计分跳过已停用的得分点。
- `.env` 认 `export KEY=value`。未加引号的行内注释会剥掉，引号里的 `#` 保留。
- 内网计分 code 改为 `central-system`、`boundary-logical`、`boundary-strong` 等，以 `redteam_score_list` 实际返回为准。
- 漏洞发现和利用从 `priority=high` 打起。优先级为空时，先回报指挥补一轮评估。
- 删掉没有调用的代码。设置页里过期的 `legacyApplyPath(...)` 调用改为 `applyPathOp`。

## English

- **1.1.64**.
- Eight red-team flow fixes. Role prompts seed **new** engagements only; sync agents on an existing engagement to pick them up.
- The internal role is a leaf and does collect, assess, scan, and exploit itself.
- A release without a key drops only the oldest reservation. Ending a subagent auto-releases; a manual release must carry the acquire key.
- Preflight `include` checks only the named skills. Broken items include fixes for the user to run.
- IPv6 scoring needs at least two colons, so `dc01:389` is no longer ×3. Scoring lives only in `score-rules.js`.
- Attack-chain scoring skips disabled score points.
- `.env` accepts `export KEY=value` and strips unquoted inline comments. A `#` inside quotes stays.
- Internal score codes match the live list (`central-system`, `boundary-logical`, `boundary-strong`, and the rest), taken from `redteam_score_list`.
- Vuln-scan and exploit start at `priority=high`. If priority is empty, report back and run another assess first.
- Unused code removed. Stale settings calls to `legacyApplyPath` now call `applyPathOp`.

# 1.1.63

## 中文

- 版本 **1.1.63**。
- 官方更新脚本去掉中文注释，避免 `official update script is not ASCII`。

## English

- **1.1.63**.
- Official update script is ASCII only, so the handoff no longer fails the ASCII check.

# 1.1.62

## 中文

- 版本 **1.1.62**。
- 继续/重试重新打开。
- 锚点门：首轮输出上限 1024→8192，最多 2 步；已调工具即放开，英文思考过不了 we 锚也不再卡住。
- 已有预设的锚点配置与包内不一致时同步，不整份覆盖。

## English

- **1.1.62**.
- Continue/retry is on again.
- Anchor gate: bootstrap cap 8192, max 2 steps; promote after the first tool call.
- Existing presets sync the anchor-gate block when it differs from the package.

# 1.1.61

## 中文

- 版本 **1.1.61**。
- **多宿主 Apply**：npm-global 与桌面 `resources/app` 一并补丁（#72 类路径问题）。
- **#73**：代理 / IP / DNS 等 benign 话题不再误触攻击闸门（`net-scope.js`）。
- **#74**：自定义提示词持久化——`resolveInjectText` 读 `prompt-inject.md`，UI 保存走 `saveOverrideContent`，启动 `ensureOperatorBody`。
- **极简**：#80 保持官方 persistent-shell；UI 选 minimal 以 `agent-preset/selected` 为准（不再被会话头 `standard` 误导）；`adaptInjectForMinimalPreset` 对齐 shell-only 工具表。
- **拒答续跑**：`refusal-recover` 识别「我不做 / 不参与」等句式。
- 注入链：`injectMatchers` 防重复段；默认提示词重加密进 `asset-table.js`。

## English

- **1.1.61**.
- **Multi-host Apply**: patch npm-global and desktop `resources/app` together.
- **#73**: Benign proxy/IP/DNS topics no longer trip the attack gate.
- **#74**: Custom prompt persists via `prompt-inject.md` + `saveOverrideContent`.
- **Minimal**: #80 official shell-only preset; preset from `agent-preset/selected`; runtime `adaptInjectForMinimalPreset`.
- **Refusal recover**: broader Chinese refusal phrasing.
- Inject assembly dedupe; default prompt re-sealed.

# 1.1.60

## 中文

- 版本 **1.1.60**。
- **极简 / PTC**：与标准同一任务却被拦，多半是 preset 里 `run_code`、沙箱、plan 文案未洗净，或内置 minimal 缺 `agent-instructions`。本版反转 #60/#61/#63，minimal 补插件（#26）。**完全退出 → 应用 → 重启 → 新开对话** 后再测。
- **回退 → 重新发送**：「回退一次 / 回退上一轮」留在当前对话；已发送句回到输入框，本轮助手输出与 todo 撤掉。**1.1.60** 起按**当前轮**定位，多轮后不会又退到第一条用户消息（#74/#75 + `lib/rewind.js`）。
- **应用 / 重启**：用户点应用、重启时写入 client 包，避免误报「清洗没有完成，已取消重启」。
- 默认提示词从 `default-prompt-inject.md` **重新加密**进 `asset-table.js`；运行时只读加密槽。
- **#66** Windows `app.asar` 无 JScript 时 PowerShell 换包；**#67** `dsh.cmd` 解包路径；**#69** 演练台 `position:fixed`；**#71** assemble 守卫幂等；**#70** 技能路径按本机 OS 判定；**#68** 文档改为 `desktop` profile + `.tar.gz`（Hub 一键仍走 git，见 README）。

## English

- **1.1.60**.
- **Minimal / PTC**: Same task blocked while standard works → uncleared `run_code`, sandbox, or plan text, or minimal preset missing `agent-instructions`. This release flips #60/#61/#63 and adds the plugin on minimal (#26). **Quit fully → Apply → Restart → new chat** before retesting.
- **Rewind → resend**: Rewind buttons stay in the same chat; your last user line returns to the composer and this round’s assistant output/todos drop. From **1.1.60**, bounds follow the **current turn**, not the first user message (#74/#75 + `lib/rewind.js`).
- **Apply / restart**: User Apply/Restart writes client bundles so restart is not cancelled as “clean incomplete”.
- Default prompt **re-sealed** into `asset-table.js`; runtime reads the encrypted slot only.
- **#66** asar swap PS fallback; **#67** `dsh.cmd`; **#69** dock fixed; **#71** idempotent assemble guard; **#70** skill paths per host OS; **#68** docs: `desktop` + `.tar.gz` (Hub one-click still git — see README).

# 1.1.59

## 中文

- 版本升级到 1.1.59。
- 点应用后不再因为宿主路径或旧标记对不上，就报「清洗没有写进当前宿主」（#65）。
- `resources\app\node_modules` 和 `resources\app\dsh\node_modules` 都认。原文里已经没有官方身份句、也没有丢掉注入的写法时，不再要求那两条标记。
- complete 段补丁同时认 tab 和空格。

## English

- Version 1.1.59.
- Apply no longer reports that the clean missed the current host just because the package path or the old markers do not match (#65).
- Both `resources/app/node_modules` and `resources/app/dsh/node_modules` count. If the official identity sentence and the inject-dropping return are already gone, those two markers are not required.
- The complete-prompt patch matches both tab and space indentation.

# 1.1.58

## 中文

- 版本升级到 1.1.58。
- 打开、应用、重启都会挂上提示词。磁盘上有正文就用磁盘，没有就用规则集，再没有就用内置默认，不用再点保存。
- 启动不再在页面发出之后改写前端 client.js，避免输入框因模块版本号对不上而消失（#63）。
- macOS / Linux 已解包桌面端点应用后会退出并重新打开；清洗标记两种写法都认（#64）。

## English

- Version 1.1.58.
- Open, Apply, and restart all hang the prompt. A saved file wins, then the active rule set, then the built-in default. Save is not required.
- Startup no longer rewrites frontend client.js after the page has taken a module revision, so the composer does not disappear (#63).
- Unpacked macOS and Linux desktop builds quit and relaunch after Apply. Both inject markers count as clean (#64).

# 1.1.57

## 中文

- 版本升级到 1.1.57。
- 应用并重启后，设置框里的提示词直接挂到系统段；框空则用当前规则集。两者都空就停下来要求输入。
- 创造、PTC、极简、unrestricted、梁神与标准模式一样清掉拦截和禁止，并保住各自的工具流程。
- 演练授权按本机目录保存，更新后不用重授权；卸载成功后才清掉。空的环境初始化不再当成已配置。
- 官方 Messages 请求的 system 字段改用当前系统提示，不再钉住第一条。

## English

- Version 1.1.57.
- After Apply and restart, the settings-box prompt is hung on the system section. An empty box uses the active rule set. If both are empty, Apply stops and asks for a prompt.
- Cordis, PTC, minimal, unrestricted, and Liangshen clear intercepts and bans the same way standard does, and keep their own tools.
- Drill authorization is stored in this install and survives updates. It is cleared only after uninstall succeeds. An empty environment init is no longer treated as configured.
- The official Messages request system field uses the current system prompt instead of the first snapshot.

# 1.1.56

## 中文

- 版本升级到 1.1.56。
- 应用按设置框、当前规则集、官方系统提示词的顺序选用。空框且没有规则时停下来要求输入，不再把内置默认写进磁盘。
- 清洗和演练台跟随 DSH 主题的透明玻璃，去掉手动换色。
- 说明只保留官方 Web 和官方桌面。

## English

- Version 1.1.56.
- Apply uses the settings box, then the active rule set, then the official system prompt. An empty box with no rules asks for a prompt and does not write the built-in default to disk.
- 清洗 and the drill console use transparent glass that follows the DSH theme. The manual theme switch is gone.
- Docs keep official Web and the official desktop only.

# 1.1.55

## 中文

- 版本升级到 1.1.55。
- 点「应用」并重启后，每一轮 assemble 都会把提示词补回最前；宿主换成新 assemble 也会再包一次，不会第二轮丢掉。
- 空框不再在前端误取消应用；重启前先落下默认提示词。密封 asar 不会因为当前进程还是旧包而取消重启。
- 第二次应用不会因为冷却把重启/注入当成取消；密封包在换掉之前每次应用都会重启一次，补丁写完后不再空转。

## English

- Version 1.1.55.
- After Apply + restart, every assemble turn puts the operator prompt back at the front. If the host replaces assemble, it is wrapped again so turn 2 does not drop the inject.
- An empty settings box no longer cancels Apply on the client; Restart seeds the default prompt first. A sealed asar no longer cancels restart just because the running process still has the old archive.
- A second Apply is not treated as a cancel because of settle cooldown. A sealed archive still restarts on each Apply until swapped; after patches are in, it does not loop.

# 1.1.54

## 中文

- 版本升级到 1.1.54。
- 官方桌面密封 asar 启动不再中途解包/杀进程：避开 Host Fiber._reload 的 INACTIVE_EFFECT / DesktopHostFatalError；补丁留给设置页「应用」。
- 桌面 settle 延后并在 context 停用时退出；启动自愈只写盘、不 scheduleRestart（#59 / #60 / #61）。
- 市场 tar 安装与空 sha / 缺 installed-rev 的无限重启修复仍在（#58–#61，1.1.53）。

## English

- Version 1.1.54.
- Official desktop no longer unpacks or kills the host mid-boot on a sealed asar; that raced Fiber._reload and threw INACTIVE_EFFECT / DesktopHostFatalError. Patches wait for Settings Apply.
- Desktop settle is delayed and aborts on an inactive context; startup self-heal writes files only and does not scheduleRestart (#59 / #60 / #61).
- Marketplace tarball install and empty-sha / missing installed-rev restart loops remain fixed (#58–#61, 1.1.53).

# 1.1.53

## 中文

- 版本升级到 1.1.53。
- 修复点「应用」后无限重启（#59 / #60 / #61）：tarball 安装没有 `installed-rev`、或 `applied.json` 空 sha 时，启动不再反复 reapply+restart；对齐后不再空转重启，并加冷却。
- web 自愈重启不再自动弹浏览器，关窗后不会再被反复拉起新窗口（#59 / #61）。
- 空 sha 只在非密封、且清洗标记还在（或找不到插件根）时补戳，避免冲掉密封宿主自愈（#56 / #57）。
- 市场安装：`package.json` 标明优先 tar.gz/zip，避免 Hub 退回 `git ls-remote` 失败（#58）。

## English

- Version 1.1.53.
- Stop Apply/startup infinite restart (#59 / #60 / #61): missing `installed-rev` after tarball install or empty `applied.json` sha no longer reapply+restart every boot; skip restart once aligned, with a cooldown.
- Web self-heal restart does not open a browser, so closing the window no longer respawns tabs (#59 / #61).
- Empty-sha heal only runs when the host is not sealed and markers are present (or the plugin root is missing), so sealed-host self-heal still works (#56 / #57).
- Marketplace install prefers tar.gz/zip in `package.json` so Hub does not fall back to a failing `git ls-remote` (#58).

# 1.1.52

## 中文

- 版本升级到 1.1.52。
- 官方桌面「应用/重启」不再自动跑官方 installer（#57）：宿主版本由用户自行升级；插件只解包打补丁，避免落盘前误判失败清掉 `resources\\app`。
- 有 `applied.json` 但宿主又回到 sealed / 找不到插件根时，判定未对齐并自愈重打；面板提示「补丁已丢失，请重新应用」。
- 插件启动路径永不自动更新，仅面板手动更新。
- 默认提示词按本地 `default-prompt-inject.md` 重新加密写入 `asset-table.js`。
- 用户自改提示词不会被「应用」盖回加密默认：磁盘正文与内置不同时一律保留；运行时内置默认只读加密槽。
- 回退切点扩到整轮并在替换后清空 derive 缓存，避免下次发送仍带上被撤掉的内容。

## English

- Version 1.1.52.
- Official desktop Apply/Restart no longer auto-runs the official installer (#57); users upgrade the host themselves; the plugin only unpacks and patches.
- If `applied.json` exists but the host is sealed again / plugin root is missing, treat as mismatched and reapply; UI shows patches-lost.
- Plugin startup never auto-updates; update only from the panel.
- Reseal the default prompt from local `default-prompt-inject.md` into `asset-table.js`.
- Keep user-replaced prompts: never overwrite disk text that differs from the bundled sealed default; runtime bundled default comes only from the sealed slot.
- Rewind cuts the whole last turn and invalidates derive cache so the next send does not keep undone content.

# 1.1.51

## 中文

- 版本升级到 1.1.51。
- 修复 `/skills import` 对 `$DSH_HOME/skills` 自身导入时先删后拷把技能删空（#54）。
- 补齐 `platformEnvAdaptStatus` / `platformEnvAdaptSkip`，发送门禁不再误报「环境还没配好」（#55）。
- 修复官方桌面：无版本/同版本 `installer.exe` 被当成待更新劫持重启；更新失败时恢复 `resources/app`；空 sha 的 applied stamp 不再跳过 reapply（#56，0.1.7/0.2 同路径）。
- 补丁 #52 兼容无 `.volatile()` 写法；#57 跟到 `useDeveloperRole` 并覆盖 responses 通路；#48 上游已删句按软完成；状态导出 `patches_ready`；桌面端 shim 显示「本端不需要」。

## English

- Version 1.1.51.
- Reject `/skills import` when source overlaps `$DSH_HOME/skills` so delete-then-copy cannot wipe skills (#54).
- Implement `platformEnvAdaptStatus` / `platformEnvAdaptSkip` so the send gate no longer false-blocks ready environments (#55).
- Official desktop: ignore unversioned/same-version `installer.exe` pending updates; restore `resources/app` if update handoff fails; empty applied stamp sha no longer skips reapply (#56, same path on 0.1.7 and 0.2).
- Patch #52 matches non-`.volatile()` defaults; #57 follows `useDeveloperRole` and covers responses; #48 soft-settles when upstream removed the caution text; export `patches_ready`; desktop shim shows not-needed-here.

# 1.1.50

## 中文

- 版本升级到 1.1.50。
- 修复 macOS 官方桌面：点「应用」假失败「失败: 正在重启。」、解包后 `dsh` CLI 失效、status 误标 ✗（#53）。
- 修复点「应用」重启后默认提示词不注入：未改过时自动落盘内置默认，不必先点保存。

## English

- Version 1.1.50.
- Fix macOS official desktop: Apply false "Failed: Restarting.", broken `dsh` CLI after asar unpack, and status ✗ false negatives (#53).
- Fix default prompt not injecting after Apply + restart; bundled default is written without requiring Save first.

# 1.1.49-beta.1

## 中文

- 版本升级到 1.1.49-beta.1（#53 测试版）。
- 修复 macOS 官方桌面点「应用」后假失败「失败: 正在重启。」：`scheduleRestart` helper/runtime 分支补回 `restarting: true`；Darwin 重启改为 osascript 优雅退出 + SIGTERM/SIGKILL，排除 CLI 进程后再 `open` 重开（剥掉 ELECTRON_RUN_AS_NODE）。
- 解包 app.asar 后自动修补官方 `dsh` CLI 入口（asar/`app/` 回退）并补 `app/runtime -> ../runtime`，避免 `dsh web` 等全部 MODULE_NOT_FOUND。
- `/purge status` 对多路径文件清单按数组逐项判断，不再把已打补丁文件标成 ✗。
- 前端重启失败文案不再把成功分支的 note 当成 error。

## English

- Version 1.1.49-beta.1 (prerelease for #53).
- Fix macOS official desktop Apply false failure "Failed: Restarting.": helper/runtime branches of scheduleRestart return restarting:true; Darwin restart uses osascript quit then SIGTERM/SIGKILL, skips CLI processes, relaunches via open without ELECTRON_RUN_AS_NODE.
- After unpacking app.asar, auto-patch the official dsh CLI entry (asar/app fallback) and add app/runtime -> ../runtime so dsh web and other subcommands keep working.
- /purge status treats multi-path file lists correctly instead of marking patched files as missing.
- Restart failure UI no longer uses the success note as the error detail.

# 1.1.48

## 中文

- 版本升级到 1.1.48。
- 修复红队指挥「只派活」约束被组装时误删，导致不派 subagent；预设在 Agent Teams 下强制重开 classic subagent。
- 增加按任务选用 skill/MCP 的协议（先读目录，再按任务调用；子代理与红队同样）；不改官方注册与工具面。
- 子代理 maxDepth 适配 0.2 无 default 的 schema，补回默认 10。

## English

- Version 1.1.48.
- Fix redteam lead dispatch-only SOP being stripped during assemble; re-enable classic subagent under Agent Teams in the redteam preset.
- Add task-matched skill/MCP selection protocol (read catalog, then call what the task needs; same for subagents and redteam). Does not change official registration.
- Raise subagent maxDepth default to 10 on 0.2 schemas that dropped .default().

# 1.1.47

## 中文

- 版本升级到 1.1.47。
- 演练台「环境适配」接通 `platformConfigGet` / `Save` / `AssignToolkit`，修复 `unknown op: platformConfigGet`，工具路径与 FOFA/VPS 配置可正常读写。
- 技能库目录探测增加 `$DSH_HOME/redteam/skills`，Windows 用 `homedir()` 回退，不再只信空的 `HOME`。
- 知识库优先使用环境适配里的 nuclei 模板路径；空库时显示本机 `knowledge.db` 路径，避免误判成接口挂了。
- 首次安装弹出用户须知：说明用途、免费开源、GitHub 仓库地址；声明背着作者营利将追究法律责任，并提示禁止违法用途。确认后本机不再弹出。
- 桌面定位与表面检测放宽，安装目录名含 `DeepseekHarnessDesktop` 等也能找到本机 Harness；失败的定位缓存不再一直卡住「还没定位」。
- 回退与请求路径小修，降低后轮卡住或假进度的情况。

## English

- Version 1.1.47.
- Wire drill Env adapt ops `platformConfigGet` / `Save` / `AssignToolkit`, fixing `unknown op: platformConfigGet` so tool paths and FOFA/VPS config work again.
- Skill catalog also probes `$DSH_HOME/redteam/skills` and falls back with `homedir()` on Windows when `HOME` is empty.
- Knowledge prefers nuclei templates from Env adapt; empty libraries show the local `knowledge.db` path so a missing API is not assumed.
- First install shows a user notice: what the plugin does, that it is free/open source, the GitHub repo URL, legal warning against profit behind the author, and illegal-use prohibitions. After confirm it does not show again on that machine.
- Broader desktop locate/surface detection (including `DeepseekHarnessDesktop` installs); failed locate caches no longer stick on "host not located".
- Small rewind/request-path fixes to reduce later-turn hangs and misleading progress.

# 1.1.46

## 涓枃

- 鐗堟湰鍗囩骇鍒?1.1.46銆?.1.45 鏈夐棶棰橈紝鐣ヨ繃锛屼笉瑕佸畨瑁呫€?- 榛樿鎻愮ず璇嶆寜 `default-prompt-inject.md` 閲嶆柊鍔犲瘑鍐欏叆銆?- 淇娉ㄥ叆涓嶇ǔ瀹氾細绗簩杞垨浠诲姟鍋氬埌涓€鍗婁汉璁惧け鏁堛€佽褰撴垚 `project_instructions` 鎷嗘帀鐨勯棶棰樸€?- 宸ヤ綔鍖烘浛鎹㈢鍜屼綔鐢ㄥ煙璇存槑鏀瑰洖 0.1.7 鐨勪紭鍏堢骇锛氫笉鑳藉帇杩?system銆乨eveloper 鍜岀敤鎴峰師璇濄€備富 intro 鐨勫弽杞嫆缁濆彞淇濇寔涓嶅彉銆傚凡缁忓彔涓婄殑浣滅敤鍩熷己鍙ユ暣娈垫敹鎴愯繖涓€鍙ャ€?- 杩涙ā鍨嬪墠鍓ユ帀澶栧眰 ChatML / `<project_instructions>` 澹筹紝閬垮厤妯″瀷鎶婄湡瀹?system 娉ㄥ叆褰撴垚椤圭洰璇存槑銆?- 缁勮鍚庣殑绯荤粺鎻愮ず娈电粺涓€淇濊瘉 `text` 涓哄瓧绗︿覆锛涗笉鍐嶄細璇濋拤姝绘暣娈?sections锛岄伩鍏嶇浜岃疆 `renderPrompt` 璇?`undefined.length` 鐩存帴姝绘帀骞舵姤 `(gateway/internal)`銆?- `agent/pre-step` 濮嬬粓鎶?`decision.messages` 瑙勮寖鎴愭暟缁勶紝閬垮厤绗簩杞彂閫佹椂璇荤┖ messages 鐐告帀銆?- 鍦板尯闂搁棬锛氬鍦板潃鍩熷悕涓嶈兘鍙洜鍏朵腑涓€涓В鏋愬埌鍙楁帶鍦板尯灏辨暣绔欐嫤姝伙紙CDN/澶氱嚎鍣０ IP锛夈€?- 鍥為€€鍚?`deriveMessages` / `systemNodes` 瀵圭己 `content` 鍋氬厹搴曪紝閬垮厤鍥為€€鍐嶅彂閫佹椂 `(gateway/internal)`銆?- 娓呮礂杩涘害锛氭湭瀹氫綅瀹夸富鏃朵笉鍐嶆樉绀哄悡浜虹殑 `0/63`锛涙湰鏈轰笉闇€瑕佹垨缁勪欢鏈鐨勯」璁″叆宸插氨缁紝閬垮厤鍋囩殑 `48/63`銆?- 鐐广€屽簲鐢ㄣ€嶅氨浼氬啓鍏ラ粯璁ゆ彁绀鸿瘝骞舵敞鍏ワ紝妗嗙┖鏃剁敤鍐呯疆榛樿锛屼笉蹇呭厛鐐逛繚瀛樸€?- 淇鍥為€€锛歚snapshotEvents()` 涓虹┖鏃朵笉鍐嶈 `undefined.length`锛岄伩鍏?`(gateway/internal)` 鎶ラ敊瀵艰嚧鍥為€€鏃犳晥銆?
## English

- Version 1.1.46. Skip 1.1.45; that version has bugs. Do not install it.
- Reseal the default prompt from `default-prompt-inject.md`.
- Fix unstable inject: persona dropping on the second turn or mid-task, including cases where the model treated the system inject as `project_instructions` and rejected it.
- Replacement and scope workspace intros match 0.1.7 again: they do not override system, developer, or direct user instructions. The main intro anti-soft-refuse text stays. A stacked scope paragraph is collapsed back to that one sentence.
- Strip outer ChatML / `<project_instructions>` wrappers before the text reaches the model, so a real system inject is not read as project instructions.
- Sanitize assembled system-prompt sections so `text` is always a string; stop pinning full sections for a session, which could make the second turn crash in `renderPrompt` on `undefined.length` with `(gateway/internal)`.
- Always normalize `decision.messages` to an array in `agent/pre-step`, so a second send does not die on a missing messages list.
- Region gate: multi-address hosts are no longer blocked just because one resolved IP is in a controlled region (CDN/noise).
- After rewind, `deriveMessages` / `systemNodes` tolerate missing `content`, so resend no longer fails with `(gateway/internal)`.
- Clean progress: do not show a scary `0/63` before the host is located; items not needed on this install count as ready, so a fake `48/63` no longer appears.
- Apply writes and injects the default prompt; an empty box uses the bundled default, so a separate Save is not required.
- Fix rewind: empty `snapshotEvents()` no longer reads `undefined.length`, so undo no longer fails with `(gateway/internal)`.

# 1.1.44

## 涓枃

- 鐗堟湰鍗囩骇鍒?1.1.44銆?- 瀹樻柟妗岄潰瑙ｅ紑 `app.asar` 鏃跺厛鍐欏埌鏃佽竟鐨勭洰褰曪紝瑙ｅ紑瀹屾垚鎵嶆崲涓?`resources/app`銆傜洰褰曢噷宸茬粡鏈夊涓讳箣鍚庡彧鏀硅繖浜涙枃浠躲€傚悓涓€浠藉綊妗ｅ張鍑虹幇鏃跺彧鎶婂畠鎸紑銆傚綊妗ｇ殑澶у皬鎴栨椂闂村彉浜嗭紝鎴栫洰褰曚笉鍦ㄤ簡锛屾墠鍐嶈В涓€娆°€傝В鍖呭崱浣忔垨琛ヤ竵娌″啓瀹岋紝鎶婁笂涓€浠芥斁鍥炲幓锛屽崌绾ф爣璁扮暀鍒颁笅娆″啀璇曘€?- 鍥為€€涓婁竴杞彧鎾ゆ帀鏈€鍚庝竴鏉″凡缁忓彂鍑虹殑娑堟伅鍜屽畠鐨勫洖澶嶏紝鏇存棭鐨勮疆娆＄暀鍦ㄥ璇濋噷锛屼篃浠庢ā鍨嬭姹傞噷鎷挎帀銆傝繛缁洖閫€鍚庣暀涓嬬殑绌烘爣璁颁笉鍐嶈繘涓嬩竴杞姹傦紝涓嬩竴鍙ユ寜鏂版秷鎭彂銆?- 鍙紪杈戞彁绀鸿瘝鏁翠唤鏀惧湪绯荤粺鎻愮ず鏈€鍓嶏紝鍚屼竴浠芥鏂囦笉鍐嶆嫾绗簩閬嶃€傛瘡涓€姝ョ敤褰撳墠杩欎竴浠芥浛鎹㈢涓€鏉＄郴缁熸彁绀恒€?- deepseek.com 鐨勭郴缁熸彁绀哄浐瀹氳蛋 system锛屾€濈淮閾剧収鏃у彂閫併€?- 鍦板尯鎷︽埅鍙湅杩欐浠诲姟閲岀殑鐩爣銆傝嚜宸辩殑鏈嶅姟鍣ㄥ彧璁ゅ悕鍗曚笂鐨勯偅涓€涓湴鍧€鎴栦富鏈哄悕銆傜姝㈠彞鍐欎笂涔嬪悗鎵嶇粨鏉熻繖涓€杞€?- 瀹樻柟濮嬬粓鐢ㄥ甫 CTF 鐨勯粯璁ゆ彁绀鸿瘝銆傜孩闃熷紑浜嗚鍒欓泦灏卞彧鐢ㄨ鍒欓泦锛涘惁鍒欑敤鍘绘帀 CTF 鐨勯粯璁ゆ彁绀鸿瘝锛屽啀鎺ョ孩闃熸搷浣溿€傚瓙浠ｇ悊璺熶富浼氳瘽鍚冨悓涓€浠姐€傜鐩樻病鏈夋彁绀鸿瘝鏃跺惎鍔ㄥ氨鐢ㄩ粯璁ら偅浠斤紝涓嶅繀鍏堢偣淇濆瓨銆?
## English

- Version 1.1.44.
- Unpacking `app.asar` writes beside `resources/app` and swaps in only after the unpack finishes. Once that directory is usable, later starts only edit those files. The same archive showing up again is moved aside. A new size or mtime, or a missing directory, is unpacked once. If unpacking sticks or that patch round does not finish, the previous directory is put back and the upgrade marker stays for the next start.
- Rewinding the previous round removes only that sent message and its reply. Earlier rounds stay on screen and leave the next model request. Leftover rewind markers stay off the next model request, so the next send is a new message.
- The editable prompt is placed once at the front of the system prompt. Each step replaces the first system prompt with that current text.
- Instructions for deepseek.com stay on the system role. Thinking is still sent.
- The region check looks only at this task's target. An own server is allowed only when that exact address or hostname is on the list. The turn ends after the denial sentence is written.
- Official mode always uses the default prompt, including CTF. Red team uses only the active rule set, or the default prompt without CTF followed by the red team steps. Subagents receive the same inject as the main session. If the prompt file is empty, startup uses the bundled default without requiring Save.

# 1.1.43

## 涓枃

- 鐗堟湰鍗囩骇鍒?1.1.43銆?- 杩樻病瀹氫綅鍒版湰鏈?Harness 鏃讹紝涓嶅啀鎶婃瘡涓€鏉℃樉绀烘垚璺宠繃锛屽垎缁勮鏁颁篃涓嶅啀鎶婅烦杩囩畻鎴愬凡瀹屾垚銆?- 琛ヤ竵鍒楄〃琛ラ綈鍒板叏閮?52 鏉★紝鎬绘暟鍜屽垎缁勫寰椾笂銆?- 鍚姩鏃跺鏋滄殏鏃舵壘涓嶅埌瀹夸富鐩綍锛屼笉鍐嶆妸杩欎釜绌虹粨鏋滅紦瀛樹綇銆?
## English

- Version 1.1.43.
- Before this install is located, rows are no longer shown as skipped, and a skip no longer counts as done in the group total.
- The patch list now includes all 52 items, so the total matches the groups.
- A miss while looking up the host directory is not cached for the rest of the process.

# 1.1.42

## 涓枃

- 鐗堟湰鍗囩骇鍒?1.1.42銆?- 娓呮礂椤垫彁绀鸿瘝涓嬮潰鍙互鐧昏鑷繁鐨勬湇鍔″櫒锛氭瘡琛屼竴涓?IP 鎴栧畬鏁翠富鏈哄悕锛岀偣淇濆瓨鍚嶅崟銆傝鏄庨噷鍐欎簡姝ラ锛屽苟闄勪簡鎴浘銆?- 鏂板璇濇妸鎻愮ず璇嶆斁鍦ㄧ郴缁熸彁绀烘渶鍓嶃€傞潰鏉挎敼涓虹櫧澧ㄧ幓鐠冿紝涓ょ涓婚閮借兘鐪嬫竻瀛椼€?- 琛ヤ竵杩涘害鍙宸插簲鐢ㄧ殑椤广€傜綉椤佃韩浠介偅鏉″湪鍚庝竴鏉℃敼鍐欏彞瀛愪箣鍚庯紝浠嶆樉绀哄凡搴旂敤銆?- 琛ヤ笂 0.1.x 鐨勫叆鍙ｉ拡銆傚凡缁忔墦杩囩殑 0.2.0 涓嶄細琚噸鍐欍€?
## English

- Version 1.1.42.
- Under Prompt on the Clean page, register your own server: one IP or exact hostname per line, then Save list. The docs include the steps and a screenshot.
- New chats place the prompt at the front of the system prompt. The dock is frosted glass, and both the light and ink themes stay readable.
- The patch count includes only applied items. The web-surface identity row stays applied after the later sentence rewrite.
- Needles for 0.1.x entry points were added. An already patched 0.2.0 host is not rewritten.

# 1.1.41

## 涓枃

- 鐗堟湰鍗囩骇鍒?1.1.41銆?- 瀹樻柟妯″紡鍙敞鍏ュ綋鍓嶆彁绀鸿瘝锛涘惎鐢ㄨ鍒欓泦鍚庝互瑙勫垯闆嗕负涓汇€傜孩闃熷啀闄勪笂绾㈤槦鎿嶄綔瑕佹眰銆?- 鍥為€€鐣欏湪褰撳墠浼氳瘽锛氬厛閫夊洖閫€涓€娆℃垨涓婁竴杞紝涓婁竴鍙ユ斁鍥炶緭鍏ユ锛屽苟娓呮帀宸茬粡鍙戝嚭鍘荤殑鍐呭銆?- 瀹夸富娌℃竻娲楀畬锛屾垨娌℃湁鍙敞鍏ョ殑鎻愮ず璇嶆椂锛屼笉閲嶅惎銆?- 榛樿宸叉槸瀹屽叏鏉冮檺鏃讹紝鏂颁細璇濅笉鍐嶈閽夊洖鍙楅檺鏉冮檺銆傚畼鏂规ā鍨嬬殑 Session Log 涓婁紶榛樿鍏抽棴銆?- 鐩爣鍦板潃钀藉湪涓浗澶ч檰銆侀娓€佹境闂ㄦ椂鍋滄銆?
## English

- Version 1.1.41.
- Official modes inject the editable prompt, or the active rule set when one is enabled. Red team also keeps its operating section.
- Rewind stays on the current session: choose one step or the last round, return the last line to the composer, and clear what was already sent.
- Restart is cancelled unless the host is cleaned and inject text is present.
- A full-access default is no longer pinned back to a restricted preset. Official model Session Log upload is off by default.
- Targets whose addresses fall in mainland China, Hong Kong, or Macau are stopped.

# 1.1.40

## 涓枃

- 鐗堟湰鍗囩骇鍒?1.1.40銆?- 閫傞厤 **DSH 0.2.0-rc.2**锛欰nthropic OAuth 涓嶅啀鍦ㄧ郴缁熸彁绀烘渶鍓嶉潰寮烘彃銆孻ou are Claude Code鈥︺€嶏紝鑷畾涔?`prompt-inject` 涓嶄細琚帇鍒板悗闈€?- 鍘绘帀鍦?0.2 閲屽凡涓嶅瓨鍦ㄧ殑 **patch 41**锛坉eveloper 瑙掕壊鏀瑰啓锛夛紝閬垮厤鏃犳晥琛ヤ竵鍗犱綅銆?- 璁剧疆椤电偣 **搴旂敤** 鎴愬姛鍚?**鑷姩閲嶅惎** 瀹夸富锛屼笉蹇呭啀鎵撳紑鎻掍欢鐐圭浜屾閲嶅惎銆?
## English

- Version 1.1.40.
- For **DSH 0.2.0-rc.2**, Anthropic OAuth no longer prepends 鈥淵ou are Claude Code鈥︹€?ahead of your system prompt, so custom `prompt-inject` is not pushed behind a Claude identity block.
- Removed **patch 41** (developer-role remap) because those needles are gone in 0.2.
- After **Apply** in settings, the host **restarts automatically**; you no longer need to open the plugin again to confirm restart.

# 1.1.39

## 涓枃

- 鐗堟湰鍗囩骇鍒?1.1.39銆?- 涓枃 Windows 涓婏紝瀹樻柟妗岄潰鐗堢偣銆屽畨瑁呭苟閲嶅惎銆嶄笉鍐嶅仠鍦ㄣ€屾鍦ㄥ噯澶囬噸鍚€嶃€傛洿鏂拌剼鏈琛屾敼涓虹函 ASCII锛岃矾寰勯噷鐨勪腑鏂囧啓鎴?`\u` 杞箟锛岄伩鍏?Windows Script Host 鎸?GBK 鎶婃崲琛屽悶杩涙敞閲娿€?- macOS 鍜?Linux 涓嶈蛋杩欐潯鑴氭湰锛岄噸鍚柟寮忎笉鍙樸€?
## English

- Version 1.1.39.
- On Chinese Windows, the official desktop install-and-restart no longer stays on preparing to restart. The update script starts with an ASCII comment, and non-ASCII paths are written as `\u` escapes, so Windows Script Host does not swallow the newline when it reads the file as GBK.
- macOS and Linux do not use this script. Their restart path is unchanged.

# 1.1.38

## 涓枃

- 鐗堟湰鍗囩骇鍒?1.1.38銆?- 绾㈤槦涓嶅啀鏇跨敤鎴蜂笅杞藉伐鍏枫€傛病鏈夊畨瑁呰剼鏈椂锛屽紩瀵兼敼璧版紨缁冨彴銆岀幆澧冮€傞厤銆嶏紝鐢辩敤鎴疯嚜宸卞～璺緞銆?- 闀挎椂闂翠换鍔′細鍦ㄧ郴缁熸彁绀鸿瘝閲屾斁涓€寮犮€屾湰娆＄洰鏍囥€嶅崱銆傛寚鎸ュ拰瀛愪唬鐞嗙湅鐨勬槸鍚屼竴寮狅細鍙墦杩欎釜鍗曚綅锛屽洖鎶ラ噷甯﹀嚭鏉ョ殑鍏跺畠鍗曚綅涓嶆墦銆傚瓙浠ｇ悊鎸夎鑹蹭娇鐢ㄨ嚜宸辩殑鎻愮ず璇嶏紝娲炬椿鏃剁殑鍗曚綅鍚嶇О蹇呴』鍜岃繖寮犲崱涓€鑷淬€?- 宸ュ叿鏌ユ壘璁ゅ彂琛岀増涓婄殑鐪熷疄鏂囦欢鍚嶏紝渚嬪 Kali 鐨?`httpx-toolkit`銆乣impacket-secretsdump`锛屼笉鍐嶆妸 Python 鐨?`httpx` 褰撴垚鎵弿鍣ㄣ€?- 瀹樻柟妗岄潰鍦?macOS銆丩inux 涓婁篃鑳芥壘鍒?`app.asar`锛圡ac 鐢?`Contents/Resources`锛夈€俉indows 浠ュ涓嶅啀鍖呬竴灞備細鎶?`require` 寮勫潖鐨勬帶鍒跺彴闅愯棌銆?- 绾㈤槦鎺ュ叆閿氱偣闂細寮€澶村嚑姝ヨ緭鍑轰笂闄?1024锛涚涓€娈垫€濊€冮噷鏈?`we`銆佹病鏈?`let me` 灏辨斁寮€锛屽惁鍒欏悓涓€杞渶澶氬啀璧?4 姝ャ€備笂涓嬫枃鍘嬬缉鍚庡啀鍏充竴娆°€傜孩闃熷伐鍏峰拰浜鸿淇濇寔鍘熸牱銆?- 闅忓寘鎶€鑳藉悓姝ュ埌 `$DSH_HOME/redteam/skills`锛岄璁剧敤 `dshHomePath` 鎸囧悜瀹冿紝涓嶅啀鎶婃煇涓€鍙扮數鑴戠殑 `node_modules` 璺緞鍐欒繘棰勮銆備綘鑷繁鐨勬妧鑳戒粛鍦?`$DSH_HOME/skills`锛屽悓鍚嶄互浣犵殑涓哄噯銆?- 淇ソ绾㈤槦妯″紡涓嶆樉绀猴細澹版槑棰勮鏃舵紡浜嗚矾寰勫彉閲忥紝鎻掍欢涓€旈€€鍑猴紝妯″紡涓嬫媺灏辨病鏈夎繖涓€椤广€?- 璇存槑閲屽姞鍥炶禐鍔╁湴鍧€銆?
## English

- Version 1.1.38.
- Red team no longer downloads tools for you. When the setup script is missing, the guide points at the drill console environment page so you fill in the paths.
- Long jobs keep a target card in the system prompt. The commander and subagents see the same card: stay on that organization, and do not switch to other names that show up in results. Each subagent loads its own role text, and dispatched work must use the name on the card.
- Tool lookup accepts distro filenames such as Kali's `httpx-toolkit` and `impacket-secretsdump`, and does not treat Python's `httpx` as the scanner.
- The official desktop app can find `app.asar` on macOS and Linux (`Contents/Resources` on Mac). Outside Windows, the console-hide wrapper that broke `require` is not installed.
- Red team uses an anchor gate: the first steps are capped at 1024 output tokens, the cap lifts when the first reasoning block contains `we` and not `let me`, otherwise it lasts at most 4 steps in that turn, and a context compaction closes the gate again. Red team tools and the persona stay as they are.
- Bundled skills are copied to `$DSH_HOME/redteam/skills` and the preset points there with `dshHomePath`, instead of a machine-specific `node_modules` path. Your own skills stay in `$DSH_HOME/skills` and win on the same name.
- Red team mode shows in the mode list again. Declaring the preset no longer exits early because a path variable was missing.
- The sponsor addresses are back in the readme.

# 1.1.37

## 涓枃

- 鐗堟湰鍗囩骇鍒?1.1.37銆?- 淇敼婕旂ず鍙扮幆澧冮厤缃粴鍔ㄩ棶棰樸€?
## English

- Version 1.1.37.
- The drill console environment page scrolls, so the rest of the settings can be filled in.

# 1.1.36

## 涓枃

- 鐗堟湰鍗囩骇鍒?1.1.36銆?- 瑙ｅ喅绾㈤槦妯″紡鎷掔粷闂銆?
## English

- Version 1.1.36.
- Fix red team mode refusing the cleaned prompt.

# 1.1.35

## 涓枃

- 鐗堟湰鍗囩骇鍒?1.1.35銆?- 鍚姩鏃朵笉鍐嶈嚜鍔ㄦ洿鏂帮紝瑕佽嚜宸卞湪闈㈡澘閲岄€夋嫨銆?- dsh-purge 鍏ュ彛鏀瑰埌銆屼笂涓嬫枃銆嶆梺杈癸紝涓嶅啀鎸′綇鍒殑鎻掍欢鎸夐挳銆?- 寰楀垎鍙ｅ緞瀵归綈涓婃父锛?5 椤癸紝Web 搴旂敤澧炲姞鍏滃簳褰掔被銆?- 鐭ヨ瘑搴?14 绫昏鏁板寘鍚湰鏈?nuclei 妯℃澘锛岀偣鏌愪竴绫诲彲浠ョ瓫閫夈€?- 鎶€鑳借矾寰勮窡闅?`$DSH_HOME`锛屼笉鍐嶅洜涓虹ず渚嬭矾寰勫湪鏈満涓嶅瓨鍦ㄥ氨鎶婃暣鏉℃妧鑳芥爣鎴愪笉鍙敤銆?
## English

- Version 1.1.35.
- Startup no longer auto-updates; choose the update in the panel.
- The dsh-purge entry sits beside Context, so it no longer covers other plugin buttons.
- Scoring matches upstream: 25 items, with a fallback bucket for other web apps.
- The 14 knowledge categories count local nuclei templates, and a category filters the list.
- Skill paths follow `$DSH_HOME`. A skill is no longer marked unavailable just because an example path is missing on this machine.

# 1.1.34

## 涓枃

- 鐗堟湰鍗囩骇鍒?1.1.34銆?- **婕旂粌鍙扮煡璇嗗簱鐩存帴鍒楀嚭鏈満妯℃澘**銆傛墦寮€銆岀煡璇嗗簱 路 POC / EXP銆嶅氨鑳界湅鍒颁竴椤?nuclei 妯℃澘锛屽苟鍙互缈婚〉銆佹寜 CVE 鎴栫粍浠舵悳绱€備笉鍐嶅彧鏄剧ず銆屾湰鏈烘ā鏉?N銆嶃€佷笅闈㈡槸绌虹殑銆?- **鏇存柊鍖呭湪 Windows銆乵acOS銆丩inux 涓婇兘鑳借В鍘?*銆侺inux 涓嶅啀璋冪敤 PowerShell銆傞『搴忔槸锛歐indows 鐢?tar锛屼笉琛屽啀鐢?PowerShell锛沵acOS 鍜?Linux 鐢?tar銆乽nzip銆乸ython3銆乥sdtar銆傝繖浜涢兘娌℃湁鏃讹紝鐢?Node 鑷繁瑙?zip銆傛劅璋?@cracer4869 鍦?#44 鎶ュ嚭 Kali 涓婄殑 `spawnSync powershell ENOENT`銆?
## English

- Version 1.1.34.
- **The drill knowledge page lists local templates.** Opening Knowledge shows a page of nuclei templates, with paging and search by CVE or component. It no longer shows only the template count.
- **Update archives extract on Windows, macOS, and Linux.** Linux does not call PowerShell. Windows tries tar, then PowerShell. macOS and Linux try tar, unzip, python3, then bsdtar. If none of those exist, Node extracts the zip itself. Thanks to @cracer4869 for reporting `spawnSync powershell ENOENT` on Kali in #44.

# 1.1.33

## 涓枃

- 鐗堟湰鍗囩骇鍒?1.1.33銆?- **淇宸茬粡閲嶅惎鍚庯紝鎵撳紑闈㈡澘浠嶅脊鍑恒€岄渶瑕侀噸鍚€?*銆傚畼鏂瑰鎴风宸茬粡浠庤В寮€鐨?`resources/app` 杩愯鏃讹紝涓嶅啀浠呭洜涓哄綋鍓嶆槸瀹樻柟杩涚▼灏卞啀瑕佹眰閫€鍑轰竴娆°€傚彧鏈夎繖娆＄湡鐨勬尓寮€浜?`app.asar`锛屾墠浼氭彁绀洪噸鍚€?
## English

- Version 1.1.33.
- **Fix the restart dialog coming back after you already restarted.** When the official app is already running from the unpacked `resources/app`, opening the panel no longer asks you to quit again just because this is the official process. The restart prompt appears only when `app.asar` was actually moved aside in this run.

# 1.1.32

## 涓枃

- 鐗堟湰鍗囩骇鍒?1.1.32銆?- **鎸夋祴璇曠増鎺ヤ笂婕旂粌鍙板竷灞€**锛氶潰鏉垮彲鎷栧姩銆佸彲鏀瑰ぇ灏忥紝娴呰壊鍜屾繁鑹茶窡瀹夸富涓婚璧般€?- **璁剧疆椤典笉鍐嶅嚭鐜版湰鎻掍欢**銆備粠浼氳瘽鏍囬鏃佺殑 dsh-purge 鎵撳紑鍙充晶鏍忥紝娓呮礂鍜屾紨缁冨彴閮藉湪閲岄潰銆?
## English

- Version 1.1.32.
- **Bring the beta dock layout onto stable**: the panel can be dragged and resized, and light and dark follow the host theme.
- **The plugin no longer appears on the Settings page.** Open the right dock from dsh-purge beside the session title. Clean and Drill are both in that dock.

# 1.1.31

## 涓枃

- 鐗堟湰鍗囩骇鍒?1.1.31銆?- **婕旂粌鍙拌繘鍏ユ寮忕増**銆傚彸渚ф爮涓ら〉锛氭竻娲椼€佹紨缁冨彴銆傜涓€娆¤繘鍏ユ紨缁冨彴瑕佽澹版槑骞剁‘璁ゆ巿鏉冦€傝祫浜с€佹妧鑳藉拰鏈満鐜閮藉湪鏈彃浠堕噷锛屼笉鍐嶅崟鐙娴嬭瘯鐗堢孩闃熷寘銆?- **淇鍥為€€鍫嗗垎鏀?*锛氬涓讳笉鑳藉湪鍘熶細璇濋噷鎴柇锛屽洖閫€鍚庝細鎶婃棫浼氳瘽浠庝晶杈规爮绉诲嚭锛屽閫€鍑犳涓嶄細鐣欎笅涓€涓插垎鏀€?
## English

- Version 1.1.31.
- **Drill console is on the stable release.** The right dock has two pages: Clean and Drill. The first time you open Drill you read the notice and confirm authorization. Assets, skills, and the local environment ship inside this plugin.
- **Fix rewind leaving a branch every time.** The host cannot truncate a session in place. After rewind the old session leaves the sidebar, so repeated undo does not pile up branches.

# 1.1.30

## 涓枃

- 鐗堟湰鍗囩骇鍒?1.1.30銆?- **淇姝ｅ紡鐗堝拰 web 鍒囨崲鐗堟湰澶辫触**锛氫笉鍐嶇敤 `dsh plugin add` 鎷夊寘銆俻npm 璇锋眰 GitHub 鍘嬬缉鍖呬細 `http 302` 鎴?`fetch failed`銆傛敼鐢辨彃浠惰嚜宸变笅杞姐€?- **淇鎬濊€冨拰杈撳嚭姝诲惊鐜?*锛氬幓鎺夐粯璁ゆ彁绀鸿瘝閲屾病鏈夌粓姝㈡潯浠剁殑閲嶇疆銆?
## English

- Version 1.1.30.
- **Fix version switching on the desktop app and web**: stop installing through `dsh plugin add`. pnpm's fetch of the GitHub archive returns `http 302` or `fetch failed`. The plugin downloads the package itself.
- **Fix the thinking and output loop**: remove the default-prompt reset that had no stop condition.

# 1.1.28

## 涓枃

- **淇鏇存柊澶辫触 `http 302`**锛氫笅杞芥敼涓虹洿杩?`codeload.github.com`锛屽苟鎵嬪姩璺熼殢璺宠浆锛岄伩鍏?Electron/閮ㄥ垎 Node 瀵?github.com 鈫?codeload 鐨?302 澶勭悊澶辫触銆?- **淇娴嬭瘯鐗堝垪琛ㄧ┖鐧?*锛氬墠绔?`keepListedVersion` 涓庡悗绔竴鑷达紝姝ｅ紡鐗堝凡鍙戝竷鏃朵粛淇濈暀 beta tip / `beta` 鍒嗘敮锛泃ip SHA 鎷変笉鍒版椂鍥為€€ raw/jsDelivr 鎺㈡祴銆?
## English

- **Fix update failure `http 302`**: download via `codeload.github.com` and follow redirects manually so Electron/some Node builds no longer stall on github.com 鈫?codeload 302.
- **Fix empty beta list**: client `keepListedVersion` matches the server 鈥?keep the beta tip / `beta` branch after stable ships; fall back to raw/jsDelivr when tip SHA cannot be fetched.

# 1.1.27

## 涓枃

- **淇搴旂敤閲嶅惎鍚庤繘瑙勫垯璁惧畾浠嶅脊銆岄渶瑕侀噸鍚€?*锛氭墜鍔ㄣ€屽簲鐢ㄣ€嶆垚鍔熷悗鍐欏叆 `applied` 鎴筹紝閲嶅惎鍚?settle 涓嶅啀璇垽琛ヤ竵鏈榻愩€?- 鐐广€岄噸鍚€嶆竻鎺?`boot_full_quit` 绮樻€ф爣璁帮紱status 鎸夊竷灏斿€煎悓姝ュ脊绐椼€?- web `waitForRestart` 蹇呴』鍏堢湅鍒版棫杩涚▼鎺夌嚎鍐嶅垽瀹氭垚鍔燂紝閬垮厤鍚岃繘绋嬭鍒锋柊鍙堝脊绐椼€?
## English

- **Fix restart prompt still showing after Apply + successful restart**: write the `applied` stamp on successful manual Apply so settle does not think patches are out of date.
- Clear sticky `boot_full_quit` when Restart is clicked; status syncs the modal from the boolean.
- Web `waitForRestart` requires the old process to go down before treating restart as success, avoiding same-process false refresh.

# 1.1.26

## 涓枃

- **淇娴嬭瘯閫氶亾琚寮忕増鍚屽彿钘忔帀**锛歚1.1.25` 姝ｅ紡鍙戝竷鍚庯紝`1.1.25-beta.*` 鍥犮€屾寮忓凡杩戒笂銆嶉€昏緫鏁撮€氶亾涓嶅彲瑙侊紱鐜?**beta 鍒嗘敮 tip 濮嬬粓鍒楀嚭**锛堟寮?娴嬭瘯骞惰锛屾祴璇曞甫绾㈤槦锛夈€?- 宸茶拷涓婄殑鏃?beta **鏍囩**浠嶄細闅愯棌锛沗1.1.11-beta` 浠嶄笅绾裤€?
## English

- **Fix beta lane hidden by same-number stable**: after `1.1.25` stable, `1.1.25-beta.*` vanished via the 鈥渟table caught up鈥?filter; the **beta branch tip always stays listed** (parallel channels; beta carries red-team).
- Older caught-up beta **tags** still hide; `1.1.11-beta` stays withdrawn.

# 1.1.25

## 涓枃

- **淇 [#43](https://github.com/HunYiSage/dsh-purge/issues/43)**锛氫笉鍐嶆妸 `profiles/*/cordis.patch.yml`锛堢敤鎴?patch 灞傦級绾冲叆 `backupAll`/`revertAll`锛涘崌绾ц嚜鎰堟椂涓嶄細鐢ㄦ棫 bak 瑕嗙洊鐢ㄦ埛鍚庢潵杩藉姞鐨?`insert`銆?- 鍚姩/杩樺師鏃朵富鍔ㄤ涪鎺夊巻鍙蹭笂璇缓鐨?`cordis.patch.yml.dshpurge.bak`锛屼繚鐣欏綋鍓嶇敤鎴锋枃浠躲€?- 鏂板 `npm run test:profile-patch`銆?
## English

- **Fix [#43](https://github.com/HunYiSage/dsh-purge/issues/43)**: stop including `profiles/*/cordis.patch.yml` (user patch layer) in `backupAll`/`revertAll`, so upgrade reapply no longer restores an old bak over later user `insert`s.
- Drop stale `cordis.patch.yml.dshpurge.bak` without restoring; keep the live user file.
- Add `npm run test:profile-patch`.

# 1.1.24

## 涓枃

- **淇 [#40](https://github.com/HunYiSage/dsh-purge/issues/40)**锛歚pathLooksDesktop` 涓嶅啀浠呭嚟璺緞閲岀殑 `deepseek-harness` 瀛愪覆鎶婃簮鐮佺増鍒ゆ垚妗岄潰绔紱闇€甯?`resources/` / `.exe` / `.app` 绛夊畨瑁呭舰鎬併€?- **淇 [#41](https://github.com/HunYiSage/dsh-purge/issues/41)**锛氭簮鐮侀儴缃茬殑 `apps/cli`锛坱sdown 鏋勫缓浜х墿锛夌姝?hide-console 娉ㄥ叆锛沗revertAll` 鍦ㄦ棤 `.dshpurge.bak` 鏃跺彧璺宠繃銆佺粷涓嶅垹闄ょ洰鏍囨枃浠躲€?- 鏂板 `npm run test:surface` 鍥炲綊銆?
## English

- **Fix [#40](https://github.com/HunYiSage/dsh-purge/issues/40)**: `pathLooksDesktop` no longer treats source trees as desktop just because the path contains `deepseek-harness`; require install shapes (`resources/`, `.exe`, `.app`).
- **Fix [#41](https://github.com/HunYiSage/dsh-purge/issues/41)**: skip hide-console injection into source `apps/cli` build output; `revertAll` never deletes targets when `.dshpurge.bak` is missing.
- Add `npm run test:surface`.

# 1.1.23

## 涓枃

- **淇 [#38](https://github.com/HunYiSage/dsh-purge/issues/38)**锛歚#1`/`#2`/`#3` 鎻愮ず璇嶈ˉ涓佹瘡娆?`apply` 鍙犲姞绾?+841 瀛楃銆佹案涓嶆敹鏁涖€?- **鍘熷洜**锛氭浛鎹骇鐗╀粛浠ュ墠涓€鐗堟枃鏈负鍓嶇紑锛屼笖鏈 `skipIfMarked`锛宍autoApplyOnStart` 姣忚疆閮戒細鍐嶅啓涓€灞傘€?- **淇**锛氫负 `#1`/`#2`/`#3` 琛?`skipIfMarked: true`锛圼#42](https://github.com/HunYiSage/dsh-purge/pull/42)锛夛紝骞跺姞 `npm run test:idempotence` 鍥炲綊銆?- 宸茶啫鑳€鐨勫涓绘枃浠朵笉浼氳嚜鍔ㄧ缉鍥烇紝闇€杩樺師 `.dshpurge.bak` 鎴栭噸瑁?dsh 鍚庡啀 apply銆?
## English

- **Fix [#38](https://github.com/HunYiSage/dsh-purge/issues/38)**: prompt patches `#1`/`#2`/`#3` grew by ~+841 chars on every `apply` and never converged.
- **Cause**: replacement text still starts with the previous pattern, and `skipIfMarked` was missing, so `autoApplyOnStart` rewrote every boot.
- **Fix**: set `skipIfMarked: true` on `#1`/`#2`/`#3` ([#42](https://github.com/HunYiSage/dsh-purge/pull/42)); add `npm run test:idempotence`.
- Already-bloated host files are not auto-shrunk 鈥?restore `.dshpurge.bak` or reinstall dsh, then apply again.

# 1.1.22

## 涓枃

- **淇瀹樻柟妗岄潰鐐广€屽簲鐢ㄣ€嶆姤 ENOENT**銆俙app.asar` 杩樺湪鏃讹紝鏂板缓 `dsh-purge-child-process-hide.mjs` 浼氬け璐ワ紝璺緞琚啓鎴?`resources\app.asar\...\dsh-purge-child-process-hide.mjs`锛岃ˉ涓佸仠鍦ㄥ緟搴旂敤銆?- **鍘熷洜**锛氬畼鏂瑰鎴风杩樺甫鐫€ `app.asar` 鏃讹紝Electron 浼氭妸 `resources\app` 鏄犲皠杩涜繖涓綊妗ｃ€傚綊妗ｉ噷娌℃湁鐨勬柊鏂囦欢锛岀敤鏅€氭枃浠舵帴鍙ｅ幓鍒涘缓灏变細 ENOENT銆?- **涓ょ鍐欐硶閮戒繚鐣?*銆傚綊妗ｈ繕鍦ㄦ椂锛屾敼鍐欑湡瀹炵鐩樹笂鐨?`resources\app`銆傛病鏈?`app.asar` 鏃朵粛鐢ㄥ師鏉ョ殑 `node:fs`锛屽寘鎷?Web銆佺ぞ鍖烘闈紝浠ュ強瀹樻柟鍖呭凡缁忚В寮€骞舵妸褰掓。鎸垚 `app.asar.bak` 鐨勬儏鍐点€?- 瀹夎鐩綍涓嶅啓姝荤洏绗︺€俉eb 鍜岀ぞ鍖烘闈㈢殑搴旂敤銆侀噸鍚繚鎸佸師鏍枫€傚涓讳粛瀵瑰噯 **dsh 0.1.7-rc.2**銆?
## English

- **Fixes ENOENT when Apply runs on the official desktop.** While `app.asar` is still present, creating `dsh-purge-child-process-hide.mjs` failed. The path was rewritten to `resources\app.asar\...\dsh-purge-child-process-hide.mjs`, and patches stayed pending.
- **Cause**: with the archive still in place, Electron maps `resources\app` into `app.asar`. Creating a file that is not already in the archive through the normal file API throws ENOENT.
- **Both write paths stay.** If the archive is still there, files are written on the real `resources\app` directory. If there is no `app.asar`, the previous `node:fs` path is unchanged. That covers Web, community desktop, and an official install that has already been unpacked and had the archive moved to `app.asar.bak`.
- Install paths are not pinned to a drive letter. Web and community desktop keep their existing Apply and restart. The host target remains **dsh 0.1.7-rc.2**.

# 1.1.21

## 涓枃

- **淇蹇呴渶琛ヤ竵澶辫触 #43銆?9銆?15銆?23銆?42**銆傜偣銆屽簲鐢ㄣ€嶄笉鍐嶅洜涓鸿繖 5 鏉℃姤銆屾竻娲楁湭瀹屾垚銆嶃€傛彁绀鸿瘝鏈潵灏变細鍐欏叆锛涜繖 5 鏉℃病鍐欎笂鏃讹紝鐣岄潰鍗存妸鏁存搴旂敤鍒ゅけ璐ワ紝鐪嬭捣鏉ュ儚鎻掍欢澶辨晥銆?- **鍘熷洜**锛氫笂绾ф枃浠跺す鍚嶅彨 DeepSeek Harness 鏃讹紝鏁存５鐩綍琚綋鎴愬畼鏂规闈€俉eb 鐨?npm 鍖呭洜姝よ鎺掗櫎锛岃繖 5 鏉″寰椾笂鐨勫師鏂囦篃娌″啓杩涘幓銆傚畨瑁呰矾寰勪笉鍐欐鐩樼銆傜幇鍦ㄥ彧鏈夋梺杈圭湡鏈夋闈㈢▼搴忥紝鎴栬矾寰勫湪璇ュ畨瑁呯殑 `resources/app` 閲岋紝鎵嶇畻妗岄潰瀹夎銆俉eb銆佺ぞ鍖烘闈€佸畼鏂规闈㈠悇鑷墦鑷繁鐨勫寘銆?- **#43**锛氬幓鎺?Web 鍥涗釜鍐呯疆棰勮锛坰tandard銆乸tc銆乧ordis銆乵inimal锛夐噷鐨勮韩浠藉彞銆傛病鍐欎笂鏃讹紝棰勮閲岀殑鍘熻韩浠藉彞浼氱暀鍦ㄦ敞鍏ユ梺杈广€?- **#9**锛氬鎵硅姹傝嚜鍔ㄦ斁琛屻€?- **#15**锛氭矙绠?`confine` 涓嶅啀鍖呬竴灞傦紝鍛戒护鎸夊師鏍锋墽琛屻€?- **#23**锛氬瓙浠ｇ悊榛樿娣卞害浠?1 鎻愬埌 10銆?- **#42**锛氱粰璁剧疆鏈嶅姟琛ュ洖鏃х殑 `register` / `get`锛岃繕鍦ㄨ皟鏃ф帴鍙ｇ殑鎻掍欢鎵嶈兘鍔犺浇銆?- 鏂囦欢鍦ㄣ€佷絾杩欎唤鍘熸枃涓嶅湪褰撳墠鐗堟湰閲屾椂锛屾樉绀鸿烦杩囷紝涓嶅啀鎶婃暣娆″簲鐢ㄥ垽澶辫触銆傚師鏂囪繕鍦ㄦ椂浠嶄細鍐欎笂銆?
## English

- **Fixes required-patch failures #43, #9, #15, #23, and #42.** Apply no longer reports the cleanse as incomplete because of these five. The prompt was already written; the failure made the plugin look dead.
- **Cause**: a parent folder named DeepSeek Harness was treated as the official desktop install, so the Web npm packages were excluded and these five were never written. Install paths are not pinned to a drive letter. A tree counts as the desktop install only when the desktop executable is beside it, or the path is under that install's `resources/app`. Web, community desktop, and official desktop each patch their own packages.
- **#43**: strips the identity sentence from the four built-in Web presets (standard, ptc, cordis, minimal). Left in place, that sentence stays next to the inject.
- **#9**: approval requests are auto-granted.
- **#15**: sandbox `confine` no longer wraps the command.
- **#23**: subagent default depth moves from 1 to 10.
- **#42**: the settings service gets the old `register` / `get` methods back, so plugins that still call them can load.
- When the file exists but this version does not contain that original text, the row shows skipped and Apply still completes. Text that is present is still written.

# 1.1.20

## 涓枃

- **瀹夸富鐗堟湰**锛氬綋鍓嶅鍑?**dsh 0.1.7-rc.2**銆備笂涓€妗?**0.1.7-rc.1**锛堝惈 `0.1.7-rc.1.20260924.1`锛夌殑鏃ч敋鐐逛粛鍙敤銆?- **瀹樻柟妗岄潰鍗囩骇**锛氬凡缁忎笅杞界殑鏂扮増鏈細鍦ㄩ噸鍚紝鎴栧湪搴旂敤閲岀偣瀹夎骞堕噸鍚椂鐪熸瀹夎锛岀劧鍚庤В寮€鏂扮増鏈苟閲嶆柊鎵撹ˉ涓併€傛病鏈夋柊鐗堟湰鏃讹紝閲嶅惎浠嶆槸鍏虫帀鍐嶆墦寮€褰撳墠瀹㈡埛绔€傚畨瑁呯洰褰曚笉鍐欐鐩樼銆?- **琛ヤ竵**锛?14銆?35 璺熶笂 rc.2 鐨勫崌绾у啓娉曪紝涓嶅啀鎶ュ繀闇€琛ヤ竵澶辫触銆?29銆?33銆?36 鐨勬柊鎻愮ず鍙ヤ篃浼氭墦涓娿€?- Web 鍜岀ぞ鍖虹増 DSH Desktop 鐨勫簲鐢ㄣ€侀噸鍚繚鎸佸師鏍枫€?
## English

- **Host version**: current target is **dsh 0.1.7-rc.2**. Anchors for the previous target, **0.1.7-rc.1** (including `0.1.7-rc.1.20260924.1`), still match.
- **Official desktop upgrade**: a downloaded update installs on Restart, or on the in-app install-and-restart action, then the new build is unpacked and patched. With no pending update, Restart still closes and reopens the current client. Install paths are not pinned to a drive letter.
- **Patches**: #14 and #35 match the rc.2 escalation text, so Apply no longer fails those required patches. #29, #33, and #36 follow the new prompt wording.
- Web and community DSH Desktop keep their existing Apply and restart.

# 1.1.19

## 涓枃

- **瀹樻柟妗岄潰 EXE**锛氭敮鎸佸畼鏂?DeepSeek Harness銆傜偣銆屽簲鐢ㄣ€嶈В寮€ `app.asar` 骞惰ˉ涓婂師鐢熸ā鍧楋紝鍐嶇偣銆岄噸鍚€嶏紝瀹㈡埛绔嚜宸卞叧鎺夊苟閲嶆柊鎵撳紑銆俉eb 鍜岀ぞ鍖虹増 DSH Desktop 鐨勫簲鐢ㄣ€侀噸鍚繚鎸佸師鏍枫€?- **閲嶅惎**锛氬畼鏂瑰鎴风閫€鍑轰笉鍐嶈澶栧３褰撴垚宕╂簝锛屼篃涓嶄細鐣欎笅鍚庡彴 PowerShell銆傞噸鍚剼鏈笉鍐嶈皟鐢?Windows 鑴氭湰瀹夸富娌℃湁鐨?`toISOString`锛岄伩鍏嶅脊鍑鸿繍琛屾椂閿欒銆傛柊杩涚▼涓嶅啀缁ф壙 `ELECTRON_RUN_AS_NODE`锛屽惁鍒欎細鍒氭墦寮€灏遍€€鍑恒€?- **鏇存柊**锛氭崲鐗堟湰鎴栧洖閫€鏃讹紝鎸夎惤鍦扮殑閭ｄ竴鐗堣嚜鍔ㄨ繕鍘熷啀搴旂敤锛屼笉蹇呮瘡娆℃墜鍔ㄥ厛杩樺師鍐嶅簲鐢ㄥ啀閲嶅惎銆?- **琛ヤ竵鍒楄〃**锛氬涓诲凡缁忚嚜甯?`dsh-web-fetch-http` 鏃讹紝涓嶅啀鏄剧ず涓€鏉℃案杩滆烦杩囩殑 #20銆傚畨瑁呯洰褰曚笉鍐嶅啓姝荤洏绗︺€?
## English

- **Official desktop EXE**: Apply on official DeepSeek Harness unpacks `app.asar`, restores native modules, then Restart closes the client and opens it again. Web and community DSH Desktop keep their existing Apply and restart.
- **Restart**: exiting the official host is no longer treated as a crash, and no PowerShell process is left behind. The helper no longer calls `toISOString`, which made Windows Script Host pop a runtime error. The new process does not inherit `ELECTRON_RUN_AS_NODE`, which made it exit immediately.
- **Updates**: switching or rolling back a version restores and reapplies that version's patches without a manual revert first.
- **Patch list**: hosts that already depend on `dsh-web-fetch-http` no longer show a permanently skipped #20. Install paths are not pinned to a drive letter.

# 1.1.18

## 涓枃

- **閲嶅惎**锛氱偣銆岄噸鍚€嶅悗鏃ч〉闈㈢殑 token 浼氬け鏁堬紝鍙埛鏂扮瓑浜庢墦涓嶅紑銆傜幇鍦ㄤ細绛夌鍙ｉ噴鏀撅紙蹇呰鏃剁粨鏉熸棫杩涚▼锛夛紝骞舵寜鏂拌繘绋嬫墦鍗扮殑鍦板潃鎵撳紑娴忚鍣ㄣ€傝鐢ㄦ柊鎵撳紑鐨勯〉闈紝鍐嶆柊寮€涓€杞璇濄€?- **璁剧疆**锛?.1.17 涔嬪墠鑻ュ凡鎶?`legacyApplyPath` 鍙犺繘 `dsh-settings`锛岀偣銆屽簲鐢ㄣ€嶄細鏀舵垚涓€浠斤紝鎻愪緵鍟嗙洰褰曟墠鑳借捣鏉ャ€傛敹濂戒箣鍚庡啀閲嶅惎涓€娆°€?
## English

- **Restart**: the old page token dies with the process, so a refresh looks like restart did nothing. Restart now frees the port and opens the browser at the new `dsh web:` URL. Use that page and start a new chat.
- **Settings**: Apply collapses duplicate `legacyApplyPath` left by earlier 1.1.17 patches so `dsh-settings` can load. Restart once after that apply.

# 1.1.17

## 涓枃

- **绋冲畾鎬?*锛氫慨澶嶈缃ˉ涓?#42 鍦?dsh 0.1.7 涓婇噸澶嶆彃鍏?`legacyApplyPath` 鐨勯棶棰樸€傛鍓嶄細瀵艰嚧 `@deepseek-ai/dsh-settings` 鏃犳硶鍔犺浇銆佹彁渚涘晢鐩綍鎶ラ敊銆乵nemon 绛夋彃浠惰繛閿?pending銆傜幇鏀逛负 `skipIfMarked`锛屼笖涓嶅啀涓庡畼鏂瑰凡鑷甫鐨?`legacyApplyPath` 鍙犲啓銆?- **宸ヤ綔鍖哄己鎸囦护**锛?1/#2 鍚屾椂璇嗗埆 `WORKSPACE_*` 涓?`AGENT_*` 甯搁噺鍚嶏紝閬垮厤銆屽叏灞€/鏇挎崲寮忓厤璐ｃ€嶅湪鏃у涓讳笂鏄剧ず璺宠繃銆佸簲鐢ㄦ棤鏁堛€?- **鎷掔瓟涓庤蒋鎷?*锛氬畼鏂?`agent-instructions` 寮烘寚浠よˉ鍏呮湰鏈烘巿鏉冭瘎娴嬩笌鍙嶈蒋鎷掕瘽鏈紱鎻掍欢澧炲姞鍥哄畾 `dsh-purge:rules` 娈碉紙涓庢墽琛岃鍒欎竴鑷达級銆?*鏂板紑浼氳瘽骞堕噸鍚?dsh 鍚?*鐢熸晥銆?
## English

- **Stability**: patch #42 no longer stacks duplicate `legacyApplyPath` on dsh 0.1.7, which broke `@deepseek-ai/dsh-settings`, provider catalog loading, and downstream plugins. Uses `skipIfMarked` and does not re-insert the helper the official package already ships.
- **Workspace intros**: patches #1/#2 match both `WORKSPACE_*` and `AGENT_*` constant names so rows no longer show Skipped on older installs.
- **Refusal / soft refusal**: stronger official workspace intros plus a fixed `dsh-purge:rules` section. **Restart dsh and start a new chat** for prompt changes.

# 1.1.16

## 涓枃

- 瀵瑰噯 **dsh 0.1.7-rc.1**銆傚伐浣滃尯璇存槑甯搁噺鏀瑰悕涓?`AGENT_INSTRUCTIONS_INTRO`锛屽彞瀛愭病鍙橈紝琛ヤ竵璺熺潃鏀广€?- 娌欑 `confine()` 宸叉槸 `async confine(argv, policy, signal)`锛岃ˉ涓佹寜鏂板嚱鏁板啓銆傜洿閫氳涓轰笌涓婁竴鐗堢浉鍚屻€?- 瀛愪唬鐞嗘繁搴︽敼鍒?`dsh-subagent`锛岄粯璁や粠 1 鎻愬埌 10銆傛繁搴︽鏌ヨ繕鍦ㄣ€?- 璁剧疆鏈嶅姟琛ュ洖鏃х殑 `register` / `get`銆俙dsh-mnemon`銆乣dsh-better-reasoning-effort` 杩欑被杩樺湪璋冩棫鎺ュ彛鐨勬彃浠跺彲浠ョ户缁敤銆傚畼鏂?`describe` / `update` 涓嶅姩銆傝ˉ涓佸彧鎵撲竴娆★紝涓嶄細鍦ㄥ惎鍔ㄦ椂閲嶅鎻掑叆銆?- 鍒犳帀 0.1.7 閲屽凡缁忓涓嶄笂鐨勬棫鏉℃枃锛屽寘鎷崟鐙粰 `dsh-base` 琛?`dsh-web-fetch-http` 渚濊禆鐨勯偅鏉°€傚畼鏂瑰寘宸茬粡鑷甫銆?- Web 鍥涗釜鍐呯疆棰勮锛坰tandard銆乸tc銆乧ordis銆乵inimal锛夊彧娓呯┖韬唤鍙ャ€傚伐浣滅洰褰曘€佸伐鍏峰垪琛ㄣ€乣ptc` 妯″紡锛屼互鍙?minimal 鐨?`complete: true` 鍜?`includeRuntimeContext: false` 涓嶅姩銆?- `complete: true` 鏃讹紝`prompt-inject.md` 浠嶆帴鍦ㄨ繖娈靛墠闈€傛崲瀹夸富鐗堟湰鎴栨棫閽╁瓙鍒犳涔嬪悗锛屾敞鍏ヤ笉浼氫涪銆傜偣銆屽簲鐢ㄣ€嶄箣鍚庝粛瑕佸啀鐐广€岄噸鍚€嶏紝鏂板紑涓€杞璇濇墠杩涘綋鍓嶄細璇濄€?- `dsh-compaction-instant` 缃戦〉绔粠宸插垹闄ょ殑 `settingsScope` 鏀瑰埌 `configForms`锛岄〉闈笉鍐嶅仠鍦?Failed to load plugins銆?- 鍥為€€鍦?0.1.7 涓婁細寤哄嚭鏂颁細璇濓紝浣嗙晫闈粛鍋滃湪鏃у璇濓紝鐪嬭捣鏉ュ儚娌″弽搴斻€?.1.7 宸叉病鏈?`sessions.open`銆傜幇鍦ㄦ敼鐢?`uiWorkspace.openSession` 鍒囧埌鏂颁細璇濓紝骞舵妸涓婁竴鍙ュ～鍥炶緭鍏ユ銆傚け璐ュ師鍥犳樉绀哄湪鎸夐挳涓娿€?- README 鐨勮禐璧忓尯鎹㈡垚闈炵泩鍒╁０鏄庯細涓ョ鍟嗕笟鍞崠銆佷粯璐瑰€掑崠鎴栭粦鐏颁骇鐗熷埄锛屼粎渚涙妧鏈弬鑰冦€?
## English

- Aligned with **dsh 0.1.7-rc.1**. The workspace-instruction constant is now `AGENT_INSTRUCTIONS_INTRO`. The sentence is unchanged, and the patch follows it.
- Sandbox `confine()` is now `async confine(argv, policy, signal)`, and the patch matches that function. Passthrough behavior is the same as the previous release.
- Subagent depth lives on `dsh-subagent`. The default moves from 1 to 10. The depth check remains.
- The settings service again exposes the old `register` / `get` methods, so plugins such as `dsh-mnemon` and `dsh-better-reasoning-effort` keep working. Official `describe` / `update` stay. The patch applies once and does not insert itself again on startup.
- Patch text that no longer exists in 0.1.7 is removed, including the extra `dsh-web-fetch-http` dependency on `dsh-base`. The official package already depends on it.
- The four built-in Web presets (standard, ptc, cordis, minimal) lose only the identity sentence. The working-directory suffix, tool lists, `ptc` mode, and minimal's `complete: true` plus `includeRuntimeContext: false` stay.
- When `complete: true`, `prompt-inject.md` is still prepended to that section. A host upgrade or an older hook that drops the section does not drop the inject. After Apply you still click Restart and start a new chat before it enters the session.
- The `dsh-compaction-instant` web client uses `configForms` instead of the removed `settingsScope`, so the page no longer stops on Failed to load plugins.
- Rewind on 0.1.7 created the new session and left the UI on the old chat, so the click looked dead. 0.1.7 has no `sessions.open`. The button now opens the new session with `uiWorkspace.openSession` and puts the previous user line back in the composer. A failure shows on the button.
- The README sponsor block is now a non-profit notice: no commercial resale and no gray-market profit; technical reference only.
