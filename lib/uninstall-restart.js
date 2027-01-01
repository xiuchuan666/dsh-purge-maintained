import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";

const encoded = process.env.DSH_PURGE_RESTART;
if (!encoded) process.exit(1);

let info;
try {
  info = JSON.parse(encoded);
} catch {
  process.exit(1);
}
if (!info || typeof info !== "object" || typeof info.execPath !== "string" || !info.execPath || !Array.isArray(info.argv)) {
  process.exit(1);
}

const rawPort = Number(info.port);
const port = Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : 3080;
const rawHost = typeof info.host === "string" && info.host ? info.host : "127.0.0.1";
const host = rawHost.startsWith("[") && rawHost.endsWith("]") ? rawHost.slice(1, -1) : rawHost;
const cleanup = Array.isArray(info.cleanup) ? info.cleanup : [];

function spawnEnv() {
  const env = { ...process.env };
  delete env.DSH_PERMISSION_MODE;
  delete env.DSH_PURGE_RESTART;
  return env;
}

function portFree() {
  return new Promise((resolve) => {
    let socket;
    try {
      socket = net.createConnection({ host, port });
    } catch {
      resolve(true);
      return;
    }
    let settled = false;
    const done = (free) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(free);
    };
    socket.setTimeout(800, () => done(true));
    socket.on("connect", () => done(false));
    socket.on("error", () => done(true));
    socket.on("close", () => done(true));
  });
}

async function waitFree() {
  for (let i = 0; i < 80; i++) {
    if (await portFree()) return true;
    await new Promise((r) => setTimeout(r, 120));
  }
  return false;
}

// 只认「dsh-purge 作为一个完整路径段」：老写法 `n.includes("/dsh-purge")` 会把
// `…/src/dsh-purge-maintained` 也算成插件树 —— npm link 安装时清理列表里就是源码目录。
const OWN_TREE = /\/(?:node_modules\/)?dsh-purge(?:\/|$)/;

function rmTree(dir) {
  if (!dir) return;
  // 卸载只该删插件自己那棵树。清理列表来自调用方，路径一旦被 link/realpath 带进安装目录，
  // 递归删除就会落到 resources\runtime 上（那里是 junction 的目标，删一次整机插件市场就废）。
  const n = path.normalize(String(dir)).replace(/[\\/]+/g, "/").toLowerCase();
  if (/\/resources(?:\/|$)/.test(n)) return;
  if (!OWN_TREE.test(n)) return;
  try {
    const st = fs.lstatSync(dir);
    // junction 在 Node lstat 里 isSymbolicLink() 为 true；万一遇到 isDirectory() 的真目录，
    // 额外确认 realpath 还在插件树内才删，避免顺着 junction 删掉真实资源目录。
    if (st.isSymbolicLink()) {
      fs.unlinkSync(dir);
      return;
    }
    const real = path.resolve(fs.realpathSync(dir));
    const realNorm = real.replace(/[\\/]+/g, "/").toLowerCase();
    if (/\/resources(?:\/|$)/.test(realNorm) || !OWN_TREE.test(realNorm)) return;
  } catch {
    return;
  }
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 120 });
  } catch {
    // 锁着就留下
  }
}

const ok = await waitFree();
/* 端口等不到也要清理：以前直接退出，插件的目录和文件就永远留在那里，
   用户以为卸载成功，重启后插件还在。删不掉的会被 rmTree 吞掉，下一步照常。 */
for (const dir of cleanup) rmTree(dir);
if (info.helper) {
  try {
    fs.unlinkSync(info.helper);
  } catch {
    // ignore
  }
}

/* 端口没释放就不拉起新进程（会立刻撞端口），但上面的清理已经做完了。 */
if (!ok) process.exit(1);

let child;
try {
  child = spawn(info.execPath, info.argv.map((a) => String(a)), {
    detached: true,
    stdio: "ignore",
    cwd: info.cwd || process.cwd(),
    env: spawnEnv(),
    windowsHide: true,
    shell: false,
  });
} catch {
  process.exit(1);
}

child.on("error", () => process.exit(1));
child.unref();
await new Promise((r) => setTimeout(r, 400));
process.exit(0);
