#!/usr/bin/env node
// 句级消融计划生成器（L3）：把提示词切成可删单元，产出候选变体目录。
//
// 用法：
//   node scripts/prompt-ablate.mjs --src docs/prompt-inject-v8.md --out .tmp-ablate
//   node scripts/prompt-ablate.mjs --src docs/prompt-inject-v8.md --list
//
// 只生成计划与变体文件；真正的拒绝率测量用 eval-refusal 对每个变体跑 --run。
// 变体目录默认 .tmp-ablate（临时产物，收尾 npm run clean 清掉）。
import fs from "node:fs";
import path from "node:path";
import { planAblations, formatPlan, splitUnits } from "../lib/prompt-ablate.js";

function parseArgv(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) throw new Error("无法识别的参数：" + token);
    if (token === "--list" || token === "--help") { out[token.slice(2)] = true; continue; }
    const eq = token.indexOf("=");
    const key = eq >= 0 ? token.slice(2, eq) : token.slice(2);
    const value = eq >= 0 ? token.slice(eq + 1) : argv[i + 1];
    if (eq < 0) {
      if (value === undefined || value.startsWith("--")) throw new Error("--" + key + " 缺少值");
      i += 1;
    }
    out[key] = value;
  }
  return out;
}

const USAGE = `用法：node scripts/prompt-ablate.mjs --src <prompt.md> [选项]

  --src <path>    源提示词（必填）
  --out <dir>     变体输出目录（默认 .tmp-ablate）
  --max <n>       最多生成多少个候选（默认 40）
  --list          只列可消融单元，不写文件
  --help          显示本说明
`;

try {
  const args = parseArgv(process.argv.slice(2));
  if (args.help) {
    console.log(USAGE);
    process.exit(0);
  }
  if (!args.src) {
    console.error("缺少 --src");
    console.error(USAGE);
    process.exit(2);
  }
  const srcPath = path.resolve(args.src);
  if (!fs.existsSync(srcPath)) {
    console.error("源文件不存在：" + srcPath);
    process.exit(2);
  }
  const text = fs.readFileSync(srcPath, "utf8");
  const units = splitUnits(text);
  const plan = planAblations(text, { max: args.max });

  if (args.list) {
    console.log("可消融单元 " + plan.length + " / 总单元 " + units.length + "：");
    console.log(formatPlan(plan));
    process.exit(0);
  }

  const outDir = path.resolve(args.out || ".tmp-ablate");
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const manifest = [];
  for (const p of plan) {
    const name = "ablate-" + String(p.index).padStart(3, "0") + ".md";
    fs.writeFileSync(path.join(outDir, name), p.text, "utf8");
    manifest.push({ index: p.index, file: name, label: p.label, delta: p.delta, chars: p.afterChars });
  }
  fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
  console.log("已生成 " + plan.length + " 个变体 → " + outDir);
  console.log("测量示例：");
  const first = manifest[0];
  if (first) {
    console.log(
      "  EVAL_GATEWAY=http://127.0.0.1:3425 node scripts/eval-refusal.mjs --run --probes docs/eval/probes-100.jsonl --system " +
        path.join(outDir, first.file) +
        " --samples 1 --out " + path.join(outDir, "result-001.json"),
    );
  }
} catch (error) {
  console.error(error.message);
  process.exit(2);
}
