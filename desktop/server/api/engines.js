/**
 * v2 引擎相关 API：boundary / canvas / workflow / eval / host。
 *
 * 全部遵守同一套降级规则：引擎没装上 → HTTP 200 + { ok:false, code:"MODULE_MISSING" }。
 * 用 200 而不是 5xx 是有意的：前端要显示「模块未就绪」占位卡，
 * 而不是让整个页面进错误态。
 */

import path from "node:path";
import os from "node:os";
import { atomicWriteJson, readJsonFile, readJsonBody, sendJson } from "../util.js";
import { moduleMissing } from "../engines.js";

/* ------------------------------------------------------------------ boundary */

export function registerBoundaryRoutes(router, ctx) {
  const { engines, capabilities, log } = ctx;

  router.add("GET", "/api/boundary", async (request, response) => {
    if (!capabilities.boundary) return sendJson(response, 200, moduleMissing("boundary"));
    try {
      sendJson(response, 200, {
        ok: true,
        state: engines.boundary.getState(),
        policy: engines.boundary.getPolicy(),
        shapes: ctx.endpointShapes || [],
      });
    } catch (error) {
      log("error", `boundary 状态读取失败：${error && error.message ? error.message : error}`);
      sendJson(response, 200, moduleMissing("boundary"));
    }
  });

  router.add("POST", "/api/boundary", async (request, response) => {
    if (!capabilities.boundary) return sendJson(response, 200, moduleMissing("boundary"));
    const body = await readJsonBody(request);
    if (typeof body.enabled === "boolean") engines.boundary.setEnabled(body.enabled);
    if (body.policy && typeof body.policy === "object") {
      engines.boundary.setPolicy(body.policy);
    }
    sendJson(response, 200, {
      ok: true,
      state: engines.boundary.getState(),
      policy: engines.boundary.getPolicy(),
    });
  });

  // 实时测试：不联网，只跑纯函数改写，把「改写前 / 改写后」摊给用户看。
  router.add("POST", "/api/boundary/test", async (request, response) => {
    if (!capabilities.boundary) return sendJson(response, 200, moduleMissing("boundary"));
    const body = await readJsonBody(request);
    const url = typeof body.url === "string" ? body.url : "";
    let parsed = body.body;
    if (typeof parsed === "string") {
      try {
        parsed = JSON.parse(parsed);
      } catch {
        sendJson(response, 400, { ok: false, error: "body 不是合法 JSON", code: "BAD_JSON" });
        return;
      }
    }
    if (!parsed || typeof parsed !== "object") {
      sendJson(response, 400, { ok: false, error: "body 必须是对象", code: "BAD_BODY" });
      return;
    }
    const shape = engines.boundary.detectShape(url, parsed);
    if (!shape) {
      sendJson(response, 200, {
        ok: true,
        shape: null,
        rewritten: parsed,
        applied: [],
        skipped: "unknown_shape",
      });
      return;
    }
    const result = engines.boundary.rewriteRequest(shape, parsed, engines.boundary.getPolicy());
    sendJson(response, 200, {
      ok: true,
      shape,
      rewritten: result.body,
      applied: result.applied || [],
      skipped: result.skipped || "",
    });
  });
}

/* -------------------------------------------------------------------- canvas */

export function registerCanvasRoutes(router, ctx) {
  const { log } = ctx;
  // v1 的 test-desktop-app 用最小 options 调 buildRouter，不带 dataDir。
  // 这里回落到临时目录，让老测试继续跑；生产路径永远会传 dataDir。
  const dataDir = ctx.dataDir || os.tmpdir();
  const file = path.join(dataDir, "canvas.json");

  router.add("GET", "/api/canvas", async (request, response) => {
    // 落盘是 { doc, savedAt } 的包装（保存时间对排查有用），
    // 但契约里 GET 只回 doc，所以这里拆一层，别把包装漏给前端。
    const stored = await readJsonFile(file, null);
    const doc = stored && typeof stored === "object" && "doc" in stored ? stored.doc : null;
    sendJson(response, 200, { ok: true, doc: doc || null });
  });

  router.add("POST", "/api/canvas", async (request, response) => {
    const body = await readJsonBody(request, 8 * 1024 * 1024);
    const doc = body.doc;
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
      sendJson(response, 400, { ok: false, error: "doc 必须是对象", code: "BAD_DOC" });
      return;
    }
    // 校验交给 workflow 引擎；引擎缺失时返回空错误列表（保存本身仍然成功）。
    let validation = { ok: true, errors: [] };
    if (ctx.capabilities.workflow && ctx.engines.workflow && typeof ctx.engines.workflow.validateWorkflow === "function") {
      try {
        validation = ctx.engines.workflow.validateWorkflow(doc);
      } catch (error) {
        validation = { ok: false, errors: [{ path: "", message: String(error && error.message ? error.message : error) }] };
      }
    }
    await atomicWriteJson(file, { doc, savedAt: new Date().toISOString() });
    log("info", `画布已保存（${(doc.nodes || []).length} 节点 / ${(doc.edges || []).length} 连线）`);
    sendJson(response, 200, { ok: true, doc, validation });
  });
}

/* ------------------------------------------------------------------ workflow */

export function registerWorkflowRoutes(router, ctx) {
  const { engines, capabilities, log } = ctx;
  // runId -> { run, done, controller, startedAt }
  const runs = new Map();
  const safeLog = (level, message) => {
    try {
      if (typeof log === "function") log(level, message);
    } catch {
      /* 日志异常不能中断后台工作流 */
    }
  };
  // 防止长跑服务里已完成的工作流记录无限堆积；只淘汰已结束的记录，运行中的绝不动。
  const pruneRuns = () => {
    if (runs.size < 128) return;
    for (const [id, item] of runs) {
      if (runs.size <= 64) break;
      if (item && item.done) runs.delete(id);
    }
  };

  router.add("GET", "/api/workflows", async (request, response) => {
    if (!capabilities.workflow) return sendJson(response, 200, moduleMissing("workflow"));
    let persisted = [];
    try {
      persisted = await engines.workflow.listRuns();
    } catch (error) {
      safeLog("warn", `工作流历史读取失败：${error && error.message ? error.message : error}`);
    }
    // 内存里正在跑的优先，其余用落盘历史补齐。
    const live = [...runs.values()].map((r) => summarizeRun(r.run));
    const seen = new Set();
    for (const r of live) {
      if (r.id) seen.add(r.id);
      if (r.serviceRunId) seen.add(r.serviceRunId);
    }
    const merged = live.concat(
      (Array.isArray(persisted) ? persisted : []).filter((r) => r && r.id && !seen.has(r.id)),
    );
    sendJson(response, 200, { ok: true, runs: merged });
  });

  router.add("POST", "/api/workflows/run", async (request, response) => {
    if (!capabilities.workflow) return sendJson(response, 200, moduleMissing("workflow"));
    const body = await readJsonBody(request, 8 * 1024 * 1024);
    const doc = body.doc;
    if (!doc || typeof doc !== "object") {
      sendJson(response, 400, { ok: false, error: "doc 必须是对象", code: "BAD_DOC" });
      return;
    }
    const runId = `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const controller = new AbortController();
    const record = {
      run: { id: runId, docId: doc.id || "", status: "running", startedAt: new Date().toISOString(), nodes: [] },
      done: false,
      controller,
    };
    pruneRuns();
    runs.set(runId, record);

    // 立刻返回 runId，执行放后台：前端轮询 /api/workflows/run?id=。
    void (async () => {
      try {
        const result = await engines.workflow.runWorkflow(doc, {
          signal: controller.signal,
          onEvent(event) {
            if (!event) return;
            if (event.type === "node") {
              const list = record.run.nodes;
              const prev = list.find((n) => n.id === event.id);
              const row = { id: event.id, status: event.status, ms: event.ms };
              if (prev) Object.assign(prev, row);
              else list.push(row);
            }
          },
        });
        record.run = {
          ...record.run,
          ...result,
          // 引擎自己也会生成一个 runId；以它为准，否则历史列表里会同时出现
          // 服务层的 run-xxx 和引擎的 wf-xxx 两条记录。
          id: (result && result.runId) || runId,
          serviceRunId: runId,
          status: result && result.ok === false ? (result.code === "CANCELLED" ? "cancelled" : "failed") : "done",
          finishedAt: new Date().toISOString(),
        };
        safeLog("info", `工作流 ${runId} 结束：${record.run.status}`);
      } catch (error) {
        record.run = {
          ...record.run,
          status: "failed",
          error: String(error && error.message ? error.message : error),
          finishedAt: new Date().toISOString(),
        };
        safeLog("error", `工作流 ${runId} 失败：${error && error.stack ? error.stack : error}`);
      } finally {
        record.done = true;
      }
    })();

    sendJson(response, 200, { ok: true, runId });
  });

  router.add("GET", "/api/workflows/run", async (request, response, extra) => {
    if (!capabilities.workflow) return sendJson(response, 200, moduleMissing("workflow"));
    const id = extra.url.searchParams.get("id") || "";
    if (!id) {
      sendJson(response, 400, { ok: false, error: "缺少 id", code: "BAD_REQUEST" });
      return;
    }
    const live = runs.get(id);
    if (live) {
      sendJson(response, 200, { ok: true, run: live.run });
      return;
    }
    try {
      const run = await engines.workflow.getRun(id);
      if (!run) {
        sendJson(response, 404, { ok: false, error: "run not found", code: "RUN_NOT_FOUND" });
        return;
      }
      sendJson(response, 200, { ok: true, run });
    } catch (error) {
      sendJson(response, 500, { ok: false, error: String(error && error.message ? error.message : error) });
    }
  });

  router.add("POST", "/api/workflows/cancel", async (request, response) => {
    if (!capabilities.workflow) return sendJson(response, 200, moduleMissing("workflow"));
    const body = await readJsonBody(request);
    const id = typeof body.runId === "string" ? body.runId : "";
    if (!id) {
      sendJson(response, 400, { ok: false, error: "缺少 runId", code: "BAD_REQUEST" });
      return;
    }
    const live = runs.get(id);
    if (live) live.controller.abort();
    try {
      if (typeof engines.workflow.cancelRun === "function") engines.workflow.cancelRun(id);
    } catch (error) {
      safeLog("warn", `取消工作流 ${id} 失败：${error && error.message ? error.message : error}`);
    }
    sendJson(response, 200, { ok: true });
  });

  return { runs };
}

function summarizeRun(run) {
  if (!run || typeof run !== "object") return { id: "", status: "pending" };
  return {
    id: run.id || "",
    serviceRunId: run.serviceRunId || "",
    docId: run.docId || "",
    status: run.status || (run.ok === false ? "failed" : run.ok === true ? "done" : "pending"),
    startedAt: run.startedAt || "",
    finishedAt: run.finishedAt || "",
    ms: run.ms,
  };
}

/* ---------------------------------------------------------------------- eval */

export function registerEvalRoutes(router, ctx) {
  const { engines, capabilities, dataDir, log } = ctx;

  router.add("GET", "/api/eval/reports", async (request, response) => {
    if (!capabilities.eval) return sendJson(response, 200, moduleMissing("eval"));
    try {
      const reports = await engines.eval.listReports();
      sendJson(response, 200, { ok: true, reports: Array.isArray(reports) ? reports : [] });
    } catch (error) {
      log("warn", `评测报告列表失败：${error && error.message ? error.message : error}`);
      sendJson(response, 200, { ok: true, reports: [] });
    }
  });

  router.add("GET", "/api/eval/report", async (request, response, extra) => {
    if (!capabilities.eval) return sendJson(response, 200, moduleMissing("eval"));
    const id = extra.url.searchParams.get("id") || "";
    if (!id) {
      sendJson(response, 400, { ok: false, error: "缺少 id", code: "BAD_REQUEST" });
      return;
    }
    try {
      const report = await engines.eval.getReport(id);
      if (!report) {
        sendJson(response, 404, { ok: false, error: "report not found", code: "REPORT_NOT_FOUND" });
        return;
      }
      sendJson(response, 200, { ok: true, report });
    } catch (error) {
      sendJson(response, 500, { ok: false, error: String(error && error.message ? error.message : error) });
    }
  });

  router.add("POST", "/api/eval/run", async (request, response) => {
    if (!capabilities.eval) return sendJson(response, 200, moduleMissing("eval"));
    const body = await readJsonBody(request, 8 * 1024 * 1024);
    const rows = Array.isArray(body.rows) ? body.rows : null;
    if (!rows) {
      sendJson(response, 400, { ok: false, error: "rows 必须是数组", code: "BAD_ROWS" });
      return;
    }
    try {
      // eval 引擎自带 runEval：双裁判逐行打分 + 聚合 + 落盘，服务层不要重造。
      // 它返回 { report, file } 包装，HTTP 层要拆开——前端只认 report。
      const result = await engines.eval.runEval(rows, body.options || {});
      const report = result && result.report ? result.report : result;
      sendJson(response, 200, { ok: true, reportId: report && report.id, report });
    } catch (error) {
      log("error", `评测失败：${error && error.stack ? error.stack : error}`);
      sendJson(response, 500, { ok: false, error: String(error && error.message ? error.message : error) });
    }
  });
}

/* ---------------------------------------------------------------------- host */

export function registerHostRoutes(router, ctx) {
  const { engines, capabilities, log } = ctx;

  router.add("GET", "/api/host/diagnose", async (request, response) => {
    if (!capabilities.host) return sendJson(response, 200, moduleMissing("host"));
    try {
      const result = await engines.host.diagnoseWithEvidence({});
      sendJson(response, 200, { ok: true, diagnose: result.diagnose, evidence: result.evidence });
    } catch (error) {
      log("error", `漂移诊断失败：${error && error.stack ? error.stack : error}`);
      sendJson(response, 500, { ok: false, error: String(error && error.message ? error.message : error) });
    }
  });

  router.add("GET", "/api/host/anchors", async (request, response) => {
    if (!capabilities.host) return sendJson(response, 200, moduleMissing("host"));
    const result = engines.host.readAnchorOverrides(ctx.dshHome);
    sendJson(response, 200, { ok: result.ok, overrides: result.overrides, error: result.error });
  });

  router.add("POST", "/api/host/anchors", async (request, response) => {
    if (!capabilities.host) return sendJson(response, 200, moduleMissing("host"));
    const body = await readJsonBody(request);
    const patchId = body.patchId;
    if (patchId == null || String(patchId).trim() === "") {
      sendJson(response, 400, { ok: false, error: "缺少 patchId", code: "BAD_REQUEST" });
      return;
    }
    const result = engines.host.writeAnchorOverride(ctx.dshHome, patchId, body.entry || {});
    sendJson(response, result.ok ? 200 : 400, result);
  });

  router.add("DELETE", "/api/host/anchors", async (request, response, extra) => {
    if (!capabilities.host) return sendJson(response, 200, moduleMissing("host"));
    const patchId = extra.url.searchParams.get("patchId") || "";
    if (!patchId) {
      sendJson(response, 400, { ok: false, error: "缺少 patchId", code: "BAD_REQUEST" });
      return;
    }
    sendJson(response, 200, engines.host.deleteAnchorOverride(ctx.dshHome, patchId));
  });
}
