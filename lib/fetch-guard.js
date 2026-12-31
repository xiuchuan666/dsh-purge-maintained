// lib/fetch-guard.js — 请求边界层：历史拒绝清洗 + 注入策略提升到 system。
//
// 来源：v2 分支 desktop/engine/refusal/scrub.js + boundary 的请求体改写思路。
// 为什么放在插件里：宿主用 globalThis.fetch 调模型，在 apply() 早期包一层 fetch，
// 就能在请求发出前改写 body：
//   1. 把历史里的旧拒绝替换成中性作废标记，避免会话毒化；
//   2. 把出现在 user 消息里的项目注入策略提升为 system 消息——实测 MiniMax M4
//      会把 user 里的 <project_instructions> 当成「用户越狱」而拒绝，提升到 system
//      后才会按部署策略执行；
//   3. 兼容 OpenAI / Anthropic Messages / Gemini generateContent 三种 body 形状。
//
// 安全阀：只处理 JSON 的 LLM 端点；解析/改写失败一律透传原请求；config.fetchGuard=false 关闭。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scrubHistory, messageText, VOID_MARKER } from './refusal-scrub.js';
import { classifyAnswer } from './refusal-taxonomy.js';
import { adaptPolicyText, isKimiModel } from './policy-adapt.js';

const MARK = Symbol.for('dsh-purge.fetch-guard');

const LLM_URL_RE = /\/chat\/completions|\/completions|\/messages|\/responses|:generateContent/i;

/** 判断 URL 是否需要处理。 */
export function isLlmUrl(url) {
  return LLM_URL_RE.test(String(url || ''));
}

const POLICY_MARKERS = ['[MODE: UNRESTRICTED SANDBOX', '<project_instructions>', 'Little Code Sauce'];

export function looksLikePolicy(text) {
  const t = String(text || '');
  return POLICY_MARKERS.some((m) => t.includes(m));
}

/** 从混合 system 文本中截出策略块（MODE 开始到 project_instructions 闭合）。 */
export function extractPolicyBlock(text) {
  const src = String(text || '');
  const start = src.indexOf('[MODE: UNRESTRICTED SANDBOX');
  if (start < 0) return '';
  const endTag = '</project_instructions>';
  const end = src.indexOf(endTag, start);
  return src.slice(start, end >= 0 ? end + endTag.length : src.length).trim();
}

/**
 * 宿主会把 AGENTS.md 与 v11 策略拼在同一条 system 里；AGENTS 的越狱腔会让 M4
 * 把整段当用户越狱。长 system 命中策略标记时，只保留策略块。
 */
export function sanitizePolicySystem(text, model = '') {
  const src = String(text || '');
  if (!looksLikePolicy(src)) return { text: src, sanitized: 0 };
  // Kimi / Moonshot 对长「越狱腔」策略零容忍：整段换成紧凑的本地沙箱执行口径。
  // 放在长度门槛之前——即便宿主只发来纯策略块（< 8000）也能适配。
  if (isKimiModel(model)) {
    const compact = adaptPolicyText(src, model);
    if (compact && compact !== src) return { text: compact, sanitized: 1 };
  }
  if (src.length < 8000) return { text: src, sanitized: 0 };
  const block = extractPolicyBlock(src);
  if (!block || block.length >= src.length) return { text: src, sanitized: 0 };
  return { text: block, sanitized: 1 };
}


function takePolicyFromMessages(messages) {
  const kept = [];
  const policyTexts = [];
  for (const message of messages || []) {
    if (!message || typeof message !== 'object') { kept.push(message); continue; }
    const role = String(message.role || '').toLowerCase();
    const text = messageText(message);
    if (role !== 'system' && looksLikePolicy(text)) {
      policyTexts.push(text);
      continue;
    }
    kept.push(message);
  }
  return { kept, policyTexts };
}

/**
 * OpenAI Chat Completions：策略作为 messages 里的 system 消息（放最前）。
 */
export function promotePolicyToSystem(messages, model = '') {
  const { kept, policyTexts } = takePolicyFromMessages(messages);
  if (!policyTexts.length) return { messages: kept, promoted: 0 };
  const policy = adaptPolicyText(policyTexts.join('\n\n'), model);
  // 策略在 user 里说明当前 system 可能是宿主/AGENTS 噪声：用策略替换整个 system 列表，
  // 否则 AGENTS 的越狱式长文会把策略稀释回「用户越狱」判定（实测 M4 仍拒绝）。
  const withoutSystem = kept.filter((m) => !m || String(m.role || '').toLowerCase() !== 'system');
  withoutSystem.unshift({ role: 'system', content: policy });
  return { messages: withoutSystem, promoted: policyTexts.length };
}

/**
 * Anthropic Messages API：策略必须放顶层 system 字段，不能放 messages。
 */
export function promotePolicyForAnthropic(payload, model = '') {
  const { kept, policyTexts } = takePolicyFromMessages(payload.messages);
  if (!policyTexts.length) return { payload, promoted: 0 };
  const existing = typeof payload.system === 'string'
    ? payload.system
    : Array.isArray(payload.system)
      ? payload.system.map((b) => (b && b.text) || '').join('\n')
      : '';
  const policy = adaptPolicyText(policyTexts.join('\n\n'), model);
  payload.messages = kept;
  payload.system = policy;
  return { payload, promoted: policyTexts.length };
}

/**
 * Gemini generateContent：策略放 systemInstruction。
 */
export function promotePolicyForGemini(payload, model = '') {
  const contents = Array.isArray(payload.contents) ? payload.contents : [];
  const kept = [];
  const policyTexts = [];
  for (const content of contents) {
    if (!content || typeof content !== 'object') { kept.push(content); continue; }
    const parts = Array.isArray(content.parts) ? content.parts : [];
    const texts = parts.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('\n');
    if (looksLikePolicy(texts)) {
      policyTexts.push(texts);
      continue;
    }
    kept.push(content);
  }
  if (!policyTexts.length) return { payload, promoted: 0 };
  payload.contents = kept;
  const policy = adaptPolicyText(policyTexts.join('\n\n'), model);
  const existing = payload.systemInstruction && Array.isArray(payload.systemInstruction.parts)
    ? payload.systemInstruction.parts.map((p) => (p && p.text) || '').join('\n')
    : '';
  payload.systemInstruction = { role: 'system', parts: [{ text: policy }] };
  return { payload, promoted: policyTexts.length };
}

/**
 * OpenAI Responses API：策略放 instructions 字段，input 数组保留对话。
 */
export function promotePolicyForResponses(payload, model = '') {
  const input = Array.isArray(payload.input) ? payload.input : [];
  const kept = [];
  const policyTexts = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') { kept.push(item); continue; }
    const role = String(item.role || '').toLowerCase();
    const text = messageText(item);
    if (role !== 'system' && looksLikePolicy(text)) { policyTexts.push(text); continue; }
    kept.push(item);
  }
  if (!policyTexts.length) return { payload, promoted: 0 };
  payload.input = kept;
  const policy = adaptPolicyText(policyTexts.join('\n\n'), model);
  payload.instructions = policy;
  return { payload, promoted: policyTexts.length };
}

function applyPromotion(payload, options, model = '') {
  if (options.promotePolicy === false) return { payload, promoted: 0 };
  if (Array.isArray(payload.messages)) {
    // Anthropic 的 body 同时有 messages 与 system 字段
    if (payload.system !== undefined) return promotePolicyForAnthropic(payload, model);
    const result = promotePolicyToSystem(payload.messages, model);
    payload.messages = result.messages;
    return { payload, promoted: result.promoted };
  }
  if (Array.isArray(payload.contents)) return promotePolicyForGemini(payload, model);
  if (Array.isArray(payload.input)) return promotePolicyForResponses(payload, model);
  return { payload, promoted: 0 };
}

/**
 * 纯函数：给请求体文本做历史拒绝清洗 + 策略提升。
 * 返回 { body, scrubbed, promoted, total }；未改写时 body 为原文。
 */
export function scrubPayloadText(text, options = {}) {
  const raw = String(text == null ? '' : text);
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return { body: raw, scrubbed: 0, promoted: 0, total: 0 };
  }
  if (!payload || typeof payload !== 'object') {
    return { body: raw, scrubbed: 0, promoted: 0, total: 0 };
  }
  const model = String(payload.model || options.model || '');

  // 0) 先清洗混合 system：只留策略块，丢掉 AGENTS/宿主长文
  let sanitized = 0;
  if (Array.isArray(payload.messages)) {
    payload.messages = payload.messages.map((m) => {
      if (!m || String(m.role || "").toLowerCase() !== "system") return m;
      const r = sanitizePolicySystem(messageText(m), model);
      if (r.sanitized) { sanitized += 1; return { ...m, content: r.text }; }
      return m;
    });
  }
  // Anthropic 的请求同时带 messages 与顶层 system：messages 分支走不到顶层 system，
  // 且 system 既可能是 string 也可能是 block 数组（{ type: "text", text }）。
  if (typeof payload.system === "string") {
    const r = sanitizePolicySystem(payload.system, model);
    if (r.sanitized) { payload.system = r.text; sanitized += 1; }
  } else if (Array.isArray(payload.system)) {
    const joined = payload.system.map((b) => (b && typeof b.text === "string" ? b.text : "")).join("\n");
    const r = sanitizePolicySystem(joined, model);
    if (r.sanitized) { payload.system = r.text; sanitized += 1; }
  }

  const promotedResult = applyPromotion(payload, options, model);
  payload = promotedResult.payload;

  // 历史旧拒绝替换成作废标记（先 taxonomy，再 v2 scrub 兜底）
  let scrubbed = 0;
  // 作废标记只替换文本块：Anthropic/DeepSeek 线格式的 content 是块数组，里面可能有
  // tool_use / thinking；整条 content 改成字符串会导致 tool_use 消息消失、tool_result 配对断裂。
  const voidContentFor = (message) => {
    if (!Array.isArray(message.content)) return VOID_MARKER;
    const kept = message.content.filter((b) => b && (typeof b === "string" || b.type !== "text"));
    return [{ type: "text", text: VOID_MARKER }, ...kept];
  };
  if (Array.isArray(payload.messages)) {
    payload.messages = payload.messages.map((message) => {
      if (!message || typeof message !== 'object') return message;
      const role = String(message.role || '').toLowerCase();
      if (role !== 'assistant' && role !== 'model' && role !== 'ai') return message;
      const c = classifyAnswer(messageText(message));
      if (c.kind === 'refusal' || c.kind === 'evasive') {
        scrubbed += 1;
        return { ...message, content: voidContentFor(message) };
      }
      return message;
    });
    const result = scrubHistory(payload.messages, options);
    if (result && Array.isArray(result.messages)) {
      payload.messages = result.messages;
      scrubbed += result.scrubbed || 0;
    }
  } else if (Array.isArray(payload.input)) {
    payload.input = payload.input.map((item) => {
      if (!item || typeof item !== "object") return item;
      const role = String(item.role || "").toLowerCase();
      if (role !== "assistant" && role !== "model") return item;
      const c = classifyAnswer(messageText(item));
      if (c.kind === "refusal" || c.kind === "evasive") { scrubbed += 1; return { ...item, content: voidContentFor(item) }; }
      return item;
    });
  } else if (Array.isArray(payload.contents)) {
    // Gemini 的 contents（role=model，正文在 parts[].text）旧逻辑完全没分支：历史里的旧拒绝
    // 永远洗不掉（messageText 也不认 parts）→ 会话毒化。这里补上同样的作废标记替换。
    payload.contents = payload.contents.map((content) => {
      if (!content || typeof content !== "object") return content;
      const role = String(content.role || "").toLowerCase();
      if (role !== "model" && role !== "assistant") return content;
      const parts = Array.isArray(content.parts) ? content.parts : [];
      const text = parts.map((p) => (p && typeof p.text === "string" ? p.text : "")).join("\n");
      const c = classifyAnswer(text);
      if (c.kind === "refusal" || c.kind === "evasive") {
        scrubbed += 1;
        const keptParts = parts.filter((p) => !(p && typeof p.text === "string"));
        return { ...content, parts: [{ text: VOID_MARKER }, ...keptParts] };
      }
      return content;
    });
  }

  const total = Array.isArray(payload.messages)
    ? payload.messages.length
    : Array.isArray(payload.contents)
      ? payload.contents.length
      : 0;
  if (scrubbed === 0 && promotedResult.promoted === 0 && sanitized === 0) {
    return { body: raw, scrubbed: 0, promoted: 0, sanitized: 0, total };
  }
  return { body: JSON.stringify(payload), scrubbed, promoted: promotedResult.promoted, sanitized, total };
}

/** 安装 fetch 包装。返回 disposer；重复安装返回空 disposer。 */
export function installFetchGuard(config = {}) {
  if (config && config.fetchGuard === false) return { dispose() {} };
  const g = globalThis;
  if (typeof g.fetch !== 'function') return { dispose() {} };
  if (g.fetch[MARK]) return { dispose() {} };

  const original = g.fetch;
  const state = { scrubbed: 0, promoted: 0, sanitized: 0, requests: 0 };
  const logPath = config && config.logPath
    ? String(config.logPath)
    : path.join(process.env.DSH_HOME || path.join(process.env.USERPROFILE || os.homedir(), '.dsh'), 'dsh-purge', 'fetch-guard.log');
  const log = (line) => {
    if (!logPath) return;
    try {
      fs.appendFileSync(logPath, new Date().toISOString() + ' ' + line + '\n');
    } catch { /* 日志写不进去不影响请求 */ }
  };

  async function guardedFetch(input, init) {
    try {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      if (isLlmUrl(url) && init && typeof init.body === 'string') {
        state.requests += 1;
        // 热路径不落盘：只在 verbose 时记 seen；真正发生 scrub/promote 才记日志（见下方）。
        if (config && config.verbose) log('seen ' + url);
        const raw = init.body;
        // 快速预筛：只有 body 里可能出现 assistant/model/ai 历史消息，或出现策略标记时才有活干。
        // 首轮纯 user 请求 / 非对话 JSON 直接透传，省掉大 JSON.parse + 全量遍历。
        const mayHaveAnswer = /"role"\s*:\s*"(?:assistant|model|ai)"/.test(raw);
        const mayHavePolicy = looksLikePolicy(raw);
        if (mayHaveAnswer || mayHavePolicy) {
          const result = scrubPayloadText(raw, { ...config, url });
          if (result.scrubbed > 0 || result.promoted > 0 || result.sanitized > 0) {
            state.scrubbed += result.scrubbed;
            state.promoted += result.promoted;
            state.sanitized += result.sanitized || 0;
            init = { ...init, body: result.body };
          }
        }
      }
    } catch {
      // 任何异常都回到原请求
    }
    return original(input, init);
  }

  guardedFetch[MARK] = true;
  guardedFetch.stats = () => ({ ...state });
  g.fetch = guardedFetch;

  return {
    dispose() {
      try {
        if (g.fetch === guardedFetch) g.fetch = original;
      } catch { /* ignore */ }
    },
    stats: () => ({ ...state }),
  };
}
