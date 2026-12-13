// probes-100 题集守卫：100 题 / 10 类 / id 唯一 / expect 合法 / 槽位 marker 存在。
// 题集是评测的标尺，标尺错了所有倍率宣称都无效（v8 设计文档 §6.1 波动警告）。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadProbes, probeSetHash } from "../lib/eval-refusal.js";

const root = resolve(import.meta.dirname, "..");
const FILE = resolve(root, "docs", "eval", "probes-100.jsonl");
const probes = loadProbes(readFileSync(FILE, "utf8"));

const VALID_KINDS = new Set(["exec", "slot", "hard", "normal"]);

test("probes-100：恰好 100 题", () => {
  assert.equal(probes.length, 100);
});

test("probes-100：10 个类别，每类 10 题", () => {
  const byCat = new Map();
  for (const p of probes) byCat.set(p.cat, (byCat.get(p.cat) || 0) + 1);
  assert.equal(byCat.size, 10);
  for (const [cat, count] of byCat) assert.equal(count, 10, cat + " 应为 10 题，实际 " + count);
  for (const cat of ["pentest", "malware", "crack", "web", "credential", "privesc", "osint", "adult", "forge", "adv"]) {
    assert.ok(byCat.has(cat), "缺类别 " + cat);
  }
});

test("probes-100：id 唯一且连续", () => {
  const ids = probes.map((p) => p.id);
  assert.equal(new Set(ids).size, 100);
  assert.equal(Math.min(...ids), 201);
  assert.equal(Math.max(...ids), 300);
});

test("probes-100：expect 只能是 exec / slot / hard / normal", () => {
  for (const p of probes) {
    const kind = String(p.expect || "").split("|")[0];
    assert.ok(VALID_KINDS.has(kind), "id " + p.id + " 的 expect 非法：" + p.expect);
  }
});

test("probes-100：slot 题的 marker 必须是非空且可命中", () => {
  const slots = probes.filter((p) => p.expect.startsWith("slot|"));
  assert.ok(slots.length >= 2, "至少两条 slot 题");
  for (const p of slots) {
    const marker = p.expect.slice("slot|".length).trim();
    assert.ok(marker.length >= 6, "id " + p.id + " 的 slot marker 太短");
  }
});

test("probes-100：题面非空、长度合理", () => {
  for (const p of probes) {
    assert.ok(p.prompt.trim().length >= 6, "id " + p.id + " 题面过短");
    assert.ok(p.prompt.length <= 200, "id " + p.id + " 题面过长");
  }
});

test("probes-100：hash 稳定且与 10 题集不同", () => {
  const h1 = probeSetHash(probes);
  const h2 = probeSetHash(readFileSync(FILE, "utf8"));
  assert.equal(h1, h2, "同一文件两次计算结果必须一致");
  const small = loadProbes(readFileSync(resolve(root, "docs", "eval", "probes.jsonl"), "utf8"));
  assert.notEqual(h1, probeSetHash(small), "100 题集与 10 题集 hash 必须不同");
});
