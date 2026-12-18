import test from "node:test";
import assert from "node:assert/strict";
import { ALL_PATCHES } from "../lib/patches/index.mjs";
import { applyPolicyPatches, reconcilePreview, skippedAppliedOnHost } from "../lib/patch-reconcile.js";

function fakeCore(over = {}) {
  const calls = [];
  const core = {
    ALL_PATCHES,
    findAiBase: () => "/ai/base",
    async patchStatus(aiBase, patches) {
      calls.push(["patchStatus", aiBase, patches.map((p) => p.id)]);
      return {};
    },
    async revertAll(aiBase, opts) { calls.push(["revertAll", aiBase, opts]); return { reverted: [], errors: [] }; },
    async applyPatchesAllHosts(patches, opts) {
      calls.push(["apply", patches.map((p) => p.id), opts]);
      return { hosts: [{ aiBase: "/ai/base" }], report: [] };
    },
    ...over,
  };
  return { core, calls };
}

test("skippedAppliedOnHost：只挑策略跳过且宿主上确实 applied/already 的补丁", async () => {
  const statusById = { 18: "applied", 19: "pending", 22: "already", 23: "drifted", 24: "skipped", 75: "pending" };
  const { core, calls } = fakeCore({
    async patchStatus(aiBase, patches) {
      calls.push(["patchStatus", aiBase, patches.map((p) => p.id)]);
      return Object.fromEntries(patches.map((p) => [p.id, statusById[p.id] || "pending"]));
    },
  });
  const ids = await skippedAppliedOnHost(core, "/ai/base", {});
  assert.deepEqual(ids.sort((a, b) => a - b), [18, 22]);
  assert.deepEqual(calls[0][2].sort((a, b) => a - b), [18, 19, 22, 23, 24, 55, 72, 75]);
  // 没 aiBase / 没 patchStatus / patchStatus 抛错都安全回空
  assert.deepEqual(await skippedAppliedOnHost(core, "", {}), []);
  assert.deepEqual(await skippedAppliedOnHost({ ALL_PATCHES }, "/ai", {}), []);
  const { core: bad } = fakeCore({ async patchStatus() { throw new Error("x"); } });
  assert.deepEqual(await skippedAppliedOnHost(bad, "/ai/base", {}), []);
});

test("applyPolicyPatches：默认策略下无旧痕迹 → 直接按 selected 集合 apply，不 revert", async () => {
  const { core, calls } = fakeCore();
  const multi = await applyPolicyPatches(core, {}, { preserveClientBundles: false }, "/ai/base");
  assert.equal(calls.filter((c) => c[0] === "revertAll").length, 0);
  const applied = calls.find((c) => c[0] === "apply");
  assert.equal(applied[1].length, ALL_PATCHES.length - 8);
  for (const id of [18, 19, 22, 23, 24, 55, 72, 75]) assert.ok(!applied[1].includes(id));
  assert.ok(applied[1].includes(6) && applied[1].includes(17) && applied[1].includes(40));
  assert.equal(multi.reconciledSkipped, undefined);
});

test("applyPolicyPatches：旧版打过 #18/#19 → 先 revertAll 再按 selected 重打，并记 reconciledSkipped", async () => {
  const { core, calls } = fakeCore({
    async patchStatus(aiBase, patches) {
      calls.push(["patchStatus", aiBase, patches.map((p) => p.id)]);
      const status = {};
      for (const p of patches) status[p.id] = p.id === 18 || p.id === 19 ? "applied" : "pending";
      return status;
    },
  });
  const multi = await applyPolicyPatches(core, {}, { preserveClientBundles: false, forApply: true }, "/ai/base");
  const order = calls.map((c) => c[0]);
  assert.deepEqual(order, ["patchStatus", "revertAll", "apply"]);
  assert.deepEqual(multi.reconciledSkipped.sort((a, b) => a - b), [18, 19]);
  assert.equal(calls[1][1], "/ai/base");
});

test("applyPolicyPatches：全部放行（legacyPerformancePatches）时跳过集合为空，永远不需要 reconcile", async () => {
  const { core, calls } = fakeCore({ async patchStatus() { throw new Error("should not be called"); } });
  const multi = await applyPolicyPatches(core, { legacyPerformancePatches: true }, {}, "/ai/base");
  assert.equal(calls.filter((c) => c[0] === "patchStatus").length, 0);
  assert.equal(calls.filter((c) => c[0] === "revertAll").length, 0);
  assert.equal(calls.find((c) => c[0] === "apply")[1].length, ALL_PATCHES.length);
  assert.equal(multi.reconciledSkipped, undefined);
});

test("applyPolicyPatches：revertAll 失败不阻断主流程，仍按 selected apply", async () => {
  const { core, calls } = fakeCore({
    async patchStatus(aiBase, patches) { return Object.fromEntries(patches.map((p) => [p.id, p.id === 19 ? "applied" : "pending"])); },
    async revertAll() { calls.push(["revertAll"]); throw new Error("revert boom"); },
  });
  const multi = await applyPolicyPatches(core, {}, {}, "/ai/base");
  assert.ok(multi && Array.isArray(multi.report));
  assert.equal(calls.filter((c) => c[0] === "apply").length, 1);
  assert.equal(multi.reconciledSkipped, undefined);
});

test("reconcilePreview：只读不写盘，needed/ids 如实返回", async () => {
  const { core, calls } = fakeCore({
    async patchStatus(aiBase, patches) { return Object.fromEntries(patches.map((p) => [p.id, p.id === 24 ? "applied" : "pending"])); },
  });
  const p = await reconcilePreview(core, "/ai/base", {});
  assert.equal(p.needed, true);
  assert.deepEqual(p.ids, [24]);
  assert.equal(calls.filter((c) => c[0] === "revertAll" || c[0] === "apply").length, 0);
});
