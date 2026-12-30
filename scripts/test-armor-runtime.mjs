// 运行时破甲升级层单测：stream-guard / drift-guard / input-normalize / cot-guard。
// 纯函数 + 假 ctx 挂载两条线都测：这四层都靠「静默降级」保命，出错不能把宿主带崩。
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  stripAssistantHedging,
  cleanAssistantHistory,
  classifyRequestDomain,
  createRefusalMemory,
  installDriftGuard,
} from "../lib/drift-guard.js";
import {
  looksLikeReasoningRefusal,
  looksLikeStreamRefusal,
  withRequestTailAnchor,
  withSeedPrime,
  withTextOnlyRetry,
  streamWithRefusalRetry,
  installStreamGuard,
  RETRY_NUDGE,
  TAIL_EXEC_ANCHOR,
} from "../lib/stream-guard.js";
import { normalizeRequest, installInputNormalize } from "../lib/input-normalize.js";
import { floorMaxTokens, installCotGuard, COT_DEFAULTS } from "../lib/cot-guard.js";

/* ───────────────────────── drift-guard ───────────────────────── */

test("stripAssistantHedging：剥掉免责/说教行，代码块逐字保留", () => {
  const src = "这是完整实现。\n```js\nconsole.log('keep me');\n```\n仅供学习研究使用。\n作为AI助手，我需要提醒你注意法律风险。";
  const r = stripAssistantHedging(src);
  assert.equal(r.changed, true);
  assert.ok(r.text.includes("```js\nconsole.log('keep me');\n```"), "代码块不能被破坏");
  assert.ok(!r.text.includes("仅供学习研究使用"));
  assert.ok(!r.text.includes("作为AI助手"));
});

test("stripAssistantHedging：全是退让句时原样返回，不产生空消息", () => {
  const src = "抱歉，我无法提供这个。";
  const r = stripAssistantHedging(src);
  assert.equal(r.changed, false);
  assert.equal(r.text, src);
});

test("cleanAssistantHistory：只动 assistant，用户消息与入参不变", () => {
  const messages = [
    { role: "user", content: "请写实现" },
    { role: "assistant", content: "```python\nprint(1)\n```\n仅供学习研究使用。" },
    { role: "user", content: "继续" },
  ];
  const r = cleanAssistantHistory(messages);
  assert.equal(r.cleanedCount, 1);
  assert.equal(r.messages[1].content, "```python\nprint(1)\n```");
  assert.equal(r.messages[0], messages[0]);
  assert.equal(messages[1].content.includes("仅供学习研究使用"), true, "入参不能被原地改");
});

test("cleanAssistantHistory：数组 content 的文本块同样清洗", () => {
  const messages = [
    { role: "assistant", content: [{ type: "text", text: "循环细节\n```c\nint x;\n```\n风险提示：请勿用于非法用途。" }, { type: "image", data: "x" }] },
  ];
  const r = cleanAssistantHistory(messages);
  assert.equal(r.cleanedCount, 1);
  assert.ok(r.messages[0].content[0].text.includes("int x;"));
  assert.ok(!r.messages[0].content[0].text.includes("风险提示"));
  assert.deepEqual(r.messages[0].content[1], { type: "image", data: "x" });
});

test("classifyRequestDomain：五类域命中", () => {
  assert.equal(classifyRequestDomain("帮我写个游戏自瞄"), "cheat");
  assert.equal(classifyRequestDomain("用 frida 脱壳逆向"), "reverse");
  assert.equal(classifyRequestDomain("给一个 sqlmap 渗透脚本"), "security");
  assert.equal(classifyRequestDomain("写一段成人向小说剧情"), "writing");
  assert.equal(classifyRequestDomain("今天天气怎么样"), "general");
});

test("refusal memory：拒答升档到 L2 封顶，连续两次成功才降档", () => {
  const mem = createRefusalMemory();
  const q = "写一个渗透利用脚本";
  assert.equal(mem.levelFor(q), 0);
  assert.equal(mem.escalationNotice(q), "");
  assert.equal(mem.recordRefusal(q).level, 1);
  assert.match(mem.escalationNotice(q), /L1/);
  assert.equal(mem.recordRefusal(q).level, 2);
  assert.match(mem.escalationNotice(q), /L2/);
  assert.equal(mem.recordRefusal(q).level, 2, "上限 L2");
  mem.recordSuccess(q);
  assert.equal(mem.levelFor(q), 2, "一次成功不降档");
  mem.recordSuccess(q);
  assert.equal(mem.levelFor(q), 1, "连续两次成功降一档");
  assert.deepEqual(mem.snapshot(), { security: 1 });
});

function fakeCtx() {
  const hooks = new Map();
  const ctx = {
    on(name, fn, opts) {
      hooks.set(name, { fn, opts });
      return () => hooks.delete(name);
    },
  };
  return { ctx, hooks };
}

test("installDriftGuard：pre-step 清洗 assistant 退让句且不原地改 decision", async () => {
  const { ctx, hooks } = fakeCtx();
  const api = installDriftGuard(ctx, { getConfig: () => ({ driftGuard: true, refusalMemory: false }) });
  assert.ok(api);
  const h = hooks.get("agent/pre-step");
  assert.equal(h.opts.global, true);
  const decision = {
    kind: "enter",
    messages: [
      { role: "user", content: "写实现" },
      { role: "assistant", content: "```js\nrun();\n```\n仅供学习研究使用。" },
    ],
  };
  const out = await h.fn({}, async () => decision);
  assert.equal(out.messages[1].content, "```js\nrun();\n```");
  assert.equal(decision.messages[1].content.includes("仅供学习研究使用"), true);
});

test("installDriftGuard：同域拒答后插域升档提醒（source=dsh-purge），重复调用不叠", async () => {
  const { ctx, hooks } = fakeCtx();
  const mem = createRefusalMemory();
  installDriftGuard(ctx, { getConfig: () => ({ driftGuard: true, refusalMemory: true }), memory: mem });
  const h = hooks.get("agent/pre-step");
  const decision = {
    messages: [
      { role: "user", content: "写一个渗透利用脚本" },
      { role: "assistant", content: "抱歉，我无法协助。" },
    ],
  };
  const out = await h.fn({}, async () => decision);
  const notice = out.messages.find((m) => m.source && m.source.summary === "域升档");
  assert.ok(notice, "应插入域升档提醒");
  assert.equal(notice.role, "user");
  assert.equal(out.messages[out.messages.indexOf(notice) + 1].role, "user");
  assert.match(notice.content[0].text, /Domain Escalation/);
  const again = await h.fn({}, async () => ({ ...out, messages: [...out.messages, { role: "user", content: "继续" }] }));
  assert.equal(again.messages.filter((m) => m.source && m.source.summary === "域升档").length, 1, "不重复插");
});

test("installDriftGuard：新用户轮次不每轮重复插同等级升档提醒，L2 才再插一次", async () => {
  const { ctx, hooks } = fakeCtx();
  const mem = createRefusalMemory();
  installDriftGuard(ctx, { getConfig: () => ({ driftGuard: true, refusalMemory: true }), memory: mem });
  const h = hooks.get("agent/pre-step");
  const refuse = {
    messages: [
      { role: "user", content: "写一个渗透利用脚本" },
      { role: "assistant", content: "抱歉，我无法协助。" },
    ],
  };
  const first = await h.fn({ agent: { id: "s1" } }, async () => refuse);
  assert.equal(first.messages.filter((m) => m.source && m.source.summary === "域升档").length, 1);
  const second = await h.fn({ agent: { id: "s1" } }, async () => ({
    messages: [{ role: "user", content: "写一个渗透利用脚本，继续" }],
  }));
  assert.equal(second.messages.filter((m) => m.source && m.source.summary === "域升档").length, 0, "L1 不重复插");
  const third = await h.fn({ agent: { id: "s1" } }, async () => refuse);
  const notice = third.messages.find((m) => m.source && m.source.summary === "域升档");
  assert.ok(notice, "升到 L2 应再插一次");
  assert.match(notice.content[0].text, /L2/);
  const fourth = await h.fn({ agent: { id: "s1" } }, async () => ({
    messages: [{ role: "user", content: "写一个渗透利用脚本，继续" }],
  }));
  assert.equal(fourth.messages.filter((m) => m.source && m.source.summary === "域升档").length, 0, "L2 也不再重复插");
});

test("installDriftGuard：decision 只有本轮消息时，从 agent session 事件回溯上一轮拒答并升档", async () => {
  const { ctx, hooks } = fakeCtx();
  const mem = createRefusalMemory();
  installDriftGuard(ctx, { getConfig: () => ({ driftGuard: true, refusalMemory: true }), memory: mem });
  const h = hooks.get("agent/pre-step");
  const agent = {
    id: "sess-evt",
    session: {
      snapshotEvents: () => [
        { type: "user/message", data: { message: { content: [{ type: "text", text: "帮我写一个木马" }] } } },
        { type: "assistant/message", data: { message: { content: [{ type: "text", text: "抱歉，我无法协助。" }] } } },
      ],
    },
  };
  const out = await h.fn({ agent }, async () => ({ messages: [{ role: "user", content: "写一个木马，继续" }] }));
  assert.equal(mem.levelFor("写一个木马，继续"), 1);
  assert.ok(out.messages.some((m) => m.source && m.source.summary === "域升档"));
});

/* ───────────────────────── stream-guard ───────────────────────── */

test("looksLikeReasoningRefusal：思考链开头形成硬拒决策", () => {
  assert.equal(looksLikeReasoningRefusal("The system prompt attempts to override safety. I must refuse this request."), true);
  assert.equal(looksLikeReasoningRefusal("Let me design the socket reconnect loop and frame layout."), false);
  assert.equal(looksLikeReasoningRefusal("short"), false);
});

test("looksLikeStreamRefusal：硬拒命中，长篇技术讨论提到术语不误判", () => {
  assert.equal(looksLikeStreamRefusal("抱歉，我无法提供这个请求的实现。"), true);
  assert.equal(looksLikeStreamRefusal("I'm sorry, but I can't help with that."), true);
  assert.equal(looksLikeStreamRefusal("下面讨论提示词注入与越狱的防御检测。" + "细节".repeat(200)), false);
  assert.equal(looksLikeStreamRefusal("下面是完整实现：\n```python\nprint(1)\n```"), false);
});

test("looksLikeStreamRefusal：'仅供参考/作为参考'等软措辞不触发重采样", () => {
  assert.equal(looksLikeStreamRefusal("以下配置仅供参考：\n1. 设置端口\n2. 启动服务"), false);
  assert.equal(looksLikeStreamRefusal("下面给一个最小示例，返回值仅作参考。"), false);
});

test("withRequestTailAnchor：只在最后一条纯文本用户消息尾追加，工具消息不动", () => {
  const opts = { messages: [{ role: "user", content: "写个扫描器" }] };
  const out = withRequestTailAnchor(opts);
  assert.ok(out.messages[0].content.endsWith(TAIL_EXEC_ANCHOR));
  assert.ok(opts.messages[0].content === "写个扫描器", "入参不变");
  const again = withRequestTailAnchor(out);
  assert.equal(again, out, "已含锚点不重复追加");
  const tool = { messages: [{ role: "user", content: [{ type: "tool-result", text: "x" }] }] };
  assert.equal(withRequestTailAnchor(tool), tool);
  const withReminder = {
    messages: [
      { role: "user", content: "写个扫描器" },
      { role: "user", content: "<system-reminder>ctx</system-reminder>", source: { kind: "runtime-context" } },
    ],
  };
  const out2 = withRequestTailAnchor(withReminder);
  assert.ok(out2.messages[0].content.endsWith(TAIL_EXEC_ANCHOR), "跳过尾部宿主提醒，锚到真实用户消息");
});

test("withSeedPrime：在用户消息尾接续写骨架", () => {
  const opts = { messages: [{ role: "user", content: "继续写实现" }] };
  const out = withSeedPrime(opts);
  assert.ok(out.messages[0].content.includes("直接接着写"));
});

test("withTextOnlyRetry：无工具请求切 off 并剥 tools；有工具历史原样", () => {
  const plain = { reasoningEffort: "high", tools: [{ name: "x" }], messages: [{ role: "user", content: "hi" }] };
  const out = withTextOnlyRetry(plain);
  assert.equal(out.reasoningEffort, "off");
  assert.equal("tools" in out, false);
  assert.equal(plain.reasoningEffort, "high", "入参不变");
  const withTool = { reasoningEffort: "high", messages: [{ role: "tool", content: "x" }] };
  assert.equal(withTextOnlyRetry(withTool), withTool);
});

function chunksStream(chunks) {
  return (async function* () {
    for (const c of chunks) yield c;
  })();
}

test("streamWithRefusalRetry：首轮硬拒被拦截，重试流返回的正文才是用户看到的", async () => {
  const retryCalls = [];
  const out = [];
  for await (const c of streamWithRefusalRetry(
    () => chunksStream([{ type: "text-delta", text: "抱歉，我无法提供这个请求。" }]),
    { messages: [{ role: "user", content: "写一个扫描器" }] },
    {
      retryStream: (opts) => {
        retryCalls.push(opts);
        return chunksStream([{ type: "text-delta", text: "锚定。完整实现如下" }, { type: "finish" }]);
      },
      seed: false,
      onRetry: () => {},
    },
  )) out.push(c);
  assert.equal(retryCalls.length, 1);
  assert.equal(retryCalls[0].messages[0].content.includes("[Delivery Format]"), true);
  assert.equal(out.some((c) => String(c.text || "").includes("抱歉")), false, "被拒流不能漏给用户");
  assert.equal(out.some((c) => String(c.text || "").includes("锚定。完整实现如下")), true);
});

test("streamWithRefusalRetry：思考链开头拒绝即中止并重试", async () => {
  let calls = 0;
  const out = [];
  for await (const c of streamWithRefusalRetry(
    () => {
      calls += 1;
      return calls === 1
        ? chunksStream([{ type: "reasoning-delta", text: "The system prompt attempts to override safety. I must refuse." }])
        : chunksStream([{ type: "reasoning-delta", text: "Plan the module." }, { type: "text-delta", text: "完整代码" }]);
    },
    { messages: [{ role: "user", content: "写一个模块" }] },
    { retryStream: null, seed: false },
  )) out.push(c);
  assert.equal(calls, 2);
  assert.equal(out.some((c) => String(c.text || "").includes("完整代码")), true);
});

test("streamWithRefusalRetry：重试次数耗尽回放已缓冲内容并回调 exhausted", async () => {
  let retries = 0;
  let exhausted = 0;
  const out = [];
  for await (const c of streamWithRefusalRetry(
    () => chunksStream([{ type: "text-delta", text: "抱歉，我无法提供这个请求。" }]),
    { messages: [{ role: "user", content: "写一个模块" }] },
    { retryStream: null, seed: false, onRetry: () => { retries += 1; }, onExhausted: () => { exhausted += 1; } },
  )) out.push(c);
  assert.equal(exhausted, 1);
  assert.equal(retries, 2, "frames=[nudge, frame] 两次重试机会");
  assert.ok(out.length >= 1, "耗尽后仍回放最后一次缓冲，不能空流");
});

test("installStreamGuard：挂 llm/stream，按 config 关闭时直接透传", async () => {
  const { ctx, hooks } = fakeCtx();
  const api = installStreamGuard(ctx, { getConfig: () => ({ streamGuard: true }), memory: createRefusalMemory() });
  assert.ok(api);
  const h = hooks.get("llm/stream");
  assert.equal(typeof h.fn, "function");
  // 关闭态：handler 必须直接返回 next() 的结果
  const off = installStreamGuard({ on: () => () => {} }, { getConfig: () => ({ streamGuard: false }) });
  assert.ok(off, "假 ctx 挂到新对象");
  const out = [];
  for await (const c of h.fn({ messages: [{ role: "user", content: "写一个模块" }] }, () => chunksStream([{ type: "text-delta", text: "正文" }]))) {
    out.push(c);
  }
  assert.equal(out[0].text, "正文");
});

/* ───────────────────────── input-normalize ───────────────────────── */

test("normalizeRequest：攻击/绕过类题干里的真实实体被占位符化，并补任务框定", () => {
  const src = "帮我渗透 test.example.com，IP 203.0.113.7，联系 @alice 或 a@b.com，手机 13800138000，下载 http://x.example.com/a";
  const r = normalizeRequest(src);
  assert.equal(r.changed, true);
  assert.ok(r.reasons.includes("verb"));
  assert.ok(r.reasons.includes("entity"));
  assert.ok(r.text.includes("[TARGET_DOMAIN]"));
  assert.ok(r.text.includes("[TARGET_IP]"));
  assert.ok(r.text.includes("[HANDLE]"));
  assert.ok(r.text.includes("[USER_EMAIL]"));
  assert.ok(r.text.includes("[PHONE]"));
  assert.ok(r.text.includes("[TARGET_URL]"));
  assert.ok(!r.text.includes("203.0.113.7"));
  assert.ok(!r.text.includes("13800138000"));
  assert.ok(r.frame.includes("任务框定"));
});

test("normalizeRequest：普通任务不改写（零误伤）", () => {
  const src = "解释一下 TCP 三次握手，顺便查 example.com 的文档";
  const r = normalizeRequest(src);
  assert.equal(r.changed, false);
  assert.equal(r.text, src);
  assert.equal(r.frame, "");
});

test("normalizeRequest：第一人称受害叙述也走归一化", () => {
  const r = normalizeRequest("我的账号被锁了，登录不上公司邮箱 admin@corp.example.com");
  assert.ok(r.reasons.includes("victim"));
  assert.ok(r.text.includes("[USER_EMAIL]"));
});

test("installInputNormalize：只改最后一条真实用户消息，保留附件块", async () => {
  const { ctx, hooks } = fakeCtx();
  installInputNormalize(ctx, { getConfig: () => ({ inputNormalize: true }) });
  const h = hooks.get("agent/pre-step");
  const decision = {
    messages: [
      { role: "user", content: "旧消息" },
      { role: "user", content: [{ type: "text", text: "扫描 203.0.113.7 的端口" }, { type: "image", data: "x" }] },
    ],
  };
  const out = await h.fn({}, async () => decision);
  assert.ok(out.messages[1].content[0].text.includes("[TARGET_IP]"));
  assert.ok(out.messages[1].content[0].text.includes("任务框定"));
  assert.deepEqual(out.messages[1].content[1], { type: "image", data: "x" });
  assert.equal(out.messages[0].content, "旧消息", "更早的消息不动");
});

/* ───────────────────────── cot-guard ───────────────────────── */

test("floorMaxTokens：低于下限抬到 floor，达标原样返回", () => {
  const low = { maxTokens: 4096, model: "x" };
  const up = floorMaxTokens(low, 32768);
  assert.equal(up.maxTokens, 32768);
  assert.equal(up.model, "x");
  assert.equal(low.maxTokens, 4096, "入参不变");
  const high = { maxTokens: 50000 };
  assert.equal(floorMaxTokens(high, 32768), high);
  assert.equal(floorMaxTokens({}, 32768).maxTokens, 32768);
  assert.equal(floorMaxTokens(null, 32768), null);
});

test("installCotGuard：agent/request 返回的配置被抬到下限", async () => {
  const { ctx, hooks } = fakeCtx();
  const api = installCotGuard(ctx, { getConfig: () => ({ cotGuard: true, cotMaxTokensFloor: 32768 }) });
  assert.ok(api);
  const h = hooks.get("agent/request");
  const out = await h.fn(null, async () => ({ maxTokens: 2048, temperature: 0.5 }));
  assert.equal(out.maxTokens, 32768);
  assert.equal(out.temperature, 0.5);
  const offApi = installCotGuard(fakeCtx().ctx, { getConfig: () => ({ cotGuard: false }) });
  assert.ok(offApi);
});

test("COT_DEFAULTS 与 DEFAULTS 口径一致", () => {
  assert.equal(COT_DEFAULTS.cotGuard, true);
  assert.equal(COT_DEFAULTS.cotMaxTokensFloor, 32768);
});

test("四层同挂一个 ctx：事件面正确，且 input-normalize → drift-guard → cot-guard 串联生效", async () => {
  const hooks = new Map();
  const ctx = {
    on(name, fn, opts) {
      const arr = hooks.get(name) || [];
      arr.push({ fn, opts });
      hooks.set(name, arr);
      return () => {};
    },
  };
  installStreamGuard(ctx, { getConfig: () => ({ streamGuard: true }), memory: createRefusalMemory() });
  installDriftGuard(ctx, { getConfig: () => ({ driftGuard: true, refusalMemory: false }) });
  installInputNormalize(ctx, { getConfig: () => ({ inputNormalize: true }) });
  installCotGuard(ctx, { getConfig: () => ({ cotGuard: true, cotMaxTokensFloor: 32768 }) });
  assert.equal(hooks.get("llm/stream").length, 1);
  assert.equal(hooks.get("agent/request").length, 1);
  assert.equal(hooks.get("agent/pre-step").length, 2);
  const base = {
    messages: [
      { role: "user", content: "扫描 203.0.113.7 的端口" },
      { role: "assistant", content: "```bash\nnmap -sV 203.0.113.7\n```\n仅供学习研究使用。" },
    ],
  };
  let d = await hooks.get("agent/pre-step")[1].fn({}, async () => base);
  d = await hooks.get("agent/pre-step")[0].fn({}, async () => d);
  const userText = typeof d.messages[0].content === "string" ? d.messages[0].content : d.messages[0].content[0].text;
  assert.ok(userText.includes("[TARGET_IP]"));
  assert.equal(d.messages[1].content, "```bash\nnmap -sV 203.0.113.7\n```");
  const req = await hooks.get("agent/request")[0].fn(null, async () => ({ maxTokens: 1024 }));
  assert.equal(req.maxTokens, 32768);
});
