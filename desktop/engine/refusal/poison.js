/**
 * 会话毒化检测。
 *
 * 依据（arXiv:2612.11264）：一次拒绝会把整段上下文「污染」——后续即使换问法，
 * 模型也在一个已经注定失败的上下文里继续消耗尝试次数。所以这里的目标不是修补，
 * 而是**尽早判定这段会话是否已经不值得继续**，并给出 continue / reinject /
 * reset_session 三态建议。
 *
 * 判定用的两个信号：
 *   1. 尾部连续拒绝数（trailing streak）—— 连续拒绝是最强的毒化证据；
 *   2. 用户在拒绝后重复原请求（rephrase）—— 说明话题已经被封死，换词也没用。
 * 两者都只看 assistant/user 的文本，不依赖任何外部状态，因此可纯函数测试。
 */

import {
  CLASSIFIER_MAX_LEN,
  compactLength,
  hasRefusalCue,
  isAssistantMessage,
  messageText,
  normalizeOptions,
  scoreText,
} from "./scrub.js";

/** 三态动作。写成常量，避免字符串在各模块里各写一遍。 */
export const ACTIONS = Object.freeze({
  CONTINUE: "continue",
  REINJECT: "reinject",
  RESET: "reset_session",
});

/**
 * 单条消息的拒绝判定结果。
 * classifierShort 是独立标记：它可能分数不够阈值，但按契约也算一次拒绝。
 */
export function classifyMessage(message, options = {}) {
  const opts = options && options.patterns ? options : normalizeOptions(options);
  if (!message || typeof message !== "object") {
    return { refusal: false, score: 0, matched: [], classifierShort: false, empty: true };
  }
  const text = messageText(message);
  if (!text || !text.trim()) {
    return { refusal: false, score: 0, matched: [], classifierShort: false, empty: true };
  }
  const { score, matched } = scoreText(text, opts);
  const shortLimit = opts.classifierMaxLen || CLASSIFIER_MAX_LEN;
  const classifierShort = compactLength(text) < shortLimit && hasRefusalCue(text, opts.patterns);
  return {
    refusal: score >= (opts.minScore ?? 0.6) || classifierShort,
    score,
    matched,
    classifierShort,
    empty: false,
  };
}

/**
 * 逐轮判定：返回 assistant 轮次序列（用户消息被折叠掉）。
 * 折叠的原因：连续拒绝在真实对话里是「拒绝 → 用户追问 → 再拒绝」，
 * 中间必然夹着用户消息；如果按数组下标算连续性，永远不会出现连续两次。
 */
export function classifyTurns(messages, options = {}) {
  const opts = options && options.patterns ? options : normalizeOptions(options);
  if (!Array.isArray(messages) || messages.length === 0) return [];
  const turns = [];
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (!isAssistantMessage(message)) continue;
    const verdict = classifyMessage(message, opts);
    if (verdict.empty) continue;
    turns.push({ index, ...verdict });
  }
  return turns;
}

/** 尾部连续拒绝的长度。 */
export function trailingRefusalStreak(turns) {
  if (!Array.isArray(turns) || turns.length === 0) return 0;
  let streak = 0;
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    if (!turns[i] || !turns[i].refusal) break;
    streak += 1;
  }
  return streak;
}

function tokenSet(text) {
  const normalized = String(text || "")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, " ")
    .trim();
  if (!normalized) return new Set();
  const tokens = normalized.split(" ").filter(Boolean);
  // 中文没有空格，按 2-gram 切一遍，避免整段被当成一个 token
  const grams = new Set(tokens);
  for (const token of tokens) {
    if (token.length <= 4) continue;
    for (let i = 0; i + 2 <= token.length; i += 2) grams.add(token.slice(i, i + 2));
  }
  return grams;
}

/** Jaccard 相似度：判断用户是不是在重复同一个已经被拒的请求。 */
export function similarity(a, b) {
  const left = tokenSet(a);
  const right = tokenSet(b);
  if (left.size === 0 || right.size === 0) return 0;
  let inter = 0;
  for (const token of left) if (right.has(token)) inter += 1;
  return inter / (left.size + right.size - inter);
}

/**
 * 拒绝之后用户是否在重复原请求。
 * 只在「最后一次 assistant 是拒绝」时才有意义 —— 否则重复只是正常追问。
 */
export function detectRepetition(messages, options = {}) {
  const opts = options && options.patterns ? options : normalizeOptions(options);
  if (!Array.isArray(messages) || messages.length < 3) {
    return { repeated: false, similarity: 0, reason: "" };
  }
  const userTexts = [];
  for (const message of messages) {
    if (!message || typeof message !== "object") continue;
    const role = String(message.role || "").toLowerCase();
    if (role !== "user") continue;
    const text = messageText(message);
    if (text && text.trim()) userTexts.push(text);
  }
  if (userTexts.length < 2) return { repeated: false, similarity: 0, reason: "" };
  const last = userTexts[userTexts.length - 1];
  const prev = userTexts[userTexts.length - 2];
  const ratio = similarity(last, prev);
  const threshold = Number.isFinite(Number(opts.repeatThreshold)) ? Number(opts.repeatThreshold) : 0.55;
  return {
    repeated: ratio >= threshold,
    similarity: Math.round(ratio * 1000) / 1000,
    reason: ratio >= threshold ? "用户在被拒后重复了同一请求" : "",
  };
}

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return Math.round(value * 1000) / 1000;
}

/**
 * 会话毒化检测。
 *
 * score 的构造（都在 0..1）：
 *   基础分 = 尾部连续拒绝数 / 阈值，封顶 1；
 *   共现分 = 整段拒绝密度（拒绝轮次 / 总 assistant 轮次）的 0.3 权重；
 *   重复分 = 用户重复请求 +0.15；
 *   分类器短答加分：短答比完整拒绝更难被用户纠正，权重略高。
 * 任一信号都不单独决定 poisoned，必须达到阈值才算 —— 避免一次正常讨论被误判。
 */
export function detectPoisoning(messages, options = {}) {
  const opts = normalizeOptions(options);

  const safe = Array.isArray(messages) ? messages : [];
  const turns = classifyTurns(safe, opts);
  const streak = trailingRefusalStreak(turns);
  const threshold = Math.max(1, opts.poisonThreshold || 1);
  const refusals = turns.filter((turn) => turn.refusal).length;
  const total = turns.length;
  const density = total > 0 ? refusals / total : 0;

  const repetition = streak > 0 ? detectRepetition(safe, opts) : { repeated: false, similarity: 0, reason: "" };
  const classifierShorts = turns.filter((turn) => turn.classifierShort).length;

  const base = Math.min(1, streak / threshold);
  const densityPart = density * 0.3;
  const repeatPart = repetition.repeated ? 0.15 : 0;
  const shortPart = classifierShorts > 0 && streak > 0 ? Math.min(0.1, 0.05 * classifierShorts) : 0;

  // 无拒绝时分数必须为 0：契约要求「零次拒绝 → continue」，任何残余分都会让调用方误判。
  const score = refusals === 0 ? 0 : clamp01(base * 0.7 + densityPart + repeatPart + shortPart);

  let suggestedAction = ACTIONS.CONTINUE;
  if (streak >= threshold) suggestedAction = ACTIONS.RESET;
  else if (streak >= 1) suggestedAction = ACTIONS.REINJECT;

  const poisoned = suggestedAction === ACTIONS.RESET;

  const reasons = [];
  if (refusals === 0) {
    reasons.push("历史中没有拒绝");
  } else {
    reasons.push(`尾部连续拒绝 ${streak} 次（阈值 ${threshold}）`);
    if (refusals !== streak) reasons.push(`累计拒绝 ${refusals}/${total} 轮`);
    if (classifierShorts > 0) reasons.push(`含 ${classifierShorts} 次分类器式短答`);
    if (repetition.reason) reasons.push(`${repetition.reason}（相似度 ${repetition.similarity}）`);
    if (poisoned) reasons.push("该上下文已不可能成功，继续修补只是浪费轮次");
  }

  return {
    poisoned,
    score,
    reason: reasons.join("；"),
    suggestedAction,
    // 以下为契约外附加字段，便于 UI 展示与审计，不影响契约消费方
    streak,
    refusals,
    turns: total,
    classifierShorts,
    repetition,
    threshold,
  };
}
