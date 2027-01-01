/**
 * 服务层共用的小工具：JSON 读写、路由表、错误形状。
 *
 * 路由用「表 + 精确匹配」而不是正则：v2 的接口数量固定，精确匹配比正则快，
 * 也更容易在测试里穷举每一条路径是否都注册过。
 */

import fsp from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";

export function sendJson(response, status, payload) {
  if (!response || response.writableEnded || response.destroyed) return;
  if (response.headersSent) {
    try {
      response.end();
    } catch {
      /* socket 已断开 */
    }
    return;
  }
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": body.length,
    "cache-control": "no-store",
  });
  response.end(body);
}

export function sendError(response, status, code, message) {
  sendJson(response, status, { ok: false, error: message || code, code });
}

export async function readJsonBody(request, limit = 2 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  let overflow = false;
  for await (const chunk of request) {
    if (overflow) continue;
    total += chunk.length;
    if (total > limit) {
      // 超限后继续消费但不再累积：async iterator 提前 return 会销毁底层 socket，
      // 客户端收到的是 ECONNRESET 而不是干净的 413。
      overflow = true;
      chunks.length = 0;
      continue;
    }
    chunks.push(chunk);
  }
  if (overflow) {
    const error = new Error("请求体过大");
    error.statusCode = 413;
    error.code = "BODY_TOO_LARGE";
    throw error;
  }
  if (!chunks.length) return {};
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    const error = new Error("请求体不是合法 JSON");
    error.statusCode = 400;
    error.code = "BAD_JSON";
    throw error;
  }
  if (parsed === null) {
    const error = new Error("请求体 JSON 不能是 null");
    error.statusCode = 400;
    error.code = "BAD_JSON";
    throw error;
  }
  return parsed;
}

/** 原子写：先写同目录 .tmp 再 rename，断电不会留半截文件。 */
export async function atomicWriteJson(file, value) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  await fsp.writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await fsp.rename(tmp, file);
}

export async function readJsonFile(file, fallback = null) {
  try {
    const text = await fsp.readFile(file, "utf8");
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

/**
 * 极简路由表。
 *
 *   const router = createRouter();
 *   router.add("GET", "/api/boundary", handler);
 *   const hit = router.match("GET", "/api/boundary");
 *
 * handler 签名：(request, response, { url, params, body }) => Promise<void> | void
 * 返回值忽略；handler 抛错由调用方统一收口。
 */
export function createRouter() {
  const table = new Map();
  const key = (method, p) => `${method} ${p}`;

  return {
    add(method, pathname, handler) {
      table.set(key(method, pathname), handler);
      return this;
    },
    match(method, pathname) {
      // HEAD 走 GET 的 handler：静态资源用得上，API 侧无害。
      const direct = table.get(key(method, pathname));
      if (direct) return direct;
      if (method === "HEAD") return table.get(key("GET", pathname)) || null;
      return null;
    },
    paths() {
      return [...table.keys()];
    },
    size() {
      return table.size;
    },
  };
}
