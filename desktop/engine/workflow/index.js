/**
 * workflow 子系统装配（契约 §2.3）。
 *
 * 这一层只做三件事：把 deps 钉进闭包、把「模块级函数」和「绑定 deps 的实例方法」
 * 的签名差异抹平、把内部错误翻译成契约 §4.5 的统一错误形状。
 *
 * 为什么不把 deps 存进模块级变量：桌面服务是单进程但可能同时装配多个实例
 * （测试里最常见），模块级可变状态会让两个实例互相串数据。
 */

import { validateWorkflow, NODE_TYPE_NAMES } from "./schema.js";
import { topoSort } from "./graph.js";
import {
  runWorkflow as runWorkflowWithDeps,
  listRuns as listRunsWithDeps,
  getRun as getRunWithDeps,
  cancelRun as cancelRunWithDeps,
  NODE_TYPES,
} from "./runner.js";

function normalizeDeps(deps) {
  const source = deps && typeof deps === "object" ? deps : {};
  const log = typeof source.log === "function" ? source.log : null;
  return {
    dataDir: typeof source.dataDir === "string" ? source.dataDir : "",
    log,
    // 三个可选子系统允许为 null：节点执行器会输出 { skipped } 而不是抛。
    boundary: source.boundary || null,
    refusal: source.refusal || null,
    eval: source.eval || null,
  };
}

export function createWorkflow(deps) {
  const bound = normalizeDeps(deps);

  return {
    validateWorkflow,
    topoSort,

    // 契约里实例方法不收 deps（deps 在装配时注入），但保留显式覆盖能力，
    // 便于测试用一份临时 dataDir 复用同一个实例。
    runWorkflow(doc, options = {}) {
      return runWorkflowWithDeps(doc, { ...options, deps: options.deps || bound });
    },

    NODE_TYPES,
    NODE_TYPE_NAMES,

    listRuns(runDeps) {
      return listRunsWithDeps(runDeps || bound);
    },

    getRun(runId, runDeps) {
      return getRunWithDeps(runDeps || bound, runId);
    },

    cancelRun(runId) {
      return cancelRunWithDeps(runId);
    },
  };
}

export { validateWorkflow, topoSort, NODE_TYPES, NODE_TYPE_NAMES };
export { runWorkflowWithDeps as runWorkflow };
export const listRuns = listRunsWithDeps;
export const getRun = getRunWithDeps;
export const cancelRun = cancelRunWithDeps;
