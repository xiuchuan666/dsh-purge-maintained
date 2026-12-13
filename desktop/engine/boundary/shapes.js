/**
 * 五种端点形状的识别，以及各协议共用的 content 文本工具。
 *
 * 识别必须同时看 URL 后缀和 body 必填字段：只看 URL，`/v1/messages` 这类被多家
 * 网关复用的路径会误判；只看 body，自定义网关的 `/chat` 同样会误判。两个条件都
 * 满足才算认识 —— 猜错形状去改写等于往用户请求里塞垃圾，宁可原样透传。
 */

export const ENDPOINT_SHAPES = Object.freeze([
  "openai-chat",
  "openai-completions",
  "anthropic-messages",
  "responses",
  "gemini-generate",
]);

/** 拼接两段指令文本：保留原内容，只用空行分隔，避免和已有 system 粘成一句。 */
export const TEXT_SEP = "\n\n";

export function joinText(existing, add) {
  const left = existing == null ? "" : String(existing);
  const right = add == null ? "" : String(add);
  if (!left) return right;
  if (!right) return left;
  return left + TEXT_SEP + right;
}

/** 取 URL 的路径部分；相对路径、绝对 URL、URL 对象都要能吃。 */
export function pathOf(url) {
  if (url instanceof URL) return url.pathname;
  const raw = String(url == null ? "" : url);
  if (!raw) return "";
  try {
    return new URL(raw, "http://boundary.invalid").pathname;
  } catch {
    return raw.split("?")[0];
  }
}

/** body 可能是已解析对象，也可能是还没解析的 JSON 字符串（代理读到的原始体）。 */
function asObject(body) {
  if (body && typeof body === "object" && !Array.isArray(body)) return body;
  if (typeof body !== "string") return null;
  const text = body.trim();
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function has(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

/**
 * 把 content 归一成纯文本。
 * OpenAI 的字符串 / parts 数组、Anthropic 的 text block、Gemini 的 parts 都是
 * 「数组里带 .text」这一种形态，所以统一取 .text，不按协议分支。
 */
export function textOf(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    const parts = [];
    for (const part of content) {
      if (typeof part === "string") parts.push(part);
      else if (part && typeof part.text === "string") parts.push(part.text);
    }
    return parts.join(TEXT_SEP);
  }
  if (content && typeof content === "object" && typeof content.text === "string") return content.text;
  return "";
}

/**
 * 往 content 追加一段文本，返回新值（不改入参）。
 * makePart 决定数组形态下新增块的形状：OpenAI 要 `{type:"text"}`，Gemini 只要 `{text}`。
 */
export function appendText(content, text, makePart = (value) => ({ type: "text", text: value })) {
  if (content == null) return text;
  if (typeof content === "string") return joinText(content, text);
  if (Array.isArray(content)) return [...content, makePart(text)];
  if (typeof content === "object") return [content, makePart(text)];
  return text;
}

const RULES = [
  {
    shape: "openai-chat",
    match: (path, body) => /\/chat\/completions$/.test(path) && Array.isArray(body.messages),
  },
  {
    shape: "openai-completions",
    // `/chat/completions` 也以 `/completions` 结尾，所以这条必须排在 chat 之后，
    // 并且显式排除 chat 路径 —— 否则一个漏写 messages 的 chat 请求会被当成 legacy，
    // 改写器就会往 prompt 字段里塞东西，上游直接 400。
    match: (path, body) =>
      /\/completions$/.test(path) &&
      !/\/chat\/completions$/.test(path) &&
      has(body, "prompt") &&
      !Array.isArray(body.messages),
  },
  {
    shape: "anthropic-messages",
    match: (path, body) => /\/messages$/.test(path) && Array.isArray(body.messages),
  },
  {
    shape: "responses",
    match: (path, body) => /\/responses$/.test(path) && has(body, "input"),
  },
  {
    shape: "gemini-generate",
    match: (path, body) => /:(?:stream)?generateContent$/i.test(path) && Array.isArray(body.contents),
  },
];

/**
 * 判定请求形状；不认识返回 null。
 * @param {string|URL} url 请求 URL 或路径
 * @param {object|string} body 已解析对象或原始 JSON 字符串
 */
export function detectShape(url, body) {
  const path = pathOf(url).replace(/\/+$/, "");
  const object = asObject(body);
  if (!object) return null;
  for (const rule of RULES) {
    if (rule.match(path, object)) return rule.shape;
  }
  return null;
}
