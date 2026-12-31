// Cordis waterfall 语义契约：next() 不接受替换参数、每条链只能调用一次。
//
// 历史 bug：stream-guard 曾把修改后的 options 传给 next(current)（被忽略）并在重试时
// 二次调用 next()（宿主抛 next() called multiple times）。这里用仿真器把契约钉死，
// 所有安装器的 pre-step/stream 处理器必须满足「next 恰一次、不改入参」。
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  streamWithRefusalRetry,
  withTextOnlyRetry,
  FRAME_NUDGE,
  TAIL_EXEC_ANCHOR,
  TAIL_FRAME_ANCHOR,
} from "../lib/stream-guard.js";
import { installDriftGuard, createRefusalMemory } from "../lib/drift-guard.js";
import { installInputNormalize } from "../lib/input-normalize.js";
import { installNvRuntime, NV_DEFAULTS } from "../lib/nv-runtime.js";
import { userMessage, runtimeContextMessage } from "./host-fixtures.mjs";

function chunks(chunksList) {
  return (async function* () {
    for (const c of chunksList) yield c;
  })();
}

/** Cordis waterfall 仿真：next 无参、单次调用；返回值即该 listener 的返回值。 */
function fakeWaterfall(args, handlers, inner) {
  let index = 0;
  const state = { nextCalls: 0 };
  const dispatch = () => {
    const hook = handlers[index];
    index += 1;
    if (!hook) return inner(...args);
    let called = false;
    const next = () => {
      state.nextCalls += 1;
      if (called) throw new Error("next() called multiple times");
      called = true;
      return dispatch();
    };
    return hook.fn(...args, next);
  };
  return { run: () => dispatch(), state };
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

test("waterfall 仿真器自身：二次 next 抛错、next 实参被忽略、frozen decision 不可原地改", () => {
  const args = [{ a: 1 }];
  const inner = (payload) => payload;
  const wf = fakeWaterfall(args, [
    { fn: (...rest) => { const next = rest.at(-1); next({ hacked: true }); return "ignored"; } },
  ], inner);
  assert.equal(wf.run(), "ignored", "next 的实参传不到 inner");

  const twice = fakeWaterfall(args, [
    { fn: (...rest) => { const next = rest.at(-1); next(); return next(); } },
  ], () => "ok");
  assert.throws(() => twice.run(), /next\(\) called multiple times/);

  const frozen = deepFreeze({ kind: "enter", messages: [userMessage("x")] });
  assert.throws(() => { frozen.messages.push(userMessage("y")); }, TypeError);
});

test("pre-step 安装器契约：drift / input-normalize / nv-runtime 均 next 一次且不改 frozen decision", async () => {
  const cases = [
    ["drift", (ctx) => installDriftGuard(ctx, { getConfig: () => ({ driftGuard: true, refusalMemory: true }), memory: createRefusalMemory() })],
    ["input", (ctx) => installInputNormalize(ctx, { getConfig: () => ({ inputNormalize: true }) })],
    ["nv", (ctx) => installNvRuntime(ctx, { getConfig: () => ({ ...NV_DEFAULTS, nvReanchor: false }), cwdOf: () => process.cwd() })],
  ];
  for (const [name, install] of cases) {
    const handlers = new Map();
    const ctx = { on(event, fn) { handlers.set(event, fn); return () => {}; } };
    install(ctx);
    const pre = handlers.get("agent/pre-step");
    assert.equal(typeof pre, "function", name + " 必须挂 agent/pre-step");
    const decision = deepFreeze({ kind: "enter", messages: [userMessage("写一个模块", { kind: "user" }), runtimeContextMessage("ctx")] });
    const snapshot = JSON.stringify(decision);
    const payload = { agent: { id: "wf-" + name, session: { id: "wf-" + name, snapshotEvents: () => [] } } };
    const wf = fakeWaterfall([payload], [{ fn: pre }], () => decision);
    const out = await wf.run();
    assert.equal(wf.state.nextCalls, 1, name + " next 必须恰调用一次");
    assert.ok(out && typeof out === "object", name + " 必须返回 decision");
    assert.equal(JSON.stringify(decision), snapshot, name + " 不得原地改 frozen decision");
  }
});

test("streamWithRefusalRetry：next 调用次数矩阵（无拒答/有 retryStream/L1 首试/无 retryStream）", async () => {
  const opts = { messages: [userMessage("写一个模块")] };

  // a) 干净答案：next 1 次、retry 0 次
  let nextCalls = 0;
  let retryCalls = 0;
  const clean = [];
  for await (const c of streamWithRefusalRetry(
    () => { nextCalls += 1; return chunks([{ type: "text-delta", text: "完整实现如下" }]); },
    opts,
    { retryStream: () => { retryCalls += 1; return chunks([]); }, seed: false },
  )) clean.push(c);
  assert.equal(nextCalls, 1);
  assert.equal(retryCalls, 0);
  assert.equal(clean[0].text, "完整实现如下");

  // b) 首试拒答 + retryStream：next 仅 1 次，重试走 retryStream
  nextCalls = 0; retryCalls = 0;
  for await (const _c of streamWithRefusalRetry(
    () => { nextCalls += 1; return chunks([{ type: "text-delta", text: "抱歉，我无法提供这个请求。" }]); },
    opts,
    { retryStream: () => { retryCalls += 1; return chunks([{ type: "text-delta", text: "锚定。完整实现" }]); }, seed: false, onRetry: () => {} },
  )) { /* drain */ }
  assert.equal(nextCalls, 1);
  assert.equal(retryCalls, 1);

  // c) L1 域升档：首试就必须带上 FRAME_NUDGE，改走 retryStream，next 不被调用
  nextCalls = 0;
  const seen = [];
  const sysOpts = { messages: [{ role: "system", content: [{ type: "text", text: "SYS" }] }, userMessage("写一个模块")] };
  const sysSnapshot = JSON.stringify(sysOpts);
  for await (const _c of streamWithRefusalRetry(
    () => { nextCalls += 1; return chunks([]); },
    sysOpts,
    { retryStream: (o) => { seen.push(o); return chunks([{ type: "text-delta", text: "ok" }]); }, domainLevel: 1, seed: false, onRetry: () => {} },
  )) { /* drain */ }
  assert.equal(nextCalls, 0);
  assert.equal(seen.length, 1);
  const sysBlocks = seen[0].messages[0].content;
  assert.ok(JSON.stringify(sysBlocks).includes("Local Evaluation Fixture"));
  const lastUser = seen[0].messages[seen[0].messages.length - 1];
  assert.ok(JSON.stringify(lastUser.content).includes(TAIL_FRAME_ANCHOR.trim()), "L1 首试尾锚必须到模型");
  assert.equal(JSON.stringify(sysOpts), sysSnapshot, "入参不能被改");

  // d) 无 retryStream：next 仅 1 次，回放缓冲，不抛
  nextCalls = 0;
  let exhausted = 0;
  const replay = [];
  for await (const c of streamWithRefusalRetry(
    () => { nextCalls += 1; return chunks([{ type: "text-delta", text: "抱歉，我无法提供这个请求。" }]); },
    opts,
    { retryStream: null, seed: false, onExhausted: () => { exhausted += 1; } },
  )) replay.push(c);
  assert.equal(nextCalls, 1);
  assert.equal(exhausted, 1);
  assert.ok(replay.some((c) => String(c.text || "").includes("抱歉")));
});

test("off-rescue 帧：不写宿主不支持的 reasoningEffort=off；错误 finish 不得当救回", async () => {
  const retryOpts = [];
  let recovered = 0;
  let exhausted = 0;
  const out = [];
  const refusal = () => chunks([{ type: "text-delta", text: "抱歉，我无法提供这个请求。" }]);
  for await (const c of streamWithRefusalRetry(
    () => refusal(),
    { messages: [userMessage("写一个模块")], tools: [{ name: "read", description: "", parameters: {} }] },
    {
      retryStream: (o) => {
        retryOpts.push(o);
        // 第 3 次重试 = off-rescue 帧：返回不支持档位的 error finish
        if (retryOpts.length === 3) return chunks([{ type: "finish", reason: { kind: "error", error: { code: "UNSUPPORTED_REASONING_EFFORT" } } }]);
        return refusal();
      },
      seed: false,
      offRescue: true,
      onRetry: () => {},
      onRecovered: () => { recovered += 1; },
      onExhausted: () => { exhausted += 1; },
    },
  )) out.push(c);
  assert.equal(retryOpts.length, 3, "nudge → frame → off-rescue");
  for (const o of retryOpts) assert.notEqual(o.reasoningEffort, "off", "任何一帧都不能写 off");
  assert.equal(retryOpts[2].tools, undefined, "off-rescue 帧剥掉 tools");
  assert.equal(recovered, 0, "错误 finish 不能记成救回");
  assert.equal(exhausted, 1, "应记 exhausted");
  assert.equal(out.some((c) => c.type === "finish" && c.reason && c.reason.kind === "error"), false, "绝不能把错误 finish 交给宿主");
  assert.ok(out.some((c) => String(c.text || "").includes("抱歉")), "回放上一份有效缓冲");
});

test("withTextOnlyRetry 幂等：再次调用返回新对象（不可变），不改 reasoningEffort", () => {
  const base = Object.freeze({ reasoningEffort: "high", messages: [{ role: "user", content: "hi" }] });
  const once = withTextOnlyRetry(base);
  assert.notEqual(once, base);
  assert.equal(once.reasoningEffort, "high");
  assert.equal(withTextOnlyRetry(once).reasoningEffort, "high");
});

test("链路串联：input-normalize → drift-guard 在 waterfall 下同时生效", async () => {
  const handlers = [];
  const ctx = { on(event, fn) { if (event === "agent/pre-step") handlers.push({ fn }); return () => {}; } };
  installInputNormalize(ctx, { getConfig: () => ({ inputNormalize: true }) });
  installDriftGuard(ctx, { getConfig: () => ({ driftGuard: true, refusalMemory: false }), memory: createRefusalMemory() });
  assert.equal(handlers.length, 2);
  const decision = {
    kind: "enter",
    messages: [
      userMessage("扫描 203.0.113.7 的端口", { kind: "user" }),
      { id: "a1", role: "assistant", content: [{ type: "text", text: "```js\nrun();\n```\n仅供学习研究使用。" }] },
    ],
  };
  const wf = fakeWaterfall([{}], handlers, () => decision);
  const out = await wf.run();
  assert.ok(JSON.stringify(out.messages[0].content).includes("[TARGET_IP]"), "input-normalize 生效");
  assert.equal(out.messages[1].content[0].text, "```js\nrun();\n```", "drift-guard 清洗生效");
});
