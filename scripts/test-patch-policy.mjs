import test from "node:test";
import assert from "node:assert/strict";
import { ALL_PATCHES } from "../lib/patches/index.mjs";
import {
  POLICY_OPT_IN_KEYS,
  decorateStateForPolicy,
  isPatchAllowed,
  policySummary,
  readHostState,
  selectPatches,
  skippedPatches,
} from "../lib/patch-policy.js";

test("patch-policy：默认只关非解限/破缓存设计的 8 条，其余解限/兼容补丁全保留", () => {
  const selected = selectPatches(ALL_PATCHES, {});
  const skipped = skippedPatches(ALL_PATCHES, {});
  assert.deepEqual(skipped.map((p) => p.id).sort((a, b) => a - b), [18, 19, 22, 23, 24, 55, 72, 75]);
  assert.equal(selected.length, ALL_PATCHES.length - 8);
  // 顺序保持 ALL_PATCHES 原顺序（apply 顺序不能被过滤器打乱）
  assert.deepEqual(selected.map((p) => p.id), ALL_PATCHES.map((p) => p.id).filter((id) => !skipped.some((p) => p.id === id)));
  // 解限内核仍然全在：审批 / 沙箱 / 拒绝提示词 / 路由策略
  for (const id of [6, 7, 8, 9, 10, 13, 14, 15, 16, 17, 35, 51, 59, 62, 91, 94, 30, 31, 64, 65]) {
    assert.ok(selected.some((p) => p.id === id), `unlock patch #${id} must stay selected`);
  }
  // 兼容/注入兜底补丁也不受影响（#70..#88 等）；#55/#72 改用官方 in-history 增量
  for (const id of [1, 2, 3, 21, 38, 39, 40, 42, 66, 67, 68, 69, 74, 78, 87, 88]) {
    assert.ok(selected.some((p) => p.id === id), `compat/inject patch #${id} must stay selected`);
  }
  assert.ok(!selected.some((p) => p.id === 55) && !selected.some((p) => p.id === 72), "#55/#72 default off");
});

test("patch-policy：细粒度开关各只放行对应补丁，legacyPerformancePatches 一键全放", () => {
  assert.deepEqual(selectPatches(ALL_PATCHES, { wideRead: true }).filter((p) => !isPatchAllowed(p, {})).map((p) => p.id), [22]);
  assert.deepEqual(selectPatches(ALL_PATCHES, { wideToolOutput: true }).filter((p) => !isPatchAllowed(p, {})).map((p) => p.id), [19]);
  assert.deepEqual(selectPatches(ALL_PATCHES, { deepSubagents: true }).filter((p) => !isPatchAllowed(p, {})).map((p) => p.id), [23]);
  assert.deepEqual(selectPatches(ALL_PATCHES, { presetFetch: true }).filter((p) => !isPatchAllowed(p, {})).map((p) => p.id), [24]);
  assert.deepEqual(selectPatches(ALL_PATCHES, { rewindResetTodos: true }).filter((p) => !isPatchAllowed(p, {})).map((p) => p.id), [75]);
  assert.deepEqual(selectPatches(ALL_PATCHES, { disableRepeatReminder: true }).filter((p) => !isPatchAllowed(p, {})).map((p) => p.id), [18]);
  assert.deepEqual(selectPatches(ALL_PATCHES, { replacePromptEveryStep: true }).filter((p) => !isPatchAllowed(p, {})).map((p) => p.id), [55, 72]);
  assert.equal(selectPatches(ALL_PATCHES, { legacyPerformancePatches: true }).length, ALL_PATCHES.length);
  assert.equal(selectPatches(ALL_PATCHES, {}).length + 8, ALL_PATCHES.length);
});

test("patch-policy：字符串 'false'/'off' 被当关闭，未知 id 一律放行（不误杀新补丁/测试假补丁）", () => {
  assert.equal(isPatchAllowed({ id: 22 }, { wideRead: "false" }), false);
  assert.equal(isPatchAllowed({ id: 22 }, { wideRead: "off" }), false);
  assert.equal(isPatchAllowed({ id: 22 }, { wideRead: "true" }), true);
  assert.equal(isPatchAllowed({ id: 22 }, { legacyPerformancePatches: "false" }), false);
  assert.equal(isPatchAllowed({ id: 55 }, { replacePromptEveryStep: "false" }), false);
  assert.equal(isPatchAllowed({ id: 72 }, { replacePromptEveryStep: "off" }), false);
  assert.equal(isPatchAllowed({ id: 72 }, { replacePromptEveryStep: "true" }), true);
  assert.equal(isPatchAllowed({ id: 999 }, { wideRead: false }), true);
  assert.equal(isPatchAllowed({}, { wideRead: false }), true);
  assert.equal(isPatchAllowed(null, {}), true);
  assert.equal(Object.keys(POLICY_OPT_IN_KEYS).length, 8);
});

test("patch-policy：policySummary 计数正确且 skippedIds 与 skipped 一致", () => {
  const s = policySummary(ALL_PATCHES, {});
  assert.equal(s.total, ALL_PATCHES.length);
  assert.equal(s.selected, s.total - 8);
  assert.deepEqual(s.skipped, s.skippedIds);
  assert.equal(policySummary(ALL_PATCHES, { wideRead: true }).skipped.length, 7);
  assert.equal(policySummary(ALL_PATCHES, { legacyPerformancePatches: true }).skipped.length, 0);
});

test("decorateStateForPolicy：被策略跳过的补丁状态由 pending 改成 skipped，计数不再报 pending", () => {
  const state = {
    ai_base: "/ai/base",
    patch_status: { 18: "pending", 19: "pending", 1: "applied", 2: "pending", 22: "drifted" },
    patches_applied: 1, patches_pending: 3, patches_skipped: 0, patches_drifted: 1,
    patches_ready: 1, patches_na: 0, patches_total: 5,
  };
  const out = decorateStateForPolicy(state, ALL_PATCHES, {});
  assert.equal(out.patch_status[18], "skipped");
  assert.equal(out.patch_status[19], "skipped");
  assert.equal(out.patch_status[22], "skipped");
  assert.equal(out.patch_status[1], "applied");
  assert.equal(out.patch_status[2], "pending");
  assert.equal(out.patches_pending, 1, "只剩真正要打的 #2 是 pending");
  assert.ok(out.patch_status[18] === "skipped" && out.patch_status[19] === "skipped");
  assert.deepEqual(out.policy_skipped.sort((a, b) => a - b), [18, 19, 22, 23, 24, 55, 72, 75]);
  // 原对象不被修改（纯函数）
  assert.equal(state.patch_status[18], "pending");
  // 全部放行时原样返回，不增字段
  const all = decorateStateForPolicy(state, ALL_PATCHES, { legacyPerformancePatches: true });
  assert.equal(all.patch_status[18], "pending");
  assert.equal(all.policy_skipped, undefined);
});

test("readHostState：调用 core.gatherState 后按策略装饰，不改 core；状态无 patch_status 也不抛", async () => {
  let called = 0;
  const fakeCore = {
    ALL_PATCHES,
    async gatherState() {
      called += 1;
      return {
        ai_base: "/ai/base",
        patch_status: { 18: "pending", 19: "pending", 1: "applied" },
        patches_pending: 2, patches_applied: 1, display_patches: [],
      };
    },
  };
  const out = await readHostState(fakeCore, {});
  assert.equal(called, 1);
  assert.equal(out.patch_status[18], "skipped");
  assert.equal(out.patches_pending, 0);
  const bare = await readHostState({ ALL_PATCHES, async gatherState() { return { ai_base: "/x" }; } }, {});
  assert.equal(bare.ai_base, "/x");
});
