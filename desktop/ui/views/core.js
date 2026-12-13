/* 核心视图：概览 / 补丁明细 / 提示词 / 运行日志 / 关于。
 *
 * v1 是单文件 app.js 里一把梭，这里按契约拆成「纯函数算视图模型 + 一段渲染」：
 * 纯函数不碰 DOM，测试可以直接喂假 status 断言文案，不用起浏览器。
 * 本文件不 import 其他视图（契约 §5），共享工具从 ../shared/ 取。
 */
import { h, clear, setText, setClass, appendLogLine, formatDuration, formatTime, byteLength } from "../shared/dom.js";
import { renderCapabilityBadges } from "../shared/capabilities.js";

/* ------------------------------------------------------------------ 常量 */

const SUBTABS = Object.freeze([
  { id: "overview", label: "概览" },
  { id: "patches", label: "补丁明细" },
  { id: "prompt", label: "提示词" },
  { id: "logs", label: "运行日志" },
  { id: "about", label: "关于" },
]);

const FILTERS = Object.freeze([
  { id: "all", label: "全部" },
  { id: "pending", label: "待应用" },
  { id: "applied", label: "已应用" },
  { id: "issue", label: "异常" },
]);

const PENDING_STATES = new Set(["pending", "drifted", "unmatched"]);
const APPLIED_STATES = new Set(["applied", "already"]);
const ISSUE_STATES = new Set(["failed", "pattern_not_found", "read_error", "missing_file", "drifted"]);

const LOG_TAIL = 300;

/* ------------------------------------------------------- 纯函数：视图模型 */

/** 概览大标题：漂移优先于「全部已应用」，否则用户会以为一切正常。 */
export function heroHeadline(status) {
  const s = status || {};
  const host = s.host || {};
  const counts = s.counts || {};
  if (!host.found) {
    return {
      title: "未检测到 DSH 安装",
      sub: "请确认已安装 DeepSeek Harness 桌面版，或先启动一次 DSH 让它完成初始化。",
    };
  }
  let title = "准备就绪";
  if (Number(counts.drifted) > 0) title = "有补丁需要更新";
  else if (Number(counts.pending) === 0 && Number(counts.total) > 0) title = "全部补丁已应用";
  return {
    title,
    sub: `已定位宿主：${host.aiBase || host.desktopInstall || "—"}`,
  };
}

/** 进度环：ready/total 的百分比，外加环颜色语义（还有待应用就绿，全好就青）。 */
export function gaugeModel(status) {
  const counts = (status && status.counts) || {};
  const percent = Math.max(0, Math.min(100, Number(counts.percent) || 0));
  const ready = Number(counts.ready) || 0;
  const total = Number(counts.total) || 0;
  return {
    percent,
    caption: `${ready} / ${total} 就绪`,
    stroke: Number(counts.pending) > 0 ? "var(--green)" : "var(--cyan)",
    dashArray: 2 * Math.PI * 76,
  };
}

/** 四张统计卡：文案与脚注在 v1 里散落在 renderStatus，这里集中成数据。 */
export function statCards(status) {
  const s = status || {};
  const host = s.host || {};
  const counts = s.counts || {};
  const prompt = s.prompt || {};
  const source = prompt.source || "";
  return [
    {
      id: "patches",
      label: "补丁进度",
      value: `${Number(counts.applied) || 0} / ${Number(counts.total) || 0}`,
      foot: Number(counts.pending) > 0 ? `${Number(counts.pending)} 条待应用` : "没有待应用补丁",
    },
    {
      id: "host",
      label: "宿主版本",
      value: host.version || "未检测",
      foot: host.supported === false ? `需要插件 ${host.target || "?"}` : "DeepSeek Harness",
    },
    {
      id: "surface",
      label: "当前表面",
      value: String(s.app && s.app.surface ? s.app.surface : "—").toUpperCase(),
      foot: host.asarSealed ? "app.asar 仍密封，应用时自动解开" : "补丁写入已解封目录",
    },
    {
      id: "prompt",
      label: "提示词",
      value: source === "prompt" ? "自定义" : source === "default" ? "内置默认" : "—",
      foot: prompt.path || "prompt-inject.md",
    },
  ];
}

/** 环境检查五行。tone 决定 dd 的颜色（ok / warn / bad），null 表示不着色。 */
export function envRows(status) {
  const s = status || {};
  const host = s.host || {};
  const prompt = s.prompt || {};
  return [
    { key: "home", label: "DSH_HOME", value: host.dshHome || "—", tone: null },
    { key: "aiBase", label: "插件根", value: host.aiBase || "—", tone: host.found ? "ok" : "bad" },
    { key: "desktop", label: "桌面安装", value: host.desktopInstall || host.desktopExe || "—", tone: host.desktopInstall ? "ok" : "warn" },
    { key: "prompt", label: "注入文件", value: prompt.path || "—", tone: null },
    { key: "backup", label: "备份", value: s.backup ? "有，可还原" : "暂无备份", tone: s.backup ? "ok" : "warn" },
  ];
}

/** 启动器与完整性五行。integrity 缺失时显示「未执行」而不是假装正常。 */
export function integrityRows(status) {
  const s = status || {};
  const shim = s.shim || {};
  const integrity = (s.integrity && s.integrity.hostIntegrity) || null;
  const slot = s.integrity ? s.integrity.slotLength : null;
  return {
    chip: integrity && integrity.ok ? { text: "体检正常", tone: "ok" } : { text: "体检有缺口", tone: "warn" },
    rows: [
      { key: "shimDir", label: "shim 目录", value: shim.dir || "未定位", tone: shim.dir ? null : "warn" },
      { key: "shimFiles", label: "dsh / ps1 / cmd", value: `dsh=${shim.bin || "-"}  ps1=${shim.ps1 || "-"}  cmd=${shim.cmd || "-"}`, tone: null },
      {
        key: "integrity",
        label: "宿主体检",
        value: integrity
          ? (integrity.ok ? "正常" : `有缺口：${(integrity.problems || []).join("；") || "未说明"}`)
          : "未执行",
        tone: integrity && integrity.ok ? "ok" : "warn",
      },
      { key: "profile", label: "profile 版本", value: (s.integrity && s.integrity.profileVersion) || "—", tone: null },
      { key: "slot", label: "SLOT 长度", value: slot != null ? String(slot) : "—", tone: null },
    ],
  };
}

/** scope 芯片：桌面宿主 / 外部副本 / 未知。 */
export function scopeChip(status) {
  const scope = (status && status.host && status.host.aiBaseScope) || "none";
  const map = { desktop: "桌面宿主", foreign: "外部副本", none: "未定位" };
  return { text: map[scope] || scope, tone: scope === "desktop" ? "ok" : "warn" };
}

/** 补丁过滤器：v1 的四档语义逐条搬过来，改成集合判定更好读。 */
export function filterPatches(rows, filter) {
  const list = Array.isArray(rows) ? rows : [];
  if (!filter || filter === "all") return list.slice();
  const table = { pending: PENDING_STATES, applied: APPLIED_STATES, issue: ISSUE_STATES };
  const allowed = table[filter];
  if (!allowed) return list.slice();
  return list.filter((row) => allowed.has(row && row.status));
}

/** 提示词计数行：「N 字符 · M 字节 · 已修改/未修改」。 */
export function promptMetaText(text, loadedContent) {
  const value = String(text == null ? "" : text);
  const loaded = String(loadedContent == null ? "" : loadedContent);
  const dirty = value !== loaded;
  return `${value.length} 字符 · ${byteLength(value)} 字节${dirty ? " · 已修改" : " · 未修改"}`;
}

/** 最近任务：没有任务、进行中、失败、完成四种形态。 */
export function recentJobModel(job) {
  if (!job) return { empty: true, text: "还没有运行过任务" };
  const kindText = job.kind === "apply" ? "一键应用" : job.kind === "revert" ? "还原原版" : "重启 DSH";
  const statusText = job.active ? "进行中" : job.error ? "失败" : "完成";
  return {
    empty: false,
    pairs: [
      ["任务", kindText],
      ["状态", statusText],
      ["耗时", formatDuration(job.elapsedMs)],
      ["时间", formatTime(job.startedAt)],
    ],
    warn: Boolean(job.result && job.result.complete === false) ? "完成但有失败项，请查看日志" : "",
  };
}

/** 关于页字段。 */
export function aboutModel(status, meta) {
  const s = status || {};
  const app = s.app || {};
  const host = s.host || {};
  return [
    { label: "应用版本", value: app.version || (meta && meta.version) || "—" },
    { label: "插件版本", value: app.pluginVersion || "—" },
    { label: "目标宿主", value: `${host.version || "—"}${host.target ? " / plugin " + host.target : ""}` },
    { label: "数据目录", value: app.dataDir || (meta && meta.dataDir) || "—" },
  ];
}

/* ------------------------------------------------------------ mount 主体 */

export function mount(root, api, ctx) {
  // 同一个 core.js 会被挂两次：一次作为「概览」视图，一次作为「关于」视图（见 app.js 的映射）。
  // 两个 section 同时在 DOM 里，所以内部 id 必须带视图后缀，否则出现重复 id，
  // getElementById 会命中错误的那一份。核心视图保持 v1 原 id（NS 为空）。
  const NS = root.dataset.view === "about" ? "-about" : "";
  const local = {
    sub: root.dataset.view === "about" ? "about" : "overview",
    filter: "all",
    promptText: "",
    promptLoaded: "",
    promptLoadedOnce: false,
    logLines: [],
    unsubscribe: null,
  };

  root.replaceChildren();
  const shell = h("div", { class: "core-view" });
  const subtabs = h("nav", { class: "tabs", id: "coreSubtabs" + NS });
  const body = h("div", { class: "core-body" });
  // 顶层「关于」只是 core 模块的第二处挂载：那里不该再出现一排子页导航，
  // 否则同一个页面里有两套导航，用户会以为进了两层。概览挂载保留完整五个子页。
  if (!NS) shell.append(subtabs);
  shell.append(body);
  root.append(shell);

  for (const tab of SUBTABS) {
    subtabs.appendChild(h("button", {
      class: "tab" + (tab.id === local.sub ? " is-active" : ""),
      type: "button",
      dataset: { subtab: tab.id },
      text: tab.label,
      onclick: () => switchSub(tab.id),
    }));
  }

  function switchSub(id) {
    local.sub = id;
    for (const el of subtabs.children) el.classList.toggle("is-active", el.dataset.subtab === id);
    renderBody();
    if (id === "prompt") loadPrompt(false);
    if (id === "logs") loadLogs();
  }

  function renderBody() {
    clear(body);
    const status = ctx.state.status || null;
    if (local.sub === "overview") body.append(renderOverview(status));
    else if (local.sub === "patches") body.append(renderPatchesPanel(status));
    else if (local.sub === "prompt") body.append(renderPromptPanel());
    else if (local.sub === "logs") body.append(renderLogsPanel());
    else if (local.sub === "about") body.append(renderAboutPanel(status));
  }

  /* -------------------------------------------------------- 概览 */

  function renderOverview(status) {
    const frag = document.createDocumentFragment();
    const caps = h("div", { class: "cap-strip", id: "capStrip" + NS });
    renderCapabilityBadges(caps, ctx.state.capabilities);
    frag.appendChild(caps);

    if (!status) {
      frag.appendChild(h("div", { class: "card panel-card" },
        h("div", { class: "empty-state", text: ctx.state.errors.status ? `状态读取失败：${ctx.state.errors.status}` : "正在读取本机状态…" })));
      return frag;
    }

    /* hero */
    const headline = heroHeadline(status);
    const gauge = gaugeModel(status);
    const gaugeFill = h("circle", { class: "gauge-fill", cx: "90", cy: "90", r: "76" });
    gaugeFill.style.strokeDasharray = String(gauge.dashArray);
    gaugeFill.style.strokeDashoffset = String(gauge.dashArray * (1 - gauge.percent / 100));
    gaugeFill.style.stroke = gauge.stroke;
    const hero = h("section", { class: "card hero" },
      h("div", { class: "hero-copy" },
        h("div", { class: "eyebrow", text: "ONE-CLICK PURGE" }),
        h("h1", { id: "heroTitle" + NS, text: headline.title }),
        h("p", { id: "heroSub" + NS, text: headline.sub }),
        h("div", { class: "hero-actions" },
          h("button", { id: "applyBtn" + NS, class: "btn btn-primary btn-xl", type: "button", onclick: onApply },
            h("span", { class: "bolt", text: "⚡" }),
            h("span", { text: "一键应用" })),
          h("button", { id: "revertBtn" + NS, class: "btn btn-secondary", type: "button", text: "还原原版", onclick: onRevert }),
          h("button", { id: "restartBtn" + NS, class: "btn btn-ghost", type: "button", text: "重启 DSH", onclick: onRestart }),
        ),
        h("div", { class: "hero-hint", id: "heroHint" + NS, text: "将自动定位宿主、写入提示词并应用全部补丁。" }),
      ),
      h("div", { class: "hero-gauge" },
        (() => {
          const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
          svg.setAttribute("class", "gauge");
          svg.setAttribute("viewBox", "0 0 180 180");
          svg.setAttribute("aria-hidden", "true");
          const track = document.createElementNS("http://www.w3.org/2000/svg", "circle");
          track.setAttribute("class", "gauge-track");
          track.setAttribute("cx", "90"); track.setAttribute("cy", "90"); track.setAttribute("r", "76");
          svg.append(track, gaugeFill);
          return svg;
        })(),
        h("div", { class: "gauge-label" },
          h("strong", { id: "gaugeValue" + NS, text: `${gauge.percent}%` }),
          h("span", { id: "gaugeCaption" + NS, text: gauge.caption })),
      ),
    );
    frag.appendChild(hero);

    /* 四张统计卡 */
    const stats = h("section", { class: "stats" });
    for (const card of statCards(status)) {
      stats.appendChild(h("div", { class: "stat card", dataset: { stat: card.id } },
        h("span", { class: "stat-label", text: card.label }),
        h("strong", { text: card.value }),
        h("span", { class: "stat-foot", text: card.foot })));
    }
    frag.appendChild(stats);

    /* 环境检查 + 启动器与完整性 */
    const scope = scopeChip(status);
    const integrity = integrityRows(status);
    const grid = h("div", { class: "panel-grid" },
      h("div", { class: "card panel-card" },
        h("div", { class: "card-head" },
          h("h2", { text: "环境检查" }),
          h("span", { class: "mini-chip " + scope.tone, text: scope.text })),
        kvList(envRows(status))),
      h("div", { class: "card panel-card" },
        h("div", { class: "card-head" },
          h("h2", { text: "启动器与完整性" }),
          h("span", { class: "mini-chip " + integrity.chip.tone, text: integrity.chip.text })),
        kvList(integrity.rows)),
    );
    frag.appendChild(grid);

    /* 最近任务 */
    const recent = recentJobModel(ctx.state.job);
    const recentBox = h("div", { class: recent.empty ? "recent-empty" : "recent-job" });
    if (recent.empty) {
      recentBox.textContent = recent.text;
    } else {
      for (const [label, value] of recent.pairs) {
        recentBox.appendChild(h("span", {}, document.createTextNode(label + "："), h("strong", { text: value })));
      }
      if (recent.warn) recentBox.appendChild(h("span", { style: "color: var(--amber)", text: recent.warn }));
    }
    frag.appendChild(h("div", { class: "card panel-card recent-card" },
      h("div", { class: "card-head" },
        h("h2", { text: "最近一次任务" }),
        h("button", { class: "link-btn", type: "button", text: "查看日志 →", onclick: () => switchSub("logs") })),
      recentBox));

    return frag;
  }

  function kvList(rows) {
    const dl = h("dl", { class: "kv" });
    for (const row of rows) {
      dl.appendChild(h("div", {},
        h("dt", { text: row.label }),
        h("dd", { class: row.tone ? row.tone : null, dataset: { field: row.key }, text: row.value })));
    }
    return dl;
  }

  /* ---------------------------------------------------- 补丁明细 */

  function renderPatchesPanel(status) {
    const rows = (status && status.patches) || [];
    const listBox = h("div", { class: "patch-list" });
    paintPatches(listBox, rows);

    const filterGroup = h("div", { class: "filter-group" });
    for (const item of FILTERS) {
      filterGroup.appendChild(h("button", {
        class: "filter" + (item.id === local.filter ? " is-active" : ""),
        type: "button",
        dataset: { filter: item.id },
        text: item.label,
        onclick: () => {
          local.filter = item.id;
          for (const el of filterGroup.children) el.classList.toggle("is-active", el.dataset.filter === item.id);
          paintPatches(listBox, rows);
        },
      }));
    }

    return h("div", { class: "card panel-card" },
      h("div", { class: "card-head" }, h("h2", { text: "补丁明细" }), filterGroup),
      listBox);
  }

  function paintPatches(listBox, rows) {
    const filtered = filterPatches(rows, local.filter);
    clear(listBox);
    if (!filtered.length) {
      listBox.appendChild(h("div", {
        class: "empty-state",
        text: rows.length ? "当前过滤条件下没有补丁" : "未检测到补丁状态",
      }));
      return;
    }
    for (const row of filtered) {
      const name = h("span", { class: "patch-name", text: row.name });
      if (row.ids && row.ids.length > 1) name.title = `${row.name}（合并 ${row.ids.join("/")}）`;
      listBox.appendChild(h("div", { class: "patch-row" },
        h("span", { class: "patch-id", text: "#" + row.id }),
        name,
        h("span", { class: "patch-layer", text: row.layer || "" }),
        h("span", { class: "patch-status " + row.status, text: row.statusLabel || row.status })));
    }
  }

  /* ------------------------------------------------------ 提示词 */

  function renderPromptPanel() {
    const area = h("textarea", {
      id: "promptText" + NS,
      class: "prompt-editor",
      spellcheck: "false",
      placeholder: "加载中…",
    });
    area.value = local.promptText;
    area.addEventListener("input", () => {
      local.promptText = area.value;
      setText(meta, promptMetaText(local.promptText, local.promptLoaded));
    });

    const meta = h("span", { id: "promptMeta" + NS, text: promptMetaText(local.promptText, local.promptLoaded) });
    const chip = h("span", { class: "mini-chip", id: "promptSourceChip" + NS, text: "—" });

    const panel = h("div", { class: "card panel-card" },
      h("div", { class: "card-head" },
        h("h2", { text: "提示词" }),
        h("div", { class: "inline-actions" },
          chip,
          h("button", {
            class: "btn btn-ghost btn-sm", type: "button", text: "重新载入",
            onclick: () => {
              if (local.promptText !== local.promptLoaded && !window.confirm("放弃未保存的修改并重新载入？")) return;
              loadPrompt(true).then(() => ctx.toast("已重新载入", "ok"));
            },
          }))),
      h("p", { class: "panel-desc" }, "这里对应 ", h("code", { text: "prompt-inject.md" }),
        "。点击「一键应用」时会把你编辑的内容写入宿主；留空则使用插件内置默认稿。"),
      area,
      h("div", { class: "prompt-foot" },
        meta,
        h("div", { class: "inline-actions" },
          h("button", { class: "btn btn-ghost btn-sm", type: "button", text: "恢复内置默认", onclick: onResetPrompt }),
          h("button", { class: "btn btn-secondary btn-sm", type: "button", text: "保存提示词", onclick: onSavePrompt }))),
    );

    if (!local.promptLoadedOnce) loadPrompt(false);
    return panel;
  }

  function loadPrompt(force) {
    if (local.promptLoadedOnce && !force) return Promise.resolve();
    return api.get("/api/prompt").then((data) => {
      local.promptLoadedOnce = true;
      local.promptLoaded = data.content || "";
      local.promptText = local.promptLoaded;
      const area = root.querySelector("#promptText" + NS);
      if (area) area.value = local.promptText;
      setText(root.querySelector("#promptMeta" + NS), promptMetaText(local.promptText, local.promptLoaded));
      setText(root.querySelector("#promptSourceChip" + NS), "来源：" + (data.source || "—"));
      return data;
    }).catch((error) => {
      setText(root.querySelector("#promptMeta" + NS), "加载失败：" + error.message);
    });
  }

  function onSavePrompt() {
    const content = local.promptText;
    api.post("/api/prompt", { content }).then((data) => {
      local.promptLoaded = content;
      setText(root.querySelector("#promptMeta" + NS), promptMetaText(local.promptText, local.promptLoaded));
      ctx.toast(`提示词已保存（${data.bytes} 字节）`, "ok");
      ctx.refresh({ force: true }).catch(() => {});
    }).catch((error) => ctx.toast("保存失败：" + error.message, "error"));
  }

  function onResetPrompt() {
    if (!window.confirm("恢复为插件内置默认提示词？当前编辑内容会被覆盖。")) return;
    api.post("/api/prompt/reset").then((data) => api.get("/api/prompt").then((ui) => {
      local.promptLoaded = ui.content || "";
      local.promptText = local.promptLoaded;
      const area = root.querySelector("#promptText" + NS);
      if (area) area.value = local.promptText;
      setText(root.querySelector("#promptMeta" + NS), promptMetaText(local.promptText, local.promptLoaded));
      ctx.toast(`已恢复内置默认提示词（${data.bytes} 字节）`, "ok");
    })).catch((error) => ctx.toast("恢复失败：" + error.message, "error"));
  }

  /* ---------------------------------------------------- 运行日志 */

  function renderLogsPanel() {
    const box = h("div", { class: "log-view", id: "serverLog" + NS });
    paintLogs(box);
    return h("div", { class: "card panel-card" },
      h("div", { class: "card-head" },
        h("h2", { text: "运行日志" }),
        h("div", { class: "inline-actions" },
          h("button", { class: "btn btn-ghost btn-sm", type: "button", text: "刷新", onclick: () => loadLogs(true) }),
          h("button", {
            class: "btn btn-ghost btn-sm", type: "button", text: "清空视图",
            onclick: () => {
              local.logLines = [];
              const target = root.querySelector("#serverLog" + NS);
              if (target) paintLogs(target);
            },
          }))),
      box);
  }

  function paintLogs(box) {
    clear(box);
    if (!local.logLines.length) {
      box.appendChild(h("div", { class: "empty-state", text: "暂无日志" }));
      return;
    }
    for (const line of local.logLines) appendLogLine(box, line);
    box.scrollTop = box.scrollHeight;
  }

  function loadLogs(force) {
    if (local.logLines.length && !force && local.sub !== "logs") return Promise.resolve();
    return api.get(`/api/logs?tail=${LOG_TAIL}`).then((data) => {
      local.logLines = Array.isArray(data.lines) ? data.lines : [];
      const box = root.querySelector("#serverLog" + NS);
      if (box) paintLogs(box);
      return data;
    }).catch(() => { /* 日志失败不打扰用户 */ });
  }

  /* -------------------------------------------------------- 关于 */

  function renderAboutPanel(status) {
    const grid = h("div", { class: "about-grid" });
    for (const row of aboutModel(status, ctx.state.meta)) {
      grid.appendChild(h("div", {}, h("span", { text: row.label }), h("strong", { text: row.value })));
    }
    const caps = h("div", { class: "cap-strip" });
    renderCapabilityBadges(caps, ctx.state.capabilities);
    return h("div", { class: "card panel-card about-card" },
      h("div", { class: "card-head" }, h("h2", { text: "关于 dsh-purge Desktop" })),
      h("p", {}, h("strong", { text: "dsh-purge" }),
        " 的独立桌面发行版：不打开 DSH、不进入插件市场，双击应用即可完成提示词与宿主补丁的一键应用。"),
      grid,
      h("p", { class: "panel-desc", text: "模块能力（来自 /api/meta）：" }),
      caps,
      h("p", { class: "muted", text: "所有修改都发生在本机 DSH 安装目录；应用前会自动写 .dshpurge.bak，可随时「还原原版」。" }));
  }

  /* --------------------------------------------------- 任务动作 */

  function onApply() {
    const body = {};
    if (local.promptLoadedOnce) body.prompt = local.promptText;
    ctx.startJob("apply", body);
  }

  function onRevert() {
    if (!window.confirm("还原所有已应用的补丁？会恢复 .dshpurge.bak 并移除启动器注入。")) return;
    ctx.startJob("revert", {});
  }

  function onRestart() {
    if (!window.confirm("现在重启 DeepSeek Harness？未保存的对话请先确认。")) return;
    ctx.startJob("restart", {});
  }

  /* ------------------------------------------------------- 订阅 */

  local.unsubscribe = ctx.subscribe(() => {
    // 只有概览依赖 status 的实时刷新；补丁页与提示词页保留用户当前编辑/过滤状态。
    if (local.sub === "overview" || local.sub === "about") renderBody();
    else if (local.sub === "patches") renderBody();
  });

  renderBody();
  if (local.sub === "prompt") loadPrompt(false);
  if (local.sub === "logs") loadLogs(true);

  return () => { if (local.unsubscribe) local.unsubscribe(); };
}
