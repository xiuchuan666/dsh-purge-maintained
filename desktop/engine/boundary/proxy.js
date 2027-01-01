/**
 * 本地改写代理：把请求转发到 upstream，只在出站 body 上做边界改写。
 *
 * 三条不能破的底线：
 *   1. 只发一次请求，只打 upstream —— 代理多做一次「探测」就等于替用户多发一次
 *      计费请求，还会把鉴权头带出去；
 *   2. 鉴权头一个字都不动 —— 改写的是提示词边界，不是身份；
 *   3. 响应原样 pipe —— SSE 一旦被缓冲，前端就只能等整段结束才看到第一个字，
 *      流式语义当场失效。
 *
 * 读 body 是为了改写，所以这里必须先把请求体收全；超过上限就直接 413，
 * 因为缓冲区已经不再保留字节，转发出去只会是一份被截断的 JSON。
 */

import http from "node:http";
import https from "node:https";

import { detectShape } from "./shapes.js";
import { rewriteRequest, normalizePolicy } from "./rewrite.js";

export const MAX_BUFFER_BYTES = 32 * 1024 * 1024;

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

function parseUpstream(upstream) {
  const raw = String(upstream || "").trim();
  if (!raw) throw new Error("boundary upstream 未配置");
  const url = new URL(raw);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`boundary upstream 协议不支持：${url.protocol}`);
  }
  return url;
}

/** upstream 可能带路径前缀（如 http://host/api），拼路径时不能把它丢掉。 */
export function joinUpstreamPath(basePath, requestUrl) {
  const base = String(basePath || "").replace(/\/+$/, "");
  const incoming = String(requestUrl || "/");
  const at = incoming.indexOf("?");
  const pathname = at >= 0 ? incoming.slice(0, at) : incoming;
  const search = at >= 0 ? incoming.slice(at) : "";
  if (!base) return `${pathname.startsWith("/") ? pathname : `/${pathname}`}${search}`;
  return `${base}${pathname.startsWith("/") ? pathname : `/${pathname}`}${search}`;
}

function forwardHeaders(reqHeaders, upstreamUrl, bodyLength) {
  const out = {};
  for (const [key, value] of Object.entries(reqHeaders || {})) {
    const name = key.toLowerCase();
    if (HOP_BY_HOP.has(name) || name === "host" || name === "content-length") continue;
    out[key] = value;
  }
  out.host = upstreamUrl.host;
  const hadLength = Object.keys(reqHeaders || {}).some((key) => key.toLowerCase() === "content-length");
  if (bodyLength > 0 || hadLength) out["content-length"] = String(bodyLength);
  return out;
}

function responseHeaders(upstreamHeaders) {
  const out = {};
  for (const [key, value] of Object.entries(upstreamHeaders || {})) {
    if (HOP_BY_HOP.has(key.toLowerCase())) continue;
    out[key] = value;
  }
  return out;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let overflow = false;
    let settled = false;
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
    };
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BUFFER_BYTES) {
        // 超限后继续消费但不再累积：连接要正常读完才能干净地回 413，
        // 半路 destroy 会让客户端看到连接重置而不是一个可读的错误。
        overflow = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => settle(resolve, { buffer: Buffer.concat(chunks), overflow, total: size }));
    req.on("error", (error) => settle(reject, error));
    // 客户端中途断开时 close 可能先于/不带 error 到达，不能让 Promise 永远挂着。
    req.on("close", () => {
      if (!req.complete) settle(reject, Object.assign(new Error("request aborted"), { code: "ECONNRESET" }));
    });
  });
}

function sendJson(res, status, payload) {
  if (!res || res.writableEnded || res.destroyed) return;
  if (res.headersSent) {
    try { res.end(); } catch { /* ignore */ }
    return;
  }
  const text = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(Buffer.byteLength(text, "utf8")),
    "cache-control": "no-store",
  });
  res.end(text);
}

/**
 * 创建代理服务器（不 listen）。
 * @param {{upstream: string, policy?: object|(() => object), onAudit?: (event: object) => void, fetchImpl?: Function}} options
 */
export function createProxyServer(options = {}) {
  const upstreamUrl = parseUpstream(options.upstream);
  const state = {
    enabled: true,
    shapeCounts: {},
    lastRewriteAt: 0,
    upstream: upstreamUrl.toString(),
    requests: 0,
    rewrites: 0,
  };

  const policyOf = () => {
    const raw = typeof options.policy === "function" ? options.policy() : options.policy;
    return normalizePolicy(raw || {});
  };

  const audit = (event) => {
    if (typeof options.onAudit !== "function") return;
    try {
      options.onAudit(event);
    } catch {
      /* 审计是旁路，不能反过来打断请求 */
    }
  };

  const transport = upstreamUrl.protocol === "https:" ? https : http;

  const handleRequest = async (req, res) => {
    state.requests += 1;
    const policy = policyOf();
    const enabled = state.enabled !== false && policy.enabled !== false && policy.mode !== "off";

    let body;
    try {
      body = await readBody(req);
    } catch (error) {
      sendJson(res, 400, { ok: false, error: String(error && error.message), code: "BOUNDARY_BODY" });
      return;
    }

    const isTextual = /json|text|xml/i.test(String(req.headers["content-type"] || "application/json"));
    if (body.overflow) {
      // 超大请求体已经不再保留字节，转发出去只会是一份被截断的 JSON，
      // 让上游报一个看不懂的 400。直接 413 更接近事实。
      sendJson(res, 413, { ok: false, error: "请求体超过边界代理缓冲上限", code: "BOUNDARY_BODY_TOO_LARGE" });
      audit({
        t: Date.now(),
        kind: "rewrite",
        shape: null,
        applied: [],
        skipped: "body_too_large",
        detail: { method: req.method, url: String(req.url || ""), bytesIn: body.total, status: 413 },
      });
      return;
    }

    const canRewrite =
      enabled && body.buffer.length > 0 && isTextual && (req.method === "POST" || req.method === "PUT" || req.method === "PATCH");

    let outBuffer = body.buffer;
    let shape = null;
    let applied = [];
    let skipped = enabled ? "unknown_shape" : "disabled";

    if (canRewrite) {
      const text = body.buffer.toString("utf8");
      let parsed = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
      shape = parsed ? detectShape(req.url, parsed) : null;
      if (shape) {
        state.shapeCounts[shape] = (state.shapeCounts[shape] || 0) + 1;
        const result = rewriteRequest(shape, parsed, policy);
        applied = Array.isArray(result.applied) ? result.applied : [];
        skipped = result.skipped || "";
        if (applied.some((row) => row.bytes > 0)) {
          outBuffer = Buffer.from(JSON.stringify(result.body), "utf8");
          state.rewrites += 1;
          state.lastRewriteAt = Date.now();
        }
      } else {
        skipped = "unknown_shape";
      }
    } else if (enabled && body.buffer.length === 0) {
      skipped = "no_body";
    }

    const path = joinUpstreamPath(upstreamUrl.pathname === "/" ? "" : upstreamUrl.pathname, req.url);
    const headers = forwardHeaders(req.headers, upstreamUrl, outBuffer.length);

    let audited = false;
    const finish = (status, extra = {}) => {
      if (audited) return;
      audited = true;
      audit({
        t: Date.now(),
        kind: "rewrite",
        shape,
        applied,
        skipped,
        detail: {
          method: req.method,
          url: String(req.url || ""),
          bytesIn: body.buffer.length,
          bytesOut: outBuffer.length,
          status,
          ...extra,
        },
      });
    };

    // fetchImpl 只作为可注入的转发实现存在（测试与自定义传输）；默认走 http.request，
    // 因为它对 SSE 的「边收边发」语义最稳，不会被任何中间层整段缓冲。
    if (typeof options.fetchImpl === "function") {
      try {
        const abort = new AbortController();
        const onClientClose = () => {
          if (!res.writableEnded) abort.abort();
        };
        res.once("close", onClientClose);
        const response = await options.fetchImpl(`${upstreamUrl.origin}${path}`, {
          method: req.method,
          headers,
          body: outBuffer.length > 0 ? outBuffer : undefined,
          signal: abort.signal,
        });
        if (res.writableEnded || res.destroyed) {
          if (response.body && typeof response.body.cancel === "function") {
            try { await response.body.cancel(); } catch { /* ignore */ }
          }
          res.off("close", onClientClose);
          return;
        }
        res.writeHead(response.status, responseHeaders(Object.fromEntries(response.headers.entries())));
        if (response.body && typeof response.body.getReader === "function") {
          // 注入的 fetch 也必须保住流式语义：await arrayBuffer() 会把整段 SSE 攒完，
          // 那就等于用 fetch 把 http.request 换掉的同时把功能也换掉了。
          const reader = response.body.getReader();
          const onCloseCancel = () => {
            if (!res.writableEnded && typeof reader.cancel === "function") {
              Promise.resolve(reader.cancel()).catch(() => {});
            }
          };
          res.once("close", onCloseCancel);
          try {
            for (;;) {
              const { value, done } = await reader.read();
              if (done) break;
              if (res.writableEnded || res.destroyed) {
                if (typeof reader.cancel === "function") Promise.resolve(reader.cancel()).catch(() => {});
                break;
              }
              if (!res.write(Buffer.from(value))) {
                // 背压等待 drain 必须同时监听 close：否则客户端在背压期间断开，Promise 永远不 resolve。
                await new Promise((resolve) => {
                  const onClose = () => { res.off("drain", onDrain); resolve(); };
                  const onDrain = () => { res.off("close", onClose); resolve(); };
                  res.once("drain", onDrain);
                  res.once("close", onClose);
                });
              }
            }
          } finally {
            res.off("close", onCloseCancel);
          }
        } else {
          const buf = Buffer.from(await response.arrayBuffer());
          if (!res.writableEnded && !res.destroyed) res.write(buf);
        }
        if (!res.writableEnded && !res.destroyed) res.end();
        res.off("close", onClientClose);
        finish(response.status, { transport: "fetch" });
      } catch (error) {
        if (!res.headersSent) {
          sendJson(res, 502, { ok: false, error: String(error && error.message), code: "BOUNDARY_UPSTREAM" });
        } else {
          try {
            res.destroy();
          } catch {
            /* 已经写过响应头，只能断开 */
          }
        }
        finish(502, { transport: "fetch", error: String(error && error.message) });
      }
      return;
    }

    const upstreamReq = transport.request(
      {
        protocol: upstreamUrl.protocol,
        // new URL("http://[::1]:8080").hostname 带方括号 "[::1]"，http.request 的 hostname 不能带括号。
        hostname: upstreamUrl.hostname.replace(/^\[|\]$/g, ""),
        port: upstreamUrl.port || (upstreamUrl.protocol === "https:" ? 443 : 80),
        method: req.method,
        path,
        headers,
      },
      (upstreamRes) => {
        if (res.writableEnded || res.destroyed) {
          upstreamRes.resume();
          return;
        }
        res.writeHead(upstreamRes.statusCode || 502, responseHeaders(upstreamRes.headers));
        if (res.socket) res.socket.setNoDelay(true);
        upstreamRes.pipe(res);
        upstreamRes.on("end", () => finish(upstreamRes.statusCode || 502));
        upstreamRes.on("error", () => {
          try {
            res.destroy();
          } catch {
            /* 客户端已断开 */
          }
        });
      },
    );

    upstreamReq.on("error", (error) => {
      if (res.headersSent) {
        try {
          res.destroy();
        } catch {
          /* 已经写过响应头，只能断开 */
        }
      } else {
        sendJson(res, 502, { ok: false, error: String(error && error.message), code: "BOUNDARY_UPSTREAM" });
      }
      finish(502, { error: String(error && error.message) });
    });

    // 客户端中途断开（用户按了停止）时必须把上游也掐掉，否则计费请求还在跑。
    req.on("aborted", () => upstreamReq.destroy());
    // POST body 发完后 aborted 不再触发；SSE 流式期间用户停止/关页面触发的是 res 的 close。
    res.on("close", () => {
      if (!res.writableEnded && !upstreamReq.destroyed) upstreamReq.destroy();
    });

    if (outBuffer.length > 0) upstreamReq.end(outBuffer);
    else upstreamReq.end();
  };

  const server = http.createServer((req, res) => {
    // async listener 返回的 Promise 没人接：任何漏网异常都会变成 unhandledRejection 杀掉整个进程。
    void handleRequest(req, res).catch((error) => {
      const message = String(error && error.message ? error.message : error);
      try {
        sendJson(res, 500, { ok: false, error: message, code: "BOUNDARY_PROXY_ERROR" });
      } catch {
        try { res.destroy(); } catch { /* ignore */ }
      }
      audit({
        t: Date.now(),
        kind: "error",
        detail: { url: String((req && req.url) || ""), error: message },
      });
    });
  });

  return { server, state };
}
