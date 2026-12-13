/**
 * 外部锚点覆盖表：$DSH_HOME/dsh-purge/anchor-overrides.json
 *
 * 为什么要有这一层：宿主（DSH）升级后原文一变，补丁里的 pattern 就整条落空，
 * 而补丁数组是冻结的（ALL_PATCHES 只许追加、顺序锁定）。把「老锚点 → 新锚点」
 * 放进用户目录的 JSON，apply / status / diagnose 三处读同一份，
 * 删文件即恢复出厂，不用改源码、不用发版。
 *
 * 覆盖语义是**追加候选**，不是替换：老宿主命中老锚点，新宿主命中新候选，
 * 同一份覆盖表可以同时服务多个宿主版本。所以合并只能往 replacements 末尾 push。
 *
 * 安全底线：坏 JSON 绝不生效。解析失败一律回空表并带 error，
 * 宁可少一条候选，也不能拿半截文件去改写宿主。
 */

import fs from "node:fs";
import path from "node:path";

/** 覆盖表相对 $DSH_HOME 的位置。导出给 server / 测试共用，避免两处拼路径。 */
export const OVERRIDES_REL = Object.freeze(["dsh-purge", "anchor-overrides.json"]);

/** 覆盖表顶层容器键。文件形如 { "patches": { "57": {...} } }。 */
export const OVERRIDES_ROOT_KEY = "patches";

/** 单条覆盖允许的字段；写盘时只保留这些，避免把 UI 的临时字段落进文件。 */
const ENTRY_FIELDS = Object.freeze(["pattern", "replacement", "note"]);

export function overridesPath(dshHome) {
  const home = typeof dshHome === "string" ? dshHome.trim() : "";
  if (!home) return "";
  return path.join(home, ...OVERRIDES_REL);
}

/**
 * 补丁 id 归一化：数字键才认。
 * 前导零会被吃掉（"057" → "57"），否则 String(patch.id) 永远查不到这条覆盖，
 * 用户写了却静默不生效，是最难查的一类问题。
 */
export function normalizePatchId(patchId) {
  if (patchId === null || patchId === undefined) return "";
  if (typeof patchId === "number") {
    return Number.isInteger(patchId) && patchId >= 0 ? String(patchId) : "";
  }
  const raw = String(patchId).trim();
  if (!/^\d+$/.test(raw)) return "";
  return String(Number(raw));
}

function emptyRead(error = "") {
  return { ok: !error, overrides: {}, error };
}

/** 只保留可用的字段；pattern 不是非空字符串的条目直接丢（残缺锚点比没有更危险）。 */
function normalizeEntry(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const pattern = typeof raw.pattern === "string" ? raw.pattern : "";
  if (!pattern.trim()) return null;
  const entry = { pattern };
  entry.replacement = typeof raw.replacement === "string" ? raw.replacement : "";
  entry.note = typeof raw.note === "string" ? raw.note : "";
  return entry;
}

/** 把任意 JSON 值压成 { "57": entry }；非数字键与非对象条目丢弃。 */
function normalizeTable(rawTable) {
  const out = {};
  if (!rawTable || typeof rawTable !== "object" || Array.isArray(rawTable)) return out;
  for (const [key, value] of Object.entries(rawTable)) {
    const id = normalizePatchId(key);
    if (!id) continue;
    const entry = normalizeEntry(value);
    if (!entry) continue;
    out[id] = entry;
  }
  return out;
}

/**
 * 读覆盖表。
 * - 文件不存在 → { ok: true, overrides: {}, error: "" }
 * - JSON 坏 / 顶层不是对象 → { ok: false, overrides: {}, error }
 * - 非数字键、缺 pattern 的条目 → 丢弃（不影响 ok）
 */
export function readAnchorOverrides(dshHome) {
  const file = overridesPath(dshHome);
  if (!file) return emptyRead();
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    // ENOENT 是正常态（没配过覆盖），其它读错误要报出来。
    if (err && (err.code === "ENOENT" || err.code === "ENOTDIR")) return emptyRead();
    return emptyRead(`读取锚点覆盖表失败：${err && err.message ? err.message : String(err)}`);
  }
  if (!text.trim()) return emptyRead();
  let doc;
  try {
    doc = JSON.parse(text);
  } catch (err) {
    return emptyRead(`锚点覆盖表不是合法 JSON（${err && err.message ? err.message : String(err)}），已忽略全部覆盖`);
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    return emptyRead("锚点覆盖表顶层必须是对象，已忽略全部覆盖");
  }
  // 契约形状是 { patches: {...} }；扁平写法 { "57": {...} } 也认，省得用户写错一层就全废。
  const rawTable = doc[OVERRIDES_ROOT_KEY] !== undefined ? doc[OVERRIDES_ROOT_KEY] : doc;
  if (rawTable && (typeof rawTable !== "object" || Array.isArray(rawTable))) {
    return emptyRead(`锚点覆盖表的 ${OVERRIDES_ROOT_KEY} 字段必须是对象，已忽略全部覆盖`);
  }
  return { ok: true, overrides: normalizeTable(rawTable), error: "" };
}

/**
 * 写盘前读取现状。坏 JSON 不阻断写入：用户既然在写，就用新内容覆盖掉坏文件
 * （读的时候已经明确忽略过它，这里再拒一次只会让人卡死）。
 */
function readDocForWrite(file) {
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return {};
  }
  if (!text.trim()) return {};
  try {
    const doc = JSON.parse(text);
    if (doc && typeof doc === "object" && !Array.isArray(doc)) return doc;
    return {};
  } catch {
    return {};
  }
}

/** 原子写：同目录 .tmp 再 rename，避免半截 JSON 让整张表失效。 */
function atomicWriteJson(file, doc) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
  try {
    fs.renameSync(tmp, file);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* 清不掉也不掩盖原始错误 */ }
    throw err;
  }
}

/**
 * 写一条覆盖。
 * 已有同 id 时**合并字段**而不是整条替换——用户第二次只想改 note 的时候，
 * 不该把上次好不容易对上的 pattern 冲掉。
 * 返回 { ok, path }；失败时额外带 error（契约里没有 error 字段，多一个不破坏调用方）。
 */
export function writeAnchorOverride(dshHome, patchId, entry) {
  const id = normalizePatchId(patchId);
  if (!id) return { ok: false, path: overridesPath(dshHome), error: `patchId 必须是数字：${String(patchId)}` };
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    return { ok: false, path: overridesPath(dshHome), error: "entry 必须是对象" };
  }
  if (typeof entry.pattern !== "string" || !entry.pattern.trim()) {
    return { ok: false, path: overridesPath(dshHome), error: "entry.pattern 必须是非空字符串" };
  }
  const file = overridesPath(dshHome);
  if (!file) return { ok: false, path: "", error: "dshHome 为空，无法定位覆盖表" };

  const doc = readDocForWrite(file);
  const current = doc[OVERRIDES_ROOT_KEY];
  let table = current && typeof current === "object" && !Array.isArray(current) ? { ...current } : {};
  // 扁平写法（顶层直接是 id → entry）在 read 里被兼容过；写入时顺手迁移到 patches 层，
  // 否则第一次写盘就会把用户手写的扁平条目挤成两套并存。
  for (const key of Object.keys(doc)) {
    if (key === OVERRIDES_ROOT_KEY) continue;
    const flatId = normalizePatchId(key);
    if (!flatId || table[flatId] !== undefined) continue;
    const entryValue = doc[key];
    if (entryValue && typeof entryValue === "object" && !Array.isArray(entryValue)) {
      table[flatId] = { ...entryValue };
    }
    delete doc[key];
  }
  const prev = table[id] && typeof table[id] === "object" && !Array.isArray(table[id]) ? table[id] : {};
  const next = { ...prev };
  // pattern 校验过了，原样写入（锚点常常靠首尾空白/缩进对齐，不能 trim）。
  next.pattern = entry.pattern;
  for (const field of ENTRY_FIELDS) {
    if (field === "pattern") continue;
    if (entry[field] === undefined) continue;
    if (typeof entry[field] !== "string") {
      return { ok: false, path: file, error: `entry.${field} 必须是字符串` };
    }
    next[field] = entry[field];
  }
  if (next.replacement === undefined) next.replacement = "";
  if (next.note === undefined) next.note = "";
  table[id] = next;
  doc[OVERRIDES_ROOT_KEY] = table;

  try {
    atomicWriteJson(file, doc);
  } catch (err) {
    return { ok: false, path: file, error: `写入锚点覆盖表失败：${err && err.message ? err.message : String(err)}` };
  }
  return { ok: true, path: file };
}

/** 删一条覆盖。键本来就不存在也返回 ok（幂等，UI 重复点不报错）。 */
export function deleteAnchorOverride(dshHome, patchId) {
  const id = normalizePatchId(patchId);
  if (!id) return { ok: false, error: `patchId 必须是数字：${String(patchId)}` };
  const file = overridesPath(dshHome);
  if (!file) return { ok: false, error: "dshHome 为空，无法定位覆盖表" };
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err && (err.code === "ENOENT" || err.code === "ENOTDIR")) return { ok: true };
    return { ok: false, error: `读取锚点覆盖表失败：${err && err.message ? err.message : String(err)}` };
  }
  let doc;
  try {
    doc = text.trim() ? JSON.parse(text) : {};
  } catch {
    // 坏文件本来就不生效（read 那边整份忽略），所以「这条覆盖现在不存在」是事实，
    // 删它等于删一个不存在的键 → ok。文件留着让用户自己决定要不要清掉。
    return { ok: true };
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return { ok: false, error: "锚点覆盖表顶层必须是对象" };
  const table = doc[OVERRIDES_ROOT_KEY];
  if (!table || typeof table !== "object" || Array.isArray(table)) return { ok: true };
  let changed = false;
  for (const key of Object.keys(table)) {
    if (normalizePatchId(key) === id) {
      delete table[key];
      changed = true;
    }
  }
  if (!changed) return { ok: true };
  try {
    atomicWriteJson(file, doc);
  } catch (err) {
    return { ok: false, error: `写入锚点覆盖表失败：${err && err.message ? err.message : String(err)}` };
  }
  return { ok: true };
}

/**
 * 深拷贝。补丁数组里混着字符串数组、RegExp、嵌套对象；
 * 只处理数组/纯对象/RegExp，其它（Date/Map/函数）按引用带走 —— 补丁里不会出现，
 * 真出现了也不该由这一层克隆语义决定。
 */
function cloneValue(value) {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (value instanceof RegExp) return new RegExp(value.source, value.flags);
  if (value && typeof value === "object") {
    const proto = Object.getPrototypeOf(value);
    if (proto === Object.prototype || proto === null) {
      const out = {};
      for (const [key, inner] of Object.entries(value)) out[key] = cloneValue(inner);
      return out;
    }
  }
  return value;
}

function replacementsOf(patch) {
  if (Array.isArray(patch.replacements)) return patch.replacements.slice();
  // 老形状：patterns + 单个 replace。合并时先摊平，否则新候选 push 进去没有归处。
  if (Array.isArray(patch.patterns)) {
    return patch.patterns.map((pattern) => ({ pattern, replace: patch.replace }));
  }
  return [];
}

/**
 * 把覆盖表并入补丁数组。纯函数：入参数组与每个补丁对象都不动，返回全新结构。
 *
 * 每条被覆盖的补丁：
 *   - replacements 末尾追加 { pattern, replacement, replace }
 *     （`replacement` 是契约字段名，`replace` 是 lib/core.js 实际消费的字段名，
 *      两个都给，覆盖表才能真正参与 apply / status，而不是只出现在诊断报告里）
 *   - 打标记 __override = true，诊断据此统计 overridden
 */
export function applyOverridesToPatches(patches, overrides) {
  const list = Array.isArray(patches) ? patches : [];
  const table = overrides && typeof overrides === "object" && !Array.isArray(overrides) ? overrides : {};
  const out = [];
  let merged = 0;
  for (const raw of list) {
    const copy = cloneValue(raw);
    if (!copy || typeof copy !== "object" || Array.isArray(copy)) {
      out.push(copy);
      continue;
    }
    const id = normalizePatchId(copy.id);
    const entry = id && Object.prototype.hasOwnProperty.call(table, id) ? table[id] : null;
    const pattern = entry && typeof entry.pattern === "string" ? entry.pattern : "";
    if (!pattern.trim()) {
      out.push(copy);
      continue;
    }
    const replacement = typeof entry.replacement === "string" ? entry.replacement : "";
    const reps = replacementsOf(copy);
    reps.push({ pattern, replacement, replace: replacement });
    copy.replacements = reps;
    copy.__override = true;
    if (typeof entry.note === "string" && entry.note) copy.__overrideNote = entry.note;
    merged += 1;
    out.push(copy);
  }
  return { patches: out, merged };
}
