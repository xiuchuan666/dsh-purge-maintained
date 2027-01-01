// Docs-as-code rules: the platform replaces the old prose docs with checks.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DELETED_DOCS, LIVING_DOCS } from '../constraints.mjs';
import { readJson, readText, exists, stableJson } from '../common.mjs';
import { auditDocs } from '../docs-audit.mjs';
import { defineRule } from '../rules-engine.mjs';
import { PLAYBOOKS } from '../playbooks.mjs';

export function parseReadmeConfigTable(readmeText) {
  const lines = String(readmeText || '').split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+配置项\s*$/.test(l.trim()));
  const rows = [];
  const duplicates = [];
  const seen = new Set();
  if (start < 0) return { foundSection: false, rows, duplicates };
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^##\s+/.test(line)) break;
    if (!line.startsWith('|')) continue;
    const m = /^\|\s*`([^`]+)`\s*\|\s*(.*?)\s*\|/.exec(line);
    if (!m) continue;
    const key = m[1];
    let raw = m[2].trim();
    if (raw.startsWith('`') && raw.endsWith('`')) raw = raw.slice(1, -1).trim();
    let value = raw;
    if (raw === 'true') value = true;
    else if (raw === 'false') value = false;
    else if (/^-?\d+(?:\.\d+)?$/.test(raw)) value = Number(raw);
    else if (/^".*"$/.test(raw)) {
      try { value = JSON.parse(raw); } catch { value = raw; }
    }
    rows.push({ key, value, raw: m[2].trim() });
    if (seen.has(key)) duplicates.push(key);
    seen.add(key);
  }
  return { foundSection: true, rows, duplicates };
}

export const docsRules = [
  defineRule({
    id: 'docs.deleted-absent',
    area: 'docs',
    title: '已迁移为代码的旧文档保持删除状态',
    replaces: ['docs/doc-governance.md', 'MAINTENANCE.md', 'docs/test-map.md', 'GOVERNANCE.md'],
    run(ctx) {
      const present = DELETED_DOCS.filter((f) => exists(ctx.root, f));
      return { ok: present.length === 0, detail: present.length ? `仍存在已迁移文档: ${present.join(', ')}` : '' };
    },
  }),

  defineRule({
    id: 'docs.living-whitelist',
    area: 'docs',
    title: '只保留白名单活文档；不允许未登记的新文档或孤儿文档',
    replaces: ['docs/doc-governance.md §1/§3'],
    run(ctx) {
      const audit = auditDocs(ctx.root);
      const bad = audit.issues.filter((i) => i.kind === 'unexpected-doc' || i.kind === 'orphan-doc');
      return {
        ok: bad.length === 0,
        detail: bad.map((i) => `${i.kind}: ${i.file} — ${i.detail}`).join('\n'),
        evidence: { totalDocs: audit.totals.docs, living: audit.totals.living, exempt: audit.totals.exempt },
      };
    },
  }),

  defineRule({
    id: 'docs.markdown-links',
    area: 'docs',
    title: '活文档中的相对链接全部可解析（无死链）',
    replaces: ['docs/doc-governance.md §6 doc-audit'],
    run(ctx) {
      const audit = auditDocs(ctx.root);
      const dead = audit.issues.filter((i) => i.kind === 'dead-link');
      return { ok: dead.length === 0, detail: dead.map((i) => `${i.file}: ${i.detail}`).join('\n') };
    },
  }),

  defineRule({
    id: 'docs.size-and-stale',
    area: 'docs',
    title: '活文档不超行数预算，不长期停留在旧版本快照',
    replaces: ['docs/doc-governance.md §3/§5'],
    run(ctx) {
      const audit = auditDocs(ctx.root);
      const bad = audit.issues.filter((i) => i.kind === 'doc-too-large' || i.kind === 'stale-version');
      return { ok: bad.length === 0, detail: bad.map((i) => `${i.file}: ${i.detail}`).join('\n') };
    },
  }),

  defineRule({
    id: 'docs.readme-config-sync',
    area: 'docs',
    title: 'README 配置表与 lib/index.js DEFAULTS 实时同步（键与默认值全等）',
    replaces: ['GOVERNANCE.md 配方 A3', 'README.md 配置项'],
    async run(ctx) {
      const readme = readText(ctx.root, 'README.md', '');
      const parsed = parseReadmeConfigTable(readme);
      if (!parsed.foundSection) return { ok: false, detail: 'README 缺少 ## 配置项 小节' };
      const mod = await import(pathToFileURL(path.join(ctx.root, 'lib/index.js')).href);
      const defaults = mod.normalizeConfig({});
      const rows = new Map();
      const problems = [];
      for (const r of parsed.rows) {
        if (rows.has(r.key)) problems.push(`README 配置表重复键 ${r.key}`);
        rows.set(r.key, r);
      }
      for (const key of parsed.duplicates || []) {
        if (!problems.some((p) => p.includes(`重复键 ${key}`))) problems.push(`README 配置表重复键 ${key}`);
      }
      for (const [key, val] of Object.entries(defaults)) {
        const row = rows.get(key);
        if (!row) { problems.push(`README 缺键 ${key}`); continue; }
        if (JSON.stringify(row.value) !== JSON.stringify(val)) {
          problems.push(`README ${key} 默认值 ${JSON.stringify(row.value)} ≠ 代码 ${JSON.stringify(val)}`);
        }
      }
      for (const key of rows.keys()) if (!(key in defaults)) problems.push(`README 多出未知键 ${key}`);
      return { ok: problems.length === 0, detail: problems.join('\n'), evidence: { documented: rows.size, defaults: Object.keys(defaults).length } };
    },
  }),

  defineRule({
    id: 'docs.readme-version-sync',
    area: 'docs',
    title: 'README 的版本号与目标宿主与 package.json 一致',
    replaces: ['GOVERNANCE.md §6', 'docs/doc-governance.md §2'],
    run(ctx) {
      const pkg = readJson(ctx.root, 'package.json');
      const readme = readText(ctx.root, 'README.md', '');
      const problems = [];
      if (!readme.includes(`**Version ${pkg.version}**`)) problems.push(`README 缺少 **Version ${pkg.version}**`);
      if (!new RegExp(`\\|\\s*版本\\s*\\|\\s*${pkg.version.replaceAll('.', '\\.')}\\s*\\|`).test(readme)) problems.push(`README 版本表不是 ${pkg.version}`);
      if (!readme.includes('`' + pkg.dshTarget + '`') && !readme.includes(pkg.dshTarget)) problems.push(`README 未写目标宿主 ${pkg.dshTarget}`);
      return { ok: problems.length === 0, detail: problems.join('; ') };
    },
  }),

  defineRule({
    id: 'docs.agent-entry',
    area: 'docs',
    title: 'AGENTS.md 指向可执行平台命令，且不再引用已删文档',
    replaces: ['AGENTS.md', 'docs/doc-governance.md'],
    run(ctx) {
      const text = readText(ctx.root, 'AGENTS.md', '');
      const problems = [];
      for (const needle of ['npm run platform', 'platform:rules', 'platform:test']) {
        if (!text.includes(needle)) problems.push(`AGENTS.md 缺少入口命令 ${needle}`);
      }
      for (const dead of DELETED_DOCS) {
        if (text.includes(dead)) problems.push(`AGENTS.md 仍在引用已删文档 ${dead}`);
      }
      return { ok: problems.length === 0, detail: problems.join('; ') };
    },
  }),

  defineRule({
    id: 'docs.oneclick-primary',
    area: 'docs',
    title: '一键安装脚本是插件安装的首要入口（薄壳齐全，README / AGENTS / install playbook 口径一致）',
    replaces: ['release-notes.md 1.1.135 文档与入口', 'README.md 快速开始'],
    run(ctx) {
      const problems = [];
      for (const file of ['scripts/oneclick.mjs', 'install.ps1', 'install.sh', 'uninstall.ps1', 'uninstall.sh', '一键安装.bat', '一键卸载.bat']) {
        if (!exists(ctx.root, file)) problems.push(`缺一键安装入口文件 ${file}`);
      }
      const entryRe = /(首要|首选)入口/;
      const readme = readText(ctx.root, 'README.md', '');
      const secMatch = /^##\s+快速开始\s*$/m.exec(readme);
      if (!secMatch) problems.push('README 缺少 ## 快速开始 小节');
      else {
        const after = readme.slice(secMatch.index + secMatch[0].length);
        const next = /^##\s+/m.exec(after);
        const section = next ? after.slice(0, next.index) : after;
        const lead = section.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 3).join('\n');
        if (!section.includes('一键安装')) problems.push('README 快速开始未提一键安装');
        if (!entryRe.test(lead)) problems.push('README 快速开始开头未声明一键安装是首要入口');
        if (!section.includes('npm pack') || !section.includes('不需要手动')) problems.push('README 快速开始未说明改源码后重跑一键安装会自动 npm pack（无需手动打包）');
      }
      const agents = readText(ctx.root, 'AGENTS.md', '');
      if (!agents.includes('一键安装')) problems.push('AGENTS.md 未提一键安装');
      if (!entryRe.test(agents)) problems.push('AGENTS.md 未声明一键安装是首要入口');
      if (/只走[^\n]*profile:install/.test(agents)) problems.push('AGENTS.md 仍把 profile:install 说成「只走」的安装入口');
      const installPb = PLAYBOOKS.find((p) => p.id === 'install');
      if (!installPb) problems.push('playbooks 缺少 install playbook');
      else {
        const first = installPb.steps[0]?.do || '';
        if (!first.includes('一键安装') || !first.includes('oneclick.mjs')) problems.push('install playbook 第 1 步不是一键安装（oneclick.mjs）');
        if (!installPb.purpose.includes('一键安装') || !entryRe.test(installPb.purpose)) problems.push('install playbook purpose 未声明一键安装是首要入口');
      }
      return { ok: problems.length === 0, detail: problems.join('; ') };
    },
  }),
];

export const _test = { parseReadmeConfigTable, stableJson, LIVING_DOCS };
