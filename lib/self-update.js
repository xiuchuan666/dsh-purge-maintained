// lib/self-update.js — 自更新守护层的纯函数部分（零依赖、无 I/O）。
//
// 背景（docs/doc-governance.md 事故档案 A1/A3）：dsh-purge 的安装目标是宿主自身，
// 而执行安装的 agent 会话就跑在这个宿主进程树里。在会话内直接 taskkill 宿主，
// 等于把自己的执行环境一起杀掉——工具调用结果丢失、任务中断、对话显示「已停止」。
//
// 本模块把「什么时候杀宿主」这个决策从临时 cmd 脚本收敛成可测的纯函数：
//   1. normalizeUpdateOptions  参数归一与钳制
//   2. isIdle                  空闲判定（会话目录多久没被写过）
//   3. planGuard               一次性给出守护进程的完整执行计划
//   4. buildGuardScript        生成守护脚本（node，被 Win32_Process.Create 拉起）
//   5. verifyInstallResult     安装后校验（版本 / SLOT / 注入文件）
//
// 关键不变式：**守护进程必须在宿主进程树之外**。Win32_Process.Create 拉起的进程
// 父进程是 CIM 服务（WmiPrvSE），宿主被杀不影响它继续执行——这条已在 A1 实测。

export const SELF_UPDATE_SCHEMA = 'dsh-self-update/1';

export const SELF_UPDATE_DEFAULTS = Object.freeze({
  // 拉起后先等的秒数：给当前轮次收尾的时间，避免「刚提交就断」
  delaySec: 90,
  // 会话目录连续多少秒没有写入才算空闲
  idleSec: 45,
  // 最长等待多少秒后强制更新（防止会话一直在写导致永不更新）
  maxWaitSec: 1800,
  // 空闲轮询间隔
  pollSec: 5,
  // 安装后是否重启宿主
  restartHost: true,
});

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

/** 参数归一：未知字段丢弃，数值钳制，布尔按字符串真值收敛（YAML 的 "false" 陷阱）。 */
export function normalizeUpdateOptions(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const asBool = (v, dflt) => {
    if (v === undefined || v === null) return dflt;
    if (typeof v === 'string') return !/^(false|0|no|off)$/i.test(v.trim());
    return v !== false;
  };
  return {
    delaySec: clampInt(src.delaySec, SELF_UPDATE_DEFAULTS.delaySec, 0, 3600),
    idleSec: clampInt(src.idleSec, SELF_UPDATE_DEFAULTS.idleSec, 0, 3600),
    maxWaitSec: clampInt(src.maxWaitSec, SELF_UPDATE_DEFAULTS.maxWaitSec, 60, 86400),
    pollSec: clampInt(src.pollSec, SELF_UPDATE_DEFAULTS.pollSec, 1, 300),
    restartHost: asBool(src.restartHost, SELF_UPDATE_DEFAULTS.restartHost),
  };
}

/**
 * 空闲判定。nowMs / newestMs 都是毫秒时间戳；newestMs 为 null（目录不存在）视为空闲。
 * 返回 { idle, ageMs, reason }。
 */
export function isIdle(options) {
  const opts = options || {};
  const nowMs = Number(opts.nowMs);
  const newestMs = opts.newestMs === null || opts.newestMs === undefined ? null : Number(opts.newestMs);
  const idleSec = clampInt(opts.idleSec, SELF_UPDATE_DEFAULTS.idleSec, 0, 3600);
  if (!Number.isFinite(nowMs)) return { idle: false, ageMs: null, reason: 'bad-clock' };
  if (newestMs === null || !Number.isFinite(newestMs)) {
    return { idle: true, ageMs: null, reason: 'no-activity-record' };
  }
  const ageMs = nowMs - newestMs;
  if (ageMs >= idleSec * 1000) return { idle: true, ageMs, reason: 'quiet' };
  return { idle: false, ageMs, reason: 'active' };
}

/**
 * 守护计划：给定目标版本、tgz、宿主 exe，算出「等多久、等什么、怎么装、怎么验」。
 * 纯计算，不读盘。缺关键项时 ok=false 并给出原因。
 */
export function planGuard(raw = {}) {
  const opts = normalizeUpdateOptions(raw);
  const problems = [];
  const tgz = String(raw.tgz || '').trim();
  const exe = String(raw.exe || '').trim();
  const expectVersion = String(raw.expectVersion || '').trim();
  const watchDir = String(raw.watchDir || '').trim();
  const logPath = String(raw.logPath || '').trim();
  if (!tgz) problems.push('缺少 --tgz（要安装的 tarball 路径）');
  if (!exe) problems.push('缺少 --exe（宿主可执行文件，用于关闭与重启）');
  if (!expectVersion) problems.push('缺少期望版本（从 tgz 读取失败时需要 --version）');
  if (!watchDir) problems.push('缺少 --watch-dir（用于空闲检测的会话目录）');
  const timelineSec = opts.delaySec + opts.maxWaitSec;
  return {
    ok: problems.length === 0,
    problems,
    options: opts,
    tgz,
    exe,
    expectVersion,
    watchDir,
    logPath,
    // 最坏情况下宿主会在拉起后这么久才被关闭：给使用者一个明确的心理预期
    worstCaseCloseAfterSec: timelineSec,
  };
}

/**
 * 生成守护脚本正文（node ESM，单文件、无依赖）。
 * 该脚本被 Win32_Process.Create 拉起，父进程是 CIM 服务，因此宿主死亡后仍继续执行。
 */
export function buildGuardScript(raw = {}) {
  const plan = planGuard(raw);
  if (!plan.ok) throw new Error('planGuard 未通过：' + plan.problems.join('；'));
  const o = plan.options;
  const payload = {
    schema: SELF_UPDATE_SCHEMA,
    tgz: plan.tgz,
    exe: plan.exe,
    expectVersion: plan.expectVersion,
    watchDir: plan.watchDir,
    logPath: plan.logPath,
    installer: String(raw.installer || '').trim(),
    sha256: String(raw.sha256 || '').trim(),
    home: String(raw.home || '').trim(),
    profile: String(raw.profile || '').trim(),
    delaySec: o.delaySec,
    idleSec: o.idleSec,
    maxWaitSec: o.maxWaitSec,
    pollSec: o.pollSec,
    restartHost: o.restartHost,
  };
  return `// dsh-purge 自更新守护（自动生成，勿手改）
// 由 Win32_Process.Create 拉起：父进程是 CIM 服务，宿主被杀不影响本脚本继续执行。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const P = ${JSON.stringify(payload, null, 2)};
const t0 = Date.now();
function log(msg) {
  const line = '[' + new Date().toISOString() + '] ' + msg + '\\n';
  try {
    if (P.logPath) fs.appendFileSync(P.logPath, line, 'utf8');
  } catch { /* 日志写不进去不能阻断更新 */ }
  try { process.stdout.write(line); } catch { /* detached 无 stdout */ }
}

function newestMtimeMs(dir) {
  try {
    let newest = 0;
    const stack = [dir];
    while (stack.length) {
      const cur = stack.pop();
      let entries;
      try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch { continue; }
      for (const e of entries) {
        const p = path.join(cur, e.name);
        try {
          const st = fs.statSync(p);
          if (st.mtimeMs > newest) newest = st.mtimeMs;
          if (e.isDirectory()) stack.push(p);
        } catch { /* 文件在遍历中被删 */ }
      }
    }
    return newest || null;
  } catch {
    return null;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  log('guard start; expect=' + P.expectVersion + ' delay=' + P.delaySec + 's idle=' + P.idleSec + 's maxWait=' + P.maxWaitSec + 's');
  await sleep(P.delaySec * 1000);

  const deadline = t0 + (P.delaySec + P.maxWaitSec) * 1000;
  let forced = false;
  for (;;) {
    const newest = newestMtimeMs(P.watchDir);
    const ageMs = newest === null ? null : Date.now() - newest;
    const quiet = ageMs === null || ageMs >= P.idleSec * 1000;
    if (quiet) {
      log('idle confirmed (age=' + (ageMs === null ? 'n/a' : Math.round(ageMs / 1000) + 's') + ')');
      break;
    }
    if (Date.now() >= deadline) {
      forced = true;
      log('maxWait reached; forcing update while session still active (age=' + Math.round(ageMs / 1000) + 's)');
      break;
    }
    await sleep(P.pollSec * 1000);
  }

  if (!P.installer) {
    log('FATAL installer path missing');
    process.exitCode = 2;
    return;
  }
  const args = [P.installer, '--tgz', P.tgz, '--exe', P.exe, '--apply', '--force'];
  if (P.home) args.push('--home', P.home);
  if (P.profile) args.push('--profile', P.profile);
  if (P.sha256) args.push('--sha256', P.sha256);
  log('running installer: ' + args.slice(1).join(' '));
  const installTimeoutMs = (Number(P.installTimeoutSec) > 0 ? Number(P.installTimeoutSec) : 900) * 1000;
  const r = spawnSync(process.execPath, args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: installTimeoutMs,
    maxBuffer: 64 * 1024 * 1024,
  });
  log('installer exit=' + r.status + (forced ? ' (forced)' : '') + (r.error ? ' error=' + r.error.message : ''));
  if (r.stdout) log('stdout: ' + String(r.stdout).trim().split(/\\r?\\n/).slice(-6).join(' | '));
  if (r.stderr) log('stderr: ' + String(r.stderr).trim().split(/\\r?\\n/).slice(-6).join(' | '));

  // 安装后自检：读 profile 里实际落地的版本
  let actual = '';
  try {
    const dshHome = P.home || process.env.DSH_HOME || path.join(process.env.USERPROFILE || process.env.HOME || '', '.dsh');
    const profileName = P.profile || process.env.DSH_PROFILE || 'desktop';
    const pkgPath = path.join(dshHome, 'profiles', profileName, 'node_modules', 'dsh-purge', 'package.json');
    actual = JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version || '';
  } catch (e) {
    log('verify read failed: ' + e.message);
  }
  if (actual === P.expectVersion) {
    log('VERIFY OK version=' + actual);
  } else {
    log('VERIFY FAIL expect=' + P.expectVersion + ' actual=' + (actual || '(unknown)'));
  }

  if (r.status !== 0 && P.restartHost) {
    log('install failed; starting host for diagnosis');
    try { spawnSync('cmd', ['/c', 'start', '', P.exe], { windowsHide: true }); } catch { /* 尽力而为 */ }
  }
  process.exitCode = r.status === 0 && actual === P.expectVersion ? 0 : 1;
}

main().catch((e) => { log('FATAL ' + (e && e.stack ? e.stack : e)); process.exitCode = 1; });
`;
}

/** 从已落地的 package.json 文本里取版本（纯函数，便于测试）。 */
export function versionFromPackageJson(text) {
  try {
    const parsed = JSON.parse(String(text || ''));
    return typeof parsed.version === 'string' ? parsed.version : '';
  } catch {
    return '';
  }
}

/**
 * 安装结果校验：版本必须等于期望值；SLOT 长度必须 >= minSlot。
 * 返回 { ok, checks: [{name, ok, detail}] }。
 */
export function verifyInstallResult(raw = {}) {
  const expect = String(raw.expectVersion || '').trim();
  const actual = String(raw.actualVersion || '').trim();
  const slot = Number(raw.slotLength);
  const minSlot = clampInt(raw.minSlot, 6000, 0, 10_000_000);
  const checks = [
    {
      name: 'version',
      ok: Boolean(expect) && actual === expect,
      detail: expect ? '期望 ' + expect + '，实际 ' + (actual || '(未知)') : '没有期望版本可比对',
    },
    {
      name: 'slot',
      ok: Number.isFinite(slot) && slot >= minSlot,
      detail: Number.isFinite(slot) ? 'SLOT ' + slot + ' ≥ ' + minSlot : '读不到 SLOT 长度',
    },
  ];
  return { ok: checks.every((c) => c.ok), checks };
}
