// Patch registry / policy / contracts invariants migrated from GOVERNANCE.md
// recipe B and AGENTS.md red lines 4/6.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  EXPECTED_PATCH_COUNT, EXPECTED_PATCH_TARGET, EXPECTED_POLICY_SKIPPED, UNLOCK_CRITICAL_PATCH_IDS,
} from '../constraints.mjs';
import { readJson, readText } from '../common.mjs';
import { defineRule } from '../rules-engine.mjs';

async function loadPlatform(root) {
  const patchesMod = await import(pathToFileURL(path.join(root, 'lib/patches/index.mjs')).href);
  const policyMod = await import(pathToFileURL(path.join(root, 'lib/patch-policy.js')).href);
  return { ALL_PATCHES: patchesMod.ALL_PATCHES, policy: policyMod };
}

export const patchRules = [
  defineRule({
    id: 'patches.registry-shape',
    area: 'patches',
    title: '补丁注册表：88 条、id 唯一、每条有可执行 replacement 且与闸表/契约逐条对齐',
    replaces: ['GOVERNANCE.md 配方 B', 'AGENTS.md 红线4/6', 'docs/patch-policy.md'],
    async run(ctx) {
      const { ALL_PATCHES } = await loadPlatform(ctx.root);
      const problems = [];
      if (ALL_PATCHES.length !== EXPECTED_PATCH_COUNT) problems.push(`补丁数 ${ALL_PATCHES.length} ≠ ${EXPECTED_PATCH_COUNT}`);
      const ids = new Set();
      for (const p of ALL_PATCHES) {
        if (!Number.isInteger(p.id) || p.id < 0) problems.push(`非法 id: ${JSON.stringify(p.id)}`);
        if (ids.has(p.id)) problems.push(`重复 id: ${p.id}`);
        ids.add(p.id);
        if (!p.name) problems.push(`#${p.id} 缺 name`);
        const hasModern = Array.isArray(p.replacements) && p.replacements.length > 0
          && p.replacements.every((r) => r && (typeof r.pattern === 'string' || r.pattern instanceof RegExp) && r.replace !== undefined);
        const legacyPatterns = Array.isArray(p.patterns) ? p.patterns : (p.patterns !== undefined ? [p.patterns] : []);
        const hasLegacy = legacyPatterns.length > 0 && legacyPatterns.every((x) => typeof x === 'string' || x instanceof RegExp)
          && (typeof p.replace === 'string' || Array.isArray(p.replace))
          && (p.marker !== undefined || (Array.isArray(p.markers) && p.markers.length > 0));
        const hasSingle = p.replacement && typeof p.replacement.pattern !== 'undefined';
        if (!hasModern && !hasLegacy && !hasSingle) problems.push(`#${p.id} replacement 形状不可识别`);
      }
      const gates = readJson(ctx.root, 'docs/patch-gates.json');
      const contracts = readJson(ctx.root, 'docs/patch-contracts.json');
      const byId = new Map(ALL_PATCHES.map((p) => [p.id, p]));
      const gateIds = new Set((gates.rows || []).map((r) => Number(r.patch)));
      for (const id of ids) if (!gateIds.has(id)) problems.push(`闸表缺行 #${id}`);
      for (const row of gates.rows || []) {
        const p = byId.get(Number(row.patch));
        if (!p) problems.push(`闸表孤儿行 #${row.patch}`);
        else if (row.name && row.name !== p.name) problems.push(`闸表 #${p.id} 名称不一致`);
      }
      const contractIds = new Set((contracts.patches || []).map((p) => Number(p.id)));
      for (const id of ids) if (!contractIds.has(id)) problems.push(`契约缺条 #${id}`);
      for (const id of contractIds) if (!ids.has(id)) problems.push(`契约孤儿条 #${id}`);
      return { ok: problems.length === 0, detail: problems.slice(0, 30).join('\n') };
    },
  }),

  defineRule({
    id: 'patches.policy-guard',
    area: 'patches',
    title: '解限底线：默认跳过仅 8 条性能/流程补丁，解限关键补丁全部保留',
    replaces: ['docs/patch-policy.md', 'release-notes 1.1.124/1.1.126'],
    async run(ctx) {
      const { ALL_PATCHES, policy } = await loadPlatform(ctx.root);
      const problems = [];
      const selected = policy.selectPatches(ALL_PATCHES, {});
      const selectedIds = new Set(selected.map((p) => p.id));
      const skipped = policy.skippedPatches(ALL_PATCHES, {}).map((p) => p.id).sort((a, b) => a - b);
      if (JSON.stringify(skipped) !== JSON.stringify(EXPECTED_POLICY_SKIPPED)) {
        problems.push(`默认跳集合 ${JSON.stringify(skipped)} ≠ ${JSON.stringify(EXPECTED_POLICY_SKIPPED)}`);
      }
      for (const id of UNLOCK_CRITICAL_PATCH_IDS) {
        if (!ALL_PATCHES.some((p) => p.id === id)) problems.push(`解限补丁 #${id} 不在注册表`);
        else if (!selectedIds.has(id)) problems.push(`解限补丁 #${id} 被默认策略跳过`);
      }
      const all = policy.selectPatches(ALL_PATCHES, { legacyPerformancePatches: true });
      if (all.length !== ALL_PATCHES.length) problems.push('legacyPerformancePatches:true 未放行全部补丁');
      for (const [flag, ids] of [
        ['wideRead', [22]], ['wideToolOutput', [19]], ['deepSubagents', [23]],
        ['presetFetch', [24]], ['rewindResetTodos', [75]], ['disableRepeatReminder', [18]],
        ['replacePromptEveryStep', [55, 72]],
      ]) {
        const on = new Set(policy.selectPatches(ALL_PATCHES, { [flag]: true }).map((p) => p.id));
        for (const id of ids) if (!on.has(id)) problems.push(`开关 ${flag} 未放行 #${id}`);
      }
      return { ok: problems.length === 0, detail: problems.join('\n'), evidence: { selected: selected.length, skipped } };
    },
  }),

  defineRule({
    id: 'patches.baselines-target',
    area: 'patches',
    title: '契约/闸表基线与 package.json dshTarget 同版本',
    replaces: ['GOVERNANCE.md 配方 E', 'AGENTS.md 红线6'],
    run(ctx) {
      const pkg = readJson(ctx.root, 'package.json');
      const contracts = readJson(ctx.root, 'docs/patch-contracts.json');
      const gates = readJson(ctx.root, 'docs/patch-gates.json');
      const problems = [];
      if (pkg.dshTarget !== EXPECTED_PATCH_TARGET) problems.push(`dshTarget ${pkg.dshTarget} ≠ ${EXPECTED_PATCH_TARGET}`);
      if (contracts.reference?.host !== pkg.dshTarget) problems.push(`contracts.reference.host ${contracts.reference?.host} ≠ ${pkg.dshTarget}`);
      if (gates.tree?.version !== pkg.dshTarget) problems.push(`gates.tree.version ${gates.tree?.version} ≠ ${pkg.dshTarget}`);
      return { ok: problems.length === 0, detail: problems.join('; ') };
    },
  }),

  defineRule({
    id: 'patches.policy-source',
    area: 'patches',
    title: '策略模块源码保持零 I/O，默认跳过常量与约束一致',
    replaces: ['docs/patch-policy.md'],
    run(ctx) {
      const text = readText(ctx.root, 'lib/patch-policy.js', '');
      const problems = [];
      if (!text) problems.push('lib/patch-policy.js 缺失');
      if (/\b(?:fs|child_process)\b/.test(text)) problems.push('lib/patch-policy.js 不应引入 fs/child_process');
      if (!text.includes('export function selectPatches')) problems.push('缺少 selectPatches');
      return { ok: problems.length === 0, detail: problems.join('; ') };
    },
  }),
];
