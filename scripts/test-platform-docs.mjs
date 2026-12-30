// Docs-as-code tests: doc-audit primitives, README/config parser, and the
// actual living-docs state after migrating old documentation to rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  auditDocs, extractMarkdownLinks, isExternalLink, resolveMarkdownLink,
} from './platform/docs-audit.mjs';
import { parseReadmeConfigTable } from './platform/rules/docs.mjs';
import { makeSandbox } from './platform/sandbox.mjs';
import { REPO_ROOT, runCommand } from './platform/common.mjs';

test('docs: README 配置表解析布尔/数字/字符串/空串；缺节返回 foundSection=false', () => {
  const text = [
    '## 配置项',
    '',
    '| 键 | 默认 | 说明 |',
    '|---|---|---|',
    '| `enabled` | `true` | 总开关 |',
    '| `autoApplyOnStart` | `false` | 自动应用 |',
    '| `postPromptOrder` | `5100` | 顺序 |',
    '| `continueText` | `"继续"` | 指令 |',
    '| `postPrompt` | `""` | 尾段 |',
    '| `anchorMode` | `"auto"` | 模式 \\| `off` |',
    '',
    '## 其他',
    '| `ignored` | `1` | 不在配置节 |',
  ].join('\n');
  const parsed = parseReadmeConfigTable(text);
  assert.equal(parsed.foundSection, true);
  assert.deepEqual(parsed.rows.map((r) => [r.key, r.value]), [
    ['enabled', true],
    ['autoApplyOnStart', false],
    ['postPromptOrder', 5100],
    ['continueText', '继续'],
    ['postPrompt', ''],
    ['anchorMode', 'auto'],
  ]);
  assert.equal(parseReadmeConfigTable('# no section').foundSection, false);
});

test('docs: Markdown 链接抽取忽略代码围栏/行内代码；外部链接判定与相对路径解析正确', () => {
  const md = [
    '```md',
    '[fenced](bad.md)',
    '```',
    '[ok](docs/a.md#part) and ![img](assets/pic.png)',
    '`[inline](bad2.md)` [ext](https://example.com/x) [anchor](#top)',
  ].join('\n');
  const links = extractMarkdownLinks(md);
  assert.deepEqual(links.map((l) => l.target), ['docs/a.md#part', 'assets/pic.png', 'https://example.com/x', '#top']);
  assert.equal(isExternalLink('https://example.com'), true);
  assert.equal(isExternalLink('#top'), true);
  assert.equal(isExternalLink('docs/a.md'), false);
  assert.equal(resolveMarkdownLink('docs/a.md', '../README.md#part'), 'README.md');
  assert.equal(resolveMarkdownLink('README.md', 'docs/a.md'), 'docs/a.md');
  assert.equal(resolveMarkdownLink('docs/a.md', '#only-anchor'), null);
});

test('doc-audit fixture: 死链 / 已删文档复活 / 未登记文档 / 孤儿 / 超预算一次报全', () => {
  const sandbox = makeSandbox('dsh-platform-docs-');
  try {
    const write = (rel, text) => { const fp = path.join(sandbox.dir, rel); fs.mkdirSync(path.dirname(fp), { recursive: true }); fs.writeFileSync(fp, text, 'utf8'); };
    write('README.md', '# T\n[dead](missing.md)\n');
    write('MAINTENANCE.md', '# old\n');
    write('docs/orphan.md', '# orphan\n');
    write('docs/eval/ok.md', '# exempt\n');
    const report = auditDocs(sandbox.dir, {
      livingDocs: ['README.md'],
      deletedDocs: ['MAINTENANCE.md'],
      exempt: [/^docs\/eval\//],
      sizeLimits: { 'README.md': 1 },
    });
    assert.equal(report.ok, false);
    const kinds = (k) => report.issues.filter((i) => i.kind === k).map((i) => i.file);
    assert.ok(kinds('dead-link').includes('README.md'));
    assert.ok(kinds('stale-doc-present').includes('MAINTENANCE.md'));
    assert.ok(kinds('unexpected-doc').includes('docs/orphan.md'));
    assert.ok(kinds('orphan-doc').includes('docs/orphan.md'));
    assert.ok(kinds('doc-too-large').includes('README.md'));
    assert.ok(!kinds('unexpected-doc').includes('docs/eval/ok.md'), 'exempt asset 不报');
  } finally {
    sandbox.cleanup();
  }
});

test('docs: 当前仓库文档审计全绿；只保留活文档+豁免资产，旧维护文档已删除', () => {
  const report = auditDocs(REPO_ROOT);
  assert.equal(report.ok, true, report.issues.map((i) => `${i.kind}: ${i.file} ${i.detail}`).join('\n'));
  assert.equal(report.totals.living, 3);
  assert.ok(report.totals.docs > report.totals.living);
  for (const dead of ['MAINTENANCE.md', 'GOVERNANCE.md', 'docs/test-map.md', 'docs/doc-governance.md', 'docs/install-process.md']) {
    assert.equal(fs.existsSync(path.join(REPO_ROOT, dead)), false, `${dead} should be deleted`);
  }
});

test('doc-audit CLI: --json 输出合法报告并以 0 退出（当前仓库）', () => {
  const r = runCommand(process.execPath, ['scripts/doc-audit.mjs', '--json'], { cwd: REPO_ROOT });
  assert.equal(r.status, 0, r.stderr);
  const json = JSON.parse(r.stdout);
  assert.equal(json.ok, true);
  assert.ok(json.totals.docs >= 3);
});

test('docs: 围栏长度严格匹配（4 反引号内的 ``` 不关闭围栏）；<> 目标可含空格；越界链接判死链', () => {
  const md = ['````md', '[a](x.md)', '```', '[b](y.md)', '````', '[c](z.md)'].join('\n');
  assert.deepEqual(extractMarkdownLinks(md).map((l) => l.target), ['z.md']);
  assert.deepEqual(extractMarkdownLinks('[x](<my file.md>)').map((l) => l.target), ['my file.md']);
  assert.equal(resolveMarkdownLink('README.md', '../../outside.md'), null);
  const sandbox = makeSandbox('dsh-platform-docs2-');
  try {
    fs.writeFileSync(path.join(sandbox.dir, 'README.md'), '# T\n[escape](../../outside.txt)\n');
    const report = auditDocs(sandbox.dir, { livingDocs: ['README.md'], deletedDocs: [], exempt: [], sizeLimits: { 'README.md': 100 } });
    assert.ok(report.issues.some((i) => i.kind === 'dead-link' && /越出仓库根/.test(i.detail)));
  } finally {
    sandbox.cleanup();
  }
});

test('docs: README 配置表重复键被标出（parseReadmeConfigTable.duplicates）', () => {
  const text = ['## 配置项', '| `enabled` | `true` | a |', '| `enabled` | `false` | b |'].join('\n');
  const parsed = parseReadmeConfigTable(text);
  assert.deepEqual(parsed.duplicates, ['enabled']);
  assert.equal(parsed.rows.length, 2);
});
