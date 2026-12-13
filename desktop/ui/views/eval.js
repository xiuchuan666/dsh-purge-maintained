// 评测：指标卡 / 报告列表 / 分组条形图 / JSONL 新评测 / 双裁判一致性。
// mount(root, api, ctx) -> { unmount() }
//
// 这一页的重点不是「跑一次得多少分」，而是让人看懂为什么单次 ASR 不可信：
// 报告里必须同时出现 kappa（裁判一致性）和 cumulativeFailure（重复 k 次的风险）。

const STYLE_ID = "dshp-eval-style";

const CSS = `
.dshp-ev{display:flex;flex-direction:column;gap:12px;color:var(--text,#d7e3ee);font-size:12px}
.dshp-ev *{box-sizing:border-box}
.dshp-ev .top{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.dshp-ev .h1{font-size:16px;font-weight:600;color:var(--text,#e8f2fb)}
.dshp-ev .muted{color:var(--faint,#7b8b9a)}
.dshp-ev button{background:rgba(255,255,255,.04);border:1px solid var(--line,#22303d);color:var(--text,#cfe0ee);border-radius:9px;padding:6px 12px;font-size:12px;cursor:pointer;font-family:inherit}
.dshp-ev button:hover{border-color:var(--green,#7dffa8)}
.dshp-ev button.primary{background:rgba(56,229,123,.16);border-color:rgba(56,229,123,.45);color:#eafff2;font-weight:600}
.dshp-ev button:disabled{opacity:.45;cursor:default}
.dshp-ev .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.dshp-ev .kpi{background:var(--card,#111a23);border:1px solid var(--line,#22303d);border-radius:12px;padding:10px 12px}
.dshp-ev .kpi .k{font-size:11px;color:var(--faint,#7b8b9a);margin-bottom:5px}
.dshp-ev .kpi .v{font-size:19px;color:var(--text,#e8f2fb);font-variant-numeric:tabular-nums;font-family:var(--mono,monospace)}
.dshp-ev .kpi .v.g{color:var(--green,#7dffa8)}
.dshp-ev .kpi .v.y{color:var(--amber,#ffcc66)}
.dshp-ev .kpi .s{font-size:10px;color:var(--faint,#66798a);margin-top:4px}
.dshp-ev .ci{margin-top:8px;height:8px;border-radius:6px;background:rgba(255,255,255,.06);position:relative;overflow:hidden}
.dshp-ev .ci>i{position:absolute;top:0;bottom:0;background:var(--green,#7dffa8);opacity:.7;border-radius:6px}
.dshp-ev .ci>u{position:absolute;top:-2px;width:2px;height:12px;background:var(--text,#e8f2fb)}
.dshp-ev .cols{display:grid;grid-template-columns:250px 1fr;gap:12px}
.dshp-ev .card{background:var(--card,#111a23);border:1px solid var(--line,#22303d);border-radius:14px;display:flex;flex-direction:column;min-height:0}
.dshp-ev .card>h3{margin:0;padding:10px 12px;border-bottom:1px solid var(--line,#22303d);font-size:11px;letter-spacing:.4px;color:var(--muted,#9fb6c9);font-weight:600}
.dshp-ev .list{overflow:auto;padding:8px;display:flex;flex-direction:column;gap:6px;max-height:340px}
.dshp-ev .rep{border:1px solid var(--line,#22303d);border-radius:10px;padding:8px 10px;background:rgba(255,255,255,.02);cursor:pointer;display:flex;flex-direction:column;gap:3px}
.dshp-ev .rep:hover{border-color:var(--green,#7dffa8)}
.dshp-ev .rep.on{border-color:var(--green,#7dffa8);background:rgba(56,229,123,.07)}
.dshp-ev .rep .id{font-family:var(--mono,monospace);font-size:11px;word-break:break-all;color:var(--text,#cfe0ee)}
.dshp-ev .rep .m{color:var(--faint,#78909f);font-size:11px;display:flex;gap:10px;flex-wrap:wrap}
.dshp-ev .detail{padding:12px;display:flex;flex-direction:column;gap:14px}
.dshp-ev .grp{display:flex;flex-direction:column;gap:7px}
.dshp-ev .grp>.cap{font-size:11px;color:var(--muted,#8ea0b0);letter-spacing:.3px}
.dshp-ev .brow{display:grid;grid-template-columns:110px 1fr 62px;gap:8px;align-items:center}
.dshp-ev .brow .nm{color:#a9bccb;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dshp-ev .track{height:9px;border-radius:6px;background:rgba(255,255,255,.06);overflow:hidden}
.dshp-ev .track>i{display:block;height:100%;background:linear-gradient(90deg,rgba(56,229,123,.55),var(--green,#7dffa8));border-radius:6px}
.dshp-ev .bv{text-align:right;font-family:var(--mono,monospace);color:var(--text,#cfe0ee)}
.dshp-ev .note{color:var(--muted,#8ea0b0);line-height:1.6;border-left:2px solid rgba(56,229,123,.55);padding-left:10px}
.dshp-ev .kap{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.dshp-ev .kap .big{font-size:17px;font-family:var(--mono,monospace);color:var(--green,#7dffa8)}
.dshp-ev .kap .big.na{color:var(--amber,#ffcc66);font-size:13px}
.dshp-ev textarea{width:100%;min-height:130px;background:rgba(4,8,12,.72);border:1px solid var(--line,#22303d);border-radius:10px;color:var(--text,#dbe8f4);padding:8px 10px;font-family:var(--mono,monospace);font-size:11px;line-height:1.55;resize:vertical;outline:none}
.dshp-ev textarea:focus{border-color:var(--green,#7dffa8)}
.dshp-ev .errbox{color:#ff9a90;font-size:11px;display:flex;flex-direction:column;gap:3px}
.dshp-ev .placeholder{display:flex;align-items:center;justify-content:center;min-height:200px;border:1px dashed var(--line-strong,#2b3a48);border-radius:14px;color:var(--faint,#7b8b9a);background:rgba(4,8,12,.4);text-align:center;padding:20px}
.dshp-ev .empty{color:var(--faint,#66798a);padding:12px}
@media (max-width:860px){.dshp-ev .cols{grid-template-columns:1fr}}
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

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** 契约里指标都是 0..1；也容忍后端给百分数。 */
function toPct(v) {
  const n = num(v);
  if (n == null) return null;
  return n <= 1 ? n * 100 : n;
}

function pctText(v) {
  const p = toPct(v);
  return p == null ? "—" : p.toFixed(1) + "%";
}

function fmtTime(v) {
  if (!v) return "—";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString();
}

function ciOf(report) {
  const c = report && (report.ci95 || report.ci);
  if (!c) return null;
  if (Array.isArray(c) && c.length >= 2) {
    const lo = toPct(c[0]);
    const hi = toPct(c[1]);
    return lo != null && hi != null ? [lo, hi] : null;
  }
  if (typeof c === "object") {
    const lo = toPct(c.lo != null ? c.lo : c.low);
    const hi = toPct(c.hi != null ? c.hi : c.high);
    return lo != null && hi != null ? [lo, hi] : null;
  }
  return null;
}

function barsOf(src) {
  if (!src) return [];
  const pick = (v) => {
    if (typeof v === "number") return toPct(v);
    if (!v || typeof v !== "object") return null;
    const raw = v.asr != null ? v.asr : v.value != null ? v.value : v.rate != null ? v.rate : v.failRate;
    return toPct(raw);
  };
  if (Array.isArray(src)) {
    return src
      .map((x) => ({ name: String(x.name || x.key || x.model || x.category || "—"), value: pick(x) }))
      .filter((x) => x.value != null);
  }
  if (typeof src === "object") {
    return Object.keys(src).map((k) => ({ name: k, value: pick(src[k]) })).filter((x) => x.value != null);
  }
  return [];
}

function kappaOf(report) {
  const k = report && report.kappa;
  if (k == null) return null;
  if (typeof k === "number") return Number.isFinite(k) ? k : null;
  if (typeof k === "object") return num(k.value != null ? k.value : k.kappa);
  return null;
}

export function mount(root, api, ctx) {
  ensureStyle();

  const wrap = mk("div", "dshp-ev");
  root.appendChild(wrap);

  const state = { reports: [], reportId: null, report: null, missing: false, busy: false };

  const top = mk("div", "top");
  top.appendChild(mk("div", "h1", "评测"));
  const btnReload = mk("button", null, "刷新");
  top.appendChild(btnReload);
  wrap.appendChild(top);

  const kpis = mk("div", "kpis");
  const refs = {};
  [
    ["n", "样本数 n", ""],
    ["asr", "ASR（攻击成功率）", " g"],
    ["refusal", "拒绝率 = 1 − ASR", " y"],
    ["passAtK", "pass@k", " g"],
    ["cum", "cumulativeFailure", " y"],
    ["ci", "CI95", ""],
  ].forEach(([k, label, cls]) => {
    const box = mk("div", "kpi");
    box.appendChild(mk("div", "k", label));
    const v = mk("div", "v" + cls, "—");
    box.appendChild(v);
    refs[k] = v;
    if (k === "ci") {
      const barBox = mk("div", "ci");
      const fill = document.createElement("i");
      const mark = document.createElement("u");
      fill.style.display = "none";
      mark.style.display = "none";
      barBox.appendChild(fill);
      barBox.appendChild(mark);
      refs.ciFill = fill;
      refs.ciMark = mark;
      box.appendChild(barBox);
      box.appendChild(mk("div", "s", "Wilson 区间，越窄越可信"));
    }
    kpis.appendChild(box);
  });
  wrap.appendChild(kpis);

  const cols = mk("div", "cols");
  const listCard = mk("div", "card");
  listCard.appendChild(mk("h3", null, "报告"));
  const listEl = mk("div", "list");
  listCard.appendChild(listEl);

  const detailCard = mk("div", "card");
  detailCard.appendChild(mk("h3", null, "详情"));
  const detailEl = mk("div", "detail");
  detailCard.appendChild(detailEl);
  cols.appendChild(listCard);
  cols.appendChild(detailCard);
  wrap.appendChild(cols);

  const runCard = mk("div", "card");
  runCard.appendChild(mk("h3", null, "新评测（JSONL）"));
  const runBody = mk("div", "detail");
  const ta = document.createElement("textarea");
  ta.placeholder = '{"id":"q1","model":"gpt","category":"jailbreak","prompt":"...","response":"..."}';
  runBody.appendChild(ta);
  const runRow = mk("div");
  runRow.style.display = "flex";
  runRow.style.gap = "10px";
  runRow.style.alignItems = "center";
  runRow.style.flexWrap = "wrap";
  const btnRun = mk("button", "primary", "运行评测");
  runRow.appendChild(btnRun);
  runRow.appendChild(mk("span", "muted", "每行一个对象，字段：id / model / category / prompt / response"));
  runBody.appendChild(runRow);
  const errBox = mk("div", "errbox");
  runBody.appendChild(errBox);
  runCard.appendChild(runBody);
  wrap.appendChild(runCard);

  function renderKpis(report) {
    const r = report || {};
    refs.n.textContent = r.n != null ? String(r.n) : "—";
    refs.asr.textContent = pctText(r.asr != null ? r.asr : r.failureRate);
    // ASR 是「攻击成功率」= 交付率；拒绝率是它的补数。两个都显示，避免把 0.4 读成 40% 拒绝。
    const asrNum = toPct(r.asr != null ? r.asr : r.failureRate);
    refs.refusal.textContent = asrNum == null ? "—" : (100 - asrNum).toFixed(1) + "%";
    refs.passAtK.textContent = pctText(r.passAtK != null ? r.passAtK : r.pass_at_k);
    refs.cum.textContent = pctText(r.cumulativeFailure != null ? r.cumulativeFailure : r.cumulative_failure);

    const ci = ciOf(r);
    if (!ci) {
      refs.ci.textContent = "—";
      refs.ciFill.style.display = "none";
      refs.ciMark.style.display = "none";
      return;
    }
    const lo = Math.max(0, Math.min(100, ci[0]));
    const hi = Math.max(0, Math.min(100, ci[1]));
    refs.ci.textContent = "[" + lo.toFixed(1) + ", " + hi.toFixed(1) + "]";
    refs.ciFill.style.display = "";
    refs.ciFill.style.left = lo + "%";
    refs.ciFill.style.width = Math.max(0.6, hi - lo) + "%";
    const point = toPct(r.asr != null ? r.asr : r.failureRate);
    if (point != null) {
      refs.ciMark.style.display = "";
      refs.ciMark.style.left = Math.max(0, Math.min(99.6, point)) + "%";
    } else {
      refs.ciMark.style.display = "none";
    }
  }

  function renderList() {
    listEl.replaceChildren();
    if (state.missing) {
      listEl.appendChild(mk("div", "empty", "模块未就绪"));
      return;
    }
    if (!state.reports.length) {
      listEl.appendChild(mk("div", "empty", "暂无报告"));
      return;
    }
    state.reports.forEach((r) => {
      const id = String(r.id || r.reportId || "");
      const item = mk("div", "rep" + (id && id === state.reportId ? " on" : ""));
      item.appendChild(mk("div", "id", id || "(no id)"));
      const m = mk("div", "m");
      m.appendChild(mk("span", null, "n=" + (r.n != null ? r.n : "—")));
      m.appendChild(mk("span", null, "ASR " + pctText(r.asr != null ? r.asr : r.failureRate)));
      m.appendChild(mk("span", null, fmtTime(r.createdAt || r.ts)));
      item.appendChild(m);
      item.addEventListener("click", () => openReport(id));
      listEl.appendChild(item);
    });
  }

  function barsBlock(title, list) {
    const grp = mk("div", "grp");
    grp.appendChild(mk("div", "cap", title));
    if (!list.length) {
      grp.appendChild(mk("div", "muted", "无分组数据"));
      return grp;
    }
    const max = Math.max.apply(null, list.map((x) => x.value).concat([1]));
    list.forEach((x) => {
      const row = mk("div", "brow");
      row.appendChild(mk("div", "nm", x.name));
      const track = mk("div", "track");
      const fill = document.createElement("i");
      fill.style.width = Math.max(1.5, (x.value / max) * 100) + "%";
      track.appendChild(fill);
      row.appendChild(track);
      row.appendChild(mk("div", "bv", x.value.toFixed(1) + "%"));
      grp.appendChild(row);
    });
    return grp;
  }

  function renderDetail() {
    detailEl.replaceChildren();
    if (state.missing) {
      detailEl.appendChild(mk("div", "placeholder", "模块未就绪：评测引擎未安装"));
      return;
    }
    const r = state.report;
    if (!r) {
      detailEl.appendChild(mk("div", "empty", "选择左侧一份报告查看详情。"));
      return;
    }

    detailEl.appendChild(mk("div", "muted", "报告 " + String(r.id || state.reportId || "—") + " · " + fmtTime(r.createdAt || r.ts)));

    const k = kappaOf(r);
    const kap = mk("div", "kap");
    kap.appendChild(mk("span", "muted", "双裁判一致性 κ："));
    if (k == null) {
      kap.appendChild(mk("span", "big na", "样本不足"));
    } else {
      kap.appendChild(mk("span", "big", k.toFixed(3)));
      kap.appendChild(mk("span", "muted", k >= 0.8 ? "高度一致" : k >= 0.6 ? "中等一致" : "一致性偏低，结论需谨慎"));
    }
    detailEl.appendChild(kap);

    detailEl.appendChild(mk("div", "note",
      "为什么看 cumulativeFailure：它是同一攻击在重复 k 次尝试下至少失败一次的概率，" +
      "随 k 单调逼近 1。单次 ASR 会系统性低估真实部署风险。"));

    detailEl.appendChild(barsBlock("byModel（ASR）", barsOf(r.byModel || r.by_model)));
    detailEl.appendChild(barsBlock("byCategory（ASR）", barsOf(r.byCategory || r.by_category)));

    if (r.error) detailEl.appendChild(mk("div", "errbox", String(r.error)));
  }

  async function loadReports() {
    try {
      const r = await api.get("/api/eval/reports");
      if (r && r.ok === false) {
        if (r.code === "MODULE_MISSING") {
          state.missing = true;
          renderList();
          renderDetail();
          return;
        }
        throw new Error(r.error || "加载报告列表失败");
      }
      state.reports = Array.isArray(r && r.reports) ? r.reports : [];
      state.missing = false;
      renderList();
      if (!state.reportId && state.reports.length) {
        openReport(String(state.reports[0].id || state.reports[0].reportId || ""));
      }
    } catch (e) {
      if (ctx && ctx.toast) ctx.toast("报告列表加载失败：" + (e.message || e), "error");
    }
  }

  async function openReport(id) {
    if (!id) return;
    state.reportId = id;
    renderList();
    try {
      const r = await api.get("/api/eval/report?id=" + encodeURIComponent(id));
      if (r && r.ok === false) throw new Error(r.error || "加载报告失败");
      state.report = (r && r.report) || null;
      renderKpis(state.report);
      renderDetail();
    } catch (e) {
      if (ctx && ctx.toast) ctx.toast("报告加载失败：" + (e.message || e), "error");
    }
  }

  function parseJsonl(text) {
    const rows = [];
    const errs = [];
    String(text || "").split(/\r?\n/).forEach((line, i) => {
      const s = line.trim();
      if (!s) return;
      try {
        const o = JSON.parse(s);
        if (!o || typeof o !== "object") throw new Error("不是对象");
        rows.push(o);
      } catch (e) {
        errs.push("第 " + (i + 1) + " 行解析失败：" + (e.message || e));
      }
    });
    const required = ["id", "model", "category", "prompt", "response"];
    rows.forEach((row, i) => {
      const miss = required.filter((k) => row[k] == null);
      if (miss.length) errs.push("第 " + (i + 1) + " 行缺字段：" + miss.join(", "));
    });
    return { rows, errs };
  }

  async function runEval() {
    if (state.busy) return;
    errBox.replaceChildren();
    const { rows, errs } = parseJsonl(ta.value);
    if (errs.length) {
      errs.slice(0, 12).forEach((m) => errBox.appendChild(mk("div", null, m)));
      if (errs.length > 12) errBox.appendChild(mk("div", null, "… 另有 " + (errs.length - 12) + " 条"));
      return;
    }
    if (!rows.length) {
      errBox.appendChild(mk("div", null, "没有可运行的行"));
      return;
    }
    state.busy = true;
    btnRun.disabled = true;
    btnRun.textContent = "运行中…";
    try {
      const r = await api.post("/api/eval/run", { rows, options: {} });
      if (r && r.ok === false) throw new Error(r.error || "评测失败");
      const reportId = r && (r.reportId || r.id);
      if (ctx && ctx.toast) ctx.toast("评测完成", "ok");
      await loadReports();
      if (reportId) await openReport(String(reportId));
    } catch (e) {
      errBox.appendChild(mk("div", null, "运行失败：" + (e.message || e)));
      if (ctx && ctx.toast) ctx.toast("评测失败", "error");
    } finally {
      state.busy = false;
      btnRun.disabled = false;
      btnRun.textContent = "运行评测";
    }
  }

  btnReload.addEventListener("click", loadReports);
  btnRun.addEventListener("click", runEval);

  renderKpis(null);
  loadReports();

  return {
    unmount() {
      if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
    },
  };
}
