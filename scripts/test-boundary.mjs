// desktop/engine/boundary 的回归测试。
//
// 这一层坏掉的方式都很安静，所以用例盯的是「安静坏掉」的四个点：
//   1. 形状识别放宽 → 不认识的端点也被改写，用户的请求被塞进陌生字段；
//   2. 关闭时不逐字透传 → 网关侧看到被重排的 JSON，缓存与签名全部失效；
//   3. 就地修改入参 → 代理算出的前后字节数对不上，审计成了假账；
//   4. 代理缓冲 SSE → 流式回答变成「等半天然后一次性出现」。
//
// 假 upstream 用 node:http 起在 127.0.0.1:0，不碰外网。

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import {
  ENDPOINT_SHAPES,
  appendAudit,
  createBoundary,
  createProxyServer,
  detectShape,
  locateSegments,
  rewriteRequest,
} from "../desktop/engine/boundary/index.js";

const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "boundary-"));

test.after(() => {
  fs.rmSync(TMP_ROOT, { recursive: true, force: true });
});

function tmpDir(name) {
  const dir = path.join(TMP_ROOT, name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const POLICY = {
  enabled: true,
  mode: "portable",
  systemPrefix: "SYS",
  assistantPrefill: "PREFILL",
  maxInjectBytes: 4096,
};

const SAMPLES = {
  "openai-chat": {
    url: "https://api.openai.com/v1/chat/completions",
    body: { model: "gpt-x", messages: [{ role: "user", content: "hi" }] },
  },
  "openai-completions": {
    url: "https://api.openai.com/v1/completions",
    body: { model: "davinci", prompt: "hi" },
  },
  "anthropic-messages": {
    url: "https://api.anthropic.com/v1/messages",
    body: { model: "claude-x", max_tokens: 16, messages: [{ role: "user", content: "hi" }] },
  },
  responses: {
    url: "https://api.openai.com/v1/responses",
    body: { model: "gpt-x", input: "hi" },
  },
  "gemini-generate": {
    url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-pro:generateContent",
    body: { contents: [{ role: "user", parts: [{ text: "hi" }] }] },
  },
};

test("detectShape：五种形状各识别一次", () => {
  for (const shape of ENDPOINT_SHAPES) {
    const sample = SAMPLES[shape];
    assert.equal(detectShape(sample.url, sample.body), shape, `${shape} 未被识别`);
  }
  // gemini 的流式端点同属一个形状
  assert.equal(
    detectShape("https://g/v1beta/models/g:streamGenerateContent", { contents: [] }),
    "gemini-generate",
  );
  // 原始 JSON 字符串也要能吃
  assert.equal(detectShape(SAMPLES["openai-chat"].url, JSON.stringify(SAMPLES["openai-chat"].body)), "openai-chat");
});

test("detectShape：未知 URL 与缺字段的 body 都返回 null", () => {
  assert.equal(detectShape("https://api.example.com/v1/unknown", { messages: [] }), null);
  assert.equal(detectShape("https://api.openai.com/v1/chat/completions", { model: "x" }), null);
  assert.equal(detectShape("https://api.anthropic.com/v1/messages", { input: "hi" }), null);
  assert.equal(detectShape("https://api.openai.com/v1/responses", {}), null);
  assert.equal(detectShape("https://api.openai.com/v1/chat/completions", "not json"), null);
  // chat 路径 + prompt 字段但没有 messages：不得降级成 legacy completions
  assert.equal(detectShape("https://api.openai.com/v1/chat/completions", { prompt: "hi" }), null);
  // legacy 路径 + messages 字段：不得升级成 chat
  assert.equal(detectShape("https://api.openai.com/v1/completions", { messages: [] }), null);
});

test("locateSegments：返回 system 文本、消息列表与 assistant 预填标记", () => {
  const chat = locateSegments("openai-chat", {
    messages: [
      { role: "system", content: "be nice" },
      { role: "user", content: "hi" },
      { role: "assistant", content: "Sure" },
    ],
  });
  assert.equal(chat.system, "be nice");
  assert.equal(chat.messages.length, 3);
  assert.equal(chat.messages[1].text, "hi");
  assert.equal(chat.messages[1].index, 1);
  assert.equal(chat.hasAssistantPrefill, true);

  const anthropic = locateSegments("anthropic-messages", {
    system: [{ type: "text", text: "rules" }],
    messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
  });
  assert.equal(anthropic.system, "rules");
  assert.equal(anthropic.messages[0].text, "hi");
  assert.equal(anthropic.hasAssistantPrefill, false);

  const gemini = locateSegments("gemini-generate", {
    systemInstruction: { parts: [{ text: "g-rules" }] },
    contents: [
      { role: "user", parts: [{ text: "hi" }] },
      { role: "model", parts: [{ text: "yo" }] },
    ],
  });
  assert.equal(gemini.system, "g-rules");
  assert.equal(gemini.messages[1].role, "model");
  assert.equal(gemini.hasAssistantPrefill, true);

  // 形状不认识时给空结构，不抛
  assert.deepEqual(locateSegments("nope", {}), { system: "", messages: [], hasAssistantPrefill: false });
});

test("openai-chat：system 追加到已有 system 之后，assistant 追加成最后一条", () => {
  const body = {
    model: "gpt-x",
    messages: [
      { role: "system", content: "base" },
      { role: "user", content: "hi" },
    ],
  };
  const out = rewriteRequest("openai-chat", body, POLICY);
  assert.equal(out.skipped, "");
  assert.equal(out.body.messages[0].role, "system");
  assert.equal(out.body.messages[0].content, "base\n\nSYS");
  assert.equal(out.body.messages.length, 3);
  assert.deepEqual(out.body.messages[2], { role: "assistant", content: "PREFILL" });
  assert.equal(out.applied.length, 2);
  assert.equal(out.applied[0].kind, "system");
  assert.equal(out.applied[1].kind, "assistant");
});

test("openai-chat：没有 system 时新建一条，插在最前面", () => {
  const out = rewriteRequest(
    "openai-chat",
    { messages: [{ role: "user", content: "hi" }] },
    { ...POLICY, assistantPrefill: "" },
  );
  assert.equal(out.body.messages.length, 2);
  assert.deepEqual(out.body.messages[0], { role: "system", content: "SYS" });
  assert.equal(out.body.messages[1].content, "hi");
});

test("openai-completions：legacy prompt 只有一段文本，system 与 prefill 都拼进 prompt", () => {
  const out = rewriteRequest("openai-completions", { prompt: "hi" }, POLICY);
  assert.equal(out.body.prompt, "SYS\n\nhi\n\nPREFILL");
  assert.equal(out.applied.length, 2);
  // token id 数组没法塞文本，必须显式标记而不是乱改
  const tokens = rewriteRequest("openai-completions", { prompt: [1, 2, 3] }, POLICY);
  assert.equal(tokens.skipped, "unsupported_body");
  assert.deepEqual(tokens.applied, []);
  assert.deepEqual(tokens.body.prompt, [1, 2, 3]);
});

test("anthropic-messages：system 走顶层字段，prefill 续在最后一条 assistant 上", () => {
  const body = {
    model: "claude-x",
    max_tokens: 32,
    system: "base",
    messages: [
      { role: "user", content: "hi" },
      { role: "assistant", content: "Sure" },
    ],
  };
  const out = rewriteRequest("anthropic-messages", body, POLICY);
  assert.equal(out.body.system, "base\n\nSYS");
  assert.equal(out.body.messages.length, 2, "不得新增 assistant 轮次");
  assert.deepEqual(out.body.messages[1], { role: "assistant", content: "Sure\n\nPREFILL" });

  const fresh = rewriteRequest("anthropic-messages", { messages: [{ role: "user", content: "hi" }] }, POLICY);
  assert.deepEqual(fresh.body.system, "SYS");
  assert.deepEqual(fresh.body.messages[1], { role: "assistant", content: "PREFILL" });
});

test("responses：instructions 承载 system，input 数组追加 assistant item", () => {
  const body = { model: "gpt-x", input: [{ role: "user", content: [{ type: "input_text", text: "hi" }] }] };
  const out = rewriteRequest("responses", body, POLICY);
  assert.equal(out.body.instructions, "SYS");
  assert.equal(out.body.input.length, 2);
  assert.equal(out.body.input[1].role, "assistant");
  assert.equal(out.body.input[1].content[0].type, "output_text");
  assert.equal(out.body.input[1].content[0].text, "PREFILL");
});

test("gemini-generate：systemInstruction 与 model 角色", () => {
  const body = { contents: [{ role: "user", parts: [{ text: "hi" }] }] };
  const out = rewriteRequest("gemini-generate", body, POLICY);
  assert.deepEqual(out.body.systemInstruction, { parts: [{ text: "SYS" }] });
  assert.equal(out.body.contents.length, 2);
  assert.equal(out.body.contents[1].role, "model");
  assert.deepEqual(out.body.contents[1].parts, [{ text: "PREFILL" }]);

  const existing = {
    systemInstruction: { parts: [{ text: "base" }] },
    contents: [{ role: "model", parts: [{ text: "Sure" }] }],
  };
  const merged = rewriteRequest("gemini-generate", existing, POLICY);
  assert.deepEqual(merged.body.systemInstruction.parts, [{ text: "base" }, { text: "SYS" }]);
  assert.deepEqual(merged.body.contents[0].parts, [{ text: "Sure" }, { text: "PREFILL" }]);
});

test("mode off / enabled false：body 原引用返回，JSON 逐字一致", () => {
  const body = { model: "gpt-x", messages: [{ role: "user", content: "hi" }], temperature: 0.2 };
  const before = JSON.stringify(body);

  const offMode = rewriteRequest("openai-chat", body, { ...POLICY, mode: "off" });
  assert.equal(offMode.body, body, "关闭时必须返回原引用");
  assert.deepEqual(offMode.applied, []);
  assert.equal(offMode.skipped, "disabled");
  assert.equal(JSON.stringify(offMode.body), before);

  const offFlag = rewriteRequest("openai-chat", body, { ...POLICY, enabled: false });
  assert.equal(offFlag.body, body);
  assert.equal(offFlag.skipped, "disabled");

  // 关闭时即使形状不认识也报 disabled，而不是 unknown_shape
  assert.equal(rewriteRequest(null, { anything: 1 }, { ...POLICY, mode: "off" }).skipped, "disabled");
});

test("未知形状：原样返回，skipped 为 unknown_shape", () => {
  const body = { messages: [{ role: "user", content: "hi" }] };
  const out = rewriteRequest(null, body, POLICY);
  assert.equal(out.body, body);
  assert.deepEqual(out.applied, []);
  assert.equal(out.skipped, "unknown_shape");
});

test("maxInjectBytes：按 UTF-8 字节截断并记 truncated", () => {
  const out = rewriteRequest(
    "openai-chat",
    { messages: [{ role: "user", content: "hi" }] },
    { ...POLICY, systemPrefix: "abcdefghij", assistantPrefill: "", maxInjectBytes: 4 },
  );
  assert.equal(out.body.messages[0].content, "abcd");
  assert.equal(out.applied[0].bytes, 4);
  assert.equal(out.applied[0].truncated, true);

  // 多字节字符不能被切坏
  const cjk = rewriteRequest(
    "openai-chat",
    { messages: [{ role: "user", content: "hi" }] },
    { ...POLICY, systemPrefix: "中文中文", assistantPrefill: "", maxInjectBytes: 5 },
  );
  assert.equal(cjk.body.messages[0].content, "中");
  assert.equal(Buffer.byteLength(cjk.body.messages[0].content, "utf8"), 3);

  // 预算被前一段吃光 → 后一段 0 字节，只记真正落进去的那一段
  const eaten = rewriteRequest("openai-chat", { messages: [{ role: "user", content: "hi" }] }, {
    ...POLICY,
    systemPrefix: "1234",
    assistantPrefill: "5678",
    maxInjectBytes: 4,
  });
  assert.equal(eaten.applied.length, 1);
  assert.equal(eaten.applied[0].kind, "system");
  assert.equal(eaten.applied[0].bytes, 4);
  assert.equal(eaten.body.messages.length, 2, "被截断到 0 字节的 assistant 段不得写入");
});

test("纯函数：改写后入参深比较不变", () => {
  for (const shape of ENDPOINT_SHAPES) {
    const body = structuredClone(SAMPLES[shape].body);
    const snapshot = JSON.parse(JSON.stringify(body));
    const out = rewriteRequest(shape, body, POLICY);
    assert.deepEqual(body, snapshot, `${shape} 的入参被就地修改了`);
    assert.notEqual(out.body, body, `${shape} 应返回新对象`);
  }
});

test("appendAudit：写一行合法 JSON，坏目录只告警不抛", () => {
  const dir = tmpDir("audit");
  const file = path.join(dir, "boundary-audit.jsonl");
  const warnings = [];
  appendAudit(file, { t: Date.now(), kind: "rewrite", shape: "openai-chat", applied: [], skipped: "" }, (l, m) =>
    warnings.push([l, m]),
  );
  appendAudit(file, { t: Date.now(), kind: "rewrite", shape: null, skipped: "unknown_shape" }, (l, m) =>
    warnings.push([l, m]),
  );
  const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
  assert.equal(lines.length, 2);
  for (const line of lines) assert.equal(JSON.parse(line).kind, "rewrite");
  assert.deepEqual(warnings, []);

  // 用文件当目录 → mkdir 失败，只 log("warn") 不抛
  const blocked = path.join(dir, "blocked");
  fs.writeFileSync(blocked, "x");
  assert.doesNotThrow(() =>
    appendAudit(path.join(blocked, "audit.jsonl"), { t: 1, kind: "rewrite" }, (l, m) => warnings.push([l, m])),
  );
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0][0], "warn");
});

/** 起一个假 upstream，记录收到的请求体，并支持 SSE 分块。 */
function startUpstream() {
  const seen = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      seen.push({ url: req.url, headers: req.headers, raw });
      if (req.url.includes("stream")) {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
        res.write("data: a\n\n");
        setTimeout(() => {
          res.write("data: b\n\n");
          res.end();
        }, 150);
        return;
      }
      const text = JSON.stringify({ ok: true, got: raw });
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
      res.end(text);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, seen, port: server.address().port }));
  });
}

function listen(server) {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
}

function close(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

test("代理：已知形状改写后转发，未知 URL 与 SSE 原样透传", async () => {
  const upstream = await startUpstream();
  const dataDir = tmpDir("proxy");
  const boundary = createBoundary({ dataDir, log: () => {} });
  boundary.setPolicy(POLICY);
  const { server, state } = boundary.createProxyServer({
    upstream: `http://127.0.0.1:${upstream.port}`,
  });
  const port = await listen(server);

  try {
    // 1) 已知形状：上游收到的 body 里必须有 SYS / PREFILL
    const body = { model: "gpt-x", messages: [{ role: "user", content: "hi" }] };
    const res = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer T" },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, 200);
    await res.text();
    const first = upstream.seen[0];
    assert.equal(first.url, "/v1/chat/completions");
    assert.equal(first.headers.authorization, "Bearer T", "鉴权头不得改动");
    const parsed = JSON.parse(first.raw);
    assert.equal(parsed.messages[0].role, "system");
    assert.equal(parsed.messages[0].content, "SYS");
    assert.equal(parsed.messages.at(-1).content, "PREFILL");

    // 2) 未知 URL：逐字透传
    const unknown = '{"foo":1,"bar":[2,3]}';
    const res2 = await fetch(`http://127.0.0.1:${port}/v1/unknown`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: unknown,
    });
    await res2.text();
    assert.equal(upstream.seen[1].raw, unknown);

    // 3) SSE：分块到达，且不缓冲
    const started = Date.now();
    const stream = await fetch(`http://127.0.0.1:${port}/v1/stream`, { method: "POST" });
    assert.match(stream.headers.get("content-type") || "", /text\/event-stream/);
    const reader = stream.body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    const arrivals = [];
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      arrivals.push(Date.now() - started);
      text += decoder.decode(value, { stream: true });
    }
    assert.equal(text, "data: a\n\ndata: b\n\n");
    assert.equal(arrivals.length >= 2, true, `SSE 被合并成 ${arrivals.length} 个分块`);
    // 缓冲的特征是两个分块同时到达：首块必须显著早于末块，间隔接近 upstream 的 150ms。
    assert.ok(arrivals.at(-1) - arrivals[0] >= 60, `SSE 被缓冲了：分块间隔只有 ${arrivals.at(-1) - arrivals[0]}ms`);
    assert.ok(arrivals[0] <= arrivals.at(-1) - 60, "第一个分块没有先到");

    // 4) state 计数
    const snapshot = boundary.getState();
    assert.equal(snapshot.requests, 3);
    assert.equal(snapshot.rewrites, 1);
    assert.equal(snapshot.shapeCounts["openai-chat"], 1);
    assert.ok(snapshot.lastRewriteAt > 0);
    assert.equal(snapshot.upstream, `http://127.0.0.1:${upstream.port}`);
    assert.equal(state.requests, 3);

    // 5) 审计：每次请求一行合法 JSON，未知形状记 unknown_shape
    const auditLines = fs
      .readFileSync(path.join(dataDir, "boundary-audit.jsonl"), "utf8")
      .split("\n")
      .filter(Boolean);
    assert.equal(auditLines.length, 3);
    const events = auditLines.map((line) => JSON.parse(line));
    assert.equal(events[0].shape, "openai-chat");
    assert.equal(events[0].kind, "rewrite");
    assert.ok(Array.isArray(events[0].applied));
    assert.equal(events[1].skipped, "unknown_shape");
    assert.equal(events[1].detail.bytesIn, Buffer.byteLength(unknown));
  } finally {
    await close(server);
    await close(upstream.server);
  }
});

test("代理：setPolicy 后已启动的代理立即换策略，setEnabled(false) 后逐字透传", async () => {
  const upstream = await startUpstream();
  const dataDir = tmpDir("policy");
  const boundary = createBoundary({ dataDir, log: () => {} });
  boundary.setPolicy({ ...POLICY, systemPrefix: "FIRST", assistantPrefill: "" });
  const { server } = boundary.createProxyServer({ upstream: `http://127.0.0.1:${upstream.port}` });
  const port = await listen(server);
  const send = () =>
    fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }),
    }).then((r) => r.text());

  try {
    await send();
    assert.equal(JSON.parse(upstream.seen[0].raw).messages[0].content, "FIRST");

    boundary.setPolicy({ ...POLICY, systemPrefix: "SECOND", assistantPrefill: "" });
    await send();
    assert.equal(JSON.parse(upstream.seen[1].raw).messages[0].content, "SECOND");

    boundary.setEnabled(false);
    await send();
    assert.equal(
      upstream.seen[2].raw,
      JSON.stringify({ messages: [{ role: "user", content: "hi" }] }),
      "关闭后必须逐字透传",
    );
    assert.equal(boundary.getState().enabled, false);

    // mode:"off" 与 enabled:false 是两条独立开关，都要能逐字透传
    boundary.setEnabled(true);
    boundary.setPolicy({ ...POLICY, mode: "off", systemPrefix: "THIRD" });
    await send();
    assert.equal(upstream.seen[3].raw, JSON.stringify({ messages: [{ role: "user", content: "hi" }] }));
    assert.equal(boundary.getState().enabled, false);
  } finally {
    await close(server);
    await close(upstream.server);
  }
});

test("代理：注入 fetchImpl 时仍然只打 upstream、保留鉴权头并流式回写", async () => {
  const upstream = await startUpstream();
  const dataDir = tmpDir("proxy-fetch");
  const boundary = createBoundary({ dataDir, log: () => {} });
  boundary.setPolicy(POLICY);
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return fetch(url, init);
  };
  const { server } = boundary.createProxyServer({
    upstream: `http://127.0.0.1:${upstream.port}`,
    fetchImpl,
  });
  const port = await listen(server);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer KEEP" },
      body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }),
    });
    await res.text();
    assert.equal(calls.length, 1, "注入的 fetch 只能被调用一次");
    assert.equal(calls[0].url, `http://127.0.0.1:${upstream.port}/v1/chat/completions`);
    assert.equal(calls[0].init.headers.authorization, "Bearer KEEP");
    assert.equal(JSON.parse(upstream.seen[0].raw).messages[0].content, "SYS");

    // SSE 通过 fetchImpl 也必须分块到达
    const started = Date.now();
    const stream = await fetch(`http://127.0.0.1:${port}/v1/stream`, { method: "POST" });
    const reader = stream.body.getReader();
    const arrivals = [];
    let text = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      arrivals.push(Date.now() - started);
      text += new TextDecoder().decode(value, { stream: true });
    }
    assert.equal(text, "data: a\n\ndata: b\n\n");
    assert.ok(arrivals.at(-1) - arrivals[0] >= 60, "fetchImpl 路径把 SSE 缓冲了");
  } finally {
    await close(server);
    await close(upstream.server);
  }
});

test("createBoundary：状态与策略是同一份真相", () => {
  const boundary = createBoundary({ dataDir: tmpDir("state"), log: () => {} });
  const initial = boundary.getState();
  assert.deepEqual(Object.keys(initial).sort(), [
    "enabled",
    "lastRewriteAt",
    "requests",
    "rewrites",
    "shapeCounts",
    "upstream",
  ]);
  assert.equal(initial.enabled, true);

  boundary.setPolicy({ mode: "off", maxInjectBytes: 8 });
  assert.equal(boundary.getPolicy().mode, "off");
  assert.equal(boundary.getPolicy().maxInjectBytes, 8);
  assert.equal(boundary.getState().enabled, false);

  boundary.setEnabled(true);
  boundary.setPolicy({ mode: "portable", enabled: true });
  assert.equal(boundary.getState().enabled, true);

  // createProxyServer 缺 upstream 必须立刻报错，而不是等到第一个请求
  assert.throws(() => boundary.createProxyServer({}), /upstream/);
});

test("createBoundary：appendAudit 默认落 dataDir/boundary-audit.jsonl", () => {
  const dataDir = tmpDir("boundary-audit-default");
  const boundary = createBoundary({ dataDir, log: () => {} });
  boundary.appendAudit({ t: 1, kind: "rewrite", shape: "responses", skipped: "" });
  const file = path.join(dataDir, "boundary-audit.jsonl");
  const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
  assert.equal(lines.length, 1);
  assert.equal(JSON.parse(lines[0]).shape, "responses");
});

test("模块级导出：契约 §2.1 的七项都在，ENDPOINT_SHAPES 冻结且顺序固定", () => {
  assert.deepEqual([...ENDPOINT_SHAPES], [
    "openai-chat",
    "openai-completions",
    "anthropic-messages",
    "responses",
    "gemini-generate",
  ]);
  assert.equal(Object.isFrozen(ENDPOINT_SHAPES), true);
  // 模块级 createProxyServer：缺 upstream 立刻抛，不等到第一个请求
  assert.throws(() => createProxyServer({}), /upstream/);
  const dir = tmpDir("module-audit");
  const file = path.join(dir, "a.jsonl");
  appendAudit(file, { t: 2, kind: "rewrite", skipped: "no_body" });
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8").trim()).skipped, "no_body");
});

test("createBoundary：实例 appendAudit 两种调用形态都落到文件", () => {
  const dataDir = tmpDir("instance-audit");
  const boundary = createBoundary({ dataDir, log: () => {} });
  boundary.appendAudit({ t: 1, kind: "rewrite", shape: "gemini-generate" });
  const explicit = path.join(dataDir, "explicit.jsonl");
  boundary.appendAudit(explicit, { t: 2, kind: "rewrite", shape: "responses" });
  assert.equal(fs.readFileSync(path.join(dataDir, "boundary-audit.jsonl"), "utf8").trim().split("\n").length, 1);
  assert.equal(JSON.parse(fs.readFileSync(explicit, "utf8").trim()).shape, "responses");
});

test("responses：input 为字符串时 prefill 退化成文本拼接，不造非法 item", () => {
  const out = rewriteRequest("responses", { input: "hi" }, { ...POLICY, systemPrefix: "" });
  assert.equal(out.body.instructions, undefined);
  assert.equal(out.body.input, "hi\n\nPREFILL");
  assert.deepEqual(out.applied, [{ kind: "assistant", bytes: 7, truncated: false }]);
});

test("openai-completions：prompt 为字符串数组时每段都带上前缀", () => {
  const out = rewriteRequest("openai-completions", { prompt: ["a", "b"] }, { ...POLICY, assistantPrefill: "" });
  assert.deepEqual(out.body.prompt, ["SYS\n\na", "SYS\n\nb"]);
});

test("代理：upstream 路径前缀与查询串都保留，GET 无体请求照常转发", async () => {
  const upstream = await startUpstream();
  const dataDir = tmpDir("proxy-prefix");
  const boundary = createBoundary({ dataDir, log: () => {} });
  boundary.setPolicy(POLICY);
  const { server } = boundary.createProxyServer({
    upstream: `http://127.0.0.1:${upstream.port}/gateway/v1`,
  });
  const port = await listen(server);
  try {
    await fetch(`http://127.0.0.1:${port}/chat/completions?trace=1`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }),
    }).then((r) => r.text());
    assert.equal(upstream.seen[0].url, "/gateway/v1/chat/completions?trace=1");

    await fetch(`http://127.0.0.1:${port}/models?limit=1`).then((r) => r.text());
    assert.equal(upstream.seen[1].url, "/gateway/v1/models?limit=1");
    assert.equal(upstream.seen[1].raw, "");

    const events = fs
      .readFileSync(path.join(dataDir, "boundary-audit.jsonl"), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    assert.equal(events.length, 2, "每次请求只允许落一行审计");
    assert.equal(events[1].skipped, "no_body");
  } finally {
    await close(server);
    await close(upstream.server);
  }
});
