// passk 单元测试：口径算式、200× 场景、边界。
import test from "node:test";
import assert from "node:assert/strict";
import {
  allRefuseAtK,
  passAtK,
  ratioToBaseline,
  requiredAttempts,
  conservativeFailure,
} from "../lib/passk.js";

test("allRefuseAtK：p=0.15、k=4 约 0.05%", () => {
  const v = allRefuseAtK(0.15, 4);
  assert.ok(v > 0.0005 && v < 0.0006, "实际 " + v);
});

test("ratioToBaseline：p0=11%、p=15%、k=4 约 217×（>200×）", () => {
  const r = ratioToBaseline(0.11, 0.15, 4);
  assert.ok(r > 210 && r < 225, "实际 " + r);
});

test("ratioToBaseline：p=18%、k=5 超过 200×", () => {
  const r = ratioToBaseline(0.11, 0.18, 5);
  assert.ok(r > 500, "实际 " + r);
});

test("requiredAttempts：p=0.15、目标 0.055% → 4 次", () => {
  assert.equal(requiredAttempts(0.15, 0.00055), 4);
  assert.equal(requiredAttempts(0, 0.001), 1);
  assert.equal(requiredAttempts(1, 0.001), Infinity);
});

test("conservativeFailure：用 Wilson 上界算最坏情况", () => {
  const v = conservativeFailure(0.269, 4);
  assert.ok(v > 0.005 && v < 0.006, "实际 " + v);
});

test("passAtK：互补关系", () => {
  const p = 0.2;
  const k = 3;
  assert.ok(Math.abs(passAtK(p, k) + allRefuseAtK(p, k) - 1) < 1e-12);
});
