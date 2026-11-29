# AGENTS.md

本仓库是 `dsh-purge` 的私有本机维护副本（Node.js >= 24，零第三方依赖，默认分支 `main`）。

**开始修改或新增功能前，先阅读 [GOVERNANCE.md](GOVERNANCE.md)**；涉及宿主换树或 profile 安装时，先阅读 [docs/install-process.md](docs/install-process.md)。

## 硬性红线（绝不可违反）

1. **零第三方依赖**：不要运行 `npm install <pkg>` 添加外部运行时或开发依赖。
2. **冻结大文件（只修不增）**：不要把新功能塞进 `lib/core.js`、`lib/desktop.js`、`lib/redteam/store-core.js` 或 `client.js` 主体；新能力必须拆成独立小模块（如 `lib/<feature>.js`），通过 `deps` 注入重依赖，再挂接到扩展点。
3. **禁止新增循环依赖**：新增模块不得形成新的循环 import，不得反向依赖 `lib/index.js`。
4. **不要随意给 `lib/core.js` 加 `export`**：公开导出面被 `scripts/test-patch-registry.mjs` 的 `EXPORT_EXTRA` 锁死，确需导出测试判定时必须同步登记。
5. **不要手改生成产物**：
   - 改演练台前端：只改 `lib/redteam/client.js`，然后运行 `npm run build:client`（严禁手改 `client.js` 中 `DRILL` 标记之间内容）。
   - 改默认提示词槽：运行 `npm run embed-prompt` 生成 `lib/asset-table.js`（严禁手改 `SLOT_ROWS`）。
6. **不要重排 `ALL_PATCHES`**：新补丁或新 replacement 只能追加在末尾，并同步 `scripts/test-patch-registry.mjs`、`docs/patch-gates.json`、`docs/patch-contracts.json`。
7. **不要用 `--update` 掩盖失败**：`check-eol.mjs --update` 只用于登记有意新增的文本文件；`npm run test:baseline` 只用于锁高覆盖率，不得用来吞掉下跌。
8. **不要提交私有/临时产物**：严禁把 `.tmp-*`、`*.tgz`、`*.bak`、`lib/default-prompt-inject.md` 提交进 git；不要开启在线更新（保持 `ONLINE_UPDATES_ENABLED = false`）。
9. **任务收尾必须清场**：验证产物用 `.tmp-` 前缀（含一次性脚本 `scripts/tmp-*.mjs`），结论入档后产物即弃——收尾时跑 `npm run clean`（`scripts/clean-tmp.mjs`），并 `git status` + `ls .tmp-*` 双查，脏则当场清。小步跑测试本身是对的（防回归），错的是跑完不删（见 `docs/doc-governance.md` 事故档案 A2）。

## 常用扩展点速查

- 装配入口与配置项：`lib/index.js`（`DEFAULTS` / `BOOLEAN_CONFIG_KEYS`）
- 聊天命令：`lib/commands.js`（每条命令必须有备用名）
- 模型工具：`lib/tools.js`（`parameters` 必须设 `additionalProperties: false`）
- HTTP 路由：`lib/routes.js`（exact）、`lib/http-routes.js`（prefix）
- 宿主补丁：`lib/patches/*.mjs`（先用 `scripts/new-patch.mjs` 推导最小唯一锚点）
- 演练台工具与 UI：`lib/redteam/tool-specs-*.js`、`lib/redteam/client.js`
- 回归测试：`scripts/test-<主题>.mjs`（自动被 `npm test` 发现）

## 行尾（EOL）速查

`.gitattributes` 为 `* -text`，严禁改行尾策略。新增文件必须匹配目录多数派，并在 `git add` 后执行 `node scripts/check-eol.mjs --update`：

- 根目录文件、`lib/`、`lib/redteam/`、`presets/redteam/`、`skills/redteam/` → **CRLF**
- `lib/patches/`、`scripts/`（含全部 `test-*.mjs`）、`docs/` → **LF**

## 跨平台测试与验收（CI 运行在 Linux）

- 测试路径字面量一律用正斜杠 `/`；测试 `win32` 专属分支时显式伪造 `process.platform` 并在 `finally` 还原。
- 涉及宿主探测 / shim / `applyPatchesAllHosts` 的测试，必须隔离 `DSH_BASE`、`DSH_HOME`、`PATH`、`APPDATA`、`LOCALAPPDATA`、`npm_config_prefix`。
- **交付前必跑**：
  - `npm run check`（必须 0 fail）
  - 改了 `lib/redteam/client.js` 时先跑 `npm run build:client`
  - 改了运行时逻辑或新增测试时加跑 `npm run test:full` 确认覆盖率棘轮不降
  - 安装到本机 DSH 时只走 `npm run profile:install` + `npm run store:repair`，不要手工拷贝 `node_modules/dsh-purge`
