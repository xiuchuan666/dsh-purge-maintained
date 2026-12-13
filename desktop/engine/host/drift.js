/**
 * 漂移诊断：把 core.patchStatus() 的机器状态翻成「人话 + 四级证据」。
 *
 * 为什么单独一层：patchStatus 只回答「这条补丁现在是什么状态」，
 * 而用户真正要判断的是「我这台机器到底能不能算验证过」。
 * 四级证据（契约 / 实打 / 冒烟 / 真机）就是把这个判断显式化 ——
 * 不允许合并成一句「已支持」，因为四种说法的可信度差着数量级。
 */

import { applyOverridesToPatches, readAnchorOverrides, overridesPath } from "./anchor-overrides.js";

/** 诊断四态 + core 实际会吐的旁支状态。顺序即展示优先级。 */
export const DIAG_STATUSES = Object.freeze([
  "applied",
  "pending",
  "drifted",
  "missing_file",
  "unmatched",
  "skipped",
  "na",
]);

const REASONS = Object.freeze({
  applied: "原文已对齐（pattern 已命中或产物 marker 已在）",
  pending: "原文还在，补丁尚未应用",
  drifted: "原文未匹配，宿主版本可能已变",
  missing_file: "目标文件不存在，宿主布局可能已变",
  unmatched: "严格补丁未匹配到原文，需人工确认",
  skipped: "本宿主不适用或已被官方搬走（softFiles）",
  na: "该补丁不适用于当前宿主",
});

const UNKNOWN_REASON = "宿主返回了未知状态，按待处理计";

function reasonFor(status, override) {
  const base = REASONS[status] || UNKNOWN_REASON;
  if (!override) return base;
  // 覆盖表的候选已参与本次 patchStatus，所以这里的结论是「含外部锚点」的结论。
  return `${base}（已计入外部锚点覆盖）`;
}

function statusOf(map, id) {
  if (!map || typeof map !== "object") return "pending";
  const key = String(id);
  const raw = map[key] !== undefined ? map[key] : map[Number(key)];
  const value = typeof raw === "string" ? raw.trim() : "";
  // 没吐状态 = 这条还没跑过，按待处理算，不能当成已通过。
  return value || "pending";
}

/** 不计入分母的状态：这些补丁在当前宿主上根本没有可对齐的原文。 */
const NON_APPLICABLE = new Set(["na", "skipped"]);

function fail(error, extra = {}) {
  return {
    ok: false,
    total: 0,
    applied: 0,
    pending: 0,
    drifted: 0,
    missingFile: 0,
    overridden: 0,
    applicable: 0,
    notApplicable: 0,
    rows: [],
    error,
    ...extra,
  };
}

/**
 * 逐条诊断。
 *
 * deps: { core, log }，core 是 lib/core.js 命名空间。
 * options: { dshHome?, aiBase?, patches?, dryrun?, realHost?, confirmed? }
 *
 * 任何异常都折成 { ok: false, error }，不往上抛 —— 这是状态页背后的调用，
 * 一个读不到的宿主不该把整个桌面端打挂。
 */
export async function diagnose(deps, options = {}) {
  const core = deps && deps.core ? deps.core : null;
  const log = deps && typeof deps.log === "function" ? deps.log : null;
  if (!core) return fail("缺少 deps.core，无法读取补丁状态");
  if (typeof core.patchStatus !== "function") return fail("deps.core.patchStatus 不可用");

  const patches = Array.isArray(options.patches) && options.patches.length
    ? options.patches
    : Array.isArray(core.ALL_PATCHES)
      ? core.ALL_PATCHES
      : null;
  if (!patches) return fail("deps.core.ALL_PATCHES 不可用");

  let dshHome = typeof options.dshHome === "string" ? options.dshHome : "";
  if (!dshHome && typeof core.findDshHome === "function") {
    try {
      dshHome = core.findDshHome() || "";
    } catch {
      dshHome = "";
    }
  }

  const read = readAnchorOverrides(dshHome);
  const merged = applyOverridesToPatches(patches, read.overrides);

  let aiBase = typeof options.aiBase === "string" ? options.aiBase : "";
  if (!aiBase && typeof core.findAiBase === "function") {
    try {
      aiBase = core.findAiBase() || "";
    } catch {
      aiBase = "";
    }
  }

  let statusMap = {};
  try {
    // 传合并后的补丁数组：覆盖表必须真正参与判定，否则「诊断说漂移、apply 说打上了」。
    statusMap = await core.patchStatus(aiBase, merged.patches);
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    if (log) log("warn", `host.diagnose: patchStatus 失败 ${message}`);
    return fail(`patchStatus 失败：${message}`, { aiBase, dshHome });
  }
  if (!statusMap || typeof statusMap !== "object") {
    return fail("patchStatus 未返回状态表", { aiBase, dshHome });
  }

  const rows = [];
  let applied = 0;
  let pending = 0;
  let drifted = 0;
  let missingFile = 0;
  let overridden = 0;
  let notApplicable = 0;
  for (const patch of merged.patches) {
    if (!patch || typeof patch !== "object") continue;
    const id = patch.id;
    const override = patch.__override === true;
    const status = statusOf(statusMap, id);
    if (status === "applied") applied += 1;
    else if (status === "pending") pending += 1;
    else if (status === "drifted") drifted += 1;
    else if (status === "missing_file") missingFile += 1;
    if (NON_APPLICABLE.has(status)) notApplicable += 1;
    if (override) overridden += 1;
    const row = {
      id,
      name: typeof patch.name === "string" ? patch.name : String(id ?? ""),
      layer: typeof patch.layer === "string" ? patch.layer : "",
      status,
      reason: reasonFor(status, override),
      override,
    };
    if (override && typeof patch.__overrideNote === "string" && patch.__overrideNote) {
      row.overrideNote = patch.__overrideNote;
    }
    rows.push(row);
  }

  if (log && drifted > 0) log("warn", `host.diagnose: ${drifted} 条补丁原文未匹配（上游可能已变）`);

  return {
    ok: true,
    total: rows.length,
    applied,
    pending,
    drifted,
    missingFile,
    overridden,
    rows,
    // total 含不适用项；applicable 才是「本宿主真该对齐」的分母，证据分级按它判。
    applicable: rows.length - notApplicable,
    notApplicable,
    // 以下是调用上下文，evidenceLevel 用它判定证据级别；不属于契约必填字段。
    aiBase,
    dshHome,
    overridesPath: overridesPath(dshHome),
    overrideError: read.ok ? "" : read.error,
    // 只回合并条数，不回合并后的补丁数组：那是几百 KB 的对象，塞进 /api/host/diagnose 没人用。
    merged: merged.merged,
    evidence: {
      dryrun: options.dryrun === true,
      realHost: options.realHost === true,
      // 真机证据必须有人点头；显式传 confirmed:false 就不算。
      confirmed: options.confirmed !== false,
    },
  };
}

/**
 * 四级证据判定。判据写在 detail 里，不允许只给一个 level 让用户猜。
 *
 * 顺序（前面的压过后面的）：
 *   1. 诊断本身失败 / 有漂移 / 还有待应用 → contract（还没对齐）
 *   2. dryrun → dryrun（隔离树实打，但不是这台机器）
 *   3. realHost 且人工确认 → real（真机人工验收）
 *   4. 全 applied → smoke（真宿主跑过一遍，漂移 0）
 */
export function evidenceLevel(diagnoseResult, options = {}) {
  const result = diagnoseResult && typeof diagnoseResult === "object" ? diagnoseResult : null;
  if (!result) {
    return { level: "contract", detail: "没有诊断结果，只能算契约级：接口形状对齐，尚未在宿主上验证" };
  }
  const flags = { ...(result.evidence || {}), ...(options || {}) };
  if (result.ok === false) {
    return {
      level: "contract",
      detail: `诊断失败（${result.error || "未知原因"}），停在契约级：接口形状对齐，宿主状态未验证`,
    };
  }
  const drifted = Number(result.drifted) || 0;
  const pending = Number(result.pending) || 0;
  const missingFile = Number(result.missingFile) || 0;
  const applied = Number(result.applied) || 0;
  const total = Number(result.total) || 0;
  // 分母用 applicable：na / skipped 的补丁在本宿主上没有可对齐的原文，
  // 拿 total 当分母会让「宿主根本没这个文件」的机器永远到不了 smoke。
  const applicable = Number.isFinite(Number(result.applicable)) ? Number(result.applicable) : total;
  const overridden = Number(result.overridden) || 0;
  const overrideNote = overridden > 0 ? `，其中 ${overridden} 条靠外部锚点覆盖命中` : "";

  if (drifted > 0) {
    return {
      level: "contract",
      detail: `仍有 ${drifted}/${applicable} 条补丁原文未匹配（漂移），只算契约级：接口形状对齐，宿主尚未对齐${overrideNote}`,
    };
  }
  if (pending > 0) {
    return {
      level: "contract",
      detail: `还有 ${pending}/${applicable} 条补丁待应用，只算契约级：先应用再看漂移${overrideNote}`,
    };
  }
  if (missingFile > 0) {
    return {
      level: "contract",
      detail: `有 ${missingFile}/${applicable} 条补丁目标文件缺失，只算契约级：宿主布局未确认${overrideNote}`,
    };
  }
  if (flags.dryrun === true) {
    return {
      level: "dryrun",
      detail: `隔离树实打通过（applied ${applied}/${applicable}，漂移 0），但验证对象是隔离副本，不是这台机器的宿主${overrideNote}`,
    };
  }
  if (flags.realHost === true && flags.confirmed !== false) {
    return {
      level: "real",
      detail: `真机人工验收：applied ${applied}/${applicable}，漂移 0，且已由人确认宿主行为正常${overrideNote}`,
    };
  }
  if (applicable > 0 && applied === applicable) {
    return {
      level: "smoke",
      detail: `真宿主冒烟通过：applied ${applied}/${applicable}，漂移 0，尚未做人工验收${overrideNote}`,
    };
  }
  return {
    level: "contract",
    detail: `applied ${applied}/${applicable}，没有可判定的通过态，只算契约级${overrideNote}`,
  };
}
