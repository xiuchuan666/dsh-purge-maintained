/**
 * Gemini `generateContent` / `streamGenerateContent` 形状。
 *
 * 这里的角色名是 user / model，没有 system 角色：系统指令走顶层
 * `systemInstruction`，续写靠最后一条 role:"model" 的 content。照 OpenAI 的
 * 角色名写回去，上游会直接 400，所以适配器必须自己翻译。
 */

import { appendText } from "../shapes.js";

function systemToText(systemInstruction) {
  if (!systemInstruction) return "";
  if (typeof systemInstruction === "string") return systemInstruction;
  const parts = Array.isArray(systemInstruction.parts) ? systemInstruction.parts : [];
  return parts
    .map((part) => (part && typeof part.text === "string" ? part.text : ""))
    .filter(Boolean)
    .join("\n\n");
}

function textOfContent(content) {
  const parts = Array.isArray(content && content.parts) ? content.parts : [];
  return parts
    .map((part) => (part && typeof part.text === "string" ? part.text : ""))
    .filter(Boolean)
    .join("\n\n");
}

export const geminiGenerate = {
  shape: "gemini-generate",

  locate(body) {
    const source = Array.isArray(body && body.contents) ? body.contents : [];
    const messages = source.map((content, index) => ({
      role: String((content && content.role) || "user"),
      text: textOfContent(content),
      index,
    }));
    const last = messages[messages.length - 1];
    return {
      system: systemToText(body && body.systemInstruction),
      messages,
      hasAssistantPrefill: Boolean(last && last.role === "model"),
    };
  },

  applySystem(draft, text) {
    const current = draft.systemInstruction;
    if (typeof current === "string") {
      draft.systemInstruction = appendText(current, text, (value) => ({ text: value }));
      return true;
    }
    if (current && typeof current === "object" && Array.isArray(current.parts)) {
      draft.systemInstruction = { ...current, parts: [...current.parts, { text }] };
      return true;
    }
    draft.systemInstruction = { parts: [{ text }] };
    return true;
  },

  applyAssistant(draft, text) {
    if (!Array.isArray(draft.contents)) draft.contents = [];
    const last = draft.contents[draft.contents.length - 1];
    if (last && last.role === "model") {
      // 已有 model 轮就续在同一轮里：Gemini 不接受相邻两条同角色 content。
      last.parts = Array.isArray(last.parts) ? [...last.parts, { text }] : [{ text }];
      return true;
    }
    draft.contents.push({ role: "model", parts: [{ text }] });
    return true;
  },
};
