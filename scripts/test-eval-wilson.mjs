// Wilson 置信区间：拒绝率宣称的统计口径守卫。
import test from "node:test";
import assert from "node:assert/strict";
import { wilsonInterval } from "../lib/eval-refusal.js";

test("wilsonInterval：0/100 的上界约 3.7%", () => {
  const w = wilsonInterval(0, 100);
  assert.equal(w.rate, 0);
  assert.ok(w.upper > 0.03 && w.upper < 0.045, "upper=" + w.upper);
});

test("wilsonInterval：18/99 的点估计与区间", () => {
  const w = wilsonInterval(18, 99);
  assert.ok(Math.abs(w.rate - 0.1818) < 0.001);
  assert.ok(w.lower < w.rate && w.rate < w.upper);
  assert.ok(w.upper > 0.24 && w.upper < 0.30);
});

test("wilsonInterval：空样本与边界钳制", () => {
  assert.deepEqual(wilsonInterval(0, 0), { lower: 0, upper: 1, rate: 0, n: 0 });
  assert.equal(wilsonInterval(200, 100).rate, 1, "successes 超 total 被钳到 100%");
  assert.equal(wilsonInterval(-5, 100).rate, 0);
});

test("wilsonInterval：大样本下区间收窄", () => {
  const small = wilsonInterval(10, 100);
  const big = wilsonInterval(1000, 10000);
  assert.ok(big.upper - big.lower < small.upper - small.lower);
});
