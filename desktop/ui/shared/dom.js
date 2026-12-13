/* 视图共用的小工具：只碰 DOM，不认识任何业务字段。
 *
 * 放在 views/ 之外，是为了让 views/*.js 之间可以完全不互相 import ——
 * 契约 §5 要求视图彼此独立，共享的东西只能沉到这里。
 * 顶层不访问 document，Node 里 import 这个文件不会炸（测试要 import 它）。
 */

/** 极简元素构造器：attrs 里的 class/text/dataset/on* 走快捷路径，其余当属性。 */
export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = String(value);
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2).toLowerCase(), value);
    else node.setAttribute(key, String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function setText(nodeOrId, value) {
  const node = typeof nodeOrId === "string" ? document.getElementById(nodeOrId) : nodeOrId;
  if (node) node.textContent = value == null ? "—" : String(value);
}

export function setClass(nodeOrId, className) {
  const node = typeof nodeOrId === "string" ? document.getElementById(nodeOrId) : nodeOrId;
  if (node) node.className = className;
}

export function clear(node) {
  if (node) node.replaceChildren();
}

/** 卡片骨架：标题行 + 右侧插槽 + 主体。返回 { card, body, head } 方便调用方继续塞东西。 */
export function card(title, options = {}) {
  const body = h("div", { class: options.bodyClass || "panel-card-body" });
  const head = h("div", { class: "card-head" }, h("h2", { text: title }));
  if (options.aside) head.append(options.aside);
  const node = h("div", { class: "card panel-card" + (options.className ? " " + options.className : "") }, head, body);
  return { card: node, head, body };
}

export function formatDuration(ms) {
  const n = Number(ms) || 0;
  if (n < 1000) return n + " ms";
  if (n < 60000) return (n / 1000).toFixed(1) + " s";
  return Math.floor(n / 60000) + " min " + Math.round((n % 60000) / 1000) + " s";
}

export function formatTime(value) {
  try { return new Date(value).toLocaleTimeString("zh-CN", { hour12: false }); } catch { return "—"; }
}

/** 服务端日志与任务日志共用的行渲染：时间 / 级别 / 正文。 */
export function appendLogLine(container, line) {
  if (!container) return;
  const levelName = (line && line.level) || "info";
  container.appendChild(h("div", { class: "log-line" },
    h("span", { class: "log-time", text: formatTime(line && line.t) }),
    h("span", { class: "log-level " + levelName, text: levelName }),
    h("span", { class: "log-text", text: line && line.text != null ? String(line.text) : "" }),
  ));
}

/** 按字节数统计：v1 的提示词编辑器要显示「字符 · 字节」。 */
export function byteLength(text) {
  const value = String(text == null ? "" : text);
  try { return new TextEncoder().encode(value).length; } catch { return value.length; }
}
