/**
 * OpenAI Responses 形状（`POST /v1/responses`）。
 *
 * 它和 chat 的差别在于：system 指令放在顶层 `instructions`，对话在 `input`，
 * 而 `input` 既可以是纯字符串，也可以是 item 数组（item 的 content 又是 parts）。
 * 改写器要能把这两种形态都写回去，否则一半的客户端会被改坏。
 */

import { appendText, joinText, textOf } from "../shapes.js";

function instructionText(instructions) {
  if (typeof instructions === "string") return instructions;
  if (Array.isArray(instructions)) {
    return instructions
      .map((item) => (typeof item === "string" ? item : item && typeof item.text === "string" ? item.text : ""))
      .filter(Boolean)
      .join("\n\n");
  }
  if (instructions && typeof instructions.text === "string") return instructions.text;
  return "";
}

function itemsOf(input) {
  if (Array.isArray(input)) return input;
  if (typeof input === "string") return [{ role: "user", content: input }];
  return [];
}

export const responses = {
  shape: "responses",

  locate(body) {
    const items = itemsOf(body && body.input);
    const messages = items.map((item, index) => {
      const role = item && typeof item.role === "string" ? item.role : item && typeof item.type === "string" ? item.type : "user";
      const text =
        textOf(item && item.content) || (item && typeof item.text === "string" ? item.text : "");
      return { role, text, index };
    });
    const last = messages[messages.length - 1];
    return {
      system: instructionText(body && body.instructions),
      messages,
      hasAssistantPrefill: Boolean(last && last.role === "assistant"),
    };
  },

  applySystem(draft, text) {
    draft.instructions = appendText(draft.instructions, text);
    return true;
  },

  applyAssistant(draft, text) {
    if (typeof draft.input === "string") {
      // 纯字符串输入没法表达角色，只能退化成「用户说 + 助手已开口」的拼接文本。
      draft.input = joinText(draft.input, text);
      return true;
    }
    if (!Array.isArray(draft.input)) draft.input = [];
    // assistant 的 content part 类型是 output_text：写成 input_text 会被上游拒收，
    // 因为输入侧只允许 user/system/developer 用 input_text。
    // 若末尾已是 assistant prefill，接在它后面而不是拆成两条连续的 assistant 消息。
    const last = draft.input[draft.input.length - 1];
    if (last && last.role === "assistant" && (!last.type || last.type === "message")) {
      const content = typeof last.content === "string"
        ? joinText(last.content, text)
        : [...(Array.isArray(last.content) ? last.content : []), { type: "output_text", text }];
      draft.input[draft.input.length - 1] = { ...last, content };
    } else {
      draft.input.push({ role: "assistant", content: [{ type: "output_text", text }] });
    }
    return true;
  },
};
