// Test hygiene / catalog invariants. These encode the test pain points:
// shared temp/log collisions, platform-specific line endings, test map drift,
// and accidental focus/skip markers.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildCatalog, discoverTestFiles, areaForTest } from '../catalog.mjs';
import { MAX_TEST_FILE_LINES } from '../constraints.mjs';
import { exists, listFiles, readJson, readText, statText } from '../common.mjs';
import { defineRule } from '../rules-engine.mjs';

function readAllTests(root) {
  return discoverTestFiles(root).map((file) => ({ file, text: readText(root, file, '') }));
}

export const testRules = [
  defineRule({
    id: 'tests.discovery-health',
    area: 'tests',
    title: '测试发现健康：scripts/test-*.mjs 非空、采用 node:test、无 .only、行尾 LF',
    replaces: ['MAINTENANCE.md 写测试的约定', 'AGENTS.md 跨平台测试纪律'],
    run(ctx) {
      const files = discoverTestFiles(ctx.root);
      const problems = [];
      if (files.length < 100) problems.push(`测试文件数异常偏少: ${files.length}`);
      let totalCalls = 0;
      for (const { file, text } of readAllTests(ctx.root)) {
        const lines = text.split(/\r?\n/);
        if (!text.trim()) { problems.push(`${file}: 空文件`); continue; }
        if (!/node:test/.test(text)) problems.push(`${file}: 未使用 node:test`);
        if (/\b(?:test|it|describe|suite)\.only\s*\(/.test(text)) problems.push(`${file}: 含 .only`);
        if (text.includes('\r\n')) problems.push(`${file}: 非 LF 行尾`);
        const st = statText(ctx.root, file);
        if (st && st.lines > MAX_TEST_FILE_LINES) problems.push(`${file}: ${st.lines} 行超过 ${MAX_TEST_FILE_LINES}`);
        const calls = (text.match(/\btest\s*\(/g) || []).length;
        totalCalls += calls;
        if (calls === 0) problems.push(`${file}: 没有任何 test() 用例`);
      }
      return { ok: problems.length === 0, detail: problems.join('\n'), evidence: { files: files.length, totalCalls } };
    },
  }),

  defineRule({
    id: 'tests.catalog-complete',
    area: 'tests',
    title: '机器可读测试地图：所有 test-*.mjs 都归入某个能力域（替代 docs/test-map.md）',
    replaces: ['docs/test-map.md', 'docs/doc-governance.md 测试地图规则'],
    run(ctx) {
      const catalog = buildCatalog(ctx.root);
      const problems = [];
      if (catalog.totals.unclassified > 0) {
        problems.push(`未归类测试 ${catalog.totals.unclassified} 个: ${catalog.unclassified.slice(0, 20).join(', ')}`);
      }
      for (const e of catalog.entries) {
        if (!e.area) problems.push(`${e.file}: 未匹配任何能力域`);
      }
      for (const area of catalog.areas) {
        if (!area.id || !area.title) problems.push(`能力域形状不完整: ${JSON.stringify(area.id)}`);
      }
      return {
        ok: problems.length === 0,
        detail: problems.slice(0, 30).join('\n'),
        evidence: { testFiles: catalog.totals.testFiles, areas: catalog.totals.areas, unclassified: catalog.totals.unclassified },
      };
    },
  }),

  defineRule({
    id: 'tests.platform-surface',
    area: 'tests',
    title: '平台入口齐全：scripts、package 脚本与独立运行器文件均存在',
    replaces: ['GOVERNANCE.md §6', 'MAINTENANCE.md 测试平台痛点'],
    run(ctx) {
      const pkg = readJson(ctx.root, 'package.json');
      const problems = [];
      for (const rel of [
        'scripts/platform/cli.mjs', 'scripts/platform/rules-engine.mjs', 'scripts/platform/catalog.mjs',
        'scripts/platform/docs-audit.mjs', 'scripts/platform/isolated-runner.mjs', 'scripts/platform/sandbox.mjs',
        'scripts/platform/playbooks.mjs', 'scripts/doc-audit.mjs',
      ]) if (!exists(ctx.root, rel)) problems.push(`缺平台文件 ${rel}`);
      const scripts = pkg.scripts || {};
      for (const [name, target] of Object.entries({
        platform: 'scripts/platform/cli.mjs',
        'platform:rules': 'scripts/platform/cli.mjs',
        'platform:test': 'scripts/platform/cli.mjs',
        'platform:catalog': 'scripts/platform/cli.mjs',
        'platform:docs': 'scripts/platform/cli.mjs',
        'doc:audit': 'scripts/doc-audit.mjs',
      })) {
        if (!scripts[name]) problems.push(`package.json 缺 script: ${name}`);
        else if (!String(scripts[name]).includes(target)) problems.push(`script ${name} 未指向 ${target}`);
      }
      return { ok: problems.length === 0, detail: problems.join('; ') };
    },
  }),

  defineRule({
    id: 'tests.isolation-kit',
    area: 'tests',
    title: '测试隔离工具可用：sandbox/isolated-runner 导出关键函数',
    replaces: ['MAINTENANCE.md 环境隔离纪律', 'AGENTS.md 跨平台隔离要求'],
    async run(ctx) {
      const files = ['scripts/platform/sandbox.mjs', 'scripts/platform/isolated-runner.mjs'];
      const problems = [];
      for (const f of files) if (!exists(ctx.root, f)) problems.push(`缺失 ${f}`);
      if (!problems.length) {
        const sandbox = await import(pathToFileURL(path.resolve(ctx.root, files[0])).href);
        for (const name of ['makeSandbox', 'buildWorkerEnv', 'withEnv', 'withPlatform']) {
          if (typeof sandbox[name] !== 'function') problems.push(`sandbox 缺导出 ${name}`);
        }
        const runner = await import(pathToFileURL(path.resolve(ctx.root, files[1])).href);
        for (const name of ['runTests', 'runTestFile']) {
          if (typeof runner[name] !== 'function') problems.push(`isolated-runner 缺导出 ${name}`);
        }
      }
      return { ok: problems.length === 0, detail: problems.join('; ') };
    },
  }),

  defineRule({
    id: 'tests.playbooks-valid',
    area: 'tests',
    title: '开发流程以代码 playbook 维护：id 唯一、引用的脚本文件都存在',
    replaces: ['GOVERNANCE.md 配方 A-F'],
    async run(ctx) {
      const mod = await import(pathToFileURL(path.resolve(ctx.root, 'scripts/platform/playbooks.mjs')).href);
      const playbooks = mod.PLAYBOOKS || [];
      const problems = [];
      if (!Array.isArray(playbooks) || playbooks.length < 5) problems.push('PLAYBOOKS 数量不足');
      const ids = new Set();
      for (const pb of playbooks) {
        if (!pb.id || ids.has(pb.id)) problems.push(`playbook id 无效/重复: ${pb.id}`);
        ids.add(pb.id);
        if (!Array.isArray(pb.steps) || pb.steps.length === 0) problems.push(`playbook ${pb.id} 无 steps`);
        for (const step of pb.steps || []) {
          for (const file of step.files || []) {
            if (!exists(ctx.root, file)) problems.push(`playbook ${pb.id} 引用不存在文件 ${file}`);
          }
        }
      }
      for (const need of ['feature', 'patch', 'prompt', 'ui', 'host-upgrade', 'release', 'install', 'docs', 'test']) {
        if (!ids.has(need)) problems.push(`缺 playbook ${need}`);
      }
      return { ok: problems.length === 0, detail: problems.join('\n') };
    },
  }),
];
