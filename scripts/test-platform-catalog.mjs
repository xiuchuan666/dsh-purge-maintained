// Catalog/area mapping tests — the machine-readable replacement for the old
// hand-maintained docs/test-map.md. Every test file must belong to an area.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  AREAS, areaForTest, buildCatalog, discoverTestFiles, formatCatalog, readTestSummary,
} from './platform/catalog.mjs';
import { makeSandbox } from './platform/sandbox.mjs';
import { REPO_ROOT } from './platform/common.mjs';

test('catalog: 发现 scripts/test-*.mjs，目录覆盖所有当前测试文件且没有未归类', () => {
  const files = discoverTestFiles(REPO_ROOT);
  assert.ok(files.length >= 189, `测试文件数异常: ${files.length}`);
  assert.ok(files.every((f) => /^scripts\/test-.*\.mjs$/.test(f)));
  const catalog = buildCatalog(REPO_ROOT);
  assert.equal(catalog.totals.testFiles, files.length);
  assert.equal(catalog.totals.unclassified, 0, `未归类: ${catalog.unclassified.join(', ')}`);
  assert.ok(catalog.totals.areas >= 8);
  assert.ok(catalog.entries.every((e) => e.area));
  assert.ok(catalog.entries.every((e) => e.testCalls > 0), '每个测试文件应至少有一个 test()');
  assert.ok(catalog.areas.every((a) => a.count > 0 && a.title));
  assert.equal(catalog.areas.reduce((n, a) => n + a.count, 0), files.length);
});

test('catalog: 关键域映射稳定（补丁/宿主/提示词/平台/旧 test-platform-config 归类桌面配置）', () => {
  assert.equal(areaForTest('scripts/test-patch-registry.mjs').id, 'patches');
  assert.equal(areaForTest('scripts/test-host-rehearse.mjs')?.id ?? areaForTest('scripts/test-rehearse-lib.mjs').id, 'host');
  assert.equal(areaForTest('scripts/test-prompt-source.mjs').id, 'prompt');
  assert.equal(areaForTest('scripts/test-redteam-tools.mjs').id, 'redteam');
  assert.equal(areaForTest('scripts/test-update-net.mjs').id, 'updates-eval');
  assert.equal(areaForTest('scripts/test-platform-rules.mjs').id, 'platform');
  assert.equal(areaForTest('scripts/test-platform-config.mjs').id, 'desktop');
  assert.equal(areaForTest('scripts/test-unknown-something.mjs'), null);
  assert.ok(AREAS.some((a) => a.id === 'governance'));
});

test('catalog: formatCatalog 文本与 JSON 都可用，JSON 可被机器重新解析', () => {
  const catalog = buildCatalog(REPO_ROOT);
  const json = formatCatalog(catalog, { json: true });
  const parsed = JSON.parse(json);
  assert.equal(parsed.schema, 'dsh-platform-catalog/1');
  assert.equal(parsed.totals.testFiles, catalog.totals.testFiles);
  const text = formatCatalog(catalog);
  assert.match(text, /\[platform:catalog\]/);
  assert.match(text, /## patches/);
});

test('catalog: readTestSummary 提取头部说明与 test() 数；独立 fixture 不依赖仓库', () => {
  const sandbox = makeSandbox('dsh-platform-catalog-');
  try {
    fs.mkdirSync(path.join(sandbox.dir, 'scripts'), { recursive: true });
    const fp = path.join(sandbox.dir, 'scripts', 'test-demo.mjs');
    fs.writeFileSync(fp, '// 演示测试\n// 第二行\nimport test from "node:test";\ntest("a", () => {});\ntest("b", () => {});\n', 'utf8');
    const s = readTestSummary(sandbox.dir, 'scripts/test-demo.mjs');
    assert.equal(s.testCalls, 2);
    assert.match(s.summary, /演示测试/);
    const cat = buildCatalog(sandbox.dir);
    assert.equal(cat.totals.testFiles, 1);
    assert.equal(cat.totals.unclassified, 1, '未知命名需显式归类（回到 AREAS）');
  } finally {
    sandbox.cleanup();
  }
});
