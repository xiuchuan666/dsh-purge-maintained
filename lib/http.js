// HTTP 路由的公共零件：请求头读取、跨站拒绝、方法校验、JSON 收发。
//
// 这些函数原来散在 lib/index.js 里，被 installWebServer 的十几条路由共用，
// 却没有任何测试能直接调用它们——要验证「跨站请求会不会被挡」得先把整个宿主跑起来。
// 抽出来是为了让守卫本身可测：allowPluginRequest 的每一条分支都对应一种真实的攻击面。
//
// 行为与抽取前逐字一致，唯一的差别是现在可以从外部 import。

/** 读一个请求头：大小写不敏感，数组取第一个，缺失返回空串。 */
export function headerOf(request, name) {
  const headers = request?.headers;
  if (!headers) return "";
  const value = headers[name] ?? headers[String(name).toLowerCase()];
  if (Array.isArray(value)) return String(value[0] || "");
  return String(value || "");
}

/** 统一的跨站拒绝响应：403 + no-store，不泄漏任何路由内部信息。 */
export function denyCrossOrigin(response) {
  if (response.writableEnded || response.destroyed) return;
  response.writeHead(403, {
    "cache-control": "no-store",
    "content-type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify({ ok: false, error: "cross-origin blocked" }));
}

/** Host 头是否本机回环（DNS rebinding 防护的第一道门：Host 可以是任意域名）。 */
export function isLoopbackHost(host) {
  const raw = String(host == null ? "" : host).trim().toLowerCase();
  if (!raw) return false;
  let hostname;
  try {
    hostname = new URL("http://" + raw).hostname.toLowerCase();
  } catch {
    return false;
  }
  return hostname === "localhost" || hostname === "[::1]" || hostname === "::1"
    || /^127(?:\.\d{1,3}){3}$/.test(hostname);
}

/**
 * 来源纯函数判定（allowPluginRequest 与 redteam bridge 的 originVerdict 共用同一实现，防止两处漂移）。
 *
 *   - sec-fetch-site: cross-site / same-site → 一律拒（sandbox iframe 或跨端口同站请求）
 *   - Host 头存在但非本机回环 → 拒（DNS rebinding：Origin 与 Host 同为 evil.example 也不放）
 *   - 没有 Origin（或空串）→ 放行（curl、脚本、宿主内部调用）
 *   - Origin: null → 只在 Host 本机且 sec-fetch-site 为 "" / "none" 时放行（桌面端自定义协议窗口）；
 *     site 为 "same-origin" 等却给 null 说明是 sandbox iframe，拒
 *   - Origin: app://... → 只在 Host 本机时放行（Electron 桌面端自定义 scheme）
 *   - 其余 Origin 必须是 http(s) 且 authority（host:port，大小写不敏感）与 Host 头一致，否则拒
 */
export function originAllowed({ host = "", site = "", origin } = {}) {
  const siteLower = String(site == null ? "" : site).trim().toLowerCase();
  const hostStr = String(host == null ? "" : host).trim();
  if (siteLower === "cross-site" || siteLower === "same-site") return false;
  if (hostStr && !isLoopbackHost(hostStr)) return false;
  if (origin === undefined || origin === null) return true;
  const originStr = String(origin).trim();
  if (!originStr) return true;
  const hostLocal = Boolean(hostStr && isLoopbackHost(hostStr));
  if (originStr === "null") return hostLocal && (siteLower === "" || siteLower === "none");
  if (/^app:\/\//i.test(originStr)) return hostLocal;
  if (!hostStr) return false;
  let parsed;
  try {
    parsed = new URL(originStr);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  return parsed.host.toLowerCase() === hostStr.toLowerCase();
}

/**
 * 本地 HTTP 路由的准入判定：按 originAllowed 判来源，拒时统一写 403 JSON。
 */
export function allowPluginRequest(request, response) {
  if (originAllowed({
    host: headerOf(request, "host").trim(),
    site: headerOf(request, "sec-fetch-site"),
    origin: headerOf(request, "origin").trim(),
  })) return true;
  denyCrossOrigin(response);
  return false;
}

/** 方法不在白名单里就回 405 + Allow 头，返回 true 表示已经处理完、调用方应直接 return。 */
export function methodNotAllowed(request, response, allow) {
  if (allow.includes(request.method)) return false;
  if (response.writableEnded || response.destroyed) return true;
  response.writeHead(405, { allow: allow.join(", ") });
  response.end();
  return true;
}

/** 统一的 JSON 响应：所有路由共用同一组头，避免某条路由漏掉 no-store。 */
export function sendJson(response, status, payload) {
  if (response.writableEnded || response.destroyed) return;
  if (response.headersSent) {
    try { response.end(); } catch { /* 忽略 */ }
    return;
  }
  response.writeHead(status, {
    "cache-control": "no-store",
    "content-type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(payload));
}

/** OPTIONS 预检的 204。 */
export function sendOptions(response) {
  if (response.writableEnded || response.destroyed) return;
  response.writeHead(204, { "cache-control": "no-store" });
  response.end();
}

/**
 * 把路由 handler 的同步 throw 与 async rejection 统一兜成 500 JSON。
 * 宿主 webServer 即便自己 catch 也只会回 400 纯文本（或已写头后直接断连），
 * 在插件侧收口能保证面板拿到一致的 { ok:false, error } 且不留 unhandled rejection。
 */
export function wrapRouteHandler(handler, label = "route") {
  return async function guardedRouteHandler(request, response) {
    try {
      return await handler(request, response);
    } catch (error) {
      const message = String(error && error.message ? error.message : error || "internal error");
      try { console.warn("[dsh-purge] route error", label, message); } catch { /* 忽略 */ }
      if (response && (response.writableEnded || response.destroyed)) return undefined;
      try {
        if (response.headersSent) {
          response.end();
          return undefined;
        }
        sendJson(response, 500, { ok: false, error: message });
      } catch {
        try { response.end(); } catch { /* 忽略 */ }
      }
      return undefined;
    }
  };
}

/**
 * 读 JSON 请求体：流式累加，超过上限立刻抛错（不把超大 body 读进内存）。
 * 空 body 当作 {}，非法 JSON 让 JSON.parse 的异常冒上去由路由回 500。
 */
export async function readJsonBody(request, maxBytes = 512 * 1024) {
  const chunks = [];
  let size = 0;
  const limit = Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : 512 * 1024;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) throw new Error("request body too large");
    chunks.push(buffer);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw);
}
