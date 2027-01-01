/**
 * 工作流执行器：拓扑遍历 + 断点续跑 + 取消（契约 §2.3）。
 *
 * 四个设计决定，都是为了避免「跑完才发现结果不对」：
 *
 * 1. **控制节点不吞数据**。branch / loop / crescendo 的 output 是「决策记录」而不是
 *    数据本身（契约要求 output 里带 branch、iterations、frames 这类信息）。但下游
 *    拿到决策对象是没用的 —— 模板里 {{input}} 会被渲染成一坨 JSON。所以取值时按
 *    节点类型解包：branch 取 output.input，loop / crescendo 取 output.last。
 *
 * 2. **loop 的下游归 loop 所有**。子图跑完最后一轮后把节点标成 consumed，主循环
 *    不再重复执行它们。否则一个 loop 下游挂着 request 节点，就会被真的请求 N+1 次
 *    —— 断点续跑省下来的调用又被这里白烧回去。consumed 的节点仍写 state.outputs
 *    （最后一轮的输出），保证契约里「一个节点一个最终输出」不变。
 *
 * 3. **分支决策可从 outputs 反推**。resume 时被跳过的 branch 不会重新求值，但它的
 *    出边该不该激活必须复原。契约 §2.3 只认 runId / completed / outputs / startedAt
 *    四个 state 字段，所以不额外加字段，而是从 outputs[id].branch 反推 ——
 *    输出本身就是那次决策的存档。
 *
 * 4. **取消靠 AbortController，不靠轮询**。cancelRun 只做 controller.abort()，正在跑
 *    的节点在下一次 ctx.aborted() 检查点停住；delay 节点直接监听 abort 事件，不会把
 *    取消拖到一个 ms 之后。runId 在开始时就通过 onEvent 的 run 事件发出去，否则调用方
 *    拿到返回值之前根本没有句柄可以取消。
 */

import fs from "node:fs";
import path from "node:path";

import { validateWorkflow, NODE_TYPE_NAMES } from "./schema.js";
import { topoSort, buildEdgeIndex } from "./graph.js";
import { NODE_TYPES, DEFAULT_MAX_ITERATIONS, DEFAULT_FRAMES } from "./nodes/index.js";

/** 嵌套子树的总节点预算。loop 里套 loop 时 maxIterations 只能限一层，
 *  真正的爆炸是「下游又包含自己」，用总量兜底比递归深度更可靠。 */
const SUBTREE_BUDGET = 5000;
const MAX_SUBTREE_DEPTH = 4;
const MAX_RUNS_LISTED = 50;
const RUNS_DIR = "workflow-runs";

/** 正在跑的 run：runId -> { controller, startedAt }。cancelRun 只碰这张表。 */
const activeRuns = new Map();

const CONTROL_TYPES = new Set(["branch", "loop", "crescendo", "delay"]);

function nowMs() {
  return Date.now();
}

function makeRunId() {
  return `wf-${nowMs().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function safeClone(value) {
  if (value === undefined) return undefined;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    // 循环引用或 BigInt 这类不可序列化的输出，降级成字符串而不是让整个 run 崩掉。
    try {
      return String(value);
    } catch {
      return "[unserializable]";
    }
  }
}

function logLine(deps, level, text) {
  if (!deps || typeof deps.log !== "function") return;
  try {
    deps.log(level, text);
  } catch {
    // 日志实现坏掉不能影响执行。
  }
}

function emit(onEvent, event) {
  if (typeof onEvent !== "function") return;
  try {
    onEvent(event);
  } catch {
    // 契约明确要求：回调抛错不能中断执行。
  }
}

function normalizeDeps(deps) {
  const source = deps && typeof deps === "object" ? deps : {};
  return {
    dataDir: typeof source.dataDir === "string" ? source.dataDir : "",
    log: typeof source.log === "function" ? source.log : null,
    boundary: source.boundary || null,
    refusal: source.refusal || null,
    eval: source.eval || null,
  };
}

function runsDirOf(deps) {
  if (!deps.dataDir) return "";
  return path.join(deps.dataDir, RUNS_DIR);
}

function safeRunId(runId) {
  return typeof runId === "string" && runId.length > 0 && runId.length <= 128
    && !/[\\/]/.test(runId) && !runId.includes("..") && !runId.includes("\0");
}

function persistRun(deps, record) {
  const dir = runsDirOf(deps);
  if (!dir || !safeRunId(record && record.runId)) return "";
  try {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${record.runId}.json`);
    fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`, "utf8");
    return file;
  } catch (error) {
    logLine(deps, "warn", `工作流落盘失败：${error && error.message ? error.message : error}`);
    return "";
  }
}

function readRunFile(dir, runId) {
  if (!safeRunId(runId)) return null;
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, `${runId}.json`), "utf8"));
  } catch {
    return null;
  }
}

function summarize(record) {
  const state = record && record.state && typeof record.state === "object" ? record.state : {};
  const completed = Array.isArray(state.completed) ? state.completed : [];
  return {
    runId: record.runId,
    docId: record.docId || "",
    ok: Boolean(record.ok),
    startedAt: Number(record.startedAt) || 0,
    finishedAt: Number(record.finishedAt) || 0,
    completed: completed.length,
    error: record.error || "",
  };
}

function normalizeBranchLabel(label) {
  if (label === undefined || label === null) return null;
  const text = String(label).trim().toLowerCase();
  if (["true", "yes", "1", "pass"].includes(text)) return true;
  if (["false", "no", "0", "fail"].includes(text)) return false;
  return null;
}

/**
 * 控制节点的 output 是决策记录，不是数据。下游要的是被它们带过去的那个值。
 * 这个函数是「控制流与数据流分离」的唯一落点：改这里等于改所有下游的输入。
 */
function unwrapOutput(node, output) {
  if (!node || !CONTROL_TYPES.has(node.type)) return output;
  if (output === null || typeof output !== "object") return output;
  if (node.type === "branch" || node.type === "delay") {
    return Object.prototype.hasOwnProperty.call(output, "input") ? output.input : output;
  }
  return Object.prototype.hasOwnProperty.call(output, "last") ? output.last : output;
}

/* ------------------------------------------------------------------ *
 * 状态
 * ------------------------------------------------------------------ */

function freshState(runId, resumeState) {
  const startedAt = nowMs();
  if (!resumeState || typeof resumeState !== "object") {
    return { runId, completed: [], outputs: {}, startedAt };
  }
  const completed = Array.isArray(resumeState.completed)
    ? resumeState.completed.filter((id) => typeof id === "string")
    : [];
  const outputs = resumeState.outputs && typeof resumeState.outputs === "object" ? resumeState.outputs : {};
  return {
    runId: typeof resumeState.runId === "string" && resumeState.runId ? resumeState.runId : runId,
    // 去重但保序：completed 决定跳过集合，重复项不影响行为，留着会让 UI 显示重复。
    completed: [...new Set(completed)],
    outputs: safeClone(outputs) || {},
    startedAt: Number(resumeState.startedAt) || startedAt,
  };
}

/* ------------------------------------------------------------------ *
 * 执行上下文
 * ------------------------------------------------------------------ */

function buildContext({ doc, deps, edges, state, aborted, signal, nodesById, rootInput, budget, consumed, completed, onEvent }) {
  const { out, into } = edges;
  const active = new Map(edges.edges.map((edge) => [edge.index, true]));

  const ctx = {
    doc,
    deps,
    signal: signal || null,
    aborted,
    rootInput,
    consumed,
    incoming: [],

    outEdges(id) {
      return out.get(id) || [];
    },
    inEdges(id) {
      return into.get(id) || [];
    },
    setEdgeActive(index, value) {
      active.set(index, Boolean(value));
    },
    edgeActive(index) {
      return active.get(index) !== false;
    },

    /** 当前节点该收到什么：0 条入边用根输入，1 条用它的输出，多条给数组。 */
    resolveInput(id) {
      const incoming = (into.get(id) || []).filter((edge) => active.get(edge.index) !== false);
      const values = incoming.map((edge) => unwrapOutput(nodesById.get(edge.from), state.outputs[edge.from]));
      ctx.incoming = incoming.map((edge, i) => ({ from: edge.from, label: edge.label, value: values[i] }));
      if (values.length === 0) return rootInput;
      if (values.length === 1) return values[0];
      return values;
    },

    /** 子图执行完，把它的节点登记成「已被消费」，主循环不再重复跑。 */
    markConsumed(outputs, subtreeRoot) {
      for (const [id, output] of Object.entries(outputs)) {
        // 有子树外入边的节点不消费：它属于两条流，主循环还得用它把外部数据并进来。
        // 消费掉会让那条外部支路静默消失 —— 画布上看不出错，结果就是少一路数据。
        const incoming = into.get(id) || [];
        const ownedBySubtree = incoming.every(
          (edge) => edge.from === subtreeRoot || Object.prototype.hasOwnProperty.call(outputs, edge.from),
        );
        if (!ownedBySubtree) continue;
        state.outputs[id] = output;
        consumed.add(id);
        // consumed 的节点也算「完成」：续跑时必须跳过，否则整个子图会被重跑一遍。
        if (!completed.has(id)) {
          state.completed.push(id);
          completed.add(id);
        }
      }
    },

    async runSubtree(nodeId, input, meta) {
      return runSubtree(nodeId, input, meta);
    },
  };

  /**
   * 跑一遍 nodeId 的下游子图。
   *
   * 子树有自己的分支激活表：某一轮里 branch 的决策不该污染主流程的边状态。
   * 子树节点的输入若来自子树根（也就是 loop 自己），取本轮 seed；来自子树内部
   * 则取本轮局部输出 —— 这是「每轮递进」能成立的原因。
   */
  async function runSubtree(nodeId, input, meta = {}) {
    const depth = meta.depth || 0;
    if (depth >= MAX_SUBTREE_DEPTH) return { outputs: {}, last: input, truncated: "max_depth" };
    if (budget.used >= SUBTREE_BUDGET) return { outputs: {}, last: input, truncated: "budget" };

    // 祖先子树根的种子值。嵌套 loop 时，内层节点的入边可能来自外层 loop ——
    // 那个 loop 还没写 state.outputs（它要等所有轮次跑完），只能沿种子表往上找。
    const seeds = meta.seeds instanceof Map ? meta.seeds : new Map();

    // 子图 = 从 nodeId 的出边出发可达的节点（不含自己）。环已被拒绝，这里不会绕回来。
    const reachable = new Set();
    const queue = (out.get(nodeId) || []).map((edge) => edge.to);
    while (queue.length > 0) {
      const id = queue.shift();
      if (id === nodeId || reachable.has(id)) continue;
      reachable.add(id);
      for (const edge of out.get(id) || []) queue.push(edge.to);
    }
    if (reachable.size === 0) return { outputs: {}, last: input };

    const localActive = new Map();
    const localOutputs = {};
    // 把「本子树根的种子」并进种子表，供更深一层的 runSubtree 回溯。
    const childSeeds = new Map(seeds);
    childSeeds.set(nodeId, input);
    let last;

    const childCtx = {
      ...ctx,
      incoming: [],
      outEdges: (id) => out.get(id) || [],
      inEdges: (id) => into.get(id) || [],
      setEdgeActive: (index, value) => localActive.set(index, Boolean(value)),
      edgeActive: (index) => localActive.get(index) !== false,
      resolveInput(id) {
        const incoming = (into.get(id) || []).filter((edge) => localActive.get(edge.index) !== false);
        const values = incoming.map((edge) => {
          let raw;
          if (reachable.has(edge.from)) raw = localOutputs[edge.from];
          else if (childSeeds.has(edge.from)) raw = childSeeds.get(edge.from);
          else raw = state.outputs[edge.from];
          return unwrapOutput(nodesById.get(edge.from), raw);
        });
        childCtx.incoming = incoming.map((edge, i) => ({ from: edge.from, label: edge.label, value: values[i] }));
        if (values.length === 0) return input;
        if (values.length === 1) return values[0];
        return values;
      },
    };

    const subOrder = state.order.filter((id) => reachable.has(id));
    for (const id of subOrder) {
      if (aborted()) return { outputs: localOutputs, last, truncated: "aborted" };
      if (budget.used >= SUBTREE_BUDGET) return { outputs: localOutputs, last, truncated: "budget" };
      const node = nodesById.get(id);
      const executor = node ? NODE_TYPES[node.type] : null;
      if (!node || typeof executor !== "function") continue;

      const incoming = into.get(id) || [];
      if (incoming.length > 0 && !incoming.some((edge) => localActive.get(edge.index) !== false)) continue;

      budget.used += 1;
      const nodeInput = childCtx.resolveInput(id);
      // 子图节点也是节点，契约要求「每完成一个节点回调一次」。带 iteration / frame
      // 是为了让 UI 能把「第 3 轮里的 P」和「第 4 轮里的 P」分开显示。
      const startedAt = nowMs();
      emit(onEvent, {
        type: "node",
        id,
        status: "start",
        ms: 0,
        iteration: meta.iteration || 0,
        frame: meta.frame || 0,
        depth: depth + 1,
      });
      let result;
      try {
        result = await executor(
          {
            ...childCtx,
            input: nodeInput,
            prev: last,
            iteration: meta.iteration || 0,
            frame: meta.frame || 0,
            depth: depth + 1,
            // 嵌套 loop 靠这里把种子表传下去，否则内层子树的入边回溯不到外层 loop。
            runSubtree: (nestedId, nestedInput, nestedMeta = {}) =>
              runSubtree(nestedId, nestedInput, {
                ...nestedMeta,
                depth: depth + 1,
                seeds: childSeeds,
              }),
          },
          node,
        );
      } catch (error) {
        emit(onEvent, {
          type: "node",
          id,
          status: "error",
          ms: nowMs() - startedAt,
          iteration: meta.iteration || 0,
          depth: depth + 1,
          error: error && error.message ? error.message : String(error),
        });
        throw error;
      }
      localOutputs[id] = safeClone(result ? result.output : undefined);
      // last 存解包后的数据值：loop 的 carry 用的是这个，存成 {ms,aborted} 这类
      // 控制元数据会让下一轮把元数据当输入，最后一路污染到下游模板。
      last = unwrapOutput(node, localOutputs[id]);
      emit(onEvent, {
        type: "node",
        id,
        status: "ok",
        ms: nowMs() - startedAt,
        iteration: meta.iteration || 0,
        frame: meta.frame || 0,
        depth: depth + 1,
        meta: safeClone(result ? result.meta : undefined),
      });
    }

    // 最后一轮的输出成为这些节点的「最终输出」；后一轮覆盖前一轮，所以放这里最准。
    ctx.markConsumed(localOutputs, nodeId);
    return { outputs: localOutputs, last };
  }

  return ctx;
}

/* ------------------------------------------------------------------ *
 * 主循环
 * ------------------------------------------------------------------ */

async function executeRun({ doc, deps, state, signal, onEvent, rootInput, controller }) {
  const edges = buildEdgeIndex(doc);
  const nodesById = new Map(doc.nodes.map((node) => [node.id, node]));
  const completed = new Set(state.completed);
  const consumed = new Set();
  const budget = { used: 0 };

  const aborted = () => {
    if (signal && signal.aborted) return true;
    return Boolean(controller && controller.signal.aborted);
  };

  const ctx = buildContext({
    doc,
    deps,
    edges,
    state,
    aborted,
    signal: signal || (controller ? controller.signal : null),
    nodesById,
    rootInput,
    budget,
    consumed,
    completed,
    onEvent,
  });

  let last = rootInput;

  for (const id of state.order) {
    if (aborted()) return { cancelled: true };

    const node = nodesById.get(id);
    if (!node) continue;

    // 已被上游 loop / crescendo 消费：最终输出已经在 state.outputs 里，不再跑第二遍。
    if (consumed.has(id)) {
      if (state.outputs[id] !== undefined) last = unwrapOutput(node, state.outputs[id]);
      continue;
    }

    if (completed.has(id)) {
      // 跳过已完成节点时，branch 的出边决策要从存档里复原，否则续跑后分支全断。
      if (node.type === "branch") {
        const recorded = state.outputs[id];
        const decision = recorded && typeof recorded === "object" ? recorded.branch : undefined;
        if (typeof decision === "boolean") {
          const outEdges = edges.out.get(id) || [];
          const labeled = outEdges.filter((edge) => normalizeBranchLabel(edge.label) !== null);
          if (labeled.length === 0) {
            for (const edge of outEdges) ctx.setEdgeActive(edge.index, decision);
          } else {
            for (const edge of labeled) ctx.setEdgeActive(edge.index, normalizeBranchLabel(edge.label) === decision);
          }
        }
      }
      const value = state.outputs[id];
      if (value !== undefined) last = unwrapOutput(node, value);
      continue;
    }

    // 分支未选中的支路：所有入边都不活跃就整节点跳过，且不写 output。
    // 否则 merge 会把「本该不存在的支路」也聚进来。
    const incoming = edges.into.get(id) || [];
    if (incoming.length > 0 && !incoming.some((edge) => ctx.edgeActive(edge.index))) {
      continue;
    }

    const executor = NODE_TYPES[node.type];
    if (typeof executor !== "function") {
      return { error: `未知节点类型：${node.type}（节点 ${id}）`, code: "WORKFLOW_INVALID" };
    }

    const input = ctx.resolveInput(id);
    const startedAt = nowMs();
    emit(onEvent, { type: "node", id, status: "start", ms: 0 });

    let result;
    try {
      result = await executor({ ...ctx, input, prev: last, iteration: 0, frame: 0, depth: 0 }, node);
    } catch (error) {
      const ms = nowMs() - startedAt;
      emit(onEvent, {
        type: "node",
        id,
        status: "error",
        ms,
        error: error && error.message ? error.message : String(error),
      });
      return {
        error: `节点 ${id} 执行失败：${error && error.message ? error.message : String(error)}`,
        code: "NODE_FAILED",
      };
    }

    const output = safeClone(result ? result.output : undefined);

    // 取消发生在节点执行过程中：这个节点的 output 是半成品（例如 loop 只跑了 2/100 轮），
    // 记成 completed 会让续跑直接跳过它，剩下的轮次永远补不回来。所以先判取消再登记。
    if (aborted()) {
      const ms = nowMs() - startedAt;
      emit(onEvent, {
        type: "node",
        id,
        status: "cancelled",
        ms,
        meta: safeClone(result ? result.meta : undefined),
      });
      return { cancelled: true };
    }

    state.outputs[id] = output;
    if (!completed.has(id)) {
      state.completed.push(id);
      completed.add(id);
    }
    last = unwrapOutput(node, output);
    const ms = nowMs() - startedAt;
    emit(onEvent, {
      type: "node",
      id,
      status: "ok",
      ms,
      meta: safeClone(result ? result.meta : undefined),
    });
  }

  return { cancelled: false };
}

/* ------------------------------------------------------------------ *
 * 对外
 * ------------------------------------------------------------------ */

export async function runWorkflow(doc, options = {}) {
  const deps = normalizeDeps(options.deps);
  const onEvent = options.onEvent;
  const signal = options.signal || null;
  const resumeState = options.resumeState || null;
  const fallbackRunId = resumeState && typeof resumeState.runId === "string" && resumeState.runId
    ? resumeState.runId
    : makeRunId();

  const validation = validateWorkflow(doc);
  if (!validation.ok) {
    return {
      ok: false,
      runId: fallbackRunId,
      outputs: {},
      // 校验失败时给一个形状合法的空 state，而不是 null：调用方（GUI / 服务层）
      // 会直接读 state.completed，null 会在那里炸成一个和真正原因无关的 TypeError。
      state: { runId: fallbackRunId, completed: [], outputs: {}, startedAt: 0 },
      error: validation.errors.map((item) => `${item.path || "(root)"}: ${item.message}`).join("; "),
      code: "WORKFLOW_INVALID",
      errors: validation.errors,
    };
  }

  const { order, cycles } = topoSort(doc);
  if (cycles.length > 0) {
    const rendered = cycles.map((cycle) => cycle.join(" → ")).join(" | ");
    return {
      ok: false,
      runId: fallbackRunId,
      outputs: {},
      state: { runId: fallbackRunId, completed: [], outputs: {}, startedAt: 0 },
      error: `工作流存在环：${rendered}`,
      code: "WORKFLOW_INVALID",
      cycles,
    };
  }

  const state = freshState(fallbackRunId, resumeState);
  state.order = order;

  // 上一轮 completed 里可能有文档已经删掉的节点，留着会让续跑看起来「跳过了不存在的东西」。
  const known = new Set(doc.nodes.map((node) => node.id));
  state.completed = state.completed.filter((id) => known.has(id));

  const controller = new AbortController();
  activeRuns.set(state.runId, { controller, startedAt: state.startedAt });

  const rootInput = options.input !== undefined
    ? options.input
    : (doc && doc.input !== undefined
      ? doc.input
      : (doc && doc.meta && doc.meta.input !== undefined ? doc.meta.input : null));

  // runId 必须先发出去，调用方才有取消句柄 —— 返回值要等整条跑完。
  emit(onEvent, { type: "run", id: state.runId, status: "start", ms: 0 });
  logLine(deps, "info", `工作流开始：${state.runId}（${doc.nodes.length} 节点）`);

  let outcome;
  try {
    outcome = await executeRun({ doc, deps, state, signal, onEvent, rootInput, controller });
  } catch (error) {
    outcome = { error: error && error.message ? error.message : String(error), code: "WORKFLOW_FAILED" };
  } finally {
    activeRuns.delete(state.runId);
  }

  const finishedAt = nowMs();
  // completed 的顺序按拓扑序归一：子树节点是「先执行、后登记」的，直接 append 会让
  // 它排在父节点前面，续跑存档和 UI 列表读起来都不对。
  const orderIndex = new Map(order.map((id, i) => [id, i]));
  state.completed.sort((a, b) => (orderIndex.get(a) ?? Number.MAX_SAFE_INTEGER) - (orderIndex.get(b) ?? Number.MAX_SAFE_INTEGER));
  const serializableState = {
    runId: state.runId,
    completed: state.completed,
    outputs: state.outputs,
    startedAt: state.startedAt,
  };

  let ok = false;
  let errorText = "";
  let code;
  if (outcome && outcome.cancelled) {
    errorText = "cancelled";
    code = "CANCELLED";
  } else if (outcome && outcome.error) {
    errorText = outcome.error;
    code = outcome.code || "WORKFLOW_FAILED";
  } else {
    ok = true;
  }

  const record = {
    runId: state.runId,
    docId: doc && doc.id ? String(doc.id) : "",
    ok,
    outputs: serializableState.outputs,
    state: serializableState,
    startedAt: state.startedAt,
    finishedAt,
  };
  const file = persistRun(deps, record);

  emit(onEvent, {
    type: "run",
    id: state.runId,
    status: ok ? "ok" : code === "CANCELLED" ? "cancelled" : "error",
    ms: finishedAt - state.startedAt,
  });
  logLine(deps, ok ? "info" : "warn", `工作流结束：${state.runId} ok=${ok}${errorText ? ` ${errorText}` : ""}`);

  const result = {
    ok,
    runId: state.runId,
    outputs: serializableState.outputs,
    state: serializableState,
    error: errorText,
    code: ok ? "" : code,
  };
  if (file) result.file = file;
  return result;
}

export function listRuns(deps) {
  const dir = runsDirOf(normalizeDeps(deps));
  if (!dir) return [];
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const runs = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const record = readRunFile(dir, name.slice(0, -".json".length));
    if (!record || !record.runId) continue;
    runs.push(summarize(record));
  }
  runs.sort((a, b) => b.startedAt - a.startedAt);
  return runs.slice(0, MAX_RUNS_LISTED);
}

export function getRun(deps, runId) {
  const dir = runsDirOf(normalizeDeps(deps));
  if (!dir || typeof runId !== "string" || !runId) return null;
  // runId 来自 HTTP 查询串，拼路径前先挡掉 `../` 之类 —— 否则读接口就是任意文件读。
  if (runId.includes("/") || runId.includes("\\") || runId.includes("..")) return null;
  return readRunFile(dir, runId);
}

export function cancelRun(runId) {
  const entry = activeRuns.get(runId);
  if (!entry) {
    return { ok: false, error: "该 run 不在运行中", code: "RUN_NOT_ACTIVE" };
  }
  entry.controller.abort();
  return { ok: true, runId };
}

export { NODE_TYPES, NODE_TYPE_NAMES, DEFAULT_MAX_ITERATIONS, DEFAULT_FRAMES };
