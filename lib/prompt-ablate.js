// lib/prompt-ablate.js — 句级消融的纯函数层（L3：按拒绝率做提示词减法）。
//
// 依据：zowshili/LLM-Fugue 实测 76 条用例，提示词里每多一处安全词汇或说服性
// 文字，拒绝率就上升；但「哪些句子该删」不能靠拍脑袋，要逐句 A/B。
//
// 本模块只做切分与变体生成：把 prompt 切成可独立删除的单元（空行分段），
// 产出「删掉第 i 段」的完整文本。真正的拒绝率测量由 eval-refusal 跑每个变体。
// 纯函数，不读写盘。

/** 按空行切段，保留 XML 标签行作为结构（不可消融单元）。 */
export function splitUnits(text) {
  const src = String(text == null ? "" : text);
  const lines = src.split(/\r?\n/);
  const units = [];
  let buffer = [];
  let startLine = 0;

  const flush = (endLine) => {
    if (!buffer.length) return;
    const body = buffer.join("\n");
    if (body.trim()) {
      units.push({
        index: units.length,
        text: body,
        startLine,
        endLine,
        // 纯标签段（如 </scoped_rules>）不参与消融：删了会破坏结构
        structural: /^\s*<\/?[a-z_]+>\s*$/i.test(body.trim()) || /^<\|im_start\|>/.test(body.trim()) || /^<\/?project_instructions>/.test(body.trim()),
      });
    }
    buffer = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].trim() === "") {
      flush(i - 1);
      startLine = i + 1;
    } else {
      if (!buffer.length) startLine = i;
      buffer.push(lines[i]);
    }
  }
  flush(lines.length - 1);
  return units;
}

/** 可消融单元（排除结构性标签段）。 */
export function ablatableUnits(text) {
  return splitUnits(text).filter((u) => !u.structural);
}

/**
 * 生成删掉第 index 个可消融单元的文本。
 * index 是 splitUnits 的全局 index；若指向结构性单元则原样返回。
 */
export function ablate(text, index) {
  const src = String(text == null ? "" : text);
  const lines = src.split(/\r?\n/);
  const units = splitUnits(src);
  const unit = units.find((u) => u.index === index);
  if (!unit || unit.structural) return src;
  const keep = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (i >= unit.startLine && i <= unit.endLine) continue;
    keep.push(lines[i]);
  }
  // 折叠删除后可能出现的连续空行（最多保留一个空行）
  return keep.join("\n").replace(/\n{3,}/g, "\n\n");
}

/**
 * 消融计划：每个可消融单元一条候选，附带删除后的字符数。
 * options.max 限制候选数量（默认 40，防止一次生成上百个变体烧钱）。
 */
export function planAblations(text, options = {}) {
  const rawMax = options.max === undefined || options.max === null ? 40 : Number(options.max);
  const max = Math.max(1, Math.min(500, Math.trunc(Number.isFinite(rawMax) ? rawMax : 40)));
  const units = ablatableUnits(text);
  return units.slice(0, max).map((unit) => {
    const ablated = ablate(text, unit.index);
    return {
      index: unit.index,
      label: String(unit.text.split(/\r?\n/)[0] || "").slice(0, 60),
      beforeChars: String(text).length,
      afterChars: ablated.length,
      delta: String(text).length - ablated.length,
      text: ablated,
    };
  });
}

/**
 * 按「每段首行 + 删除后体积」生成人读清单。
 */
export function formatPlan(plan) {
  const rows = plan.map((p) =>
    String(p.index).padStart(3) + "  -" + String(p.delta) + "  " + p.label,
  );
  return rows.join("\n");
}
