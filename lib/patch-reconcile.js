// 补丁策略对账（独立小模块，重依赖由调用方注入 core；不 import core/index）。
//
// 场景：旧版 1.1.122 默认把 #18/#19/#22/#23/#24/#75 都打上了。升级到带策略层的新版本后，
// 这些补丁默认不再打；如果直接按“跳过”处理，旧痕迹会留在宿主文件里，等于策略没生效。
// 这里负责检测并还原：只针对「策略跳过但宿主上仍是 applied」的补丁，先 revertAll 回官方原文，
// 再按当前策略重打保留集合。对没有旧痕迹的宿主零副作用。

import { selectPatches, skippedPatches } from "./patch-policy.js";

/** 宿主上仍然带着旧版打上的、策略已跳过的补丁 id。 */
export async function skippedAppliedOnHost(core, aiBase, config = {}) {
  if (!core || !aiBase) return [];
  const skipped = skippedPatches(core.ALL_PATCHES || [], config);
  if (skipped.length === 0) return [];
  if (typeof core.patchStatus !== "function") return [];
  let status = null;
  try { status = await core.patchStatus(aiBase, skipped); } catch { return []; }
  if (!status || typeof status !== "object") return [];
  onHost: {
    // 只认「确实打过」的两种状态；pending 说明还没打（本来就是官方原文），无需还原。
  }
  return skipped
    .filter((p) => status[p.id] === "applied" || status[p.id] === "already")
    .map((p) => p.id);
}

/**
 * 按当前策略对账并应用。如果宿主上有旧版留下的跳过补丁痕迹，先还原官方原文，
 * 再把当前 selected 补丁打回去；否则直接 applyPatchesAllHosts(selected)。
 * 返回 multi（带 reconciledSkipped 字段方便状态页/日志）。
 */
export async function applyPolicyPatches(core, config = {}, options = {}, aiBase = "") {
  const selected = selectPatches(core.ALL_PATCHES || [], config);
  let base = aiBase;
  if (!base && typeof core.findAiBase === "function") {
    try { base = core.findAiBase() || ""; } catch { base = ""; }
  }
  let reconciled = [];
  if (base && typeof core.revertAll === "function") {
    const bases = [base];
    if (typeof core.enumeratePatchAiBases === "function") {
      try {
        const all = core.enumeratePatchAiBases({ discover: options.forApply === true });
        for (const b of Array.isArray(all) ? all : []) {
          if (b && !bases.includes(b)) bases.push(b);
        }
      } catch { /* 多宿主枚举失败退回 base */ }
    }
    let revertFailed = false;
    const done = new Set();
    for (const b of bases) {
      const ids = await skippedAppliedOnHost(core, b, config);
      if (!ids.length) continue;
      for (const id of ids) done.add(id);
      try {
        // 宿主自升级会换掉当前文件但旧 bak 还是上一版；不刷新 bak 直接 revertAll
        // 会把新宿主写回旧版（与 lib/reapply.js 的同一道防护对齐）。
        if (typeof core.refreshStaleBaksForUpgrade === "function") core.refreshStaleBaksForUpgrade(b);
      } catch { /* 刷新失败不阻断主流程 */ }
      try {
        await core.revertAll(b, {
          preserveClientBundles: options.preserveClientBundles === true,
        });
      } catch { revertFailed = true; break; }
    }
    if (!revertFailed) reconciled = [...done].sort((a, b) => a - b);
  }
  const multi = await core.applyPatchesAllHosts(selected, options);
  if (reconciled.length && multi && typeof multi === "object") {
    try { multi.reconciledSkipped = reconciled; } catch { /* ignore */ }
  }
  return multi;
}

/** 只读：给状态页标出“旧版痕迹仍在”的数量（不写盘）。 */
export async function reconcilePreview(core, aiBase, config = {}) {
  const ids = await skippedAppliedOnHost(core, aiBase, config);
  return { needed: ids.length > 0, ids };
}
