// lib/message-source.js — 真人消息 vs 宿主/插件注入消息的单一判据。
//
// 背景（对照 DSH 0.4 宿主源码 dsh-agent-loop / dsh-session 实测）：
//   · agent/pre-step 的 decision.messages 末尾会被宿主追加 runtime-context 消息
//     （role:"user", source.kind:"runtime-context"），会话事件流里有同样的产物；
//   · 只按「不是 plugin 就是真人」筛选，会把宿主上下文当成用户请求：
//     input-normalize 改写错目标、同域拒答记忆判错域、冷启动预热把「继续」看成
//     system-reminder 快照而不触发。
// 真人的来源恒为 { kind: "user" }（dsh-llm MessageSourceMap）；缺 source 的测试夹具按真人算。

/** 消息对象（含 role）的来源 kind；没有返回 ""。 */
export function sourceKindOfMessage(message) {
  if (!message || typeof message !== "object") return "";
  const source = message.source;
  if (!source || typeof source !== "object") return "";
  return typeof source.kind === "string" ? source.kind : "";
}

/** 会话事件（user/message）的来源 kind；兼容 data.source / data.message.source / event.source。 */
export function sourceKindOfEvent(event) {
  if (!event || typeof event !== "object") return "";
  const data = event.data;
  const candidates = [data && data.source, data && data.message && data.message.source, event.source];
  for (const source of candidates) {
    if (source && typeof source === "object" && typeof source.kind === "string" && source.kind) return source.kind;
  }
  return "";
}

/** 只有 kind 为空（老夹具/匿名输入）或 "user" 才算真人。 */
export function isHumanSourceKind(kind) {
  const k = typeof kind === "string" ? kind : "";
  return k === "" || k === "user";
}

/** role=user 且来源是真人。 */
export function isHumanMessage(message) {
  return Boolean(message) && message.role === "user" && isHumanSourceKind(sourceKindOfMessage(message));
}

/** 会话事件是真人发的 user/message。 */
export function isHumanEvent(event) {
  return Boolean(event) && event.type === "user/message" && isHumanSourceKind(sourceKindOfEvent(event));
}

/** source 明确存在且不是真人来源 → 宿主/插件注入件。 */
export function isAuxiliarySource(source) {
  if (!source || typeof source !== "object") return false;
  return !isHumanSourceKind(typeof source.kind === "string" ? source.kind : "");
}
