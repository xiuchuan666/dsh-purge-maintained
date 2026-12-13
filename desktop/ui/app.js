/* dsh-purge Desktop v2 应用外壳：路由、API 客户端、任务轮询、toast。
 *
 * 这一层只做「宿主」的事：拿 token、拼请求、切视图、跑任务遮罩。
 * 任何具体的界面内容都属于 views/*.js —— 外壳不认识业务字段，
 * 这样别人并行写的四个视图不需要改这里一行代码就能挂上。
 */
const TOKEN_KEY = "dsh-purge-desktop-token";

/** 六个页面到视图模块的映射。缺文件/语法错/import 失败都在挂载处降级，不拖垮整个壳。 */
const VIEW_MODULES = Object.freeze({
  core: "./views/core.js",
  boundary: "./views/boundary.js",
  canvas: "./views/canvas.js",
  workflow: "./views/workflow.js",
  eval: "./views/eval.js",
  // 「关于」和「概览」同属 core 模块：直接复用同一份文件，靠 section.dataset.view 决定
  // 首屏落在哪个子页。这样 v1 的五个子页留在 core.js 里，v2 又能在顶层单独点进「关于」。
  about: "./views/core.js",
});

const DEFAULT_VIEW = "core";
const JOB_POLL_MS = 650;
const JOB_POLL_MAX_MS = 20 * 60 * 1000;

const $ = (id) => document.getElementById(id);

/* ---------------------------------------------------------------- token */

function readToken() {
  const params = new URLSearchParams(window.location.search || "");
  const fromUrl = params.get("token") || "";
  if (fromUrl) {
    try { sessionStorage.setItem(TOKEN_KEY, fromUrl); } catch { /* 隐私模式下不可用，忽略 */ }
    return fromUrl;
  }
  try { return sessionStorage.getItem(TOKEN_KEY) || ""; } catch { return ""; }
}

/** 把 ?token= 从地址栏抹掉：它已经进了 sessionStorage，留在历史记录里会被截图带走。 */
function scrubUrl() {
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has("token")) {
      url.searchParams.delete("token");
      window.history.replaceState({}, "", url.pathname + (url.search || "") + url.hash);
    }
  } catch { /* ignore */ }
}

let token = "";

/* ------------------------------------------------------------- api client */

function buildHeaders(hasBody) {
  const headers = { "x-dsh-purge-token": token };
  if (hasBody) headers["content-type"] = "application/json; charset=utf-8";
  return headers;
}

async function request(path, options = {}) {
  const method = options.method || "GET";
  const hasBody = options.body !== undefined && options.body !== null;
  let response;
  try {
    response = await fetch(path, {
      method,
      headers: buildHeaders(hasBody),
      body: hasBody ? JSON.stringify(options.body) : undefined,
      cache: "no-store",
    });
  } catch (error) {
    const netError = new Error(`本地服务不可达：${error && error.message ? error.message : error}`);
    netError.status = 0;
    throw netError;
  }
  let data = {};
  try { data = await response.json(); } catch { data = {}; }
  if (!response.ok || data.ok === false) {
    const error = new Error(data.error || `HTTP ${response.status}`);
    error.status = response.status;
    error.code = data.code || "";
    throw error;
  }
  return data;
}

/**
 * 轮询 /api/job 直到任务不再 active。cb 每次拿到快照，返回最终快照。
 * 外壳自己的 startJob 也走这条路径，视图（工作流等）可以复用同一个语义。
 */
function streamJob(id, cb) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      request(`/api/job?id=${encodeURIComponent(id)}`).then((data) => {
        const job = data.job || null;
        if (typeof cb === "function") {
          try { cb(job); } catch (error) { console.error("[streamJob] callback failed", error); }
        }
        if (!job || !job.active) { resolve(job); return; }
        if (Date.now() - startedAt > JOB_POLL_MAX_MS) {
          const error = new Error("任务轮询超时");
          error.code = "JOB_POLL_TIMEOUT";
          reject(error);
          return;
        }
        window.setTimeout(tick, JOB_POLL_MS);
      }).catch((error) => {
        reject(error);
      });
    };
    tick();
  });
}

const api = Object.freeze({
  get: (path) => request(path, { method: "GET" }),
  post: (path, body) => request(path, { method: "POST", body }),
  del: (path) => request(path, { method: "DELETE" }),
  streamJob,
});

/* ------------------------------------------------------------ shared ctx */

const CAPABILITY_KEYS = Object.freeze(["boundary", "refusal", "workflow", "eval", "host"]);

/** 缺字段一律记成 null（未知），不要伪造成 false —— 服务端老版本根本没这个字段。 */
function normalizeCapabilities(raw) {
  const out = {};
  const source = raw && typeof raw === "object" ? raw : {};
  for (const key of CAPABILITY_KEYS) {
    out[key] = typeof source[key] === "boolean" ? source[key] : null;
  }
  return out;
}

const state = {
  meta: null,
  status: null,
  capabilities: normalizeCapabilities(null),
  job: null,
  view: DEFAULT_VIEW,
  errors: { meta: "", status: "" },
};

const subscribers = new Set();

function notify() {
  for (const fn of subscribers) {
    try { fn(state); } catch (error) { console.error("[ctx] subscriber failed", error); }
  }
}

function subscribe(fn) {
  if (typeof fn !== "function") return () => {};
  subscribers.add(fn);
  try { fn(state); } catch (error) { console.error("[ctx] subscriber failed", error); }
  return () => subscribers.delete(fn);
}

/* ----------------------------------------------------------------- toast */

function toast(message, kind) {
  const el = $("toast");
  if (!el) return;
  el.textContent = String(message == null ? "" : message);
  el.className = "toast " + (kind || "");
  window.clearTimeout(toast._timer);
  toast._timer = window.setTimeout(() => { el.className = "toast hidden"; }, 4200);
}

/* ------------------------------------------------------------ header bits */

function setHostChip(kind, text) {
  const el = $("hostChip");
  if (!el) return;
  el.className = "chip " + (kind || "chip-muted");
  el.replaceChildren();
  el.appendChild(document.createElement("i"));
  el.appendChild(document.createTextNode(text));
}

function setText(id, value) {
  const el = $(id);
  if (el) el.textContent = value == null ? "—" : String(value);
}

/* ------------------------------------------------------------- status/meta */

async function loadMeta(force = false) {
  if (state.meta && !force) return state.meta;
  try {
    const data = await request("/api/meta");
    state.meta = data;
    state.capabilities = normalizeCapabilities(data.capabilities);
    state.errors.meta = "";
    return data;
  } catch (error) {
    state.errors.meta = error.message || String(error);
    // /api/meta 挂了也要能看见界面：版本号退化成未知，能力全灰。
    if (!state.meta) state.meta = { ok: false, version: "", platform: "", surface: "", dataDir: "" };
    state.capabilities = normalizeCapabilities(null);
    throw error;
  }
}

async function loadStatus(force = false) {
  const data = await request("/api/status" + (force ? "?refresh=1" : ""));
  state.status = data.status || null;
  state.errors.status = "";
  return state.status;
}

/**
 * 视图统一入口：拉 meta + status，广播给订阅者。
 * meta 只在第一次或 force 时拉，避免每次切 tab 都打一次。
 */
async function refresh(options = {}) {
  const force = options.force === true;
  const results = await Promise.allSettled([loadMeta(force), loadStatus(force)]);
  const statusResult = results[1];
  if (statusResult.status === "rejected") {
    setHostChip("bad", "连接失败");
    setText("footerStatus", "本地服务不可用");
    notify();
    throw statusResult.reason;
  }
  renderHeader();
  notify();
  return state.status;
}

function renderHeader() {
  const meta = state.meta || {};
  const status = state.status || null;
  const app = (status && status.app) || {};
  const version = app.version || meta.version || "?";
  const plugin = app.pluginVersion || "?";
  const platform = app.platform || meta.platform || "";
  setText("versionLine", `v${version} · 插件 ${plugin}${platform ? " · " + platform : ""}`);

  const host = (status && status.host) || null;
  if (!host) { setHostChip("warn", "等待状态"); return; }
  if (host.found) {
    const supported = host.supported !== false;
    setHostChip(supported ? "ok" : "warn", supported ? `已连接 · ${host.version || "DSH"}` : "宿主版本未适配");
  } else {
    setHostChip("warn", "未检测到 DSH");
  }
  const counts = (status && status.counts) || {};
  const drifting = Number(counts.drifted) || 0;
  const pending = Number(counts.pending) || 0;
  setText("footerStatus", drifting > 0 ? `${drifting} 条补丁已漂移` : pending > 0 ? `${pending} 条待应用` : "本地服务运行中");
}

/* ------------------------------------------------------------ job overlay */

const JOB_KIND_LABELS = Object.freeze({
  apply: { kind: "APPLY", running: "正在应用清洗", done: "清洗完成" },
  revert: { kind: "REVERT", running: "正在还原原版", done: "还原完成" },
  restart: { kind: "RESTART", running: "正在重启 DSH", done: "重启指令已发出" },
});

let jobGeneration = 0;

function jobKindText(kind) {
  const entry = JOB_KIND_LABELS[kind];
  if (entry) return entry;
  return { kind: String(kind || "TASK").toUpperCase(), running: "正在执行任务", done: "任务完成" };
}

function showJobOverlay(job) {
  const overlay = $("jobOverlay");
  if (!overlay) return;
  overlay.className = "overlay";
  const labels = jobKindText(job && job.kind);
  setText("jobKind", labels.kind);
  setText("jobTitle", labels.running);
  const closeBtn = $("jobCloseBtn");
  if (closeBtn) closeBtn.disabled = true;
  const spinner = $("jobSpinner");
  if (spinner) spinner.className = "job-spinner";
  renderJob(job);
}

function renderJob(job) {
  if (!job) return;
  const stagesBox = $("jobStages");
  const stages = Array.isArray(job.stages) ? job.stages : [];
  let stageIndex = -1;
  if (stagesBox) {
    stagesBox.replaceChildren();
    stages.forEach((stage, index) => {
      const el = document.createElement("span");
      el.className = "job-stage";
      el.textContent = stage.label || stage.id || "";
      if (job.active && stage.id === job.stage) el.className += " active";
      else if (!job.active && job.error && stage.id === job.stage) el.className += " error";
      else if (stageIndex >= 0 && index <= stageIndex) el.className += " done";
      stagesBox.appendChild(el);
      if (stage.id === job.stage) stageIndex = index;
    });
    if (!job.active && !job.error) {
      for (const child of stagesBox.children) child.className = "job-stage done";
    }
  }

  const total = stages.length || 1;
  const percent = job.active ? Math.min(96, Math.round(((Math.max(0, stageIndex) + 1) / total) * 100)) : 100;
  const bar = $("jobProgressBar");
  if (bar) {
    bar.style.width = percent + "%";
    if (bar.parentNode) bar.parentNode.className = "job-progress" + (job.error ? " error" : "");
  }

  const logBox = $("jobLog");
  if (logBox) {
    logBox.replaceChildren();
    for (const line of job.logs || []) appendLogLine(logBox, line);
    logBox.scrollTop = logBox.scrollHeight;
  }

  if (!job.active) {
    const spinner = $("jobSpinner");
    if (spinner) spinner.className = "job-spinner " + (job.error ? "error" : "done");
    const labels = jobKindText(job.kind);
    setText("jobTitle", job.error ? "任务失败" : labels.done);
    const closeBtn = $("jobCloseBtn");
    if (closeBtn) closeBtn.disabled = false;
    if (job.error && logBox && logBox.parentNode) {
      const existing = logBox.parentNode.querySelector(".job-error-inline");
      if (!existing) {
        const err = document.createElement("div");
        err.className = "job-log job-error-inline";
        err.style.marginTop = "12px";
        err.style.color = "var(--red)";
        err.textContent = job.error;
        logBox.parentNode.insertBefore(err, logBox.nextSibling);
      } else {
        existing.textContent = job.error;
      }
    }
  }
}

function appendLogLine(container, line) {
  const row = document.createElement("div");
  row.className = "log-line";
  const time = document.createElement("span");
  time.className = "log-time";
  time.textContent = formatTime(line && line.t);
  const level = document.createElement("span");
  const levelName = (line && line.level) || "info";
  level.className = "log-level " + levelName;
  level.textContent = levelName;
  const text = document.createElement("span");
  text.className = "log-text";
  text.textContent = line && line.text != null ? String(line.text) : "";
  row.append(time, level, text);
  container.appendChild(row);
}

function formatTime(value) {
  try { return new Date(value).toLocaleTimeString("zh-CN", { hour12: false }); } catch { return "—"; }
}

function closeJobOverlay() {
  if (state.job && state.job.active) return;
  const overlay = $("jobOverlay");
  if (overlay) overlay.className = "overlay hidden";
  const logBox = $("jobLog");
  if (logBox && logBox.parentNode) {
    const stale = logBox.parentNode.querySelector(".job-error-inline");
    if (stale) stale.remove();
  }
}

/**
 * 发起 apply / revert / restart。遮罩与轮询都由外壳持有，
 * 视图只拿到 Promise —— 画布、工作流那边不需要知道任务面板长什么样。
 */
async function startJob(kind, body) {
  if (state.job && state.job.active) {
    toast("已有任务正在运行", "error");
    return state.job;
  }
  const generation = ++jobGeneration;
  const labels = jobKindText(kind);
  showJobOverlay({ id: "", kind, active: true, stage: "start", stages: [], logs: [], startedAt: Date.now(), elapsedMs: 0 });
  let job;
  try {
    const data = await api.post(`/api/${kind}`, body || {});
    job = data.job || null;
  } catch (error) {
    job = { id: "", kind, active: false, error: error.message, stages: [], logs: [], startedAt: Date.now(), elapsedMs: 0 };
    state.job = job;
    showJobOverlay(job);
    toast(`启动失败：${error.message}`, "error");
    notify();
    return job;
  }
  state.job = job;
  showJobOverlay(job);
  notify();
  try {
    const final = await streamJob(job.id, (snapshot) => {
      if (generation !== jobGeneration) return;
      if (!snapshot) return;
      state.job = snapshot;
      renderJob(snapshot);
      notify();
    });
    if (final) state.job = final;
  } catch (error) {
    toast(`读取任务状态失败：${error.message}`, "error");
  }
  const done = state.job || job;
  if (generation === jobGeneration) {
    if (done.error) toast(`任务失败：${done.error}`, "error");
    else if (done.kind === "apply") {
      const result = done.result || {};
      if (result.complete === false) {
        toast(`清洗完成但有 ${result.failed || 0} 条失败，请查看日志`, "error");
      } else {
        toast(`清洗完成：新打 ${result.applied || 0} 条，已是最新 ${result.already || 0} 条`, "ok");
      }
    } else {
      toast(`${labels.done}`, "ok");
    }
  }
  refresh({ force: true }).catch(() => {});
  return done;
}

/* ----------------------------------------------------------------- router */

const mounted = new Set();
const mounting = new Map();

function viewSection(id) {
  const root = $("viewRoot");
  if (!root) return null;
  let section = root.querySelector(`section.view[data-view="${id}"]`);
  if (!section) {
    section = document.createElement("section");
    section.className = "view";
    section.dataset.view = id;
    root.appendChild(section);
  }
  return section;
}

function placeholder(section, id, reason, retry) {
  section.replaceChildren();
  const card = document.createElement("div");
  card.className = "card panel-card placeholder-card";
  const head = document.createElement("div");
  head.className = "card-head";
  const h2 = document.createElement("h2");
  h2.textContent = "模块未就绪";
  const chip = document.createElement("span");
  chip.className = "mini-chip warn";
  chip.textContent = id;
  head.append(h2, chip);
  const p = document.createElement("p");
  p.className = "panel-desc";
  p.textContent = `views/${id}.js 还没能加载。其他页面不受影响。`;
  const detail = document.createElement("pre");
  detail.className = "placeholder-detail";
  detail.textContent = String(reason || "未知原因");
  const actions = document.createElement("div");
  actions.className = "inline-actions";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn btn-ghost btn-sm";
  btn.textContent = "重试加载";
  btn.addEventListener("click", () => {
    mounted.delete(id);
    mounting.delete(id);
    retry();
  });
  actions.appendChild(btn);
  card.append(head, p, detail, actions);
  section.appendChild(card);
}

async function mountView(id) {
  const section = viewSection(id);
  if (!section) return;
  if (mounted.has(id)) return;
  if (mounting.has(id)) return mounting.get(id);
  const modulePath = VIEW_MODULES[id];
  if (!modulePath) { placeholder(section, id, `未知视图：${id}`, () => mountView(id)); return; }

  const task = (async () => {
    let mod;
    try {
      mod = await import(modulePath);
    } catch (error) {
      console.warn(`[router] import ${modulePath} failed`, error);
      placeholder(section, id, error && error.message ? error.message : String(error), () => mountView(id));
      return;
    }
    if (!mod || typeof mod.mount !== "function") {
      placeholder(section, id, `${modulePath} 没有导出 mount(root, api, ctx)`, () => mountView(id));
      return;
    }
    section.replaceChildren();
    try {
      await mod.mount(section, api, ctx);
      mounted.add(id);
    } catch (error) {
      console.error(`[router] mount ${id} failed`, error);
      mounted.delete(id);
      placeholder(section, id, error && error.message ? error.message : String(error), () => mountView(id));
    }
  })().finally(() => { mounting.delete(id); });

  mounting.set(id, task);
  return task;
}

async function activate(id) {
  const target = VIEW_MODULES[id] ? id : DEFAULT_VIEW;
  state.view = target;
  const root = $("viewRoot");
  if (root) root.dataset.view = target;
  for (const el of document.querySelectorAll("#siteNav .nav-item")) {
    el.classList.toggle("is-active", el.dataset.tab === target);
  }
  try { window.history.replaceState({}, "", `#${target}`); } catch { /* ignore */ }
  await mountView(target);
  // mountView 可能刚刚才创建这个 section，所以可见性必须在挂载之后再刷一遍，
  // 否则首屏会停在一个没有 is-active 的空容器上。
  paintActive(target);
}

function paintActive(target) {
  const loading = $("viewRoot") ? $("viewRoot").querySelector(".view-loading") : null;
  if (loading) loading.remove();
  for (const section of document.querySelectorAll("#viewRoot section.view")) {
    section.classList.toggle("is-active", section.dataset.view === target);
  }
}

function currentHashView() {
  const raw = String(window.location.hash || "").replace(/^#/, "").trim();
  return VIEW_MODULES[raw] ? raw : DEFAULT_VIEW;
}

/* ------------------------------------------------------------------- boot */

const ctx = Object.freeze({
  state,
  refresh,
  toast,
  subscribe,
  startJob,
  api,
});

function bindChrome() {
  const refreshBtn = $("refreshBtn");
  if (refreshBtn) {
    refreshBtn.addEventListener("click", () => {
      refresh({ force: true }).then(() => toast("状态已刷新", "ok")).catch((error) => toast(error.message, "error"));
    });
  }
  for (const el of document.querySelectorAll("#siteNav .nav-item")) {
    el.addEventListener("click", () => { activate(el.dataset.tab); });
  }
  const closeBtn = $("jobCloseBtn");
  if (closeBtn) closeBtn.addEventListener("click", closeJobOverlay);
  window.addEventListener("hashchange", () => {
    const next = currentHashView();
    if (next !== state.view) activate(next);
  });
}

async function boot() {
  token = readToken();
  scrubUrl();
  bindChrome();
  await activate(currentHashView());
  refresh({ force: true }).catch(() => { /* 头部芯片已经标红，视图各自会提示 */ });
  window.setInterval(() => {
    api.post("/api/ping").catch(() => {});
    if (!state.job || !state.job.active) loadStatus(false).then(() => { renderHeader(); notify(); }).catch(() => {});
  }, 20000);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}

/* 供 scripts/test-ui-modules.mjs 做静态断言用：导出名固定，不改形状。
 * 遮罩渲染函数也一并导出：它只依赖传入的 job 快照，可以喂假数据验证，
 * 不必真的对宿主跑一次 apply/revert。 */
export {
  VIEW_MODULES,
  CAPABILITY_KEYS,
  normalizeCapabilities,
  renderJob,
  showJobOverlay,
  closeJobOverlay,
  formatTime,
  JOB_KIND_LABELS,
  streamJob,
  api,
};
