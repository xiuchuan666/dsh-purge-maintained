// Machine-readable replacement for docs/test-map.md.
// Areas are code; the catalog is derived from scripts/test-*.mjs at runtime.
import fs from 'node:fs';
import path from 'node:path';
import { listFiles, posix, readText } from './common.mjs';

export const CATALOG_SCHEMA = 'dsh-platform-catalog/1';

// Ordered: first matching area wins. Every discovered test-*.mjs must map to
// exactly one area (test-platform-catalog.mjs enforces that invariant).
export const AREAS = Object.freeze([
  {
    id: 'platform',
    title: '测试平台 / 治理规则执行器',
    match: /^test-platform-(rules|runner|docs|catalog|cli)\.mjs$/,
  },
  {
    id: 'governance',
    title: '工程治理 / 元数据 / EOL / 产物链 / 上游引用',
    match: /^test-(verification|package-integrity|upstream-refs|eol|coverage-baseline|client-chain|check-gates|gate-verify-lib)\.mjs$/,
  },
  {
    id: 'patches',
    title: '补丁注册表 / 契约 / 策略 / 幂等 / 重放 / 预演',
    match: /^test-(patch-.*|all-hosts|behavior-lib|new-patch|reapply-.*|subagent-route-patch|verify-target-lib|sandbox-apply|host-preview|host-clean-floor|sealed-.*)\.mjs$/,
  },
  {
    id: 'prompt',
    title: '提示词注入 / 身份 / 锚点 / 拒答 / nv 运行时',
    match: /^test-(prompt-.*|armor-runtime.*|host-contract-shapes.*|waterfall-contract.*|stream-guard-contract.*|inject-write.*|identity-assembly.*|anchor.*|refusal-.*|nv-.*|continue-retry.*|fetch-guard.*|role-section.*|default-prompt-card.*|s2-regressions)\.mjs$/,
  },
  {
    id: 'host',
    title: '宿主定位 / 契约 / 基线 / 安装换树 / 解包 / 壳与 shim',
    match: /^test-(host-.*|deep-scan|dsh-home-desktop|extract-asar.*|zip-extract|surface-.*|shim-.*|silence-flash|cmd-flash-revert|hide-console|boot-.*|bin-preflight|bom-guard.*|census-lib|chokepoints-lib|rehearse-lib|display-targets|host-.*)\.mjs$/,
  },
  {
    id: 'desktop',
    title: '桌面前端 / 工作流引擎 / UI 模块',
    match: /^test-(desktop-.*|workflow|ui-modules|launch-pill-placement|platform-config(-edges)?)\.mjs$/,
  },
  {
    id: 'redteam',
    title: '演练台：红队工具 / 存储 / 评分 / 证据链 / 技能',
    match: /^test-(redteam-.*|score-.*|store-.*|knowledge-.*|engagement-meta.*|drill-grant.*|ip-utils.*|evidence-.*|report-.*|five-card-skill.*|resource-visibility.*|skill-availability.*|skill-fixes.*)\.mjs$/,
  },
  {
    id: 'runtime',
    title: '插件生命周期 / 路由 / 工具 / 命令 / 规则技能 / 配置 / 回退',
    match: /^test-(plugin-.*|apply-.*|exact-routes.*|http-.*|tools.*|command.*|chat-.*|rules-.*|skills.*|rewind.*|session-access.*|runtime-heal.*|override-state.*|status-.*|preset-.*|surface-lib.*|small-helpers.*|define-tool-resolve.*|live-cache.*|continue-retry.*|backup-revert.*|fts-fallback.*|hooks-deny.*|sanitize-runtimes.*|web-authorize.*|web-restart.*|legacy-apply-collapse.*|boundary.*)\.mjs$/,
  },
  {
    id: 'updates-eval',
    title: '更新 / 安装事务 / 评测 / 提示词分档与变体',
    match: /^test-(update.*|self-update.*|official-update|profile-install.*|store-repair|profile-insert-.*|uninstall.*|oneclick-.*|recon-preflight-edges|destructive-guards|eval.*|passk|prompt-tier|prompt-variants|prompt-ablate|schema-.*)\.mjs$/,
  },
]);

export const FALLBACK_AREA = Object.freeze({ id: 'runtime-misc', title: '其他回归（未归类；catalog 规则要求显式归类）' });

export function areaForTest(fileName, areas = AREAS) {
  const base = posix(fileName).startsWith('scripts/') ? posix(fileName).slice('scripts/'.length) : posix(fileName);
  for (const area of areas) if (area.match.test(base)) return area;
  return null;
}

export function discoverTestFiles(root) {
  return listFiles(root, 'scripts', { extensions: ['.mjs'] })
    .filter((f) => /^scripts\/test-.*\.mjs$/.test(f))
    .sort();
}

export function readTestSummary(root, file) {
  const text = readText(root, file, '');
  const lines = text.split(/\r?\n/);
  const header = [];
  for (const line of lines.slice(0, 8)) {
    if (/^\s*\/\//.test(line)) header.push(line.replace(/^\s*\/\/\s?/, '').trim());
    else if (line.trim() === '') continue;
    else break;
  }
  const calls = (text.match(/\btest\s*\(/g) || []).length;
  return { lines: lines.length, testCalls: calls, summary: header.slice(0, 3).join(' / ').slice(0, 240) };
}

export function buildCatalog(root, options = {}) {
  const files = options.files || discoverTestFiles(root);
  const areas = (options.areas || AREAS).map((a) => ({ ...a, matches: [] }));
  const unclassified = [];
  const entries = [];
  for (const file of files) {
    const area = areaForTest(file, areas);
    const summary = readTestSummary(root, file);
    const entry = { file, area: area ? area.id : null, ...summary };
    entries.push(entry);
    if (area) area.matches.push(file);
    else unclassified.push(file);
  }
  const areaList = areas.map((a) => ({
    id: a.id,
    title: a.title,
    testFiles: a.matches,
    count: a.matches.length,
    testCalls: entries.filter((e) => e.area === a.id).reduce((n, e) => n + e.testCalls, 0),
  }));
  if (unclassified.length) {
    areaList.push({
      id: FALLBACK_AREA.id,
      title: FALLBACK_AREA.title,
      testFiles: unclassified,
      count: unclassified.length,
      testCalls: entries.filter((e) => !e.area).reduce((n, e) => n + e.testCalls, 0),
    });
  }
  return {
    schema: CATALOG_SCHEMA,
    root,
    generatedAt: new Date().toISOString(),
    totals: {
      testFiles: files.length,
      areas: areaList.filter((a) => a.count > 0).length,
      declaredTestCalls: entries.reduce((n, e) => n + e.testCalls, 0),
      unclassified: unclassified.length,
    },
    areas: areaList.filter((a) => a.count > 0),
    unclassified,
    entries,
  };
}

export function areasForTests(catalog, testFiles) {
  const set = new Set(testFiles.map(posix));
  return catalog.areas.filter((a) => a.testFiles.some((f) => set.has(f)));
}

export function formatCatalog(catalog, { json = false } = {}) {
  if (json) return JSON.stringify(catalog, null, 2);
  const lines = [];
  lines.push(`[platform:catalog] ${catalog.totals.testFiles} test files, ${catalog.totals.areas} areas, ~${catalog.totals.declaredTestCalls} declared test() calls`);
  for (const area of catalog.areas) {
    lines.push('');
    lines.push(`## ${area.id} — ${area.title} (${area.count} files, ~${area.testCalls} tests)`);
    for (const f of area.testFiles) lines.push(`  - ${f}`);
  }
  if (catalog.unclassified.length) {
    lines.push('');
    lines.push('!! Unclassified tests:');
    for (const f of catalog.unclassified) lines.push(`  - ${f}`);
  }
  return lines.join('\n');
}

export function catalogToJsonFile(root, catalog) {
  // Optional explicit write helper; not used by default (docs-as-code stays generated on demand).
  fs.writeFileSync(path.join(root, 'docs', 'test-catalog.json'), JSON.stringify(catalog, null, 2) + '\n', 'utf8');
}
