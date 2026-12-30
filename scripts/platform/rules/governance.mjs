// Governance red lines from the former GOVERNANCE.md / AGENTS.md, now code.
import fs from 'node:fs';
import path from 'node:path';
import {
  FROZEN_FILES, KNOWN_CYCLES, HOST_PROVIDED_IMPORTS, SOURCE_ROOTS, DELETED_DOCS,
} from '../constraints.mjs';
import {
  buildImportGraph, findCycles, collectModuleSpecifiers, listFiles, readJson, readText,
  statText, gitFiles, exists, posix,
} from '../common.mjs';
import { defineRule } from '../rules-engine.mjs';

const cycleKey = (cycle) => [...cycle].sort().join('|');

export const governanceRules = [
  defineRule({
    id: 'governance.zero-deps',
    area: 'governance',
    title: '零第三方依赖：package 无依赖字段，运行源码只 import node: / 相对 / 宿主提供模块',
    replaces: ['GOVERNANCE.md 红线1', 'AGENTS.md 红线1'],
    run(ctx) {
      const pkg = readJson(ctx.root, 'package.json');
      const badFields = ['dependencies', 'devDependencies', 'optionalDependencies', 'bundledDependencies']
        .filter((k) => pkg[k] && Object.keys(pkg[k]).length > 0);
      // Peer dependency on the host-provided Cordis runtime is declaration-only
      // (the host supplies it); any other peer package would be third-party.
      const badPeers = Object.keys(pkg.peerDependencies || {}).filter((name) => name !== '@deepseek-ai/cordis');
      if (badPeers.length) badFields.push(`peerDependencies(${badPeers.join(',')})`);
      const offenders = [];
      for (const dir of SOURCE_ROOTS) {
        for (const file of listFiles(ctx.root, dir, { extensions: ['.js', '.mjs', '.cjs'] })) {
          const text = readText(ctx.root, file, '');
          for (const spec of collectModuleSpecifiers(text)) {
            if (spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('node:')) continue;
            if (HOST_PROVIDED_IMPORTS.has(spec)) continue;
            offenders.push(`${file}: ${spec}`);
          }
        }
      }
      const problems = [];
      if (badFields.length) problems.push(`package.json 含依赖字段: ${badFields.join(', ')}`);
      if (offenders.length) problems.push(`裸模块引用（未登记为宿主提供）:\n  ${offenders.slice(0, 20).join('\n  ')}`);
      return { ok: problems.length === 0, detail: problems.join('\n'), evidence: { badFields, offenders } };
    },
  }),

  defineRule({
    id: 'governance.frozen-files',
    area: 'governance',
    title: '冻结大文件只修不增：core/desktop/store-core/client 在行数与字节预算内',
    replaces: ['GOVERNANCE.md 红线2', 'AGENTS.md 红线2'],
    run(ctx) {
      const over = [];
      for (const budget of FROZEN_FILES) {
        const st = statText(ctx.root, budget.file);
        if (!st) { over.push(`${budget.file}: 文件不存在`); continue; }
        if (st.lines > budget.maxLines) over.push(`${budget.file}: ${st.lines} 行 > 预算 ${budget.maxLines}`);
        if (st.bytes > budget.maxBytes) over.push(`${budget.file}: ${st.bytes} B > 预算 ${budget.maxBytes} B`);
      }
      return { ok: over.length === 0, detail: over.join('; '), evidence: { over } };
    },
  }),

  defineRule({
    id: 'governance.import-cycles',
    area: 'governance',
    title: 'lib 内不新增循环依赖（只允许已知历史环）',
    replaces: ['GOVERNANCE.md 红线3', 'AGENTS.md 红线3'],
    run(ctx) {
      const { graph } = buildImportGraph(ctx.root);
      const found = findCycles(graph);
      const allowed = new Set(KNOWN_CYCLES.map(cycleKey));
      const unknown = found.filter((c) => !allowed.has(cycleKey(c)));
      return {
        ok: unknown.length === 0,
        detail: unknown.map((c) => `新循环: ${c.join(' <-> ')}`).join('\n'),
        evidence: { found, unknown },
      };
    },
  }),

  defineRule({
    id: 'governance.index-backedge',
    area: 'governance',
    title: '新增模块不得反向依赖 lib/index.js',
    replaces: ['GOVERNANCE.md 红线3'],
    run(ctx) {
      const { graph } = buildImportGraph(ctx.root);
      const bad = [];
      for (const [file, deps] of graph) if (file !== 'lib/index.js' && deps.has('lib/index.js')) bad.push(file);
      return { ok: bad.length === 0, detail: bad.length ? `反向依赖: ${bad.join(', ')}` : '', evidence: { bad } };
    },
  }),

  defineRule({
    id: 'governance.generated-client',
    area: 'governance',
    title: '前端产物 client.js 的 DRILL 标记完整，源片段与锚点文件都在',
    replaces: ['GOVERNANCE.md 红线4', 'AGENTS.md 红线5'],
    run(ctx) {
      const client = readText(ctx.root, 'client.js', '');
      const problems = [];
      if (!client) problems.push('client.js 缺失');
      for (const marker of ['/* __DSH_PURGE_DRILL_BEGIN__ */', '/* __DSH_PURGE_DRILL_END__ */']) {
        if (client && !client.includes(marker)) problems.push(`client.js 缺少标记 ${marker}`);
      }
      if (!exists(ctx.root, 'lib/redteam/client.js')) problems.push('lib/redteam/client.js 缺失');
      if (!exists(ctx.root, 'docs/origin/client-1.1.94.js')) problems.push('docs/origin/client-1.1.94.js 缺失');
      if (!exists(ctx.root, 'scripts/check-client.mjs')) problems.push('scripts/check-client.mjs 缺失（check:client 守卫）');
      return { ok: problems.length === 0, detail: problems.join('; ') };
    },
  }),

  defineRule({
    id: 'governance.private-offline',
    area: 'governance',
    title: '私有离线边界：仓库私有、在线更新关闭、安装信息指向维护仓库',
    replaces: ['GOVERNANCE.md 红线5', 'AGENTS.md 红线8'],
    run(ctx) {
      const pkg = readJson(ctx.root, 'package.json');
      const update = readText(ctx.root, 'lib/update.js', '');
      const problems = [];
      if (pkg.private !== true) problems.push('package.json.private 不是 true');
      if (pkg.publishConfig !== undefined) problems.push('package.json.publishConfig 不应存在');
      if (!pkg.dsh?.install?.tarball?.includes('xiuchuan666/dsh-purge-maintained')) problems.push('dsh.install.tarball 未指向维护仓库');
      if (!pkg.dsh?.install?.git?.includes('xiuchuan666/dsh-purge-maintained')) problems.push('dsh.install.git 未指向维护仓库');
      if (!/const ONLINE_UPDATES_ENABLED = false;/.test(update)) problems.push('lib/update.js 未保持 ONLINE_UPDATES_ENABLED = false');
      return { ok: problems.length === 0, detail: problems.join('; ') };
    },
  }),

  defineRule({
    id: 'governance.temp-hygiene',
    area: 'governance',
    title: '临时产物与敏感文件不进入 git；clean 入口存在',
    replaces: ['GOVERNANCE.md 红线5', 'AGENTS.md 红线9', 'docs/doc-governance.md 事故 A2'],
    run(ctx) {
      const tracked = gitFiles(ctx.root);
      const forbidden = [
        /^\.tmp-/, /\/\.tmp-/, /\.tgz$/, /\.bak$/, /(^|\/)lib\/default-prompt-inject\.md$/,
        /^scripts\/tmp-.*\.mjs$/, /^node_modules\//, /(^|\/)\.DS_Store$/,
      ];
      const bad = (tracked || []).filter((f) => forbidden.some((re) => re.test(f)));
      const problems = [];
      if (bad.length) problems.push(`被跟踪的禁止文件: ${bad.slice(0, 20).join(', ')}`);
      if (!exists(ctx.root, 'scripts/clean-tmp.mjs')) problems.push('scripts/clean-tmp.mjs 缺失');
      const pkg = readJson(ctx.root, 'package.json');
      if (!String(pkg.scripts?.clean || '').includes('clean-tmp.mjs')) problems.push('package.json clean 脚本未指向 clean-tmp.mjs');
      if (tracked === null) problems.push('无法执行 git ls-files（请在 git 工作副本运行）');
      return { ok: problems.length === 0, detail: problems.join('; ') };
    },
  }),

  defineRule({
    id: 'governance.eol-policy',
    area: 'governance',
    title: '.gitattributes 保持 * -text 行尾策略；eol 基线与 check 入口在位',
    replaces: ['GOVERNANCE.md §5', 'AGENTS.md 行尾速查'],
    run(ctx) {
      const attrs = readText(ctx.root, '.gitattributes', '');
      const active = attrs.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
      const problems = [];
      if (!active.includes('* -text')) problems.push('缺少有效规则：* -text');
      if (active.some((l) => /text=auto/.test(l))) problems.push('禁止 text=auto');
      if (!exists(ctx.root, 'docs/eol-baseline.json')) problems.push('docs/eol-baseline.json 缺失');
      if (!exists(ctx.root, 'scripts/check-eol.mjs')) problems.push('scripts/check-eol.mjs 缺失');
      return { ok: problems.length === 0, detail: problems.join('; ') };
    },
  }),

  defineRule({
    id: 'governance.check-chain',
    area: 'governance',
    title: 'npm run check 保留全部门禁入口，脚本引用的文件都存在',
    replaces: ['GOVERNANCE.md §6', 'README.md 维护章节'],
    run(ctx) {
      const pkg = readJson(ctx.root, 'package.json');
      const check = String(pkg.scripts?.check || '');
      const required = [
        'check:syntax', 'check:metadata', 'check:eol', 'check:client', 'check:gates',
        'platform/cli.mjs rules', 'host-integrity.mjs --quiet', 'npm test',
      ];
      const problems = [];
      for (const token of required) if (!check.includes(token)) problems.push(`check 链缺少 ${token}`);
      for (const [name, cmd] of Object.entries(pkg.scripts || {})) {
        // 一条 script 里可能串多个 node 入口（check 链就是）；旧实现只取第一处，
        // 后面被删掉的脚本路径永远不会被发现。
        for (const m of String(cmd || '').matchAll(/(?:^|&&|\|\||;|\s)node\s+(scripts\/[\w./-]+\.mjs|bin\/[\w./-]+\.js)(?=\s|$|[;&|])/g)) {
          if (!exists(ctx.root, m[1])) problems.push(`scripts.${name} 指向不存在的文件 ${m[1]}`);
        }
      }
      return { ok: problems.length === 0, detail: problems.join('; ') };
    },
  }),
];
