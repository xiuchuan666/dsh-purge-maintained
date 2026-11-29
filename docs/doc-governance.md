# 文档治理规则（doc-governance）

> 本文件定义本仓库文档的**生老病死**规则：什么文档允许存在、多久必须维护一次、何时删除。配套的自杀式自更新事故记录在末尾「事故档案」。

## 一、文档分层与唯一职责

| 层 | 文档 | 职责 | 更新触发 |
|---|---|---|---|
| 入口 | `README.md` | 使用者视角：安装、命令、配置 | 用户可见行为或版本变更时 |
| 规范 | `GOVERNANCE.md` | 开发者总规范：红线、配方、门禁 | 工程约定变更时（≤300 行硬顶） |
| 代理 | `AGENTS.md` | AI 代理薄入口：红线速查 + 索引 | GOVERNANCE 变更时同步 |
| 索引 | `docs/test-map.md` | 测试地图：能力→测试行 | 新增测试或能力时追加对应行 |
| 变更 | `release-notes.md` | 每版一条：改了什么、为什么 | 每次发版，**必写** |
| 归档 | `MAINTENANCE.md` | 历史排坑（2026-11-12 停更） | **不再更新**，只读 |
| 变体 | `docs/prompt-inject-v*.md` | 提示词实验变体 + 评测基线 | `prompt-variants.mjs --check` 守护 |
| 本规则 | `docs/doc-governance.md` | 文档生老病死规则 | 治理规则变更时 |

**一票否决**：同一事实只允许一个活文档承载。发现两处记载同一规则，合并到职责表指定位置，另一处改指针。

## 二、定期维护节奏

- **每次发版**：`release-notes.md` 必写；`README.md` 版本号与安装命令同步；`docs/test-map.md` 若新增测试则追加行。
- **每次宿主升级**：`docs/install-process.md` 若流程变则同步；`docs/host-baseline.json` 自动重生成。
- **每 5 个版本号（约每周）**：跑一遍 `node scripts/doc-audit.mjs`（下述），清理死链与过期引用。
- **每季度（或 30+ 版本）**：全面文档治理一次——本节规则即本次（2026-11-29）治理的产物。

## 三、过期判定标准（满足任一即删/归档）

1. **版本快照类**：标题或正文锚定旧版本号（如 `project-report-1.1.96.md`），落后当前版本 ≥5 个版本号且无历史唯一数据 → **删**。历史结论有价值的一句并入 test-map 或 release-notes 后删文件。
2. **预演/实验记录类**：事件已终结且结论已并入主文档（如 `rehearsal-0.2.2-rc.3.md` 预演的 rc.5 已上线）→ **删**，结论以一句话留在引用处。
3. **被替代的规范**：内容全部被新文档覆盖（MAINTENANCE → GOVERNANCE）→ 标归档声明，不删。
4. **死链**：任何文档引用不存在的文件 → 立即修或删引用。
5. **孤儿**：无任何文档/代码引用，且内容 90 天未触碰 → 重审，无职责表位置即删。

## 四、删除流程（不可回跳）

1. `grep -rn "<文件名>" --include="*.md" --include="*.mjs" --include="*.js" --include="*.json"` 找全部引用；
2. 有引用先改引用处（结论一句话内联，不留死链）；
3. `git rm` 删除；
4. `node scripts/check-eol.mjs --update`（eol-baseline 同步移除该文件）；
5. `npm run check` 0 fail；
6. commit 信息注明删除依据（命中上述第几条标准）。

## 五、体积红线（防无限膨胀）

- 单文档 ≤500 行：超出即拆分或归档（test-map.md 例外，但每次追加必须对应真实新增的测试）。
- 变体文件保留全部 v1–v7：评测基线需要（`prompt-variants-report.md` 引用）。
- 事故档案（本文件末尾）：每起事故一个 `## A<n>` 小节，只记「现象/根因/解法/落点」四项，不写过程。

## 六、doc-audit 脚本职责（待实现项）

`node scripts/doc-audit.mjs` 应当（实现前先手工执行）：
1. 扫全部 md 的相对链接，报死链；
2. 对每个文档按第三节标准打「过期」标签；
3. 输出「引用计数 < 1 的孤儿文档」清单。

---

## 事故档案

### A1 自杀式自更新（2026-11-29，1.1.104 安装）

- **现象**：DSH 会话内执行 `taskkill /IM "DeepSeek Harness.exe" /F` 杀宿主时，本会话进程树一起死（本 agent 就跑在 DSH 里），安装命令从未执行，对话显示「DSH 进程在本轮完成前退出」。
- **根因**：插件更新目标是宿主自身；宿主进程树包含正在执行更新的 agent 会话。`profile-install.mjs --apply` 检测到宿主在跑会拒装（提示先退出或 `--force`），但前置的 taskkill 把 agent 也杀了，更新链断在第一步。
- **解法**：更新链写进独立 cmd 脚本 `update-104.cmd`（杀宿主 → timeout 等待 → `profile-install --apply --force` → 安装器自动重启宿主），用 `Win32_Process.Create`（CIM/WMI）拉起——其父进程是系统服务而非 DSH 进程树，宿主死亡不影响脚本继续执行。日志 `%TEMP%\dsh-update-104.log` 记录全程。
- **落点**：每次需要杀宿主的自更新，一律走「独立 cmd 脚本 + Win32_Process.Create 拉起」模式，不再在会话内直接 taskkill 宿主。模板：`C:\Users\Administrator\.dsh\dsh-purge\update-104.cmd`。

### A2 临时验证产物堆积（2026-11-29，全仓清场）

- **现象**：工作区根目录积累 88 个 `.tmp-*` 文件 + 10 个 `.tmp-` 目录共 952M（含 `.tmp-tree/` rc 预演装树 926M、`.tmp-check-*.log` 六份近 400K 的 check 输出、`.tmp-split/` 拆分验证时期 12 个 probe 脚本）。git 仓库全程干净（`.gitignore` 的 `.tmp-*` 规则挡住了提交），但磁盘被占满、目录视觉混乱。
- **根因**：防线只挡 git 不挡磁盘。AI 工作模式是「改一处 → 跑一次验证 → 结论入档 → 走人」，中间没有「清场」动作；`.tmp-` 前缀本身声明了临时性，但没有任何机制执行删除。AGENTS.md 旧规则只说「不要提交」，没说「跑完要删」。
- **解法**：三层落地——(1) 立即清场 `rm -rf .tmp-*` 回收 952M；(2) `npm run clean`（`scripts/clean-tmp.mjs`）机械执行清场：根目录 `.tmp-*`、`scripts/tmp-*.mjs`、孤儿 `*.log`，支持 `--dry`；(3) AGENTS.md 新增第 9 条硬性红线「任务收尾必须清场」：验证产物统一 `.tmp-` 前缀，收尾跑 `npm run clean` + `git status`/`ls .tmp-*` 双查。
- **落点**：小步验证本身是对的（防回归），错的是跑完不删。会话收尾把 `npm run clean` 当成和 `npm run check` 同级别的既定步骤；有复用价值的临时测试按 `scripts/tmp-*.mjs → 稳定后转正 test-*.mjs` 晋升（转正后改名，纳入 `npm test` 自动发现与 test-map 索引）。
