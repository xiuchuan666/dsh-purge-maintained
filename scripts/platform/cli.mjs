#!/usr/bin/env node
// dsh-purge dedicated test platform CLI.
// Commands:
//   rules [--area a,b] [--id id,...] [--json] [--quiet]   executable governance/docs/patch/test invariants
//   catalog [--json]                                       machine-generated test map (capability -> tests)
//   docs [--json]                                          doc-audit (dead links, deleted docs, budgets)
//   test [--area a,b] [--jobs N] [--retries N] [--no-isolate] [--json] [files...]
//   playbook [id]                                          development/operations playbooks as code
//   doctor [--json]                                        environment / hygiene diagnosis
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, exists, readJson, runCommand } from './common.mjs';
import { runRules, formatRuleReport } from './rules-engine.mjs';
import { ALL_RULES, RULE_AREAS } from './rules/index.mjs';
import { buildCatalog, formatCatalog, areaForTest, discoverTestFiles, AREAS } from './catalog.mjs';
import { auditDocs } from './docs-audit.mjs';
import { PLAYBOOKS, playbooksText } from './playbooks.mjs';
import { runTests, formatTestRun } from './isolated-runner.mjs';
import { PLATFORM_SCHEMA } from './constraints.mjs';

// Boolean flags never consume the following positional token: `test --quiet file.mjs`
// must keep file.mjs in options._ instead of turning options.quiet into the filename.
const BOOLEAN_FLAGS = new Set(['json', 'quiet', 'no-isolate', 'help', 'h']);
const FALSEY = /^(?:false|0|no|off)$/i;

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const eq = a.indexOf('=');
    let key; let value;
    if (eq >= 0) {
      key = a.slice(2, eq);
      value = a.slice(eq + 1);
      if (BOOLEAN_FLAGS.has(key)) value = !FALSEY.test(value.trim());
    } else {
      key = a.slice(2);
      if (BOOLEAN_FLAGS.has(key)) value = true;
      else {
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) { value = next; i += 1; } else value = true;
      }
    }
    out[key] = value;
  }
  return out;
}

const csv = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean);

function resolveRoot(options) {
  return options.root && options.root !== true ? path.resolve(String(options.root)) : REPO_ROOT;
}

function printHelp() {
  return [
    'dsh-purge test platform',
    '  node scripts/platform/cli.mjs rules [--area a,b] [--id id,...] [--json] [--quiet]',
    '  node scripts/platform/cli.mjs catalog [--json]',
    '  node scripts/platform/cli.mjs docs [--json]',
    '  node scripts/platform/cli.mjs test [--area a,b] [--jobs N] [--retries N] [--timeout ms] [--no-isolate] [--json] [--quiet] [files...]',
    '  node scripts/platform/cli.mjs playbook [id]   # ' + PLAYBOOKS.map((p) => p.id).join(' | '),
    '  node scripts/platform/cli.mjs doctor [--json]',
    '  rule areas: ' + RULE_AREAS.join(', '),
  ].join('\n');
}

async function cmdRules(options) {
  const root = resolveRoot(options);
  const areas = csv(options.area);
  const ids = csv(options.id);
  const badAreas = areas.filter((a) => !RULE_AREAS.includes(a));
  const badIds = ids.filter((id) => !ALL_RULES.some((r) => r.id === id));
  if (badAreas.length || badIds.length) {
    const parts = [];
    if (badAreas.length) parts.push(`未知 rule area: ${badAreas.join(', ')}（可选: ${RULE_AREAS.join(', ')}）`);
    if (badIds.length) parts.push(`未知 rule id: ${badIds.join(', ')}`);
    console.error(`[platform:rules] ${parts.join('；')}`);
    return 2;
  }
  const report = await runRules(ALL_RULES, { root, areas, ids });
  // Attach the path/command hints without polluting rule results.
  if (options.json) process.stdout.write(formatRuleReport(report, { json: true }) + '\n');
  else process.stdout.write(formatRuleReport(report, { quiet: options.quiet === true }) + '\n');
  return report.ok ? 0 : 1;
}

function cmdCatalog(options) {
  const root = resolveRoot(options);
  const catalog = buildCatalog(root);
  process.stdout.write(formatCatalog(catalog, { json: options.json === true }) + '\n');
  return 0;
}

function cmdDocs(options) {
  const root = resolveRoot(options);
  const report = auditDocs(root);
  if (options.json) {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } else {
    const t = report.totals;
    console.log(`[platform:docs] ${t.docs} markdown files (${t.living} living, ${t.exempt} exempt assets), ${t.lines} lines / ${Math.round(t.bytes / 1024)} KB`);
    for (const i of report.issues) console.log(`[${report.ok ? 'WARN' : 'FAIL'}] ${i.kind}: ${i.file} — ${i.detail}`);
    console.log(`[platform:docs] ${report.ok ? 'PASS' : `FAIL (${report.issues.length})`}`);
  }
  return report.ok ? 0 : 1;
}

async function cmdTest(options) {
  const root = resolveRoot(options);
  let files = null;
  if (options._.length) {
    files = options._.map((token) => {
      const clean = String(token).replaceAll('\\', '/');
      for (const cand of [clean, `scripts/${clean}`, `scripts/test-${clean}.mjs`]) {
        if (exists(root, cand)) return cand;
      }
      return clean;
    });
    const missing = files.filter((f) => !exists(root, f));
    if (missing.length) {
      console.error(`[platform:test] 找不到测试文件: ${missing.join(', ')}`);
      return 2;
    }
  }
  if (options.area) {
    const wanted = csv(options.area);
    const knownAreas = new Set(AREAS.map((a) => a.id));
    const unknownAreas = wanted.filter((a) => !knownAreas.has(a));
    if (unknownAreas.length) {
      console.error(`[platform:test] 未知 area: ${unknownAreas.join(', ')}（可选: ${[...knownAreas].join(', ')}）`);
      return 2;
    }
    const base = files || discoverTestFiles(root);
    const wantedSet = new Set(wanted);
    files = base.filter((f) => {
      const area = areaForTest(f);
      return area && wantedSet.has(area.id);
    });
  }
  if (Array.isArray(files) && files.length === 0) {
    console.error('[platform:test] 没有匹配的测试文件（检查 --area 或文件名）');
    return 2;
  }
  const result = await runTests({
    root,
    files,
    jobs: Number(options.jobs) || 4,
    retries: Math.max(0, Number(options.retries) || 0),
    timeoutMs: Number(options.timeout) || 120000,
    isolate: options['no-isolate'] !== true,
    onResult: options.json || options.quiet
      ? null
      : (r) => {
          const mark = r.status === 'passed' ? 'PASS' : r.status === 'flaky' ? 'FLAKY' : r.status === 'timeout' ? 'TIMEOUT' : 'FAIL';
          process.stdout.write(`[${mark}] ${r.file} (${r.durationMs}ms${r.attempts > 1 ? `, attempts=${r.attempts}` : ''})\n`);
          if (r.status !== 'passed' && r.output) process.stdout.write(r.output.slice(-6000).split(/\r?\n/).map((l) => `    ${l}`).join('\n') + '\n');
        },
  });
  if (options.json) process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  else if (options.quiet || !options._.length && !options.area) {
    const failed = result.results.filter((r) => r && r.status !== 'passed');
    if (!options.json && options.quiet) for (const r of failed) {
      process.stdout.write(`[${r.status.toUpperCase()}] ${r.file}\n`);
      if (r.output) process.stdout.write(r.output.slice(-6000).split(/\r?\n/).map((l) => `    ${l}`).join('\n') + '\n');
    }
  }
  if (!options.json) process.stdout.write(formatTestRun(result, { quiet: true }) + '\n');
  return result.ok ? 0 : 1;
}

function cmdPlaybook(options) {
  const id = options._[0] || '';
  if (!id) { process.stdout.write(playbooksText() + '\n'); return 0; }
  if (!PLAYBOOKS.some((p) => p.id === id)) { console.error(playbooksText(id)); return 2; }
  process.stdout.write(playbooksText(id) + '\n');
  return 0;
}

function cmdDoctor(options) {
  const root = resolveRoot(options);
  const checks = [];
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  checks.push({ id: 'node', ok: nodeMajor >= 24, level: nodeMajor >= 24 ? 'ok' : 'fail', detail: `node ${process.versions.node} (需要 >= 24)` });
  const git = runCommand('git', ['-C', root, 'rev-parse', '--is-inside-work-tree']);
  checks.push({ id: 'git', ok: git.status === 0, level: git.status === 0 ? 'ok' : 'warn', detail: git.status === 0 ? 'git 可用' : 'git 不可用（部分规则将降级）' });
  if (git.status === 0) {
    const st = runCommand('git', ['-C', root, 'status', '--porcelain']);
    const dirty = st.stdout.split(/\r?\n/).filter(Boolean).length;
    checks.push({ id: 'worktree', ok: true, level: dirty ? 'warn' : 'ok', detail: dirty ? `${dirty} 个未提交改动` : '工作区干净' });
  }
  let leftovers = [];
  try {
    leftovers = fs.readdirSync(root).filter((n) => /^(?:\.tmp-|.*\.log$|.*\.tgz$|.*\.bak$)/.test(n));
    const stmp = exists(root, 'scripts') ? fs.readdirSync(path.join(root, 'scripts')).filter((n) => /^tmp-.*\.mjs$/.test(n)) : [];
    leftovers.push(...stmp.map((n) => `scripts/${n}`));
  } catch { /* ignore */ }
  checks.push({ id: 'temp-artifacts', ok: leftovers.length === 0, level: leftovers.length ? 'warn' : 'ok', detail: leftovers.length ? `${leftovers.length} 个临时产物待 npm run clean：${leftovers.slice(0, 8).join(', ')}` : '无临时产物残留' });
  const filesToCheck = [
    'scripts/platform/cli.mjs', 'scripts/platform/common.mjs', 'scripts/platform/constraints.mjs',
    'scripts/platform/catalog.mjs', 'scripts/platform/sandbox.mjs', 'scripts/platform/rules-engine.mjs',
    'scripts/platform/rules/index.mjs', 'scripts/platform/rules/governance.mjs', 'scripts/platform/rules/docs.mjs',
    'scripts/platform/rules/patches.mjs', 'scripts/platform/rules/tests.mjs', 'scripts/platform/rules/incidents.mjs',
    'scripts/platform/isolated-runner.mjs', 'scripts/platform/docs-audit.mjs', 'scripts/platform/playbooks.mjs',
  ];
  const missing = filesToCheck.filter((f) => !exists(root, f));
  checks.push({ id: 'platform-files', ok: missing.length === 0, level: missing.length ? 'fail' : 'ok', detail: missing.length ? `缺失: ${missing.join(', ')}` : `${filesToCheck.length} 个平台模块齐全` });
  try {
    const cat = buildCatalog(root);
    checks.push({ id: 'catalog', ok: cat.totals.unclassified === 0, level: cat.totals.unclassified ? 'warn' : 'ok', detail: `${cat.totals.testFiles} tests / ${cat.totals.areas} areas` + (cat.totals.unclassified ? ` / ${cat.totals.unclassified} unclassified` : '') });
  } catch (error) {
    checks.push({ id: 'catalog', ok: false, level: 'fail', detail: String(error.message || error) });
  }
  let pkg = null;
  try { pkg = readJson(root, 'package.json'); } catch { /* ignore */ }
  if (pkg) checks.push({ id: 'version', ok: true, level: 'ok', detail: `${pkg.version} target=${pkg.dshTarget}` });
  const ok = checks.every((c) => c.level !== 'fail');
  const out = { schema: PLATFORM_SCHEMA, ok, checks, generatedAt: new Date().toISOString() };
  if (options.json) process.stdout.write(JSON.stringify(out, null, 2) + '\n');
  else {
    for (const c of checks) console.log(`[${c.level.toUpperCase()}] ${c.id}: ${c.detail}`);
    console.log(`[platform:doctor] ${ok ? 'OK' : 'FAIL'}`);
  }
  return ok ? 0 : 1;
}

async function main() {
  const argv = process.argv.slice(2);
  const command = argv[0] && !argv[0].startsWith('--') ? argv.shift() : 'rules';
  const options = parseArgs(argv);
  switch (command) {
    case 'rules': return cmdRules(options);
    case 'catalog': return cmdCatalog(options);
    case 'docs': return cmdDocs(options);
    case 'test': return cmdTest(options);
    case 'playbook': return cmdPlaybook(options);
    case 'doctor': return cmdDoctor(options);
    case 'help': case '--help': case '-h': process.stdout.write(printHelp() + '\n'); return 0;
    default: console.error(`unknown command: ${command}\n${printHelp()}`); return 2;
  }
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  main().then((code) => { process.exitCode = code; }).catch((error) => { console.error(error && error.stack ? error.stack : String(error)); process.exitCode = 2; });
}

export { main, parseArgs, BOOLEAN_FLAGS };
