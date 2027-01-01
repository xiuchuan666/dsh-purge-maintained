/**
 * v2 路由总装：鉴权 → 路由匹配 → 静态资源 → 错误收口。
 *
 * 这一层是唯一知道「请求从哪来、能不能进」的地方。
 * 各 API 模块只管业务，不重复做鉴权 —— 否则漏一个就是越权。
 */

import fsp from "node:fs/promises";
import path from "node:path";
import { createRouter, sendJson, sendError, readJsonBody } from "./util.js";
import {
  MIME_TYPES,
  hostHeaderAllowed,
  isAuthorized,
  resolveStaticPath,
} from "../lib/http-util.js";
import {
  registerBoundaryRoutes,
  registerCanvasRoutes,
  registerEvalRoutes,
  registerHostRoutes,
  registerWorkflowRoutes,
} from "./api/engines.js";
import { registerProfileRoutes } from "./api/profiles.js";

/**
 * @param {object} options
 * @param {string} options.token
 * @param {string} options.uiDir
 * @param {object} options.engines      createEngines() 的返回值
 * @param {object} options.core         lib/core.js
 * @param {object} options.jobs         createJobStore()
 * @param {string} options.dataDir
 * @param {string} options.dshHome
 * @param {function} options.log
 * @param {function} options.statusApi  { get(force), invalidate() }
 * @param {function} options.jobApi     { apply(prompt), revert(), restart() }
 */
export function buildRouter(options) {
  const router = createRouter();
  const ctx = {
    ...options.engines,
    core: options.core,
    dataDir: options.dataDir,
    dshHome: options.dshHome,
    log: options.log,
    endpointShapes: options.endpointShapes || [],
  };

  const { jobs, statusApi, jobApi } = options;

  /* --------------------------------------------------------------- 基础接口 */

  router.add("GET", "/api/health", async (request, response, extra) => {
    sendJson(response, 200, {
      ok: true,
      app: "dsh-purge-desktop",
      version: options.version || "",
      tokenOk: isAuthorized(request, extra.url, options.token),
      capabilities: ctx.capabilities,
    });
  });

  router.add("GET", "/api/meta", async (request, response) => {
    sendJson(response, 200, {
      ok: true,
      app: "dsh-purge-desktop",
      version: options.version || "",
      platform: process.platform,
      surface: process.env.DSH_SURFACE || "",
      dataDir: options.dataDir,
      capabilities: ctx.capabilities,
    });
  });

  router.add("GET", "/api/status", async (request, response, extra) => {
    const force = extra.url.searchParams.get("refresh") === "1";
    const status = await statusApi.get(force);
    sendJson(response, 200, { ok: true, status });
  });

  router.add("GET", "/api/logs", async (request, response, extra) => {
    const tail = Math.min(500, Math.max(1, Number(extra.url.searchParams.get("tail")) || 200));
    sendJson(response, 200, { ok: true, lines: options.logs.slice(-tail) });
  });

  router.add("GET", "/api/prompt", async (request, response) => {
    sendJson(response, 200, await options.promptApi.get());
  });

  router.add("POST", "/api/prompt", async (request, response) => {
    const body = await readJsonBody(request);
    const content = typeof body.content === "string" ? body.content : "";
    if (Buffer.byteLength(content, "utf8") > 1024 * 1024) {
      sendError(response, 413, "PROMPT_TOO_LARGE", "提示词超过 1MB 限制");
      return;
    }
    sendJson(response, 200, await options.promptApi.save(content));
  });

  router.add("POST", "/api/prompt/reset", async (request, response) => {
    sendJson(response, 200, await options.promptApi.reset());
  });

  /* ----------------------------------------------------------------- 任务类 */

  router.add("POST", "/api/apply", async (request, response) => {
    const body = await readJsonBody(request);
    const prompt = typeof body.prompt === "string" ? body.prompt : null;
    sendJson(response, 202, { ok: true, job: jobApi.apply(prompt) });
  });

  router.add("POST", "/api/revert", async (request, response) => {
    sendJson(response, 202, { ok: true, job: jobApi.revert() });
  });

  router.add("POST", "/api/restart", async (request, response) => {
    sendJson(response, 202, { ok: true, job: jobApi.restart() });
  });

  router.add("GET", "/api/job", async (request, response, extra) => {
    const id = extra.url.searchParams.get("id") || "";
    const snap = jobs.snapshot();
    if (!snap || (id && snap.id !== id)) {
      sendError(response, 404, "JOB_NOT_FOUND", "job not found");
      return;
    }
    sendJson(response, 200, { ok: true, job: snap });
  });

  router.add("POST", "/api/ping", async (request, response) => {
    sendJson(response, 200, { ok: true, at: Date.now() });
  });

  /* ------------------------------------------------------------- 引擎相关 */

  registerBoundaryRoutes(router, ctx);
  registerCanvasRoutes(router, ctx);
  registerWorkflowRoutes(router, ctx);
  registerEvalRoutes(router, ctx);
  registerHostRoutes(router, ctx);
  registerProfileRoutes(router, ctx);

  /* --------------------------------------------------------------- 请求入口 */

  return async function route(request, response) {
    const host = request.headers.host;
    if (!hostHeaderAllowed(host)) {
      sendError(response, 403, "BAD_HOST", "invalid host");
      return;
    }
    // 先验 Host 再解析 URL：`Host: a b` / `Host: x:99999` 会让 new URL 抛错，
    // 此前它在 try 之外 → route() reject → main.js 的 void 丢弃 → 未处理拒绝杀进程。
    let urlObject;
    try {
      urlObject = new URL(request.url || "/", "http://127.0.0.1");
    } catch {
      sendError(response, 400, "BAD_REQUEST", "bad request url");
      return;
    }

    const isApi = urlObject.pathname.startsWith("/api/");
    if (isApi && urlObject.pathname !== "/api/health") {
      if (!isAuthorized(request, urlObject, options.token)) {
        sendError(response, 401, "UNAUTHORIZED", "unauthorized");
        return;
      }
    }

    try {
      const handler = router.match(request.method, urlObject.pathname);
      if (handler) {
        await handler(request, response, { url: urlObject });
        return;
      }

      if (isApi) {
        sendError(response, 404, "NOT_FOUND", "not found");
        return;
      }

      if (request.method !== "GET" && request.method !== "HEAD") {
        sendError(response, 405, "METHOD_NOT_ALLOWED", "method not allowed");
        return;
      }

      const staticPath = resolveStaticPath(
        options.uiDir,
        urlObject.pathname === "/" ? "/index.html" : urlObject.pathname,
      );
      if (!staticPath) {
        sendError(response, 400, "BAD_PATH", "bad path");
        return;
      }
      let stat = null;
      try {
        stat = await fsp.stat(staticPath);
      } catch {
        stat = null;
      }
      if (!stat || !stat.isFile()) {
        sendError(response, 404, "NOT_FOUND", "not found");
        return;
      }
      // 防 ui 目录内的符号链接/junction 把请求引到根目录之外的真实文件。
      try {
        const realRoot = await fsp.realpath(options.uiDir);
        const realFile = await fsp.realpath(staticPath);
        const relToRoot = path.relative(realRoot, realFile);
        if (!relToRoot || relToRoot === ".." || relToRoot.startsWith(".." + path.sep) || path.isAbsolute(relToRoot)) {
          sendError(response, 404, "NOT_FOUND", "not found");
          return;
        }
      } catch {
        sendError(response, 404, "NOT_FOUND", "not found");
        return;
      }
      const ext = path.extname(staticPath).toLowerCase();
      const data = await fsp.readFile(staticPath);
      response.writeHead(200, {
        "content-type": MIME_TYPES[ext] || "application/octet-stream",
        "content-length": data.length,
        "cache-control": "no-store",
      });
      if (request.method === "HEAD") response.end();
      else response.end(data);
    } catch (error) {
      const status = Number(error && error.statusCode) || 500;
      if (status >= 500 && typeof options.log === "function") {
        try {
          options.log("error", error && error.stack ? error.stack : String(error));
        } catch {
          /* 日志回调异常不能掩盖原始 HTTP 错误响应 */
        }
      }
      sendJson(response, status, {
        ok: false,
        error: String(error && error.message ? error.message : error),
        code: (error && error.code) || "INTERNAL",
      });
    }
  };
}
