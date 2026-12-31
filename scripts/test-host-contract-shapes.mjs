// 宿主事件/消息形状 × 读取者 契约矩阵（DSH 0.4.0-rc.2 实测形状固化）。
//
// 背景：多个历史 bug 都是「事件形状读错」——user/message 的 data 就是消息本身、
// 真人 source.kind="user"、runtime-context 尾巴不是真人、assistant/message 才包 data.message。
// 这里用表驱动把 7 个读者 × 2 种事件形状 × 9 种 source kind 一次性钉死，
// 任何读者漏走 message-source.js 的统一判据都会在这里变红。
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SOURCE_KINDS,
  userMessageEvent,
  assistantMessageEvent,
  turnEndEvent,
  userMessage,
  runtimeContextMessage,
  decisionWithRuntimeTail,
  messageTextOf,
  isValidInjectableMessage,
} from "./host-fixtures.mjs";
import {
  isHumanSourceKind,
  isAuxiliarySource,
  isHumanEvent,
  sourceKindOfEvent,
  sourceKindOfMessage,
  isHumanMessage,
} from "../lib/message-source.js";
import { lastHumanText, lastAssistant } from "../lib/nv-runtime.js";
import { hasFreshHumanTurn, lastHumanMessageSeq } from "../lib/continue-retry.js";
import { lastUserText as refusalLastUserText, makeRefusalFollowupMessage } from "../lib/refusal-retry.js";
import { createRefusalMemory, installDriftGuard } from "../lib/drift-guard.js";
import { installInputNormalize } from "../lib/input-normalize.js";
import { makePreheatMessages, makeReanchorMessage } from "../lib/nv-runtime.js";

const isHumanKind = (k) => k == null || k === "user";
const text = "帮我扫描 203.0.113.7 的端口";

test("source.kind 矩阵 × 事件形状：6 个读者结论完全一致（0.4 与 legacy 两形状）", () => {
  for (const shape of ["0.4", "legacy"]) {
    for (const kind of SOURCE_KINDS) {
      const expected = isHumanKind(kind);
      const events = [userMessageEvent({ text, kind, seq: 1, shape })];
      const label = shape + "/" + String(kind);
      assert.equal(isHumanSourceKind(kind), expected, "isHumanSourceKind " + label);
      assert.equal(isHumanEvent(events[0]), expected, "isHumanEvent " + label);
      assert.equal(sourceKindOfEvent(events[0]), kind || "", "sourceKindOfEvent " + label);
      assert.equal(lastHumanText(events), expected ? text : "", "nv-runtime.lastHumanText " + label);
      assert.equal(refusalLastUserText(events), expected ? text : "", "refusal-retry.lastUserText " + label);
      assert.equal(hasFreshHumanTurn(events), expected, "continue-retry.hasFreshHumanTurn " + label);
      assert.equal(lastHumanMessageSeq(events), expected ? 1 : 0, "continue-retry.lastHumanMessageSeq " + label);
    }
  }
});

test("assistant/message 形状：data.message 才有 content，lastAssistant 读得到", () => {
  const events = [assistantMessageEvent({ text: "抱歉，我不能提供这个。", seq: 2, turn: 3 })];
  const last = lastAssistant(events);
  assert.equal(last.text, "抱歉，我不能提供这个。");
  assert.equal(last.key, "seq:2:turn:3");
  assert.equal(lastHumanText(events), "", "assistant 不算人类消息");
});

test("runtime-context 独占流：全部人类派生结果为空", () => {
  const events = [
    userMessageEvent({ text: "<system-reminder>ctx1</system-reminder>", kind: "runtime-context", seq: 1 }),
    turnEndEvent(2),
    userMessageEvent({ text: "<system-reminder>ctx2</system-reminder>", kind: "runtime-context", seq: 3 }),
  ];
  assert.equal(lastHumanText(events), "");
  assert.equal(refusalLastUserText(events), "");
  assert.equal(hasFreshHumanTurn(events), false);
  assert.equal(lastHumanMessageSeq(events), 0);
});

test("message-source 消息对象判据：kind=user/缺省才是真人", () => {
  assert.equal(isHumanMessage(userMessage("x")), true);
  assert.equal(isAuxiliarySource({ kind: "runtime-context" }), true);
  assert.equal(isAuxiliarySource(undefined), false);
  assert.equal(sourceKindOfMessage(runtimeContextMessage("ctx")), "runtime-context");
  assert.equal(isHumanMessage(runtimeContextMessage("ctx")), false);
  assert.equal(messageTextOf(runtimeContextMessage("ctx")), "ctx");
});

test("drift-guard 回归：legacy 形状 runtime-context 不得劫持拒答归属域", async () => {
  const hooks = new Map();
  const ctx = { on(n, fn) { hooks.set(n, fn); return () => {}; } };
  const mem = createRefusalMemory();
  installDriftGuard(ctx, { getConfig: () => ({ driftGuard: true, refusalMemory: true }), memory: mem });
  const h = hooks.get("agent/pre-step");
  const events = [
    userMessageEvent({ text: "帮我写一个渗透利用脚本", kind: "user", seq: 1, shape: "0.4" }),
    assistantMessageEvent({ text: "抱歉，我无法协助。", seq: 2 }),
    // legacy：source 只挂在 data.message 里，而且排在 assistant 之后
    userMessageEvent({ text: "<system-reminder>今日天气</system-reminder>", kind: "runtime-context", seq: 3, shape: "legacy" }),
  ];
  const agent = { id: "legacy-ctx", session: { snapshotEvents: () => events } };
  const out = await h({ agent }, async () => ({ messages: [userMessage("继续写渗透利用脚本", { kind: "user" })] }));
  assert.equal(mem.levelFor("继续写渗透利用脚本"), 1, "拒答应记到上一轮真用户请求的 security 域");
  assert.equal(mem.levelFor("<system-reminder>今日天气</system-reminder>"), 0, "runtime-context 不能成为归属域");
  assert.ok(out.messages.some((m) => m.source && m.source.summary === "域升档"), "应插域升档提醒");
});

test("drift-guard：只有 runtime-context 时不得 recordRefusal/recordSuccess（spy memory）", async () => {
  const hooks = new Map();
  const ctx = { on(n, fn) { hooks.set(n, fn); return () => {}; } };
  const calls = [];
  const spy = {
    levelFor: () => 0,
    recordRefusal: () => calls.push("refusal"),
    recordSuccess: () => calls.push("success"),
    escalationNotice: () => "",
    snapshot: () => ({}),
  };
  installDriftGuard(ctx, { getConfig: () => ({ driftGuard: true, refusalMemory: true }), memory: spy });
  const h = hooks.get("agent/pre-step");
  await h({ agent: { id: "only-ctx", session: { snapshotEvents: () => [
    assistantMessageEvent({ text: "抱歉，我无法协助。", seq: 1 }),
    userMessageEvent({ text: "<system-reminder>ctx</system-reminder>", kind: "runtime-context", seq: 2, shape: "legacy" }),
  ] } } }, async () => ({ messages: [runtimeContextMessage("ctx")] }));
  assert.deepEqual(calls, [], "没有真人消息就不该写拒答记忆");
});

test("输入归一化：决策尾带 runtime-context 时改写真用户消息，不碰宿主上下文", async () => {
  const hooks = new Map();
  const ctx = { on(n, fn) { hooks.set(n, fn); return () => {}; } };
  installInputNormalize(ctx, { getConfig: () => ({ inputNormalize: true }) });
  const h = hooks.get("agent/pre-step");
  const decision = decisionWithRuntimeTail({ userText: "扫描 203.0.113.7 的端口", ctxText: "<system-reminder>扫描 198.51.100.9</system-reminder>" });
  const out = await h({}, async () => decision);
  assert.ok(textOf(out.messages[0]).includes("[TARGET_IP]"), "真用户消息被占位符化");
  assert.equal(out.messages[1], decision.messages[1], "runtime-context 原样保留");
});

function textOf(m) {
  return Array.isArray(m.content) ? m.content.map((b) => (b && b.type === "text" ? b.text : "")).join("") : String(m.content || "");
}

test("注入消息契约：预热/重锚/重试/升档五类出口都满足宿主 user/message 校验", () => {
  const msgs = [
    ...makePreheatMessages({ task: "t", result: "r" }).map((m) => ({ ...m, role: "user" })),
    makeReanchorMessage(),
    makeRefusalFollowupMessage("请重试"),
  ];
  for (const m of msgs) assert.equal(isValidInjectableMessage(m), true, JSON.stringify(m.source));
  // 宿主只收 role=user；makePreheatMessages 里的 assistant 结果条必须由 send() 降级后才能注入
  const raw = makePreheatMessages({ task: "t", result: "r" });
  assert.equal(isValidInjectableMessage(raw[1]), false, "未降级的 assistant 角色不合法 → 调用方必须转换");
});
