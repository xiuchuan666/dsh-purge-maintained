// Past incidents turned into executable guards. Each rule names the historical
// failure mode so a regression points straight at the lesson instead of a doc.
import { exists, readText } from '../common.mjs';
import { defineRule } from '../rules-engine.mjs';

function requireAll(text, needles) {
  return needles.filter((n) => !text.includes(n));
}

export const incidentRules = [
  defineRule({
    id: 'incidents.install-transaction',
    area: 'incidents',
    title: '安装只走事务入口：journal 状态机、回滚、健康检查、unpacked overlay 都在',
    replaces: ['docs/install-process.md', 'docs/doc-governance.md 事故 A：换树后 fatal'],
    run(ctx) {
      const hostInstall = readText(ctx.root, 'scripts/host-install.mjs', '');
      const profileInstall = readText(ctx.root, 'scripts/profile-install.mjs', '');
      const journal = readText(ctx.root, 'lib/host-install-journal.js', '');
      const integrity = readText(ctx.root, 'lib/host-integrity.js', '');
      const extract = readText(ctx.root, 'scripts/extract-asar.mjs', '');
      const problems = [];
      for (const [file, text, needles] of [
        ['scripts/host-install.mjs', hostInstall, ['--stop', '--rollback', 'beginInstall', 'finishInstall', 'failInstall', 'waitHealthy']],
        ['scripts/profile-install.mjs', profileInstall, ['--rollback', 'pendingJournal', 'applyInstall', 'rollbackInstall', 'startProcess']],
        ['lib/host-install-journal.js', journal, ['export function pendingJournal', 'export function beginInstall', 'export function failInstall', 'rolledBack']],
        ['lib/host-integrity.js', integrity, ['export function missingFromUnpacked', 'export function inspectAppDir']],
        ['scripts/extract-asar.mjs', extract, ['overlayAsarUnpacked', 'missingUnpackedFiles']],
      ]) {
        if (!text) problems.push(`${file} 缺失`);
        else for (const n of requireAll(text, needles)) problems.push(`${file} 缺关键实现/开关 ${n}`);
      }
      return { ok: problems.length === 0, detail: problems.join('; ') };
    },
  }),

  defineRule({
    id: 'incidents.self-update-detached',
    area: 'incidents',
    title: '自更新守护进程必须在宿主进程树之外（Win32_Process.Create / planGuard 闭环）',
    replaces: ['docs/doc-governance.md 事故 A1', 'MAINTENANCE.md 自更新事故'],
    run(ctx) {
      const lib = readText(ctx.root, 'lib/self-update.js', '');
      const cli = readText(ctx.root, 'scripts/self-update.mjs', '');
      const problems = [];
      for (const m of ['export function planGuard', 'export function buildGuardScript', 'export function verifyInstallResult']) {
        if (!lib.includes(m)) problems.push(`lib/self-update.js 缺 ${m}`);
      }
      if (!/Win32_Process\.Create/.test(lib) || !/Win32_Process\.Create/.test(cli)) {
        problems.push('自更新说明/实现必须保留 Win32_Process.Create 守护进程路径');
      }
      if (!/planGuard/.test(cli) || !/guard/i.test(cli)) problems.push('scripts/self-update.mjs 未接入 guard 计划');
      return { ok: problems.length === 0, detail: problems.join('; ') };
    },
  }),

  defineRule({
    id: 'incidents.coverage-ratchet',
    area: 'incidents',
    title: '覆盖率棘轮入口/基线/全量编排仍接通（lib 覆盖率不静默失守）',
    replaces: ['MAINTENANCE.md 覆盖率与环境容差'],
    run(ctx) {
      const suite = readText(ctx.root, 'scripts/coverage-suite.mjs', '');
      const baseline = readText(ctx.root, 'scripts/check-coverage-baseline.mjs', '');
      const lib = readText(ctx.root, 'scripts/coverage-baseline-lib.mjs', '');
      const problems = [];
      if (!exists(ctx.root, 'docs/test-baseline.json')) problems.push('docs/test-baseline.json 缺失');
      for (const n of ['--experimental-test-coverage', '--test-concurrency=1', 'check-coverage-baseline.mjs']) if (!suite.includes(n)) problems.push(`coverage-suite 缺 ${n}`);
      for (const n of ['--update', 'docs', 'test-baseline.json']) if (!baseline.includes(n)) problems.push(`check-coverage-baseline 缺 ${n}`);
      for (const n of ['export function diffBaseline', 'export function parseLcov', 'export function renderReport', 'ENV_TOLERANCE']) {
        if (!lib.includes(n)) problems.push(`coverage-baseline-lib 缺 ${n}`);
      }
      return { ok: problems.length === 0, detail: problems.join('; ') };
    },
  }),

  defineRule({
    id: 'incidents.temp-cleanup',
    area: 'incidents',
    title: '临时产物清场实现与 .gitignore/.tmp 规范在位（事故 A2）',
    replaces: ['docs/doc-governance.md 事故 A2', 'MAINTENANCE.md 临时产物堆积'],
    run(ctx) {
      const clean = readText(ctx.root, 'scripts/clean-tmp.mjs', '');
      const ignore = readText(ctx.root, '.gitignore', '');
      const problems = [];
      if (!clean) problems.push('scripts/clean-tmp.mjs 缺失');
      for (const n of ['.tmp-*', 'scripts/tmp-*.mjs', '*.log', '--dry']) {
        if (!clean.includes(n)) problems.push(`clean-tmp.mjs 缺 ${n}`);
      }
      if (!ignore.includes('.tmp-*')) problems.push('.gitignore 缺 .tmp-*');
      if (!ignore.includes('*.tgz')) problems.push('.gitignore 缺 *.tgz');
      return { ok: problems.length === 0, detail: problems.join('; ') };
    },
  }),
];
