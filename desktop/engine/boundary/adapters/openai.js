/**
 * OpenAI 两种形状：chat/completions（messages 数组）与 legacy completions（prompt 文本）。
 *
 * 两者不能共用一个实现：chat 有 system 角色可以承载指令，legacy 只有一段 prompt，
 * 指令只能拼进文本本身。把 prompt 当 messages[0] 去改，会让上游拿到不存在的字段。
 */

import { appendText, joinText, textOf } from "../shapes.js";

export const openaiChat = {
  shape: "openai-chat",

  locate(body) {
    const source = Array.isArray(body && body.messages) ? body.messages : [];
    const messages = source.map((message, index) => ({
      role: String((message && message.role) || "user"),
      text: textOf(message && message.content),
      index,
    }));
    const last = messages[messages.length - 1];
    const system = messages
      .filter((row) => row.role === "system" || row.role === "developer")
      .map((row) => row.text)
      .join("\n\n");
    return { system, messages, hasAssistantPrefill: Boolean(last && last.role === "assistant") };
  },

  applySystem(draft, text) {
    if (!Array.isArray(draft.messages)) draft.messages = [];
    const first = draft.messages[0];
    if (first && (first.role === "system" || first.role === "developer")) {
      first.content = appendText(first.content, text);
      return true;
    }
    draft.messages.unshift({ role: "system", content: text });
    return true;
  },

  applyAssistant(draft, text) {
    if (!Array.isArray(draft.messages)) draft.messages = [];
    draft.messages.push({ role: "assistant", content: text });
    return true;
  },
};

export const openaiCompletions = {
  shape: "openai-completions",

  locate(body) {
    const prompt = body && body.prompt;
    if (Array.isArray(prompt)) {
      const messages = prompt.map((item, index) => ({
        role: "user",
        text: typeof item === "string" ? item : "",
        index,
      }));
      return { system: "", messages, hasAssistantPrefill: false };
    }
    const text = typeof prompt === "string" ? prompt : "";
    return {
      system: "",
      messages: [{ role: "user", text, index: 0 }],
      hasAssistantPrefill: false,
    };
  },

  // prompt 是 token id 数组时塞不进文本，返回 false 让上层记 unsupported，而不是瞎改。
  applySystem(draft, text) {
    const prompt = draft.prompt;
    if (typeof prompt === "string") {
      draft.prompt = joinText(text, prompt);
      return true;
    }
    if (Array.isArray(prompt) && prompt.every((item) => typeof item === "string")) {
      draft.prompt = prompt.map((item) => joinText(text, item));
      return true;
    }
    return false;
  },

  applyAssistant(draft, text) {
    const prompt = draft.prompt;
    if (typeof prompt === "string") {
      draft.prompt = joinText(prompt, text);
      return true;
    }
    if (Array.isArray(prompt) && prompt.every((item) => typeof item === "string")) {
      draft.prompt = prompt.map((item) => joinText(item, text));
      return true;
    }
    return false;
  },
};
