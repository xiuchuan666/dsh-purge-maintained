// 破甲运行时静态契约（armor）：把「事件形状判据只能有一个来源」变成可执行规则。
//
// 背景：历史上 drift-guard / nv-runtime / refusal-retry 各自手写 kind 过滤，漏掉
// runtime-context / legacy data.message.source 形状，导致归一化打错目标、拒答记忆错域、
// 预热门控失效。行为由 test-host-contract-shapes.mjs 等契约测试守着；这里只钉
// 「这些模块必须 import message-source.js」「夹具入口必须存在且导出构造器」。
import { readText, exists } from '../common.mjs';
import { defineRule } from '../rules-engine.mjs';

export const SHAPE_READERS = Object.freeze([
  'lib/drift-guard.js',
  'lib/input-normalize.js',
  'lib/stream-guard.js',
  'lib/nv-runtime.js',
  'lib/continue-retry.js',
  'lib/refusal-retry.js',
]);

export const CONTRACT_FIXTURES = Object.freeze([
  'scripts/host-fixtures.mjs',
  'scripts/test-host-contract-shapes.mjs',
  'scripts/test-waterfall-contract.mjs',
  'scripts/test-stream-guard-contract.mjs',
]);

export const armorRules = [
  defineRule({
    id: 'armor.host-shape-readers',
    area: 'armor',
    title: '读 user/message 的破甲运行时模块必须走 message-source.js 统一判据',
    run(ctx) {
      const problems = [];
      for (const rel of SHAPE_READERS) {
        if (!exists(ctx.root, rel)) {
          problems.push(`缺文件 ${rel}`);
          continue;
        }
        const src = readText(ctx.root, rel, '');
        if (!/from\s+["']\.\/message-source\.js["']/.test(src)) {
          problems.push(`${rel} 未 import ./message-source.js（禁止手写 kind 过滤）`);
        }
      }
      return { ok: problems.length === 0, detail: problems.join('\n'), evidence: { readers: SHAPE_READERS.length } };
    },
  }),
  defineRule({
    id: 'armor.contract-fixtures',
    area: 'armor',
    title: '宿主形状/瀑布/流式破甲契约测试与夹具必须常驻并可被 npm test 发现',
    run(ctx) {
      const problems = [];
      for (const rel of CONTRACT_FIXTURES) {
        if (!exists(ctx.root, rel)) problems.push(`缺契约文件 ${rel}`);
      }
      const fx = readText(ctx.root, 'scripts/host-fixtures.mjs', '');
      for (const sym of ['SOURCE_KINDS', 'userMessageEvent', 'assistantMessageEvent', 'runtimeContextMessage', 'decisionWithRuntimeTail', 'isValidInjectableMessage']) {
        if (!new RegExp(`export\\s+(?:const|function|async function)\\s+${sym}\\b`).test(fx)) {
          problems.push(`scripts/host-fixtures.mjs 缺导出 ${sym}`);
        }
      }
      return { ok: problems.length === 0, detail: problems.join('\n'), evidence: { fixtures: CONTRACT_FIXTURES.length } };
    },
  }),
];
