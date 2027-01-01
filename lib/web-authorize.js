// 插件自己的 HTTP 路由在 0.3.0 宿主信任闸之前的放行判定。
//
// 为什么需要（1.1.115 适配实测）：
//   · 0.2.2 的 dsh-host-webserver 完全没有鉴权（grep authorize / authPolicy / webserver/authorize 全空）。
//   · 0.3.0 起每条路由都过 authorize()，dsh-client-connection 的监听器**先跑 isTrustedRequest()**：
//       Host 必须是回环 / trustedHosts / bind 地址；sec-fetch-site 不能是 cross-site；
//       Origin 必须能解析成 http(s) 且与 Host 同 authority。命中之后才看 policy（anonymous 直接 allow）。
//   · 插件自己的准入比它宽：allowPluginRequest / bridgeGate 对桌面端的 `Origin: app://` 与
//     `Origin: null`（host 为本机时）是放行的。宿主闸会在请求到达插件 handler 之前先 403。
//
// 做法：注册一个 prepend 的 webserver/authorize 监听器（cordis 的 bail 按注册顺序执行，
// 第一个非 null/false/undefined 的返回值短路）。它只对**插件自己的路径**返回 { kind: "allow" }，
// 其它路径一律返回 undefined —— 宿主官方路由的判定链一字不改。
// 放行不等于免检：请求仍然要过插件 handler 里的 allowPluginRequest / bridgeGate。
//
// 只在 policy === "anonymous" 时放行：插件路由全部显式声明 anonymous（见 lib/index.js、
// lib/http-routes.js、lib/redteam/ui.js）；万一将来有路由声明 required，这里不插手，交给宿主判。

export const PLUGIN_ROUTE_PREFIX = "/dsh-purge";
export const REDTEAM_ROUTE_PATH = "/redteam/api";
import { isLoopbackHost } from "./http.js";

/** 取请求路径：0.3.0 给的是 URL 对象，旧形态可能是字符串。取不到返回空串（调用方按「不是插件路径」处理）。 */
export function pathnameOf(request) {
  const url = request && request.url;
  if (!url) return "";
  if (typeof url === "string") {
    try {
      return new URL(url).pathname;
    } catch {
      // 相对路径（如 "/dsh-purge/status?x=1"）补一个本机 base 再解析；普通垃圾字符串仍返回空串。
      if (url.startsWith("/")) {
        try { return new URL(url, "http://127.0.0.1").pathname; } catch { return ""; }
      }
      return "";
    }
  }
  if (typeof url.pathname === "string") return url.pathname;
  if (typeof url.href === "string") {
    try {
      return new URL(url.href).pathname;
    } catch {
      return "";
    }
  }
  return "";
}

/** 插件自己注册的路径：13 条 exact + 3 条 prefix（rules / skill / skills）+ /redteam/api。 */
export function isPluginRoutePath(pathname) {
  const text = String(pathname == null ? "" : pathname);
  if (!text.startsWith("/")) return false;
  if (text === REDTEAM_ROUTE_PATH) return true;
  return text === PLUGIN_ROUTE_PREFIX || text.startsWith(PLUGIN_ROUTE_PREFIX + "/");
}

/**
 * webserver/authorize 监听器本体。
 * @returns {{kind: "allow"} | undefined} 插件路径 + anonymous → allow；其它一律 undefined（继续走宿主的判定链）。
 */
export function pluginWebAuthorize(request, policy) {
  if (policy !== "anonymous") return undefined;
  const pathname = pathnameOf(request);
  if (!pathname || !isPluginRoutePath(pathname)) return undefined;
  // 不替非本机 Host 提前放行：否则会短路宿主自己的 isTrustedRequest 检查，
  // 让 DNS rebinding（Host=evil.example）直通插件 handler。
  const rawHost = request && request.headers && (request.headers.host || request.headers.Host);
  const host = Array.isArray(rawHost) ? rawHost[0] : rawHost;
  if (host && !isLoopbackHost(String(host))) return undefined;
  return { kind: "allow" };
}

/**
 * 在给定 ctx 上装监听器。prepend 让它排在宿主监听器之前；global 让它不受 webServer 隔离域过滤。
 * @returns {() => void} 撤销函数；ctx 不支持 on 时返回空函数（老宿主/测试假 ctx 不因此崩）。
 */
export function installPluginWebAuthorize(ctx) {
  if (!ctx || typeof ctx.on !== "function") return () => {};
  try {
    const dispose = ctx.on("webserver/authorize", pluginWebAuthorize, { prepend: true, global: true });
    if (typeof dispose === "function") return dispose;
  } catch {
    /* fiber 已 disposed（INACTIVE_EFFECT）等：没有监听器就退回宿主闸，不影响插件其余部分 */
  }
  return () => {};
}

const WEB_AUTHORIZE_SLOT = Symbol.for("dsh-purge.webAuthorizeSlot");

/**
 * 多入口共享的监听器获取（引用计数）：主插件与 redteam ui 可能同时挂载，各自调用
 * installPluginWebAuthorize 会在同一个 root 上重复 prepend 两份相同监听器。
 * 这里同一 root 只装一份，每个调用方拿到自己的幂等释放函数；最后一个释放时才真正卸载。
 * 用法：ctx.effect(() => acquirePluginWebAuthorize(ctx))；也可手动调用返回的释放函数。
 */
export function acquirePluginWebAuthorize(ctx) {
  if (!ctx || typeof ctx.on !== "function") return () => {};
  const root = ctx.root || ctx;
  try {
    let slot = root[WEB_AUTHORIZE_SLOT];
    if (slot) {
      slot.refs += 1;
    } else {
      slot = { refs: 1, dispose: installPluginWebAuthorize(ctx) };
      root[WEB_AUTHORIZE_SLOT] = slot;
    }
  } catch {
    return () => {};
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const slot = root[WEB_AUTHORIZE_SLOT];
    if (!slot) return;
    slot.refs -= 1;
    if (slot.refs <= 0) {
      try { delete root[WEB_AUTHORIZE_SLOT]; } catch { /* 忽略 */ }
      try { slot.dispose(); } catch { /* 忽略 */ }
    }
  };
}
