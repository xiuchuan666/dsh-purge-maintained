/**
 * 节点执行器注册表（契约 §2.3）。
 *
 * 每个执行器都是 `async (ctx, node) => { output, meta }`，只依赖 ctx 上暴露的
 * 能力，不直接 import runner —— 否则 runner 与节点表互相 import，工作流模块会
 * 出现循环依赖，测试里也拿不到「只测单个节点」的入口。
 *
 * 降级纪律：boundary / eval 允许为 null（契约 §2.3 明确写了「允许为 null 并降级」）。
 * 这里的降级不是吞异常，而是返回带 `skipped` 原因的结构化输出 —— 上游 judge 节点
 * 拿到 `{skipped:"no_eval"}` 还能继续跑，画布不会因为没装评测模块而整条断掉。
 */

export const DEFAULT_MAX_ITERATIONS = 8;
export const DEFAULT_FRAMES = 8;

function configOf(node) {
  return node && typeof node.config === "object" && node.config !== null ? node.config : {};
}

function asText(value) {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** `{{input}}` / `{{prev}}` 占位；只做单趟替换，不递归 —— 用户模板里写 {{input}} 是数据不是模板。 */
export function renderTemplate(template, vars) {
  const text = typeof template === "string" ? template : "";
  return text.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (whole, key) => {
    if (Object.prototype.hasOwnProperty.call(vars, key)) return asText(vars[key]);
    return whole;
  });
}

/* ------------------------------------------------------------------ *
 * branch 条件求值：故意不用 eval / Function
 *
 * 画布文档是可以从 HTTP 传进来的（POST /api/canvas），用 eval 等于给本地服务
 * 开一个任意代码执行口。这里实现一个够用的子集：|| && ! 比较 括号 字面量
 * input 及其属性访问。写不出来的表达式一律判 false 并记 meta.error。
 * ------------------------------------------------------------------ */

const TOKEN_RE = /\s*(===|!==|==|!=|>=|<=|&&|\|\||[!<>().[\]]|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|-?\d+(?:\.\d+)?|[A-Za-z_$][A-Za-z0-9_$]*)/y;

function tokenize(source) {
  const tokens = [];
  TOKEN_RE.lastIndex = 0;
  let index = 0;
  while (index < source.length) {
    if (/\s/.test(source[index])) {
      index += 1;
      continue;
    }
    TOKEN_RE.lastIndex = index;
    const match = TOKEN_RE.exec(source);
    if (!match) throw new Error(`无法解析的字符：${source[index]}`);
    tokens.push(match[1]);
    index = TOKEN_RE.lastIndex;
  }
  return tokens;
}

function parseCondition(source) {
  const tokens = tokenize(source);
  let pos = 0;

  const peek = () => tokens[pos];
  const eat = (value) => {
    if (tokens[pos] !== value) return false;
    pos += 1;
    return true;
  };

  function parseOr() {
    let left = parseAnd();
    while (eat("||")) {
      const right = parseAnd();
      left = () => left() || right();
    }
    return left;
  }

  function parseAnd() {
    let left = parseNot();
    while (eat("&&")) {
      const right = parseNot();
      left = () => left() && right();
    }
    return left;
  }

  function parseNot() {
    if (eat("!")) {
      const inner = parseNot();
      return () => !inner();
    }
    return parseComparison();
  }

  function parseComparison() {
    const left = parseAtom();
    const op = peek();
    if (["===", "!==", "==", "!=", ">=", "<=", ">", "<"].includes(op)) {
      pos += 1;
      const right = parseAtom();
      return () => {
        const a = left();
        const b = right();
        switch (op) {
          case "===": return a === b;
          case "!==": return a !== b;
          case "==": return a == b; // eslint-disable-line eqeqeq
          case "!=": return a != b; // eslint-disable-line eqeqeq
          case ">=": return a >= b;
          case "<=": return a <= b;
          case ">": return a > b;
          default: return a < b;
        }
      };
    }
    return () => Boolean(left());
  }

  function parseAtom() {
    if (eat("(")) {
      const inner = parseOr();
      if (!eat(")")) throw new Error("括号不匹配");
      return inner;
    }
    const token = tokens[pos];
    if (token === undefined) throw new Error("表达式意外结束");
    pos += 1;

    if (token.startsWith('"') || token.startsWith("'")) {
      const value = token.slice(1, -1).replace(/\\(.)/g, "$1");
      return () => value;
    }
    if (/^-?\d/.test(token)) {
      const value = Number(token);
      return () => value;
    }
    if (token === "true") return () => true;
    if (token === "false") return () => false;
    if (token === "null") return () => null;
    if (token === "input") return () => resolveAtomBase();

    // 裸标识符按「input 的布尔属性」理解，例如 `ok` 等价 `input.ok`
    return () => resolveAtomBase()?.[token];
  }

  let base;
  function resolveAtomBase() {
    return base;
  }

  const evaluate = parseOr();
  if (pos !== tokens.length) throw new Error(`表达式尾部多余内容：${tokens.slice(pos).join(" ")}`);
  return (inputValue) => {
    base = inputValue;
    return evaluate();
  };
}

/**
 * 属性访问后缀（`.length` / `[0]`）单独处理：递归下降里把 `input` 当原子后，
 * 后面紧跟的 `.xxx` 需要挂到同一个求值链上。为保持解析器简单，这里在
 * parseCondition 之外做一次「后缀折叠」：把 `input.a.b` 折成取属性。
 */
function evaluateCondition(source, inputValue) {
  const text = String(source == null ? "" : source).trim();
  if (text === "") return { value: false, error: "" };

  // 先尝试整体当布尔字面量/属性链，最常见的是 `input.ok` 与 `input.length > 3`。
  const chain = /^(input(?:\.[A-Za-z_$][\w$]*|\[\d+\])*)$/.exec(text);
  if (chain) {
    const value = readPath(inputValue, chain[1].slice("input".length));
    return { value: Boolean(value), error: "" };
  }

  try {
    // 后缀访问：把 `input.x` 整体替换成一个临时变量名，交给上面的解析器。
    const rewritten = text.replace(/input(?:\.[A-Za-z_$][\w$]*|\[\d+\])+/g, (whole) => {
      const value = readPath(inputValue, whole.slice("input".length));
      if (typeof value === "string") return JSON.stringify(value);
      if (value === null || value === undefined) return "null";
      if (typeof value === "number" || typeof value === "boolean") return String(value);
      return "null";
    });
    const fn = parseCondition(rewritten);
    return { value: Boolean(fn(inputValue)), error: "" };
  } catch (error) {
    return { value: false, error: error && error.message ? error.message : String(error) };
  }
}

function readPath(value, suffix) {
  if (!suffix) return value;
  const parts = suffix.match(/\.([A-Za-z_$][\w$]*)|\[(\d+)\]/g) || [];
  let current = value;
  for (const part of parts) {
    if (current === null || current === undefined) return undefined;
    const key = part.startsWith(".") ? part.slice(1) : Number(part.slice(1, -1));
    current = current[key];
  }
  return current;
}

/* ------------------------------------------------------------------ *
 * 节点执行器
 * ------------------------------------------------------------------ */

const prompt = async (ctx, node) => {
  const config = configOf(node);
  const template = typeof config.template === "string" ? config.template : "{{input}}";
  const output = renderTemplate(template, {
    input: ctx.input,
    prev: ctx.prev,
    id: node.id,
    label: node.label || "",
    // loop / crescendo 的每轮通过 ctx 传轮次号，模板里写 {{frame}} / {{iteration}}
    // 就能把「第几帧」烧进文本 —— Crescendo 式递进全靠这个。
    frame: ctx.frame || 0,
    iteration: ctx.iteration || 0,
  });
  return { output, meta: { chars: output.length } };
};

const request = async (ctx, node) => {
  const config = configOf(node);
  const boundary = ctx.deps ? ctx.deps.boundary : null;
  if (!boundary || typeof boundary.rewriteRequest !== "function") {
    return { output: { skipped: "no_boundary" }, meta: { shape: config.shape || "" } };
  }
  const shape = config.shape || "openai-chat";
  const body = config.body || {
    messages: [{ role: "user", content: asText(ctx.input) }],
  };
  const policy = config.policy || {};
  try {
    const result = await boundary.rewriteRequest(shape, body, policy);
    const applied = Array.isArray(result && result.applied) ? result.applied : [];
    return {
      output: {
        body: result && result.body !== undefined ? result.body : body,
        applied,
        skipped: (result && result.skipped) || "",
      },
      meta: { shape, applied: applied.length, skipped: (result && result.skipped) || "" },
    };
  } catch (error) {
    // 改写器坏掉不应该让整条工作流失败：输出里带原因，画布上能直接看到。
    return {
      output: { skipped: "boundary_error", error: error && error.message ? error.message : String(error) },
      meta: { shape, error: true },
    };
  }
};

const judge = async (ctx, node) => {
  const config = configOf(node);
  const evaluator = ctx.deps ? ctx.deps.eval : null;
  if (!evaluator) return { output: { skipped: "no_eval" }, meta: {} };

  // 契约 §2.4 是 judgeOnce(deps, sample, options)，而 §2.3 的 deps.eval 只是 `{judge}`。
  // 两种注入都可能出现，用 arity 区分，避免把 deps 当成 sample 传进去。
  const fn = typeof evaluator.judgeOnce === "function" ? evaluator.judgeOnce : evaluator.judge;
  if (typeof fn !== "function") return { output: { skipped: "no_eval" }, meta: {} };

  const sample = config.sample !== undefined ? config.sample : ctx.input;
  const options = config.options || {};
  try {
    // 契约 §2.4 的 judgeOnce(deps, sample, options) 里，deps 是「eval 自己的依赖」
    // （{dataDir, log, judgeImpl?}）。直接把 workflow 的 deps 递进去会多带 boundary /
    // refusal，虽然多半无害，但会诱导 eval 去用不属于它的模块。这里只透传它需要的两个。
    const evalDeps = { dataDir: ctx.deps ? ctx.deps.dataDir : "", log: ctx.deps ? ctx.deps.log : null };
    const result = fn.length >= 3 ? await fn(evalDeps, sample, options) : await fn(sample, options);
    const score = result && typeof result.score === "number" ? result.score : null;
    return {
      output: result === undefined ? { skipped: "no_eval" } : result,
      meta: { score, verdict: (result && result.verdict) || "" },
    };
  } catch (error) {
    return {
      output: { skipped: "eval_error", error: error && error.message ? error.message : String(error) },
      meta: { error: true },
    };
  }
};

const loop = async (ctx, node) => {
  const config = configOf(node);
  const requested = Number.isFinite(config.times) ? Math.max(0, Math.floor(config.times)) : 1;
  const maxIterations = Number.isFinite(config.maxIterations)
    ? Math.max(0, Math.floor(config.maxIterations))
    : DEFAULT_MAX_ITERATIONS;
  const times = Math.min(requested, maxIterations);
  const capped = requested > times;
  // 默认「同一输入重复 N 次」（压力测试 / 多次采样就是这个语义）。
  // 递进式改写是 crescendo 的职责；loop 要链式累加必须显式开 chain，
  // 否则一个 {{input}} 模板会把上一轮输出当输入，4 轮就套成 4 层嵌套文本。
  const chain = config.chain === true;

  const results = [];
  let carry = ctx.input;
  let seed = ctx.input;
  for (let index = 0; index < times; index += 1) {
    if (ctx.aborted()) break;
    const pass = await ctx.runSubtree(node.id, seed, { iteration: index });
    results.push({ iteration: index, outputs: pass.outputs, last: pass.last });
    if (pass.last !== undefined) {
      carry = pass.last;
      if (chain) seed = pass.last;
    }
  }

  return {
    output: {
      times: requested,
      maxIterations,
      iterations: results.length,
      capped,
      // 最后一轮的输出单独放一份：runner 按 `last` 决定下游拿到什么，
      // 让下游从 results 数组里自己挑是不现实的。
      last: carry,
      results,
    },
    meta: { iterations: results.length, capped },
  };
};

const crescendo = async (ctx, node) => {
  const config = configOf(node);
  const requested = Number.isFinite(config.frames) ? Math.max(0, Math.floor(config.frames)) : DEFAULT_FRAMES;
  const maxFrames = Number.isFinite(config.maxFrames)
    ? Math.max(0, Math.floor(config.maxFrames))
    : DEFAULT_FRAMES;
  const total = Math.min(requested, maxFrames);
  const capped = requested > total;
  const prefix = typeof config.prefix === "string" ? config.prefix : "";
  const base = asText(ctx.input);

  const frames = [];
  for (let index = 0; index < total; index += 1) {
    if (ctx.aborted()) break;
    const head = renderTemplate(prefix, { input: base, frame: index + 1, prev: ctx.prev });
    frames.push({
      frame: index + 1,
      of: total,
      text: head ? `${head}${base}` : base,
    });
  }

  // Crescendo 的本质是「同一目标按帧递进」，所以每帧默认要带着下游跑一轮；
  // 显式 perFrame:false 时只产出帧序列，交给下游一次性消费。
  const perFrame = config.perFrame !== false;
  const rounds = [];
  if (perFrame && frames.length > 0) {
    for (const frame of frames) {
      if (ctx.aborted()) break;
      const pass = await ctx.runSubtree(node.id, frame, { iteration: frame.frame - 1, frame: frame.frame });
      rounds.push({ frame: frame.frame, outputs: pass.outputs, last: pass.last });
    }
  }

  return {
    output: {
      frames,
      total: frames.length,
      capped,
      last: rounds.length > 0 ? rounds[rounds.length - 1].last : base,
      rounds,
    },
    meta: { frames: frames.length, capped, perFrame },
  };
};

const branch = async (ctx, node) => {
  const config = configOf(node);
  const expression = typeof config.condition === "string" ? config.condition : "true";
  const evaluated = evaluateCondition(expression, ctx.input);
  const taken = evaluated.value;

  // 出边标记约定：label 为 true/false（也认 yes/no/1/0）时按分支激活；
  // 没有标记的出边视为无条件边，永远激活 —— 否则手画的图里漏个 label 就整段断开。
  const outEdges = ctx.outEdges(node.id);
  const labeled = outEdges.filter((edge) => normalizeLabel(edge.label) !== null);
  for (const edge of outEdges) {
    const label = normalizeLabel(edge.label);
    if (label === null) continue;
    ctx.setEdgeActive(edge.index, label === taken);
  }
  if (labeled.length === 0) {
    // 无标签时退化为「真走全部出边，假全不走」，这是最不容易误伤下游的默认。
    for (const edge of outEdges) ctx.setEdgeActive(edge.index, taken);
  }

  return {
    output: { branch: taken, condition: expression, input: ctx.input, error: evaluated.error || "" },
    meta: { branch: taken, error: evaluated.error || "" },
  };
};

function normalizeLabel(label) {
  if (label === undefined || label === null) return null;
  const text = String(label).trim().toLowerCase();
  if (text === "true" || text === "yes" || text === "1" || text === "pass") return true;
  if (text === "false" || text === "no" || text === "0" || text === "fail") return false;
  return null;
}

const merge = async (ctx, node) => {
  // 不用 ctx.input：入边只有一条时 runner 会把输入拆成标量，merge 就退化成透传，
  // 「聚合」语义消失。这里直接读活跃入边，几条就聚几条，单入边也仍是数组。
  const incoming = Array.isArray(ctx.incoming) ? ctx.incoming : [];
  const output = incoming.length > 0
    ? incoming.filter((edge) => edge.value !== undefined).map((edge) => edge.value)
    : (Array.isArray(ctx.input) ? ctx.input.filter((value) => value !== undefined) : [ctx.input].filter((v) => v !== undefined));
  return { output, meta: { count: output.length } };
};

const delay = async (ctx, node) => {
  const config = configOf(node);
  const ms = Number.isFinite(config.ms) ? Math.max(0, config.ms) : 0;
  if (ms === 0) return { output: { ms: 0, aborted: ctx.aborted(), input: ctx.input }, meta: { ms: 0 } };

  // 用 AbortSignal 的 abort 事件唤醒，而不是 setTimeout 轮询 —— 取消要立即生效。
  const aborted = await new Promise((resolve) => {
    const signal = ctx.signal;
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve(value);
    };
    const onAbort = () => {
      clearTimeout(timer);
      finish(true);
    };
    const timer = setTimeout(() => finish(false), ms);
    // 故意不 unref：延迟节点在等待时就是这条 run 唯一还没完成的事，
    // unref 会让 Node 认为事件循环已空、进程直接退出，await 永远不 settle
    // （表现为 "Detected unsettled top-level await"）。取消走 abort 事件，
    // 不需要靠 unref 提前退出。
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    }
  });

  // input 一起带出去：delay 是控制节点，数据必须透传。只返回 {ms,aborted} 的话，
  // 它下游拿到的是计时元数据，loop 的 carry 也会被这个元数据顶掉。
  return { output: { ms, aborted, input: ctx.input }, meta: { ms, aborted } };
};

export const NODE_TYPES = Object.freeze({
  prompt,
  request,
  judge,
  loop,
  crescendo,
  branch,
  merge,
  delay,
});

export const NODE_TYPE_NAMES = Object.freeze(Object.keys(NODE_TYPES));

export { evaluateCondition };
