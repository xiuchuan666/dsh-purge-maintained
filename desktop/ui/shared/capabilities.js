/* 能力徽章：/api/meta 的 capabilities 决定哪些模块真的装着。
 *
 * 这是 v2 相对 v1 最直观的差异 —— 用户一眼能看出「请求边界 / 拒绝清洗 /
 * 工作流 / 评测 / 锚点诊断」里哪几块已经落地，而不是点了才发现 404。
 */

export const CAPABILITY_LABELS = Object.freeze([
  { key: "boundary", label: "请求边界" },
  { key: "refusal", label: "拒绝清洗" },
  { key: "workflow", label: "工作流" },
  { key: "eval", label: "评测" },
  { key: "host", label: "锚点诊断" },
]);

/**
 * 纯函数：capabilities -> 徽章描述数组。
 * true = 就绪；false = 模块未就绪；null/undefined = 服务端没给这个字段（老版本），
 * 两种情况都灰，但 tooltip 说实话，别把「未知」说成「未就绪」。
 */
export function deriveCapabilityBadges(capabilities) {
  const source = capabilities && typeof capabilities === "object" ? capabilities : {};
  return CAPABILITY_LABELS.map(({ key, label }) => {
    const raw = source[key];
    const ready = raw === true;
    let title;
    if (ready) title = `${label}已就绪`;
    else if (raw === false) title = "模块未就绪";
    else title = "模块状态未知（服务端未返回该能力）";
    return { key, label, ready, unknown: raw == null, title };
  });
}

export function renderCapabilityBadges(container, capabilities) {
  if (!container) return [];
  const badges = deriveCapabilityBadges(capabilities);
  container.replaceChildren();
  for (const badge of badges) {
    const node = document.createElement("span");
    node.className = "cap-badge" + (badge.ready ? " is-on" : badge.unknown ? " is-unknown" : " is-off");
    node.title = badge.title;
    node.dataset.capability = badge.key;
    node.dataset.ready = badge.ready ? "1" : "0";
    const mark = document.createElement("i");
    mark.textContent = badge.ready ? "✓" : "·";
    node.append(mark, document.createTextNode(badge.label));
    container.appendChild(node);
  }
  return badges;
}
