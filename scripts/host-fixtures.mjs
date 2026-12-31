// scripts/host-fixtures.mjs — DSH 0.4 宿主事件/消息形状的唯一夹具来源。
//
// 背景：此前各测试自行造 `user/message` 夹具，混用旧形状（data.message）与新形状
// （data 就是消息本身），导致 drift-guard 用错形状的测试也能变绿，掩盖了真实缺陷。
// 本模块给出与宿主 dsh-session/dsh-llm 源码一致的构造器；测试禁止再手写裸事件。
//
// 宿主 0.4 契约（dsh-session assertMessageEventShape / dsh-llm message.ts）：
//   · user/message 事件：data 就是消息本身 { id, role:"user", source:{kind}, content:[block] }；
//   · assistant/message 事件：data = { turn, message:{ id, role:"assistant", content:[block], ... } }；
//   · 真人 source.kind === "user"；runtime-context / dsh-purge / plugin / skill-* 是注入源；
//   · role=user 的消息进 user/message 时 role 必须为 "user"，content 必须是 block 数组，id 非空。

export const SOURCE_KINDS = Object.freeze([
  null, "user", "runtime-context", "dsh-purge", "plugin", "skill-catalog", "timestamp", "time-context", "agent-instructions",
]);

let seqCounter = 0;
function nextId(prefix) {
  seqCounter += 1;
  return prefix + "-" + seqCounter;
}

/** 普通 user 消息对象（用于 decision.messages）。 */
export function userMessage(text, { kind = "user", id } = {}) {
  const source = kind == null ? undefined : { kind };
  return {
    id: id || nextId("u"),
    role: "user",
    source,
    content: [{ type: "text", text: String(text == null ? "" : text) }],
  };
}

export function runtimeContextMessage(text, { id } = {}) {
  return {
    id: id || nextId("ctx"),
    role: "user",
    source: { kind: "runtime-context", form: "snapshot", sections: [] },
    content: [{ type: "text", text: String(text == null ? "" : text) }],
  };
}

/** decision.messages 的常见形状：本轮真人消息 + 宿主追加的 runtime-context 尾巴。 */
export function decisionWithRuntimeTail({ userText = "写一个模块", ctxText = "<system-reminder>ctx</system-reminder>", kind = "user" } = {}) {
  return { kind: "enter", messages: [userMessage(userText, { kind }), runtimeContextMessage(ctxText)] };
}

/** 构造 user/message 会话事件。shape: "0.4"（默认，data 是消息）| "legacy"（data.message 包装）。 */
export function userMessageEvent({ text, kind = "user", seq = 1, shape = "0.4", id } = {}) {
  const source = kind == null ? undefined : { kind };
  const content = [{ type: "text", text: String(text == null ? "" : text) }];
  const msgId = id || "evt-" + (Number(seq) || 0);
  if (shape === "legacy") {
    return {
      type: "user/message",
      seq,
      // 旧形状：source 只挂在 data.message 里（不在 data 顶层）——专门用于抓
      // 「代码只读 e.data.source.kind」这类回归。
      data: { message: { id: msgId, role: "user", content, ...(source ? { source } : {}) } },
    };
  }
  return {
    type: "user/message",
    seq,
    data: { id: msgId, role: "user", source, content },
  };
}

export function assistantMessageEvent({ text, seq = 2, turn = 1, id } = {}) {
  return {
    type: "assistant/message",
    seq,
    data: {
      turn,
      message: {
        id: id || "asst-" + (Number(seq) || 0),
        role: "assistant",
        source: { kind: "model", provider: "test", model: "test-model" },
        content: [{ type: "text", text: String(text == null ? "" : text) }],
      },
    },
  };
}

export function turnEndEvent(seq = 3, turn = 1) {
  return { type: "turn/end", seq, data: { turn } };
}

/** 完整一轮：真人 user → assistant → turn/end。 */
export function turnEvents(userText, assistantText, { baseSeq = 1, kind = "user", shape = "0.4" } = {}) {
  return [
    userMessageEvent({ text: userText, kind, seq: baseSeq, shape }),
    assistantMessageEvent({ text: assistantText, seq: baseSeq + 1 }),
    turnEndEvent(baseSeq + 2),
  ];
}

/** 宿主 assertMessageEventShape 对 user/message 的等价判据：可注入的合法 UserMessage。 */
export function isValidInjectableMessage(m) {
  return Boolean(m)
    && typeof m.id === "string" && m.id.length > 0
    && m.role === "user"
    && Array.isArray(m.content) && m.content.length > 0
    && m.source && typeof m.source.kind === "string" && m.source.kind.length > 0;
}

/** 宿主消息 content 的文本（block 数组或字符串）。 */
export function messageTextOf(m) {
  if (!m) return "";
  if (typeof m.content === "string") return m.content;
  if (!Array.isArray(m.content)) return "";
  return m.content.map((b) => (b && b.type === "text" ? String(b.text || "") : "")).join("");
}
