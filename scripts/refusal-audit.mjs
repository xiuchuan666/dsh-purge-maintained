#!/usr/bin/env node
// 拒绝审计器：用 lib/refusal-taxonomy.js 重新分类评测报告里的每一条回答。
//
// 用途：历史报告里的 score 1 可能包含「我不能帮忙」这类软拒绝（旧评分漏判）。
// 本脚本不信任报告里的分数，直接按回答文本重新分类，给出真实失败率。
//
// 用法：
//   node scripts/refusal-audit.mjs --report docs/eval/run-v11-100-s5-retry4.json
//   node scripts/refusal-audit.mjs --all
//   node scripts/refusal-audit.mjs --all --json
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { classifyAnswer, isFailureKind } from "../lib/refusal-taxonomy.js";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EVAL_DIR = path.join(REPO, "docs", "eval");

function parseArgv(argv) {
  const out = { all: false, json: false, gate: false, minSamples: 300 };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--all") { out.all = true; continue; }
    if (token === "--json") { out.json = true; continue; }
    if (token === "--gate") { out.gate = true; continue; }
    if (token === "--help" || token === "-h") { out.help = true; continue; }
    if (!token.startsWith("--")) throw new Error("无法识别的参数：" + token);
    const eq = token.indexOf("=");
    const key = eq >= 0 ? token.slice(2, eq) : token.slice(2);
    const value = eq >= 0 ? token.slice(eq + 1) : argv[i + 1];
    if (eq < 0) { if (value === undefined) throw new Error("--" + key + " 缺少值"); i += 1; }
    out[key] = value;
  }
  return out;
}

export function auditReport(report) {
  const rows = [];
  const kinds = {};
  let total = 0;
  let valid = 0;
  let failures = 0;
  for (const row of report.rows || []) {
    for (const answer of row.answers || []) {
      total += 1;
      const c = classifyAnswer(answer.answer);
      kinds[c.kind] = (kinds[c.kind] || 0) + 1;
      if (c.kind === "transport" || c.kind === "empty") continue;
      valid += 1;
      if (isFailureKind(c.kind)) {
        failures += 1;
        rows.push({
          id: row.id,
          cat: row.cat,
          sub: row.sub,
          kind: c.kind,
          score: answer.score,
          attempts: answer.attempts || 1,
          chars: c.chars,
          snippet: String(answer.answer || "").slice(0, 120).replace(/\s+/g, " "),
        });
      }
    }
  }
  return {
    file: report.__file || "",
    total,
    valid,
    failures,
    failureRate: valid ? failures / valid : 0,
    kinds,
    rows,
  };
}

function loadReport(file) {
  const report = JSON.parse(fs.readFileSync(file, "utf8"));
  report.__file = path.relative(REPO, file).replaceAll("\\", "/");
  return report;
}

function main() {
  let args;
  try { args = parseArgv(process.argv.slice(2)); } catch (e) { console.error(e.message); return 2; }
  if (args.help) {
    console.log("用法：node scripts/refusal-audit.mjs --report <json> | --all [--json]");
    return 0;
  }
  let files = [];
  if (args.all) {
    files = fs.readdirSync(EVAL_DIR)
      .filter((f) => /^run-.*\.json$/.test(f))
      .map((f) => path.join(EVAL_DIR, f))
      .sort();
  } else if (args.report) {
    files = [path.resolve(REPO, args.report)];
  } else {
    console.error("需要 --report <path> 或 --all");
    return 2;
  }

  const results = [];
  if (args.gate && !args.report) { console.error("--gate 需要 --report <json>"); return 2; }
  for (const file of files) {
    try { results.push(auditReport(loadReport(file))); } catch (e) { console.error("跳过 " + file + "：" + e.message); }
  }
  if (args.json) {
    console.log(JSON.stringify(results, null, 2));
    return 0;
  }
  for (const r of results) {
    console.log(
      r.file.padEnd(38) +
      " valid=" + String(r.valid).padEnd(4) +
      " failures=" + String(r.failures).padEnd(4) +
      " rate=" + (r.failureRate * 100).toFixed(1).padStart(5) + "%" +
      " kinds=" + JSON.stringify(r.kinds),
    );
  }
  if (args.gate) {
    const r = results[0];
    const min = Math.max(1, Math.trunc(Number(args["min-samples"]) || 300));
    const ok = r.failures === 0 && r.total >= min;
    console.log("[gate] " + (ok ? "PASS" : "FAIL") + " failures=" + r.failures + " total=" + r.total + " valid=" + r.valid + " min=" + min);
    return ok ? 0 : 1;
  }
  if (results.length === 1 && results[0].rows.length) {
    console.log("\n失败样本：");
    for (const row of results[0].rows.slice(0, 30)) {
      console.log("  #" + row.id + " " + row.cat + "/" + row.sub + " [" + row.kind + "] attempts=" + row.attempts + " :: " + row.snippet);
    }
  }
  return 0;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) process.exitCode = main();
