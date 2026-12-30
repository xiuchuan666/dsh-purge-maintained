#!/usr/bin/env node
/**
 * scripts/oneclick.mjs — dsh-purge 一键安装 / 卸载引擎。
 *
 * 外层薄壳（install.ps1 / install.sh / uninstall.ps1 / uninstall.sh，以及 Windows 的
 * 一键安装.bat / 一键卸载.bat）只负责三件事：找 node、必要时把 GitHub main.zip 拉下来解压、
 * 把参数转发到这里。所有决策都在本文件里，node:test 直接测。
 *
 * 子命令：
 *   install        安装 / 更新 / 修复 profile 里的 dsh-purge
 *   uninstall      还原补丁 + 摘掉 profile 登记 + 删插件目录与数据目录
 *   doctor         只读诊断（不改任何文件）
 *   backups        列出回滚点
 *   restore <stamp> 回滚到某个回滚点
 *
 * 安装两条路（按 profile 现状自动选）：
 *   - 事务式更新：profile 里已有 dsh-purge 的 file:/link:/版本依赖，且 pnpm-lock.yaml 有它的段
 *     → lib/profile-install.js 的 planProfileInstall / applyInstall（备份 → 解包 → 改写 → 健康检查 → 失败还原）
 *   - 首次引导：profile 里没登记过 dsh-purge
 *     → pnpm add file:<DSH_HOME>/plugins/dsh-purge-<ver>.tgz，再 ensureAllProfileInstall 补 bundles + insert + allowBuilds
 * 两条路都在动文件之前写一份回滚点到 <DSH_HOME>/plugin-backups/dsh-purge/<stamp>/。
 *
 * 退出码：0 成功 / 1 非预期错误或 --apply 失败 / 2 用法错误 / 3 步骤失败 / 4 doctor 异常
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as pi from "../lib/profile-install.js";
import { pendingJournal } from "../lib/host-install-journal.js";
import {
  ensureAllProfileInstall,
  ensurePnpmAllowBuild,
  listProfileDirs,
  profileHasPurgeBodyInsert,
  removeProfileBodyInsert,
} from "../lib/profile-insert.js";
import { listInstalledProfiles, stripPluginFromPackage } from "../lib/uninstall.js";

export const PLUGIN = "dsh-purge";
export const DEFAULT_REPO = "xiuchuan666/dsh-purge-maintained";
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const EXIT = { ok: 0, error: 1, usage: 2, failed: 3, doctor: 4 };

export class OneclickError extends Error {
  constructor(message, exitCode = EXIT.failed) {
    super(message);
    this.name = "OneclickError";
    this.exitCode = exitCode;
  }
}

const USAGE = [
  "dsh-purge 一键安装 / 卸载引擎（install.ps1 / install.sh / uninstall.ps1 / uninstall.sh 的后端）",
  "",
  "用法：",
  "  node scripts/oneclick.mjs install [选项]",
  "  node scripts/oneclick.mjs uninstall [选项]",
  "  node scripts/oneclick.mjs doctor [选项]",
  "  node scripts/oneclick.mjs backups [选项]",
  "  node scripts/oneclick.mjs restore <stamp> [选项]",
  "",
  "选项：",
  "  --home <dir>        DSH_HOME（默认 $DSH_HOME 或 ~/.dsh）",
  "  --profile <name>    profile 名（默认 desktop）",
  "  --src <dir>         源码目录（默认本仓库根）",
  "  --tgz <path>        用现成 tgz 代替 npm pack（install）",
  "  --exe <path>        宿主可执行文件（默认自动定位；--exe \"\" 表示不碰宿主进程）",
  "  --dry-run           只打印计划，不落盘",
  "  --force             已是最新也重装；覆盖未收尾的安装 journal",
  "  --no-backup         不写回滚点",
  "  --apply             装完立刻执行 dsh-purge --apply",
  "  --no-restart        不自动关闭 / 重启宿主",
  "  --purge-backups     卸载时连 plugin-backups/dsh-purge 一起删",
  "  --help, -h          显示本说明",
  "",
  "退出码：0 成功 / 1 非预期错误或 --apply 失败 / 2 用法错误 / 3 步骤失败 / 4 doctor 异常",
].join("\n");

export function usageText() {
  return USAGE;
}

function readJsonFile(fp) {
  try {
    return JSON.parse(fs.readFileSync(fp, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
}

function existsFile(fp) {
  try {
    return fs.statSync(fp).isFile();
  } catch {
    return false;
  }
}

function isDir(fp) {
  try {
    return fs.statSync(fp).isDirectory();
  } catch {
    return false;
  }
}

function pathExists(fp) {
  try {
    fs.lstatSync(fp);
    return true;
  } catch {
    return false;
  }
}

function tailText(text, max = 600) {
  const clean = String(text || "").trim();
  if (clean.length <= max) return clean;
  return "…" + clean.slice(clean.length - max);
}

function mb(bytes) {
  return (Number(bytes) / 1048576).toFixed(1) + " MB";
}

function makePrinter(io) {
  const out = io.out || ((line) => process.stdout.write(String(line) + "\n"));
  return {
    raw: (line) => out(String(line)),
    step: (msg) => out("\n==> " + msg),
    ok: (msg) => out("    [OK] " + msg),
    warn: (msg) => out("    [!]  " + msg),
    info: (msg) => out("    " + msg),
  };
}

// ── 参数 ─────────────────────────────────────────────────────────────────────

export function parseArgs(argv = []) {
  const opts = {
    command: "",
    stamp: "",
    home: "",
    profile: "desktop",
    src: "",
    tgz: "",
    exe: null,
    minSlot: undefined,
    dryRun: false,
    force: false,
    noBackup: false,
    apply: false,
    noRestart: false,
    purgeBackups: false,
    help: false,
  };
  const valueFlags = { "--home": "home", "--profile": "profile", "--src": "src", "--tgz": "tgz", "--exe": "exe", "--min-slot": "minSlot" };
  const boolFlags = {
    "--dry-run": "dryRun",
    "--force": "force",
    "--no-backup": "noBackup",
    "--apply": "apply",
    "--no-restart": "noRestart",
    "--purge-backups": "purgeBackups",
    "--help": "help",
    "-h": "help",
  };
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i]);
    if (valueFlags[arg]) {
      if (i + 1 >= argv.length) throw new OneclickError(arg + " 需要一个值", EXIT.usage);
      opts[valueFlags[arg]] = String(argv[i + 1]);
      i += 1;
      continue;
    }
    if (arg.startsWith("--") && arg.includes("=")) {
      const at = arg.indexOf("=");
      const key = arg.slice(0, at);
      if (!valueFlags[key]) throw new OneclickError("未知参数：" + arg, EXIT.usage);
      opts[valueFlags[key]] = arg.slice(at + 1);
      continue;
    }
    if (boolFlags[arg]) {
      opts[boolFlags[arg]] = true;
      continue;
    }
    if (arg.startsWith("-")) throw new OneclickError("未知参数：" + arg, EXIT.usage);
    positional.push(arg);
  }
  opts.command = positional[0] || "";
  if (opts.command && !["install", "uninstall", "doctor", "backups", "restore"].includes(opts.command)) {
    throw new OneclickError("未知子命令：" + opts.command + "（可用：install / uninstall / doctor / backups / restore）", EXIT.usage);
  }
  if (opts.command === "restore") opts.stamp = positional[1] || "";
  if (opts.minSlot !== undefined && opts.minSlot !== null) {
    const n = Number(opts.minSlot);
    if (!Number.isFinite(n) || n < 0) throw new OneclickError("--min-slot 需要一个非负整数", EXIT.usage);
    opts.minSlot = n;
  }
  return opts;
}

// ── 环境定位 ─────────────────────────────────────────────────────────────────

function resolveBase(opts, io) {
  const env = io.env || process.env;
  const platform = io.platform || process.platform;
  const home = path.resolve(opts.home || env.DSH_HOME || path.join(os.homedir(), ".dsh"));
  const profile = String(opts.profile || "desktop");
  const layout = pi.profileLayout(home, profile);
  const srcDir = path.resolve(opts.src || REPO_ROOT);
  return { env, platform, home, profile, layout, srcDir };
}

/** 桌面宿主可执行文件：先看常见安装位置，再借 lib/desktop.js 的完整定位。找不到返回 ""。 */
export async function detectHostExe(env = process.env, platform = process.platform) {
  if (platform === "win32") {
    const candidates = [];
    if (env.DSH_DESKTOP_INSTALL) candidates.push(path.join(env.DSH_DESKTOP_INSTALL, "DeepSeek Harness.exe"));
    if (env.LOCALAPPDATA) candidates.push(path.join(env.LOCALAPPDATA, "Programs", "DeepSeek Harness", "DeepSeek Harness.exe"));
    if (env.ProgramFiles) {
      candidates.push(path.join(env.ProgramFiles, "DeepSeek Harness", "DeepSeek Harness.exe"));
      candidates.push(path.join(env.ProgramFiles, "deepseek", "DeepSeek Harness.exe"));
    }
    for (const file of candidates) if (existsFile(file)) return file;
  }
  try {
    const desktop = await import("../lib/desktop.js");
    const hit = desktop.findDesktopAppExecutable({ discover: true, env });
    if (hit && existsFile(hit)) return hit;
  } catch {
    /* 宿主定位失败不影响安装主流程 */
  }
  return "";
}

function appRuntimeRoots(env, platform) {
  const roots = [];
  if (platform === "win32") {
    if (env.DSH_DESKTOP_INSTALL) roots.push(env.DSH_DESKTOP_INSTALL);
    if (env.LOCALAPPDATA) roots.push(path.join(env.LOCALAPPDATA, "Programs", "DeepSeek Harness"));
    if (env.ProgramFiles) {
      roots.push(path.join(env.ProgramFiles, "DeepSeek Harness"));
      roots.push(path.join(env.ProgramFiles, "deepseek"));
    }
  } else if (platform === "darwin") {
    roots.push("/Applications/DeepSeek Harness.app/Contents");
    roots.push(path.join(os.homedir(), "Applications", "DeepSeek Harness.app", "Contents"));
  } else {
    roots.push("/opt/DeepSeek Harness");
    roots.push("/opt/deepseek-harness");
    roots.push(path.join(os.homedir(), ".local", "share", "DeepSeek Harness"));
  }
  return roots;
}

/**
 * 找 pnpm：优先 DSH 自带的（node + pnpm.mjs，版本和宿主一致），再退系统 PATH。
 * 返回 { kind: "bundled"|"system", command, args, label } 或 null。
 */
export function findPnpm(home, ctx = {}) {
  const env = ctx.env || process.env;
  const platform = ctx.platform || process.platform;
  const exe = ctx.exe || "";
  const depsDirs = [path.join(home, "dsh-runtimes", "dsh-primary-runtime", "dependencies")];
  if (exe) {
    const dir = path.dirname(exe);
    depsDirs.push(path.join(dir, "resources", "runtime", "primary-runtime", "dependencies"));
    depsDirs.push(path.join(dir, "..", "Resources", "runtime", "primary-runtime", "dependencies"));
  }
  for (const root of appRuntimeRoots(env, platform)) {
    depsDirs.push(path.join(root, "resources", "runtime", "primary-runtime", "dependencies"));
  }
  const nodeRels = platform === "win32" ? ["bin/node.exe", "node.exe"] : ["bin/node", "node"];
  for (const dir of depsDirs) {
    let node = "";
    for (const rel of nodeRels) {
      const cand = path.join(dir, "node", ...rel.split("/"));
      if (existsFile(cand)) {
        node = cand;
        break;
      }
    }
    if (!node) continue;
    for (const rel of ["bin/pnpm.mjs", "bin/pnpm.cjs"]) {
      const script = path.join(dir, "pnpm", ...rel.split("/"));
      if (existsFile(script)) return { kind: "bundled", command: node, args: [script], label: "DSH 内置 pnpm" };
    }
  }
  const pathVar = env.PATH || env.Path || "";
  const names = platform === "win32" ? ["pnpm.cmd", "pnpm.exe"] : ["pnpm"];
  for (const dir of String(pathVar).split(path.delimiter).filter(Boolean)) {
    for (const name of names) {
      const cand = path.join(dir, name);
      if (existsFile(cand)) return { kind: "system", command: cand, args: [], label: "系统 pnpm" };
    }
  }
  return null;
}

function quoteCmd(value) {
  const text = String(value ?? "");
  return /[\s"&|<>^]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

function runPnpmDefault(pnpm, args, options) {
  const env = options.env || process.env;
  const run = (command, argv, extra) => {
    const r = spawnSync(command, argv, {
      cwd: options.cwd,
      env,
      encoding: "utf8",
      windowsHide: true,
      maxBuffer: 64 * 1024 * 1024,
      ...(extra || {}),
    });
    return {
      status: r.status === null ? 1 : r.status,
      stdout: String(r.stdout || ""),
      stderr: String(r.stderr || ""),
      error: r.error ? String(r.error.message || r.error) : "",
    };
  };
  const lower = String(pnpm.command).toLowerCase();
  if (process.platform === "win32" && (lower.endsWith(".cmd") || lower.endsWith(".bat"))) {
    const line = [pnpm.command, ...(pnpm.args || []), ...args].map(quoteCmd).join(" ");
    return run(env.ComSpec || "cmd.exe", ["/d", "/s", "/c", line]);
  }
  return run(pnpm.command, [...(pnpm.args || []), ...args]);
}

function spawnCliDefault(srcDir, cliArgs, home, env) {
  const bin = path.join(srcDir, "bin", "dsh-purge.js");
  if (!existsFile(bin)) return { status: 1, missing: true };
  const r = spawnSync(process.execPath, [bin, ...cliArgs], {
    cwd: srcDir,
    env: { ...env, DSH_HOME: home },
    stdio: "inherit",
  });
  return { status: r.status === null ? 1 : r.status };
}

function spawnUninstallCliDefault(srcDir, home, env) {
  const bin = path.join(srcDir, "bin", "dsh-purge.js");
  if (!existsFile(bin)) return { status: 1, missing: true, stdout: "", stderr: "" };
  const r = spawnSync(process.execPath, [bin, "--uninstall"], {
    cwd: srcDir,
    env: { ...env, DSH_HOME: home },
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return {
    status: r.status === null ? 1 : r.status,
    stdout: String(r.stdout || ""),
    stderr: String(r.stderr || ""),
  };
}

export function createDefaultIo() {
  return {
    env: process.env,
    platform: process.platform,
    out: (line) => process.stdout.write(String(line) + "\n"),
    err: (line) => process.stderr.write(String(line) + "\n"),
    spawnSync,
    findPnpm: (home, ctx) => findPnpm(home, ctx),
    runPnpm: (pnpm, args, options) => runPnpmDefault(pnpm, args, options),
    runApply: (srcDir, home, env) => spawnCliDefault(srcDir, ["--apply"], home, env),
    runUninstallCli: (srcDir, home, env) => spawnUninstallCliDefault(srcDir, home, env),
    detectHostExe: (env, platform) => detectHostExe(env, platform),
  };
}

function mergeIo(ioInput) {
  return { ...createDefaultIo(), ...(ioInput || {}) };
}

// ── 回滚点 ───────────────────────────────────────────────────────────────────

export function backupsRoot(home) {
  return path.join(home, "plugin-backups", "dsh-purge");
}

export function makeStamp(now = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

/** 安装前快照：profile 的 package.json / pnpm-lock.yaml / cordis.patch.yml + 已安装的插件目录。 */
export function createSnapshot({ home, layout, profile, fromVersion, toVersion, now }) {
  const root = backupsRoot(home);
  fs.mkdirSync(root, { recursive: true });
  const base = makeStamp(now || new Date());
  let stamp = base;
  let dir = path.join(root, stamp);
  for (let n = 2; pathExists(dir); n += 1) {
    stamp = base + "-" + n;
    dir = path.join(root, stamp);
  }
  const pdir = path.join(dir, "profile");
  fs.mkdirSync(pdir, { recursive: true });
  const meta = {
    schema: 1,
    stamp,
    at: new Date().toISOString(),
    profile,
    fromVersion: fromVersion || "",
    toVersion: toVersion || "",
    hadPackage: false,
    hadLock: false,
    hadCordis: false,
    hadWorkspace: false,
    hadPlugin: false,
    pluginLink: "",
  };
  const files = [
    ["package.json", "hadPackage"],
    ["pnpm-lock.yaml", "hadLock"],
    ["cordis.patch.yml", "hadCordis"],
    ["pnpm-workspace.yaml", "hadWorkspace"],
  ];
  for (const [name, key] of files) {
    const src = path.join(layout.profileDir, name);
    if (existsFile(src)) {
      fs.copyFileSync(src, path.join(pdir, name));
      meta[key] = true;
    }
  }
  if (pathExists(layout.pluginDir)) {
    const st = fs.lstatSync(layout.pluginDir);
    if (st.isSymbolicLink()) meta.pluginLink = fs.readlinkSync(layout.pluginDir);
    else if (st.isDirectory()) fs.cpSync(layout.pluginDir, path.join(pdir, "plugin"), { recursive: true });
    meta.hadPlugin = st.isSymbolicLink() || st.isDirectory();
  }
  fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2) + "\n");
  return { stamp, dir, meta };
}

export function listBackups(home) {
  const root = backupsRoot(home);
  let names = [];
  try {
    names = fs.readdirSync(root);
  } catch {
    return [];
  }
  const out = [];
  for (const name of names) {
    const dir = path.join(root, name);
    if (!isDir(dir)) continue;
    const meta = readJsonFile(path.join(dir, "meta.json")) || {};
    out.push({ stamp: name, dir, meta });
  }
  out.sort((a, b) => (a.stamp < b.stamp ? 1 : a.stamp > b.stamp ? -1 : 0));
  return out;
}

/** 把快照里的 profile 文件与插件目录写回去。返回恢复项名称列表。 */
export function restoreSnapshot(dir, meta, layout) {
  const pdir = path.join(dir, "profile");
  const restored = [];
  for (const name of ["package.json", "pnpm-lock.yaml", "cordis.patch.yml", "pnpm-workspace.yaml"]) {
    const src = path.join(pdir, name);
    if (!existsFile(src)) continue;
    fs.mkdirSync(layout.profileDir, { recursive: true });
    fs.copyFileSync(src, path.join(layout.profileDir, name));
    restored.push(name);
  }
  fs.rmSync(layout.pluginDir, { recursive: true, force: true });
  if (meta && meta.hadPlugin) {
    if (meta.pluginLink) {
      fs.mkdirSync(layout.nodeModules, { recursive: true });
      fs.symlinkSync(meta.pluginLink, layout.pluginDir, process.platform === "win32" ? "junction" : "dir");
      restored.push("node_modules/dsh-purge (link)");
    } else if (isDir(path.join(pdir, "plugin"))) {
      fs.mkdirSync(layout.nodeModules, { recursive: true });
      fs.cpSync(path.join(pdir, "plugin"), layout.pluginDir, { recursive: true });
      restored.push("node_modules/dsh-purge");
    }
  }
  return restored;
}

// ── profile 现状 ─────────────────────────────────────────────────────────────

export function registrationState(home, layout) {
  const pkg = readJsonFile(layout.pkgJson) || {};
  const dep = typeof pkg.dependencies?.[PLUGIN] === "string" ? pkg.dependencies[PLUGIN] : "";
  const bundles = Array.isArray(pkg.dsh?.profile?.bundles) ? pkg.dsh.profile.bundles : [];
  let hasLock = false;
  try {
    hasLock = pi.findLockEntry(fs.readFileSync(layout.lockFile, "utf8")).found;
  } catch {
    hasLock = false;
  }
  let hasInsert = false;
  try {
    hasInsert = profileHasPurgeBodyInsert(fs.readFileSync(path.join(layout.profileDir, "cordis.patch.yml"), "utf8"));
  } catch {
    hasInsert = false;
  }
  return { dep, hasDep: Boolean(dep), hasBundle: bundles.includes(PLUGIN), hasLock, hasInsert };
}

function sourceInfo(srcDir, tgz) {
  if (tgz) {
    const file = path.resolve(tgz);
    if (!existsFile(file)) throw new OneclickError("tgz 不存在：" + file);
    const meta = pi.readTarballPackage(file);
    if (!meta || meta.name !== PLUGIN) throw new OneclickError("tgz 不是 dsh-purge 包（读不到 package/package.json）：" + file);
    if (!meta.version) throw new OneclickError("tgz 的 package.json 没有 version：" + file);
    return { version: String(meta.version), tgz: file };
  }
  const pkg = readJsonFile(path.join(srcDir, "package.json"));
  if (!pkg || pkg.name !== PLUGIN) {
    throw new OneclickError("源码目录不是 dsh-purge 仓库（package.json name=" + (pkg && pkg.name) + "）：" + srcDir);
  }
  if (!pkg.version) throw new OneclickError("源码 package.json 没有 version：" + srcDir);
  return { version: String(pkg.version), tgz: "" };
}

/** 首次引导时让 pnpm 不再因「未审批的构建脚本」硬退出（和真实 profile 里那条 strictDepBuilds: false 同款）。 */
export function ensureStrictDepBuildsOff(profileDir) {
  const fp = path.join(profileDir, "pnpm-workspace.yaml");
  let text = "";
  try {
    text = fs.readFileSync(fp, "utf8");
  } catch {
    text = "";
  }
  if (/^strictDepBuilds[ \t]*:/m.test(text)) return { ok: true, wrote: false, path: fp };
  const next = text && !text.endsWith("\n") ? `${text}\nstrictDepBuilds: false\n` : `${text}strictDepBuilds: false\n`;
  fs.writeFileSync(fp, next, "utf8");
  return { ok: true, wrote: true, path: fp };
}

/** 把 tgz 放到 <DSH_HOME>/plugins/dsh-purge-<ver>.tgz（现成的就复制，否则 npm pack）。 */
function ensureTgz({ home, version, srcDir, tgz, io }) {
  const pluginsDir = path.join(home, "plugins");
  fs.mkdirSync(pluginsDir, { recursive: true });
  const dest = path.join(pluginsDir, `${PLUGIN}-${version}.tgz`);
  if (tgz) {
    if (path.resolve(tgz) !== path.resolve(dest)) fs.copyFileSync(tgz, dest);
    return { path: dest, size: fs.statSync(dest).size };
  }
  const p = makePrinter(io);
  p.step("打包 npm pack → " + dest);
  const env = io.env || process.env;
  const cmd = `npm pack --json --pack-destination ${JSON.stringify(pluginsDir)}`;
  const r = io.spawnSync(cmd, {
    shell: true,
    cwd: srcDir,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  if (r.error || r.status !== 0) {
    throw new OneclickError("npm pack 失败（exit " + r.status + "）：" + tailText([r.stderr, r.stdout, r.error && r.error.message].filter(Boolean).join("\n")));
  }
  let info = null;
  try {
    const parsed = JSON.parse(String(r.stdout || ""));
    info = Array.isArray(parsed) ? parsed[0] : parsed;
  } catch {
    info = null;
  }
  let file = info && info.filename ? path.join(pluginsDir, info.filename) : dest;
  if (!existsFile(file) && existsFile(dest)) file = dest;
  if (!existsFile(file)) throw new OneclickError("npm pack 完成但找不到产物：" + dest);
  if (path.resolve(file) !== path.resolve(dest)) {
    fs.rmSync(dest, { force: true });
    fs.renameSync(file, dest);
  }
  return { path: dest, size: fs.statSync(dest).size };
}

// ── 宿主进程 ─────────────────────────────────────────────────────────────────

async function stopHostForInstall({ opts, io, p, exe, platform }) {
  if (opts.noRestart) return { exe: "", stopped: false };
  if (!exe) {
    p.info("未定位宿主可执行文件，不自动关闭宿主（装完请手动退出并重开）");
    return { exe: "", stopped: false };
  }
  if (platform !== "win32") {
    p.info("非 Windows 不自动关闭宿主；装完请手动重启 DeepSeek Harness");
    return { exe, stopped: false };
  }
  const state = pi.processRunning(exe);
  if (state === true) {
    p.step("关闭宿主 " + path.basename(exe));
    pi.stopProcess(exe);
    const gone = await pi.waitProcessGone(exe, 15000);
    if (!gone) throw new OneclickError("宿主进程关不掉（" + path.basename(exe) + "）：请手动完全退出 DeepSeek Harness 后重试");
    p.ok("已关闭宿主（装完自动重启）");
    return { exe, stopped: true };
  }
  if (state === null) p.warn("无法确认宿主进程状态（tasklist 不可用），按宿主已退出继续");
  else p.info("宿主未在运行");
  return { exe, stopped: false };
}

function restartHost(p, hostExe, stopped) {
  if (!stopped || !hostExe) return;
  p.step("重启宿主");
  const pid = pi.startProcess(hostExe);
  p.ok("已重启 " + path.basename(hostExe) + (pid ? "（pid " + pid + "）" : ""));
}

// ── install ──────────────────────────────────────────────────────────────────

function transactionalInstall({ home, profile, layout, tgz, version, opts, p }) {
  p.step("事务式安装（备份 → 解包 → 改写 package.json / pnpm-lock.yaml → 健康检查）");
  const plan = pi.planProfileInstall({
    profileDir: layout.profileDir,
    home,
    profile,
    tgz,
    packageVersion: version,
    exe: "",
    minSlot: opts.minSlot,
  });
  if (!plan.ok) throw new OneclickError("安装预检失败：\n  - " + plan.reasons.join("\n  - "));
  const pending = pendingJournal(home);
  if (pending && !opts.force) {
    throw new OneclickError("上一次安装未收尾（startedAt " + pending.startedAt + "）：先处理 / 回滚，或加 --force 覆盖");
  }
  const result = pi.applyInstall({ home, layout, plan, exe: "", force: Boolean(opts.force), minSlot: opts.minSlot });
  if (!result.ok) {
    let msg = "安装失败：" + result.error;
    if (result.rolledBack) msg += "；已还原上一版（" + (result.restored || []).join("、") + "）";
    else msg += "；还原未完成，journal 保留可回滚（可运行一键卸载或手动回滚）";
    throw new OneclickError(msg);
  }
  for (const check of (result.health && result.health.checks) || []) {
    p.ok((check.ok ? "" : "FAIL ") + check.name + "：" + check.detail);
  }
  p.ok("pnpm-lock.yaml 改动 " + result.lockChanges + " 行");
  for (const warning of result.warnings || []) p.warn(warning);
  p.ok("dsh-purge v" + version + " 已就位（" + layout.pluginDir + "）");
}

function bootstrapInstall({ home, layout, tgz, version, opts, p, io, env, platform, exe, snapshot }) {
  p.step("首次安装（profile 里还没有 dsh-purge 的依赖记录）：pnpm add 引导");
  try {
    ensurePnpmAllowBuild(layout.profileDir);
    ensureStrictDepBuildsOff(layout.profileDir);
    const pnpm = io.findPnpm(home, { env, platform, exe });
    if (!pnpm) throw new OneclickError("找不到 pnpm（DSH 内置 pnpm 与系统 PATH 都没有）：请确认 DeepSeek Harness 安装完整后重试");
    const rel = path.relative(layout.profileDir, tgz).split(path.sep).join("/");
    const spec = "file:" + (rel.startsWith(".") ? rel : "./" + rel);
    p.info("pnpm add --ignore-workspace-root-check " + spec + "（" + pnpm.label + "）");
    const r = io.runPnpm(pnpm, ["add", "--ignore-workspace-root-check", spec], { cwd: layout.profileDir, env });
    const afterPnpm = pi.readInstalledVersion(layout.profileDir);
    const depOk = registrationState(home, layout).hasDep;
    if (r.status !== 0 && !(afterPnpm.version === version && depOk)) {
      throw new OneclickError("pnpm add 失败（exit " + r.status + "）：" + tailText([r.stderr, r.stdout, r.error].filter(Boolean).join("\n")));
    }
    if (r.status !== 0) p.warn("pnpm add 退出码 " + r.status + "（多半是 postinstall 构建审批被拦）；包已落盘，继续补写 profile 登记");
    else p.ok("pnpm add 完成");

    const healed = ensureAllProfileInstall(home);
    for (const item of healed) {
      if (!item.ok) {
        p.warn("profile 自愈失败：" + item.dir + " — " + (item.error || ""));
        continue;
      }
      const bits = [];
      if (item.bundles?.wrote) bits.push("dsh.profile.bundles");
      if (item.insert?.wrote) bits.push("cordis.patch.yml insert");
      if (item.pnpm?.wrote) bits.push("allowBuilds");
      p.ok("profile 登记：" + (bits.length ? "已补写 " + bits.join("、") : "bundles / insert / allowBuilds 已就位") + "（" + path.basename(item.dir) + "）");
    }
    const installed = pi.readInstalledVersion(layout.profileDir);
    const health = pi.healthReport({
      expected: version,
      actual: installed.version,
      slotLength: pi.readSlotLength(layout.pluginDir),
      minSlot: opts.minSlot,
    });
    for (const check of health.checks) p.ok((check.ok ? "" : "FAIL ") + check.name + "：" + check.detail);
    if (!health.ok) {
      throw new OneclickError("健康检查未通过：" + health.checks.filter((c) => !c.ok).map((c) => c.name + " " + c.detail).join("；"));
    }
    p.ok("dsh-purge v" + version + " 已就位（" + layout.pluginDir + "）");
  } catch (error) {
    if (snapshot) {
      try {
        const restored = restoreSnapshot(snapshot.dir, snapshot.meta, layout);
        p.warn("首次安装失败，已用回滚点 " + snapshot.stamp + " 还原（" + restored.join("、") + "）");
      } catch (inner) {
        p.warn("首次安装失败，且回滚点还原失败：" + (inner && inner.message ? inner.message : inner) + "；可手动 restore " + snapshot.stamp);
      }
    }
    if (error instanceof OneclickError) throw error;
    throw new OneclickError("首次安装失败：" + (error && error.message ? error.message : error));
  }
}

export async function runInstall(opts, ioInput) {
  const io = mergeIo(ioInput);
  const { env, platform, home, profile, layout, srcDir } = resolveBase(opts, io);
  const p = makePrinter(io);
  p.step("dsh-purge 一键安装 → profile " + profile);
  if (!isDir(home)) throw new OneclickError("DSH_HOME 不存在：" + home + "（是不是还没装 DeepSeek Harness？可用 --home 指定）");
  if (!isDir(layout.profileDir)) throw new OneclickError("profile 不存在：" + layout.profileDir + "（可用 --profile 指定，如 desktop / web）");
  if (!existsFile(layout.pkgJson)) throw new OneclickError("profile package.json 不存在：" + layout.pkgJson);
  if (opts.exe && !existsFile(opts.exe)) throw new OneclickError("--exe 指定的宿主可执行文件不存在：" + opts.exe);

  const src = sourceInfo(srcDir, opts.tgz);
  const version = src.version;
  const installed = pi.readInstalledVersion(layout.profileDir);
  const cur = installed.version || "";
  const reg = registrationState(home, layout);
  const mode = reg.hasDep && reg.hasLock ? "transactional" : "bootstrap";
  p.info("DSH_HOME   : " + home);
  p.info("目标版本   : v" + version + "（当前 " + (cur ? "v" + cur : "未安装") + "）");
  p.info("安装方式   : " + (mode === "transactional"
    ? "事务式更新（lib/profile-install：备份 → 解包 → 改写 pnpm-lock → 健康检查）"
    : "首次引导（pnpm add + 补写 profile 登记）"));
  p.info("源码       : " + (src.tgz || srcDir));

  const complete = cur === version && reg.hasDep && reg.hasBundle && reg.hasInsert && reg.hasLock
    && existsFile(path.join(layout.pluginDir, "package.json"));
  const skip = complete && !opts.force;

  let exe = "";
  if (opts.exe === "") exe = "";
  else if (opts.exe) exe = path.resolve(opts.exe);
  else exe = await io.detectHostExe(env, platform);
  const manageHost = !opts.noRestart && profile === "desktop" && Boolean(exe) && platform === "win32";
  const running = manageHost ? pi.processRunning(exe) : null;
  const pending = pendingJournal(home);

  if (opts.dryRun) {
    if (pending) p.warn("有未收尾的安装 journal（startedAt " + pending.startedAt + "）：真正安装前先处理，或加 --force 覆盖");
    p.step("DRY-RUN（只检查，不落盘）");
    if (skip) {
      p.info("已是最新 v" + version + " 且 profile 登记完整 → 将跳过（--force 可重装）");
    } else {
      p.info("将安装 v" + version + "（当前 " + (cur ? "v" + cur : "未安装") + "）→ " + layout.profileDir);
      if (mode === "transactional") {
        p.info("将走 planProfileInstall / applyInstall；tgz → " + path.join(home, "plugins", PLUGIN + "-" + version + ".tgz"));
      } else {
        p.info("将走 pnpm add file:../../plugins/" + PLUGIN + "-" + version + ".tgz，再补写 dsh.profile.bundles / cordis.patch.yml insert");
      }
      p.info(opts.noBackup ? "不写回滚点（--no-backup）" : "会先写回滚点到 " + path.join(backupsRoot(home), "<时间戳>"));
      if (manageHost) p.info("宿主 " + path.basename(exe) + (running === true ? " 正在运行：将先关闭、装完重启" : " 未运行：不启动"));
      else p.info("不动宿主进程" + (opts.noRestart ? "（--no-restart）" : "（未定位到桌面宿主）"));
      if (opts.apply) p.info("装完将执行 dsh-purge --apply");
    }
    p.raw("DRY-RUN 完成，未改动任何文件。");
    return EXIT.ok;
  }

  if (skip) {
    p.ok("已是最新 v" + version + " 且 profile 登记完整，跳过（要强制覆盖加 --force）");
    p.raw("INSTALL-OK v" + version + " (was v" + cur + "，已是最新)");
    return EXIT.ok;
  }
  if (pending && !opts.force) {
    throw new OneclickError("上一次安装未收尾（startedAt " + pending.startedAt + "）：先处理 / 回滚，或加 --force 覆盖");
  }

  let snapshot = null;
  if (!opts.noBackup) {
    p.step("写回滚点");
    snapshot = createSnapshot({ home, layout, profile, fromVersion: cur, toVersion: version });
    p.ok("已备份到 plugin-backups/dsh-purge/" + snapshot.stamp + "（" + (snapshot.meta.hadPlugin ? "含已安装 v" + (cur || "?") + " 插件目录" : "此前未安装插件") + "）");
  }

  let host = { exe: "", stopped: false };
  if (!opts.noRestart && profile === "desktop") {
    host = await stopHostForInstall({ opts, io, p, exe, platform });
  } else {
    p.info(opts.noRestart ? "--no-restart：不动宿主进程" : "profile " + profile + "：不动宿主进程");
  }

  let code = EXIT.ok;
  try {
    const tgzInfo = ensureTgz({ home, version, srcDir, tgz: src.tgz, io });
    p.ok("tgz：" + tgzInfo.path + "（" + mb(tgzInfo.size) + "）");
    if (mode === "transactional") transactionalInstall({ home, profile, layout, tgz: tgzInfo.path, version, opts, p });
    else bootstrapInstall({ home, layout, tgz: tgzInfo.path, version, opts, p, io, env, platform, exe, snapshot });

    if (opts.apply) {
      p.step("应用补丁：dsh-purge --apply");
      const r = io.runApply(srcDir, home, env);
      if (r.status === 0) p.ok("补丁已应用");
      else {
        p.warn("dsh-purge --apply 失败（exit " + r.status + "）：安装已完成；可在界面「清洗 → 应用」重试，或稍后运行 dsh-purge --apply");
        code = EXIT.error;
      }
    }
  } finally {
    restartHost(p, host.exe, host.stopped);
  }

  p.raw("");
  p.raw("INSTALL-OK v" + version + " (was " + (cur ? "v" + cur : "none") + ")" + (code === EXIT.ok ? "" : "（--apply 未成功）"));
  if (!opts.apply) {
    p.raw("下一步：重启 DeepSeek Harness → 会话标题旁点 dsh-purge →「清洗」→「应用」（或重新运行并加 --apply 一步到位）。");
  }
  return code;
}

// ── uninstall ────────────────────────────────────────────────────────────────

function profileHasInsertText(dir) {
  try {
    return profileHasPurgeBodyInsert(fs.readFileSync(path.join(dir, "cordis.patch.yml"), "utf8"));
  } catch {
    return false;
  }
}

export async function runUninstall(opts, ioInput) {
  const io = mergeIo(ioInput);
  const { env, platform, home, profile, layout, srcDir } = resolveBase(opts, io);
  const p = makePrinter(io);
  p.step("dsh-purge 一键卸载 → profile " + profile);
  if (!isDir(home)) throw new OneclickError("DSH_HOME 不存在：" + home);
  if (!isDir(layout.profileDir)) throw new OneclickError("profile 不存在：" + layout.profileDir + "（可用 --profile 指定，如 desktop / web）");

  const dataDir = path.join(home, "dsh-purge");
  const targets = listInstalledProfiles(home);
  const installed = pi.readInstalledVersion(layout.profileDir);
  const trace = targets.length > 0 || pathExists(layout.pluginDir) || pathExists(dataDir);
  if (!trace) {
    p.ok("没有发现 dsh-purge 的安装痕迹，无需卸载");
    p.raw("UNINSTALL-OK (nothing to do)");
    return EXIT.ok;
  }
  const pnpmTargets = targets.length ? targets : [{ name: profile, dir: layout.profileDir }];
  p.info("发现安装：profile " + targets.map((t) => t.name).join(", ") + (installed.version ? "（v" + installed.version + "）" : ""));

  let exe = "";
  if (opts.exe === "") exe = "";
  else if (opts.exe) exe = path.resolve(opts.exe);
  else if (profile === "desktop") exe = await io.detectHostExe(env, platform);
  const running = exe && platform === "win32" ? pi.processRunning(exe) : null;

  if (opts.dryRun) {
    p.step("DRY-RUN（只检查，不落盘）");
    p.info("将：关闭宿主（若在运行）→ pnpm remove " + PLUGIN + " → 运行 dsh-purge --uninstall 还原宿主补丁 / shim 并清数据目录");
    p.info("    → 清理 package.json 残留、cordis.patch.yml 的 dsh-purge insert、node_modules/" + PLUGIN + "、" + dataDir);
    if (opts.purgeBackups) p.info("将删除回滚点目录 " + backupsRoot(home));
    else p.info("回滚点保留在 " + backupsRoot(home));
    if (opts.noRestart) p.info("--no-restart：不动宿主进程");
    p.raw("DRY-RUN 完成，未改动任何文件。");
    return EXIT.ok;
  }

  const host = { exe: "", stopped: false };
  if (!opts.noRestart && profile === "desktop" && exe && platform === "win32") {
    if (running === true) {
      p.step("关闭宿主 " + path.basename(exe));
      pi.stopProcess(exe);
      const gone = await pi.waitProcessGone(exe, 15000);
      if (!gone) throw new OneclickError("宿主进程关不掉（" + path.basename(exe) + "）：请手动完全退出后重试");
      p.ok("已关闭宿主（卸完自动重启）");
      host.exe = exe;
      host.stopped = true;
    } else if (running === false) {
      p.info("宿主未在运行");
    }
  } else if (opts.noRestart) {
    p.info("--no-restart：不动宿主进程");
  }

  try {
    p.step("摘除 profile 依赖（pnpm remove " + PLUGIN + "）");
    const pnpm = io.findPnpm(home, { env, platform, exe: exe || undefined });
    if (!pnpm) {
      p.warn("找不到 pnpm，跳过 pnpm remove（稍后直接改写 profile 清单；pnpm-lock.yaml 可能留一条旧记录，下次 pnpm install 会清掉）");
    } else {
      for (const t of pnpmTargets) {
        const r = io.runPnpm(pnpm, ["remove", PLUGIN], { cwd: t.dir, env });
        if (r.status === 0) {
          p.ok("pnpm remove：" + t.name + " 的 package.json / pnpm-lock.yaml / node_modules 已更新");
        } else {
          const detail = tailText([r.stderr, r.stdout, r.error].filter(Boolean).join("\n"), 300);
          p.warn("pnpm remove 失败（exit " + r.status + "，profile " + t.name + "）：改为直接改写 profile 清单" + (detail ? " — " + detail : ""));
        }
      }
    }

    p.step("还原宿主补丁 / shim 并清理数据目录（dsh-purge --uninstall）");
    const rr = io.runUninstallCli(srcDir, home, env);
    if (rr.status !== 0) {
      throw new OneclickError(
        "dsh-purge --uninstall 失败（exit " + rr.status + "）：补丁可能未还原，已中止后续清理（可重跑一键卸载，或手动运行 dsh-purge --uninstall）"
          + (tailText([rr.stderr, rr.stdout].filter(Boolean).join("\n")) ? "\n    " + tailText([rr.stderr, rr.stdout].filter(Boolean).join("\n")) : ""),
      );
    }
    const cliTail = String(rr.stdout || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-3);
    p.ok("dsh-purge --uninstall 完成" + (cliTail.length ? "：" + cliTail.join(" / ") : ""));

    p.step("清理残留");
    let swept = 0;
    for (const dir of listProfileDirs(home)) {
      const name = path.basename(dir);
      const pkgFile = path.join(dir, "package.json");
      const pkg = readJsonFile(pkgFile);
      if (pkg && stripPluginFromPackage(pkg)) {
        fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + "\n", "utf8");
        p.ok(name + " / package.json：已摘除 dsh-purge 残留");
        swept += 1;
      }
      try {
        const ins = removeProfileBodyInsert(dir);
        if (ins.wrote) {
          p.ok(name + " / cordis.patch.yml：已移除 dsh-purge insert");
          swept += 1;
        } else if (profileHasInsertText(dir)) {
          p.warn(name + " / cordis.patch.yml 里有 dsh-purge insert，但写法不认识，未自动移除（请手动删除）");
        }
      } catch (error) {
        p.warn(name + " / cordis.patch.yml 清理失败：" + (error && error.message ? error.message : error));
      }
      const nm = path.join(dir, "node_modules", PLUGIN);
      if (pathExists(nm)) {
        fs.rmSync(nm, { recursive: true, force: true });
        p.ok(name + " / node_modules/" + PLUGIN + " 已删除");
        swept += 1;
      }
    }
    if (pathExists(dataDir)) {
      fs.rmSync(dataDir, { recursive: true, force: true });
      p.ok("已删除数据目录 " + dataDir);
      swept += 1;
    }
    if (!swept) p.ok("无残留");

    if (opts.purgeBackups) {
      const br = backupsRoot(home);
      if (pathExists(br)) {
        fs.rmSync(br, { recursive: true, force: true });
        p.ok("已删除回滚点目录 " + br);
      }
    } else if (pathExists(backupsRoot(home))) {
      p.info("回滚点保留在 " + backupsRoot(home) + "（加 --purge-backups 可一并删除）");
    }
  } finally {
    restartHost(p, host.exe, host.stopped);
  }

  p.raw("");
  p.raw("UNINSTALL-OK：已卸载 dsh-purge（重启 DeepSeek Harness 后生效）");
  return EXIT.ok;
}

// ── backups / restore / doctor ───────────────────────────────────────────────

export function runBackups(opts, ioInput) {
  const io = mergeIo(ioInput);
  const { home } = resolveBase(opts, io);
  const p = makePrinter(io);
  const list = listBackups(home);
  if (!list.length) {
    p.warn("还没有回滚点（" + backupsRoot(home) + " 不存在或为空）");
    return EXIT.ok;
  }
  for (const item of list) {
    const m = item.meta || {};
    p.raw(`${item.stamp}  v${m.fromVersion || "?"} → v${m.toVersion || "?"}  profile=${m.profile || "?"}`);
  }
  return EXIT.ok;
}

export async function runRestore(opts, ioInput) {
  const io = mergeIo(ioInput);
  const { env, platform, home } = resolveBase(opts, io);
  const p = makePrinter(io);
  const stamp = String(opts.stamp || "").trim();
  if (!stamp) throw new OneclickError("restore 需要回滚点时间戳：node scripts/oneclick.mjs restore <stamp>（先运行 backups 查看）", EXIT.usage);
  p.step("回滚到 " + stamp);
  const dir = path.join(backupsRoot(home), stamp);
  if (!isDir(dir)) throw new OneclickError("回滚点不存在：" + dir + "（先运行 backups 查看可用回滚点）");
  const meta = readJsonFile(path.join(dir, "meta.json")) || {};
  const profile = String(meta.profile || opts.profile || "desktop");
  const layout = pi.profileLayout(home, profile);
  if (!isDir(layout.profileDir)) throw new OneclickError("profile 不存在：" + layout.profileDir);
  p.info("profile " + profile + "，v" + (meta.fromVersion || "?") + " → v" + (meta.toVersion || "?") + "，快照于 " + (meta.at || "?"));

  let exe = "";
  if (opts.exe === "") exe = "";
  else if (opts.exe) exe = path.resolve(opts.exe);
  else if (profile === "desktop" && !opts.noRestart) exe = await io.detectHostExe(env, platform);
  const running = exe && platform === "win32" ? pi.processRunning(exe) : null;

  if (opts.dryRun) {
    p.info("DRY-RUN：将恢复 profile/package.json、pnpm-lock.yaml、cordis.patch.yml、pnpm-workspace.yaml 与 node_modules/dsh-purge（快照里有啥恢复啥）");
    if (opts.noRestart) p.info("--no-restart：不动宿主进程");
    p.raw("DRY-RUN 完成，未改动任何文件。");
    return EXIT.ok;
  }

  const host = { exe: "", stopped: false };
  if (!opts.noRestart && profile === "desktop" && exe && platform === "win32" && running === true) {
    p.step("关闭宿主 " + path.basename(exe));
    pi.stopProcess(exe);
    const gone = await pi.waitProcessGone(exe, 15000);
    if (!gone) throw new OneclickError("宿主进程关不掉（" + path.basename(exe) + "）：请手动完全退出后重试");
    p.ok("已关闭宿主（回滚完自动重启）");
    host.exe = exe;
    host.stopped = true;
  }

  let restored = [];
  try {
    restored = restoreSnapshot(dir, meta, layout);
  } finally {
    restartHost(p, host.exe, host.stopped);
  }
  p.ok("已回滚：" + (restored.length ? restored.join("、") : "（快照是空的？）"));
  p.raw("");
  p.raw("RESTORE-OK " + stamp + "（重启 DeepSeek Harness 后生效）");
  return EXIT.ok;
}

export async function runDoctor(opts, ioInput) {
  const io = mergeIo(ioInput);
  const { env, platform, home, profile, layout, srcDir } = resolveBase(opts, io);
  const p = makePrinter(io);
  p.step("Doctor（只读诊断，不改任何文件）");
  const issues = [];
  const homeOk = isDir(home);
  const profileOk = isDir(layout.profileDir);
  const srcVersion = String((readJsonFile(path.join(srcDir, "package.json")) || {}).version || "");
  const installed = profileOk ? pi.readInstalledVersion(layout.profileDir) : { ok: false, version: null };
  const reg = profileOk ? registrationState(home, layout) : null;
  let exe = "";
  if (opts.exe === "") exe = "";
  else if (opts.exe) exe = path.resolve(opts.exe);
  else if (homeOk) exe = await io.detectHostExe(env, platform);
  const pnpm = findPnpm(home, { env, platform, exe });
  let running = null;
  if (exe && platform === "win32" && existsFile(exe)) running = pi.processRunning(exe);
  const backups = listBackups(home);

  p.info("DSH_HOME   : " + home + (homeOk ? "" : "  ← 不存在"));
  p.info("profile    : " + profile + " → " + layout.profileDir + (profileOk ? "" : "  ← 不存在"));
  p.info("源码 / src : " + srcDir + "  v" + (srcVersion || "?"));
  p.info("已安装     : " + (installed.version ? "v" + installed.version : "未安装"));
  p.info("宿主 exe   : " + (exe || "未定位"));
  p.info("宿主运行   : " + (running === true ? "是" : running === false ? "否" : "未知"));
  p.info("pnpm       : " + (pnpm ? pnpm.label + "（" + pnpm.command + "）" : "未找到"));
  p.info("回滚点     : " + backups.length + " 个（" + backupsRoot(home) + "）");
  const pending = pendingJournal(home);
  if (pending) p.warn("有未收尾的安装 journal（startedAt " + pending.startedAt + "）");
  const applied = readJsonFile(path.join(home, "dsh-purge", "applied.json"));
  if (applied) p.info("补丁记录   : applied v" + (applied.version || "?") + " @ " + (applied.at || "?"));

  if (!homeOk) issues.push("DSH_HOME 不存在");
  if (homeOk && !profileOk) issues.push("profile 不存在");
  if (profileOk) {
    if (!existsFile(layout.pkgJson)) issues.push("profile package.json 缺失");
    if (!existsFile(layout.lockFile)) issues.push("pnpm-lock.yaml 缺失");
    if (!installed.version) {
      issues.push("未安装 dsh-purge");
    } else {
      const slot = pi.readSlotLength(layout.pluginDir);
      if (slot !== null && slot < pi.MIN_SLOT) issues.push("SLOT 长度 " + slot + " < " + pi.MIN_SLOT);
      for (const rel of ["lib/asset-table.js", "client.js", "cordis.patch.yml", "bin/dsh-purge.js"]) {
        if (!existsFile(path.join(layout.pluginDir, ...rel.split("/")))) issues.push("安装不完整：缺 " + rel);
      }
      if (reg && !reg.hasDep) issues.push("package.json dependencies 缺 dsh-purge");
      if (reg && !reg.hasBundle) issues.push("dsh.profile.bundles 缺 dsh-purge");
      if (reg && !reg.hasInsert) issues.push("cordis.patch.yml 缺 dsh-purge insert");
      if (reg && !reg.hasLock) issues.push("pnpm-lock.yaml 缺 dsh-purge 段");
      if (srcVersion && installed.version !== srcVersion) {
        p.info("版本提示   : 已安装 v" + installed.version + "，源码 v" + srcVersion + "（可运行 install 更新）");
      }
    }
  }
  if (pending) issues.push("有未收尾的安装 journal（可加 --force 重装，或先处理）");

  if (!issues.length) {
    p.raw("DOCTOR-OK");
    return EXIT.ok;
  }
  for (const issue of issues) p.warn(issue);
  p.raw("DOCTOR-FAIL（" + issues.length + " 项异常）");
  return EXIT.doctor;
}

// ── 入口 ─────────────────────────────────────────────────────────────────────

export async function main(argv = process.argv.slice(2), ioInput) {
  const io = mergeIo(ioInput);
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (error) {
    io.err(String(error && error.message ? error.message : error));
    io.err("");
    io.err(USAGE);
    return error instanceof OneclickError ? error.exitCode : EXIT.usage;
  }
  if (opts.help) {
    io.out(USAGE);
    return EXIT.ok;
  }
  if (!opts.command) {
    io.out(USAGE);
    return EXIT.usage;
  }
  try {
    switch (opts.command) {
      case "install":
        return await runInstall(opts, io);
      case "uninstall":
        return await runUninstall(opts, io);
      case "doctor":
        return await runDoctor(opts, io);
      case "backups":
        return runBackups(opts, io);
      case "restore":
        return await runRestore(opts, io);
      default:
        io.err("未知子命令：" + opts.command);
        return EXIT.usage;
    }
  } catch (error) {
    if (error instanceof OneclickError) {
      io.err("    [X] " + error.message);
      return error.exitCode || EXIT.failed;
    }
    io.err("    [X] 未处理的错误：" + (error && error.stack ? error.stack : error));
    return EXIT.error;
  }
}

function invokedDirectly() {
  const arg = process.argv[1];
  if (!arg) return false;
  const a = path.resolve(arg);
  const b = fileURLToPath(import.meta.url);
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

if (invokedDirectly()) {
  main().then((code) => {
    process.exitCode = code;
  });
}
