#!/usr/bin/env node
// 自更新调度器：把「杀宿主 → 换包 → 重启」交给宿主进程树之外的守护进程。
//
// 用法：
//   node scripts/self-update.mjs --tgz <path> --exe <host.exe> [--watch-dir <dir>] [--dry]
//
// 为什么不能在本进程里直接杀宿主（事故档案 A1，docs/doc-governance.md）：
//   执行安装的 agent 会话跑在宿主进程树内，taskkill 宿主 = 杀掉自己，
//   工具调用结果丢失、任务中断。必须用 Win32_Process.Create 拉起守护进程，
//   其父进程是 CIM 服务（WmiPrvSE），宿主死亡不影响它。
//
// 本脚本只负责：校验参数 → 生成守护脚本 → 用 WMI 拉起 → 打印日志路径与最坏关闭时间。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  planGuard,
  buildGuardScript,
} from '../lib/self-update.js';
import { readTarballPackage } from '../lib/profile-install.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');

function parseArgv(argv) {
  const out = { dry: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--dry') { out.dry = true; continue; }
    if (token === '--help' || token === '-h') { out.help = true; continue; }
    if (!token.startsWith('--')) throw new Error('无法识别的参数：' + token);
    const eq = token.indexOf('=');
    const key = eq >= 0 ? token.slice(2, eq) : token.slice(2);
    const value = eq >= 0 ? token.slice(eq + 1) : argv[i + 1];
    if (eq < 0) {
      if (value === undefined || value.startsWith('--')) throw new Error('--' + key + ' 缺少值');
      i += 1;
    }
    out[key] = value;
  }
  return out;
}

const USAGE = `用法：node scripts/self-update.mjs --tgz <path> --exe <host.exe> [选项]

  --tgz <path>          要安装的 dsh-purge tarball（必填）
  --exe <path>          宿主可执行文件（必填，用于关闭与重启）
  --version <ver>       期望版本；缺省从 tgz 的 package.json 读取
  --sha256 <hex>        tgz 校验值
  --watch-dir <dir>     空闲检测目录，默认 ~/.dsh/sessions
  --delay-sec <n>       拉起后先等多少秒（默认 90，给当前轮次收尾）
  --idle-sec <n>        会话目录安静多少秒算空闲（默认 45）
  --max-wait-sec <n>    最长等多久后强制更新（默认 1800）
  --poll-sec <n>        空闲轮询间隔（默认 5）
  --no-restart          安装失败时不拉起宿主
  --log <path>          守护日志路径，默认 %TEMP%\\dsh-self-update-<version>.log
  --dry                 只打印计划与脚本，不拉起
  -h, --help            显示本说明

退出码：0 已拉起 / 1 失败 / 2 参数错误`;

async function main() {
  let args;
  try {
    args = parseArgv(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    console.error(USAGE);
    return 2;
  }
  if (args.help) {
    console.log(USAGE);
    return 0;
  }
  if (!args.tgz || !args.exe) {
    console.error('缺少必填参数：--tgz 与 --exe');
    console.error(USAGE);
    return 2;
  }
  const tgz = path.resolve(args.tgz);
  if (!fs.existsSync(tgz)) {
    console.error('tgz 不存在：' + tgz);
    return 2;
  }
  let version = String(args.version || '').trim();
  if (!version) {
    try {
      const meta = readTarballPackage(tgz);
      version = meta && meta.version ? String(meta.version) : '';
    } catch {
      version = '';
    }
  }
  if (!version) {
    console.error('从 tgz 读不到版本，请用 --version 指定');
    return 2;
  }
  const watchDir = path.resolve(args['watch-dir'] || path.join(os.homedir(), '.dsh', 'sessions'));
  const logPath = path.resolve(
    args.log || path.join(process.env.TEMP || os.tmpdir(), 'dsh-self-update-' + version + '.log'),
  );

  const plan = planGuard({
    tgz,
    exe: path.resolve(args.exe),
    expectVersion: version,
    watchDir,
    logPath,
    installer: path.join(REPO, 'scripts', 'profile-install.mjs'),
    sha256: args.sha256 || '',
    delaySec: args['delay-sec'],
    idleSec: args['idle-sec'],
    maxWaitSec: args['max-wait-sec'],
    pollSec: args['poll-sec'],
    restartHost: !args['no-restart'],
  });
  if (!plan.ok) {
    console.error('参数校验失败：');
    for (const p of plan.problems) console.error('  - ' + p);
    return 2;
  }

  let script;
  try {
    script = buildGuardScript({
      tgz: plan.tgz,
      exe: plan.exe,
      expectVersion: plan.expectVersion,
      watchDir: plan.watchDir,
      logPath: plan.logPath,
      installer: path.join(REPO, 'scripts', 'profile-install.mjs'),
      sha256: args.sha256 || '',
      delaySec: plan.options.delaySec,
      idleSec: plan.options.idleSec,
      maxWaitSec: plan.options.maxWaitSec,
      pollSec: plan.options.pollSec,
      restartHost: plan.options.restartHost,
    });
  } catch (error) {
    console.error('生成守护脚本失败：' + error.message);
    return 1;
  }

  const scriptPath = path.join(process.env.TEMP || os.tmpdir(), 'dsh-self-update-guard-' + version + '.mjs');
  fs.writeFileSync(scriptPath, script, 'utf8');

  console.log('自更新计划：');
  console.log('  版本：' + plan.expectVersion);
  console.log('  tgz：' + plan.tgz);
  console.log('  宿主：' + plan.exe);
  console.log('  空闲检测：' + plan.watchDir + '（安静 ' + plan.options.idleSec + 's 算空闲）');
  console.log('  拉起后等待：' + plan.options.delaySec + 's，最长再等 ' + plan.options.maxWaitSec + 's');
  console.log('  最坏情况：拉起后约 ' + plan.worstCaseCloseAfterSec + 's 关闭宿主');
  console.log('  日志：' + plan.logPath);
  console.log('  守护脚本：' + scriptPath);

  if (args.dry) {
    console.log('\n[dry] 未拉起。脚本正文前 40 行：');
    console.log(script.split(/\r?\n/).slice(0, 40).join('\n'));
    return 0;
  }

  if (process.platform !== 'win32') {
    console.error('自更新守护目前只支持 Windows（需要 Win32_Process.Create）');
    return 1;
  }

  // Win32_Process.Create：父进程是 CIM 服务，脱离宿主进程树（A1 实测有效）
  // 用当前 node 的绝对路径而不是裸 `node`：nvm/fnm 装的 node 常不在 CIM 服务的系统 PATH 里。
  const nodeExe = '"' + String(process.execPath).replace(/"/g, '') + '"';
  const ps = [
    '-NoProfile',
    '-Command',
    '$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = ' +
      "'" + nodeExe + ' "' + scriptPath.replace(/'/g, "''") + '"' + "'" + ' }; ' +
      'Write-Output ($r.ReturnValue.ToString() + "|" + $r.ProcessId.ToString())',
  ];
  const launched = spawnSync('powershell', ps, { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  const out = String(launched.stdout || '').trim();
  const [rc, pid] = out.split('|');
  if (rc !== '0') {
    console.error('拉起守护进程失败：' + (out || launched.stderr || '(无输出)'));
    return 1;
  }
  console.log('\n已拉起守护进程 pid=' + pid + '（脱离宿主进程树）。');
  console.log('现在可以放心结束本会话；' + plan.options.delaySec + 's 后守护进程会在空闲时自动换包并重启宿主。');
  console.log('进度看日志：Get-Content -Wait "' + plan.logPath + '"');
  return 0;
}

main()
  .then((code) => { process.exitCode = code; })
  .catch((error) => {
    console.error('未处理的错误：' + (error && error.stack ? error.stack : error));
    process.exitCode = 1;
  });
