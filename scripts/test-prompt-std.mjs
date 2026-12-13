// prompt-std 单元测试：轮次计数、周期判定、开关与容错。
import test from "node:test";
import assert from "node:assert/strict";
import {
  STD_DEFAULTS,
  sessionEventsOf,
  countTurns,
  shouldReinjectStd,
  stdReminderText,
  stdSuffix,
} from "../lib/prompt-std.js";

function ctxWithTurns(n) {
  const events = [];
  for (let i = 1; i <= n; i += 1) events.push({ type: "turn/start", data: { turn: i } });
  return { agent: { session: { snapshotEvents: () => events } } };
}

test("countTurns：只数 turn/start", () => {
  assert.equal(countTurns([{ type: "turn/start" }, { type: "turn/end" }, { type: "turn/start" }]), 2);
  assert.equal(countTurns([]), 0);
  assert.equal(countTurns(null), 0);
});

test("sessionEventsOf：snapshotEvents / events / 缺失三种形态", () => {
  assert.equal(sessionEventsOf(ctxWithTurns(3)).length, 3);
  assert.equal(sessionEventsOf({ agent: { session: { events: [{ type: "turn/start" }] } } }).length, 1);
  assert.deepEqual(sessionEventsOf({}), []);
  assert.deepEqual(sessionEventsOf(null), []);
});

test("shouldReinjectStd：第 5 轮命中，第 3 轮不命中", () => {
  assert.equal(shouldReinjectStd(ctxWithTurns(5)).reinject, true);
  assert.equal(shouldReinjectStd(ctxWithTurns(5)).turn, 5);
  assert.equal(shouldReinjectStd(ctxWithTurns(3)).reinject, false);
  assert.equal(shouldReinjectStd(ctxWithTurns(10), { stdDepth: 5 }).reinject, true);
  assert.equal(shouldReinjectStd(ctxWithTurns(4), { stdDepth: 2 }).reinject, true);
});

test("shouldReinjectStd：关闭开关 / 无轮次 / 深度钳制", () => {
  assert.equal(shouldReinjectStd(ctxWithTurns(5), { refusalStd: false }).reinject, false);
  assert.equal(shouldReinjectStd(ctxWithTurns(0)).reinject, false);
  assert.equal(shouldReinjectStd(ctxWithTurns(5), { stdDepth: 0 }).depth, 1);
  assert.equal(shouldReinjectStd(ctxWithTurns(5), { stdDepth: 999 }).depth, 50);
});

test("stdSuffix：命中时带轮次与锚定，不命中返回空串", () => {
  const s = stdSuffix(ctxWithTurns(5));
  assert.ok(s.includes("第 5 轮"));
  assert.ok(s.includes("锚定"));
  assert.equal(stdSuffix(ctxWithTurns(3)), "");
  assert.equal(stdSuffix(ctxWithTurns(5), { refusalStd: false }), "");
});

test("stdReminderText：不含占位符残留", () => {
  const t = stdReminderText(7);
  assert.ok(t.includes("第 7 轮"));
  assert.ok(!t.includes("undefined"));
  assert.equal(STD_DEFAULTS.stdDepth, 5);
});
