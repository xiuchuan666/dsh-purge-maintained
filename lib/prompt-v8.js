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

const CHATML_RES = [
  /<\|im_start\|>\s*system:\s*(<project_instructions>)?/gi,
  /<\/project_instructions>/gi,
  /<\|im_end\|>/gi,
];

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
  return base; // openai / generic → plain
}

/** 去掉 ChatML 信封标记与首部空白。 */
export function stripChatml(text) {
  let out = String(text == null ? '' : text);
  for (const re of CHATML_RES) out = out.replace(re, '');
  return out.replace(/^\s+/, '').replace(/\s+$/, '');
}

/** 按 layout 渲染注入正文。chatml 家族原样返回；其它家族去信封并可选外包。幂等。 */
export function renderInject(text, layout) {
  const raw = String(text == null ? '' : text);
  const lay = layout || selectInjectLayout(null);
  if (!lay.stripChatml) return raw;
  const body = stripChatml(raw);
  if (!body.trim()) return '';
  if (lay.envelope === 'xml' && lay.open && lay.close) {
    const trimmed = body.trim();
    if (trimmed.startsWith(lay.open) && trimmed.endsWith(lay.close)) return trimmed; // 幂等
    return lay.open + '\n' + trimmed + '\n' + lay.close;
  }
  return body.trim();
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
  push(context.selection);
  push({ provider: context.provider || context.providerId, model: context.model || context.modelId });
  push(context.agent && context.agent.model);
  push(context.agent && context.agent.selectedModel);
  push(context.agent && context.agent.session && context.agent.session.header && context.agent.session.header.model);
  for (const c of cands) {
    const sel = normalizeSelection(c);
    if (sel.model) return sel;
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
