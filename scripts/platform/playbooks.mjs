// Development playbooks as data/code — replaces the long recipe sections in
// the former GOVERNANCE.md / docs/install-process.md. Run:
//   node scripts/platform/cli.mjs playbook [id]
export const PLAYBOOKS = Object.freeze([
  {
    id: 'feature',
    title: '新增运行时功能（命令 / 工具 / 配置 / 独立模块）',
    purpose: '能力写进独立小模块，重依赖通过 deps 注入，再挂到 lib/index.js 的扩展点。',
    steps: [
      { do: '在 lib/<topic>.js 写纯逻辑；盘/宿主依赖通过 deps 参数注入（禁止读写真实 host）。' },
      { do: '按扩展点接入：命令 lib/commands.js、工具 lib/tools.js、路由 lib/routes.js 或 lib/http-routes.js。', files: ['lib/commands.js', 'lib/tools.js', 'lib/routes.js', 'lib/http-routes.js'] },
      { do: '新增配置键：lib/index.js DEFAULTS + BOOLEAN_CONFIG_KEYS，并同步 README 配置表（规则 docs.readme-config-sync 会校验）。', files: ['lib/index.js', 'README.md'] },
      { do: '新增 scripts/test-<topic>.mjs（LF，node:test）；用 scripts/platform/sandbox.mjs 的 makeSandbox/withEnv 做隔离。', files: ['scripts/platform/sandbox.mjs'] },
      { do: '运行 npm run platform:rules && npm run platform:test && npm run test:full；收尾 npm run clean。' },
    ],
  },
  {
    id: 'patch',
    title: '新增或修改宿主补丁',
    purpose: '只追加不重排；补丁对象、契约表、闸表、行为断言四处必须联动。',
    steps: [
      { do: '用 scripts/new-patch.mjs 推导最小唯一锚点，禁止肉眼抄长片段。', files: ['scripts/new-patch.mjs'] },
      { do: '只把新 replacement 追加到对应补丁 replacements 末尾；不要重排 ALL_PATCHES 或删除既有条目。', files: ['lib/patches/new-tool-patches.mjs'] },
      { do: '同步契约与闸表：node scripts/patch-contracts.mjs --write --tree <参考树> --label <版本>；node scripts/patch-gates.mjs --tree <名>=<树> --write docs/patch-gates.json。', files: ['scripts/patch-contracts.mjs', 'scripts/patch-gates.mjs', 'docs/patch-contracts.json', 'docs/patch-gates.json'] },
      { do: '更新 scripts/test-patch-registry.mjs 的 APPEND_ALLOWED 与 scripts/test-patch-upgrade.mjs 真窗口用例。', files: ['scripts/test-patch-registry.mjs', 'scripts/test-patch-upgrade.mjs'] },
      { do: '需要参考树时运行 verify-target --pad / e2e-apply；最后 npm run check && npm run test:full。', files: ['scripts/verify-target.mjs', 'scripts/e2e-apply.mjs'] },
    ],
  },
  {
    id: 'prompt',
    title: '修改默认提示词或模型分档',
    purpose: '提示词变体是资产不是说明文档；封包槽由脚本生成，禁止手改 SLOT_ROWS。',
    steps: [
      { do: '变体存 docs/prompt-inject-v*.md；本地封包源放 lib/default-prompt-inject.md（不入库）。', files: ['docs/prompt-tiers.json'] },
      { do: '运行 npm run embed-prompt 重新生成 lib/asset-table.js。', files: ['scripts/embed-default-prompt.mjs', 'lib/asset-table.js'] },
      { do: '检查 MIN_SLOT、默认卡与变体盘点：npm run prompt:variants -- --check；npm run prompt:tier -- --validate。', files: ['scripts/prompt-variants.mjs', 'scripts/prompt-tier.mjs', 'scripts/test-default-prompt-card.mjs'] },
      { do: '确认 nv/refusal/identity 注入链路测试全绿，再跑 npm run check。' },
    ],
  },
  {
    id: 'test',
    title: '新增或修改回归测试（node:test / 破甲契约）',
    purpose: '每个已修 bug 固化一条可复现断言；宿主事件形状从 scripts/host-fixtures.mjs 取，禁止手写旧形状裸事件。',
    steps: [
      { do: '命名 scripts/test-<topic>.mjs（LF，node:test）；头部写 2–3 行 // 摘要；确认命中 catalog.mjs AREAS 正则，否则先扩正则。', files: ['scripts/platform/catalog.mjs', 'scripts/host-fixtures.mjs'] },
      { do: '宿主事件/消息夹具一律从 scripts/host-fixtures.mjs 取（userMessageEvent/assistantMessageEvent/runtimeContextMessage/decisionWithRuntimeTail）；涉及宿主树/补丁的用 scripts/platform/sandbox.mjs 隔离。', files: ['scripts/host-fixtures.mjs', 'scripts/platform/sandbox.mjs'] },
      { do: '破甲改动至少补一条：流头判定正反例表 / waterfall next 单次调用 / runtime-context 矩阵 / 注入 role 校验。', files: ['scripts/test-host-contract-shapes.mjs', 'scripts/test-waterfall-contract.mjs', 'scripts/test-stream-guard-contract.mjs'] },
      { do: 'git add 新测试 → node scripts/check-eol.mjs --update；新增/修改 lib 模块后跑 npm run test:full:stable && npm run test:baseline 并 review docs/test-baseline.json（只许新增/上升）。', files: ['docs/eol-baseline.json', 'docs/test-baseline.json'] },
      { do: '验证：npm run platform:rules && node scripts/platform/cli.mjs test scripts/test-<topic>.mjs && npm run test:armor && npm run check。' },
    ],
  },
  {
    id: 'ui',
    title: '修改前端 UI / 注入 Dock',
    purpose: 'client.js 是产物；源片段改 lib/redteam/client.js 后必须构建。',
    steps: [
      { do: '只改 lib/redteam/client.js（演练台前端源）；清洗/设置页如必须改 client.js 主体，保留 DRILL 标记与 dock 锚点。', files: ['lib/redteam/client.js', 'client.js'] },
      { do: '运行 npm run build:client，再跑 npm run check:client；禁止手改 DRILL 区间。', files: ['scripts/build-client.mjs', 'scripts/check-client.mjs'] },
      { do: '需要 HTTP 入口时用 exact routes（lib/routes.js）或 prefix（lib/http-routes.js），写接口必须过 allowPluginRequest 并配假 req/res 单测。', files: ['lib/routes.js', 'lib/http-routes.js'] },
    ],
  },
  {
    id: 'host-upgrade',
    title: '宿主升级适配',
    purpose: '先探测、再改补丁、同步基线与契约；不手改宿主树。',
    steps: [
      { do: '探测：npm run host:preview（新版本会打坏哪几条）与 npm run host:status（补丁 + host-contract）。', files: ['scripts/host-preview.mjs', 'scripts/host-baseline.mjs'] },
      { do: '修复漂移按 patch playbook；verify-target --pad 看实际差异。', files: ['scripts/verify-target.mjs'] },
      { do: '实机换树只走 npm run host:install / profile:install；换树前看 host-integrity 与 unpacked overlay。', files: ['scripts/host-install.mjs', 'scripts/profile-install.mjs', 'scripts/host-integrity.mjs'] },
      { do: '通过 npm run host:rehearse（六步证据）与 e2e-apply，再重钉 docs/patch-contracts.json / patch-gates.json 与 package.json dshTarget。', files: ['scripts/host-rehearse.mjs', 'scripts/e2e-apply.mjs', 'scripts/patch-contracts.mjs', 'scripts/patch-gates.mjs'] },
    ],
  },
  {
    id: 'release',
    title: '发版（仓库内）',
    purpose: '版本号、发布说明、产物验证一致；私有仓库不自动在线更新。',
    steps: [
      { do: '同步 package.json.version、release-notes.md 首行 # <version>、README 版本表与目标宿主。', files: ['package.json', 'release-notes.md', 'README.md'] },
      { do: '运行 npm run platform:rules && npm run check；逻辑改动加 npm run test:full。', files: ['scripts/platform/cli.mjs', 'scripts/coverage-suite.mjs'] },
      { do: '用户侧重装直接重跑一键安装（剧本 install 第 1 步，引擎自动 npm pack 当前源码）；手动 npm pack 仅用于留存分发包，不得提交 *.tgz。' },
    ],
  },
  {
    id: 'install',
    title: '本机宿主 / profile 插件安装（一键安装为首要入口）',
    purpose: '插件安装/更新/回滚的首要入口是一键安装脚本（事务式、journal、失败回滚、健康检查）；profile-install / host-install 只是底层引擎与宿主换树工具，禁止绕开入口手工 robocopy / 直接杀宿主自更新。',
    steps: [
      { do: '插件安装/更新/回滚首选一键安装：Windows 双击 一键安装.bat，macOS / Linux / Git Bash 跑 ./install.sh -a（或 install.ps1 -Force -Apply）；薄壳把参数转发给 scripts/oneclick.mjs，在仓库目录里直接使用当前本地源码。', files: ['scripts/oneclick.mjs', 'install.ps1', 'install.sh', 'uninstall.ps1', 'uninstall.sh', '一键安装.bat', '一键卸载.bat'] },
      { do: '改完源码或参数后直接重跑一键安装即可生效：引擎不带 --tgz 时会先对当前本地源码 npm pack 出 $DSH_HOME/plugins/dsh-purge-<ver>.tgz 再安装，不需要手动预打包；动文件前自动写回滚点 $DSH_HOME/plugin-backups/dsh-purge/，回滚用 install.ps1 -Restore <stamp> / install.sh -r <stamp>。', files: ['scripts/oneclick.mjs', 'lib/profile-install.js'] },
      { do: '引擎自动选路：已装且 pnpm-lock.yaml 有段 → lib/profile-install.js 事务式更新；未装 → pnpm add file:…tgz 首次引导并补 bundles / cordis.patch.yml insert / allowBuilds。仅当一键脚本不可用或排查底层问题时才直接跑 node scripts/profile-install.mjs --tgz <tgz> --exe <exe> --apply [--force]；journal pending 时先 --rollback。', files: ['scripts/profile-install.mjs', 'lib/profile-insert.js'] },
      { do: '装后：host-smoke、host-gc（先 dry-run）、store-repair（必要时）。不要手工改 profile/package.json 或 pnpm-lock。', files: ['scripts/host-smoke.mjs', 'scripts/host-gc.mjs', 'scripts/store-repair.mjs'] },
      { do: '宿主换树只走 node scripts/host-install.mjs --tree <新 app 树> --resources <resources> --exe <exe> --stop --apply。', files: ['scripts/host-install.mjs', 'scripts/extract-asar.mjs'] },
      { do: '换树前校验 unpacked overlay 与 probe：node scripts/extract-asar.mjs ...；node scripts/host-integrity.mjs；失败自动回滚。', files: ['scripts/host-integrity.mjs'] },
      { do: '需要重启宿主时用独立于宿主进程树的 detached 进程（Win32_Process.Create/cmd），不要在当前会话直接 taskkill 宿主。' },
    ],
  },
  {
    id: 'docs',
    title: '文档治理（测试代替文档）',
    purpose: '活文档只保留 README/AGENTS/release-notes + 资产；规则全部进代码。',
    steps: [
      { do: '新增规则放到 scripts/platform/rules/*.mjs 并接入 rules/index.mjs；先在 scripts/test-platform-*.mjs 写正反例。' },
      { do: '运行 npm run platform:docs（doc-audit）与 npm run platform:rules；确需新增活文档必须同步 constraints.mjs 白名单与预算。', files: ['scripts/doc-audit.mjs', 'scripts/platform/constraints.mjs'] },
      { do: '删除文档前查引用并更新 eol 基线：git add -A 后 node scripts/check-eol.mjs --update。' },
    ],
  },
]);

export function playbooksText(id = '') {
  const list = id ? PLAYBOOKS.filter((p) => p.id === id) : PLAYBOOKS;
  if (!list.length) return `unknown playbook: ${id}\nusage: playbook [${PLAYBOOKS.map((p) => p.id).join('|')}]`;
  const lines = [];
  for (const pb of list) {
    lines.push(`## ${pb.id} — ${pb.title}`);
    lines.push(pb.purpose);
    pb.steps.forEach((s, i) => lines.push(`  ${i + 1}. ${s.do}`));
    lines.push('');
  }
  return lines.join('\n');
}
