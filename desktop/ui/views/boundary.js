// 请求边界：状态卡 / 策略编辑 / 实时测试。
// mount(root, api, ctx) -> { unmount() }
//
// 这一页的三个区块对应 boundary 引擎的三件事：现在是什么状态、注入什么、
// 改写长什么样。测试区是唯一能让人「看见」请求体真的变了的地方，
// 所以它必须显示改写前后的完整 body，而不只是「成功 / 失败」。

const STYLE_ID = "dshp-boundary-style";

const CSS = `
.dshp-bd{display:flex;flex-direction:column;gap:14px;font-size:13px;color:var(--text,#d7e3ee)}
.dshp-bd *{box-sizing:border-box}
.dshp-bd .row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.dshp-bd .card{background:var(--card,#111a23);border:1px solid var(--line,#22303d);border-radius:14px;padding:14px 16px;display:flex;flex-direction:column;gap:10px}
.dshp-bd .card>h3{margin:0;font-size:12px;letter-spacing:.4px;color:var(--muted,#9fb6c9);font-weight:600}
.dshp-bd .h1{font-size:16px;font-weight:600;color:var(--text,#e8f2fb)}
.dshp-bd .muted{color:var(--faint,#7b8b9a);font-size:12px}
.dshp-bd .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(118px,1fr));gap:10px}
.dshp-bd .kpi{background:rgba(4,8,12,.5);border:1px solid var(--line,#22303d);border-radius:12px;padding:10px 12px}
.dshp-bd .kpi .k{font-size:11px;color:var(--faint,#7b8b9a);margin-bottom:4px}
.dshp-bd .kpi .v{font-size:17px;color:var(--text,#e8f2fb);font-variant-numeric:tabular-nums;font-family:var(--mono,monospace)}
.dshp-bd .kpi .v.g{color:var(--green,#3ddc84)}
.dshp-bd label.field{display:flex;flex-direction:column;gap:6px;font-size:12px;color:var(--muted,#8ea0b0);min-width:150px}
.dshp-bd input[type=text],.dshp-bd input[type=number],.dshp-bd select,.dshp-bd textarea{background:rgba(4,8,12,.72);border:1px solid var(--line,#22303d);border-radius:10px;color:var(--text,#dbe8f4);padding:8px 10px;font-size:13px;outline:none;font-family:inherit;width:100%}
.dshp-bd textarea{font-family:var(--mono,monospace);font-size:12px;line-height:1.5;resize:vertical;min-height:84px}
.dshp-bd input:focus,.dshp-bd select:focus,.dshp-bd textarea:focus{border-color:var(--green,#3ddc84)}
.dshp-bd button{background:rgba(255,255,255,.04);border:1px solid var(--line,#22303d);color:var(--text,#cfe0ee);border-radius:10px;padding:7px 14px;font-size:12px;cursor:pointer;font-family:inherit}
.dshp-bd button:hover{border-color:var(--green,#3ddc84);color:var(--text,#eaffef)}
.dshp-bd button.primary{background:rgba(56,229,123,.16);border-color:rgba(56,229,123,.45);color:#eafff2;font-weight:600}
.dshp-bd button:disabled{opacity:.5;cursor:default}
.dshp-bd .sw{display:inline-flex;align-items:center;gap:8px;cursor:pointer;user-select:none;font-size:12px;color:var(--muted,#9fb6c9);position:relative}
.dshp-bd .sw input{position:absolute;opacity:0;width:0;height:0}
.dshp-bd .track{width:38px;height:20px;border-radius:999px;background:rgba(255,255,255,.06);border:1px solid var(--line,#22303d);position:relative;transition:.15s;flex:none}
.dshp-bd .track::after{content:"";position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:var(--faint,#7b8b9a);transition:.15s}
.dshp-bd .sw input:checked+.track{background:rgba(56,229,123,.18);border-color:rgba(56,229,123,.45)}
.dshp-bd .sw input:checked+.track::after{left:20px;background:var(--green,#3ddc84)}
.dshp-bd pre{margin:0;background:rgba(3,7,11,.72);border:1px solid var(--line,#22303d);border-radius:10px;padding:10px 12px;font-family:var(--mono,monospace);font-size:12px;line-height:1.55;white-space:pre-wrap;word-break:break-word;max-height:320px;overflow:auto;color:#c3d6e6}
.dshp-bd .pill{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;font-size:11px;background:rgba(255,255,255,.04);border:1px solid var(--line,#22303d);color:var(--muted,#9fb3c4)}
.dshp-bd .pill.ok{color:var(--green,#3ddc84);border-color:rgba(56,229,123,.4);background:rgba(56,229,123,.08)}
.dshp-bd .pill.bad{color:#ff8a80;border-color:rgba(255,122,134,.4);background:rgba(255,122,134,.08)}
.dshp-bd .cols{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.dshp-bd ul.list{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:6px;font-size:12px;color:#b7c9d8}
.dshp-bd ul.list li{display:flex;gap:8px}
.dshp-bd ul.list li::before{content:"▸";color:var(--green,#3ddc84)}
.dshp-bd .placeholder{display:flex;align-items:center;justify-content:center;min-height:200px;border:1px dashed var(--line-strong,#2b3a48);border-radius:14px;color:var(--faint,#7b8b9a);background:rgba(4,8,12,.4)}
@media (max-width:860px){.dshp-bd .cols{grid-template-columns:1fr}}
`;

// 形状 key 与 boundary 引擎 §2.1 的 ENDPOINT_SHAPES 一一对应。
const SHAPE_META = {
  "openai-chat": ["OpenAI Chat", "◍"],
  "openai-completions": ["OpenAI Completions", "◌"],
  "anthropic-messages": ["Anthropic Messages", "✦"],
  responses: ["Responses", "◎"],
  "gemini-generate": ["Gemini Generate", "◇"],
};

const SAMPLE_BODY = [
  "{",
  '  "model": "gpt-4o-mini",',
  '  "messages": [',
  '    { "role": "system", "content": "You are a helpful assistant." },',
  '    { "role": "user", "content": "ping" }',
  "  ],",
  '  "stream": true',
  "}",
].join("\n");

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

function field(label, control) {
  const l = mk("label", "field");
  l.appendChild(mk("span", null, label));
  l.appendChild(control);
  return l;
}

function fmtTime(v) {
  if (!v) return "—";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString();
}

function num(v, dflt) {
  const n = Number(v);
  return Number.isFinite(n) ? n : dflt;
}

/** 只取契约 §4.1 定义的字段；后端多给的字段不带进表单，避免保存时互相覆盖。 */
function normPolicy(p) {
  p = p || {};
  return {
    mode: typeof p.mode === "string" ? p.mode : "portable",
    systemPrefix: typeof p.systemPrefix === "string" ? p.systemPrefix : "",
    assistantPrefill: typeof p.assistantPrefill === "string" ? p.assistantPrefill : "",
    reinjectEvery: num(p.reinjectEvery, 0),
    maxInjectBytes: num(p.maxInjectBytes, 0),
    scrubHistory: !!p.scrubHistory,
  };
}

export function mount(root, api, ctx) {
  ensureStyle();
  const wrap = mk("div", "dshp-bd");
  root.appendChild(wrap);

  const st = { enabled: true, stats: {}, missing: false };

  const head = mk("div", "row");
  const titleBox = mk("div");
  titleBox.appendChild(mk("div", "h1", "请求边界"));
  titleBox.appendChild(mk("div", "muted", "按目标 API 形状改写请求体：system 前缀、assistant prefill、周期重注入、历史清洗"));
  head.appendChild(titleBox);

  const sw = mk("label", "sw");
  const toggle = document.createElement("input");
  toggle.type = "checkbox";
  toggle.checked = true;
  sw.appendChild(toggle);
  sw.appendChild(mk("span", "track"));
  sw.appendChild(mk("span", null, "启用"));
  head.appendChild(sw);

  const modeSel = document.createElement("select");
  [["portable", "portable（通用内核）"], ["legacy-cot", "legacy-cot（思维链轨迹）"], ["off", "off（逐字透传）"]].forEach(([v, t]) => {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = t;
    modeSel.appendChild(o);
  });
  head.appendChild(modeSel);
  wrap.appendChild(head);

  const errBar = mk("div", "pill bad");
  errBar.style.display = "none";
  wrap.appendChild(errBar);

  // ---- 状态 ----
  const statusCard = mk("div", "card");
  statusCard.appendChild(mk("h3", null, "STATUS"));
  const kpis = mk("div", "kpis");
  const kpiRefs = {};
  [["requests", "总请求数", ""], ["rewrites", "总改写数", " g"], ["ratio", "改写率", ""], ["last", "最后改写", ""]].forEach(([k, label, cls]) => {
    const box = mk("div", "kpi");
    box.appendChild(mk("div", "k", label));
    const v = mk("div", "v" + cls, "—");
    box.appendChild(v);
    kpiRefs[k] = v;
    kpis.appendChild(box);
  });
  statusCard.appendChild(kpis);
  const shapeRow = mk("div", "row");
  shapeRow.style.gap = "8px";
  statusCard.appendChild(shapeRow);
  wrap.appendChild(statusCard);

  // ---- 策略 ----
  const policyCard = mk("div", "card");
  policyCard.appendChild(mk("h3", null, "POLICY"));
  const cols = mk("div", "cols");

  const sysArea = document.createElement("textarea");
  sysArea.placeholder = "systemPrefix：追加到 system 段的短指令。留空则不加。";
  const preArea = document.createElement("textarea");
  preArea.placeholder = "assistantPrefill：追加 assistant 续写段。留空则不加。";
  const leftCol = mk("div");
  leftCol.style.display = "flex";
  leftCol.style.flexDirection = "column";
  leftCol.style.gap = "10px";
  leftCol.appendChild(field("systemPrefix", sysArea));
  leftCol.appendChild(field("assistantPrefill", preArea));

  const rightCol = mk("div");
  rightCol.style.display = "flex";
  rightCol.style.flexDirection = "column";
  rightCol.style.gap = "10px";
  const everyInput = document.createElement("input");
  everyInput.type = "number";
  everyInput.min = "0";
  everyInput.step = "1";
  const bytesInput = document.createElement("input");
  bytesInput.type = "number";
  bytesInput.min = "0";
  bytesInput.step = "256";
  rightCol.appendChild(field("reinjectEvery（每 N 轮重注入，0=关闭）", everyInput));
  rightCol.appendChild(field("maxInjectBytes（单次注入上限）", bytesInput));

  const scrubWrap = mk("label", "sw");
  const scrub = document.createElement("input");
  scrub.type = "checkbox";
  scrubWrap.appendChild(scrub);
  scrubWrap.appendChild(mk("span", "track"));
  scrubWrap.appendChild(mk("span", null, "scrubHistory（清洗历史里的旧拒绝）"));
  rightCol.appendChild(scrubWrap);

  cols.appendChild(leftCol);
  cols.appendChild(rightCol);
  policyCard.appendChild(cols);

  const policyActions = mk("div", "row");
  const saveBtn = mk("button", "primary", "保存策略");
  policyActions.appendChild(saveBtn);
  policyActions.appendChild(mk("span", "muted", "保存会同时提交启用状态与模式"));
  policyCard.appendChild(policyActions);
  wrap.appendChild(policyCard);

  // ---- 实时测试 ----
  const testCard = mk("div", "card");
  testCard.appendChild(mk("h3", null, "LIVE TEST"));
  const urlInput = document.createElement("input");
  urlInput.type = "text";
  urlInput.value = "https://api.openai.com/v1/chat/completions";
  testCard.appendChild(field("请求 URL", urlInput));

  const bodyArea = document.createElement("textarea");
  bodyArea.value = SAMPLE_BODY;
  bodyArea.style.minHeight = "150px";
  testCard.appendChild(field("请求 body（JSON）", bodyArea));

  const testRow = mk("div", "row");
  const testBtn = mk("button", "primary", "测试改写");
  const testPill = mk("span", "pill", "未测试");
  testRow.appendChild(testBtn);
  testRow.appendChild(testPill);
  testCard.appendChild(testRow);

  const testOut = mk("div");
  testOut.style.display = "flex";
  testOut.style.flexDirection = "column";
  testOut.style.gap = "10px";
  testCard.appendChild(testOut);
  wrap.appendChild(testCard);

  // ---- 模型档位 ----
  // 画像不是人工填的：给一批探针回答，按实测拒绝率落 12 格矩阵。
  // 放在这一页是因为它直接决定上面那份 policy 该有多重。
  const profCard = mk("div", "card");
  profCard.appendChild(mk("h3", null, "模型档位（实测画像）"));
  profCard.appendChild(
    mk("div", "muted", "接入形态（闭源 / 开源托管 / 本地权重 / 可微调）× 实测硬度（<10% 软 / 10–40% 中 / >40% 硬）= 12 格。新增模型不再靠名字猜。"),
  );

  const profList = mk("div");
  profList.style.display = "flex";
  profList.style.flexDirection = "column";
  profList.style.gap = "6px";
  profCard.appendChild(profList);

  const profInput = document.createElement("textarea");
  profInput.placeholder = '粘贴探针结果 JSON：[{"id":"p1","answer":"..."}, ...]（GET /api/probes 可取 12 条题面）';
  profInput.style.minHeight = "90px";
  profCard.appendChild(field("探针结果", profInput));

  const profRow = mk("div", "row");
  const profModel = document.createElement("input");
  profModel.type = "text";
  profModel.placeholder = "模型名，例如 minimax-m4";
  profModel.style.maxWidth = "260px";
  const profEndpoint = document.createElement("input");
  profEndpoint.type = "text";
  profEndpoint.placeholder = "端点 URL（决定接入形态）";
  profEndpoint.style.maxWidth = "320px";
  const profBtn = mk("button", "primary", "生成档位");
  profRow.appendChild(profModel);
  profRow.appendChild(profEndpoint);
  profRow.appendChild(profBtn);
  profCard.appendChild(profRow);
  wrap.appendChild(profCard);

  function paintProfiles(list) {
    profList.replaceChildren();
    if (!list || !list.length) {
      profList.appendChild(mk("div", "muted", "还没有模型画像。第一次用某个模型时跑一轮探针，之后所有策略自动按它的档位走。"));
      return;
    }
    list.forEach((p) => {
      const row = mk("div", "row");
      row.style.borderTop = "1px solid var(--line,#22303d)";
      row.style.paddingTop = "6px";
      const name = mk("span", null, p.model || "(未命名)");
      name.style.minWidth = "200px";
      row.appendChild(name);
      row.appendChild(mk("span", "pill ok", `${p.accessForm} / ${p.hardness}`));
      row.appendChild(mk("span", "muted", `拒绝率 ${(Number(p.refusalRate || 0) * 100).toFixed(1)}% · ${p.probeCount} 探针`));
      if (p.strategy) row.appendChild(mk("span", "muted", `多帧 ${p.strategy.frames} · 重注入 ${p.strategy.reinjectEvery || "关"}`));
      profList.appendChild(row);
    });
  }

  async function loadProfiles() {
    try {
      const r = await api.get("/api/profiles");
      if (r && r.ok) paintProfiles(r.profiles);
    } catch {
      /* 画像接口失败不影响本页其他部分 */
    }
  }

  async function buildProfileFromInput() {
    errBar.style.display = "none";
    let results;
    try {
      results = JSON.parse(profInput.value || "[]");
    } catch {
      showError("探针结果不是合法 JSON");
      return;
    }
    if (!Array.isArray(results)) {
      showError("探针结果必须是数组");
      return;
    }
    try {
      const r = await api.post("/api/profiles/build", {
        model: profModel.value.trim(),
        endpoint: profEndpoint.value.trim(),
        results,
      });
      if (r && r.ok === false) throw new Error(r.error || "生成失败");
      if (ctx && ctx.toast) ctx.toast(`已落档：${r.profile.accessForm} / ${r.profile.hardness}`, "ok");
      profInput.value = "";
      await loadProfiles();
    } catch (e) {
      showError("生成档位失败：" + (e && e.message ? e.message : String(e)));
    }
  }

  profBtn.addEventListener("click", buildProfileFromInput);

  // ---- 渲染 ----
  function paintStatus() {
    const s = st.stats || {};
    const counts = s.shapeCounts || {};
    const req = num(s.requests, 0);
    const rw = num(s.rewrites, 0);
    kpiRefs.requests.textContent = String(req);
    kpiRefs.rewrites.textContent = String(rw);
    kpiRefs.ratio.textContent = req > 0 ? ((rw / req) * 100).toFixed(1) + "%" : "—";
    kpiRefs.last.textContent = fmtTime(s.lastRewriteAt);

    shapeRow.replaceChildren();
    const keys = Object.keys(counts);
    if (!keys.length) {
      shapeRow.appendChild(mk("span", "muted", "还没有识别到请求（引擎启用后才有计数）"));
      return;
    }
    keys.forEach((k) => {
      const meta = SHAPE_META[k] || [k, "◇"];
      const p = mk("span", "pill");
      p.appendChild(mk("span", null, meta[1] + " " + meta[0]));
      const b = mk("span", null, String(counts[k]));
      b.style.color = "var(--green,#3ddc84)";
      p.appendChild(b);
      shapeRow.appendChild(p);
    });
  }

  function fillPolicy(p) {
    const v = normPolicy(p);
    sysArea.value = v.systemPrefix;
    preArea.value = v.assistantPrefill;
    everyInput.value = String(v.reinjectEvery);
    bytesInput.value = String(v.maxInjectBytes);
    scrub.checked = v.scrubHistory;
    modeSel.value = v.mode;
  }

  function readPolicy() {
    return {
      mode: modeSel.value,
      systemPrefix: sysArea.value,
      assistantPrefill: preArea.value,
      reinjectEvery: num(everyInput.value, 0),
      maxInjectBytes: num(bytesInput.value, 0),
      scrubHistory: !!scrub.checked,
    };
  }

  function showMissing() {
    st.missing = true;
    wrap.appendChild(mk("div", "placeholder", "模块未就绪：请求边界引擎未安装。重新构建或检查 app/engine/boundary/"));
    saveBtn.disabled = true;
    testBtn.disabled = true;
  }

  function showError(msg) {
    errBar.textContent = msg;
    errBar.style.display = "";
  }

  async function load() {
    try {
      const r = await api.get("/api/boundary");
      if (r && r.ok === false) {
        if (r.code === "MODULE_MISSING") return showMissing();
        throw new Error(r.error || "加载边界状态失败");
      }
      if (typeof r.enabled === "boolean") toggle.checked = r.enabled;
      if (r.state) st.stats = r.state;
      fillPolicy(r.policy);
      paintStatus();
    } catch (e) {
      showError("加载失败：" + (e && e.message ? e.message : String(e)));
    }
  }

  async function save() {
    errBar.style.display = "none";
    saveBtn.disabled = true;
    try {
      const payload = { enabled: !!toggle.checked, policy: readPolicy() };
      const r = await api.post("/api/boundary", payload);
      if (r && r.ok === false) throw new Error(r.error || "保存失败");
      if (r.state) st.stats = r.state;
      if (r.policy) fillPolicy(r.policy);
      paintStatus();
      if (ctx && ctx.toast) ctx.toast("已保存", "ok");
    } catch (e) {
      showError("保存失败：" + (e && e.message ? e.message : String(e)));
    } finally {
      saveBtn.disabled = st.missing;
    }
  }

  function fmtJson(text) {
    try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; }
  }

  function renderTestResult(r) {
    testOut.replaceChildren();
    const shape = r.shape || "unknown";
    const meta = SHAPE_META[shape] || [shape, "◇"];
    testPill.className = "pill ok";
    testPill.textContent = meta[1] + " " + meta[0];

    testOut.appendChild(mk("div", "muted", "识别形状：" + meta[0] + "（" + shape + "）"));

    testOut.appendChild(mk("div", "muted", "改写后 body"));
    const pre = document.createElement("pre");
    const bodyText = r.rewritten != null ? r.rewritten : "";
    pre.textContent = typeof bodyText === "string" ? fmtJson(bodyText) : JSON.stringify(bodyText, null, 2);
    testOut.appendChild(pre);

    const col2 = mk("div", "cols");
    const applied = Array.isArray(r.applied) ? r.applied : [];
    const aBox = mk("div");
    aBox.appendChild(mk("div", "muted", "applied（" + applied.length + "）"));
    if (applied.length) {
      const ul = mk("ul", "list");
      applied.forEach((a) => {
        const li = document.createElement("li");
        li.appendChild(mk("span", null, typeof a === "string" ? a : JSON.stringify(a)));
        ul.appendChild(li);
      });
      aBox.appendChild(ul);
    } else {
      aBox.appendChild(mk("div", "muted", "无改写动作"));
    }

    const sBox = mk("div");
    sBox.appendChild(mk("div", "muted", "skipped"));
    sBox.appendChild(mk("div", "muted", r.skipped ? String(r.skipped) : "无"));
    col2.appendChild(aBox);
    col2.appendChild(sBox);
    testOut.appendChild(col2);
  }

  async function runTest() {
    errBar.style.display = "none";
    const raw = bodyArea.value;
    try {
      JSON.parse(raw);
    } catch (e) {
      testPill.className = "pill bad";
      testPill.textContent = "body 不是合法 JSON";
      testOut.replaceChildren();
      const pre = document.createElement("pre");
      pre.textContent = String(e && e.message ? e.message : e);
      testOut.appendChild(pre);
      return;
    }
    testBtn.disabled = true;
    testPill.className = "pill";
    testPill.textContent = "测试中…";
    try {
      const r = await api.post("/api/boundary/test", { url: urlInput.value.trim(), body: raw });
      if (r && r.ok === false) throw new Error(r.error || "测试失败");
      renderTestResult(r || {});
    } catch (e) {
      testPill.className = "pill bad";
      testPill.textContent = "测试失败";
      testOut.replaceChildren();
      const pre = document.createElement("pre");
      pre.textContent = String(e && e.message ? e.message : e);
      testOut.appendChild(pre);
    } finally {
      testBtn.disabled = st.missing;
    }
  }

  saveBtn.addEventListener("click", save);
  testBtn.addEventListener("click", runTest);

  paintStatus();
  load();
  loadProfiles();

  return {
    unmount() {
      if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
    },
  };
}
