/**
 * DAG 拓扑与环检测（契约 §2.3）。
 *
 * 为什么环要「全部」返回而不是只报一条：画布上用户可能同时画了两个独立环，
 * 只报第一个会让人改一次跑一次。这里先用 Tarjan 求强连通分量，再在每个分量内
 * 枚举初等环，每个环只保留「以声明序最小节点开头」的那一种写法 —— 否则
 * A→B→A 会以 [A,B] 和 [B,A] 两种形式各出现一次，UI 上看着像两个环。
 *
 * 为什么拓扑序用声明序做 tie-break：Kahn 算法本身对同层节点的出队顺序自由，
 * 同一份文档两次运行得到不同顺序会让断点续跑的 completed 顺序不稳定，
 * 排障时对不上号。
 */

const MAX_CYCLES = 200;
const MAX_CYCLE_LENGTH = 32;

function readNodes(doc) {
  if (!doc || !Array.isArray(doc.nodes)) return [];
  return doc.nodes.filter((node) => node && typeof node.id === "string" && node.id !== "");
}

/**
 * 把文档折成邻接表。重复边与指向不存在节点的边在这里被丢掉：
 * 它们由 validateWorkflow 负责报错，拓扑计算不该被脏数据带崩。
 */
function buildAdjacency(doc) {
  const nodes = readNodes(doc);
  const index = new Map();
  nodes.forEach((node, i) => {
    if (!index.has(node.id)) index.set(node.id, i);
  });
  const ids = [...index.keys()];
  const adj = new Map(ids.map((id) => [id, []]));
  const indeg = new Map(ids.map((id) => [id, 0]));

  const edges = Array.isArray(doc && doc.edges) ? doc.edges : [];
  const seen = new Set();
  for (const edge of edges) {
    if (!edge || typeof edge.from !== "string" || typeof edge.to !== "string") continue;
    if (!adj.has(edge.from) || !adj.has(edge.to)) continue;
    const key = `${edge.from}\u0000${edge.to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    adj.get(edge.from).push(edge.to);
    indeg.set(edge.to, indeg.get(edge.to) + 1);
  }
  return { ids, index, adj, indeg };
}

function kahn(ids, index, adj, indeg) {
  const order = [];
  const remaining = new Map(indeg);
  const ready = ids.filter((id) => remaining.get(id) === 0);
  // 每轮按声明序重排，保证同层出队顺序确定。
  while (ready.length > 0) {
    ready.sort((a, b) => index.get(a) - index.get(b));
    const id = ready.shift();
    order.push(id);
    for (const to of adj.get(id) || []) {
      const next = remaining.get(to) - 1;
      remaining.set(to, next);
      if (next === 0) ready.push(to);
    }
  }
  return order;
}

/** Tarjan 强连通分量；返回的是分量数组，每个分量是节点 id 数组。 */
function stronglyConnected(ids, adj) {
  const indexOf = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const components = [];
  let counter = 0;

  // 迭代版 Tarjan：自环下游挂几万节点长链时残差集极大，递归 visit 会 Maximum call stack size exceeded。
  const visitIterative = (startId) => {
    const frames = [{ id: startId, iter: (adj.get(startId) || [])[Symbol.iterator]() }];
    indexOf.set(startId, counter);
    low.set(startId, counter);
    counter += 1;
    stack.push(startId);
    onStack.add(startId);

    while (frames.length) {
      const top = frames[frames.length - 1];
      const next = top.iter.next();
      if (!next.done) {
        const to = next.value;
        if (!indexOf.has(to)) {
          indexOf.set(to, counter);
          low.set(to, counter);
          counter += 1;
          stack.push(to);
          onStack.add(to);
          frames.push({ id: to, iter: (adj.get(to) || [])[Symbol.iterator]() });
        } else if (onStack.has(to)) {
          low.set(top.id, Math.min(low.get(top.id), indexOf.get(to)));
        }
        continue;
      }
      frames.pop();
      const id = top.id;
      if (frames.length) {
        const parentId = frames[frames.length - 1].id;
        low.set(parentId, Math.min(low.get(parentId), low.get(id)));
      }
      if (low.get(id) === indexOf.get(id)) {
        const component = [];
        for (;;) {
          const popped = stack.pop();
          onStack.delete(popped);
          component.push(popped);
          if (popped === id) break;
        }
        components.push(component);
      }
    }
  };

  for (const id of ids) {
    if (!indexOf.has(id)) visitIterative(id);
  }
  return components;
}

/** 在单个强连通分量里枚举初等环；只允许走声明序 >= start 的节点，避免同一环被旋转重复计数。 */
function enumerateCycles(component, adj, index) {
  const members = new Set(component);
  const startOrder = [...component].sort((a, b) => index.get(a) - index.get(b));
  const cycles = [];

  for (const start of startOrder) {
    if (cycles.length >= MAX_CYCLES) break;
    const startIndex = index.get(start);
    const path = [start];
    const onPath = new Set([start]);

    const walk = (current) => {
      if (cycles.length >= MAX_CYCLES) return;
      for (const next of adj.get(current) || []) {
        if (!members.has(next)) continue;
        if (next === start) {
          cycles.push([...path]);
          if (cycles.length >= MAX_CYCLES) return;
          continue;
        }
        if (index.get(next) < startIndex) continue;
        if (onPath.has(next)) continue;
        if (path.length >= MAX_CYCLE_LENGTH) continue;
        path.push(next);
        onPath.add(next);
        walk(next);
        path.pop();
        onPath.delete(next);
      }
    };

    walk(start);
  }
  return cycles;
}

export function topoSort(doc) {
  const { ids, index, adj, indeg } = buildAdjacency(doc);
  const order = kahn(ids, index, adj, indeg);
  const ordered = new Set(order);
  const residual = ids.filter((id) => !ordered.has(id));

  const cycles = [];
  if (residual.length > 0) {
    const residualSet = new Set(residual);
    const components = stronglyConnected(residual, adj);
    for (const component of components) {
      // 单节点分量只有自环才算环；环下游的普通节点也会留成单点分量。
      const isSelfLoop = component.length === 1 && (adj.get(component[0]) || []).includes(component[0]);
      if (component.length === 1 && !isSelfLoop) continue;
      if (!component.every((id) => residualSet.has(id))) continue;
      cycles.push(...enumerateCycles(component, adj, index));
      if (cycles.length >= MAX_CYCLES) break;
    }
  }

  return { order, cycles };
}

/** 供执行器用：把 edges 折成 from/to 两张表，并保留原始下标以便标记分支是否激活。 */
export function buildEdgeIndex(doc) {
  const nodes = readNodes(doc);
  const known = new Set(nodes.map((node) => node.id));
  const edges = (Array.isArray(doc && doc.edges) ? doc.edges : [])
    .map((edge, index) => ({ ...edge, index }))
    .filter((edge) => edge && known.has(edge.from) && known.has(edge.to));

  const out = new Map(nodes.map((node) => [node.id, []]));
  const into = new Map(nodes.map((node) => [node.id, []]));
  for (const edge of edges) {
    out.get(edge.from).push(edge);
    into.get(edge.to).push(edge);
  }
  return { edges, out, into };
}
