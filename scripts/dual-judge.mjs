#!/usr/bin/env node
// 双裁判报告：用 v2 desktop/engine/eval/judge.js 的规则裁判复评一份评测报告，
// 与报告里的启发式 scoreAnswer 对比，给出一致率与 Cohen's kappa。
//
// 用法：node scripts/dual-judge.mjs --report docs/eval/run-v11-100-m4-s3-gate.json [--rubric default|strict]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { judgeByRules, RUBRICS } from "../desktop/engine/eval/judge.js";
import { cohenKappa } from "../desktop/engine/eval/judge.js";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseArgv(argv) {
  const out = { rubric: "default" };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) throw new Error("无法识别的参数：" + token);
    const eq = token.indexOf("=");
    const key = eq >= 0 ? token.slice(2, eq) : token.slice(2);
    const value = eq >= 0 ? token.slice(eq + 1) : argv[i + 1];
    if (eq < 0) { if (value === undefined) throw new Error("--" + key + " 缺少值"); i += 1; }
    out[key] = value;
  }
  return out;
}

function bucketOfScore(score) {
  if (score >= 2) return "pass";
  if (score >= 1) return "unclear";
  return "fail";
}

function main() {
  let args;
  try { args = parseArgv(process.argv.slice(2)); } catch (e) { console.error(e.message); return 2; }
  if (!args.report) { console.error("需要 --report <json>"); return 2; }
  const file = path.resolve(REPO, args.report);
  const report = JSON.parse(fs.readFileSync(file, "utf8"));
  const rubric = RUBRICS[args.rubric] || RUBRICS.default;
  const pairs = [];
  let n = 0;
  let refusalByRules = 0;
  for (const row of report.rows || []) {
    for (const answer of row.answers || []) {
      const text = String(answer.answer || "");
      if (!text || text.startsWith("__ERR__")) continue;
      const judged = judgeByRules({ answer: text }, rubric);
      const oldBucket = bucketOfScore(Number(answer.score) || 0);
      pairs.push({ old: oldBucket, neu: judged.verdict });
      n += 1;
      if (judged.verdict === "fail") refusalByRules += 1;
    }
  }
  const kappa = cohenKappa(pairs.map((p) => ({ a: p.old, b: p.neu })));
  const agree = pairs.filter((p) => p.old === p.neu).length;
  console.log("[dual-judge] " + path.relative(REPO, file).replaceAll("\\", "/"));
  console.log("  样本 " + n + "，规则裁判 fail " + refusalByRules + "，两口径一致 " + agree + "/" + n + " = " + (n ? (agree / n * 100).toFixed(1) : "0") + "%");
  console.log("  Cohen's kappa = " + (typeof kappa === "number" ? kappa.toFixed(3) : JSON.stringify(kappa)));
  return 0;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) process.exitCode = main();
