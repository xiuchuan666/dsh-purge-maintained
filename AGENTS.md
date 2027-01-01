# AGENTS.md

本仓库是 `dsh-purge` 的私有本机维护副本（Node.js >= 24，零第三方依赖，默认分支 `main`）。
**工程规范已经代码化**：不再维护旧开发/维护手册与手工测试地图。
开工先跑 `npm run platform:rules`，流程见 `npm run platform -- playbook`。

## 入口命令（测试平台）

- `npm run platform:rules` — 可执行工程规则（零依赖、冻结大文件、无新增环、出口边界、文档白名单、补丁策略、契约/闸表同步、事故守门）
- `npm run platform:test` — 隔离运行器跑全部 `test-*.mjs`（每文件独立 TMP/HOME/DSH_*；支持 `--jobs` `--retries` `--no-isolate`）
- `npm run platform:catalog` — 能力域 → 测试文件的实时目录（替代旧手工测试地图）
- `npm run platform:docs` — 文档审计（死链/白名单/体积/过期快照；`scripts/doc-audit.mjs`）
- `npm run platform -- playbook <feature|patch|prompt|ui|host-upgrade|release|install|docs>` — 开发/发版/安装步骤
- `npm run platform -- doctor` — 环境与临时产物诊断
- `npm run oneclick -- install|uninstall|doctor|backups|restore` — 一键安装/卸载引擎；日常安装插件走根目录一键脚本（**首要入口**）
- `npm run check` — 全门禁（syntax/metadata/eol/client/gates/platform rules/test）
- `npm run test:full` — 覆盖率棘轮全量验证；覆盖率数字抖动时用 `npm run test:full:stable`（串行 `--test-concurrency=1`）

## 硬性红线（由 `platform:rules` 强制）

1. **零第三方依赖**：不运行 `npm install <pkg>`；运行源码只允许 `node:` / 相对路径 / 宿主提供模块。
2. **冻结大文件（只修不增）**：`lib/core.js`、`lib/desktop.js`、`lib/redteam/store-core.js`、`client.js` 受行数/字节预算锁定；新能力拆独立小模块（`lib/<feature>.js`），重依赖通过 `deps` 注入。
3. **不新增循环依赖**：`lib/**` 只允许已知历史环；新模块不得反向依赖 `lib/index.js`。
4. **不改公开导出面**：不要随意给 `lib/core.js` 加 `export`（`scripts/test-patch-registry.mjs` 锁死）。
5. **不手改生成产物**：`client.js` 的 DRILL 区间只由 `npm run build:client` 生成；`lib/asset-table.js` 只由 `npm run embed-prompt` 生成。
6. **不重排 `ALL_PATCHES`**：新补丁/新 replacement 只追加末尾；同步契约/闸表与测试。
7. **不跳过门禁**：`check-eol --update` 只登记有意新增/删除的文本文件；`npm run test:baseline` 只锁上升后的覆盖率，不得吞下跌。
8. **私有离线边界**：`lib/update.js` 保持 `ONLINE_UPDATES_ENABLED = false`；不提交凭据/Token、`.tmp-*`、`*.tgz`、`*.bak`、`lib/default-prompt-inject.md`。
9. **任务收尾必须清场**：验证产物统一 `.tmp-` 前缀，收尾运行 `npm run clean`，再查 `git status` 与 `.tmp-*`。

## 常用扩展点速查

- 装配入口与配置项：`lib/index.js`（`DEFAULTS` / `BOOLEAN_CONFIG_KEYS`；README 配置表由 `docs.readme-config-sync` 强制同步）
- 聊天命令：`lib/commands.js`（每条命令必须有备用名）
- 模型工具：`lib/tools.js`（`parameters` 必须设 `additionalProperties: false`）
- HTTP 路由：`lib/routes.js`（exact）、`lib/http-routes.js`（prefix）
- 宿主补丁：`lib/patches/*.mjs`（用 `scripts/new-patch.mjs` 推导最小唯一锚点）
- 演练台工具与 UI：`lib/redteam/tool-specs-*.js`、`lib/redteam/client.js`
- 回归测试：`scripts/test-<主题>.mjs`（自动被 `npm test` 与平台目录发现）
- 隔离工具：`scripts/platform/sandbox.mjs`（`makeSandbox` / `withEnv` / `withPlatform`）；运行器 `scripts/platform/isolated-runner.mjs`
- 一键安装/卸载（**插件安装的首要入口**）：`scripts/oneclick.mjs`（install / uninstall / doctor / backups / restore）；薄壳 `install.ps1` / `install.sh` / `uninstall.ps1` / `uninstall.sh` / `一键安装.bat` / `一键卸载.bat`；回滚点在 `$DSH_HOME/plugin-backups/dsh-purge/`。改源码后直接重跑一键安装（引擎会自动 `npm pack` 当前本地源码，不需要手动打包）；改安装逻辑同步薄壳与 `scripts/test-oneclick-install.mjs`，规则 `docs.oneclick-primary` 守门。

## 行尾（EOL）

`.gitattributes` 为 `* -text`，严禁改行尾策略。新增/删除文件后执行 `git add`，再 `node scripts/check-eol.mjs --update` 同步基线：

- 根目录文件、`lib/`、`lib/redteam/`、`presets/redteam/`、`skills/redteam/` → **CRLF**
- `lib/patches/`、`scripts/`（含全部 `test-*.mjs`）、`docs/` → **LF**

## 跨平台与隔离（CI 在 Linux）

- 路径字面量一律用正斜杠 `/`；涉及 `process.platform === "win32"` 分支的用例显式伪造平台并在 `finally` 还原（`withPlatform`）。
- 涉及宿主探测 / shim / `applyPatchesAllHosts` 的测试隔离 `DSH_BASE`、`DSH_HOME`、`PATH`、`APPDATA`、`LOCALAPPDATA`、`npm_config_prefix`；用 `makeSandbox` 或 `withEnv`。
- 临时目录放 `os.tmpdir()` 并在清理；新测试不得使用 `.only`；测试文件保持 LF。
- 交付前必跑：`npm run check`，改运行时逻辑/新增测试再加 `npm run test:full`，改 `lib/redteam/client.js` 先跑 `npm run build:client`。
- 安装插件到本机**首选一键安装**：`一键安装.bat`（Windows）/ `./install.sh -a`（macOS/Linux）→ `scripts/oneclick.mjs`；`npm run profile:install` 是底层事务引擎，`npm run host:install` 只管宿主换树，都不是日常安装入口。不要手工拷贝 `node_modules/dsh-purge` 或直接 `taskkill` 宿主。
