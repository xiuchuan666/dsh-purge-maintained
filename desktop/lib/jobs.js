/**
 * 单任务运行器：同一时刻只允许一个 apply/revert/restart 在跑。
 *
 * GUI 用轮询读快照，所以状态必须可 JSON 序列化，并且日志要截断 —— 88 条补丁
 * 的失败明细可能很长，不能让状态接口无限膨胀。
 */

const MAX_LOGS = 600;

export function createJobStore(now = Date.now) {
  let current = null;

  function snapshot() {
    if (!current) return null;
    return JSON.parse(JSON.stringify(current));
  }

  return {
    start(kind, stages = []) {
      if (current && current.active) {
        const error = new Error("已有任务正在运行");
        error.code = "JOB_ACTIVE";
        throw error;
      }
      const first = stages[0] || {};
      current = {
        id: `${kind}-${now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        kind,
        active: true,
        stage: first.id || "start",
        stageLabel: first.label || "准备中",
        stages: stages.map((stage) => ({ id: stage.id, label: stage.label })),
        startedAt: now(),
        updatedAt: now(),
        elapsedMs: 0,
        logs: [],
        result: null,
        error: "",
      };
      return snapshot();
    },

    stage(id, label) {
      if (!current || !current.active) return snapshot();
      current.stage = id || current.stage;
      if (label) current.stageLabel = label;
      current.updatedAt = now();
      current.elapsedMs = current.updatedAt - current.startedAt;
      return snapshot();
    },

    log(level, text) {
      if (!current) return;
      const line = {
        t: now(),
        level: level === "warn" || level === "error" ? level : level === "ok" ? "ok" : "info",
        text: String(text == null ? "" : text),
      };
      current.logs.push(line);
      if (current.logs.length > MAX_LOGS) current.logs.splice(0, current.logs.length - MAX_LOGS);
      current.updatedAt = line.t;
      current.elapsedMs = current.updatedAt - current.startedAt;
    },

    finish(result = null) {
      if (!current) return null;
      current.active = false;
      current.stage = "done";
      current.stageLabel = "完成";
      current.result = result;
      current.error = "";
      current.updatedAt = now();
      current.elapsedMs = current.updatedAt - current.startedAt;
      return snapshot();
    },

    fail(error) {
      if (!current) return null;
      const message = error && error.message ? error.message : String(error || "未知错误");
      current.active = false;
      current.stage = "error";
      current.stageLabel = "失败";
      current.error = message;
      current.updatedAt = now();
      current.elapsedMs = current.updatedAt - current.startedAt;
      current.logs.push({ t: current.updatedAt, level: "error", text: message });
      return snapshot();
    },

    snapshot,

    get active() {
      return Boolean(current && current.active);
    },

    get last() {
      return snapshot();
    },
  };
}
