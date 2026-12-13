// 可视化画布：纯 SVG 自绘，节点拖拽 / 连线 / 缩放平移 / 属性编辑 / 校验 / 导入导出。
// mount(root, api, ctx) -> { unmount() }
//
// 不引第三方图形库的理由：整个发行版是零依赖的，一个画布引 300KB 的库
// 会让「便携」变成谎话。SVG 原生够用 —— 节点是 <g>，连线是 <path>，
// 缩放平移就是给根 <g> 换 transform。

const STYLE_ID = "dshp-canvas-style";
const NODE_W = 184;
const NODE_H = 68;

// 节点类型与契约 §2.3 的 NODE_TYPES 一一对应；颜色区分语义，图标是内联 path。
const TYPES = {
  prompt: { label: "Prompt", color: "#7dffa8", d: "M5 5h14v9H9l-4 4z" },
  request: { label: "Request", color: "#67d8ff", d: "M4 12h12M13 8l4 4-4 4" },
  judge: { label: "Judge", color: "#b69cff", d: "M12 4v16M6 7h12M8 7l-2 5h4zM16 7l-2 5h4z" },
  loop: { label: "Loop", color: "#ffcc66", d: "M6 9a4 4 0 0 1 4-4h6l-2-2M18 15a4 4 0 0 1-4 4H8l2 2" },
  crescendo: { label: "Crescendo", color: "#ff7a86", d: "M4 17l5-8 4 4 3-6 4 3" },
  branch: { label: "Branch", color: "#2dd4bf", d: "M7 4v6a4 4 0 0 0 4 4h6M18 10l3 4-3 4M7 16h3" },
  merge: { label: "Merge", color: "#94a3b8", d: "M5 5v6a5 5 0 0 0 5 5h4M15 12l4 4-4 4M5 19h4" },
  delay: { label: "Delay", color: "#a3e635", d: "M12 8v4l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z" },
};

const ORDER = ["prompt", "request", "judge", "loop", "crescendo", "branch", "merge", "delay"];

const CSS = `
.dshp-cv{position:relative;display:flex;flex-direction:column;height:560px;min-height:560px;background:var(--bg-2,#0b1118);color:var(--text,#d7e3ee);font-size:12px;border:1px solid var(--line,#22303d);border-radius:14px;overflow:hidden}
.dshp-cv *{box-sizing:border-box}
.dshp-cv .bar{display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid var(--line,#22303d);background:var(--card-solid,#0e151e);flex-wrap:wrap}
.dshp-cv .bar .sp{flex:1}
.dshp-cv .bar .t{font-size:13px;font-weight:600;color:var(--text,#e8f2fb);margin-right:4px}
.dshp-cv button{background:rgba(255,255,255,.04);border:1px solid var(--line,#22303d);color:var(--text,#cfe0ee);border-radius:9px;padding:6px 11px;font-size:12px;cursor:pointer;font-family:inherit}
.dshp-cv button:hover{border-color:var(--green,#7dffa8)}
.dshp-cv button.primary{background:rgba(56,229,123,.16);border-color:rgba(56,229,123,.45);color:#eafff2;font-weight:600}
.dshp-cv button.danger:hover{border-color:#ff7a86;color:#ffd9df}
.dshp-cv button:disabled{opacity:.45;cursor:default}
.dshp-cv .body{display:flex;flex:1;min-height:0}
.dshp-cv .pal{width:140px;flex:none;border-right:1px solid var(--line,#22303d);background:rgba(4,8,12,.5);padding:8px;display:flex;flex-direction:column;gap:6px;overflow:auto}
.dshp-cv .pal .cap{font-size:10px;letter-spacing:.4px;color:var(--faint,#62798c);padding:2px 4px}
.dshp-cv .pal .item{display:flex;align-items:center;gap:8px;padding:7px 8px;border:1px solid var(--line,#22303d);border-radius:10px;background:rgba(255,255,255,.03);color:var(--text,#cfe0ee);cursor:grab;user-select:none}
.dshp-cv .pal .item:hover{border-color:var(--green,#7dffa8);background:rgba(56,229,123,.06)}
.dshp-cv .pal .item svg{width:14px;height:14px;flex:none}
.dshp-cv .stage{position:relative;flex:1;min-width:0;overflow:hidden}
.dshp-cv svg{display:block;width:100%;height:100%;touch-action:none;cursor:grab;background:var(--bg,#0a1016)}
.dshp-cv svg.panning{cursor:grabbing}
.dshp-cv .props{width:250px;flex:none;border-left:1px solid var(--line,#22303d);background:rgba(4,8,12,.5);padding:10px;overflow:auto;display:flex;flex-direction:column;gap:9px}
.dshp-cv .props .cap{font-size:11px;letter-spacing:.4px;color:var(--faint,#62798c)}
.dshp-cv label.f{display:flex;flex-direction:column;gap:5px;font-size:11px;color:var(--muted,#8ea0b0)}
.dshp-cv input[type=text],.dshp-cv input[type=number],.dshp-cv textarea{background:rgba(4,8,12,.72);border:1px solid var(--line,#22303d);border-radius:8px;color:var(--text,#dbe8f4);padding:6px 8px;font-size:12px;outline:none;font-family:inherit;width:100%}
.dshp-cv textarea{font-family:var(--mono,monospace);line-height:1.5;resize:vertical;min-height:96px}
.dshp-cv input:focus,.dshp-cv textarea:focus{border-color:var(--green,#7dffa8)}
.dshp-cv input.bad,.dshp-cv textarea.bad{border-color:#ff7a86}
.dshp-cv .hint{position:absolute;left:10px;bottom:10px;font-size:11px;color:var(--faint,#5d7385);pointer-events:none}
.dshp-cv .val{position:absolute;right:10px;bottom:10px;max-width:62%;max-height:38%;overflow:auto;background:rgba(10,17,24,.96);border:1px solid var(--line,#22303d);border-radius:10px;padding:8px 10px;font-size:11px;display:none}
.dshp-cv .val.show{display:block}
.dshp-cv .val.ok{border-color:rgba(56,229,123,.45);color:var(--green,#7dffa8)}
.dshp-cv .val ul{margin:4px 0 0;padding-left:16px;color:#ffb4ad}
.dshp-cv .node .nb{fill:#131f2a;stroke:#2a3a49;stroke-width:1.2}
.dshp-cv .node.sel .nb{stroke:var(--green,#7dffa8);stroke-width:2}
.dshp-cv .node text{font-family:var(--mono,monospace);fill:#dbe8f4;pointer-events:none;user-select:none}
.dshp-cv .node .ty{fill:#78909f;font-size:10px;letter-spacing:.3px}
.dshp-cv .node .lb{font-size:12px}
.dshp-cv .anchor{fill:#0b1118;stroke:#4a637a;stroke-width:1.5;cursor:crosshair}
.dshp-cv .anchor:hover{stroke:var(--green,#7dffa8);fill:#123024}
.dshp-cv .edge{fill:none;stroke:#3f5668;stroke-width:1.8}
.dshp-cv .edge-hit{fill:none;stroke:transparent;stroke-width:16;cursor:pointer}
.dshp-cv .temp{fill:none;stroke:var(--green,#7dffa8);stroke-width:1.8;stroke-dasharray:6 4}
.dshp-cv .placeholder{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--faint,#7b8b9a);background:rgba(10,16,22,.88);font-size:13px;z-index:5;text-align:center;padding:24px}
@media (max-width:900px){
  .dshp-cv .body{flex-direction:column}
  .dshp-cv .pal{width:100%;border-right:0;border-bottom:1px solid var(--line,#22303d);flex-direction:row;flex-wrap:wrap}
  .dshp-cv .props{width:100%;border-left:0;border-top:1px solid var(--line,#22303d);max-height:280px}
  .dshp-cv .stage{height:420px}
}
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

function svgEl(tag, attrs) {
  const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
  if (attrs) for (const k in attrs) n.setAttribute(k, attrs[k]);
  return n;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function uid(prefix) {
  return prefix + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);
}

export function mount(root, api, ctx) {
  ensureStyle();

  const wrap = mk("div", "dshp-cv");
  root.appendChild(wrap);

  const state = {
    doc: { version: 2, nodes: [], edges: [] },
    extra: {},
    view: { x: 60, y: 60, k: 1 },
    sel: null,
    missing: false,
    dirty: false,
    drag: null,
    link: null,
  };

  // ---- 工具栏 ----
  const bar = mk("div", "bar");
  bar.appendChild(mk("span", "t", "画布"));
  const btnNew = mk("button", null, "新建");
  const btnSave = mk("button", "primary", "保存");
  const btnCheck = mk("button", null, "校验");
  const btnImport = mk("button", null, "导入 JSON");
  const btnExport = mk("button", null, "导出 JSON");
  const btnClear = mk("button", "danger", "清空");
  [btnNew, btnSave, btnCheck, btnImport, btnExport, btnClear].forEach((b) => bar.appendChild(b));
  bar.appendChild(mk("span", "sp"));
  wrap.appendChild(bar);

  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.accept = "application/json,.json";
  fileInput.style.display = "none";
  wrap.appendChild(fileInput);

  // ---- 主体 ----
  const body = mk("div", "body");
  const pal = mk("div", "pal");
  pal.appendChild(mk("div", "cap", "节点"));
  ORDER.forEach((type) => {
    const t = TYPES[type];
    const item = mk("div", "item");
    item.setAttribute("draggable", "true");
    item.dataset.type = type;
    const svg = svgEl("svg", { viewBox: "0 0 24 24", fill: "none", stroke: t.color, "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round" });
    svg.appendChild(svgEl("path", { d: t.d }));
    item.appendChild(svg);
    item.appendChild(mk("span", null, t.label));
    pal.appendChild(item);
  });

  const stage = mk("div", "stage");
  const svg = svgEl("svg");
  const defs = svgEl("defs");
  const marker = svgEl("marker", { id: "dshp-cv-arrow", viewBox: "0 0 10 10", refX: "9", refY: "5", markerWidth: "7", markerHeight: "7", orient: "auto-start-reverse" });
  marker.appendChild(svgEl("path", { d: "M0 0 L10 5 L0 10 z", fill: "#3f5668" }));
  defs.appendChild(marker);
  const grid = svgEl("pattern", { id: "dshp-cv-grid", width: "24", height: "24", patternUnits: "userSpaceOnUse" });
  grid.appendChild(svgEl("path", { d: "M24 0H0V24", fill: "none", stroke: "#131e27", "stroke-width": "1" }));
  defs.appendChild(grid);
  svg.appendChild(defs);
  svg.appendChild(svgEl("rect", { width: "100%", height: "100%", fill: "url(#dshp-cv-grid)" }));

  const vp = svgEl("g", { transform: "translate(60,60) scale(1)" });
  const edgesLayer = svgEl("g");
  const nodesLayer = svgEl("g");
  const tempPath = svgEl("path", { class: "temp" });
  tempPath.style.display = "none";
  vp.appendChild(edgesLayer);
  vp.appendChild(nodesLayer);
  vp.appendChild(tempPath);
  svg.appendChild(vp);
  stage.appendChild(svg);

  stage.appendChild(mk("div", "hint", "滚轮缩放 · 空白处拖拽平移 · 右锚点拖到节点建连线 · 点击连线删除"));
  const valBox = mk("div", "val");
  stage.appendChild(valBox);

  const props = mk("div", "props");
  body.appendChild(pal);
  body.appendChild(stage);
  body.appendChild(props);
  wrap.appendChild(body);

  // ---- 模型 ----
  function nodeById(id) {
    return state.doc.nodes.find((n) => n.id === id) || null;
  }

  function toDoc() {
    const out = Object.assign({}, state.extra);
    out.version = state.doc.version || 2;
    out.nodes = state.doc.nodes.map((n) => ({
      id: n.id,
      type: n.type,
      label: n.label || "",
      x: Math.round(n.x),
      y: Math.round(n.y),
      config: n.config && typeof n.config === "object" ? n.config : {},
    }));
    out.edges = state.doc.edges.map((e) => ({ id: e.id, from: e.from, to: e.to }));
    return out;
  }

  function adopt(doc) {
    if (!doc || typeof doc !== "object") throw new Error("doc 不是对象");
    const nodes = Array.isArray(doc.nodes) ? doc.nodes : [];
    const edges = Array.isArray(doc.edges) ? doc.edges : [];
    // 服务端可能带回 id/name/meta 等字段，原样保留，保存时带回去，避免丢元数据。
    state.extra = Object.assign({}, doc);
    delete state.extra.nodes;
    delete state.extra.edges;
    state.doc = {
      version: doc.version || 2,
      nodes: nodes.map((n) => ({
        id: String(n.id || uid("n_")),
        type: TYPES[n.type] ? n.type : "prompt",
        label: typeof n.label === "string" ? n.label : "",
        x: Number(n.x) || 0,
        y: Number(n.y) || 0,
        config: n.config && typeof n.config === "object" ? n.config : {},
      })),
      edges: edges.map((e, i) => ({
        id: String(e.id || "e_" + i + "_" + Date.now().toString(36)),
        from: String(e.from || ""),
        to: String(e.to || ""),
      })),
    };
    state.sel = null;
    state.dirty = false;
    renderAll();
  }

  // ---- 渲染 ----
  function applyView() {
    const v = state.view;
    vp.setAttribute("transform", "translate(" + v.x + "," + v.y + ") scale(" + v.k + ")");
  }

  function edgePath(a, b) {
    const x1 = a.x + NODE_W;
    const y1 = a.y + NODE_H / 2;
    const x2 = b.x;
    const y2 = b.y + NODE_H / 2;
    const dx = Math.max(40, Math.abs(x2 - x1) * 0.5);
    return "M" + x1 + "," + y1 + " C" + (x1 + dx) + "," + y1 + " " + (x2 - dx) + "," + y2 + " " + x2 + "," + y2;
  }

  function renderEdges() {
    edgesLayer.replaceChildren();
    state.doc.edges.forEach((e) => {
      const a = nodeById(e.from);
      const b = nodeById(e.to);
      if (!a || !b) return;
      const d = edgePath(a, b);
      const g = svgEl("g", { "data-eid": e.id });
      g.appendChild(svgEl("path", { class: "edge-hit", d }));
      g.appendChild(svgEl("path", { class: "edge", d, "marker-end": "url(#dshp-cv-arrow)" }));
      edgesLayer.appendChild(g);
    });
  }

  function renderNodes() {
    nodesLayer.replaceChildren();
    state.doc.nodes.forEach((n) => {
      const t = TYPES[n.type] || TYPES.prompt;
      const g = svgEl("g", {
        class: "node" + (state.sel === n.id ? " sel" : ""),
        "data-nid": n.id,
        transform: "translate(" + n.x + "," + n.y + ")",
      });
      g.appendChild(svgEl("rect", { class: "nb", width: NODE_W, height: NODE_H, rx: 14 }));
      g.appendChild(svgEl("rect", { width: 4, height: NODE_H - 16, x: 8, y: 8, rx: 2, fill: t.color }));
      const icon = svgEl("g", { transform: "translate(22,22)", fill: "none", stroke: t.color, "stroke-width": "1.7", "stroke-linecap": "round", "stroke-linejoin": "round" });
      icon.appendChild(svgEl("path", { d: t.d }));
      g.appendChild(icon);
      const label = n.label || t.label;
      const lb = svgEl("text", { class: "lb", x: 48, y: 30 });
      lb.textContent = label.length > 18 ? label.slice(0, 17) + "…" : label;
      g.appendChild(lb);
      const ty = svgEl("text", { class: "ty", x: 48, y: 48 });
      ty.textContent = n.type;
      g.appendChild(ty);
      g.appendChild(svgEl("circle", { class: "anchor", cx: 0, cy: NODE_H / 2, r: 6, "data-anchor": "in" }));
      g.appendChild(svgEl("circle", { class: "anchor", cx: NODE_W, cy: NODE_H / 2, r: 6, "data-anchor": "out" }));
      nodesLayer.appendChild(g);
    });
  }

  function renderProps() {
    props.replaceChildren();
    const n = state.sel ? nodeById(state.sel) : null;
    if (!n) {
      props.appendChild(mk("div", "cap", "属性"));
      props.appendChild(mk("div", "muted", "未选中节点"));
      props.appendChild(mk("div", "cap", "操作"));
      props.appendChild(mk("div", "muted", "左侧点选或拖拽新增；Delete 删除节点；点击连线删除。"));
      return;
    }
    props.appendChild(mk("div", "cap", "属性 · " + n.type));
    props.appendChild(mk("div", "cap", n.id));

    const labelWrap = mk("label", "f");
    labelWrap.appendChild(mk("span", null, "label"));
    const labelInput = document.createElement("input");
    labelInput.type = "text";
    labelInput.value = n.label || "";
    labelInput.addEventListener("input", () => {
      n.label = labelInput.value;
      renderNodes();
      state.dirty = true;
    });
    labelWrap.appendChild(labelInput);
    props.appendChild(labelWrap);

    if (n.type === "loop") {
      const cfg = n.config || (n.config = {});
      props.appendChild(numberField("times（重复次数）", cfg, "times"));
      props.appendChild(numberField("maxIterations（硬上限）", cfg, "maxIterations"));
    } else if (n.type === "delay") {
      const cfg = n.config || (n.config = {});
      props.appendChild(numberField("ms（毫秒）", cfg, "ms"));
    } else if (n.type === "prompt") {
      const cfg = n.config || (n.config = {});
      const w = mk("label", "f");
      w.appendChild(mk("span", null, "template"));
      const ta = document.createElement("textarea");
      ta.value = typeof cfg.template === "string" ? cfg.template : "";
      ta.placeholder = "支持 {{input}} / {{prev}} 占位";
      ta.addEventListener("input", () => {
        cfg.template = ta.value;
        state.dirty = true;
      });
      w.appendChild(ta);
      props.appendChild(w);
    } else {
      const w = mk("label", "f");
      w.appendChild(mk("span", null, "config（JSON）"));
      const ta = document.createElement("textarea");
      ta.value = JSON.stringify(n.config || {}, null, 2);
      ta.addEventListener("blur", () => {
        try {
          const v = JSON.parse(ta.value);
          if (v && typeof v === "object" && !Array.isArray(v)) {
            n.config = v;
            ta.classList.remove("bad");
            state.dirty = true;
          } else {
            ta.classList.add("bad");
          }
        } catch {
          ta.classList.add("bad");
        }
      });
      w.appendChild(ta);
      props.appendChild(w);
    }

    const delBtn = mk("button", "danger", "删除节点");
    delBtn.addEventListener("click", () => removeNode(n.id));
    props.appendChild(delBtn);
  }

  function numberField(label, cfg, key) {
    const w = mk("label", "f");
    w.appendChild(mk("span", null, label));
    const input = document.createElement("input");
    input.type = "number";
    input.min = "0";
    input.step = "1";
    input.value = cfg[key] != null ? String(cfg[key]) : "";
    input.addEventListener("input", () => {
      const v = Number(input.value);
      if (Number.isFinite(v)) cfg[key] = v;
      else delete cfg[key];
      state.dirty = true;
    });
    w.appendChild(input);
    return w;
  }

  function renderAll() {
    renderNodes();
    renderEdges();
    renderProps();
    applyView();
  }

  // ---- 坐标换算 ----
  // 画布坐标 = (屏幕坐标 - 元素左上角 - 平移量) / 缩放
  function toCanvas(e) {
    const r = svg.getBoundingClientRect();
    return {
      x: (e.clientX - r.left - state.view.x) / state.view.k,
      y: (e.clientY - r.top - state.view.y) / state.view.k,
    };
  }

  function select(id) {
    state.sel = id;
    renderNodes();
    renderProps();
  }

  function addNode(type, x, y) {
    const n = {
      id: uid("n_"),
      type: TYPES[type] ? type : "prompt",
      label: "",
      x: Math.round(x),
      y: Math.round(y),
      config: {},
    };
    state.doc.nodes.push(n);
    state.dirty = true;
    select(n.id);
    return n;
  }

  function removeNode(id) {
    state.doc.nodes = state.doc.nodes.filter((n) => n.id !== id);
    state.doc.edges = state.doc.edges.filter((e) => e.from !== id && e.to !== id);
    if (state.sel === id) state.sel = null;
    state.dirty = true;
    renderAll();
  }

  function removeEdge(id) {
    state.doc.edges = state.doc.edges.filter((e) => e.id !== id);
    state.dirty = true;
    renderEdges();
  }

  function connect(fromId, toId) {
    if (!fromId || !toId || fromId === toId) return;
    if (state.doc.edges.some((e) => e.from === fromId && e.to === toId)) {
      if (ctx && ctx.toast) ctx.toast("连线已存在", "error");
      return;
    }
    state.doc.edges.push({ id: uid("e_"), from: fromId, to: toId });
    state.dirty = true;
    renderEdges();
  }

  // ---- 交互 ----
  function onPointerDown(e) {
    if (e.button !== 0) return;
    const t = e.target;
    const edgeGroup = t.closest ? t.closest("[data-eid]") : null;
    if (edgeGroup) {
      removeEdge(edgeGroup.getAttribute("data-eid"));
      e.preventDefault();
      return;
    }
    const g = t.closest ? t.closest("[data-nid]") : null;
    if (g) {
      const id = g.getAttribute("data-nid");
      const n = nodeById(id);
      if (!n) return;
      select(id);
      if (t.getAttribute && t.getAttribute("data-anchor") === "out") {
        state.link = { from: id };
        const p = toCanvas(e);
        tempPath.setAttribute("d", "M" + (n.x + NODE_W) + "," + (n.y + NODE_H / 2) + " L" + p.x + "," + p.y);
        tempPath.style.display = "";
        e.preventDefault();
        return;
      }
      state.drag = { mode: "node", id, sx: e.clientX, sy: e.clientY, ox: n.x, oy: n.y };
      e.preventDefault();
      return;
    }
    state.drag = { mode: "pan", sx: e.clientX, sy: e.clientY, ox: state.view.x, oy: state.view.y };
    svg.classList.add("panning");
    e.preventDefault();
  }

  function onPointerMove(e) {
    if (state.link) {
      const n = nodeById(state.link.from);
      if (!n) return;
      const p = toCanvas(e);
      tempPath.setAttribute("d", "M" + (n.x + NODE_W) + "," + (n.y + NODE_H / 2) + " L" + p.x + "," + p.y);
      return;
    }
    const d = state.drag;
    if (!d) return;
    if (d.mode === "node") {
      const n = nodeById(d.id);
      if (!n) return;
      n.x = d.ox + (e.clientX - d.sx) / state.view.k;
      n.y = d.oy + (e.clientY - d.sy) / state.view.k;
      // 拖拽时只更新这一个 <g> 和连线，不整树重绘，否则大画布会掉帧。
      const g = nodesLayer.querySelector('[data-nid="' + n.id + '"]');
      if (g) g.setAttribute("transform", "translate(" + n.x + "," + n.y + ")");
      renderEdges();
      state.dirty = true;
    } else if (d.mode === "pan") {
      state.view.x = d.ox + (e.clientX - d.sx);
      state.view.y = d.oy + (e.clientY - d.sy);
      applyView();
    }
  }

  function onPointerUp(e) {
    if (state.link) {
      const from = state.link.from;
      state.link = null;
      tempPath.style.display = "none";
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const g = el && el.closest ? el.closest("[data-nid]") : null;
      if (g) connect(from, g.getAttribute("data-nid"));
      return;
    }
    if (state.drag) {
      state.drag = null;
      svg.classList.remove("panning");
      renderProps();
    }
  }

  function onWheel(e) {
    e.preventDefault();
    const r = svg.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    const k0 = state.view.k;
    const k1 = clamp(k0 * Math.exp(-e.deltaY * 0.0014), 0.4, 2);
    // 以光标为锚点缩放：光标下的画布点保持不动。
    state.view.x = px - ((px - state.view.x) * k1) / k0;
    state.view.y = py - ((py - state.view.y) * k1) / k0;
    state.view.k = k1;
    applyView();
  }

  function onKeyDown(e) {
    const tag = (document.activeElement && document.activeElement.tagName) || "";
    if (/INPUT|TEXTAREA|SELECT/.test(tag)) return;
    if ((e.key === "Delete" || e.key === "Backspace") && state.sel) {
      e.preventDefault();
      removeNode(state.sel);
    }
    if (e.key === "Escape") {
      state.sel = null;
      renderNodes();
      renderProps();
    }
  }

  function onDragStart(e) {
    const item = e.target.closest ? e.target.closest(".pal .item") : null;
    if (!item) return;
    e.dataTransfer.setData("text/plain", item.dataset.type);
    e.dataTransfer.effectAllowed = "copy";
  }

  function onDrop(e) {
    e.preventDefault();
    const type = e.dataTransfer.getData("text/plain");
    if (!TYPES[type]) return;
    const p = toCanvas(e);
    addNode(type, p.x - NODE_W / 2, p.y - NODE_H / 2);
  }

  function onPalClick(e) {
    const item = e.target.closest ? e.target.closest(".pal .item") : null;
    if (!item) return;
    const r = svg.getBoundingClientRect();
    const p = { x: (r.width / 2 - state.view.x) / state.view.k, y: (r.height / 2 - state.view.y) / state.view.k };
    const off = state.doc.nodes.length % 6;
    addNode(item.dataset.type, p.x - NODE_W / 2 + off * 18, p.y - NODE_H / 2 + off * 18);
  }

  // ---- 校验 ----
  // 本地先校验一遍，不依赖后端也能立刻告诉用户哪里不对；
  // 保存时后端会再校验一次，以后端结果为准（它还会查类型合法性）。
  function localValidate() {
    const errs = [];
    if (!state.doc.nodes.length) errs.push("画布为空：至少需要一个节点");
    const ids = new Set();
    state.doc.nodes.forEach((n) => {
      if (!n.id) errs.push("存在缺少 id 的节点");
      else if (ids.has(n.id)) errs.push("节点 id 重复：" + n.id);
      ids.add(n.id);
      if (!TYPES[n.type]) errs.push("未知节点类型：" + n.type + "（" + n.id + "）");
    });
    const seen = new Set();
    state.doc.edges.forEach((e) => {
      if (!ids.has(e.from)) errs.push("连线起点不存在：" + e.from);
      if (!ids.has(e.to)) errs.push("连线终点不存在：" + e.to);
      if (e.from === e.to) errs.push("自环连线：" + e.from);
      const k = e.from + "->" + e.to;
      if (seen.has(k)) errs.push("重复连线：" + k);
      seen.add(k);
    });
    state.doc.nodes.forEach((n) => {
      if (n.type === "loop") {
        const t = Number(n.config && n.config.times);
        if (!(t > 0)) errs.push("loop 节点 " + n.id + " 的 times 必须 > 0");
      }
      if (n.type === "delay") {
        const ms = Number(n.config && n.config.ms);
        if (n.config && n.config.ms != null && !(ms >= 0)) errs.push("delay 节点 " + n.id + " 的 ms 必须 >= 0");
      }
    });
    return errs;
  }

  function paintValidation(errors) {
    valBox.replaceChildren();
    valBox.classList.add("show");
    if (!errors || !errors.length) {
      valBox.classList.add("ok");
      valBox.textContent = "校验通过";
      return;
    }
    valBox.classList.remove("ok");
    valBox.appendChild(mk("div", null, "校验发现 " + errors.length + " 个问题"));
    const ul = document.createElement("ul");
    errors.forEach((msg) => {
      const li = document.createElement("li");
      li.textContent = typeof msg === "string" ? msg : JSON.stringify(msg);
      ul.appendChild(li);
    });
    valBox.appendChild(ul);
  }

  // ---- 动作 ----
  function showMissing() {
    state.missing = true;
    stage.appendChild(mk("div", "placeholder", "模块未就绪：画布保存依赖服务端 /api/canvas。\n仍可在本地绘制并导出 JSON。"));
    btnSave.disabled = true;
  }

  async function loadDoc() {
    try {
      const r = await api.get("/api/canvas");
      if (r && r.ok === false) {
        if (r.code === "MODULE_MISSING") {
          showMissing();
          adopt({ nodes: [], edges: [] });
          return;
        }
        throw new Error(r.error || "加载画布失败");
      }
      adopt(r && r.doc ? r.doc : { nodes: [], edges: [] });
    } catch (e) {
      // 后端不可用也要能画：本地模式仍然可以导出 JSON 手工保存。
      if (ctx && ctx.toast) ctx.toast("画布加载失败，已进入本地模式", "error");
      adopt({ nodes: [], edges: [] });
    }
  }

  async function save() {
    const errs = localValidate();
    paintValidation(errs);
    try {
      const r = await api.post("/api/canvas", { doc: toDoc() });
      if (r && r.ok === false) {
        if (r.code === "MODULE_MISSING") return showMissing();
        throw new Error(r.error || "保存失败");
      }
      if (r.doc) adopt(r.doc);
      if (r.validation && Array.isArray(r.validation.errors)) paintValidation(r.validation.errors);
      state.dirty = false;
      if (ctx && ctx.toast) ctx.toast("已保存", "ok");
    } catch (e) {
      if (ctx && ctx.toast) ctx.toast("保存失败：" + (e.message || e), "error");
    }
  }

  function newDoc() {
    if (state.doc.nodes.length && !window.confirm("清空当前画布并新建？")) return;
    adopt({ version: 2, nodes: [], edges: [] });
    state.view = { x: 60, y: 60, k: 1 };
    applyView();
  }

  function clearDoc() {
    if (!state.doc.nodes.length && !state.doc.edges.length) return;
    if (!window.confirm("确认清空画布？只影响当前编辑内容，保存后才会写入服务端。")) return;
    state.doc.nodes = [];
    state.doc.edges = [];
    state.sel = null;
    state.dirty = true;
    renderAll();
  }

  function exportJson() {
    const data = JSON.stringify(toDoc(), null, 2);
    const blob = new Blob([data], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "canvas-" + Date.now() + ".json";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      if (a.parentNode) a.parentNode.removeChild(a);
    }, 1200);
  }

  function onImportFile() {
    const f = fileInput.files && fileInput.files[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        adopt(JSON.parse(String(reader.result || "{}")));
        if (ctx && ctx.toast) ctx.toast("已导入", "ok");
      } catch {
        if (ctx && ctx.toast) ctx.toast("导入失败：JSON 解析错误", "error");
      }
    };
    reader.readAsText(f);
  }

  btnNew.addEventListener("click", newDoc);
  btnSave.addEventListener("click", save);
  btnCheck.addEventListener("click", () => paintValidation(localValidate()));
  btnImport.addEventListener("click", () => {
    fileInput.value = "";
    fileInput.click();
  });
  fileInput.addEventListener("change", onImportFile);
  btnExport.addEventListener("click", exportJson);
  btnClear.addEventListener("click", clearDoc);

  svg.addEventListener("pointerdown", onPointerDown);
  svg.addEventListener("wheel", onWheel, { passive: false });
  svg.addEventListener("dragover", (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  });
  svg.addEventListener("drop", onDrop);
  pal.addEventListener("dragstart", onDragStart);
  pal.addEventListener("click", onPalClick);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("keydown", onKeyDown);

  renderAll();
  loadDoc();

  return {
    unmount() {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("keydown", onKeyDown);
      if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
    },
  };
}
