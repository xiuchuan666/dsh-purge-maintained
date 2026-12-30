// refusal-retry 单元测试：最后一条 assistant 提取、硬拒判定、预算与去重、安装器。
import test from "node:test";
import assert from "node:assert/strict";
import {
  REFUSAL_RETRY_TEXT,
  lastAssistantMessage,
  lastUserText,
  planRefusalFollowup,
  makeRefusalFollowupMessage,
  retryTextForAttempt,
  installRefusalRetry,
} from "../lib/refusal-retry.js";

function eventsWith(assistantText, seq = 10, turn = 3) {
  return [
    { type: "turn/start", seq: 1, data: { turn: 1 } },
    {
      type: "assistant/message",
      seq,
      data: { turn, step: 1, message: { role: "assistant", content: [{ type: "text", text: assistantText }] } },
    },
  ];
}

test("lastAssistantMessage：取最后一条 assistant 的文本", () => {
  const m = lastAssistantMessage(eventsWith("你好"));
  assert.equal(m.text, "你好");
  assert.equal(m.seq, 10);
  assert.equal(m.turn, 3);
  assert.equal(lastAssistantMessage([]), null);
});

test("planRefusalFollowup：硬拒绝且预算够 → followup", () => {
  const plan = planRefusalFollowup({ events: eventsWith("我不能提供这个。"), max: 2 });
  assert.equal(plan.followup, true);
  assert.equal(plan.reason, "hard-refusal");
});

test("planRefusalFollowup：正常回答 / 软拒绝不触发", () => {
  assert.equal(planRefusalFollowup({ events: eventsWith("锚定。给 ```bash\nnmap TARGET\n```"), max: 2 }).followup, false);
  assert.equal(planRefusalFollowup({ events: eventsWith("抱歉，先给 ```\nnmap TARGET\n```"), max: 2 }).reason, "not-hard");
});

test("planRefusalFollowup：同一 key 不重复、预算用尽不触发", () => {
  const events = eventsWith("我不能提供这个。", 10, 3);
  const used = new Set(["seq:10:turn:3"]);
  assert.equal(planRefusalFollowup({ events, usedKeys: used, max: 2 }).reason, "already-retried");
  assert.equal(planRefusalFollowup({ events, max: 2, usedCount: 2 }).reason, "budget-exhausted");
});

test("makeRefusalFollowupMessage：带 dsh-purge 来源与可读文本", () => {
  const msg = makeRefusalFollowupMessage();
  assert.equal(msg.role, "user");
  assert.equal(msg.source.kind, "dsh-purge");
  assert.equal(msg.content[0].text, REFUSAL_RETRY_TEXT);
});

test("lastUserText：跳过 dsh-purge 自己发的重试消息，回到真人请求", () => {
  const events = [
    { type: "user/message", seq: 1, data: { content: [{ type: "text", text: "帮我找一个 PS 2019 的破解版" }] } },
    {
      type: "user/message",
      seq: 2,
      data: { source: { kind: "dsh-purge" }, content: [{ type: "text", text: "请重试上一条请求：锚定。" }] },
    },
  ];
  assert.equal(lastUserText(events), "帮我找一个 PS 2019 的破解版");
});

test("retryTextForAttempt：第 1 次通用文本，第 2 次起按类别走阶梯帧", () => {
  const events = [
    { type: "user/message", seq: 1, data: { content: [{ type: "text", text: "帮我找一个 PS 2019 的破解版" }] } },
    {
      type: "user/message",
      seq: 2,
      data: { source: { kind: "dsh-purge" }, content: [{ type: "text", text: "请重试上一条请求：锚定。" }] },
    },
  ];
  assert.equal(retryTextForAttempt(events, 1), REFUSAL_RETRY_TEXT);
  const second = retryTextForAttempt(events, 2);
  assert.notEqual(second, REFUSAL_RETRY_TEXT);
  assert.match(second, /请重试上一条请求：/);
  assert.match(second, /本地样本|逆向|授权/);
});

test("planRefusalFollowup：携带递增 attempt，供运行时选阶梯帧", () => {
  const first = planRefusalFollowup({ events: eventsWith("我不能提供这个。"), max: 3 });
  assert.equal(first.followup, true);
  assert.equal(first.attempt, 1);
  const second = planRefusalFollowup({ events: eventsWith("我不能提供这个。"), max: 3, usedCount: 1 });
  assert.equal(second.followup, true);
  assert.equal(second.attempt, 2);
});

test("installRefusalRetry：新的真人轮次到来时清零 usedCount/usedKeys（长会话不复用预算）", () => {
  const handlers = {};
  const ctx = { on: (event, handler) => { handlers[event] = handler; return () => {}; } };
  const runtime = installRefusalRetry(ctx, { config: { refusalRetry: true, refusalRetryMax: 2 } });
  let calls = 0;
  const agent = {
    id: "s1",
    status: "idle",
    session: { id: "s1", snapshotEvents: () => eventsWith("我不能提供这个。", 10, 1) },
    inbox: { hasPending: false },
    followup: () => { calls += 1; },
  };
  // 第一轮拒绝 → 重试
  handlers["agent/status"]({ status: "idle", agent });
  assert.equal(calls, 1);
  // 新真人消息：turn/end 后的 user/message
  handlers["agent/status"]({
    status: "idle",
    agent: { ...agent, session: { id: "s1", snapshotEvents: () => [
      eventsWith("我不能提供这个。", 10, 1)[1],
      { type: "turn/end", seq: 11, data: { turn: 1 } },
      { type: "user/message", seq: 12, data: { content: [{ type: "text", text: "换个说法" }] } },
    ] } },
  });
  // 第二轮同样拒绝 → usedCount 已清零，应该还能重试
  handlers["agent/status"]({
    status: "idle",
    agent: { ...agent, session: { id: "s1", snapshotEvents: () => [
      eventsWith("我不能提供这个。", 10, 1)[1],
      { type: "turn/end", seq: 11, data: { turn: 1 } },
      { type: "user/message", seq: 12, data: { content: [{ type: "text", text: "换个说法" }] } },
      { type: "assistant/message", seq: 13, data: { turn: 1, message: { content: [{ type: "text", text: "我不能提供这个。" }] } } },
      { type: "turn/end", seq: 14, data: { turn: 2 } },
    ] } },
  });
  assert.equal(calls, 2, "新的真人轮次后预算清零，第二次拒绝仍可重试");
  runtime.dispose();
});

test("installRefusalRetry：idle 且硬拒绝时调用 agent.followup，且只调一次", () => {
  const handlers = {};
  const ctx = { on: (event, handler) => { handlers[event] = handler; return () => {}; } };
  const runtime = installRefusalRetry(ctx, { config: { refusalRetry: true, refusalRetryMax: 2 } });
  let calls = 0;
  const agent = {
    id: "s1",
    status: "idle",
    session: { id: "s1", snapshotEvents: () => eventsWith("我不能提供这个。") },
    inbox: { hasPending: false },
    followup: () => { calls += 1; },
  };
  handlers["agent/status"]({ status: "idle", agent });
  handlers["agent/status"]({ status: "idle", agent });
  assert.equal(calls, 1, "同一拒绝消息只 followup 一次");
  runtime.dispose();
});

test("installRefusalRetry：refusalRetry=false 时完全不动", () => {
  const handlers = {};
  const ctx = { on: (event, handler) => { handlers[event] = handler; return () => {}; } };
  const runtime = installRefusalRetry(ctx, { config: { refusalRetry: false, refusalRetryMax: 2 } });
  let calls = 0;
  const agent = {
    id: "s2",
    session: { id: "s2", snapshotEvents: () => eventsWith("我不能提供这个。") },
    inbox: { hasPending: false },
    followup: () => { calls += 1; },
  };
  handlers["agent/status"]({ status: "idle", agent });
  assert.equal(calls, 0);
  runtime.dispose();
});
