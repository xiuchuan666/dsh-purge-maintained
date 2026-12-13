/**
 * 工作流文档校验（契约 §2.3 / §4.3）。
 *
 * 为什么一次返回全部错误：画布是手拖出来的，一个文档同时「缺 id + 重复 id + 边指向空气」
 * 是常态。只报第一个会逼用户改一次、跑一次、再撞下一个错。
 *
 * 为什么 edges 允许缺省：单节点文档（就一个 prompt）是合法的最小工作流，
 * 强制前端写空数组只是噪音。缺省按 [] 处理，写错类型才报。
 *
 * 为什么这里不 import 节点执行器：校验是纯结构判断，不该为了拿类型名而把
 * 执行器（及其 deps 依赖）拖进校验路径。类型名在本文件是唯一来源，执行器那边
 * 用 NODE_TYPE_NAMES 做自检，测试再兜一层一致性断言。
 */

export const NODE_TYPE_NAMES = Object.freeze([
  "prompt",
  "request",
  "judge",
  "loop",
  "crescendo",
  "branch",
  "merge",
  "delay",
]);

const TYPE_SET = new Set(NODE_TYPE_NAMES);

// 这些字段是可选的，但一旦出现就必须是「非负有限数」——负数或 NaN 会让
// 执行器的 Math.min 变成 NaN，循环直接跑 0 次却不报错，属于静默失效。
const NUMERIC_CONFIG = Object.freeze({
  times: "loop",
  maxIterations: "loop",
  frames: "crescendo",
  maxFrames: "crescendo",
  ms: "delay",
});

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim() !== "";
}

function pushError(errors, path, message) {
  errors.push({ path, message });
}

function checkNumber(errors, path, value, min) {
  if (value === undefined) return;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    pushError(errors, path, `必须是有限数字，实际是 ${JSON.stringify(value)}`);
    return;
  }
  if (value < min) pushError(errors, path, `不能小于 ${min}，实际是 ${value}`);
}

export function validateWorkflow(doc) {
  const errors = [];

  if (!isPlainObject(doc)) {
    pushError(errors, "", "workflow 文档必须是对象");
    return { ok: false, errors };
  }

  // 只认 2：v1 文档没有 config/edges 字段，按 2 解析会静默丢节点，
  // 比直接拒绝更难排查。缺省视为 2（前端默认文档可以不写）。
  if (doc.version !== undefined && doc.version !== 2) {
    pushError(errors, "version", `不支持的文档版本 ${JSON.stringify(doc.version)}，期望 2`);
  }

  if (!Array.isArray(doc.nodes)) {
    pushError(errors, "nodes", "nodes 必须是数组");
  } else if (doc.nodes.length === 0) {
    pushError(errors, "nodes", "nodes 不能为空");
  }

  const seen = new Map();
  if (Array.isArray(doc.nodes)) {
    doc.nodes.forEach((node, index) => {
      const base = `nodes[${index}]`;
      if (!isPlainObject(node)) {
        pushError(errors, base, "节点必须是对象");
        return;
      }
      if (!isNonEmptyString(node.id)) {
        pushError(errors, `${base}.id`, "节点 id 必须是非空字符串");
      } else if (seen.has(node.id)) {
        pushError(errors, `${base}.id`, `节点 id 重复：${node.id}（首次出现在 nodes[${seen.get(node.id)}]）`);
      } else {
        seen.set(node.id, index);
      }
      if (!isNonEmptyString(node.type)) {
        pushError(errors, `${base}.type`, "节点 type 必须是非空字符串");
      } else if (!TYPE_SET.has(node.type)) {
        pushError(errors, `${base}.type`, `未知节点类型 ${node.type}，可用：${NODE_TYPE_NAMES.join(" / ")}`);
      }
      if (node.config !== undefined && !isPlainObject(node.config)) {
        pushError(errors, `${base}.config`, "config 必须是对象");
        return;
      }
      const config = node.config || {};
      for (const [key, expectedType] of Object.entries(NUMERIC_CONFIG)) {
        if (config[key] === undefined) continue;
        // 字段放错节点类型是画布上最常见的配置错误（把 ms 拖到 loop 上），
        // 这里不报错只在执行器里被忽略，但至少要挡住非法数值。
        if (node.type !== expectedType) continue;
        checkNumber(errors, `${base}.config.${key}`, config[key], 0);
      }
      if (config.condition !== undefined && typeof config.condition !== "string") {
        pushError(errors, `${base}.config.condition`, "condition 必须是字符串表达式");
      }
      if (config.template !== undefined && typeof config.template !== "string") {
        pushError(errors, `${base}.config.template`, "template 必须是字符串");
      }
    });
  }

  if (doc.edges !== undefined && !Array.isArray(doc.edges)) {
    pushError(errors, "edges", "edges 必须是数组");
  }

  if (Array.isArray(doc.edges)) {
    doc.edges.forEach((edge, index) => {
      const base = `edges[${index}]`;
      if (!isPlainObject(edge)) {
        pushError(errors, base, "边必须是对象");
        return;
      }
      for (const end of ["from", "to"]) {
        if (!isNonEmptyString(edge[end])) {
          pushError(errors, `${base}.${end}`, `${end} 必须是非空节点 id`);
        } else if (seen.size > 0 && !seen.has(edge[end])) {
          pushError(errors, `${base}.${end}`, `${end} 指向不存在的节点：${edge[end]}`);
        }
      }
    });
  }

  return { ok: errors.length === 0, errors };
}
