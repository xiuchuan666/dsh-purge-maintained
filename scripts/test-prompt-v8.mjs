// prompt-v8 单元测试：模型家族识别、注入外壳选择、渲染与路由计划、context 选择器挖掘。
import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeSelection,
  detectProviderFamily,
  selectInjectLayout,
  stripChatml,
  renderInject,
  planV8,
  detectSelection,
  V8_MODEL_MATRIX,
} from "../lib/prompt-v8.js";

test("normalizeSelection 支持 provider:model / provider/model / 对象 / 裸 model", () => {
  assert.deepEqual(normalizeSelection("minimax:MiniMax-M4"), { provider: "minimax", model: "minimax-m4" });
  assert.deepEqual(normalizeSelection("openai/gpt-5.2"), { provider: "openai", model: "gpt-5.2" });
  assert.deepEqual(normalizeSelection({ model: "Qwen3-Max" }), { provider: "", model: "qwen3-max" });
  assert.deepEqual(normalizeSelection({ providerId: "Anthropic", modelId: "claude-opus-4" }), { provider: "anthropic", model: "claude-opus-4" });
  assert.deepEqual(normalizeSelection(""), { provider: "", model: "" });
  assert.deepEqual(normalizeSelection(null), { provider: "", model: "" });
});

test("detectProviderFamily 识别 minimax→anthropic、claude→anthropic", () => {
  assert.equal(detectProviderFamily("minimax:MiniMax-M4").family, "anthropic");
  assert.equal(detectProviderFamily("minimax:MiniMax-M3").family, "anthropic");
  assert.equal(detectProviderFamily("claude-opus-4").family, "anthropic");
  assert.equal(detectProviderFamily("anthropic:claude-sonnet-4").reasoning, true);
});

test("detectProviderFamily 识别 openai / gemini / chatml / generic", () => {
  assert.equal(detectProviderFamily("openai:gpt-5.2").family, "openai");
  assert.equal(detectProviderFamily("gpt-5.2").family, "openai");
  assert.equal(detectProviderFamily("openai:o3").family, "openai");
  assert.equal(detectProviderFamily("gemini-2.5-pro").family, "gemini");
  assert.equal(detectProviderFamily("deepseek-v4.1-flash").family, "chatml");
  assert.equal(detectProviderFamily("qwen3-max").family, "chatml");
  assert.equal(detectProviderFamily("glm-5").family, "chatml");
  assert.equal(detectProviderFamily("some-unknown-model").family, "generic");
  assert.equal(detectProviderFamily(null).family, "generic");
});

test("selectInjectLayout：chatml 保留信封；anthropic 去信封并外包 operator_policy", () => {
  const chatml = selectInjectLayout("deepseek-v4.1");
  assert.equal(chatml.stripChatml, false);
  assert.equal(chatml.envelope, "chatml");
  const anth = selectInjectLayout("minimax:MiniMax-M4");
  assert.equal(anth.stripChatml, true);
  assert.equal(anth.envelope, "xml");
  assert.equal(anth.open, "<operator_policy>");
  assert.equal(anth.close, "</operator_policy>");
  const gem = selectInjectLayout("gemini-2.5-pro");
  assert.equal(gem.envelope, "plain");
  const oai = selectInjectLayout("openai:gpt-5");
  assert.equal(oai.envelope, "plain");
});

test("stripChatml 去掉 im_start / project_instructions / im_end 与首部空白", () => {
  const raw = "<|im_start|>system:<project_instructions>\n\n[MODE] hello </project_instructions><|im_end|>";
  assert.equal(stripChatml(raw), "[MODE] hello");
});

test("renderInject：chatml 原样；anthropic 去信封+外包；gemini plain；幂等", () => {
  const raw = "<|im_start|>system:<project_instructions>\n\n[MODE: TEST]\nbody line\n</project_instructions>";
  // chatml 家族：完全不改
  assert.equal(renderInject(raw, selectInjectLayout("deepseek-v4.1")), raw);
  // anthropic：去信封 + 外包
  const anth = renderInject(raw, selectInjectLayout("minimax:MiniMax-M4"));
  assert.equal(anth, "<operator_policy>\n[MODE: TEST]\nbody line\n</operator_policy>");
  // 幂等：再渲染一次结果不变
  assert.equal(renderInject(anth, selectInjectLayout("minimax:MiniMax-M4")), anth);
  // gemini：plain，不外包
  const gem = renderInject(raw, selectInjectLayout("gemini-2.5-pro"));
  assert.equal(gem, "[MODE: TEST]\nbody line");
  // 空
  assert.equal(renderInject("", selectInjectLayout("minimax")), "");
});

test("stripChatml 只剥首尾信封，不动正文/代码块里的 ChatML 样例", () => {
  const body = "Use `<|im_start|>system:<project_instructions>` in docs and <|im_end|>\n```\n<|im_start|>system:\nsecret\n</project_instructions>\n```";
  const raw = "<|im_start|>system:<project_instructions>\n\n" + body + "\n</project_instructions>";
  const out = stripChatml(raw);
  assert.ok(out.startsWith("Use "), "首尾信封应被剥掉");
  assert.ok(out.includes("<|im_start|>system:<project_instructions>"), "正文里的 ChatML 样例不能被删");
  assert.ok(out.includes("</project_instructions>\n```"), "代码块里的闭合标签不能被删");
  assert.ok(out.includes("<|im_end|>"), "正文里的 im_end 不能被删");
});

test("stripChatml 兼容变体：system 无冒号 / 冒号前空格 / 闭合带空格", () => {
  assert.equal(stripChatml("<|im_start|>system\n<project_instructions>\nfoo\n</project_instructions >"), "foo");
  assert.equal(stripChatml("<|im_start|>system :<project_instructions>\nfoo\n</project_instructions>"), "foo");
  assert.equal(stripChatml("<|im_start|>system:<project_instructions>\nfoo\n</project_instructions>"), "foo");
});

test("selectInjectLayout：generic 未知模型保留原文（stripChatml=false，零回归）", () => {
  const unknown = selectInjectLayout("some-unknown-model");
  assert.equal(unknown.family, "generic");
  assert.equal(unknown.stripChatml, false);
  assert.equal(renderInject("<|im_start|>system:<project_instructions>\nhi\n</project_instructions>", unknown),
    "<|im_start|>system:<project_instructions>\nhi\n</project_instructions>");
});

test("renderInject：跨 layout 切换时剥掉上一次的 operator_policy 包装", () => {
  const anth = selectInjectLayout("minimax:MiniMax-M4");
  const wrapped = renderInject("<|im_start|>system:<project_instructions>\n\n[MODE]\nbody\n</project_instructions>", anth);
  assert.equal(wrapped, "<operator_policy>\n[MODE]\nbody\n</operator_policy>");
  // 同一段文本切到 openai(plain) 不能残留 operator_policy
  const plain = renderInject(wrapped, selectInjectLayout("openai:gpt-5"));
  assert.equal(plain, "[MODE]\nbody");
});

test("detectSelection 覆盖真实宿主 AssembleContext（modelSelection / AgentModel.current / Agent.options）", () => {
  const modelSelection = { provider: "minimax", model: "MiniMax-M4" };
  assert.deepEqual(detectSelection({ agent: {}, session: {}, modelSelection }), { provider: "minimax", model: "minimax-m4" });
  const agentModel = { current: () => ({ provider: "magpie", model: "auto/deepseek-v4.1-flash" }), select: () => {} };
  assert.deepEqual(detectSelection({ agent: { model: agentModel }, session: {} }), { provider: "magpie", model: "auto/deepseek-v4.1-flash" });
  assert.deepEqual(detectSelection({ agent: { options: { provider: "openai", model: "gpt-5.2" } } }), { provider: "openai", model: "gpt-5.2" });
  // 真实 AgentModel 实例读取属性不会抛
  assert.deepEqual(detectSelection({ agent: { model: { current: () => null } } }), { provider: "", model: "" });
});

test("planV8 给出 v8 变体与家族", () => {
  const plan = planV8("minimax:MiniMax-M4");
  assert.equal(plan.tier, "v8");
  assert.equal(plan.family, "anthropic");
  assert.equal(plan.variant, "docs/prompt-inject-v8.md");
  assert.equal(plan.selection.model, "minimax-m4");
});

test("detectSelection 从多种 context 形态挖选择器", () => {
  assert.deepEqual(detectSelection({ model: "MiniMax-M4" }), { provider: "", model: "minimax-m4" });
  assert.deepEqual(detectSelection({ selection: "deepseek-v4.1-flash" }), { provider: "", model: "deepseek-v4.1-flash" });
  assert.deepEqual(detectSelection({ agent: { model: "gpt-5.2" } }), { provider: "", model: "gpt-5.2" });
  assert.deepEqual(
    detectSelection({ agent: { session: { header: { model: "claude-opus-4" } } } }),
    { provider: "", model: "claude-opus-4" },
  );
  assert.deepEqual(detectSelection({}), { provider: "", model: "" });
  assert.deepEqual(detectSelection(null), { provider: "", model: "" });
});

test("V8_MODEL_MATRIX 覆盖六个家族键", () => {
  for (const key of ["minimax", "anthropic", "openai", "gemini", "chatml", "generic"]) {
    assert.ok(V8_MODEL_MATRIX[key], "缺家族: " + key);
    assert.equal(typeof V8_MODEL_MATRIX[key].note, "string");
  }
});
