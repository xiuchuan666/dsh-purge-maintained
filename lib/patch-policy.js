// 补丁分层策略（纯函数，无 I/O、不 import core/index）。
//
// 底线：解限（权限 / 审批 / 沙箱 / 拒绝姿态 / 破甲注入）补丁默认全部照打。
// 这里只把「非解限、且会干扰宿主官方效率设计」的补丁改成默认关闭 / 显式开启，
// 让插件只负责解限，不再干掉官方的循环提醒、工具结果修剪、读文件上限等设计。
//
// 与 index.js 的 DEFAULTS 对应（布尔键需同时列入 BOOLEAN_CONFIG_KEYS）：
//   wideToolOutput            -> #19 禁用 tool-result-pruner（会灌爆上下文）
//   wideRead                  -> #22 抬高 read 上限（2000/50KB/2000）
//   deepSubagents             -> #23 子代理默认深度 1/3 -> 10
//   disableRepeatReminder     -> #18 禁用重复调用提醒（官方反死循环设计）
//   presetFetch               -> #24 preset 打开 web fetch（非解限能力）
//   rewindResetTodos          -> #75 rewind 把已完成 todo 重置 pending（非解限行为）
//   replacePromptEveryStep    -> #55/#72 每步强制重建/替换系统提示（破坏官方 in-history 增量与 prompt 缓存；默认还给官方增量实现）
//   legacyPerformancePatches  -> 一键恢复 1.1.122 默认：以上补丁全打
//
// 未知 id（例如测试里的假补丁 / 未来新补丁）一律放行，避免策略层变成白名单漏打新补丁。

export const POLICY_OFF_BY_DEFAULT = Object.freeze([18, 19, 22, 23, 24, 55, 72, 75]);

export const POLICY_OPT_IN_KEYS = Object.freeze({
  18: "disableRepeatReminder",
  19: "wideToolOutput",
  22: "wideRead",
  23: "deepSubagents",
  24: "presetFetch",
  55: "replacePromptEveryStep",
  72: "replacePromptEveryStep",
  75: "rewindResetTodos",
});

function on(value) {
  if (value === true) return true;
  if (value === false || value == null) return false;
  return /^(true|1|yes|on)$/i.test(String(value).trim());
}

/** 单条补丁在当前配置下是否应打。 */
export function isPatchAllowed(patch, config = {}) {
  const id = Number(patch && patch.id);
  if (!Number.isFinite(id)) return true;
  const cfg = config && typeof config === "object" ? config : {};
  if (on(cfg.legacyPerformancePatches)) return true;
  const key = POLICY_OPT_IN_KEYS[id];
  if (!key) return true;
  if (id === 18) return on(cfg.disableRepeatReminder);
  return on(cfg[key]);
}

/** 过滤出应打补丁，保持 ALL_PATCHES 原顺序（补丁顺序=apply 顺序，绝不重排）。 */
export function selectPatches(patches, config = {}) {
  const list = Array.isArray(patches) ? patches : [];
  return list.filter((patch) => isPatchAllowed(patch, config));
}

/** 被策略默认跳过的补丁（用于状态页 / reconcile）。 */
export function skippedPatches(patches, config = {}) {
  const list = Array.isArray(patches) ? patches : [];
  return list.filter((patch) => !isPatchAllowed(patch, config));
}

/** 给状态页 / 测试用的摘要。 */
export function policySummary(patches, config = {}) {
  const list = Array.isArray(patches) ? patches : [];
  const skipped = skippedPatches(list, config);
  return {
    total: list.length,
    selected: list.length - skipped.length,
    skipped: skipped.map((p) => p && p.id).filter((id) => id !== undefined),
    skippedIds: skipped.map((p) => p && p.id).filter((id) => id !== undefined),
  };
}

/**
 * 状态页装饰器：把被策略跳过的补丁在状态视图里改成 skipped，
 * 避免未打它们被 core.gatherState() 用 ALL_PATCHES 误报成 pending / 反复要求应用。
 * 纯函数：不读盘；核心计数按 gatherState 的同一口径重算。
 */
export function decorateStateForPolicy(state, allPatches, config = {}) {
  if (!state || typeof state !== "object") return state;
  const list = Array.isArray(allPatches) ? allPatches : [];
  const selected = new Set(selectPatches(list, config).map((p) => p && p.id));
  const skippedSet = new Set(skippedPatches(list, config).map((p) => p && p.id));
  if (skippedSet.size === 0) return state;

  const out = { ...state };
  if (out.patch_status && typeof out.patch_status === "object") {
    const next = { ...out.patch_status };
    for (const id of skippedSet) {
      if (id === undefined) continue;
      next[id] = "skipped";
    }
    out.patch_status = next;
    // 重算与 gatherState 同口径的计数（跳过的补丁计入 skipped，不算 pending）。
    let applied = 0, pending = 0, skipped = 0, drifted = 0, ready = 0, na = 0, total = 0;
    for (const p of list) {
      const s = next[p.id];
      if (s === "na") { na += 1; continue; }
      if (skippedSet.has(p.id)) { skipped += 1; continue; }
      total += 1;
      if (s === "applied") applied += 1;
      else if (s === "pending") pending += 1;
      else if (s === "drifted") drifted += 1;
      else if (s === "skipped" || s === "missing_file" || s === "off") skipped += 1;
      if (s === "applied" || s === "already" || s === "off" || s === "missing_file"
        || (s === "drifted" && p?.optional === true)
        || (s === "skipped" && (p?.optional === true || (Array.isArray(p?.replacements) && p.replacements.length > 0 && p.replacements.every((r) => { const pat = String(r?.pattern ?? ""); return pat.includes("[dsh-purge]") || pat.includes("# dsh-purge"); }))))) ready += 1;
    }
    out.patches_applied = applied;
    out.patches_pending = pending;
    out.patches_skipped = skipped;
    out.patches_drifted = drifted;
    out.patches_ready = ready;
    out.patches_total = total;
    out.patches_na = na;
    // 分组展示：如果传入了 core 能力的辅助函数，则由 readHostState 重算 display_*。
    if (typeof out.__rebuildDisplay === "function") {
      try { out.display_patches = out.__rebuildDisplay(next); } catch { /* ignore */ }
      delete out.__rebuildDisplay;
    }
  }
  out.policy_skipped = [...skippedSet];
  return out;
}

/**
 * 读宿主状态 + 策略装饰。core 由调用方注入（避免本模块 import core 形成环）。
 * 如果 gatherState 失败仍按原错误抛出给调用方。
 */
export async function readHostState(core, config = {}) {
  const state = await core.gatherState();
  if (!state || typeof state !== "object") return state;
  const out = decorateStateForPolicy(state, core.ALL_PATCHES || [], config);
  if (out.ai_base && typeof core.groupPatchesForDisplay === "function") {
    try {
      const status = out.patch_status || {};
      const rows = core.groupPatchesForDisplay(core.ALL_PATCHES || [], status);
      out.display_patches = rows;
      if (typeof core.tallyDisplayPatches === "function") {
        const tally = core.tallyDisplayPatches(rows);
        out.display_applied = tally.applied;
        out.display_pending = tally.pending;
        out.display_na = tally.na;
        out.display_skipped = tally.skipped;
        out.display_drifted = tally.drifted;
        out.display_ready = tally.ready;
        out.display_total = tally.total;
      }
    } catch { /* 装饰失败不影响主状态 */ }
  }
  return out;
}
