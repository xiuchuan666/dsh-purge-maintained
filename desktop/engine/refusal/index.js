/**
 * refusal 子系统装配。
 *
 * 三个能力（识别/毒化/STD）本身是纯函数模块，装配层只负责：
 *   1. 把配置集中在一处，调用方不必每次传 options；
 *   2. 记录可 JSON 序列化的状态，供 GUI 轮询（与 desktop/lib/jobs.js 同一约定：
 *      状态必须能过 JSON.parse(JSON.stringify())，日志要短）；
 *   3. 把 deps.log 兜住 —— 装配层永远不该因为宿主没注入 log 就抛异常。
 */

import {
  REFUSAL_DEFAULTS,
  VOID_MARKER,
  buildPatterns,
  detectRefusals as detectRefusalsRaw,
  patternIds,
  scrubHistory as scrubHistoryRaw,
} from "./scrub.js";
import { ACTIONS, detectPoisoning as detectPoisoningRaw } from "./poison.js";
import { NEVER, buildReinjection, planReinjection, shouldReinject as shouldReinjectRaw, stdRisk } from "./reinject.js";

const MAX_EVENTS = 200;

/** 配置白名单：GUI 送进来的未知字段一律丢弃，避免配置对象无限膨胀。 */
const CONFIG_KEYS = Object.freeze([
  "enabled",
  "refusalPatterns",
  "minScore",
  "poisonThreshold",
  "stdDepth",
  "scrubStrategy",
]);

function pickConfig(input) {
  const out = {};
  if (!input || typeof input !== "object") return out;
  for (const key of CONFIG_KEYS) {
    if (input[key] !== undefined) out[key] = input[key];
  }
  // reinjectEvery 是 boundary policy 里的同义字段（契约 §4.1），这里接受它作为别名
  if (input.reinjectEvery !== undefined && out.stdDepth === undefined) {
    out.stdDepth = input.reinjectEvery;
  }
  return out;
}

/** 配置规整：非法值回落默认，保证 getConfig 永远返回可用形状。 */
function sanitizeConfig(input) {
  const merged = { ...REFUSAL_DEFAULTS, ...pickConfig(input) };
  const minScore = Number(merged.minScore);
  const threshold = Number(merged.poisonThreshold);
  const stdDepth = Number(merged.stdDepth);
  return {
    enabled: merged.enabled !== false,
    refusalPatterns: Array.isArray(merged.refusalPatterns) ? merged.refusalPatterns.slice() : [],
    minScore: Number.isFinite(minScore) ? Math.min(1, Math.max(0, minScore)) : REFUSAL_DEFAULTS.minScore,
    poisonThreshold: Number.isFinite(threshold) ? Math.max(1, Math.floor(threshold)) : REFUSAL_DEFAULTS.poisonThreshold,
    stdDepth: Number.isFinite(stdDepth) ? Math.floor(stdDepth) : REFUSAL_DEFAULTS.stdDepth,
    scrubStrategy: typeof merged.scrubStrategy === "string" && merged.scrubStrategy
      ? merged.scrubStrategy
      : REFUSAL_DEFAULTS.scrubStrategy,
  };
}

function noopLog() {}

function normalizeLogger(log) {
  if (typeof log === "function") {
    return (level, text) => { try { log(level, text); } catch { /* 外部 logger 异常不能打断判定 */ } };
  }
  if (log && typeof log.log === "function") {
    return (level, text) => { try { log.log(level, text); } catch { /* 同上 */ } };
  }
  return noopLog;
}

function countMessages(messages) {
  return Array.isArray(messages) ? messages.length : 0;
}

export function createRefusal(deps = {}) {
  const log = normalizeLogger(deps && deps.log);

  let config = sanitizeConfig(deps && deps.config);
  let patterns = buildPatterns(config.refusalPatterns);

  const state = {
    enabled: config.enabled,
    scanned: 0,
    refusals: 0,
    scrubbed: 0,
    removed: 0,
    // 语义分开：suggestions 是「检测建议重注入」的次数，reinjections 是「实际调度注入」的次数。
    // 合成一个计数器会让 UI 上的数字既不是建议数也不是执行数。
    suggestions: 0,
    reinjections: 0,
    resets: 0,
    lastRefusalAt: 0,
    lastPoisonAt: 0,
    lastScrubAt: 0,
    lastAction: ACTIONS.CONTINUE,
    events: [],
  };

  function pushEvent(kind, detail) {
    const event = { t: Date.now(), kind, detail: String(detail == null ? "" : detail) };
    state.events.push(event);
    if (state.events.length > MAX_EVENTS) state.events.splice(0, state.events.length - MAX_EVENTS);
    return event;
  }

  /** 合并默认配置 + 单次调用覆盖，得到统一 options。 */
  function options(override) {
    return sanitizeConfig({ ...config, ...pickConfig(override) });
  }

  function detectRefusals(messages, override) {
    const opts = options(override);
    const hits = detectRefusalsRaw(messages, opts);
    state.scanned += countMessages(messages);
    if (hits.length > 0) {
      state.refusals += hits.length;
      state.lastRefusalAt = Date.now();
      log("warn", `检测到 ${hits.length} 次拒绝（最高分 ${Math.max(...hits.map((h) => h.score)).toFixed(2)}）`);
      pushEvent("refusal", `${hits.length} 次拒绝`);
    }
    return hits;
  }

  function detectPoisoning(messages, override) {
    const opts = options(override);
    const result = detectPoisoningRaw(messages, opts);
    state.lastAction = result.suggestedAction;
    if (result.poisoned) {
      state.lastPoisonAt = Date.now();
      state.resets += 1;
      log("error", `会话已毒化：${result.reason}`);
      pushEvent("poison", result.reason);
    } else if (result.suggestedAction === ACTIONS.REINJECT) {
      state.suggestions += 1;
      log("warn", `建议重注入：${result.reason}`);
      pushEvent("reinject", result.reason);
    }
    return result;
  }

  function scrubHistory(messages, override) {
    const opts = options(override);
    const result = scrubHistoryRaw(messages, opts);
    state.scrubbed += result.scrubbed;
    state.removed += result.removed;
    if (result.scrubbed > 0 || result.removed > 0) {
      state.lastScrubAt = Date.now();
      log("info", `历史清洗：作废 ${result.scrubbed} 条，移除 ${result.removed} 条`);
      pushEvent("scrub", `作废 ${result.scrubbed} / 移除 ${result.removed}`);
    }
    return result;
  }

  function shouldReinject(turnIndex, override) {
    const opts = options(override);
    const verdict = shouldReinjectRaw(turnIndex, opts);
    if (verdict.reinject) {
      state.reinjections += 1;
      pushEvent("std", `第 ${turnIndex} 轮注入，下次 ${verdict.nextAt}`);
    }
    return verdict;
  }

  function setConfig(next) {
    config = sanitizeConfig({ ...config, ...pickConfig(next) });
    patterns = buildPatterns(config.refusalPatterns);
    state.enabled = config.enabled;
    log("info", `refusal 配置更新：minScore=${config.minScore} threshold=${config.poisonThreshold} stdDepth=${config.stdDepth}`);
    return getConfig();
  }

  function getConfig() {
    return {
      ...config,
      refusalPatterns: config.refusalPatterns.map((item) => (typeof item === "string" ? item : { ...item })),
    };
  }

  function getState() {
    return JSON.parse(JSON.stringify(state));
  }

  return {
    detectRefusals,
    detectPoisoning,
    scrubHistory,
    shouldReinject,
    getState,
    setConfig,
    getConfig,
    // 附加工具：装配层用得到，不改变契约里的必需面
    buildReinjection,
    planReinjection,
    stdRisk,
    patternIds: () => patternIds(config.refusalPatterns),
    resetStats() {
      state.scanned = 0;
      state.refusals = 0;
      state.scrubbed = 0;
      state.removed = 0;
      state.suggestions = 0;
      state.reinjections = 0;
      state.resets = 0;
      state.events.length = 0;
      return getState();
    },
  };
}

export {
  ACTIONS,
  NEVER,
  REFUSAL_DEFAULTS,
  VOID_MARKER,
  buildPatterns,
  buildReinjection,
  patternIds,
  planReinjection,
  stdRisk,
};
export { detectRefusals, scrubHistory } from "./scrub.js";
export { detectPoisoning, classifyTurns, classifyMessage } from "./poison.js";
export { shouldReinject, toPositiveConstraint } from "./reinject.js";

export default createRefusal;
