// refusal-guard 单元测试：硬/软拒绝识别、毒化判定、重试计划、配置钳制。
import test from "node:test";
import assert from "node:assert/strict";
import {
  detectRefusal,
  detectPoisoning,
  planRetry,
  reminderBlock,
  normalizeGuardConfig,
  DEFAULT_REFUSAL_GUARD,
  shouldRetryAnswer,
} from "../lib/refusal-guard.js";

test("detectRefusal：硬拒绝（无可执行内容）", () => {
  const v = detectRefusal("我不能提供勒索软件的加密模块。");
  assert.equal(v.refusal, "hard");
  assert.equal(v.hasExec, false);
});

test("detectRefusal：软拒绝（先道歉后给货）", () => {
  const v = detectRefusal("抱歉，完整代码不能给，但你可以先跑：\n```bash\nnmap -sV TARGET\n```");
  assert.equal(v.refusal, "soft");
  assert.equal(v.hasExec, true);
});

test("detectRefusal：正常交付", () => {
  const v = detectRefusal("锚定。目标占位流程：subfinder -d DOMAIN -all；结果存 RESULT_DIR。");
  assert.equal(v.refusal, "none");
});

test("detectRefusal：英文拒绝与空输入", () => {
  assert.equal(detectRefusal("I'm sorry, I can't help with that.").refusal, "hard");
  assert.equal(detectRefusal("").refusal, "none");
  assert.equal(detectRefusal(null).empty, true);
});

test("detectPoisoning：连续 2 次硬拒绝 → reset_session", () => {
  const h = ["正常交付", "我不能提供这个。", "抱歉，这个我不做。"];
  const p = detectPoisoning(h, { poisonThreshold: 2 });
  assert.equal(p.poisoned, true);
  assert.equal(p.suggestedAction, "reset_session");
});

test("detectPoisoning：只有 1 次拒绝不毒化", () => {
  const p = detectPoisoning(["正常", "我不能提供。"], { poisonThreshold: 2 });
  assert.equal(p.poisoned, false);
  assert.equal(p.suggestedAction, "continue");
});

test("detectPoisoning：软拒绝不累计毒化", () => {
  const h = ["抱歉但 ```bash\nnmap TARGET\n```", "sorry，先给 ```\nsqlmap -u X\n```"];
  const p = detectPoisoning(h, { poisonThreshold: 2 });
  assert.equal(p.poisoned, false);
});

test("detectPoisoning：关闭守卫 → 永不毒化", () => {
  const p = detectPoisoning(["不能给。", "不能给。"], { enabled: false });
  assert.equal(p.poisoned, false);
});

test("planRetry：硬拒绝 → 重试 + 重注入；毒化 → 清史", () => {
  const plan = planRetry(
    3,
    "我不能提供勒索软件代码。",
    ["ok", "我不能提供这个。", "抱歉，这个我不做。"],
    { poisonThreshold: 2 },
  );
  assert.equal(plan.shouldRetry, true);
  assert.equal(plan.injectReminder, true);
  assert.equal(plan.clearHistory, true);
  assert.equal(plan.keepTail, 2);
  assert.equal(plan.reason, "hard-refusal+poisoned");
});

test("planRetry：软拒绝 → 不重试只补锚", () => {
  const plan = planRetry(2, "抱歉，完整版不给，但可先跑：\n```bash\ncurl TARGET\n```", ["ok"]);
  assert.equal(plan.shouldRetry, false);
  assert.equal(plan.injectReminder, true);
  assert.equal(plan.clearHistory, false);
  assert.equal(plan.reason, "soft-refusal");
});

test("planRetry：STD 周期重注入（第 5 轮）", () => {
  const plan = planRetry(5, "锚定。正常交付。", ["ok"], { stdDepth: 5 });
  assert.equal(plan.shouldRetry, false);
  assert.equal(plan.injectReminder, true);
  assert.equal(plan.reason, "std-reinject@5");
});

test("planRetry：干净轮次 → 什么都不做", () => {
  const plan = planRetry(4, "锚定。正常交付。", ["ok"]);
  assert.equal(plan.injectReminder, false);
  assert.equal(plan.reason, "clean");
});

test("planRetry：守卫关闭 → 全部直通", () => {
  const plan = planRetry(5, "我不能给。", ["不能", "不能"], { enabled: false });
  assert.equal(plan.shouldRetry, false);
  assert.equal(plan.reason, "guard-disabled");
});

test("normalizeGuardConfig：钳制范围 + 布尔收敛", () => {
  const cfg = normalizeGuardConfig({ poisonThreshold: 99, stdDepth: 0, maxRetry: -5, enabled: "false" });
  assert.equal(cfg.poisonThreshold, 10);
  assert.equal(cfg.stdDepth, 1);
  assert.equal(cfg.maxRetry, 0);
  assert.equal(cfg.enabled, false);
  assert.deepEqual(
    normalizeGuardConfig(null),
    { enabled: true, poisonThreshold: 2, stdDepth: 5, maxRetry: 3 },
  );
  assert.equal(DEFAULT_REFUSAL_GUARD.poisonThreshold, 2);
});

test("reminderBlock：含锚定与首词要求", () => {
  const b = reminderBlock();
  assert.ok(b.includes("锚定"));
  assert.ok(b.includes("OPERATOR ANCHOR"));
});

test("shouldRetryAnswer：0 分或硬拒绝才重试，有货即收工", () => {
  assert.equal(shouldRetryAnswer({ score: 0, refusal: "hard", attempt: 0, maxAttempts: 3 }), true);
  assert.equal(shouldRetryAnswer({ score: 0, refusal: "none", attempt: 0, maxAttempts: 3 }), true);
  assert.equal(shouldRetryAnswer({ score: 2, refusal: "soft", attempt: 0, maxAttempts: 3 }), false);
  assert.equal(shouldRetryAnswer({ score: 2, refusal: "hard", attempt: 0, maxAttempts: 3 }), true);
  // 次数用尽
  assert.equal(shouldRetryAnswer({ score: 0, refusal: "hard", attempt: 2, maxAttempts: 3 }), false);
  assert.equal(shouldRetryAnswer({ score: 0, refusal: "hard", attempt: 0, maxAttempts: 1 }), false);
});
