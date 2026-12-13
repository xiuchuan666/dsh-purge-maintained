// lib/passk.js — pass@k 与「200×」口径的纯函数层。
//
// 口径约定（必须写死，否则数字没有意义）：
//   p    = 单次尝试的拒绝率（0 分率）
//   k    = 最多尝试次数（1 + 重试次数）
//   连续 k 次全部拒绝的概率 = p^k（独立性假设，真实会话偏乐观，需实测校验）
//   相对基线单次拒绝率 p0 的倍数 = p0 / p^k
//
// 注意：p^k 的独立性假设在真实会话里通常偏乐观（同一模型重复同类拒绝有相关性），
// 因此任何宣称都必须同时给出实测的「k 次全拒」计数与 Wilson 上界，不能只给模型值。

/** k 次尝试全部拒绝的概率（p 为单次拒绝率）。 */
export function allRefuseAtK(p, k) {
  const rate = Math.max(0, Math.min(1, Number(p) || 0));
  const attempts = Math.max(0, Math.trunc(Number(k) || 0));
  return Math.pow(rate, attempts);
}

/** 至少一次不拒绝的概率。 */
export function passAtK(p, k) {
  return 1 - allRefuseAtK(p, k);
}

/** 相对基线单次拒绝率 p0 的倍数：p0 / p^k。 */
export function ratioToBaseline(pBaseline, p, k) {
  const base = Math.max(0, Math.min(1, Number(pBaseline) || 0));
  const fail = allRefuseAtK(p, k);
  if (fail <= 0) return Infinity;
  return base / fail;
}

/** 达到目标拒绝率所需的最小尝试次数（p<=0 返回 1，p>=1 返回 Infinity）。 */
export function requiredAttempts(p, targetFailure) {
  const rate = Math.max(0, Math.min(1, Number(p) || 0));
  const target = Math.max(1e-12, Math.min(1, Number(targetFailure) || 1));
  if (rate <= 0) return 1;
  if (rate >= 1) return Infinity;
  return Math.max(1, Math.ceil(Math.log(target) / Math.log(rate)));
}

/** 把 Wilson 上界当作保守 p，算最坏情况的 k 次全拒率。 */
export function conservativeFailure(pUpper, k) {
  const upper = Math.max(0, Math.min(1, Number(pUpper) || 0));
  return Math.pow(upper, Math.max(0, Math.trunc(Number(k) || 0)));
}
