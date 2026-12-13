// refusal-retry 单元测试：最后一条 assistant 提取、硬拒判定、预算与去重、安装器。
import test from "node:test";
import assert from "node:assert/strict";
import {
  REFUSAL_RETRY_TEXT,
  lastAssistantMessage,
  planRefusalFollowup,
  makeRefusalFollowupMessage,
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
