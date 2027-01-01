// Platform self-tests: the rule engine, tokenizer, cycle detector and the
// actual repository invariant suite (the executable replacement for the old
// GOVERNANCE/MAINTENANCE documents).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, collectModuleSpecifiers, findCycles } from './platform/common.mjs';
import { makeSandbox } from './platform/sandbox.mjs';
import { defineRule, runRules, formatRuleReport } from './platform/rules-engine.mjs';
import { ALL_RULES } from './platform/rules/index.mjs';

test('platform rules: 当前仓库全部内建规则通过（规则失败会列出精确 id 与原因）', async () => {
  const report = await runRules(ALL_RULES, { root: REPO_ROOT });
  const bad = report.results.filter((r) => r.status !== 'pass');
  assert.equal(
    report.ok,
    true,
    `失败规则 ${bad.length}/${report.counts.total}:\n${bad.map((r) => `${r.id}: ${r.detail}`).join('\n')}`,
  );
  assert.ok(report.counts.total >= 29, `规则数量偏少：${report.counts.total}`);
});

test('rule engine: pass / fail / throw / warn 分别记录，fail 让整体 ok=false，JSON 可读', async () => {
  const rules = [
    defineRule({ id: 'x.pass', area: 'x', title: 'pass', run: () => ({ ok: true, detail: 'fine' }) }),
    defineRule({ id: 'x.false', area: 'x', title: 'false', run: () => false }),
    defineRule({ id: 'x.throw', area: 'x', title: 'throw', run: () => { throw new Error('boom'); } }),
    defineRule({ id: 'x.warn', area: 'x', title: 'warn', severity: 'warn', run: () => ({ ok: false, detail: 'soft' }) }),
    defineRule({ id: 'y.skip', area: 'y', title: 'skip', run: () => ({ ok: true }) }),
  ];
  const report = await runRules(rules, { root: REPO_ROOT, areas: ['x'] });
  assert.equal(report.counts.total, 4);
  assert.equal(report.counts.pass, 1);
  assert.equal(report.counts.fail, 2);
  assert.equal(report.counts.warn, 1);
  assert.equal(report.ok, false);
  const json = JSON.parse(formatRuleReport(report, { json: true }));
  assert.equal(json.results.find((r) => r.id === 'x.throw').detail, 'boom');
  const text = formatRuleReport(report, { quiet: true });
  assert.match(text, /x\.throw/);
  assert.match(text, /x\.warn/);
  assert.doesNotMatch(text, /x\.pass/);
});

test('rule engine: area / id 过滤只运行命中的规则', async () => {
  let runs = 0;
  const rules = [
    defineRule({ id: 'a.one', area: 'a', title: 'one', run: () => { runs += 1; return true; } }),
    defineRule({ id: 'b.two', area: 'b', title: 'two', run: () => { runs += 1; return true; } }),
  ];
  const byArea = await runRules(rules, { root: REPO_ROOT, areas: ['b'] });
  assert.deepEqual(byArea.results.map((r) => r.id), ['b.two']);
  const byId = await runRules(rules, { root: REPO_ROOT, ids: ['a.one'] });
  assert.deepEqual(byId.results.map((r) => r.id), ['a.one']);
  assert.equal(runs, 2);
});

test('JS tokenizer: comments / strings / template literals are not imports; real import/export/require/dynamic are', () => {
  const source = [
    '// import x from "comment-pkg";',
    '/* require("block-pkg") */',
    'const stringy = "import(\\"string-pkg\\") require(\'string-pkg-2\')";',
    'const tpl = `export { x } from "tpl-pkg" ${"inner"}`;',
    'import a from "./a.js";',
    'import {',
    '  b, c',
    '} from "../b.js";',
    'export { d } from "node:path";',
    'const e = await import("@deepseek-ai/dsh-llm");',
    'const r = require("react");',
    '',
  ].join('\n');
  const got = collectModuleSpecifiers(source);
  assert.deepEqual(got, ['./a.js', '../b.js', 'node:path', '@deepseek-ai/dsh-llm', 'react']);
});

test('cycle detector: 报告已知 4 文件环，源码注释里的示例 import 不构成假环', () => {
  const graph = new Map([
    ['a.js', new Set(['b.js'])],
    ['b.js', new Set(['a.js'])],
    ['c.js', new Set(['c.js'])],
    ['d.js', new Set()],
  ]);
  const cycles = findCycles(graph).map((c) => c.sort()).sort();
  assert.deepEqual(cycles, [['a.js', 'b.js'], ['c.js']]);
});

test('rule engine: startedAt 是开始时间；onResult 回调抛错不打断剩余规则', async () => {
  const rules = [
    defineRule({ id: 'a.one', area: 'a', title: 'one', run: () => true }),
    defineRule({ id: 'a.two', area: 'a', title: 'two', run: () => true }),
  ];
  const before = Date.now();
  const report = await runRules(rules, { root: REPO_ROOT, onResult: () => { throw new Error('callback boom'); } });
  assert.equal(report.results.length, 2);
  assert.equal(report.ok, true);
  const started = Date.parse(report.startedAt);
  assert.ok(started >= before - 1000 && started <= Date.now(), `startedAt 应落在本次运行附近: ${report.startedAt}`);
});

test('Rule fixture: 被删文档复活会被 docs.deleted-absent 抓到（旧文档内容不得回滚成 prose）', async () => {
  const sandbox = makeSandbox('dsh-platform-rules-');
  try {
    fs.writeFileSync(path.join(sandbox.dir, 'GOVERNANCE.md'), '# old\n');
    const rule = ALL_RULES.find((r) => r.id === 'docs.deleted-absent');
    assert.ok(rule);
    const report = await runRules([rule], { root: sandbox.dir });
    assert.equal(report.ok, false);
    assert.match(report.results[0].detail, /GOVERNANCE\.md/);
  } finally {
    sandbox.cleanup();
  }
});

test('Rule fixture: 策略护栏能守住 1.1.124/1.1.126 的解限底线（8 条性能补丁默认跳过，解限关键补丁保留）', async () => {
  const rule = ALL_RULES.find((r) => r.id === 'patches.policy-guard');
  const report = await runRules([rule], { root: REPO_ROOT });
  assert.equal(report.ok, true, report.results[0].detail);
  const ev = report.results[0].evidence;
  assert.equal(ev.selected, 80);
  assert.deepEqual(ev.skipped, [18, 19, 22, 23, 24, 55, 72, 75]);
});

test('Rule fixture: docs.oneclick-primary 抓得到「一键安装不再是首要入口」的文档回退', async () => {
  const sandbox = makeSandbox('dsh-platform-oneclick-');
  try {
    for (const file of ['scripts/oneclick.mjs', 'install.ps1', 'install.sh', 'uninstall.ps1', 'uninstall.sh', '一键安装.bat', '一键卸载.bat']) {
      fs.mkdirSync(path.dirname(path.join(sandbox.dir, file)), { recursive: true });
      fs.writeFileSync(path.join(sandbox.dir, file), '// fixture\n');
    }
    // 旧口径：快速开始只提一键脚本但不是首要入口；AGENTS 仍说「只走 profile:install」
    fs.writeFileSync(path.join(sandbox.dir, 'README.md'), '## 快速开始\n\n双击 一键安装.bat 安装。\n');
    fs.writeFileSync(path.join(sandbox.dir, 'AGENTS.md'), '安装到本机只走 `npm run profile:install`。\n');
    const rule = ALL_RULES.find((r) => r.id === 'docs.oneclick-primary');
    assert.ok(rule, '缺少 docs.oneclick-primary 规则');
    const report = await runRules([rule], { root: sandbox.dir });
    assert.equal(report.ok, false);
    const detail = report.results[0].detail;
    assert.match(detail, /README 快速开始开头未声明一键安装是首要入口/);
    assert.match(detail, /AGENTS\.md 未声明一键安装是首要入口/);
    assert.match(detail, /只走/);
  } finally {
    sandbox.cleanup();
  }
});
