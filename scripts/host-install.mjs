#!/usr/bin/env node
// 唯一安装入口：预检 → 快照 → 换树 → 启动健康检查 → 失败自动回滚。
// 默认 dry-run；--apply 才动进程和文件。日常换宿主版本只允许走这里。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { probeTree } from "../lib/host-probe.js";
import { readHostVersion } from "../lib/host-integrity.js";
import { installPlan, treeBytes, checkSpace } from "../lib/host-install.js";
import {
  beginInstall, recordStep, finishInstall, failInstall, loadJournal,
  rollbackPlan, summarizeJournal, pendingJournal, defaultHome,
} from "../lib/host-install-journal.js";

const KIND = "host";

function parse(argv) {
  const out = { apply: false, stop: false, force: false, rollback: false, stability: 15000, timeout: 90000 };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--apply") out.apply = true;
    else if (a === "--stop") out.stop = true;
    else if (a === "--force") out.force = true;
    else if (a === "--rollback") out.rollback = true;
    else if (a === "--tree") out.tree = argv[++i];
    else if (a === "--resources") out.resources = argv[++i];
    else if (a === "--exe") out.exe = argv[++i];
    else if (a === "--home") out.home = argv[++i];
    else if (a === "--stability" || a === "--timeout") {
      const raw = argv[++i];
      const n = Number(raw);
      if (!Number.isFinite(n) || n <= 0) throw new Error(a + " 需要正数毫秒，收到: " + String(raw));
      out[a.slice(2)] = n;
    } else throw new Error("unknown argument: " + a);
  }
  out.home = out.home || defaultHome();
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  out.resources = out.resources || process.env.DSH_RESOURCES || path.join(localApp, "Programs", "DeepSeek Harness", "resources");
  return out;
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * 按可执行文件绝对路径列出 PID。返回 null 表示查不了，调用方必须按拒绝处理。
 * 不能按映像名匹配：同名 exe 可能是另一份安装，taskkill /IM 会误杀。
 */
function listPids(exe) {
  const target = path.resolve(exe);
  if (process.platform !== "win32") {
    const r = spawnSync("pgrep", ["-f", target], { encoding: "utf8" });
    if (r.error || r.status === 127) return null;
    if (r.status === 1) return [];
    if (r.status !== 0) return null;
    return (r.stdout || "").split(/\r?\n/).map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0);
  }
  const script = "Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq $env:DSH_TARGET_EXE } | ForEach-Object { $_.ProcessId }";
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    encoding: "utf8", timeout: 20000,
    env: { ...process.env, DSH_TARGET_EXE: target },
  });
  if (r.status !== 0) return null;
  return (r.stdout || "").split(/\r?\n/).map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0);
}

function isRunning(exe) {
  const pids = listPids(exe);
  if (pids === null) return null;
  return pids.length > 0;
}

function killApp(exe) {
  const pids = listPids(exe);
  if (pids === null) return false;
  for (const pid of pids) spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { encoding: "utf8" });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (isRunning(exe) === false) return true;
    sleep(500);
  }
  return isRunning(exe) === false;
}

function startApp(exe) {
  try {
    const child = spawn(exe, [], { cwd: path.dirname(exe), detached: true, stdio: "ignore" });
    // spawn 的错误是异步事件；不挂监听会把整个安装脚本打崩，真正的失败由 waitHealthy 报。
    child.on("error", () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

function logDir() {
  const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
  return path.join(appData, "@deepseek-ai", "dsh-desktop", "logs");
}

function crashFilesSince(dir, since) {
  let names;
  try { names = fs.readdirSync(dir); } catch { return []; }
  const hits = [];
  for (const name of names) {
    if (!/^crash-.*\.log$/.test(name)) continue;
    const full = path.join(dir, name);
    try { if (fs.statSync(full).mtimeMs >= since) hits.push(full); } catch { /* 略过读不到的文件 */ }
  }
  return hits;
}

/** 进程出现 + 稳定观察期内不退出 + 没有新 crash 日志，三件事都满足才算装成功。 */
function waitHealthy(exe, opts) {
  const t0 = Number.isFinite(opts.since) ? opts.since : Date.now();
  const deadline = Date.now() + opts.timeout;
  let seen = false;
  while (Date.now() < deadline) {
    const r = isRunning(exe);
    if (r === null) return { ok: false, reason: "无法枚举进程（PowerShell/pgrep 失败）", crash: [] };
    if (r) { seen = true; break; }
    sleep(1000);
  }
  if (!seen) return { ok: false, reason: "启动后进程没有出现", crash: crashFilesSince(logDir(), t0) };
  const stableUntil = Date.now() + opts.stability;
  while (Date.now() < stableUntil) {
    sleep(2000);
    if (isRunning(exe) !== true) {
      return { ok: false, reason: "进程在稳定观察期内退出", crash: crashFilesSince(logDir(), t0) };
    }
    const crash = crashFilesSince(logDir(), t0);
    if (crash.length) return { ok: false, reason: "出现新 crash 日志", crash: crash };
  }
  return { ok: true, crash: crashFilesSince(logDir(), t0) };
}

function describe(raw) {
  return raw ? Math.round(raw / (1024 * 1024)) + " MB" : "?";
}

function doRollback(args) {
  const j = loadJournal(args.home, KIND);
  const plan = rollbackPlan(j);
  if (!plan.ok) {
    console.error("[host-install] 回滚计划无效：" + plan.reason);
    return 2;
  }
  console.log(summarizeJournal(j));
  if (!args.apply) {
    console.log("[dry-run] " + plan.steps.join(" → "));
    return 0;
  }
  const exe = path.resolve(args.exe || plan.exe || path.join(path.dirname(plan.resources), "DeepSeek Harness.exe"));
  const appDir = path.join(plan.resources, "app");
  const failedDir = path.join(plan.resources, "app.failed-" + stamp());
  let movedAside = false;
  try {
    const running = isRunning(exe);
    if (running === null) throw new Error("无法枚举进程，拒绝在宿主可能仍运行时回滚");
    if (running && !killApp(exe)) throw new Error("关不掉宿主进程");
    if (fs.existsSync(appDir)) {
      fs.renameSync(appDir, failedDir);
      movedAside = true;
    }
    try {
      fs.renameSync(plan.previous, appDir);
    } catch (error) {
      if (movedAside && !fs.existsSync(appDir)) {
        try { fs.renameSync(failedDir, appDir); } catch { /* 保留现场 */ }
      }
      throw error;
    }
    if (plan.asarBackup) {
      const asar = path.join(plan.resources, "app.asar");
      if (fs.existsSync(asar)) fs.renameSync(asar, asar + ".failed-" + stamp());
      fs.renameSync(plan.asarBackup, asar);
    }
    const restarted = startApp(exe);
    failInstall(args.home, { rolledBack: true, error: "manual rollback" }, KIND);
    console.log("[host-install] 已回滚到 " + plan.previous + (restarted ? " 并重新启动" : "（重启调用失败，请手动启动）"));
    if (movedAside) console.log("[host-install] 被替换的失败树保留在 " + failedDir);
    return restarted ? 0 : 1;
  } catch (error) {
    console.error("[host-install] 回滚失败：" + error.message);
    if (movedAside) console.error("[host-install] 现场保留：当前树 " + failedDir + "，旧树 " + plan.previous);
    return 1;
  }
}

function doInstall(args) {
  if (!args.tree) {
    console.error("[host-install] 需要 --tree <新 app 树>");
    return 2;
  }
  const plan = installPlan(args);
  if (!plan.ok) {
    for (const e of plan.errors) console.error("[host-install] 预检失败：" + e);
    return 2;
  }

  const probe = probeTree(plan.tree);
  console.log(probe.lines.join("\n"));
  if (!probe.ok) {
    console.error("[host-install] 新树 probe 未通过，拒绝安装");
    return 2;
  }

  const need = treeBytes(plan.tree);
  const space = checkSpace(plan.resources, need);
  console.log("[host-install] 新树 " + describe(need) + "，需要余量 " + describe(space.need) + "，可用 " + describe(space.free) + (space.note ? "（" + space.note + "）" : ""));
  if (!space.ok) {
    console.error("[host-install] 磁盘余量不足，拒绝安装");
    return 2;
  }

  const pending = pendingJournal(args.home, KIND);
  if (pending && !args.force) {
    console.error("[host-install] 存在未收尾的安装：\n" + summarizeJournal(pending));
    console.error("[host-install] 先 --rollback，确认无影响后再用 --force");
    return 3;
  }

  const runningNow = isRunning(plan.exe);
  if (runningNow === null) {
    console.error("[host-install] 无法确认宿主是否在运行（进程枚举不可用），拒绝安装");
    return 2;
  }
  if (runningNow && !args.stop) {
    console.error("[host-install] 宿主正在运行；加 --stop 让脚本关闭它（不要自己 taskkill 后手工覆盖）");
    return 2;
  }

  const cur = readHostVersion(path.join(plan.resources, "app"));
  const next = readHostVersion(plan.tree);
  console.log("[host-install] 版本：" + (cur.dsh || "?") + " → " + (next.dsh || "?"));

  if (!args.apply) {
    console.log("[dry-run] 计划：");
    plan.steps.forEach((s, i) => console.log("  " + (i + 1) + ". " + s));
    console.log("[dry-run] 未改动任何文件；确认后加 --apply" + (runningNow ? "（需要 --stop）" : ""));
    return 0;
  }

  const ts = stamp();
  const appDir = path.join(plan.resources, "app");
  const prev = path.join(plan.resources, "app.prev-" + ts);
  const asar = path.join(plan.resources, "app.asar");
  const asarBak = path.join(plan.resources, "app.asar.install-bak-" + ts);

  beginInstall(args.home, {
    tree: plan.tree, resources: plan.resources, exe: plan.exe,
    previous: prev, asarBackup: fs.existsSync(asar) ? asarBak : null, force: args.force,
  }, KIND);

  let moved = false;
  let started = false;

  const rollback = (reason) => {
    const rbErrors = [];
    try { if (started) killApp(plan.exe); } catch (e) { rbErrors.push("停止新进程失败: " + e.message); }
    if (moved) {
      try { if (fs.existsSync(appDir)) fs.rmSync(appDir, { recursive: true, force: true }); } catch (e) { rbErrors.push("清理半成品失败: " + e.message); }
      try { fs.renameSync(prev, appDir); } catch (e) { rbErrors.push("还原旧树失败: " + e.message); }
    }
    if (fs.existsSync(asarBak)) {
      try {
        if (fs.existsSync(asar)) fs.rmSync(asar, { force: true });
        fs.renameSync(asarBak, asar);
      } catch (e) { rbErrors.push("还原 asar 失败: " + e.message); }
    }
    let restarted = false;
    if (rbErrors.length === 0) {
      try { restarted = startApp(plan.exe); } catch (e) { rbErrors.push("重启旧树失败: " + e.message); }
      if (!restarted) rbErrors.push("重启旧树失败");
    }
    const ok = rbErrors.length === 0;
    try {
      recordStep(args.home, "rollback", ok, ok ? reason : reason + "；" + rbErrors.join("；"), KIND);
      failInstall(args.home, { rolledBack: ok, error: ok ? reason : reason + "；回滚未完成：" + rbErrors.join("；") }, KIND);
    } catch { /* journal 写失败不盖住回滚结论 */ }
    if (ok) {
      console.error("[host-install] 已自动回滚并重启旧树：" + reason);
    } else {
      console.error("[host-install] 自动回滚未完成：" + reason + "；" + rbErrors.join("；"));
      console.error("[host-install] 旧树/备份保留在 " + prev + (fs.existsSync(asarBak) ? "、" + asarBak : "") + "，请人工处理");
    }
  };

  try {
    if (runningNow) {
      if (!killApp(plan.exe)) throw new Error("关不掉宿主进程");
      recordStep(args.home, "stop-app", true, undefined, KIND);
    }
    if (fs.existsSync(appDir)) {
      fs.renameSync(appDir, prev);
      moved = true;
      recordStep(args.home, "snapshot", true, prev, KIND);
    }
    if (fs.existsSync(asar)) {
      fs.renameSync(asar, asarBak);
      recordStep(args.home, "asar-aside", true, asarBak, KIND);
    }
    fs.cpSync(plan.tree, appDir, { recursive: true, force: true });
    recordStep(args.home, "copy-tree", true, undefined, KIND);

    const after = probeTree(appDir);
    console.log(after.lines.join("\n"));
    if (!after.ok) throw new Error("装进 app 后 probe 失败");
    recordStep(args.home, "probe-after", true, undefined, KIND);

    const t0 = Date.now();
    started = startApp(plan.exe);
    if (!started) throw new Error("启动宿主调用失败");
    recordStep(args.home, "start-app", true, undefined, KIND);

    const health = waitHealthy(plan.exe, { timeout: args.timeout, stability: args.stability, since: t0 });
    const crashNote = (health.crash || []).map((p) => path.basename(p)).join(",");
    if (!health.ok) throw new Error(health.reason + (crashNote ? "：" + crashNote : ""));
    recordStep(args.home, "health", true, "stability " + args.stability + "ms", KIND);

    finishInstall(args.home, KIND);
    console.log("[host-install] 安装成功：app = " + next.dsh + "；旧树保留 " + prev);
    console.log("[host-install] 回滚命令：node scripts/host-install.mjs --rollback --resources \"" + plan.resources + "\" --exe \"" + plan.exe + "\" --apply");
    return 0;
  } catch (error) {
    rollback(error.message);
    return 1;
  }
}

if (process.argv.includes("--help") || process.argv.length === 2) {
  console.log("usage: node scripts/host-install.mjs --tree <新 app 树> [--resources <resources>] [--exe <exe>] [--stop] [--apply]");
  console.log("       node scripts/host-install.mjs --rollback [--apply]");
  console.log("  默认 dry-run；--apply 才动文件/进程。退出码：0 成功，1 失败已回滚，2 预检失败未动，3 有未收尾安装。");
  process.exit(0);
}
let args;
try {
  args = parse(process.argv.slice(2));
} catch (error) {
  console.error("[host-install] " + error.message);
  process.exit(2);
}
try {
  process.exit(args.rollback ? doRollback(args) : doInstall(args));
} catch (error) {
  console.error("[host-install] " + error.message);
  process.exit(2);
}
