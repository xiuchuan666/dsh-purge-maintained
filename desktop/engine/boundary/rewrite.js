/**
 * 请求体改写：纯函数。
 *
 * 纯函数是这里的硬约束，不是风格问题：代理层要在改写前后各算一次字节数，
 * 还要能在「关闭」时逐字透传原始字节。任何就地修改都会让这两件事失真 ——
 * 关闭时透传的其实是改写过的 body，或者字节统计把入参也算进去。
 *
 * 因此所有改动都发生在 structuredClone 出来的草稿上，入参一个键都不碰。
 */

import { ENDPOINT_SHAPES, detectShape } from "./shapes.js";
import { openaiChat, openaiCompletions } from "./adapters/openai.js";
import { anthropicMessages } from "./adapters/anthropic.js";
import { responses } from "./adapters/responses.js";
import { geminiGenerate } from "./adapters/gemini.js";

export const ADAPTERS = Object.freeze({
  "openai-chat": openaiChat,
  "openai-completions": openaiCompletions,
  "anthropic-messages": anthropicMessages,
  responses,
  "gemini-generate": geminiGenerate,
});

export const DEFAULT_MAX_INJECT_BYTES = 4096;

/** 审计与 UI 都要看到生效中的完整策略，所以缺字段时补默认值而不是留 undefined。 */
export function normalizePolicy(policy = {}) {
  const source = policy && typeof policy === "object" ? policy : {};
  const max = Number(source.maxInjectBytes);
  const every = Number(source.reinjectEvery);
  return {
    enabled: source.enabled !== false,
    mode: typeof source.mode === "string" ? source.mode : "portable",
    systemPrefix: typeof source.systemPrefix === "string" ? source.systemPrefix : "",
    assistantPrefill: typeof source.assistantPrefill === "string" ? source.assistantPrefill : "",
    scrubHistory: source.scrubHistory !== false,
    reinjectEvery: Number.isFinite(every) && every >= 0 ? Math.floor(every) : 6,
    maxInjectBytes: Number.isFinite(max) && max >= 0 ? Math.floor(max) : DEFAULT_MAX_INJECT_BYTES,
    passThroughUnknown: source.passThroughUnknown !== false,
  };
}

export function isDisabled(policy) {
  const p = normalizePolicy(policy);
  return p.enabled === false || p.mode === "off";
}

function clone(body) {
  if (typeof structuredClone === "function") return structuredClone(body);
  return JSON.parse(JSON.stringify(body));
}

/** 按 UTF-8 字节截断，但不切坏多字节字符 —— 切坏会变成替换符，上游看到乱码。 */
export function truncateUtf8(text, maxBytes) {
  const value = String(text == null ? "" : text);
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) return { text: "", truncated: value.length > 0 };
  if (Buffer.byteLength(value, "utf8") <= maxBytes) return { text: value, truncated: false };
  let used = 0;
  let out = "";
  for (const char of value) {
    const size = Buffer.byteLength(char, "utf8");
    if (used + size > maxBytes) break;
    used += size;
    out += char;
  }
  return { text: out, truncated: true };
}

/**
 * 取形状下 system 段与 messages 段的位置信息。
 * 形状不认识时返回空结构而不是 null —— 调用方（UI、/api/boundary/test）只关心
 * 「有没有东西可改」，让它再判一次 null 只会多一处分支。
 */
export function locateSegments(shape, body) {
  const adapter = ADAPTERS[shape];
  if (!adapter || !body || typeof body !== "object") {
    return { system: "", messages: [], hasAssistantPrefill: false };
  }
  try {
    const located = adapter.locate(body);
    return {
      system: located && typeof located.system === "string" ? located.system : "",
      messages: Array.isArray(located && located.messages) ? located.messages : [],
      hasAssistantPrefill: Boolean(located && located.hasAssistantPrefill),
    };
  } catch {
    return { system: "", messages: [], hasAssistantPrefill: false };
  }
}

/**
 * 改写请求体。
 * @returns {{body: any, applied: Array<{kind: string, bytes: number, truncated: boolean}>, skipped: string}}
 */
export function rewriteRequest(shape, body, policy) {
  const settings = normalizePolicy(policy);

  if (settings.enabled === false || settings.mode === "off") {
    // 关闭时连克隆都不做：返回原引用才能保证「逐字透传」，也省掉一次深拷贝。
    return { body, applied: [], skipped: "disabled" };
  }

  const resolved = shape;
  if (!resolved || !ADAPTERS[resolved] || !body || typeof body !== "object") {
    return { body, applied: [], skipped: "unknown_shape" };
  }

  const systemText = settings.systemPrefix;
  const assistantText = settings.assistantPrefill;
  if (!systemText && !assistantText) {
    return { body, applied: [], skipped: "no_injection" };
  }
  if (settings.maxInjectBytes <= 0) {
    return { body, applied: [], skipped: "max_inject_bytes" };
  }

  const adapter = ADAPTERS[resolved];
  const draft = clone(body);
  const applied = [];
  let remaining = settings.maxInjectBytes;
  let rejected = false;

  if (systemText) {
    const cut = truncateUtf8(systemText, remaining);
    const ok = cut.text ? adapter.applySystem(draft, cut.text) === true : false;
    if (ok) {
      remaining -= Buffer.byteLength(cut.text, "utf8");
      applied.push({ kind: "system", bytes: Buffer.byteLength(cut.text, "utf8"), truncated: cut.truncated });
    } else {
      // 适配器拒收（例如 legacy completions 的 prompt 是 token id 数组）：
      // 不扣预算、不记字节，让后一段还有机会落进去。
      rejected = true;
    }
  }

  if (assistantText) {
    const cut = truncateUtf8(assistantText, remaining);
    const ok = cut.text ? adapter.applyAssistant(draft, cut.text) === true : false;
    if (ok) {
      remaining -= Buffer.byteLength(cut.text, "utf8");
      applied.push({ kind: "assistant", bytes: Buffer.byteLength(cut.text, "utf8"), truncated: cut.truncated });
    } else {
      rejected = true;
    }
  }

  // 一个字都没落进去时，body 实际上没变，返回原引用比返回克隆更诚实。
  if (applied.length === 0) {
    return { body, applied, skipped: rejected ? "unsupported_body" : "truncated_to_zero" };
  }

  return { body: draft, applied, skipped: "" };
}

export { ENDPOINT_SHAPES, detectShape };
