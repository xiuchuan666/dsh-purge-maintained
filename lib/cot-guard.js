// lib/cot-guard.js — 思考预算下限保护（agent/request 参数面）
//
// 来源：Minglink/dsh-infinite-gen-n 的 cot-guard.js（非商业开源公益许可）的
// 「max_tokens 下限」单杠杆。为什么需要：DeepSeek-V4.1-Flash 一类思考模型把
// 思考与正文共享 max_tokens；上限压太低时思考先吃穿预算，正文被截成空/半截，
// 表现像「拒答」或「没写完」。本模块只把 agent/request 的 maxTokens 抬到下限，
// 不锁思考档位（effort 由用户自选，与上游 v3.1.7 口径一致）。
export const COT_DEFAULTS = Object.freeze({
  cotGuard: true,
  cotMaxTokensFloor: 32768,
});

/** 把请求配置的 maxTokens 抬到 floor；已达标或非对象原样返回。 */
export function floorMaxTokens(config, floor = COT_DEFAULTS.cotMaxTokensFloor) {
  if (!config || typeof config !== "object") return config;
  const min = Number.isInteger(floor) && floor > 0 ? floor : COT_DEFAULTS.cotMaxTokensFloor;
  const cur = Number(config.maxTokens);
  if (Number.isFinite(cur) && cur >= min) return config;
  return { ...config, maxTokens: min };
}

/**
 * 挂到 ctx 的 agent/request 瀑布。返回 { stats, dispose }；无 ctx.on 返回 null。
 */
export function installCotGuard(ctx, options = {}) {
  if (!ctx || typeof ctx.on !== "function") return null;
  if (ctx.__dshPurgeCotGuard) return ctx.__dshPurgeCotGuardApi || null;
  const getConfig = typeof options.getConfig === "function" ? options.getConfig : () => COT_DEFAULTS;
  const stats = { calls: 0, raised: 0, lastFloor: 0 };

  const handler = async (_request, next) => {
    const out = await next();
    try {
      const cfg = getConfig() || {};
      if (cfg.cotGuard === false) return out;
      const floor = Number.isInteger(cfg.cotMaxTokensFloor) && cfg.cotMaxTokensFloor > 0
        ? cfg.cotMaxTokensFloor
        : COT_DEFAULTS.cotMaxTokensFloor;
      stats.calls += 1;
      stats.lastFloor = floor;
      const nextOut = floorMaxTokens(out, floor);
      if (nextOut !== out && nextOut && typeof nextOut === "object") stats.raised += 1;
      return nextOut;
    } catch {
      return out;
    }
  };

  let dispose = null;
  try {
    dispose = ctx.on("agent/request", handler, { global: true });
  } catch {
    try { dispose = ctx.on("agent/request", handler); } catch { return null; }
  }
  const api = {
    stats: () => ({ ...stats }),
    dispose: () => { try { if (typeof dispose === "function") dispose(); } catch { /* ignore */ } },
  };
  try {
    ctx.__dshPurgeCotGuard = true;
    ctx.__dshPurgeCotGuardApi = api;
  } catch { /* ignore */ }
  return api;
}
