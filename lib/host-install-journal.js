import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function defaultHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), ".dsh");
}

// kind="host" 是宿主换树事务；默认（profile）是插件树事务，两者绝不能共用一份 journal。
export function journalPath(home, kind) {
  const name = kind === "host" ? "host-tree-install-journal.json" : "host-install-journal.json";
  return path.join(String(home || defaultHome()), "dsh-purge", name);
}

export function loadJournal(home, kind) {
  try {
    const value = JSON.parse(fs.readFileSync(journalPath(home, kind), "utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

export function saveJournal(home, journal, kind) {
  const file = journalPath(home, kind);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const next = Object.assign({}, journal, { updatedAt: new Date().toISOString() });
  const tmp = file + ".tmp-" + process.pid + "-" + Date.now().toString(36);
  try {
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n");
    fs.renameSync(tmp, file);
  } catch (error) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* 清理失败不盖住原错 */ }
    throw error;
  }
  return next;
}

/** 未收尾的安装：pending 与未回滚的 failed 都算，必须先 rollback 或显式 --force。 */
export function pendingJournal(home, kind) {
  const j = loadJournal(home, kind);
  return j && (j.state === "pending" || j.state === "failed") ? j : null;
}

export function beginInstall(home, input, kind) {
  const opts = input || {};
  const existing = pendingJournal(home, kind);
  if (existing && !opts.force) {
    const err = new Error("上一次安装未收尾（startedAt " + existing.startedAt + "）；先 --rollback，确认无影响再用 --force");
    err.code = "PENDING_INSTALL";
    throw err;
  }
  return saveJournal(home, {
    version: 1,
    state: "pending",
    startedAt: new Date().toISOString(),
    finishedAt: null,
    tree: opts.tree || null,
    resources: opts.resources || null,
    exe: opts.exe || null,
    previous: opts.previous || null,
    asarBackup: opts.asarBackup || null,
    steps: [],
    error: null,
  }, kind);
}

export function recordStep(home, name, ok, note, kind) {
  const j = loadJournal(home, kind);
  if (!j) throw new Error("没有安装 journal");
  j.steps = (j.steps || []).concat([{ name: name, ok: !!ok, note: note || "", at: new Date().toISOString() }]);
  return saveJournal(home, j, kind);
}

export function finishInstall(home, kind) {
  const j = loadJournal(home, kind);
  if (!j) throw new Error("没有安装 journal");
  j.state = "done";
  j.finishedAt = new Date().toISOString();
  return saveJournal(home, j, kind);
}

export function failInstall(home, opts, kind) {
  const o = opts || {};
  const j = loadJournal(home, kind);
  if (!j) throw new Error("没有安装 journal");
  j.state = o.rolledBack ? "rolled-back" : "failed";
  j.finishedAt = new Date().toISOString();
  j.error = o.error || "";
  return saveJournal(home, j, kind);
}

export function rollbackPlan(journal) {
  if (!journal || typeof journal !== "object") {
    return { ok: false, reason: "没有可用的安装 journal" };
  }
  if (journal.state !== "pending" && journal.state !== "failed") {
    return { ok: false, reason: "journal state=" + String(journal.state) + "，只有 pending/failed 可回滚" };
  }
  if (typeof journal.previous !== "string" || !journal.previous) {
    return { ok: false, reason: "journal 里没有上一棵树（previous）" };
  }
  if (typeof journal.resources !== "string" || !journal.resources) {
    return { ok: false, reason: "journal 里没有 resources" };
  }
  // 拒绝 NUL 字节（path.resolve 后 fs 调用会抛 ERR_INVALID_ARG_VALUE）与文件系统根目录。
  if (journal.resources.includes("\0") || journal.previous.includes("\0")) {
    return { ok: false, reason: "路径含 NUL 字节" };
  }
  const resources = path.resolve(journal.resources);
  const previous = path.resolve(journal.previous);
  if (resources === path.parse(resources).root) {
    return { ok: false, reason: "resources 不能是文件系统根目录" };
  }
  // 只允许还原 resources 下、形如 app.prev-* 的目录，防止对象/任意路径被当目录删除现役 app。
  if (path.dirname(previous) !== resources || !/^app\.prev-/.test(path.basename(previous))) {
    return { ok: false, reason: "previous 不是本 resources 下的 app.prev-* 目录：" + previous };
  }
  if (!fs.existsSync(previous) || !fs.statSync(previous).isDirectory()) {
    return { ok: false, reason: "上一棵树不存在：" + previous };
  }
  let asarBackup = null;
  if (journal.asarBackup) {
    if (typeof journal.asarBackup !== "string" || journal.asarBackup.includes("\0") || path.dirname(path.resolve(journal.asarBackup)) !== resources) {
      return { ok: false, reason: "asarBackup 不在本 resources 下" };
    }
    asarBackup = path.resolve(journal.asarBackup);
    if (!fs.existsSync(asarBackup)) return { ok: false, reason: "asar 备份不存在：" + asarBackup };
  }
  const steps = ["关闭宿主进程"];
  steps.push("当前 " + resources + "/app 移到 app.failed-<ts>");
  steps.push("把 " + previous + " rename 回 app");
  if (asarBackup) steps.push("还原 app.asar ← " + asarBackup);
  steps.push("重新启动 " + (journal.exe || "宿主"));
  return {
    ok: true, steps: steps, resources: resources, previous: previous,
    asarBackup: asarBackup, exe: journal.exe || null,
  };
}

export function summarizeJournal(journal) {
  if (!journal) return "无安装记录";
  const lines = ["state=" + journal.state + " startedAt=" + journal.startedAt + " updatedAt=" + journal.updatedAt];
  if (journal.tree) lines.push("tree=" + journal.tree);
  if (journal.previous) lines.push("previous=" + journal.previous);
  for (const s of journal.steps || []) lines.push((s.ok ? "  ok " : "  FAIL ") + s.name + (s.note ? " — " + s.note : ""));
  if (journal.error) lines.push("error=" + journal.error);
  return lines.join("\n");
}
