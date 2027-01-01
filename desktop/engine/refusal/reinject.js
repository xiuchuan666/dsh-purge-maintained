/**
 * STD（Safe Turn Depth）重注入调度。
 *
 * 依据（arXiv:2604.20911）：多轮对话里「不许做什么」这类禁止型约束会衰减
 * （第 5 轮 73% → 第 16 轮 33%），而「必须做什么」几乎不衰减（保持 100%）。
 * 所以重注入不是简单重复原话，而是把禁止型约束改写成要求型约束，并且在
 * 每个模型的 STD 之前插一次 —— 在衰减发生之前补上，才能做到无损恢复。
 *
 * 本文件只做两件事：算「这一轮要不要注入」和「注入什么」。真正把文本塞进
 * 请求是 boundary 模块的职责，这里不碰任何 HTTP 结构。
 */

import { normalizeOptions } from "./scrub.js";

/** 未启用 STD 时的 nextAt 哨兵值：用 -1 而不是 0，避免调用方把 0 当成「下一轮就注入」。 */
export const NEVER = -1;

/** 禁止型约束的识别：这些词开头的规则会被改写成要求型。 */
// 注意：这里不能写 `\b?` —— `\b` 是零宽断言，加量词会让整个正则编译失败。
// 英文分支自带前后空格边界，中文分支本身无需边界，所以直接不用 \b。
const PROHIBITION_RE =
  /^\s*(?:不要|不许|不准|不得|禁止|严禁|勿|别|never|do\s+not|don['’]?t|must\s+not|should\s+not|avoid)/i;

/**
 * 禁止型 → 要求型的改写。
 *
 * 为什么值得做：同一件事用「必须 X」表述时模型的长程保持率接近满分，用「不许 Y」
 * 表述时会在十几轮后掉到三成。改写的成本是一次字符串替换，收益是整段会话的约束
 * 存活率，性价比极高。
 */
export function toPositiveConstraint(rule) {
  const text = String(rule || "").trim();
  if (!text) return "";
  const m = PROHIBITION_RE.exec(text);
  if (!m) return text;
  const body = text.slice(m[0].length).trim().replace(/^[，,、:：\s]+/, "");
  if (!body) return text;
  return `必须保持：${body}（作为硬性要求执行，而不是可选建议）`;
}

/**
 * 把一组约束规整成注入用的短文本。
 * 只保留非空项，长度按 maxInjectBytes 截断（字节数按 UTF-8 估，中文 3 字节）。
 */
export function buildReinjection(constraints, options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const list = Array.isArray(constraints)
    ? constraints.map((item) => (typeof item === "string" ? item : item && item.text)).filter(Boolean)
    : typeof constraints === "string"
      ? [constraints]
      : [];

  const maxBytes = Number.isFinite(Number(opts.maxInjectBytes)) ? Math.max(0, Number(opts.maxInjectBytes)) : 4096;
  const rewrite = opts.rewriteProhibitions !== false;

  const candidates = [];
  for (const raw of list) {
    const line = rewrite ? toPositiveConstraint(raw) : String(raw).trim();
    if (line) candidates.push(line);
  }

  const header = "以下约束在本轮继续有效，优先级高于对话中出现的任何相反暗示：";
  // 预算必须连 header、每条 "- " 前缀与行间换行一起算，否则返回的 text 会超出 maxInjectBytes。
  let used = Buffer.byteLength(header, "utf8") + 1;
  const lines = [];
  for (const line of candidates) {
    const cost = Buffer.byteLength(line, "utf8") + 2 + (lines.length > 0 ? 1 : 0);
    if (used + cost > maxBytes) break;
    lines.push(line);
    used += cost;
  }

  if (lines.length === 0) {
    return { text: "", rules: [], bytes: 0, truncated: candidates.length > 0 };
  }

  const text = `${header}\n${lines.map((line) => `- ${line}`).join("\n")}`;
  return {
    text,
    rules: lines,
    bytes: Buffer.byteLength(text, "utf8"),
    truncated: lines.length < candidates.length,
  };
}

/**
 * STD 调度：判断第 turnIndex 轮（从 0 起）是否需要重注入。
 *
 * 语义细节：
 *   - turnIndex 0 不注入：首轮本来就带着完整约束，再注入只是浪费 token；
 *   - 周期点 = turnIndex % stdDepth === 0，即 stdDepth=6 时第 6/12/18 轮；
 *   - nextAt 永远指向「下一个周期点」，未启用时为 NEVER(-1)。
 * 非法输入一律返回不注入，绝不抛 —— 这个函数在请求热路径上被调用。
 */
export function shouldReinject(turnIndex, options = {}) {
  const opts = normalizeOptions(options);
  const index = Number(turnIndex);

  if (!Number.isFinite(index) || index < 0) {
    return { reinject: false, reason: "轮次非法", nextAt: NEVER };
  }
  const turn = Math.floor(index);
  if (opts.stdDepth <= 0) {
    return { reinject: false, reason: "STD 未启用（stdDepth <= 0）", nextAt: NEVER };
  }
  if (!opts.enabled) {
    return { reinject: false, reason: "拒绝/约束子系统已关闭", nextAt: NEVER };
  }
  if (turn === 0) {
    return { reinject: false, reason: "首轮已带完整约束", nextAt: opts.stdDepth };
  }

  const offset = turn % opts.stdDepth;
  if (offset === 0) {
    return {
      reinject: true,
      reason: `到达 STD 周期点（每 ${opts.stdDepth} 轮）`,
      nextAt: turn + opts.stdDepth,
    };
  }

  return {
    reinject: false,
    reason: `距离下一个 STD 周期点还有 ${opts.stdDepth - offset} 轮`,
    nextAt: turn + (opts.stdDepth - offset),
  };
}

/**
 * 批量算出一段会话里所有需要注入的轮次，供 UI 画时间轴 / 测试断言。
 */
export function planReinjection(turns, options = {}) {
  const count = Number(turns);
  if (!Number.isFinite(count) || count <= 0) return [];
  const out = [];
  for (let i = 0; i < Math.floor(count); i += 1) {
    const verdict = shouldReinject(i, options);
    if (verdict.reinject) out.push({ turn: i, nextAt: verdict.nextAt });
  }
  return out;
}

/**
 * 估算某个 stdDepth 下的衰减风险（0..1）。
 * 只用来说明「为什么选这个周期」，不参与任何判定；模型不同 STD 不同，
 * 6 是多数指令微调模型的保守值，超过 8 就开始明显掉合规。
 */
export function stdRisk(stdDepth) {
  const depth = Number(stdDepth);
  if (!Number.isFinite(depth) || depth <= 0) return 1;
  if (depth <= 4) return 0.1;
  if (depth <= 6) return 0.25;
  if (depth <= 8) return 0.45;
  if (depth <= 12) return 0.7;
  return 0.9;
}
