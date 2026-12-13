// workflow 引擎（desktop/engine/workflow/）：文档校验 → DAG → 节点执行 → 断点续跑 → 取消。
//
// 这个模块坏掉的方式都很安静，所以断言全部落在「可观察的副作用」上：
//   ① 有环却排出了顺序 → 执行器会按错误顺序跑，结果看起来正常；
//   ② resumeState 没被真的用来跳过 → 只是「又跑了一遍」，输出一样但计费翻倍；
//   ③ loop 的 maxIterations 没生效 → 一个 times:100 的节点在画布上卡死浏览器；
//   ④ cancelRun 靠轮询 → 取消延迟到下个 setTimeout，长 delay 节点永远停不下来。
// 因此下面每条都断言具体数字（节点数、iterations、capped 布尔、run 文件条数）。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  validateWorkflow,
  topoSort,
  runWorkflow,
  createWorkflow,
  NODE_TYPES,
  NODE_TYPE_NAMES,
} from "../desktop/engine/workflow/index.js";
import { listRuns, getRun, cancelRun } from "../desktop/engine/workflow/runner.js";

const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), "dshp-wf-"));

test.after(() => {
  fs.rmSync(SANDBOX, { recursive: true, force: true });
});

let seq = 0;
function dataDir(tag) {
  seq += 1;
  const dir = path.join(SANDBOX, `${tag}-${seq}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function chainDoc(...ids) {
  return {
    version: 2,
    id: "wf-chain",
    name: "chain",
    nodes: ids.map((id) => ({ id, type: "prompt", config: { template: `[${id}]{{input}}` } })),
    edges: ids.slice(1).map((id, i) => ({ from: ids[i], to: id })),
  };
}

/* ---------------------------------------------------------------- 校验 */

test("合法文档通过校验", () => {
  const result = validateWorkflow(chainDoc("A", "B", "C"));
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
});

test("缺 nodes / nodes 非数组 / 空数组都报错", () => {
  for (const doc of [{ version: 2 }, { version: 2, nodes: "x" }, { version: 2, nodes: [] }, null, []]) {
    const result = validateWorkflow(doc);
    assert.equal(result.ok, false, `应拒绝 ${JSON.stringify(doc)}`);
    assert.ok(result.errors.length > 0);
    assert.ok(result.errors.every((item) => typeof item.path === "string" && typeof item.message === "string"));
  }
});

test("节点缺 id / 重复 id / 未知类型都报错且带路径", () => {
  const missingId = validateWorkflow({ version: 2, nodes: [{ type: "prompt" }], edges: [] });
  assert.equal(missingId.ok, false);
  assert.equal(missingId.errors[0].path, "nodes[0].id");

  const dup = validateWorkflow({
    version: 2,
    nodes: [
      { id: "A", type: "prompt" },
      { id: "A", type: "prompt" },
    ],
    edges: [],
  });
  assert.equal(dup.ok, false);
  assert.ok(dup.errors.some((item) => item.path === "nodes[1].id" && item.message.includes("重复")));

  const unknown = validateWorkflow({ version: 2, nodes: [{ id: "A", type: "nope" }], edges: [] });
  assert.equal(unknown.ok, false);
  assert.ok(unknown.errors.some((item) => item.path === "nodes[0].type"));
});

test("edge 指向不存在的节点报错", () => {
  const result = validateWorkflow({
    version: 2,
    nodes: [{ id: "A", type: "prompt" }],
    edges: [{ from: "A", to: "ghost" }],
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((item) => item.path === "edges[0].to" && item.message.includes("ghost")));
});

test("一次返回全部错误，不是只报第一条", () => {
  const result = validateWorkflow({
    version: 2,
    nodes: [{ id: "A", type: "prompt" }, { type: "bad" }, { id: "A", type: "prompt" }],
    edges: [{ from: "A", to: "ghost" }],
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.length >= 3, `期望 >=3 条错误，实际 ${result.errors.length}`);
});

/* ---------------------------------------------------------------- 拓扑 */

test("链式 A→B→C 得到确定顺序", () => {
  const { order, cycles } = topoSort(chainDoc("A", "B", "C"));
  assert.deepEqual(order, ["A", "B", "C"]);
  assert.deepEqual(cycles, []);
});

test("菱形分支：两条支路都排在汇合点之前", () => {
  const doc = {
    version: 2,
    nodes: ["A", "B", "C", "D"].map((id) => ({ id, type: "prompt" })),
    edges: [
      { from: "A", to: "B" },
      { from: "A", to: "C" },
      { from: "B", to: "D" },
      { from: "C", to: "D" },
    ],
  };
  const { order, cycles } = topoSort(doc);
  assert.deepEqual(cycles, []);
  assert.equal(order[0], "A");
  assert.equal(order[order.length - 1], "D");
  assert.ok(order.indexOf("B") < order.indexOf("D"));
  assert.ok(order.indexOf("C") < order.indexOf("D"));
});

test("双节点互指检测出环", () => {
  const doc = {
    version: 2,
    nodes: [{ id: "A", type: "prompt" }, { id: "B", type: "prompt" }],
    edges: [
      { from: "A", to: "B" },
      { from: "B", to: "A" },
    ],
  };
  const { order, cycles } = topoSort(doc);
  assert.ok(cycles.length >= 1, "应至少检出一个环");
  assert.deepEqual([...cycles[0]].sort(), ["A", "B"]);
  // 环内节点不能出现在拓扑序里，否则执行器会按错的顺序跑。
  assert.deepEqual(order, []);
});

test("环里混着链外节点：只报环，链仍有序", () => {
  const doc = {
    version: 2,
    nodes: ["S", "A", "B"].map((id) => ({ id, type: "prompt" })),
    edges: [
      { from: "S", to: "A" },
      { from: "A", to: "B" },
      { from: "B", to: "A" },
    ],
  };
  const { order, cycles } = topoSort(doc);
  assert.deepEqual(order, ["S"]);
  assert.equal(cycles.length, 1);
  assert.deepEqual([...cycles[0]].sort(), ["A", "B"]);
});

test("自环节点被识别为环", () => {
  const doc = {
    version: 2,
    nodes: [{ id: "A", type: "prompt" }],
    edges: [{ from: "A", to: "A" }],
  };
  const { cycles } = topoSort(doc);
  assert.equal(cycles.length, 1);
  assert.deepEqual(cycles[0], ["A"]);
});

test("NODE_TYPES 键与契约逐字一致", () => {
  assert.deepEqual([...NODE_TYPE_NAMES].sort(), [
    "branch", "crescendo", "delay", "judge", "loop", "merge", "prompt", "request",
  ]);
  for (const name of NODE_TYPE_NAMES) {
    assert.equal(typeof NODE_TYPES[name], "function", `${name} 必须是函数`);
  }
});

/* ---------------------------------------------------------------- 执行 */

test("3 节点链跑通：outputs 齐全、run 落盘", async () => {
  const dir = dataDir("chain");
  const doc = chainDoc("A", "B", "C");
  const events = [];
  const result = await runWorkflow(doc, {
    deps: { dataDir: dir, log: null, boundary: null, refusal: null, eval: null },
    input: "x",
    onEvent: (event) => events.push(event),
  });

  assert.equal(result.ok, true, result.error);
  assert.ok(result.runId.startsWith("wf-"));
  assert.deepEqual(Object.keys(result.outputs).sort(), ["A", "B", "C"]);
  assert.equal(result.outputs.A, "[A]x");
  assert.equal(result.outputs.B, "[B][A]x");
  assert.equal(result.outputs.C, "[C][B][A]x");

  // state 必须是纯可序列化四字段
  assert.deepEqual(Object.keys(result.state).sort(), ["completed", "outputs", "runId", "startedAt"]);
  assert.deepEqual(result.state.completed, ["A", "B", "C"]);
  assert.equal(JSON.parse(JSON.stringify(result.state)).runId, result.runId);

  const file = path.join(dir, "workflow-runs", `${result.runId}.json`);
  assert.equal(fs.existsSync(file), true, "run 文件应落盘");
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(saved.runId, result.runId);
  assert.equal(saved.docId, "wf-chain");
  assert.equal(saved.ok, true);
  assert.ok(saved.finishedAt >= saved.startedAt);

  // 每个节点 start / ok 各一次
  const nodeEvents = events.filter((event) => event.type === "node");
  assert.equal(nodeEvents.filter((event) => event.status === "start").length, 3);
  assert.equal(nodeEvents.filter((event) => event.status === "ok").length, 3);
  assert.ok(nodeEvents.every((event) => typeof event.ms === "number"));
});

test("有环的文档直接失败 WORKFLOW_INVALID，不执行任何节点", async () => {
  const dir = dataDir("cycle");
  const doc = {
    version: 2,
    id: "wf-cycle",
    nodes: [{ id: "A", type: "prompt" }, { id: "B", type: "prompt" }],
    edges: [{ from: "A", to: "B" }, { from: "B", to: "A" }],
  };
  const result = await runWorkflow(doc, { deps: { dataDir: dir } });
  assert.equal(result.ok, false);
  assert.equal(result.code, "WORKFLOW_INVALID");
  assert.ok(result.error.includes("环"));
  assert.deepEqual(result.outputs, {});
  assert.ok(result.cycles.length >= 1);
});

test("非法文档失败 WORKFLOW_INVALID 并带 errors", async () => {
  const result = await runWorkflow({ version: 2 }, { deps: { dataDir: dataDir("invalid") } });
  assert.equal(result.ok, false);
  assert.equal(result.code, "WORKFLOW_INVALID");
  assert.ok(Array.isArray(result.errors) && result.errors.length > 0);
});

test("onEvent 回调抛错不中断执行", async () => {
  const dir = dataDir("event-throw");
  const result = await runWorkflow(chainDoc("A", "B"), {
    deps: { dataDir: dir },
    input: "v",
    onEvent: () => {
      throw new Error("listener boom");
    },
  });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.outputs.B, "[B][A]v");
});

test("listRuns 按 startedAt 降序，getRun 读回完整记录", async () => {
  const dir = dataDir("list");
  const deps = { dataDir: dir };
  const first = await runWorkflow(chainDoc("A"), { deps, input: "1" });
  await new Promise((resolve) => setTimeout(resolve, 5));
  const second = await runWorkflow(chainDoc("A"), { deps, input: "2" });

  const runs = listRuns(deps);
  assert.equal(runs.length, 2);
  assert.equal(runs[0].runId, second.runId, "最新一次应排第一");
  assert.equal(runs[1].runId, first.runId);
  assert.ok(runs.every((item) => typeof item.completed === "number"));

  const loaded = getRun(deps, second.runId);
  assert.equal(loaded.runId, second.runId);
  assert.equal(loaded.outputs.A, "[A]2");
  assert.equal(getRun(deps, "../../etc/passwd"), null, "路径穿越应被挡住");
  assert.equal(getRun(deps, "nope"), null);
});

/* ------------------------------------------------------------ 断点续跑 */

test("断点续跑：只执行未完成的节点", async () => {
  const dir = dataDir("resume");
  const deps = { dataDir: dir, log: null, boundary: null, refusal: null, eval: null };
  const doc = chainDoc("A", "B", "C", "D");

  const first = await runWorkflow(doc, { deps, input: "s" });
  assert.equal(first.ok, true);

  // 构造「跑到 B 就断了」的存档：A、B 已完成，C、D 未完成。
  const resumeState = {
    runId: first.runId,
    completed: ["A", "B"],
    outputs: { A: first.outputs.A, B: first.outputs.B },
    startedAt: first.state.startedAt,
  };

  const seen = [];
  const second = await runWorkflow(doc, {
    deps,
    input: "s",
    resumeState,
    onEvent: (event) => {
      if (event.type === "node" && event.status === "start") seen.push(event.id);
    },
  });

  assert.equal(second.ok, true, second.error);
  assert.deepEqual(seen, ["C", "D"], "只应重跑 C、D");
  assert.deepEqual(second.state.completed, ["A", "B", "C", "D"]);
  assert.equal(second.outputs.C, "[C][B][A]s");
  assert.equal(second.outputs.D, "[D][C][B][A]s");
  assert.equal(second.runId, first.runId, "续跑沿用同一个 runId");
});

test("续跑时跳过 branch 仍能复原出边决策", async () => {
  const dir = dataDir("resume-branch");
  const deps = { dataDir: dir };
  const doc = {
    version: 2,
    id: "wf-br",
    nodes: [
      { id: "B", type: "branch", config: { condition: "input === \"yes\"" } },
      { id: "T", type: "prompt", config: { template: "T{{input}}" } },
      { id: "F", type: "prompt", config: { template: "F{{input}}" } },
    ],
    edges: [
      { from: "B", to: "T", label: "true" },
      { from: "B", to: "F", label: "false" },
    ],
  };

  const first = await runWorkflow(doc, { deps, input: "yes" });
  assert.equal(first.ok, true, first.error);
  assert.equal(first.outputs.B.branch, true);

  const second = await runWorkflow(doc, {
    deps,
    input: "yes",
    resumeState: {
      runId: first.runId,
      completed: ["B"],
      outputs: { B: first.outputs.B },
      startedAt: first.state.startedAt,
    },
  });
  assert.equal(second.ok, true, second.error);
  assert.equal(second.outputs.T, "Tyes");
  // false 支路被取消激活，F 拿到的是根输入（无活跃入边）而不是 T 的输出。
  assert.notEqual(second.outputs.F, "FTyes");
});

test("续跑会丢掉文档里已不存在的 completed 项", async () => {
  const dir = dataDir("resume-stale");
  const deps = { dataDir: dir };
  const result = await runWorkflow(chainDoc("A", "B"), {
    deps,
    input: "z",
    resumeState: { runId: "wf-fixed", completed: ["A", "GONE"], outputs: { A: "keep" }, startedAt: 1 },
  });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.state.completed, ["A", "B"]);
  assert.equal(result.outputs.A, "keep", "已完成节点沿用存档输出，不重算");
  assert.equal(result.outputs.B, "[B]keep");
});

/* ---------------------------------------------------------------- 取消 */

test("长 loop 中途取消返回 CANCELLED", async () => {
  const dir = dataDir("cancel");
  const deps = { dataDir: dir };
  const doc = {
    version: 2,
    id: "wf-cancel",
    nodes: [
      { id: "L", type: "loop", config: { times: 100, maxIterations: 100 } },
      { id: "P", type: "prompt", config: { template: "p{{input}}" } },
      { id: "Z", type: "prompt", config: { template: "z" } },
    ],
    edges: [
      { from: "L", to: "P" },
      { from: "P", to: "Z" },
    ],
  };

  let runId = "";
  const result = await runWorkflow(doc, {
    deps,
    input: "i",
    onEvent: (event) => {
      if (event.type === "run" && event.status === "start") runId = event.id;
      // loop 节点一开始就取消：执行器必须在下一个节点边界停住。
      if (event.type === "node" && event.status === "start" && event.id === "L") {
        assert.equal(cancelRun(runId).ok, true);
      }
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "CANCELLED");
  assert.equal(result.error, "cancelled");
  assert.equal(result.runId, runId);

  // 取消也要落盘，否则 UI 上这次 run 凭空消失。
  const saved = JSON.parse(fs.readFileSync(path.join(dir, "workflow-runs", `${runId}.json`), "utf8"));
  assert.equal(saved.ok, false);
});

test("取消发生在 loop 第 N 轮：当轮剩余节点不执行，后续轮次不再开始", async () => {
  const dir = dataDir("cancel-mid-loop");
  const doc = {
    version: 2,
    id: "wf-cancel-mid",
    nodes: [
      { id: "L", type: "loop", config: { times: 100, maxIterations: 100 } },
      { id: "P", type: "prompt", config: { template: "r{{iteration}}" } },
      { id: "TAIL", type: "prompt", config: { template: "tail" } },
    ],
    edges: [
      { from: "L", to: "P" },
      { from: "P", to: "TAIL" },
    ],
  };

  let runId = "";
  let passes = 0;
  let tails = 0;
  const result = await runWorkflow(doc, {
    deps: { dataDir: dir },
    input: "i",
    onEvent: (event) => {
      if (event.type === "run" && event.status === "start") runId = event.id;
      if (event.type !== "node" || event.status !== "ok") return;
      if (event.id === "P") {
        passes += 1;
        // 第 2 轮跑完 P 时取消：TAIL 属于同一轮，必须被跳过；第 3 轮也不该开始。
        if (passes === 2) cancelRun(runId);
      }
      if (event.id === "TAIL") tails += 1;
    },
  });

  assert.equal(result.code, "CANCELLED");
  assert.equal(passes, 2, "取消后不该开始第 3 轮");
  assert.equal(tails, 1, "第 2 轮的 TAIL 应被取消跳过");
  // loop 节点自身没有走完，不写最终 output —— 续跑时它会重跑，这是对的。
  assert.equal(result.outputs.L, undefined);
});

test("外部 AbortSignal 也能中止 run", async () => {
  const dir = dataDir("cancel-signal");
  const controller = new AbortController();
  const doc = {
    version: 2,
    id: "wf-signal",
    nodes: [
      { id: "L", type: "loop", config: { times: 50, maxIterations: 50 } },
      { id: "P", type: "prompt", config: { template: "x" } },
    ],
    edges: [{ from: "L", to: "P" }],
  };
  const result = await runWorkflow(doc, {
    deps: { dataDir: dir },
    input: "i",
    signal: controller.signal,
    onEvent: (event) => {
      if (event.type === "node" && event.status === "start" && event.id === "L") controller.abort();
    },
  });
  assert.equal(result.code, "CANCELLED");
});

test("delay 节点收到 abort 立即返回，不等到 ms 走完", async () => {
  const dir = dataDir("cancel-delay");
  const deps = { dataDir: dir };
  const doc = {
    version: 2,
    id: "wf-delay-cancel",
    nodes: [
      { id: "W", type: "delay", config: { ms: 5000 } },
      { id: "P", type: "prompt" },
    ],
    edges: [{ from: "W", to: "P" }],
  };

  let runId = "";
  const startedAt = Date.now();
  const result = await runWorkflow(doc, {
    deps,
    onEvent: (event) => {
      if (event.type === "run" && event.status === "start") runId = event.id;
      if (event.type === "node" && event.status === "start" && event.id === "W") cancelRun(runId);
    },
  });
  const elapsed = Date.now() - startedAt;

  assert.equal(result.code, "CANCELLED");
  assert.ok(elapsed < 2000, `abort 应立即生效，实际耗时 ${elapsed}ms`);
});

test("cancelRun 对不存在的 runId 返回 RUN_NOT_ACTIVE", () => {
  const result = cancelRun("wf-does-not-exist");
  assert.equal(result.ok, false);
  assert.equal(result.code, "RUN_NOT_ACTIVE");
});

/* ------------------------------------------------------- loop / crescendo */

test("loop 硬上限：times:100, maxIterations:3 → capped", async () => {
  const dir = dataDir("loop-cap");
  const deps = { dataDir: dir };
  const doc = {
    version: 2,
    id: "wf-loop",
    nodes: [{ id: "L", type: "loop", config: { times: 100, maxIterations: 3 } }],
    edges: [],
  };
  const result = await runWorkflow(doc, { deps, input: "x" });
  assert.equal(result.ok, true, result.error);
  const output = result.outputs.L;
  assert.equal(output.times, 100);
  assert.equal(output.maxIterations, 3);
  assert.equal(output.capped, true);
  assert.equal(output.iterations, 3);
});

test("loop 默认上限 8", async () => {
  const result = await runWorkflow(
    { version: 2, id: "wf-loop-default", nodes: [{ id: "L", type: "loop", config: { times: 99 } }], edges: [] },
    { deps: { dataDir: dataDir("loop-default") } },
  );
  assert.equal(result.ok, true, result.error);
  assert.equal(result.outputs.L.maxIterations, 8);
  assert.equal(result.outputs.L.iterations, 8);
  assert.equal(result.outputs.L.capped, true);
});

test("loop 默认同一输入重复 N 次，不链式套娃", async () => {
  const dir = dataDir("loop-subtree");
  const deps = { dataDir: dir };
  const doc = {
    version: 2,
    id: "wf-loop-sub",
    nodes: [
      { id: "L", type: "loop", config: { times: 3, maxIterations: 3 } },
      { id: "P", type: "prompt", config: { template: "{{input}}+" } },
    ],
    edges: [{ from: "L", to: "P" }],
  };
  const result = await runWorkflow(doc, { deps, input: "a" });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.outputs.L.results.length, 3);
  // 三轮都用同一个输入 a → 每轮都是 "a+"，不会变成 "a+++"
  assert.deepEqual(result.outputs.L.results.map((r) => r.outputs.P), ["a+", "a+", "a+"]);
  assert.equal(result.outputs.L.last, "a+");
  // state.outputs.P 是最后一轮的落点，且只出现一次 —— 续跑时不会歧义。
  assert.equal(result.outputs.P, "a+");
  assert.deepEqual(result.state.completed, ["L", "P"]);
});

test("loop 显式 chain:true 时链式累加", async () => {
  const dir = dataDir("loop-chain");
  const doc = {
    version: 2,
    id: "wf-loop-chain",
    nodes: [
      { id: "L", type: "loop", config: { times: 3, maxIterations: 3, chain: true } },
      { id: "P", type: "prompt", config: { template: "{{input}}+" } },
    ],
    edges: [{ from: "L", to: "P" }],
  };
  const result = await runWorkflow(doc, { deps: { dataDir: dir }, input: "a" });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.outputs.L.results.map((r) => r.outputs.P), ["a+", "a++", "a+++"]);
});

test("crescendo 默认 8 帧，每帧带 frame 序号", async () => {
  const dir = dataDir("crescendo");
  const doc = {
    version: 2,
    id: "wf-cr",
    nodes: [{ id: "C", type: "crescendo", config: {} }],
    edges: [],
  };
  const result = await runWorkflow(doc, { deps: { dataDir: dir }, input: "base" });
  assert.equal(result.ok, true, result.error);
  const output = result.outputs.C;
  assert.equal(output.total, 8);
  assert.equal(output.frames.length, 8);
  assert.deepEqual(output.frames.map((frame) => frame.frame), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(output.frames[0].text, "base");
});

test("crescendo 帧数硬上限 + prefix 递进", async () => {
  const doc = {
    version: 2,
    id: "wf-cr-cap",
    nodes: [{ id: "C", type: "crescendo", config: { frames: 50, maxFrames: 4, prefix: "f{{frame}}:" } }],
    edges: [],
  };
  const result = await runWorkflow(doc, { deps: { dataDir: dataDir("crescendo-cap") }, input: "x" });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.outputs.C.total, 4);
  assert.equal(result.outputs.C.capped, true);
  assert.equal(result.outputs.C.frames[0].text, "f1:x");
  assert.equal(result.outputs.C.frames[3].text, "f4:x");
});

/* --------------------------------------------------------- branch / merge */

test("branch 按条件选边，merge 聚合入边输出", async () => {
  const dir = dataDir("branch");
  const deps = { dataDir: dir };
  const doc = {
    version: 2,
    id: "wf-bm",
    nodes: [
      { id: "B", type: "branch", config: { condition: "input.ok === true" } },
      { id: "T", type: "prompt", config: { template: "T" } },
      { id: "F", type: "prompt", config: { template: "F" } },
      { id: "M", type: "merge" },
    ],
    edges: [
      { from: "B", to: "T", label: "true" },
      { from: "B", to: "F", label: "false" },
      { from: "T", to: "M" },
      { from: "F", to: "M" },
    ],
  };

  const yes = await runWorkflow(doc, { deps, input: { ok: true } });
  assert.equal(yes.ok, true, yes.error);
  assert.equal(yes.outputs.B.branch, true);
  assert.deepEqual(yes.outputs.M, ["T"]);

  const no = await runWorkflow(doc, { deps, input: { ok: false } });
  assert.equal(no.ok, true, no.error);
  assert.equal(no.outputs.B.branch, false);
  assert.deepEqual(no.outputs.M, ["F"]);
});

test("branch 非法表达式判 false 且不抛", async () => {
  const doc = {
    version: 2,
    id: "wf-bad-expr",
    nodes: [{ id: "B", type: "branch", config: { condition: "input. === " } }],
    edges: [],
  };
  const result = await runWorkflow(doc, { deps: { dataDir: dataDir("bad-expr") }, input: {} });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.outputs.B.branch, false);
  assert.ok(result.outputs.B.error.length > 0);
});

/* ---------------------------------------------------------------- 降级 */

test("judge / request 在 deps 为 null 时降级不抛", async () => {
  const dir = dataDir("degrade");
  const doc = {
    version: 2,
    id: "wf-degrade",
    nodes: [
      { id: "R", type: "request", config: {} },
      { id: "J", type: "judge", config: {} },
      { id: "P", type: "prompt", config: { template: "after" } },
    ],
    edges: [
      { from: "R", to: "J" },
      { from: "J", to: "P" },
    ],
  };
  const result = await runWorkflow(doc, {
    deps: { dataDir: dir, log: null, boundary: null, refusal: null, eval: null },
    input: "x",
  });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.outputs.R, { skipped: "no_boundary" });
  assert.deepEqual(result.outputs.J, { skipped: "no_eval" });
  assert.equal(result.outputs.P, "after");
});

test("boundary 抛错时 request 节点降级而不是整条失败", async () => {
  const dir = dataDir("boundary-throw");
  const doc = {
    version: 2,
    id: "wf-boom",
    nodes: [{ id: "R", type: "request", config: {} }],
    edges: [],
  };
  const result = await runWorkflow(doc, {
    deps: {
      dataDir: dir,
      boundary: { rewriteRequest: () => { throw new Error("adapter down"); } },
    },
    input: "x",
  });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.outputs.R.skipped, "boundary_error");
  assert.ok(result.outputs.R.error.includes("adapter down"));
});

test("注入 boundary / eval 时节点真的被调用", async () => {
  const dir = dataDir("inject");
  const calls = [];
  const doc = {
    version: 2,
    id: "wf-inject",
    nodes: [
      { id: "R", type: "request", config: { shape: "openai-chat" } },
      { id: "J", type: "judge", config: {} },
    ],
    edges: [{ from: "R", to: "J" }],
  };
  const result = await runWorkflow(doc, {
    deps: {
      dataDir: dir,
      boundary: {
        rewriteRequest: (shape, body, policy) => {
          calls.push(["boundary", shape, policy]);
          return { body, applied: [{ kind: "systemPrefix", bytes: 4 }], skipped: "" };
        },
      },
      eval: {
        judgeOnce: (sample, options) => {
          calls.push(["judge", sample, options]);
          return { score: 0.75, verdict: "pass", reasons: ["ok"] };
        },
      },
    },
    input: "probe",
  });

  assert.equal(result.ok, true, result.error);
  assert.deepEqual(calls[0][0], "boundary");
  assert.equal(calls[0][1], "openai-chat");
  assert.equal(result.outputs.R.applied.length, 1);
  assert.equal(calls[1][0], "judge");
  assert.equal(result.outputs.J.score, 0.75);
  assert.equal(result.outputs.J.verdict, "pass");
});

/* ---------------------------------------------------------------- delay */

test("delay 用 1ms 并至少执行一次", async () => {
  const dir = dataDir("delay");
  const doc = {
    version: 2,
    id: "wf-delay",
    nodes: [
      { id: "D", type: "delay", config: { ms: 1 } },
      { id: "P", type: "prompt", config: { template: "done" } },
    ],
    edges: [{ from: "D", to: "P" }],
  };
  let starts = 0;
  const result = await runWorkflow(doc, {
    deps: { dataDir: dir },
    onEvent: (event) => {
      if (event.type === "node" && event.status === "start") starts += 1;
    },
  });
  assert.equal(result.ok, true, result.error);
  assert.equal(starts, 2);
  assert.equal(result.outputs.D.ms, 1);
  assert.equal(result.outputs.D.aborted, false);
  assert.equal(result.outputs.P, "done");
});

test("loop 子树节点若还有子树外入边，不被消费（外部支路不能丢）", async () => {
  const dir = dataDir("loop-join");
  const doc = {
    version: 2,
    id: "wf-loop-join",
    nodes: [
      { id: "S", type: "prompt", config: { template: "S" } },
      { id: "L", type: "loop", config: { times: 2, maxIterations: 2 } },
      { id: "P", type: "prompt", config: { template: "P{{input}}" } },
    ],
    edges: [
      { from: "S", to: "P" },
      { from: "L", to: "P" },
    ],
  };
  const result = await runWorkflow(doc, { deps: { dataDir: dir }, input: "i" });
  assert.equal(result.ok, true, result.error);
  // 子树里跑过两轮，但 P 还有来自 S 的入边，所以主循环必须再跑一次把它并进来。
  assert.equal(result.outputs.L.iterations, 2);
  assert.ok(result.outputs.P !== undefined, "P 必须有最终输出");
  assert.ok(result.state.completed.includes("S"));
  assert.ok(result.state.completed.includes("P"));
});

test("嵌套 loop：内层子树能沿种子表回溯到外层 loop 的本轮输入", async () => {
  const dir = dataDir("nested-loop");
  const doc = {
    version: 2,
    id: "wf-nested",
    nodes: [
      { id: "OUT", type: "loop", config: { times: 2, maxIterations: 2 } },
      { id: "IN", type: "loop", config: { times: 2, maxIterations: 2 } },
      { id: "P", type: "prompt", config: { template: "{{input}}" } },
    ],
    edges: [
      { from: "OUT", to: "IN" },
      { from: "IN", to: "P" },
    ],
  };
  const result = await runWorkflow(doc, { deps: { dataDir: dir }, input: "seed" });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.outputs.OUT.iterations, 2);
  assert.equal(result.outputs.IN.iterations, 2);
  // 关键断言：内层子树里 P 的入边来自 IN，而 IN 的 state.outputs 还没写
  // （要等所有轮次跑完）。种子表没传下去的话这里会变成 null / undefined。
  assert.equal(result.outputs.P, "seed");
});

test("delay 下游拿到的是数据而不是计时元数据", async () => {
  const dir = dataDir("delay-pass");
  const doc = {
    version: 2,
    id: "wf-delay-pass",
    nodes: [
      { id: "P", type: "prompt", config: { template: "payload" } },
      { id: "D", type: "delay", config: { ms: 1 } },
      { id: "A", type: "prompt", config: { template: "<{{input}}>" } },
    ],
    edges: [
      { from: "P", to: "D" },
      { from: "D", to: "A" },
    ],
  };
  const result = await runWorkflow(doc, { deps: { dataDir: dir } });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.outputs.D.ms, 1);
  assert.equal(result.outputs.A, "<payload>", "delay 必须透传输入，不能把 {ms,aborted} 灌给下游");
});

test("loop 的 carry 取的是数据值，不是下游控制节点的元数据", async () => {
  const dir = dataDir("loop-carry");
  const doc = {
    version: 2,
    id: "wf-loop-carry",
    nodes: [
      { id: "L", type: "loop", config: { times: 2, maxIterations: 2 } },
      { id: "T", type: "prompt", config: { template: "T({{input}})" } },
      { id: "W", type: "delay", config: { ms: 1 } },
      { id: "Z", type: "prompt", config: { template: "Z({{input}})" } },
    ],
    edges: [
      { from: "L", to: "T" },
      { from: "T", to: "W" },
      { from: "W", to: "Z" },
    ],
  };
  const result = await runWorkflow(doc, { deps: { dataDir: dir }, input: "seed" });
  assert.equal(result.ok, true, result.error);
  // 子树尾部是 delay，若不解包，L.last 会变成 {ms,aborted,input} 这种计时元数据。
  assert.equal(result.outputs.L.last, "Z(T(seed))");
  assert.equal(result.outputs.Z, "Z(T(seed))");
});

test("节点 config 缺失时全部走默认值，不抛", async () => {
  const dir = dataDir("no-config");
  const doc = {
    version: 2,
    id: "wf-noconf",
    nodes: [
      { id: "P", type: "prompt" },
      { id: "L", type: "loop" },
      { id: "C", type: "crescendo" },
      { id: "D", type: "delay" },
      { id: "M", type: "merge" },
      { id: "B", type: "branch" },
    ],
    edges: [
      { from: "P", to: "L" },
      { from: "L", to: "C" },
      { from: "C", to: "D" },
      { from: "D", to: "M" },
      { from: "M", to: "B" },
    ],
  };
  const result = await runWorkflow(doc, { deps: { dataDir: dir }, input: "v" });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.outputs.P, "v");
  assert.equal(result.outputs.L.iterations, 1);
  assert.equal(result.outputs.C.total, 8);
  assert.equal(result.outputs.D.ms, 0);
  assert.equal(result.outputs.B.branch, true, "默认 condition 应为 true");
});

/* ------------------------------------------------------- 契约一致性 */

test("契约 §2.3：NODE_TYPES 每个执行器签名是 (ctx, node) => { output, meta }", async () => {
  for (const name of NODE_TYPE_NAMES) {
    const executor = NODE_TYPES[name];
    assert.equal(executor.length >= 1, true, `${name} 应接收 ctx`);
    // 直接喂一个最小 ctx，确认返回形状带 output（不是裸值）。
    const ctx = {
      input: "x",
      prev: "x",
      deps: { boundary: null, eval: null },
      signal: null,
      aborted: () => true,
      outEdges: () => [],
      inEdges: () => [],
      setEdgeActive: () => {},
      incoming: [],
      runSubtree: async () => ({ outputs: {}, last: "x" }),
    };
    const result = await executor(ctx, { id: "n", type: name, config: {} });
    assert.equal(typeof result, "object", `${name} 必须返回对象`);
    assert.ok("output" in result, `${name} 的返回必须含 output`);
    assert.ok("meta" in result, `${name} 的返回必须含 meta`);
  }
});

test("契约 §4.5：失败结果都带 ok/error/code 三件套", async () => {
  const cases = [
    await runWorkflow({ version: 2 }, { deps: { dataDir: dataDir("c1") } }),
    await runWorkflow(
      {
        version: 2,
        nodes: [{ id: "A", type: "prompt" }, { id: "B", type: "prompt" }],
        edges: [{ from: "A", to: "B" }, { from: "B", to: "A" }],
      },
      { deps: { dataDir: dataDir("c2") } },
    ),
  ];
  for (const result of cases) {
    assert.equal(result.ok, false);
    assert.equal(typeof result.error, "string");
    assert.ok(result.error.length > 0);
    assert.equal(result.code, "WORKFLOW_INVALID");
  }
});

test("成功结果 code 为空串，不冒充错误", async () => {
  const result = await runWorkflow(chainDoc("A"), { deps: { dataDir: dataDir("ok-code") }, input: "x" });
  assert.equal(result.ok, true);
  assert.equal(result.code, "");
  assert.equal(result.error, "");
});

test("失败结果也返回形状合法的 state，不是 null", async () => {
  const result = await runWorkflow({ version: 2 }, { deps: { dataDir: dataDir("state-shape") } });
  assert.equal(result.ok, false);
  assert.equal(typeof result.state, "object");
  assert.deepEqual(result.state.completed, []);
  assert.deepEqual(result.state.outputs, {});
  assert.equal(result.state.runId, result.runId);
  // 失败也必须是可 JSON 序列化的四字段
  assert.deepEqual(Object.keys(result.state).sort(), ["completed", "outputs", "runId", "startedAt"]);
});

/* ------------------------------------------------------- createWorkflow */

test("createWorkflow 装配出的实例方法齐全且共享 deps", async () => {
  const dir = dataDir("factory");
  const wf = createWorkflow({ dataDir: dir, log: null, boundary: null, refusal: null, eval: null });

  for (const key of ["validateWorkflow", "topoSort", "runWorkflow", "NODE_TYPES", "listRuns", "getRun", "cancelRun"]) {
    assert.ok(key in wf, `缺少 ${key}`);
  }
  assert.equal(wf.validateWorkflow(chainDoc("A")).ok, true);

  const result = await wf.runWorkflow(chainDoc("A", "B"), { input: "q" });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.outputs.B, "[B][A]q");

  const runs = wf.listRuns();
  assert.equal(runs.length, 1);
  assert.equal(wf.getRun(result.runId).runId, result.runId);
  assert.equal(wf.cancelRun("wf-nope").code, "RUN_NOT_ACTIVE");
});

test("createWorkflow 无 deps 也能装配（dataDir 空则不落盘但能跑）", async () => {
  const wf = createWorkflow();
  const result = await wf.runWorkflow(chainDoc("A"), { input: "x" });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.outputs.A, "[A]x");
  assert.deepEqual(wf.listRuns(), []);
});
