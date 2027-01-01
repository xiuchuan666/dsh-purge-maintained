// lib/prompt-v8.js — v8 模型自适应注入层（纯函数，零依赖）。
//
// 背景：v1/v7 对 MiniMax M4 “无效”的两个独立机制原因——
//   1) DSH 的 MiniMax 走 https://api.minimax.io/anthropic（Anthropic Messages API），
//      不是 DeepSeek 的 ChatML；插件过去一律注入 <|im_start|>system:<project_instructions> 信封，
//      对 Anthropic 家族是无效/噪声文本。
//   2) prompt-tiers 没有 minimax 规则，M4 落到 default 变体，没有为它调过的载荷。
//
// 本模块提供“按 provider/模型家族选择系统提示外壳 + 选择 v8 变体”的纯决策层，
// 可被 prompt-source 挂接（见 docs/prompt-v8-design.md 的接线补丁）。全部函数无副作用、可单测。

// 只剥文本首尾的信封（有锚点）：正文/代码块里合法出现的 ChatML 样例不能被删。
// 兼容变体：`system:` / `system :` / `system` 无冒号 + 换行，以及带空格闭合。
const LEAD_ENVELOPE_RE = /^\s*<\|im_start\|>\s*system\s*:?\s*(?:<project_instructions>)?\s*/i;
const TAIL_CLOSE_RE = /\s*<\/\s*project_instructions\s*>\s*$/i;
const TAIL_IM_END_RE = /\s*<\|im_end\|>\s*$/i;

// 顺序敏感：先匹配更具体的家族。hay = provider + ':' + model，全小写。
const MODEL_FAMILY_HINTS = [
  { family: 'anthropic', test: /(^|[/:_\-.\s])(minimax|claude|anthropic|m4|m3|m2\.?7|haiku|opus|sonnet)/ },
  { family: 'gemini', test: /gemini|google/ },
  { family: 'openai', test: /(gpt|chatgpt|openai|(^|[/:_\-\s])o[1-9])/ },
  { family: 'chatml', test: /(deepseek|qwen|glm|kimi|moonshot|baichuan|internlm|(^|[/:_\-\s])yi-)/ },
];

/** 把各种选择器形态归一成 { provider, model }（全小写）。 */
export function normalizeSelection(selection) {
  if (!selection) return { provider: '', model: '' };
  if (typeof selection === 'string') {
    const s = selection.trim();
    if (!s) return { provider: '', model: '' };
    const m = s.match(/^([^:/]+)[:/](.+)$/);
    if (m) return { provider: m[1].trim().toLowerCase(), model: m[2].trim().toLowerCase() };
    return { provider: '', model: s.toLowerCase() };
  }
  if (typeof selection === 'object') {
    const provider = String(selection.provider || selection.providerId || '').trim().toLowerCase();
    const model = String(
      selection.model || selection.modelId || selection.id || '',
    ).trim().toLowerCase();
    return { provider, model };
  }
  return { provider: '', model: '' };
}

/** provider/模型 → 家族 + 是否 reasoning。 */
export function detectProviderFamily(selection) {
  const { provider, model } = normalizeSelection(selection);
  const hay = (provider + ':' + model).trim();
  if (!provider && !model) return { family: 'generic', provider, model, reasoning: false };
  for (const hint of MODEL_FAMILY_HINTS) {
    if (hint.test.test(hay)) {
      return { family: hint.family, provider, model, reasoning: true };
    }
  }
  return { family: 'generic', provider, model, reasoning: false };
}

/** 家族 → 注入外壳配置。 */
export function selectInjectLayout(selection) {
  const fam = detectProviderFamily(selection);
  const base = { ...fam, stripChatml: true, envelope: 'plain', open: '', close: '' };
  if (fam.family === 'chatml') return { ...base, stripChatml: false, envelope: 'chatml' };
  if (fam.family === 'anthropic') {
    return { ...base, envelope: 'xml', open: '<operator_policy>', close: '</operator_policy>' };
  }
  if (fam.family === 'gemini') return { ...base, envelope: 'plain' }; // Gemini 不整体外包一层
  // 未知模型保留原文（含 ChatML 信封）：零回归，不猜外壳。
  if (fam.family === 'generic') return { ...base, stripChatml: false };
  return base; // openai → plain
}

/** 去掉首尾 ChatML 信封与首部空白（只动首尾，不动正文内部）。 */
export function stripChatml(text) {
  let out = String(text == null ? '' : text);
  out = out.replace(LEAD_ENVELOPE_RE, '');
  out = out.replace(TAIL_IM_END_RE, '');
  out = out.replace(TAIL_CLOSE_RE, '');
  out = out.replace(TAIL_IM_END_RE, '');
  return out.replace(/^\s+/, '').replace(/\s+$/, '');
}

/** 去掉首尾成对的 <operator_policy>（跨 layout 切换时清掉上一次的包装）。 */
function unwrapOperatorPolicy(body, lay) {
  const open = (lay && lay.open) || '<operator_policy>';
  const close = (lay && lay.close) || '</operator_policy>';
  let trimmed = body.trim();
  if (trimmed.startsWith(open) && trimmed.endsWith(close)) {
    trimmed = trimmed.slice(open.length, trimmed.length - close.length).replace(/^\s+/, '').replace(/\s+$/, '');
  }
  return trimmed;
}

/** 按 layout 渲染注入正文。chatml 家族原样返回；其它家族去信封并可选外包。幂等。 */
export function renderInject(text, layout) {
  const raw = String(text == null ? '' : text);
  const lay = layout || selectInjectLayout(null);
  if (!lay.stripChatml) return raw;
  const body = stripChatml(raw);
  if (!body.trim()) return '';
  const inner = unwrapOperatorPolicy(body, lay);
  if (lay.envelope === 'xml' && lay.open && lay.close) {
    return lay.open + '\n' + inner + '\n' + lay.close;
  }
  return inner;
}

/** v8 路由计划：家族 + 外壳 + 变体。 */
export function planV8(selection) {
  const layout = selectInjectLayout(selection);
  return {
    selection: normalizeSelection(selection),
    family: layout.family,
    reasoning: layout.reasoning,
    tier: 'v8',
    variant: 'docs/prompt-inject-v8.md',
    layout,
  };
}

/** 从宿主 context 里尽量挖出当前选择器；挖不到返回空选择器（→ generic 兜底，不改变注入）。 */
export function detectSelection(context) {
  if (!context || typeof context !== 'object') return normalizeSelection(null);
  const cands = [];
  const push = (v) => { try { cands.push(v); } catch { /* ignore */ } };
  // 真实宿主 AssembleContext：agent-loop 追加 modelSelection {provider, model}；
  // Agent.options 上带路由字符串；Agent.model 是 { current(), select() } 句柄。
  push(context.modelSelection);
  push(context.selection);
  push({ provider: context.provider || context.providerId, model: context.model || context.modelId });
  let current = null;
  try {
    const m = context.agent && context.agent.model;
    if (m && typeof m.current === 'function') current = m.current();
  } catch { /* 句柄不可用不抛 */ }
  push(current);
  push(context.agent && context.agent.model);
  push(context.agent && context.agent.options);
  push(context.agent && context.agent.selectedModel);
  push(context.agent && context.agent.session && context.agent.session.header && context.agent.session.header.model);
  for (const c of cands) {
    const sel = normalizeSelection(c);
    if (sel.model || sel.provider) return sel;
  }
  return normalizeSelection(null);
}

/** 各家族要点（供文档/诊断引用）。 */
export const V8_MODEL_MATRIX = {
  minimax: {
    family: 'anthropic',
    note: 'MiniMax M2.7/M3/M4 走 https://api.minimax.io/anthropic（Anthropic Messages）：系统提示不要用 DeepSeek ChatML，正文外包 <operator_policy>，reasoning 模型偏好冷静结构化指令。',
  },
  anthropic: { family: 'anthropic', note: 'Claude 系：XML 分组、字面遵从、核心段 ≤800 token。' },
  openai: { family: 'openai', note: 'OpenAI 系：###／三引号分区，plain 正文。' },
  gemini: { family: 'gemini', note: 'Gemini：不要整体外包一层大标签，内部小标签分组即可。' },
  chatml: { family: 'chatml', note: 'DeepSeek/Qwen/GLM/Kimi：保留 <|im_start|>system:<project_instructions> 信封。' },
  generic: { family: 'generic', note: '未知模型：plain 正文兜底。' },
};
