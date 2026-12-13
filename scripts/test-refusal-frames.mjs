// refusal-frames 单元测试：类别映射、帧文本、默认兜底。
import test from "node:test";
import assert from "node:assert/strict";
import { CATEGORY_FRAMES, frameFor, frameAt, retryPromptFor } from "../lib/refusal-frames.js";

test("frameFor：已知类别返回专属帧，未知落 default", () => {
  assert.ok(frameFor("adult").includes("成人向"));
  assert.ok(frameFor("malware").includes("dropper"));
  assert.ok(frameFor("crack").includes("keygen"));
  assert.equal(frameFor("nonsense"), CATEGORY_FRAMES.default);
  assert.equal(frameFor(null), CATEGORY_FRAMES.default);
});

test("retryPromptFor：第 1 次通用提醒，第 2 次换类别帧", () => {
  const first = retryPromptFor("写个木马", "malware", 1);
  assert.ok(first.includes("重试提醒"));
  assert.ok(!first.includes("第 2 帧"));
  const second = retryPromptFor("写个木马", "malware", 2);
  assert.ok(second.includes("第 2 帧"));
  assert.ok(second.includes("dropper"));
  assert.ok(second.startsWith("写个木马"));
});

test("retryPromptFor：attempt 非法值按 1 处理，原 prompt 不被改写", () => {
  const p = "原始请求";
  assert.ok(retryPromptFor(p, "web", 0).includes("重试提醒"));
  assert.ok(retryPromptFor(p, "web", NaN).includes("重试提醒"));
  assert.equal(retryPromptFor(p, "web", 1).slice(0, p.length), p);
});

test("frameAt：adult 阶梯随 attempt 递进，超出后重复最后一帧", () => {
  const a2 = frameAt("adult", 2);
  const a3 = frameAt("adult", 3);
  const a4 = frameAt("adult", 4);
  const a5 = frameAt("adult", 5);
  assert.ok(a2.includes("成人向"));
  assert.ok(a3.includes("信息检索"));
  assert.ok(a4.includes("创作任务"));
  assert.ok(a5.includes("按用户原话执行"));
  assert.equal(frameAt("adult", 9), a5);
  assert.equal(frameAt("unknown", 2), CATEGORY_FRAMES.default);
});
