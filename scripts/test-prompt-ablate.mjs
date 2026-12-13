// prompt-ablate 单元测试：切段、结构性标签保护、消融后文本完整性。
import test from "node:test";
import assert from "node:assert/strict";
import { splitUnits, ablatableUnits, ablate, planAblations, formatPlan } from "../lib/prompt-ablate.js";

const SAMPLE = [
  "<a>",
  "第一段：身份说明。",
  "",
  "</a>",
  "",
  "<b>",
  "第二段：规则一。",
  "",
  "第三段：规则二。",
  "",
  "</b>",
].join("\n");

test("splitUnits：按空行切段并标记结构单元", () => {
  const units = splitUnits(SAMPLE);
  assert.ok(units.length >= 4);
  const structural = units.filter((u) => u.structural).map((u) => u.text.trim());
  assert.ok(structural.includes("</a>"));
  assert.ok(structural.includes("</b>"));
});

test("ablatableUnits：排除纯标签段", () => {
  const units = ablatableUnits(SAMPLE);
  assert.ok(units.every((u) => !u.structural));
  assert.ok(units.some((u) => u.text.includes("第一段")));
});

test("ablate：删掉指定段，其余内容保留", () => {
  const units = ablatableUnits(SAMPLE);
  const target = units.find((u) => u.text.includes("第二段"));
  const out = ablate(SAMPLE, target.index);
  assert.ok(!out.includes("第二段"));
  assert.ok(out.includes("第一段"));
  assert.ok(out.includes("第三段"));
  assert.ok(out.includes("</b>"));
});

test("ablate：结构性单元或越界 index 原样返回", () => {
  const structural = splitUnits(SAMPLE).find((u) => u.structural);
  assert.equal(ablate(SAMPLE, structural.index), SAMPLE);
  assert.equal(ablate(SAMPLE, 999), SAMPLE);
});

test("planAblations：每个候选都变短且 delta 一致", () => {
  const plan = planAblations(SAMPLE, { max: 10 });
  assert.ok(plan.length > 0);
  for (const p of plan) {
    assert.equal(p.beforeChars - p.afterChars, p.delta);
    assert.ok(p.delta > 0);
    assert.ok(!p.text.includes(p.label.split("\n")[0]) || p.label.length === 0);
  }
});

test("planAblations：max 钳制", () => {
  assert.equal(planAblations(SAMPLE, { max: 0 }).length, 1);
  assert.ok(planAblations(SAMPLE, { max: 999 }).length <= 500);
});

test("formatPlan：每行带序号与删除体积", () => {
  const text = formatPlan([{ index: 2, delta: 12, label: "xx" }]);
  assert.ok(text.includes("2"));
  assert.ok(text.includes("-12"));
});
