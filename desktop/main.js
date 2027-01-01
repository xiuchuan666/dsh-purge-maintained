/**
 * v2 服务入口：CLI 解析 → 装配引擎 → 起 HTTP → 打就绪行。
 *
 * v1 的全部业务逻辑（apply / revert / restart / status / prompt）原样保留在这里，
 * 只是路由搬到了 server/router.js。改这一层时最容易踩的坑是
 * 「DSH_PURGE_READY 行的字段变了」——启动器靠它找端口和 token，
 * 所以那行是硬契约，任何改动都要同步 desktop/launcher/DshPurgeLauncher.cs。
 */

import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

import { buildRouter } from "./server/router.js";
import { createEngines } from "./server/engines.js";
import { buildStatusView } from "./lib/status-view.js";
import { createJobStore } from "./lib/jobs.js";
import { applyPolicyPatches } from "../lib/patch-reconcile.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.join(HERE, "ui");
const APP_ROOT = path.resolve(HERE, "..");
const ENGINE_ROOT = path.join(HERE, "engine");
const DATA_DIR = path.join(
  process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"),
  "dsh-purge-desktop",
);
const LOG_DIR = path.join(DATA_DIR, "logs");
const LAST_URL_FILE = path.join(DATA_DIR, "last-url.txt");
const READY_FILE = path.join(DATA_DIR, "ready.json");

const APPLY_STAGES = [
  { id: "home", label: "准备环境" },
  { id: "locate", label: "定位 DSH 安装" },
  { id: "prompt", label: "写入提示词" },
  { id: "patch", label: "应用宿主补丁" },
  { id: "shim", label: "注入命令行启动器" },
  { id: "flash", label: "收尾检查" },
  { id: "seed", label: "同步提示词文件" },
  { id: "done", label: "完成" },
];

const REVERT_STAGES = [
  { id: "locate", label: "定位 DSH 安装" },
  { id: "revert", label: "还原宿主文件" },
  { id: "shim", label: "还原启动器" },
  { id: "done", label: "完成" },
];

const RESTART_STAGES = [
  { id: "restart", label: "重启 DeepSeek Harness" },
  { id: "done", label: "完成" },
];

const jobs = createJobStore();
const serverLogs = [];
let statusCache = { at: 0, value: null };
let lastRequestAt = Date.now();
let core = null;
let rules = null;
let desktop = null;
let reapply = null;

function nowIso() {
  return new Date().toISOString();
}

function readAppVersion() {
  // 桌面发行版有自己的版本线（desktop/VERSION），与插件版本（package.json）解耦：
  // 插件还在 1.1.x 迭代，桌面壳已经 2.0.0，两者混用会让 /api/meta 报错版本。
  try {
    const v = fs.readFileSync(path.join(HERE, "VERSION"), "utf8").trim();
    if (v) return v;
  } catch {
    /* 回落到 package.json */
  }
  for (const candidate of [path.join(APP_ROOT, "package.json"), path.join(HERE, "package.json")]) {
    try {
      const pkg = JSON.parse(fs.readFileSync(candidate, "utf8"));
      if (pkg.version) return String(pkg.version);
    } catch {
      /* 换下一个候选 */
    }
  }
  return "";
}

function ensureDataDirs() {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
  } catch {
    /* 只影响日志落盘 */
  }
}

function appendLogFile(line) {
  try {
    const fp = path.join(LOG_DIR, `app-${new Date().toISOString().slice(0, 10)}.log`);
    fs.appendFileSync(fp, `${line}\n`, "utf8");
  } catch {
    /* 日志写不进去不影响主流程 */
  }
}

function serverLog(level, text) {
  const line = `[${nowIso()}] [${level}] ${String(text == null ? "" : text)}`;
  serverLogs.push({ t: Date.now(), level, text: String(text == null ? "" : text) });
  if (serverLogs.length > 1200) serverLogs.splice(0, serverLogs.length - 1200);
  appendLogFile(line);
  if (process.env.DSH_PURGE_DESKTOP_QUIET !== "1") {
    try {
      process.stdout.write(`${line}\n`);
    } catch {
      /* serve-only 管道被关闭 */
    }
  }
}

/**
 * 决定 surface。桌面版宿主是 Electron，但我们的服务跑在独立 node 进程里，
 * 必须主动探测「本机装没装桌面 DSH」再定面，否则补丁会打到 web 那份上。
 */
function pickSurface() {
  const forced = String(process.env.DSH_SURFACE || "").trim().toLowerCase();
  if (["web", "desktop", "gui", "tui"].includes(forced)) return forced;
  try {
    if (desktop && desktop.findDesktopAppExecutable()) {
      process.env.DSH_SURFACE = "desktop";
      return "desktop";
    }
  } catch {
    /* 定位失败按 web 面处理 */
  }
  process.env.DSH_SURFACE = "web";
  return "web";
}

function parseArgs(argv) {
  const out = { port: 0, token: "", idleMinutes: 30, serveOnly: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--port" && argv[i + 1]) out.port = Number(argv[++i]) || 0;
    else if (arg.startsWith("--port=")) out.port = Number(arg.slice(7)) || 0;
    else if (arg === "--token" && argv[i + 1]) out.token = String(argv[++i]);
    else if (arg.startsWith("--token=")) out.token = arg.slice(8);
    else if (arg === "--idle-minutes" && argv[i + 1]) out.idleMinutes = Math.max(1, Number(argv[++i]) || 30);
    else if (arg === "--serve-only") out.serveOnly = true;
  }
  if (!out.token) out.token = crypto.randomBytes(24).toString("hex");
  if (!Number.isInteger(out.port) || out.port < 0 || out.port > 65535) out.port = 0;
  if (!Number.isFinite(out.idleMinutes) || out.idleMinutes < 1) out.idleMinutes = 30;
  return out;
}

function invalidateStatus() {
  statusCache = { at: 0, value: null };
  try {
    if (core) core.clearDesktopLocateCache();
  } catch {
    /* ignore */
  }
}

async function buildStatus(force = false) {
  if (!force && statusCache.value && Date.now() - statusCache.at < 4000) return statusCache.value;
  if (!core) throw new Error("core 模块未加载");
  const state = await core.gatherState();
  let promptSource = "";
  try {
    promptSource = rules.resolveInjectText(state.dsh_home).source;
  } catch {
    promptSource = "";
  }
  // 桌面面判定：core 的 aiBaseScope 只看名字，这里用 desktop.isInsideDesktopInstall 复核一次。
  let scope = state.ai_base_scope;
  try {
    if (state.ai_base && desktop && desktop.isInsideDesktopInstall(state.ai_base)) scope = "desktop";
  } catch {
    /* 保持 core 的判断 */
  }
  const view = buildStatusView(
    { ...state, ai_base_scope: scope, prompt_source: promptSource },
    core.ALL_PATCHES,
    {
      appVersion: readAppVersion(),
      pluginVersion: readAppVersion(),
      surface: state.surface,
      dataDir: DATA_DIR,
    },
  );
  statusCache = { at: Date.now(), value: view };
  return view;
}

/* ------------------------------------------------------------------- 提示词 */

const promptApi = {
  async get() {
    const state = await core.gatherState();
    const ui = await core.readOverrideForUi(state.dsh_home);
    let source = "";
    try {
      source = rules.resolveInjectText(state.dsh_home).source;
    } catch {
      source = "";
    }
    return {
      ok: true,
      path: ui.path,
      exists: ui.exists,
      customized: ui.customized,
      usingDefault: ui.usingDefault,
      empty: ui.empty,
      content: ui.content,
      defaultContent: ui.defaultContent,
      source,
    };
  },
  async save(content) {
    const state = await core.gatherState();
    const saved = await core.saveOverrideContent(state.dsh_home, content);
    invalidateStatus();
    return { ok: true, path: saved.path, customized: saved.customized, bytes: Buffer.byteLength(content, "utf8") };
  },
  async reset() {
    const state = await core.gatherState();
    const defaultContent = core.defaultOverrideText();
    const saved = await core.saveOverrideContent(state.dsh_home, defaultContent);
    invalidateStatus();
    return { ok: true, path: saved.path, bytes: Buffer.byteLength(defaultContent, "utf8") };
  },
};

/* --------------------------------------------------------------------- 任务 */

async function applyPipeline(promptText) {
  const started = Date.now();
  const allowDiscover = process.env.DSH_PURGE_DESKTOP_NO_DISCOVER !== "1";
  jobs.stage("home", "准备环境");
  core.applyRuntimeEnv();
  core.clearDesktopLocateCache();
  const home = core.pinDshHome();
  if (home) process.env.DSH_HOME = home;
  jobs.log("info", `DSH_HOME = ${home || "(未定位)"}`);

  try {
    const scrubbed = core.sanitizeDesktopCommandRuntimes();
    if (Array.isArray(scrubbed) && scrubbed.length) {
      jobs.log("info", `已清理 ${scrubbed.length} 个密封目录残留`);
    }
  } catch {
    /* 清理失败不阻塞 */
  }

  const state = await core.gatherState();
  if (home) state.dsh_home = home;

  jobs.stage("locate", "定位 DSH 安装");
  if (!state.ai_base && state.asar_still_sealed) {
    jobs.log("info", "检测到官方宿主仍使用 app.asar，准备解开并切换");
  }
  const located = await core.resolveOfficialAiBase(state.ai_base, { forApply: allowDiscover });
  if (!located || !located.aiBase) throw new Error(core.missingAiBaseMessage());
  state.ai_base = located.aiBase;
  if (located.extracted) {
    const archive = located.handoff && located.handoff.archive;
    if (archive) {
      try {
        core.writeUnpackedAsarStamp(archive);
      } catch {
        /* 非致命 */
      }
    }
    jobs.log("ok", "已解开 app.asar，后续补丁写入 resources/app");
  }
  jobs.log("ok", `插件根 = ${located.aiBase}`);

  jobs.stage("prompt", "写入提示词");
  const committed = await core.commitOverrideOnApply(state.dsh_home, promptText);
  const inject = rules.resolveInjectText(state.dsh_home);
  if (!inject.text) throw new Error("提示词和规则集都是空的，请先在「提示词」页保存内容");
  jobs.log("ok", `提示词已就绪（来源：${inject.source}，${inject.text.length} 字符）`);
  if (committed && committed.action) jobs.log("info", `提示词落盘：${committed.action}`);

  jobs.stage("patch", "应用宿主补丁");
  // 桌面一键 apply 也走补丁策略（默认关闭的副作用型补丁不在此处硬打）；
  // 先对账旧版默认打开的痕迹，再按 selected 集合重打。
  const multi = await applyPolicyPatches(core, { replacePromptEveryStep: true }, {
    preserveClientBundles: false,
    forApply: allowDiscover,
    discover: allowDiscover,
    onHost(info) {
      jobs.log("info", `正在清洗宿主 ${info.index}：${info.aiBase}`);
    },
  }, state.ai_base);
  const report = Array.isArray(multi.report) ? multi.report : [];
  const summary = core.summarizeApplyReport(report);
  for (const row of summary.failed) {
    jobs.log("warn", `#${row.patch_id} ${row.name || ""} — ${row.status || "failed"}`);
  }
  jobs.log("ok", `补丁结果：新打 ${summary.applied} 条，已是最新 ${summary.already} 条，失败 ${summary.failed.length} 条`);

  jobs.stage("shim", "注入命令行启动器");
  let shim = {};
  try {
    shim = await core.patchAllShims();
    const patched = Object.values(shim || {}).filter((v) => v === "patched" || v === "patched_desktop").length;
    jobs.log("info", `启动器：${patched} 个已注入`);
  } catch (error) {
    jobs.log("warn", `启动器注入失败：${error && error.message ? error.message : error}`);
  }
  let cliRepair = null;
  try {
    cliRepair = core.repairOfficialCliAfterUnpack();
  } catch (error) {
    cliRepair = { ok: false, error: String(error && error.message ? error.message : error) };
  }

  jobs.stage("flash", "收尾检查");
  let flash = { ok: true };
  try {
    flash = core.silenceCmdFlash(multi.hosts[0] && multi.hosts[0].aiBase ? multi.hosts[0].aiBase : state.ai_base);
  } catch (error) {
    flash = { ok: false, error: String(error && error.message ? error.message : error) };
  }
  const hostWritten = core.allPatchHostsWritten(multi.hosts) || core.hostCleanMarkersPresent(state.ai_base);
  const complete = summary.failed.length === 0 && flash.ok === true && hostWritten;
  if (complete) {
    try {
      reapply.markPatchesApplied();
    } catch {
      /* 戳失败只影响下次自愈 */
    }
  }

  jobs.stage("seed", "同步提示词文件");
  let promptSeed = "skipped";
  if (hostWritten && flash.ok === true) {
    try {
      const seed = core.seedPromptInjectAtBoot(state.dsh_home);
      promptSeed = (seed && seed.action) || "noop";
    } catch (error) {
      promptSeed = `error:${String(error && error.message ? error.message : error)}`;
    }
  }

  jobs.stage("done", "完成");
  return {
    ok: true,
    complete,
    hostWritten,
    applied: summary.applied,
    already: summary.already,
    failed: summary.failed.length,
    failedItems: summary.failed.map((row) => ({ id: row.patch_id, name: row.name, status: row.status })),
    report: report.map((row) => ({ id: row.patch_id, name: row.name, status: row.status })),
    hosts: (multi.hosts || []).map((h) => h.aiBase),
    shim,
    cliRepair,
    flash,
    promptSeed,
    promptSource: inject.source,
    promptBytes: Buffer.byteLength(inject.text, "utf8"),
    asarStillSealed: core.desktopAsarStillSealed(),
    durationMs: Date.now() - started,
    finishedAt: nowIso(),
  };
}

async function revertPipeline() {
  const started = Date.now();
  jobs.stage("locate", "定位 DSH 安装");
  core.applyRuntimeEnv();
  core.clearDesktopLocateCache();
  const state = await core.gatherState();
  jobs.log("info", `DSH_HOME = ${state.dsh_home || "(未定位)"}`);
  const result = { ok: true, reverted: 0, errors: 0, shim: {} };

  jobs.stage("revert", "还原宿主文件");
  if (state.ai_base) {
    const { reverted, errors } = await core.revertAll(state.ai_base);
    result.reverted = (reverted || []).length;
    result.errors = (errors || []).length;
    jobs.log("ok", `已还原 ${result.reverted} 个文件${result.errors ? `，${result.errors} 个失败` : ""}`);
  } else {
    jobs.log("warn", "未定位到插件根，跳过宿主文件还原");
  }

  jobs.stage("shim", "还原启动器");
  try {
    result.shim = await core.revertAllShims();
  } catch (error) {
    jobs.log("warn", `启动器还原失败：${error && error.message ? error.message : error}`);
  }

  jobs.stage("done", "完成");
  return {
    ...result,
    durationMs: Date.now() - started,
    finishedAt: nowIso(),
    note: "重启 DeepSeek Harness 后恢复；prompt-inject.md 会保留",
  };
}

async function restartPipeline() {
  jobs.stage("restart", "重启 DeepSeek Harness");
  const sealed = core.restartSealedDesktopIfNeeded({});
  if (sealed && (sealed.needed || sealed.restarting)) {
    jobs.log("ok", sealed.asarSwap ? "正在切换 app.asar 并重启" : "正在重启");
    jobs.stage("done", "完成");
    return { ok: true, ...sealed };
  }
  const restarted = desktop.restartOfficialHarness({});
  if (!restarted || !restarted.restarting) throw new Error("未定位到可重启的 DeepSeek Harness 桌面安装");
  jobs.log("ok", "重启指令已发出");
  jobs.stage("done", "完成");
  return { ok: true, ...restarted };
}

function startJob(kind, runner) {
  if (jobs.active) {
    const error = new Error("已有任务正在运行，请等待完成");
    error.statusCode = 409;
    error.code = "JOB_ACTIVE";
    throw error;
  }
  const stages = kind === "apply" ? APPLY_STAGES : kind === "revert" ? REVERT_STAGES : RESTART_STAGES;
  const snap = jobs.start(kind, stages);
  void (async () => {
    try {
      const result = await runner();
      jobs.finish(result);
      serverLog("info", `${kind} 完成：${JSON.stringify({ complete: result && result.complete, failed: result && result.failed })}`);
    } catch (error) {
      jobs.fail(error);
      serverLog("error", `${kind} 失败：${error && error.stack ? error.stack : error}`);
    } finally {
      invalidateStatus();
      lastRequestAt = Date.now();
    }
  })();
  return snap;
}

const jobApi = {
  apply(prompt) {
    return startJob("apply", () => applyPipeline(prompt));
  },
  revert() {
    return startJob("revert", () => revertPipeline());
  },
  restart() {
    return startJob("restart", () => restartPipeline());
  },
};

/* ------------------------------------------------------------------- 运行时 */

function writeRuntimeFile(file, text) {
  try {
    ensureDataDirs();
    fs.writeFileSync(file, text, "utf8");
  } catch {
    /* 启动器还可以靠 stdout 的 ready 行 */
  }
}

function clearRuntimeFiles(url) {
  try {
    const current = fs.readFileSync(LAST_URL_FILE, "utf8").trim();
    if (!url || current === url) fs.unlinkSync(LAST_URL_FILE);
  } catch {
    /* ignore */
  }
  try {
    const ready = JSON.parse(fs.readFileSync(READY_FILE, "utf8"));
    if (!ready || Number(ready.pid) === process.pid) fs.unlinkSync(READY_FILE);
  } catch {
    /* ignore */
  }
}

async function loadCoreModules() {
  // core 是硬依赖：没有它连状态页都出不来。用 try 包住是为了给出可读的失败原因。
  const spec = pathToFileURL(path.join(APP_ROOT, "lib", "core.js")).href;
  const mod = await import(spec);
  core = mod;
  rules = await import(pathToFileURL(path.join(APP_ROOT, "lib", "rules.js")).href);
  desktop = await import(pathToFileURL(path.join(APP_ROOT, "lib", "desktop.js")).href);
  reapply = await import(pathToFileURL(path.join(APP_ROOT, "lib", "reapply.js")).href);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  ensureDataDirs();

  try {
    await loadCoreModules();
  } catch (error) {
    serverLog("error", `core 加载失败：${error && error.stack ? error.stack : error}`);
    process.exitCode = 1;
    return;
  }

  const surface = pickSurface();
  const version = readAppVersion();
  serverLog("info", `dsh-purge Desktop ${version} 启动（surface=${surface}）`);
  serverLog("info", `APP_ROOT=${APP_ROOT}`);

  let dshHome = "";
  try {
    dshHome = core.findDshHome();
  } catch {
    dshHome = "";
  }

  const engineBundle = await createEngines({
    engineRoot: ENGINE_ROOT,
    dataDir: DATA_DIR,
    core,
    log: serverLog,
  });
  serverLog(
    "info",
    `引擎：${Object.entries(engineBundle.capabilities)
      .map(([k, v]) => `${k}=${v ? "on" : "off"}`)
      .join(" ")}`,
  );

  let endpointShapes = [];
  try {
    if (engineBundle.modules.boundary && Array.isArray(engineBundle.modules.boundary.ENDPOINT_SHAPES)) {
      endpointShapes = engineBundle.modules.boundary.ENDPOINT_SHAPES;
    }
  } catch {
    endpointShapes = [];
  }

  const route = buildRouter({
    token: options.token,
    uiDir: UI_DIR,
    engines: engineBundle,
    core,
    jobs,
    dataDir: DATA_DIR,
    dshHome,
    log: serverLog,
    version,
    logs: serverLogs,
    statusApi: { get: buildStatus, invalidate: invalidateStatus },
    jobApi,
    promptApi,
    endpointShapes,
  });

  const server = http.createServer((request, response) => {
    lastRequestAt = Date.now();
    void Promise.resolve(route(request, response)).catch((error) => {
      serverLog("error", `route failed: ${error && error.message ? error.message : error}`);
      try {
        if (!response.headersSent) {
          response.writeHead(500, { "content-type": "application/json; charset=utf-8" });
          response.end(JSON.stringify({ ok: false, error: "internal error" }));
        } else {
          response.end();
        }
      } catch { /* socket already gone */ }
    });
  });
  server.requestTimeout = 120000;
  server.headersTimeout = 30000;
  server.on("error", (error) => {
    serverLog("error", `HTTP 服务失败：${error && error.message ? error.message : error}`);
    process.exitCode = 1;
  });

  server.listen(options.port, "127.0.0.1", () => {
    const address = server.address();
    const port = address && typeof address === "object" ? address.port : options.port;
    const url = `http://127.0.0.1:${port}/?token=${encodeURIComponent(options.token)}`;
    const ready = { port, token: options.token, url, pid: process.pid };
    writeRuntimeFile(LAST_URL_FILE, `${url}\n`);
    writeRuntimeFile(READY_FILE, `${JSON.stringify(ready)}\n`);
    // 启动器靠这一行找端口和 token；字段与格式改动必须同步 DshPurgeLauncher.cs。
    process.stdout.write(`DSH_PURGE_READY ${JSON.stringify(ready)}\n`);
    serverLog("info", `监听 ${url.replace(options.token, "***")}`);
  });

  const idleMs = options.idleMinutes * 60 * 1000;
  const timer = setInterval(() => {
    if (Date.now() - lastRequestAt > idleMs && !jobs.active) {
      serverLog("info", "空闲超时，退出本地服务");
      server.close(() => process.exit(0));
    }
  }, 60 * 1000);
  timer.unref();

  const shutdown = () => {
    try {
      server.close();
    } catch {
      /* ignore */
    }
    clearRuntimeFiles();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  process.on("exit", () => clearRuntimeFiles());
}

const isDirectRun = (() => {
  try {
    const entry = process.argv[1] ? path.resolve(process.argv[1]) : "";
    return entry && path.resolve(fileURLToPath(import.meta.url)) === entry;
  } catch {
    return false;
  }
})();

if (isDirectRun) {
  void main().catch((error) => {
    try {
      serverLog("error", `启动失败：${error && error.stack ? error.stack : error}`);
    } catch {
      /* 日志不可用时仍要设置退出码 */
    }
    process.exitCode = 1;
  });
}

export {
  APPLY_STAGES,
  REVERT_STAGES,
  RESTART_STAGES,
  applyPipeline,
  buildRouter,
  buildStatus,
  jobApi,
  parseArgs,
  pickSurface,
  promptApi,
  revertPipeline,
  restartPipeline,
};
