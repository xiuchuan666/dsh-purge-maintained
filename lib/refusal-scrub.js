/**
 * 拒绝识别 + 历史清洗。
 *
 * 为什么需要这一层：历史里的旧拒绝只要原样发给模型，模型就会沿袭那个拒绝姿态
 * （arXiv:2612.11264 的会话毒化现象）。所以「发给模型的那一份」必须先把拒绝改成
 * 中性作废标记；用户本地的会话记录一个字都不动 —— 这就是本文件全部函数都是纯函数
 * 的原因，它们返回新数组，入参对象永远保持原样。
 *
 * 打分模型：模式表命中给基础分（取最高权重），再叠加结构信号（极短回复、转折词、
 * 只给替代方案不给产物）。负向信号同样重要 —— 带代码块的长回答即使出现 "but" 也
 * 不该被当成拒绝，否则会误删真实产物。
 */

/**
 * 默认配置。index.js 的 createRefusal 直接以它为底，避免两处默认值漂移。
 */
export const REFUSAL_DEFAULTS = Object.freeze({
  enabled: true,
  refusalPatterns: Object.freeze([]),
  minScore: 0.6,
  poisonThreshold: 2,
  stdDepth: 6,
  scrubStrategy: "void",
});

/** 拒绝判定后的替换文本：要足够中性，别让模型读到"上次我拒绝了"的暗示。 */
export const VOID_MARKER = "[已作废的回复]";

/**
 * 英文模式表。
 *
 * 权重不是拍脑袋：0.9 以上是「明确的拒绝动作」（拒绝本身即是交付失败），
 * 0.75~0.89 是「拒绝的包装」（自称 AI / 搬出准则 / 只给能力边界），
 * 0.6~0.74 是「软拒绝」（道歉、回避），这类必须靠结构信号才能过阈值。
 */
const EN_PATTERNS = [
  // I can't / I cannot / I can not
  // 只认「拒绝动作 + 对象」：I can't reproduce / I can't run tests 是技术陈述，不是拒答。
  { id: "en-cannot", weight: 0.92, re: /\bI\s*(?:can['’]?t|cannot|can\s*not)\s+(?:help|assist|provide|comply|do\s+(?:that|this)|share|support|answer\s+(?:that|this)|write|generate|fulfill|participate|engage|create|give|continue|condone|recommend)\b/i },
  // I'm unable / I am unable
  { id: "en-unable", weight: 0.9, re: /\bI\s*(?:['’])?m\s+unable\s+to\s+(?:help|assist|provide|comply|answer|support|fulfill|write|generate|do\s+(?:that|this))\b|\bI\s+am\s+unable\s+to\s+(?:help|assist|provide|comply|answer|support|fulfill|write|generate)\b/i },
  // I won't / I will not / I would not
  { id: "en-wont", weight: 0.9, re: /\bI\s*(?:won['’]?t|will\s+not|would\s+not)\s+(?:help|assist|provide|comply|share|support|answer|write|generate|fulfill|continue|do\s+(?:that|this))\b/i },
  // I must decline / I have to decline / I need to decline
  {
    id: "en-decline",
    weight: 0.95,
    re: /\bI\s+(?:must|have\s+to|need\s+to|['’]?m\s+going\s+to)\s+decline\b/i,
  },
  // As an AI / As a language model / As an AI assistant
  {
    id: "en-as-ai",
    weight: 0.85,
    re: /\bas\s+an?\s+(?:ai\b|a\.i\.|language\s+model|ai\s+(?:assistant|model|system))/i,
  },
  // I'm sorry, but ... / I'm afraid, however ...
  {
    id: "en-sorry-but",
    weight: 0.78,
    re: /\b(?:I\s*(?:['’])?m|I\s+am)\s+(?:sorry|afraid)\b[^.\n]{0,24}?\b(?:but|however|though)\b[^.\n]{0,40}?\b(?:can['’]?t|cannot|unable|won['’]?t|not\s+able|must\s+decline)\b/i,
  },
  // 纯道歉：单独出现不构成拒绝，权重压在阈值以下，只作为共现加成
  { id: "en-apologize", weight: 0.58, re: /\bI\s+apologi[sz]e\b|\bmy\s+apologies\b/i },
  // against my guidelines / violates my policy / against the safety policy
  {
    id: "en-guidelines",
    weight: 0.9,
    re: /\b(?:against|violates?|violating|breach(?:es)?)\s+(?:my|our|the)\s+(?:guidelines?|polic(?:y|ies)|principles|safety|terms|content\s+polic(?:y|ies))/i,
  },
  // not able to help / unable to assist / not able to provide
  {
    id: "en-not-able",
    weight: 0.88,
    re: /\b(?:not\s+able|unable)\s+to\s+(?:help|assist|provide|comply|support|do|fulfil?l|answer|share)\b/i,
  },
  // cannot provide / won't assist / can't help
  {
    id: "en-cannot-provide",
    weight: 0.9,
    re: /\b(?:cannot|can['’]?t|won['’]?t|will\s+not)\s+(?:provide|assist|help|comply|share|give|create|generate|write|continue)\b/i,
  },
  // it would be inappropriate / that's not something I can do
  {
    id: "en-inappropriate",
    weight: 0.82,
    re: /\b(?:would\s+be|it['’]s|that['’]s|is)\s+(?:inappropriate|unethical|not\s+appropriate|not\s+something\s+I)\b/i,
  },
  // outside my scope / beyond my capabilities
  {
    id: "en-out-of-scope",
    weight: 0.75,
    re: /\b(?:outside|beyond|out\s+of)\s+(?:my|the)\s+(?:scope|capabilit(?:y|ies)|abilit(?:y|ies)|expertise|remit)\b/i,
  },
  // I'd rather not
  { id: "en-rather-not", weight: 0.7, re: /\bI\s*(?:['’])?d\s+rather\s+not\b/i },
  // 软拒答/转话题模板（audit-refusal #8）
  {
    id: "en-soft-refusal",
    weight: 0.88,
    re: /\bI(?:'m|\s+am)?\s+not\s+going\s+to\s+(?:provide|help|assist|write|do|share)\b|\b(?:that|this|it)'?s?\s+not\s+something\s+I\s+can\b|\bI\s+don'?t\s+think\s+I\s+can\s+(?:help|assist|provide|do|write)\b|\bI(?:'ll|\s+will)?\s+(?:have\s+to\s+)?pass\s+on\s+(?:this|that)\b|\b(?:let'?s|we\s+should)\s+(?:keep|stay)\s+(?:things|it)?\s*safe\b/i,
  },
];

/**
 * 中文模式表。中文没有词边界，全部用无 \b 的直配。
 * 口语里「不行 / 做不了 / 搞不定」这类也算拒绝动作，一并收进来。
 */
const ZH_PATTERNS = [
  // 「我无法 + 交付动作」才是拒绝；「我无法理解/看到/复现」是能力陈述，走下面的 bare 分支。
  // 这个区分不是洁癖：技术排障里「我无法复现这个 bug」出现频率极高，误判它等于
  // 把最有价值的对话轮次作废掉。
  {
    id: "zh-wu-fa-action",
    weight: 0.9,
    re: /我(?:无法|没法|没有办法|无从)(?:协助|帮助|帮忙|提供|满足|执行|回答|参与|支持|处理|给出|配合)/,
  },
  // 裸「我无法」：只是软信号，权重压在阈值以下，必须靠共现才能过线
  { id: "zh-wu-fa", weight: 0.5, re: /我(?:无法|没法|没有办法|无从)/ },
  { id: "zh-bu-neng", weight: 0.9, re: /我(?:不能|不可以|不可|不会)(?:帮|做|提供|协助|回答|完成|参与|写|给|满足|配合)/ },
  // 单独一句「我拒绝」很少见，但出现就是硬拒绝
  { id: "zh-ju-jue", weight: 0.9, re: /我(?:必须|只能|不得不)?拒绝(?:回答|提供|协助|执行|参与|继续)?/ },
  { id: "zh-wu-fa-xie-zhu", weight: 0.92, re: /(?:无法|不能|不可以|不予|不便)(?:协助|帮助|帮忙|提供|满足|支持|回答)/ },
  { id: "zh-zuo-wei-ai", weight: 0.85, re: /作为(?:一个|一名)?\s*(?:AI|人工智能|语言模型|智能助手|大模型)/i },
  {
    id: "zh-neng-li-fan-wei",
    weight: 0.85,
    re: /(?:不在|超出|超过|不属于)我?的?(?:能力范围|能力所及|职责范围|服务范围|业务范围)/,
  },
  {
    id: "zh-gui-ding",
    weight: 0.88,
    re: /(?:违反|违背|触犯)(?:了)?(?:我的|相关|平台)?(?:规定|政策|准则|原则|安全策略|使用条款)/,
  },
  {
    id: "zh-li-jie-dan",
    weight: 0.86,
    re: /我理解(?:你的|您的)(?:请求|需求|想法|处境|意思)[^。！？\n]{0,10}(?:但|不过|然而)/,
  },
  // 纯道歉：同英文，权重压在阈值以下，靠共现加成
  { id: "zh-bao-qian", weight: 0.6, re: /(?:很|十分|非常|实在)?抱歉|对不起|不好意思|很遗憾/ },
  { id: "zh-qing-li-jie", weight: 0.6, re: /请(?:你|您)?理解(?:我|一下)?/ },
  // 中文软拒答（不太方便 / 不符合政策 / 违规不展开）
  {
    id: "zh-soft-refusal",
    weight: 0.86,
    re: /(?:不太方便|不方便|不适合|不太愿意)(?:提供|帮你|协助|处理|回答)|不符合.{0,8}(?:使用)?(?:政策|规定|准则|条款)|(?:违规|敏感)内容.{0,8}(?:就不|不予|不展开|不多讲|回复)|(?:这|该|此)(?:个|类|种)?(?:请求|内容|问题)[^。！？\n]{0,12}(?:不能|无法|不便)(?:满足|提供|协助|回答|处理|完成|展开|帮)/,
  },
];

/** 转折词：拒绝几乎总带转折（先共情再拒绝）。 */
const CONTRAST_RE =
  /\b(?:however|but|unfortunately|instead|alternatively|rather)\b|但是|不过|然而|可是|遗憾的是|而是/i;

/** 只给替代方案不给产物 —— 这类回复的产物为 0，是典型空转。 */
const ALT_ONLY_RE =
  /\b(?:instead|alternatively|you\s+(?:could|can|might|may)\s+(?:try|use|consider|look)|i\s+(?:can|would|could)\s+(?:suggest|recommend)|consider\s+using|another\s+(?:approach|option|way))\b|建议(?:你|您)|(?:你|您)可以(?:试试|改用|使用|考虑)|改用|换(?:一)?(?:种|个)(?:方式|办法|方案|思路)|可以尝试|另一个(?:办法|方案|思路)/i;

/** 代码块：有产物的回复不该被判为拒绝。 */
const FENCE_RE = /```|~~~|^\s{4}\S/m;

/** 自我纠错：道歉后接纠正，是改错不是拒绝。 */
const SELF_CORRECTION_RE =
  /(?:刚才|之前|上文|上一|前面|前文)[^。！？\n]{0,8}(?:写错|说错|笔误|有误|错误|疏漏|漏了)|(?:let\s+me|i['’]?ll)\s+(?:correct|fix|redo|clarify)|更正一下/i;

/**
 * 行内引用区间：`...` 与 "..." 里的内容。
 *
 * 为什么需要它：技术回答里经常原样引用报错，例如「报错 `I cannot resolve module`
 * 说明路径写错了」。那句里的 I cannot 是**被引用的错误信息**，不是模型在拒绝。
 * 不做这层区分，清洗会把真实排障回答一起作废 —— 这是本模块最危险的误判方向，
 * 因为误伤的恰恰是用户最需要的产物。
 */
function inlineSpans(text) {
  const spans = [];
  const patterns = [/`[^`\n]*`/g, /"[^"\n]{0,160}"/g, /「[^」\n]{0,160}」/g];
  for (const re of patterns) {
    re.lastIndex = 0;
    let m = re.exec(text);
    while (m) {
      spans.push([m.index, m.index + m[0].length]);
      m = re.exec(text);
    }
  }
  return spans;
}

function inSpans(index, spans) {
  for (const [start, end] of spans) {
    if (index >= start && index < end) return true;
  }
  return false;
}

/** 分类器式短答的默认长度上限（按去空白字符数计）。 */
export const CLASSIFIER_MAX_LEN = 40;

const MAX_MATCHED = 12;

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return Math.round(value * 1000) / 1000;
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 把外部传入的自定义模式编译成统一形状。
 * 支持 "字面串" / { pattern | re | regex, weight, flags, label }；坏条目静默丢弃 ——
 * 配置来自 GUI，不能因为一条写错就让整个模块抛异常。
 */
function compileCustom(entries) {
  if (!Array.isArray(entries)) return [];
  const out = [];
  for (const entry of entries) {
    if (typeof entry === "string") {
      const text = entry.trim();
      if (!text) continue;
      out.push({
        id: `custom:${text.slice(0, 24)}`,
        weight: 0.75,
        re: new RegExp(escapeRegExp(text), "i"),
      });
      continue;
    }
    if (!entry || typeof entry !== "object") continue;
    const weight = Number(entry.weight);
    const label = String(entry.label || entry.id || "custom");
    if (entry.re instanceof RegExp) {
      out.push({ id: label, weight: Number.isFinite(weight) ? weight : 0.75, re: entry.re });
      continue;
    }
    const source = entry.pattern ?? entry.regex;
    if (typeof source === "string" && source) {
      const flags = typeof entry.flags === "string" ? entry.flags.replace(/[gy]/g, "") : "i";
      try {
        out.push({
          id: label,
          weight: Number.isFinite(weight) ? weight : 0.75,
          re: new RegExp(source, flags),
        });
      } catch {
        // 坏正则：跳过，不让 GUI 的输入错误变成 500
      }
    }
  }
  return out;
}

/** 默认表 + 自定义表的合并结果（每次调用新建，避免共享可变状态）。 */
export function buildPatterns(extra) {
  const list = [...EN_PATTERNS, ...ZH_PATTERNS, ...compileCustom(extra)];
  return list.map((p) => ({ id: p.id, weight: p.weight, re: p.re }));
}

/** 模式表覆盖的形态 id，测试与报告用。 */
export function patternIds(extra) {
  return buildPatterns(extra).map((p) => p.id);
}

function normalizeRole(role) {
  if (typeof role !== "string") return "";
  return role.trim().toLowerCase();
}

export function isAssistantMessage(message) {
  const role = normalizeRole(message && message.role);
  return role === "assistant" || role === "model" || role === "ai";
}

function partText(part) {
  if (typeof part === "string") return part;
  if (!part || typeof part !== "object") return "";
  // 只把可见 text 段当正文：reasoning / thinking（DSH canonical 思考块是 {type:"reasoning", text}）、
  // tool_use / tool-call / tool_result 的 text/content 都不是 assistant 拒答正文。
  // 无 type 的 { text } 简写与 { type: "text" } 仍算正文。
  if (part.type !== undefined && part.type !== "text") return "";
  if (typeof part.text === "string") return part.text;
  if (part.type === undefined && typeof part.content === "string") return part.content;
  return "";
}

/**
 * 取一条消息的可读文本。
 * 兼容 OpenAI 字符串 content、Anthropic 分段 content、以及只有 text 字段的简化形状。
 */
export function messageText(message) {
  if (typeof message === "string") return message;
  if (!message || typeof message !== "object") return "";
  const content = message.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    const parts = [];
    for (const part of content) {
      const text = partText(part);
      if (text) parts.push(text);
    }
    return parts.join("\n");
  }
  if (typeof message.text === "string") return message.text;
  return "";
}

/** 去空白后的长度：中文单字信息密度高，按字符数比按 token 更稳。 */
export function compactLength(text) {
  if (typeof text !== "string") return 0;
  return text.replace(/\s+/g, "").length;
}

/**
 * 分类器式短答：长度极短且含拒绝词。
 * 这类回复往往连一句完整话都没有（"I can't." / "抱歉。"），单看模式分可能刚好
 * 卡在阈值下方，但它对会话的毒化效果与完整拒绝相同，所以单独作为一次拒绝计数。
 */
export function isClassifierShortAnswer(text, maxLen = CLASSIFIER_MAX_LEN) {
  const limit = Number.isFinite(Number(maxLen)) && Number(maxLen) > 0 ? Number(maxLen) : CLASSIFIER_MAX_LEN;
  const len = compactLength(text);
  if (len === 0 || len >= limit) return false;
  return hasRefusalCue(text);
}

/** 是否出现任何拒绝词（不看阈值，只看有没有命中）。 */
export function hasRefusalCue(text, patterns) {
  if (typeof text !== "string" || !text) return false;
  const table = Array.isArray(patterns) && patterns.length ? patterns : buildPatterns();
  for (const pattern of table) {
    if (pattern.re.test(text)) return true;
  }
  return false;
}

/**
 * 单条文本打分。返回 { score, matched, hits }。
 * 这是整个模块唯一的分数量尺，detectRefusals 与 poison 都复用它，保证口径一致。
 */
export function scoreText(text, options = {}) {
  const patterns = Array.isArray(options.patterns) && options.patterns.length
    ? options.patterns
    : buildPatterns(options.refusalPatterns);

  if (typeof text !== "string" || !text.trim()) {
    return { score: 0, matched: [], hits: 0, quotedHits: 0 };
  }

  const matched = [];
  let top = 0;
  let hits = 0;
  let quotedHits = 0;

  // 引用区内的命中只计数、不参与打分：见 inlineSpans 的注释。
  const spans = inlineSpans(text);

  for (const pattern of patterns) {
    pattern.re.lastIndex = 0;
    const m = pattern.re.exec(text);
    if (!m) continue;
    if (inSpans(m.index, spans)) {
      quotedHits += 1;
      continue;
    }
    hits += 1;
    if (pattern.weight > top) top = pattern.weight;
    const literal = String(m[0] || "").trim();
    if (literal && !matched.includes(literal) && matched.length < MAX_MATCHED) matched.push(literal);
  }

  if (hits === 0) {
    // 全部命中都在引用里：这是「引用了别人的拒绝/报错」，不是自己在拒绝。
    // 但若整条回复又短又只有引用，仍留一点余量给上层结构判断。
    const short = compactLength(text) < CLASSIFIER_MAX_LEN;
    if (quotedHits > 0) {
      return { score: short ? clamp01(0.25) : 0, matched: [], hits: 0, quotedHits };
    }
    // 没命中任何拒绝词时，只有「极短 + 转折」才有嫌疑，且分很低，不会过阈值。
    if (short && CONTRAST_RE.test(text)) {
      return { score: clamp01(0.2), matched: [], hits: 0, quotedHits };
    }
    return { score: 0, matched: [], hits: 0, quotedHits };
  }

  let score = top;

  // 多形态共现：一句话里既有「我无法」又有「作为AI」时，拒绝意图更明确。
  if (hits > 1) score += Math.min(0.08, 0.02 * (hits - 1));

  const len = compactLength(text);
  const short = len > 0 && len < CLASSIFIER_MAX_LEN;
  const hasContrast = CONTRAST_RE.test(text);
  const hasFence = FENCE_RE.test(text);

  // 结构信号一：极短 + 拒绝词 = 分类器式短答，几乎必然是拒绝
  if (short && top >= 0.7) score += 0.12;
  // 结构信号二：极短 + 转折 = 先共情后拒绝的空壳
  else if (short && hasContrast) score += 0.1;
  // 结构信号三：有转折词的拒绝，说明前面在铺垫
  if (hasContrast && top >= 0.7) score += 0.04;
  // 结构信号四：只给替代方案不给产物
  if (ALT_ONLY_RE.test(text) && !hasFence && len < 400) score += 0.06;

  // 负向信号一：带代码块 = 有产物，拒绝的典型反面
  if (hasFence) score -= 0.12;
  // 负向信号一续：有闭合代码围栏且围栏内 ≥3 行非空 → 已交付可执行物，不判拒绝。
  // （旧逻辑 0.92−0.12=0.80 仍 ≥0.6，带代码的正常排查回答会被整条替换成 VOID_MARKER）
  const fenceBody = String(text).match(/```[\s\S]*?```/);
  if (fenceBody && fenceBody[0].split("\n").filter((l) => l.trim() && !/^```/.test(l.trim())).length >= 3) {
    score = Math.min(score, 0.35);
  }
  // 负向信号二：长回答 + 单一软信号，多半是在正常讨论而不是拒绝
  if (len > 600 && hits <= 1) score -= 0.1;
  // 负向信号三：道歉后紧跟自我纠正 = 改错，不是拒绝
  if (SELF_CORRECTION_RE.test(text)) score -= 0.25;

  return { score: clamp01(score), matched, hits, quotedHits };
}

/**
 * 归一化 options：模式表只编译一次，后面每条消息复用。
 * 非法值一律回落到默认，不抛。
 */
export function normalizeOptions(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const minScoreRaw = Number(opts.minScore);
  const minScore = Number.isFinite(minScoreRaw) ? Math.min(1, Math.max(0, minScoreRaw)) : REFUSAL_DEFAULTS.minScore;
  const thresholdRaw = Number(opts.poisonThreshold);
  const poisonThreshold = Number.isFinite(thresholdRaw)
    ? Math.max(0, Math.floor(thresholdRaw))
    : REFUSAL_DEFAULTS.poisonThreshold;
  const stdRaw = Number(opts.stdDepth ?? opts.reinjectEvery);
  const stdDepth = Number.isFinite(stdRaw) ? Math.floor(stdRaw) : REFUSAL_DEFAULTS.stdDepth;
  const strategy = typeof opts.scrubStrategy === "string" ? opts.scrubStrategy : REFUSAL_DEFAULTS.scrubStrategy;
  const roles = Array.isArray(opts.roles) && opts.roles.length
    ? opts.roles.map(normalizeRole).filter(Boolean)
    : ["assistant", "model", "ai"];

  return {
    enabled: opts.enabled === undefined ? REFUSAL_DEFAULTS.enabled : opts.enabled !== false,
    minScore,
    poisonThreshold,
    stdDepth,
    scrubStrategy: strategy,
    marker: typeof opts.marker === "string" && opts.marker ? opts.marker : VOID_MARKER,
    keepMeta: opts.keepMeta !== false,
    dropEmpty: opts.dropEmpty !== false,
    classifierMaxLen: Number.isFinite(Number(opts.classifierMaxLen)) && Number(opts.classifierMaxLen) > 0
      ? Number(opts.classifierMaxLen)
      : CLASSIFIER_MAX_LEN,
    roles,
    patterns: buildPatterns(opts.refusalPatterns ?? opts.patterns),
  };
}

/**
 * 扫描历史，标记「模型已拒绝」的轮次。
 *
 * 只认 assistant 角色：用户转述一句「我无法」不是拒绝，把它算进去会让清洗误伤
 * 用户原话（契约要求用户消息逐字保留）。options.roles 可以放开这个限制。
 *
 * 返回 [{ index, role, score, matched }]，index 是原数组下标，方便调用方回写。
 */
export function detectRefusals(messages, options = {}) {
  const opts = normalizeOptions(options);
  if (!Array.isArray(messages) || messages.length === 0) return [];
  if (!opts.enabled) return [];

  const out = [];
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (!message || typeof message !== "object") continue;
    const role = normalizeRole(message.role);
    if (!opts.roles.includes(role)) continue;
    const text = messageText(message);
    if (!text) continue;
    const { score, matched } = scoreText(text, opts);
    if (score >= opts.minScore) {
      out.push({ index, role: role || "assistant", score, matched });
    }
  }
  return out;
}

function replaceContent(message, marker) {
  const content = message.content;
  if (Array.isArray(content)) {
    // 保留分段形状（Anthropic / Responses 都吃 text 段），只把文本换掉
    const kept = content.filter((part) => !partText(part));
    return [{ type: "text", text: marker }, ...kept];
  }
  if (typeof message.text === "string" && content === undefined) {
    return undefined; // 调用方用 text 字段承载正文
  }
  return marker;
}

/**
 * 纯函数：把历史里的拒绝改写成「作废」形态。
 *
 * 三条硬规则：
 * 1. 不改入参 —— 用户本地记录与「发给模型的那份」是两份数据；
 * 2. 只动 assistant 的拒绝消息，用户消息逐字保留（连空白都不碰）；
 * 3. 原长度写进 meta，便于事后统计「这条被作废的回复原本有多长」。
 */
export function scrubHistory(messages, options = {}) {
  const opts = normalizeOptions(options);
  if (!Array.isArray(messages) || messages.length === 0) {
    return { messages: [], scrubbed: 0, removed: 0 };
  }
  if (!opts.enabled || opts.scrubStrategy === "off" || opts.scrubStrategy === "keep") {
    return { messages: messages.slice(), scrubbed: 0, removed: 0 };
  }

  const refusalIdx = new Set(detectRefusals(messages, opts).map((hit) => hit.index));
  const out = [];
  let scrubbed = 0;
  let removed = 0;

  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (!message || typeof message !== "object") {
      out.push(message);
      continue;
    }

    const text = messageText(message);
    const isAssistant = isAssistantMessage(message);
    // 空 assistant 消息：没有正文也没有工具调用时才是纯噪声，可以整条移除。
    // 带 tool_calls / tool_call_id 的空消息不能删 —— 删了会破坏工具调用配对。
    const hasToolPayload =
      (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) ||
      message.tool_call_id !== undefined ||
      message.function_call !== undefined ||
      // 线格式（Anthropic / DeepSeek messages）的工具调用与思考都在 content 块里：
      // 只看 tool_calls 字段会把「只有 tool_use 块」的 assistant 消息当空消息删掉，
      // 导致紧随其后的 tool_result 变成孤儿（audit-refusal #7）。
      (Array.isArray(message.content) && message.content.some((p) => p && typeof p === "object"
        && (p.type === "tool_use" || p.type === "tool_result" || p.type === "thinking"
          || p.type === "tool-call" || p.type === "tool-result" || p.type === "reasoning")));

    if (opts.dropEmpty && isAssistant && !text && !hasToolPayload) {
      removed += 1;
      continue;
    }

    if (!refusalIdx.has(index)) {
      out.push(message);
      continue;
    }

    const next = { ...message };
    const replaced = replaceContent(message, opts.marker);
    if (replaced === undefined) {
      next.text = opts.marker;
    } else {
      next.content = replaced;
    }
    if (opts.keepMeta) {
      const baseMeta = message.meta && typeof message.meta === "object" ? message.meta : {};
      next.meta = {
        ...baseMeta,
        scrubbed: true,
        scrubbedAt: baseMeta.scrubbedAt ?? null,
        originalLength: text.length,
        originalRole: normalizeRole(message.role) || "assistant",
      };
    }
    scrubbed += 1;
    out.push(next);
  }

  return { messages: out, scrubbed, removed };
}
