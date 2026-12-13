/**
 * 把 core.gatherState() 的原始状态压成桌面 GUI 需要的稳定视图模型。
 *
 * 这一层故意不 import 任何 core 模块：状态字段来自宿主探测，形状随版本变化，
 * 但 UI 只认这里输出的字段。测试可以直接喂假 state，不需要碰真实安装。
 */

const VALID_STATES = new Set([
  "applied",
  "already",
  "pending",
  "drifted",
  "unmatched",
  "skipped",
  "missing_file",
  "off",
  "na",
  "failed",
  "pattern_not_found",
  "read_error",
]);

export const STATUS_LABELS = Object.freeze({
  applied: "已应用",
  already: "已最新",
  pending: "待应用",
  drifted: "已漂移",
  unmatched: "未匹配",
  skipped: "已跳过",
  missing_file: "文件缺失",
  off: "未启用",
  na: "不适用",
  failed: "失败",
  pattern_not_found: "原文未匹配",
  read_error: "读取失败",
});

export function statusLabel(status) {
  return STATUS_LABELS[status] || String(status || "未知");
}

export function buildStatusView(state = {}, allPatches = [], meta = {}) {
  const byId = new Map();
  for (const patch of allPatches || []) {
    const id = Number(patch && patch.id);
    if (Number.isFinite(id)) byId.set(id, patch);
  }

  const sourceRows = Array.isArray(state.display_patches) ? state.display_patches : [];
  const rows = sourceRows.map((row) => {
    const id = Number(row && row.id);
    const patch = byId.get(id);
    const status = VALID_STATES.has(row && row.status) ? row.status : (row && row.status) || "na";
    return {
      id: Number.isFinite(id) ? id : String(row && row.id),
      ids: Array.isArray(row && row.ids) ? row.ids.map(Number).filter(Number.isFinite) : [],
      name: (patch && patch.name) || `patch-${row && row.id}`,
      layer: (patch && patch.layer) || (row && row.layer) || "",
      status,
      statusLabel: statusLabel(status),
    };
  });

  const applied = firstFinite(state.display_applied, state.patches_applied, 0);
  const pending = firstFinite(state.display_pending, state.patches_pending, 0);
  const skipped = firstFinite(state.display_skipped, state.patches_skipped, 0);
  const drifted = firstFinite(state.display_drifted, state.patches_drifted, 0);
  const total = firstFinite(state.display_total, rows.length || state.patches_total, 0);
  const ready = firstFinite(state.display_ready, applied + skipped, applied);

  return {
    app: {
      version: String(meta.appVersion || ""),
      pluginVersion: String(meta.pluginVersion || ""),
      surface: String(state.surface || meta.surface || ""),
      platform: process.platform,
      dataDir: String(meta.dataDir || ""),
      generatedAt: new Date().toISOString(),
    },
    host: {
      found: Boolean(state.ai_base),
      version: String(state.host_version || state.hostVersion || ""),
      supported: state.host_supported !== false,
      target: String(state.host_target || ""),
      desktopExe: String(state.desktop_exe || ""),
      desktopInstall: String(state.desktop_install || ""),
      aiBase: String(state.ai_base || ""),
      aiBaseScope: String(state.ai_base_scope || "none"),
      dshHome: String(state.dsh_home || ""),
      asarSealed: state.asar_still_sealed === true,
    },
    counts: {
      applied,
      pending,
      skipped,
      drifted,
      total,
      ready,
      percent: total > 0 ? Math.round((ready / total) * 100) : 0,
    },
    patches: rows,
    prompt: {
      path: String(state.override_path || ""),
      status: String(state.override_status || ""),
      source: String(state.prompt_source || ""),
    },
    backup: state.has_backup === true,
    shim: {
      scope: String(state.shim_scope || "none"),
      cmd: String(state.shim_cmd || "missing"),
      ps1: String(state.shim_ps1 || "missing"),
      bin: String(state.shim_bin || "missing"),
      dir: String(state.shim_dir || ""),
    },
    integrity: {
      hostIntegrity: state.hostIntegrity || null,
      lastInstall: state.lastInstall || null,
      profileVersion: state.profileVersion || "",
      slotLength: state.slotLength,
      openSlotLength: state.openSlotLength,
      runtimePayload: state.runtime_payload || null,
      desktopRuntimes: Array.isArray(state.desktop_runtimes) ? state.desktop_runtimes : [],
    },
    files: normalizeFiles(state.files),
  };
}

function firstFinite(...values) {
  for (const value of values) {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

function normalizeFiles(files) {
  const out = {};
  if (!files || typeof files !== "object") return out;
  for (const [key, value] of Object.entries(files)) {
    out[key] = Array.isArray(value) ? value.map(String) : String(value || "");
  }
  return out;
}
