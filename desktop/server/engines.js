/**
 * 引擎装配：把五个子系统按「缺失即降级」的方式装起来。
 *
 * 并行开发时这些模块可能还没落盘、或者版本不匹配。这里的规矩是：
 * 任何一个引擎装不上，只把它自己的能力位置为 false，服务照常起来。
 * 否则一个模块的语法错会让整个桌面程序打不开 —— 那是比缺功能更糟的失败。
 */

import path from "node:path";
import { pathToFileURL } from "node:url";

const ENGINE_NAMES = Object.freeze(["boundary", "refusal", "workflow", "eval", "host"]);

export const EMPTY_CAPABILITIES = Object.freeze({
  boundary: false,
  refusal: false,
  workflow: false,
  eval: false,
  host: false,
});

/**
 * 加载一个引擎模块。返回 { mod, error }。
 * 用动态 import 而不是静态：静态 import 一个不存在的文件会让进程直接起不来。
 */
async function loadEngine(root, name, log) {
  const file = path.join(root, name, "index.js");
  try {
    const mod = await import(pathToFileURL(file).href);
    return { mod, error: "" };
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    // ENOENT 是最常见的：模块还没写。降级成 warn，不要吓到用户。
    log("warn", `引擎 ${name} 未就绪：${message}`);
    return { mod: null, error: message };
  }
}

function safeBuild(name, factory, log) {
  try {
    const instance = factory();
    if (!instance || typeof instance !== "object") {
      log("warn", `引擎 ${name} 装配返回了非对象`);
      return null;
    }
    return instance;
  } catch (error) {
    log("warn", `引擎 ${name} 装配失败：${error && error.message ? error.message : error}`);
    return null;
  }
}

/**
 * @param {object} options
 * @param {string} options.engineRoot   desktop/engine 的绝对路径
 * @param {string} options.dataDir      各子系统落盘根目录
 * @param {object} options.core         lib/core.js 命名空间（可为 null）
 * @param {function} options.log        (level, text) => void
 */
export async function createEngines(options = {}) {
  const engineRoot = String(options.engineRoot || "");
  const dataDir = String(options.dataDir || "");
  const core = options.core || null;
  const log = typeof options.log === "function" ? options.log : () => {};

  const loaded = {};
  const errors = {};

  // 并行加载：五个文件各自 import，串行只会让启动慢五倍。
  const results = await Promise.all(
    ENGINE_NAMES.map(async (name) => ({ name, ...(await loadEngine(engineRoot, name, log)) })),
  );
  for (const row of results) {
    loaded[row.name] = row.mod;
    if (row.error) errors[row.name] = row.error;
  }

  const capabilities = { ...EMPTY_CAPABILITIES };

  // boundary 依赖 dataDir（审计 JSONL 落盘）。
  let boundary = null;
  if (loaded.boundary && typeof loaded.boundary.createBoundary === "function") {
    boundary = safeBuild("boundary", () => loaded.boundary.createBoundary({ dataDir, log }), log);
  }
  capabilities.boundary = Boolean(boundary);

  // refusal 只需要 log。
  let refusal = null;
  if (loaded.refusal && typeof loaded.refusal.createRefusal === "function") {
    refusal = safeBuild("refusal", () => loaded.refusal.createRefusal({ log }), log);
  }
  capabilities.refusal = Boolean(refusal);

  // eval 需要 dataDir（报告落盘）。
  let evalEngine = null;
  if (loaded.eval && typeof loaded.eval.createEval === "function") {
    evalEngine = safeBuild("eval", () => loaded.eval.createEval({ dataDir, log }), log);
  }
  capabilities.eval = Boolean(evalEngine);

  // workflow 要 boundary / refusal / eval 的实例；三者都可能为 null，节点自己降级。
  let workflow = null;
  if (loaded.workflow && typeof loaded.workflow.createWorkflow === "function") {
    workflow = safeBuild(
      "workflow",
      () => loaded.workflow.createWorkflow({ dataDir, log, boundary, refusal, eval: evalEngine }),
      log,
    );
  }
  capabilities.workflow = Boolean(workflow);

  // host 需要 core 命名空间；core 没装上时诊断无从谈起。
  let host = null;
  if (loaded.host && typeof loaded.host.createHost === "function" && core) {
    host = safeBuild("host", () => loaded.host.createHost({ core, log }), log);
  }
  capabilities.host = Boolean(host);

  return {
    capabilities,
    engines: { boundary, refusal, workflow, eval: evalEngine, host },
    modules: loaded,
    errors,
  };
}

/** 能力缺失时统一的响应体：HTTP 200 + ok:false，让前端走占位卡而不是错误弹窗。 */
export function moduleMissing(engineName) {
  return {
    ok: false,
    error: `模块未就绪：${engineName}`,
    code: "MODULE_MISSING",
    engine: engineName,
  };
}
