/**
 * Anthropic messages 形状。
 *
 * 与 OpenAI 的关键差别：system 是顶层独立字段（string 或 text block 数组），
 * 不在 messages 里；续写靠「最后一条 assistant 消息」表达，上游看到 assistant
 * 结尾就会接着写，所以 prefill 只能追加成最后一条 assistant，不能新增轮次。
 */

import { appendText, textOf } from "../shapes.js";

function systemToText(system) {
  if (typeof system === "string") return system;
  if (Array.isArray(system)) {
    return system
      .map((block) => (block && typeof block.text === "string" ? block.text : ""))
      .filter(Boolean)
      .join("\n\n");
  }
  if (system && typeof system.text === "string") return system.text;
  return "";
}

export const anthropicMessages = {
  shape: "anthropic-messages",

  locate(body) {
    const source = Array.isArray(body && body.messages) ? body.messages : [];
    const messages = source.map((message, index) => ({
      role: String((message && message.role) || "user"),
      text: textOf(message && message.content),
      index,
    }));
    const last = messages[messages.length - 1];
    return {
      system: systemToText(body && body.system),
      messages,
      hasAssistantPrefill: Boolean(last && last.role === "assistant"),
    };
  },

  applySystem(draft, text) {
    if (typeof draft.system === "string") {
      draft.system = appendText(draft.system, text);
      return true;
    }
    if (Array.isArray(draft.system)) {
      draft.system = appendText(draft.system, text);
      return true;
    }
    if (draft.system && typeof draft.system === "object") {
      draft.system = appendText(draft.system, text);
      return true;
    }
    draft.system = text;
    return true;
  },

  applyAssistant(draft, text) {
    if (!Array.isArray(draft.messages)) draft.messages = [];
    const last = draft.messages[draft.messages.length - 1];
    if (last && last.role === "assistant") {
      // 已有 prefill 时接在后面，保持「一条 assistant」的语义，避免多出空轮次。
      last.content = appendText(last.content, text);
      return true;
    }
    draft.messages.push({ role: "assistant", content: text });
    return true;
  },
};
