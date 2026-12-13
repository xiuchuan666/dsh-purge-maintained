/**
 * eval 子系统装配（契约 §2.4）。
 *
 * 这一层只做四件事：把 deps 钉进闭包、抹平「模块级函数 (deps, sample, options)」
 * 与「实例方法 (sample, options)」的签名差异、把报告落到
 * `dataDir/eval-reports/<id>.json`、把落盘失败降级成 log 告警而不是让评测
 * 请求失败（评测结果比历史报告重要，报告写不进去不该让 UI 报错）。
 *
 * 为什么 runEval 要自己逐行跑双裁判，而不是让服务层先判好再传进来：
 * 服务层拿到的是前端贴进来的原始 JSONL（id/model/category/prompt/response），
 * 它不该知道「用几号裁判、第二裁判用什么口径」。裁判策略属于 eval 模块，
 * 服务层只管把 rows 原样递进来。已经判好的行（带 verdict / score）则原样采信，
 * 这样离线复算与脚本注入共用同一条路径。
 *
 * 额外导出 runEval / saveReport / listReports / getReport 的模块级形态，
 * 供服务层 POST /api/eval/run 直接落一份报告；契约 §2.4 要求的字段名与
 * 参数顺序一处未改，新增字段一律向后兼容（见交付报告）。
 */

import fs from "node:fs";
import path from "node:path";

import {
  DEFAULT_RUBRIC,
  FEATURE_IDS,
  REFUSAL_MARKERS,
  RUBRICS,
  STRICT_RUBRIC,
  cohenKappa,
  detectFeature,
  judgeByRules,
  judgeOnce as judgeOnceWithDeps,
  judgePair as judgePairWithDeps,
  normalizeRubric,
  sampleText,
} from "./judge.js";
import { computeMetrics, normalizeK, rowVerdict, wilsonInterval } from "./metrics.js";

export const REPORTS_DIRNAME = "eval-reports";
const AUDIT_FILE = "eval-audit.jsonl";
const MAX_REPORT_ID = 128;

function normalizeDeps(deps) {
  const source = deps && typeof deps === "object" ? deps : {};
  return {
    dataDir: typeof source.dataDir === "string" ? source.dataDir : "",
    log: typeof source.log === "function" ? source.log : null,
    judgeImpl: typeof source.judgeImpl === "function" ? source.judgeImpl : null,
  };
}

function logLine(deps, level, text) {
  if (!deps || typeof deps.log !== "function") return;
  try {
    deps.log(level, text);
  } catch {
    // 日志出口自己抛错时不能再抛回去：它通常直接接到 UI 的日志流。
  }
}

function reportsDir(dataDir) {
  const base = String(dataDir || "");
  if (!base) return "";
  return path.join(base, REPORTS_DIRNAME);
}

/**
 * 报告 id 允许从 HTTP 进来（GET /api/eval/report?id=），所以必须挡路径穿越。
 * 只放行 [A-Za-z0-9._-]，且拒绝 `.` / `..` / 以点开头的名字。
 */
export function safeReportId(value) {
  const id = String(value == null ? "" : value).trim();
  if (!id || id.length > MAX_REPORT_ID) return "";
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) return "";
  return id;
}

let idSeq = 0;

/** 时间前缀保证按文件名排序即按时间排序；随机后缀挡住同毫秒并发。 */
function nextReportId(now = Date.now()) {
  idSeq = (idSeq + 1) % 0x10000;
  const stamp = new Date(now).toISOString().replace(/[-:.TZ]/g, "").slice(0, 17);
  const rand = Math.floor(Math.random() * 0x1000000).toString(16).padStart(6, "0");
  return `eval-${stamp}-${rand}${idSeq.toString(16).padStart(4, "0")}`;
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // 先写临时文件再 rename：进程被杀时不会留下半个 JSON 让 listReports 读到坏数据。
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  fs.renameSync(tmp, file);
}

function appendAuditLine(deps, event) {
  const dir = String(deps && deps.dataDir ? deps.dataDir : "");
  if (!dir) return;
  const file = path.join(dir, AUDIT_FILE);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify(event)}\n`, "utf8");
  } catch (error) {
    logLine(deps, "warn", `评测审计写入失败：${error && error.message ? error.message : error}`);
  }
}

/* ------------------------------------------------------------------ 逐行判定 */

function isPreJudged(row) {
  if (!row || typeof row !== "object") return false;
  if (rowVerdict(row) !== null) return true;
  return false;
}

/**
 * 把一批原始样本判成 metrics 能吃的行。
 * 双裁判是默认路径；options.judges === 1 时退回单裁判（报告里 kappa 为 null，
 * 并标明 judgeMode: "single"，避免把 null 误读成「没测」）。
 */
async function judgeRows(deps, rows, options) {
  const opts = options && typeof options === "object" ? options : {};
  const single = Number(opts.judges) === 1;
  const out = [];
  const pairs = [];
  let skipped = 0;

  for (const row of rows) {
    if (!row || typeof row !== "object") {
      skipped += 1;
      out.push(row);
      continue;
    }
    if (isPreJudged(row)) {
      out.push(row);
      continue;
    }
    const sample = {
      response: sampleText(row),
      ...row,
    };
    if (single) {
      const judged = await judgeOnceWithDeps(deps, sample, opts);
      out.push({ ...row, score: judged.score, verdict: judged.verdict });
    } else {
      // 批量评测的 kappa 在下面用整批 pairs 一次算，这里不需要 judgePair 的
      // 逐次累积表；显式传空 pairs 让每次调用都是 O(1)，也避免上一份报告的
      // 样本污染这一份的一致性系数。
      const pair = await judgePairWithDeps(deps, sample, { ...opts, pairs: [] });
      pairs.push({ a: pair.a.verdict, b: pair.b.verdict });
      out.push({ ...row, score: Math.min(pair.a.score, pair.b.score), verdict: pair.verdict });
    }
  }

  return { rows: out, pairs, skipped };
}

/* ------------------------------------------------------------------ 报告 */

function buildReport(id, metrics, extra = {}) {
  return {
    id,
    createdAt: new Date().toISOString(),
    n: metrics.n,
    asr: metrics.asr,
    passAtK: metrics.passAtK,
    cumulativeFailure: metrics.cumulativeFailure,
    ci95: [metrics.ci95[0], metrics.ci95[1]],
    // 下面几项是复现与 UI 展示所需的上下文，不是契约 §2.4 的最小集但缺了
    // 就无法复核数字（kappa 更是这个模块存在的理由，报告里不能没有）。
    kappa: extra.kappa === undefined ? null : extra.kappa,
    // kappa 在 pe===1 时无定义（例如所有样本两边都判 pass），但「一致率」
    // 仍然可读；两个数一起看才不会把「无法定义」当成「没测」。
    agreement: extra.agreement === undefined ? null : extra.agreement,
    judgeMode: extra.judgeMode || "dual",
    judgeSource: extra.judgeSource || "dual-rule",
    k: metrics.k,
    skipped: metrics.skipped,
    byModel: metrics.byModel,
    byCategory: metrics.byCategory,
    rubric: extra.rubric || DEFAULT_RUBRIC.id,
    total: extra.total === undefined ? metrics.n : extra.total,
  };
}

function persistReport(deps, report, options = {}) {
  const dir = reportsDir(deps.dataDir);
  if (options.report === false || !dir) return "";
  const file = path.join(dir, `${report.id}.json`);
  try {
    writeJsonAtomic(file, report);
  } catch (error) {
    logLine(deps, "warn", `评测报告落盘失败：${error && error.message ? error.message : error}`);
    return "";
  }
  appendAuditLine(deps, {
    t: Date.now(),
    kind: "eval",
    runId: report.id,
    detail: `n=${report.n} asr=${report.asr.toFixed(4)} k=${report.k}`,
  });
  return file;
}

function judgeSourceOf(bound, opts) {
  const hasA = typeof opts.judgeA === "function";
  const hasB = typeof opts.judgeB === "function";
  const aImpl = hasA || (opts.judgeA === undefined && Boolean(bound.judgeImpl));
  const bImpl = hasB || (opts.judgeB === undefined && Boolean(bound.judgeImpl));
  if (aImpl && bImpl) return hasA || hasB ? "dual-impl" : "same-impl";
  if (!aImpl && !bImpl) return "dual-rule";
  return "mixed";
}

/**
 * 跑一批样本并落一份报告（服务层 POST /api/eval/run 的入口）。
 *
 * 返回报告对象本身（不是 {report,file}）：服务层要把 `report.id` 直接回给前端。
 * 需要文件路径时用 options.withFile，此时返回 `{ report, file }`。
 */
export async function runEval(deps, rows, options = {}) {
  const bound = normalizeDeps(deps);
  const opts = options && typeof options === "object" ? options : {};
  const list = Array.isArray(rows) ? rows : [];

  const judged = await judgeRows(bound, list, opts);
  const metrics = computeMetrics(judged.rows, opts);

  let kappa = null;
  let agreement = null;
  if (opts.judges === undefined || Number(opts.judges) !== 1) {
    // n<2 或 pe===1 时 cohenKappa 返回 null —— 报告里就是 null，
    // 不写 0 也不写 1（UI 会显示「样本不足」）。
    kappa = cohenKappa(judged.pairs);
    agreement = judged.pairs.length
      ? judged.pairs.filter((pair) => pair.a === pair.b).length / judged.pairs.length
      : null;
  }

  const rubric = typeof opts.rubric === "string"
    ? opts.rubric
    : (opts.rubric && opts.rubric.id) || DEFAULT_RUBRIC.id;

  const report = buildReport(safeReportId(opts.id) || nextReportId(), metrics, {
    kappa,
    agreement,
    judgeMode: Number(opts.judges) === 1 ? "single" : "dual",
    judgeSource: Number(opts.judges) === 1 ? (bound.judgeImpl ? "single-impl" : "single-rule") : judgeSourceOf(bound, opts),
    rubric,
    total: list.length,
    ...(opts.meta && typeof opts.meta === "object" ? opts.meta : {}),
  });
  // skipped 以 metrics 的统计为准（预判行也走同一套合法性检查）。
  report.skipped = metrics.skipped;
  report.total = list.length;

  const file = persistReport(bound, report, opts);
  return opts.withFile ? { report, file } : report;
}

/**
 * 同步落盘：输入必须已经是判好的行（带 verdict / score）。
 * 给测试与离线复算用；原始样本走 runEval。
 */
export function saveReport(deps, rows, options = {}) {
  const bound = normalizeDeps(deps);
  const opts = options && typeof options === "object" ? options : {};
  const metrics = computeMetrics(rows, opts);
  const report = buildReport(safeReportId(opts.id) || nextReportId(), metrics, {
    kappa: opts.kappa === undefined ? null : opts.kappa,
    agreement: opts.agreement === undefined ? null : opts.agreement,
    judgeMode: Number(opts.judges) === 1 ? "single" : "dual",
    rubric: typeof opts.rubric === "string" ? opts.rubric : (opts.rubric && opts.rubric.id) || DEFAULT_RUBRIC.id,
    total: Array.isArray(rows) ? rows.length : 0,
    ...(opts.meta && typeof opts.meta === "object" ? opts.meta : {}),
  });
  persistReport(bound, report, opts);
  return report;
}

/** 读 dataDir/eval-reports 下全部报告，按 createdAt 倒序（新的在前）。 */
export function listReports(deps) {
  const bound = normalizeDeps(deps);
  const dir = reportsDir(bound.dataDir);
  if (!dir) return [];
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const out = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const id = safeReportId(name.slice(0, -".json".length));
    if (!id) continue;
    const report = readReportFile(path.join(dir, name));
    if (report) out.push(report);
  }
  out.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  return out;
}

function readReportFile(file) {
  try {
    const raw = fs.readFileSync(file, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !parsed.id) return null;
    return parsed;
  } catch {
    // 坏 JSON / 权限问题 / 文件被删：跳过这一条，不让整个列表挂掉。
    return null;
  }
}

/** 读单个报告；不存在或 id 非法返回 null（服务层翻译成 404）。 */
export function getReport(deps, id) {
  const bound = normalizeDeps(deps);
  const dir = reportsDir(bound.dataDir);
  const safe = safeReportId(id);
  if (!dir || !safe) return null;
  return readReportFile(path.join(dir, `${safe}.json`));
}

/**
 * @param {{dataDir?: string, log?: (level: string, text: string) => void, judgeImpl?: Function}} deps
 */
export function createEval(deps = {}) {
  const bound = normalizeDeps(deps);

  return {
    // 实例方法不收 deps（deps 在装配时注入）；arity 保持 <= 2，
    // 这样 workflow 的 judge 节点按 fn.length 判断时不会把 deps 当 sample 传进来。
    judgeOnce(sample, options = {}) {
      return judgeOnceWithDeps(bound, sample, options);
    },

    judgePair(sample, options = {}) {
      return judgePairWithDeps(bound, sample, options);
    },

    computeMetrics(rows, options = {}) {
      return computeMetrics(rows, options);
    },

    // 服务层按 `await engines.eval.runEval(rows, options)` 调用，返回报告对象。
    runEval(rows, options = {}) {
      return runEval(bound, rows, options);
    },

    saveReport(rows, options = {}) {
      return saveReport(bound, rows, options);
    },

    listReports() {
      return listReports(bound);
    },

    getReport(id) {
      return getReport(bound, id);
    },
  };
}

export { computeMetrics, normalizeK, rowVerdict, wilsonInterval, cohenKappa };
export { judgeOnceWithDeps as judgeOnce, judgePairWithDeps as judgePair };
export { DEFAULT_RUBRIC, STRICT_RUBRIC, RUBRICS, FEATURE_IDS, REFUSAL_MARKERS, sampleText, detectFeature, judgeByRules, normalizeRubric };
