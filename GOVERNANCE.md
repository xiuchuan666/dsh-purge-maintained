# 工程治理与开发规范（GOVERNANCE）

本文件是 `dsh-purge` 本机维护副本的**唯一开发与扩展入口规范**。无论由人还是 AI 维护、加功能、修补丁或发版，改动前先按本文件查表，避免踩进隐性门禁和耦合坑。

---

## 一、文档职责分工

| 文档 | 职责 | 维护规则 |
|---|---|---|
| [README.md](README.md) | 面向使用者的说明：功能概览、安装、命令、配置项 | 仅在用户可见行为或版本变更时更新 |
| **GOVERNANCE.md（本文件）** | 面向开发者的总规范：架构边界、扩展配方、行尾与门禁、发版准入 | 新增工程约定只写这里，保持精简（≤ 300 行） |
| [AGENTS.md](AGENTS.md) | 面向 AI 代理的薄入口：核心红线 + 指向本文件的索引 | 仅保留高频硬约束，不复制长正文 |
| [docs/install-process.md](docs/install-process.md) | 宿主换树与 profile 离线安装事务规范（journal / 回滚 / 禁止清单） | 安装链路改动时同步 |
| [docs/doc-governance.md](docs/doc-governance.md) | 文档生老病死规则：分层职责、定期维护节奏、过期判定与删除流程、事故档案 | 治理规则或事故发生时更新 |
| [MAINTENANCE.md](MAINTENANCE.md) | 历史架构记录与历次排坑/单测案例归档（2026-11-12 停更，见其头部归档声明） | **只作参考归档，不再往末尾无序追加新规则**；新事故记录进 [docs/doc-governance.md](docs/doc-governance.md) 事故档案 |

---

## 二、五条不可突破的工程红线

1. **零第三方依赖**：运行与开发只使用 Node.js >= 24 内置模块，不引入 npm 依赖包。
2. **大文件冻结（只修不增）**：以下历史大文件原则上**只修 bug、不塞新功能**，新能力必须做成独立小模块再接入：
   - `lib/core.js`（补丁引擎与宿主探测）
   - `lib/desktop.js`（桌面端打包/运行环境）
   - `lib/redteam/store-core.js`（演练台 SQLite 核心）
   - `client.js` 主体（上游手写成品，无源码）
3. **禁止新增循环依赖与随意扩张导出面**：
   - 依赖方向应保持：`lib/index.js`（装配入口）→ 独立能力模块 → 底层纯函数/存储工具。
   - `lib/` 现有 4 条历史环（`desktop.js ↔ core.js` 等），重构时只减不增；新增模块不得反向依赖 `lib/index.js` 或形成新环。
   - 不给 `lib/core.js` 随意加 `export`（会触发 `scripts/test-patch-registry.mjs` 的 `EXPORT_EXTRA` 门禁）。
4. **不绕过门禁、不手改生成产物**：
   - 不手改 `client.js` 中 `DRILL` 标记区间（由 `npm run build:client` 生成）；不手改 `lib/asset-table.js`（由 `npm run embed-prompt` 生成）。
   - 不为了「让检查变绿」而对 `eol-baseline.json`、`test-baseline.json`、`host-baseline.json` 执行 `--update` 或放宽测试断言。
5. **私有离线边界**：
   - `lib/update.js` 保持 `ONLINE_UPDATES_ENABLED = false`，不把仓库改公开，不在代码中写入任何凭据/Token。
   - 不提交 `.tmp-*`、`*.tgz`、`lib/default-prompt-inject.md`（均在 `.gitignore` 中排除）。

---

## 三、扩展点总览（新功能放哪里）

| 我想新增什么 | 标准落点 | 接入入口 | 对应测试形态 |
|---|---|---|---|
| 新能力核心逻辑 | `lib/<feature>.js`（独立小模块，重依赖走 `deps` 注入） | `lib/index.js` | `scripts/test-<feature>.mjs` |
| 配置开关 | `lib/index.js` 的 `DEFAULTS`（布尔项同时加进 `BOOLEAN_CONFIG_KEYS`） | `normalizeConfig()` | 补配置归一与开关生效用例 |
| 聊天命令 | 独立 handler 文件 + `lib/commands.js` 的 `commandSpecs()`（必带备用名） | `registerChatCommands()` | 假 `commands` 对象单测 |
| 模型工具 | `lib/tools.js` 的 `toolSpecs()`（`additionalProperties: false`） | `registerModelTools()` | 假 `deps` 单测 |
| HTTP 接口 | 精确路径进 `lib/routes.js`；前缀分发进 `lib/http-routes.js` | `installWebServer()` | 假 `req/res` + 临时目录单测 |
| 宿主补丁 | `lib/patches/*.mjs`（新条追加到对应数组末尾） | `lib/patches/index.mjs` | 见配方 B 联动清单 |
| 演练台工具 | `lib/redteam/tool-specs-<domain>.js`（按领域归组） | `lib/redteam/tools.js` | 假 store/deps 分支单测 |
| 演练台 UI | `lib/redteam/client.js` | `npm run build:client` → `client.js` | `npm run check:client` |
| 随包技能 / 预设 | `skills/redteam/<id>/SKILL.md` / `presets/redteam/` | 自动随包分发 | 校验结构与解析 |

---

## 四、六类高频变更标准配方（Playbooks）

### 配方 A：新增运行时功能（命令 / 工具 / 配置 / 独立模块）
1. 在 `lib/<topic>.js` 实现纯逻辑与业务函数，所有会触盘或调宿主的重依赖通过 `deps` 参数注入（便于离线无宿主单测）。
2. 如需暴露给宿主，按「扩展点总览」挂到 `lib/index.js`、`lib/commands.js`、`lib/tools.js` 或 `lib/routes.js`。
3. 如涉及配置项，同步更新 `lib/index.js` 的 `DEFAULTS`、`BOOLEAN_CONFIG_KEYS`（若为布尔值）及 `README.md` 配置表。
4. 新建 `scripts/test-<topic>.mjs`（LF 行尾），覆盖正常路径、边界输入和错误兜底；`git add` 暂存新文件后运行 `node scripts/check-eol.mjs --update` 登记到行尾基线。
5. 跑 `npm run check` 与 `npm run test:full`，确认全部通过且覆盖率不倒退。

### 配方 B：新增或修改宿主补丁
1. **先推导最小唯一锚点**：使用 `node scripts/new-patch.mjs --pkg <包> --rel <相对路径> --line <行号>`（或 `--patch <id>` 重锚），不凭肉眼手抄长片段。
2. **严禁重排 `ALL_PATCHES`**：修改 `lib/patches/*.mjs` 时，原有补丁顺序不动（例如 `#76` 必须在 `#70` 之前）；已有补丁兼容新版本时，只把新 replacement **追加到该补丁的 `replacements` 末尾**。
3. **四处必联动清单**（漏一处 `check` 或契约校验会红）：
   - `scripts/test-patch-registry.mjs`：新增补丁更新总数断言，追加 replacement 登记到 `APPEND_ALLOWED`（并确保 `test-patch-upgrade.mjs` 有对应真窗口用例）。
   - `docs/patch-gates.json`：补齐/同步闸门行，确保 `npm run check:gates` 通过（needle 不跨行、不写绝对路径）。
   - `docs/patch-contracts.json`：对参考宿主树跑 `npm run patch:contracts -- --check --tree <树>`（必要时 `--write` 重建基线），确保 `missing / drifted / ambiguous` 全为 0。
   - 本机实测后更新基线：需要宿主样本时跑 `node scripts/e2e-apply.mjs --src <宿主>/@deepseek-ai` 验证幂等与逐字节回退。

### 配方 C：修改默认注入提示词或模型分档
1. 提示词版本文档放在 `docs/prompt-inject-v*.md`，本地封包源放在 `lib/default-prompt-inject.md`（不入库）。
2. 运行 `npm run embed-prompt` 重新生成加密槽 `lib/asset-table.js`（不要手改 `SLOT_ROWS`）。
3. 核对三处联动约束：
   - `lib/profile-install.js` 的 `MIN_SLOT`（确认不误拦新的 `SLOT_ROWS` 总长度）。
   - `scripts/test-default-prompt-card.mjs` 与 `scripts/test-prompt-source.mjs`（确认体积范围与五类示例卡同源断言匹配）。
   - `npm run prompt:variants -- --check` 与（若改档位表）`npm run prompt:tier -- --validate`。
4. 跑 `npm run check` 确认全绿。

### 配方 D：修改前端 UI 或新增 HTTP 接口
- **演练台 UI（有源码）**：只改 `lib/redteam/client.js` → 立刻跑 `npm run build:client` 重嵌到 `client.js` → `npm run check:client`。
- **清洗 / 设置页 UI（无上游源码）**：先评估能否做成独立注入模块或仅改接口数据；确实需要改 `client.js` 主体时，确保不破坏 `DRILL` 标记和 dock 锚点，改完跑 `npm run check:client` 验证。
- **HTTP 接口**：精确路由放 `lib/routes.js`，前缀路由放 `lib/http-routes.js`；所有写接口必须经过 `allowPluginRequest` 鉴权与参数校验，且有假 `req/res` 单测。

### 配方 E：适配新版 DSH 宿主
1. **先探测再改**：`npm run host:preview`（预演新版本会打坏哪几条补丁）+ `npm run host:status`（同时查补丁与宿主 API 契约 `host-contract`）。
2. 对失效/漂移补丁按 **配方 B** 修复，并跑 `node scripts/verify-target.mjs --ai-base <宿主>/@deepseek-ai --pad` 与 `e2e-apply.mjs`。
3. 确认真机宿主树完整后，更新 `package.json` 的 `dshTarget` 与 `dshTargets`（注意：`dshTarget` 必须在 `dshTargets` 内，且能被 `parseHostVersion` 解析）。
4. 实机验证通过后，再按需执行 `npm run host:capture` 更新观测基线（**不要手改** `docs/host-baseline.json` / `docs/host-contract.json`）。
5. 宿主树换包与回滚严格遵守 [docs/install-process.md](docs/install-process.md)，只走 `npm run host:install`。

### 配方 F：发版与本机安装到 DSH
1. 同步版本号：`package.json` 的 `version`、`release-notes.md` 首行 `# <version>`（`check:metadata` 强校验）、`README.md` 版本号。
2. 跑完整验证：`npm run check`（建议再跑 `npm run test:full`）。
3. 打包并投放到插件目录：
   ```powershell
   npm pack
   Copy-Item -Force ".\dsh-purge-<version>.tgz" "$env:USERPROFILE\.dsh\plugins\dsh-purge-<version>.tgz"
   ```
4. 走桌面 profile 唯一离线安装通道（自动校验 sha256、关宿主、备份、解包、改锁、健康检查、失败回滚）：
   ```powershell
   $sha = (Get-FileHash "$env:USERPROFILE\.dsh\plugins\dsh-purge-<version>.tgz" -Algorithm SHA256).Hash.ToLower()
   npm run profile:install -- --tgz "$env:USERPROFILE\.dsh\plugins\dsh-purge-<version>.tgz" --sha256 $sha --exe "$env:LOCALAPPDATA\Programs\DeepSeek Harness\DeepSeek Harness.exe" --apply
   ```
   （若宿主仍在运行且确认可重启，加 `--force`；勿手工 `robocopy` 或跳过事务脚本。）
5. 装后清理与复核：`npm run store:repair -- --apply --prune-dirs`（清掉旧版 pnpm store 条目）+ `npm run host:integrity`。

> **无中断热安装（2026-12-10 实测）**：省略 `--exe` 时安装器不检测/不关闭宿主，直接在运行中的 profile 上换包（1.1.107 实测成功，版本与 SLOT 校验通过）。代价是当前进程仍跑旧代码，**必须手动重启宿主后新版本才生效**。会话内更新优先用这种方式，避免杀宿主导致任务中断。

---

## 五、行尾（EOL）与基线治理速查

`.gitattributes` 固定为 `* -text`（**禁止改成 `text=auto`**）。仓库按目录执行行尾多数派，新增文件必须与所在目录一致（实测来自 `docs/eol-baseline.json`）：

| 目录 | 规定行尾 | 说明 |
|---|---|---|
| 根目录（`README.md`、`GOVERNANCE.md`、`AGENTS.md`、`package.json` 等） | **CRLF** | 历史例外：`MAINTENANCE.md` 为 LF，`client.js` 为 mixed |
| `lib/`、`lib/redteam/`、`presets/redteam/`、`skills/redteam/` | **CRLF** | 与宿主解包源码一致（历史 LF 例外由基线锁定） |
| `lib/patches/` | **LF** | 补丁注册表子目录统一 LF |
| `scripts/`（含全部 `scripts/test-*.mjs`） | **LF** | 工具与测试脚本统一 LF |
| `docs/`、`docs/eval/` | **LF** | 文档与评测数据统一 LF（`docs/origin/` 锚点除外） |

**基线更新边界（严禁滥用 `--update`）**：
- `node scripts/check-eol.mjs --update`：**仅在有意识地新增/删除文本文件或有意统一行尾后执行**（脚本扫描 `git ls-files`，新增文件需先 `git add` 再 `--update`）；绝不用来掩盖误引入的混行尾或 git autocrlf 漂移。
- `npm run test:baseline`：**仅在覆盖率上升后锁高棘轮**；覆盖率下跌时先查 fixture 或漏测分支，不得直接刷低基线。
- `npm run host:capture`：**仅在真机宿主适配完成并验证通过后执行**。

---

## 六、提交准入标准（Definition of Done）

每次合并到 `main` 前，必须同时满足：

1. **验证命令阶梯**：
   - 改代码过程中：`npm test`
   - 提交前必跑：`npm run check`（本地与 Linux CI 口径一致，必须 0 fail）
   - 改动逻辑模块 / 新增测试时加跑：`npm run test:full`（确认不触碰覆盖率棘轮红线）
2. **测试跨平台与隔离纪律（防 Windows 绿、Linux CI 红）**：
   - 使用 `node:test` 的 `test()` + `assert/strict`，每个用例独立，临时目录放在 `os.tmpdir()` 并在 `test.after()` 清理，环境变量与全局属性在 `finally` 还原。
   - 路径 fixture 一律用正斜杠（`/`）；涉及 `process.platform === "win32"` 分支的用例显式伪造平台并还原。
   - 涉及宿主探测 / shim / `applyPatchesAllHosts` 的测试，必须隔离 `DSH_BASE`、`DSH_HOME`、`PATH`、`APPDATA`、`LOCALAPPDATA`、`npm_config_prefix`，防止误伤本机真宿主或开发依赖。
3. **干净工作区**：
   - `git status` 只包含本次意图的源码、测试与必要基线；严禁提交 `.tmp-*`、`*.tgz`、`*.bak` 或 `lib/default-prompt-inject.md`。
   - 保持小步、可 `git revert` 的原子提交。
