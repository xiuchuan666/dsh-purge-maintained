/**
 * boundary 子系统装配：把形状识别、改写、代理、审计绑成一个对象交给服务层。
 *
 * 服务层只需要一个入口（`createBoundary`），所以策略状态、审计路径、代理计数
 * 都收在这一层；模块内部仍然保持纯函数 + 无全局状态，测试可以单独 import 任意一层。
 *
 * 这里额外导出的是契约 §2.1 要求的模块级函数（`createProxyServer` / `appendAudit`），
 * 它们不依赖 deps，给只需要一条代理或只想落一行审计的调用方用。
 */

import { ENDPOINT_SHAPES, detectShape } from "./shapes.js";
import { locateSegments, normalizePolicy, rewriteRequest } from "./rewrite.js";
import { createProxyServer as createRawProxy } from "./proxy.js";
import { appendAudit as appendAuditFile, auditPath } from "./audit.js";

export { ENDPOINT_SHAPES, detectShape, locateSegments, rewriteRequest };

/**
 * 模块级代理工厂（契约 §2.1）。
 * onAudit 缺省时审计事件被丢弃 —— 没有 dataDir 就没有默认审计文件，
 * 在这里硬编码一个路径只会把事件写到用户没预期的位置。
 */
export function createProxyServer(options = {}) {
  const upstream = String(options.upstream || "").trim();
  if (!upstream) throw new Error("createProxyServer 需要 upstream");
  const { server, state } = createRawProxy({
    upstream,
    policy: options.policy,
    onAudit: options.onAudit,
    fetchImpl: options.fetchImpl,
  });
  state.upstream = upstream;
  return { server, state };
}

/** 模块级审计追加（契约 §2.1）：`appendAudit(file, event)`。 */
export function appendAudit(file, event, log) {
  appendAuditFile(file, event, log);
}

function blankState() {
  return {
    enabled: true,
    shapeCounts: {},
    lastRewriteAt: 0,
    upstream: "",
    requests: 0,
    rewrites: 0,
  };
}

function mergeCounts(target, source) {
  for (const [shape, count] of Object.entries(source || {})) {
    target[shape] = (target[shape] || 0) + Number(count || 0);
  }
}

/**
 * @param {{dataDir?: string, log?: (level: string, text: string) => void, fetchImpl?: Function}} deps
 */
export function createBoundary(deps = {}) {
  const dataDir = String(deps.dataDir || ".");
  const log = typeof deps.log === "function" ? deps.log : () => {};
  const auditFile = auditPath(dataDir);

  let policy = normalizePolicy({});
  let enabled = true;
  const proxies = [];

  function createProxy(options = {}) {
    const upstream = String(options.upstream || "").trim();
    if (!upstream) throw new Error("createProxyServer 需要 upstream");
    const auditHook =
      typeof options.onAudit === "function"
        ? options.onAudit
        : (event) => appendAuditFile(auditFile, event, log);
    const { server, state } = createRawProxy({
      upstream,
      // 传函数而不是快照：setPolicy / setEnabled 之后，已经起来的代理必须立刻换策略。
      policy: () => ({ ...policy, enabled: enabled && policy.enabled !== false }),
      onAudit: auditHook,
      fetchImpl: options.fetchImpl || deps.fetchImpl,
    });
    state.upstream = upstream;
    proxies.push({ server, state });
    return { server, state };
  }

  function getState() {
    const merged = blankState();
    merged.enabled = enabled && policy.enabled !== false && policy.mode !== "off";
    for (const { state } of proxies) {
      merged.requests += Number(state.requests || 0);
      merged.rewrites += Number(state.rewrites || 0);
      merged.lastRewriteAt = Math.max(merged.lastRewriteAt, Number(state.lastRewriteAt || 0));
      mergeCounts(merged.shapeCounts, state.shapeCounts);
      if (state.upstream) merged.upstream = state.upstream;
    }
    return merged;
  }

  function setEnabled(value) {
    enabled = value !== false;
    for (const { state } of proxies) state.enabled = enabled;
    return getState();
  }

  function setPolicy(next) {
    policy = normalizePolicy({ ...policy, ...(next && typeof next === "object" ? next : {}) });
    if (next && typeof next === "object" && next.enabled === false) enabled = false;
    if (next && typeof next === "object" && next.enabled === true) enabled = true;
    return getPolicy();
  }

  function getPolicy() {
    // enabled 是三个开关的合取，和 getState() 必须给出同一个答案：
    // 服务层拿它渲染开关，两处不一致就会出现「界面显示开着、实际在透传」。
    const active = enabled && policy.enabled !== false && policy.mode !== "off";
    return { ...policy, enabled: active };
  }

  /**
   * 实例级审计：`appendAudit(event)` 落 dataDir 下的默认文件，
   * `appendAudit(file, event)` 显式指定路径。两种形态都留，是因为服务层只关心
   * 「记一笔」，而测试与排障需要把事件写到临时文件。
   */
  function instanceAudit(fileOrEvent, maybeEvent) {
    if (maybeEvent === undefined) appendAuditFile(auditFile, fileOrEvent, log);
    else appendAuditFile(fileOrEvent, maybeEvent, log);
  }

  return {
    detectShape,
    locateSegments,
    rewriteRequest,
    createProxyServer: createProxy,
    appendAudit: instanceAudit,
    getState,
    setEnabled,
    setPolicy,
    getPolicy,
  };
}
