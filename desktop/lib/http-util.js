import crypto from "node:crypto";
import path from "node:path";

export function extractToken(req, urlObject) {
  const header = req && req.headers ? req.headers["x-dsh-purge-token"] : "";
  if (typeof header === "string" && header) return header;
  const auth = req && req.headers && typeof req.headers.authorization === "string" ? req.headers.authorization.trim() : "";
  const bearer = /^Bearer\s+(\S+)$/i.exec(auth);
  if (bearer) return bearer[1];
  return urlObject && urlObject.searchParams ? String(urlObject.searchParams.get("token") || "") : "";
}

export function tokenEquals(a, b) {
  const left = Buffer.from(String(a || ""), "utf8");
  const right = Buffer.from(String(b || ""), "utf8");
  if (left.length !== right.length || left.length === 0) return false;
  try {
    return crypto.timingSafeEqual(left, right);
  } catch {
    return false;
  }
}

export function isAuthorized(req, urlObject, token) {
  return tokenEquals(extractToken(req, urlObject), token);
}

export function hostHeaderAllowed(hostHeader) {
  const host = String(hostHeader || "").trim().toLowerCase();
  if (!host) return false;
  return /^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(host);
}

/**
 * 静态文件路径必须落在 ui 根目录内。反斜杠先统一成正斜杠，
 * 这样 `..\\..\\secret` 在 Windows 上也不会绕过 path.relative 的检查。
 */
export function resolveStaticPath(root, pathname) {
  let decoded = "";
  try {
    decoded = decodeURIComponent(String(pathname || "/"));
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const rel = decoded.replace(/\\/g, "/").replace(/^\/+/, "");
  const target = path.resolve(root, rel || "index.html");
  const rootResolved = path.resolve(root);
  const relative = path.relative(rootResolved, target);
  if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) return null;
  return target;
}

export const MIME_TYPES = Object.freeze({
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
});
