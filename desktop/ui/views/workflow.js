// 工作流运行：历史列表 / 节点进度 / 输出折叠 / 轮询 / 取消。
// mount(root, api, ctx) -> { unmount() }
//
// 契约没规定 run 的内部结构（后端可能只回整体状态），所以节点归一化
// 要兼容几种常见键名；拿不到节点级信息时降级成只显示整体状态，而不是空白。

const STYLE_ID = "dshp-workflow-style";
const POLL_MS = 800;

const CSS = `
.dshp-wf{display:flex;flex-direction:column;gap:12px;height:100%;min-height:480px;color:var(--text,#d7e3ee);font-size:12px}
.dshp-wf *{box-sizing:border-box}
.dshp-wf .top{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.dshp-wf .h1{font-size:16px;font-weight:600;color:var(--text,#e8f2fb)}
.dshp-wf .muted{color:var(--faint,#7b8b9a)}
.dshp-wf button{background:rgba(255,255,255,.04);border:1px solid var(--line,#22303d);color:var(--text,#cfe0ee);border-radius:9px;padding:6px 12px;font-size:12px;cursor:pointer;font-family:inherit}
.dshp-wf button:hover{border-color:var(--green,#7dffa8)}
.dshp-wf button.primary{background:rgba(56,229,123,.16);border-color:rgba(56,229,123,.45);color:#eafff2;font-weight:600}
.dshp-wf button.danger:hover{border-color:#ff7a86;color:#ffd9df}
.dshp-wf button:disabled{opacity:.45;cursor:default}
.dshp-wf .cols{display:grid;grid-template-columns:280px 1fr;gap:12px;flex:1;min-height:0}
.dshp-wf .card{background:var(--card,#111a23);border:1px solid var(--line,#22303d);border-radius:14px;display:flex;flex-direction:column;min-height:0}
.dshp-wf .card>h3{margin:0;padding:10px 12px;border-bottom:1px solid var(--line,#22303d);font-size:11px;letter-spacing:.4px;color:var(--muted,#9fb6c9);font-weight:600}
.dshp-wf .list{overflow:auto;padding:8px;display:flex;flex-direction:column;gap:6px}
.dshp-wf .run{border:1px solid var(--line,#22303d);border-radius:10px;padding:8px 10px;background:rgba(255,255,255,.02);cursor:pointer;display:flex;flex-direction:column;gap:4px}
.dshp-wf .run:hover{border-color:var(--green,#7dffa8)}
.dshp-wf .run.on{border-color:var(--green,#7dffa8);background:rgba(56,229,123,.07)}
.dshp-wf .run .id{font-family:var(--mono,monospace);font-size:11px;color:var(--text,#cfe0ee);word-break:break-all}
.dshp-wf .run .meta{display:flex;gap:8px;align-items:center;color:var(--faint,#78909f);font-size:11px;flex-wrap:wrap}
.dshp-wf .pill{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:999px;font-size:10px;border:1px solid var(--line,#2b3a48);background:rgba(255,255,255,.03);color:var(--muted,#9fb3c4)}
.dshp-wf .pill.running{color:#67d8ff;border-color:rgba(103,216,255,.4);background:rgba(103,216,255,.08)}
.dshp-wf .pill.ok{color:var(--green,#7dffa8);border-color:rgba(56,229,123,.4);background:rgba(56,229,123,.08)}
.dshp-wf .pill.failed{color:#ff8a80;border-color:rgba(255,122,134,.4);background:rgba(255,122,134,.08)}
.dshp-wf .pill.cancelled{color:var(--amber,#ffcc66);border-color:rgba(255,204,102,.4);background:rgba(255,204,102,.08)}
.dshp-wf .detail{overflow:auto;padding:12px;display:flex;flex-direction:column;gap:10px}
.dshp-wf .kv{display:flex;gap:14px;flex-wrap:wrap;color:var(--muted,#8ea0b0)}
.dshp-wf .kv b{color:var(--text,#e8f2fb);font-weight:600;font-family:var(--mono,monospace)}
.dshp-wf .noderow{border:1px solid var(--line,#22303d);border-radius:10px;background:rgba(255,255,255,.02)}
.dshp-wf .nrhead{display:grid;grid-template-columns:1fr 84px 92px 90px;gap:8px;align-items:center;padding:8px 10px;cursor:pointer}
.dshp-wf .nrhead .nid{font-family:var(--mono,monospace);color:var(--text,#cfe0ee);word-break:break-all}
.dshp-wf .bar{height:5px;border-radius:4px;background:rgba(255,255,255,.06);overflow:hidden;margin-top:5px}
.dshp-wf .bar>i{display:block;height:100%;background:var(--green,#7dffa8);width:0}
.dshp-wf .bar.run>i{background:#67d8ff;animation:dshp-wf-pulse 1.1s ease-in-out infinite}
.dshp-wf .bar.failed>i{background:#ff7a86}
.dshp-wf .bar.cancelled>i{background:var(--amber,#ffcc66)}
@keyframes dshp-wf-pulse{0%{opacity:.45}50%{opacity:1}100%{opacity:.45}}
.dshp-wf pre{margin:0;padding:9px 10px;border-top:1px solid var(--line,#22303d);background:rgba(3,7,11,.72);font-family:var(--mono,monospace);font-size:11px;line-height:1.55;white-space:pre-wrap;word-break:break-word;max-height:240px;overflow:auto;color:#b9cddd}
.dshp-wf .err{padding:8px 10px;border-top:1px solid var(--line,#22303d);color:#ff9a90;background:rgba(255,122,134,.06)}
.dshp-wf .placeholder{display:flex;align-items:center;justify-content:center;min-height:220px;border:1px dashed var(--line-strong,#2b3a48);border-radius:14px;color:var(--faint,#7b8b9a);background:rgba(4,8,12,.4);text-align:center;padding:20px}
.dshp-wf .empty{color:var(--faint,#66798a);padding:14px}
@media (max-width:820px){.dshp-wf .cols{grid-template-columns:1fr;grid-template-rows:220px 1fr}}
`;

function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const s = document.createElement("style");
  s.id = STYLE_ID;
  s.textContent = CSS;
  document.head.appendChild(s);
}

function mk(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

/** 后端可能用 status / state 两种键，统一归一到五个值。 */
function statusOf(run) {
  if (!run) return "pending";
  const raw = String(run.status || run.state || "").toLowerCase();
  if (raw) {
    if (["done", "success", "succeeded", "complete", "completed", "ok"].includes(raw)) return "ok";
    if (["error", "failed", "fail"].includes(raw)) return "failed";
    if (["canceled", "cancelled", "aborted"].includes(raw)) return "cancelled";
    if (["running", "active", "in_progress"].includes(raw)) return "running";
    return raw;
  }
  if (run.ok === true) return "ok";
  if (run.ok === false) return "failed";
  return "pending";
}

function isFinal(run) {
  if (!run) return false;
  const s = statusOf(run);
  if (["ok", "failed", "cancelled"].includes(s)) return true;
  return Boolean(run.finishedAt || run.endedAt);
}

function fmtTime(v) {
  if (!v) return "—";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString();
}

function fmtMs(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return "—";
  return n < 1000 ? n + "ms" : (n / 1000).toFixed(2) + "s";
}

function normNodes(run) {
  if (!run) return [];
  const raw = run.nodes || run.steps || run.nodeRuns || run.progress || run.trace || [];
  const out = [];
  if (Array.isArray(raw)) {
    raw.forEach((n, i) => {
      if (!n || typeof n !== "object") return;
      out.push({
        id: String(n.id || n.nodeId || n.name || "#" + (i + 1)),
        type: String(n.type || n.kind || ""),
        status: String(n.status || n.state || "pending").toLowerCase(),
        ms: n.ms != null ? n.ms : n.durationMs != null ? n.durationMs : n.elapsedMs,
        output: n.output != null ? n.output : n.result,
        error: n.error || n.err || null,
      });
    });
    return out;
  }
  if (raw && typeof raw === "object") {
    Object.keys(raw).forEach((k) => {
      const v = raw[k] || {};
      out.push({
        id: k,
        type: String(v.type || ""),
        status: String(v.status || v.state || "pending").toLowerCase(),
        ms: v.ms != null ? v.ms : v.durationMs,
        output: v.output != null ? v.output : v.result,
        error: v.error || null,
      });
    });
  }
  return out;
}

function fmtOut(v) {
  if (v == null) return "";
  if (typeof v === "string") return v;
  try { return JSON.stringify(v, null, 2); } catch { return String(v); }
}

export function mount(root, api, ctx) {
  ensureStyle();

  const wrap = mk("div", "dshp-wf");
  root.appendChild(wrap);

  const state = { runs: [], runId: null, run: null, timer: null, missing: false, busy: false };

  const top = mk("div", "top");
  top.appendChild(mk("div", "h1", "工作流"));
  const btnRun = mk("button", "primary", "运行当前画布");
  const btnRefresh = mk("button", null, "刷新");
  const btnCancel = mk("button", "danger", "取消");
  btnCancel.disabled = true;
  top.appendChild(btnRun);
  top.appendChild(btnRefresh);
  top.appendChild(btnCancel);
  const statusText = mk("span", "muted", "未运行");
  top.appendChild(statusText);
  wrap.appendChild(top);

  const cols = mk("div", "cols");
  const listCard = mk("div", "card");
  listCard.appendChild(mk("h3", null, "运行历史"));
  const listEl = mk("div", "list");
  listCard.appendChild(listEl);

  const detailCard = mk("div", "card");
  detailCard.appendChild(mk("h3", null, "运行详情"));
  const detailEl = mk("div", "detail");
  detailCard.appendChild(detailEl);

  cols.appendChild(listCard);
  cols.appendChild(detailCard);
  wrap.appendChild(cols);

  function renderList() {
    listEl.replaceChildren();
    if (state.missing) {
      listEl.appendChild(mk("div", "empty", "模块未就绪"));
      return;
    }
    if (!state.runs.length) {
      listEl.appendChild(mk("div", "empty", "暂无运行记录"));
      return;
    }
    state.runs.forEach((r) => {
      const id = String(r.id || r.runId || "");
      const item = mk("div", "run" + (id && id === state.runId ? " on" : ""));
      item.appendChild(mk("div", "id", id || "(no id)"));
      const meta = mk("div", "meta");
      meta.appendChild(mk("span", "pill " + statusOf(r), statusOf(r)));
      meta.appendChild(mk("span", null, "doc " + String(r.docId || "—")));
      meta.appendChild(mk("span", null, fmtTime(r.startedAt || r.createdAt)));
      item.appendChild(meta);
      item.addEventListener("click", () => openRun(id));
      listEl.appendChild(item);
    });
  }

  function nodeRow(n) {
    const box = mk("div", "noderow");
    const head = mk("div", "nrhead");
    const left = mk("div");
    left.appendChild(mk("div", "nid", n.id + (n.type ? "  ·  " + n.type : "")));
    const barClass = n.status === "running" ? " run" : n.status === "failed" ? " failed" : n.status === "cancelled" ? " cancelled" : "";
    const bar = mk("div", "bar" + barClass);
    const fill = document.createElement("i");
    const done = ["ok", "failed", "cancelled"].includes(n.status);
    fill.style.width = done ? "100%" : n.status === "running" ? "65%" : "0";
    bar.appendChild(fill);
    left.appendChild(bar);
    head.appendChild(left);
    const pillWrap = mk("div");
    pillWrap.appendChild(mk("span", "pill " + n.status, n.status));
    head.appendChild(pillWrap);
    head.appendChild(mk("div", "muted", fmtMs(n.ms)));
    head.appendChild(mk("div", "muted", n.output != null ? "有输出" : "—"));
    box.appendChild(head);

    const bodyBox = mk("div");
    bodyBox.style.display = "none";
    if (n.output != null) {
      const pre = document.createElement("pre");
      pre.textContent = fmtOut(n.output);
      bodyBox.appendChild(pre);
    }
    if (n.error) bodyBox.appendChild(mk("div", "err", fmtOut(n.error)));
    if (n.output != null || n.error) {
      head.addEventListener("click", () => {
        bodyBox.style.display = bodyBox.style.display === "none" ? "" : "none";
      });
    }
    box.appendChild(bodyBox);
    return box;
  }

  function renderDetail() {
    detailEl.replaceChildren();
    if (state.missing) {
      detailEl.appendChild(mk("div", "placeholder", "模块未就绪：工作流引擎未安装"));
      return;
    }
    const run = state.run;
    if (!run) {
      detailEl.appendChild(mk("div", "empty", "选择左侧一条运行记录，或点击「运行当前画布」。"));
      return;
    }
    const kv = mk("div", "kv");
    [
      ["runId", String(run.id || run.runId || state.runId || "—")],
      ["docId", String(run.docId || "—")],
      ["status", statusOf(run)],
      ["started", fmtTime(run.startedAt)],
      ["finished", fmtTime(run.finishedAt)],
      ["duration", fmtMs(run.ms != null ? run.ms : run.durationMs)],
    ].forEach(([k, v]) => {
      const s = mk("span", null, k + " ");
      s.appendChild(mk("b", null, v));
      kv.appendChild(s);
    });
    detailEl.appendChild(kv);

    const nodes = normNodes(run);
    if (!nodes.length) {
      detailEl.appendChild(mk("div", "empty", "没有节点级进度（后端只返回了整体状态）。"));
    }
    nodes.forEach((n) => detailEl.appendChild(nodeRow(n)));

    if (run.error) {
      detailEl.appendChild(mk("div", "err", String(run.error && run.error.message ? run.error.message : run.error)));
    }
  }

  async function loadRuns() {
    try {
      const r = await api.get("/api/workflows");
      if (r && r.ok === false) {
        if (r.code === "MODULE_MISSING") {
          state.missing = true;
          renderList();
          renderDetail();
          return;
        }
        throw new Error(r.error || "加载运行列表失败");
      }
      state.runs = Array.isArray(r && r.runs) ? r.runs : [];
      state.missing = false;
      renderList();
    } catch (e) {
      if (ctx && ctx.toast) ctx.toast("运行列表加载失败：" + (e.message || e), "error");
    }
  }

  async function openRun(id) {
    if (!id) return;
    state.runId = id;
    renderList();
    await fetchDetail(id);
  }

  async function fetchDetail(id) {
    try {
      const r = await api.get("/api/workflows/run?id=" + encodeURIComponent(id));
      if (r && r.ok === false) throw new Error(r.error || "加载运行详情失败");
      state.run = (r && r.run) || null;
      renderDetail();
      updateButtons();
      if (state.run && !isFinal(state.run)) schedulePoll();
    } catch (e) {
      if (ctx && ctx.toast) ctx.toast("详情加载失败：" + (e.message || e), "error");
    }
  }

  function stopPoll() {
    if (state.timer) {
      clearTimeout(state.timer);
      state.timer = null;
    }
  }

  // 串行 setTimeout 而不是 setInterval：请求慢时不会堆叠。
  function schedulePoll() {
    stopPoll();
    state.timer = setTimeout(async () => {
      state.timer = null;
      if (!state.runId) return;
      await fetchDetail(state.runId);
      if (state.run && !isFinal(state.run)) schedulePoll();
      else loadRuns();
    }, POLL_MS);
  }

  function updateButtons() {
    const running = state.run && !isFinal(state.run);
    btnCancel.disabled = !running || !state.runId;
    btnRun.disabled = state.busy;
    statusText.textContent = state.runId ? "runId " + state.runId + " · " + statusOf(state.run) : "未运行";
  }

  async function startRun() {
    if (state.busy) return;
    state.busy = true;
    updateButtons();
    try {
      const c = await api.get("/api/canvas");
      if (c && c.ok === false) {
        if (c.code === "MODULE_MISSING") {
          state.missing = true;
          renderList();
          renderDetail();
          return;
        }
        throw new Error(c.error || "读取画布失败");
      }
      const doc = c && c.doc ? c.doc : { nodes: [], edges: [] };
      const r = await api.post("/api/workflows/run", { doc });
      if (r && r.ok === false) throw new Error(r.error || "启动失败");
      const runId = r && (r.runId || r.id);
      if (!runId) throw new Error("后端未返回 runId");
      state.runId = runId;
      state.run = { id: runId, status: "running", startedAt: new Date().toISOString() };
      renderDetail();
      updateButtons();
      if (ctx && ctx.toast) ctx.toast("已启动运行", "ok");
      schedulePoll();
      loadRuns();
    } catch (e) {
      if (ctx && ctx.toast) ctx.toast("启动失败：" + (e.message || e), "error");
    } finally {
      state.busy = false;
      updateButtons();
    }
  }

  async function cancel() {
    if (!state.runId) return;
    try {
      const r = await api.post("/api/workflows/cancel", { runId: state.runId });
      if (r && r.ok === false) throw new Error(r.error || "取消失败");
      if (ctx && ctx.toast) ctx.toast("已取消", "ok");
      await fetchDetail(state.runId);
    } catch (e) {
      if (ctx && ctx.toast) ctx.toast("取消失败：" + (e.message || e), "error");
    }
  }

  btnRun.addEventListener("click", startRun);
  btnRefresh.addEventListener("click", () => {
    loadRuns();
    if (state.runId) fetchDetail(state.runId);
  });
  btnCancel.addEventListener("click", cancel);

  updateButtons();
  loadRuns();

  return {
    unmount() {
      stopPoll();
      if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
    },
  };
}
