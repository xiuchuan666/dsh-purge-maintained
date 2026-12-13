#!/usr/bin/env node
/**
 * 构建 dsh-purge Desktop 发行包（Windows x64 便携版）。
 *
 * 产物结构（v2）：
 *   dist/dsh-purge-desktop-<version>-win-x64/
 *     dsh-purge.exe           C# 启动器（.NET Framework 自带运行时）
 *     dsh-purge.ico           构建期手写生成的图标（纯 zlib）
 *     app/server.js           本地控制服务（desktop/main.js）
 *     app/engine/             边界 / 拒绝 / 工作流 / 评测 / 锚点（存在才复制）
 *     app/server/             路由与 API（存在才复制）
 *     app/ui/                 界面，含 views/ 子目录
 *     app/lib/                desktop 侧的小工具模块
 *     app/CONTRACT-v2.md      接口契约随包分发
 *     app/CHANGELOG-v2.md     能力来源说明随包分发
 *     lib/                    插件本体（补丁数组与宿主探测）
 *     runtime/node.exe        Node 运行时（可执行文件）
 *
 * v2 相对 v1 的两条硬约束：
 *
 *   1. **容忍缺失目录**。engine/ server/ ui/views/ 由其他人并行开发，任何一个
 *      还没写完都不能让整个构建炸掉。缺了就不复制，但必须在报告里点名缺了什么
 *      （`modules` / `missing` 两个字段）。这里刻意不做「占位空目录」——
 *      空目录会让服务层以为模块装着、于是去 import 一个不存在的 index.js，
 *      错误从「构建期看得见」变成「运行期才炸」，更难查。
 *
 *   2. **报告比 v1 详细**。v1 只打 `DESKTOP_BUILD {version,dir,zip}`；v2 在这行
 *      之外再打 `DESKTOP_BUILD_DETAIL`，带字节数、文件数、模块探测、缺失清单、
 *      冒烟自检错误。v1 那行保持原样，老的调用方不用改。
 *
 * 设计约束：零 npm 依赖。C# 用系统自带 csc.exe 编译；Node 运行时直接复制
 * 当前执行构建的 node.exe。想换 Node 版本时设置 NODE_EXE 环境变量。
 *
 * 版本号：默认读 package.json；若仍是 1.x（v2 代码已经不再是 1.x 的行为），
 * 产物名回落到 2.0.0。环境变量 DSH_PURGE_DESKTOP_VERSION 优先级最高。
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "..");
export const DIST = path.join(ROOT, "dist");
export const DESKTOP_DIR = path.join(ROOT, "desktop");

/** package.json 还停在 1.x 时用的版本。v2 的能力面已经和 1.x 不是一回事。 */
export const FALLBACK_VERSION = "2.0.0";
export const VERSION_ENV = "DSH_PURGE_DESKTOP_VERSION";
/** 显式剪枝同前缀旧产物的开关。默认关，见 shouldPrune()。 */
export const PRUNE_ENV = "DSH_PURGE_DESKTOP_PRUNE";

/** 引擎模块名。每个模块的判定口径是 `<name>/index.js` 存在（契约 §2 的装配入口）。 */
export const ENGINE_MODULES = Object.freeze(["boundary", "refusal", "workflow", "eval", "host"]);

/** 前端视图名。判定口径是 `ui/views/<name>.js` 存在（契约 §5 的 mount 导出）。 */
export const UI_VIEWS = Object.freeze(["core", "canvas", "workflow", "eval", "boundary"]);

export function readPkg() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
}

/**
 * 解析产物版本号。纯函数，方便测试直接喂参数。
 *
 * 顺序：环境变量 > package.json > 回落。环境变量会被清洗成合法的目录片段：
 * 它来自 shell，`../` 这种值不该有机会把产物目录挪到 dist 外面去。
 */
export function resolveVersion(pkgVersion, env = process.env) {
  const raw = env && env[VERSION_ENV] != null ? String(env[VERSION_ENV]).trim() : "";
  const picked = raw || (pkgVersion == null ? "" : String(pkgVersion).trim());
  if (!picked) return FALLBACK_VERSION;
  if (!raw && /^1\./.test(picked)) return FALLBACK_VERSION;
  return sanitizeVersion(picked);
}

/**
 * 只保留目录名安全的字符；路径分隔符与空白一律压成单个 `-`。
 *
 * 连续的点必须压成一个：版本号里单个 `.` 是正常字符（2.0.0），但 `..` 是
 * 路径穿越的原料，哪怕它落在目录名中间并不真的能穿越，也不该出现在产物名里 ——
 * 报告和日志会把它当成路径片段去解析。
 */
export function sanitizeVersion(value) {
  const cleaned = String(value == null ? "" : value)
    .replace(/[^0-9A-Za-z._+-]+/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/^[.\-]+|[.\-]+$/g, "");
  return cleaned || FALLBACK_VERSION;
}

export function artifactName(version) {
  return `dsh-purge-desktop-${version}-win-x64`;
}

/**
 * 删除 dist 内的路径。防护沿用 v1：解析后必须严格落在 distRoot 之下，
 * 且不许等于 distRoot 本身（那等于删掉整个 dist）。
 */
export function rmInsideDist(target, distRoot = DIST) {
  const base = path.resolve(distRoot);
  const resolved = path.resolve(target);
  if (!resolved.startsWith(base + path.sep)) {
    throw new Error("拒绝删除 dist 之外的路径：" + resolved);
  }
  fs.rmSync(resolved, { recursive: true, force: true });
}

/**
 * 是否剪枝同前缀旧产物。默认 false：`dist/` 里可能躺着用户想留的上一版发行包，
 * 构建脚本静默删掉属于意外行为。显式设 `DSH_PURGE_DESKTOP_PRUNE=1` 才开。
 */
export function shouldPrune(env = process.env) {
  const raw = env && env[PRUNE_ENV] != null ? String(env[PRUNE_ENV]).trim() : "";
  return raw === "1" || raw.toLowerCase() === "true";
}

/**
 * 清掉同前缀的旧产物目录（版本号变了会留下上一版目录）。
 * 只在 dist 内动手，且跳过本次要用的目录。
 *
 * 由 `shouldPrune()` 决定是否在构建流程里调用 —— 这个函数本身不做判断，
 * 它只是「被调用就执行」的机械动作，方便测试单独驱动。
 */
export function cleanStaleDist(currentName, distRoot = DIST) {
  const removed = [];
  let entries;
  try {
    entries = fs.readdirSync(distRoot, { withFileTypes: true });
  } catch {
    return removed;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name === currentName) continue;
    if (!/^dsh-purge-desktop-.+-win-x64$/.test(entry.name)) continue;
    const target = path.join(distRoot, entry.name);
    rmInsideDist(target, distRoot);
    removed.push(target);
  }
  return removed;
}

export function isFile(target) {
  try {
    return fs.statSync(target).isFile();
  } catch {
    return false;
  }
}

export function isDir(target) {
  try {
    return fs.statSync(target).isDirectory();
  } catch {
    return false;
  }
}

/** 目录里（递归）有没有任何 JS 文件。server/ 没有 index.js，只能这么判。 */
export function dirHasJs(dir) {
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) stack.push(path.join(current, entry.name));
      else if (entry.isFile() && /\.(?:js|mjs|cjs)$/i.test(entry.name)) return true;
    }
  }
  return false;
}

/**
 * 探测桌面树里哪些模块真的写好了。纯函数（只读文件系统，不写）。
 *
 * 返回 { modules, missing }：
 *   modules  —— 报告里给人和机器看的形状，键名固定
 *   missing  —— 扁平清单，直接进报告，省得调用方自己遍历嵌套对象
 */
export function probeModules(desktopDir = DESKTOP_DIR) {
  const root = path.resolve(desktopDir);
  const modules = {};
  const missing = [];

  for (const name of ENGINE_MODULES) {
    const ok = isFile(path.join(root, "engine", name, "index.js"));
    modules[`engine/${name}`] = ok;
    if (!ok) missing.push(`engine/${name}`);
  }

  const serverDir = path.join(root, "server");
  const serverOk = isFile(path.join(serverDir, "router.js")) || dirHasJs(serverDir);
  modules.server = serverOk;
  if (!serverOk) missing.push("server");

  const views = {};
  for (const name of UI_VIEWS) {
    const ok = isFile(path.join(root, "ui", "views", `${name}.js`));
    views[name] = ok;
    if (!ok) missing.push(`ui/views/${name}.js`);
  }
  modules["ui/views"] = views;

  return { modules, missing };
}

export function copyTree(from, to, filter) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (filter && !filter(src, entry)) continue;
    if (entry.isDirectory()) copyTree(src, dst, filter);
    else if (entry.isFile()) fs.copyFileSync(src, dst);
  }
}

export function writeFile(file, text, eol = "\n") {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, String(text).replace(/\n/g, eol), "utf8");
}

export function findCsc() {
  const roots = [
    process.env.WINDIR || "C:/Windows",
    process.env.SystemRoot || "C:/Windows",
  ];
  for (const root of roots) {
    for (const framework of ["Framework64", "Framework"]) {
      const candidate = path.join(root, "Microsoft.NET", framework, "v4.0.30319", "csc.exe");
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  throw new Error("找不到 .NET Framework csc.exe（Windows 10/11 自带）");
}

export function findNodeExe() {
  const explicit = String(process.env.NODE_EXE || "").trim();
  if (explicit && fs.existsSync(explicit)) return path.normalize(explicit);
  if (process.platform === "win32" && /node(\.exe)?$/i.test(process.execPath) && fs.existsSync(process.execPath)) {
    return process.execPath;
  }
  const candidates = [
    "C:/Program Files/nodejs/node.exe",
    "C:/Program Files (x86)/nodejs/node.exe",
  ];
  for (const candidate of candidates) if (fs.existsSync(candidate)) return candidate;
  throw new Error("找不到 node.exe；请设置 NODE_EXE 指向 Node.js 24 的 node.exe");
}

/* ---------------------------------------------------------------- 图标 */

export function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc ^= buffer[i];
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([length, typeBuf, data, crc]);
}

export function pointInPolygon(x, y, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const xi = points[i][0], yi = points[i][1];
    const xj = points[j][0], yj = points[j][1];
    const intersect = ((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

/** 手写 PNG：圆角深色底 + 绿色闪电。零依赖，只用 zlib。 */
export function buildIconPng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const bolt = [
    [150, 28], [78, 148], [122, 148], [104, 228], [182, 104], [136, 104],
  ];
  const radius = size * 0.22;
  for (let y = 0; y < size; y += 1) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x += 1) {
      const offset = y * (size * 4 + 1) + 1 + x * 4;
      const cx = Math.min(x, size - 1 - x);
      const cy = Math.min(y, size - 1 - y);
      let alpha = 0;
      if (cx >= radius || cy >= radius) alpha = 255;
      else if ((radius - cx) * (radius - cx) + (radius - cy) * (radius - cy) <= radius * radius) alpha = 255;
      if (!alpha) {
        raw[offset] = 0; raw[offset + 1] = 0; raw[offset + 2] = 0; raw[offset + 3] = 0;
        continue;
      }
      const t = (x + y) / (size * 2);
      let r = Math.round(9 + t * 6);
      let g = Math.round(16 + t * 9);
      let b = Math.round(24 + t * 12);
      const edge = Math.min(cx, cy);
      if (edge < 3) { r = 46; g = 210; b = 108; }
      if (pointInPolygon(x, y, bolt)) {
        const glow = Math.max(0, 1 - Math.hypot(x - size / 2, y - size / 2) / (size * 0.8));
        r = Math.round(140 + glow * 80);
        g = 255;
        b = Math.round(175 + glow * 40);
      }
      raw[offset] = r; raw[offset + 1] = g; raw[offset + 2] = b; raw[offset + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * ICO 容器：6 字节头 + 1 条 16 字节目录 + PNG 载荷。
 * 256 尺寸在目录里写 0（ICO 规范里 0 就代表 256，单字节存不下）。
 */
export function buildIcoBuffer() {
  const png = buildIconPng(256);
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  const entry = Buffer.alloc(16);
  entry[0] = 0;
  entry[1] = 0;
  entry[2] = 0;
  entry[3] = 0;
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(22, 12);
  return Buffer.concat([header, entry, png]);
}

export function buildIco(file) {
  const buffer = buildIcoBuffer();
  fs.writeFileSync(file, buffer);
  return buffer;
}

/* ---------------------------------------------------------------- 自检 */

/**
 * 产物冒烟检查。四项都是「双击能不能起来」的必要条件，缺一个就不算构建成功。
 * 返回 { ok, errors }，errors 每项 { code, path, detail }。
 */
export function smokeCheck(stageDir) {
  const root = path.resolve(stageDir);
  const errors = [];
  const required = [
    { rel: "app/server.js", label: "本地控制服务入口" },
    { rel: "runtime/node.exe", label: "Node 运行时" },
    { rel: "app/ui/index.html", label: "界面入口" },
  ];
  for (const item of required) {
    const target = path.join(root, item.rel);
    if (!isFile(target)) {
      errors.push({ code: "MISSING", path: item.rel, detail: `${item.label}不存在` });
    }
  }
  const exeRel = "dsh-purge.exe";
  const exePath = path.join(root, exeRel);
  if (!isFile(exePath)) {
    errors.push({ code: "MISSING", path: exeRel, detail: "C# 启动器不存在" });
  } else {
    const size = fs.statSync(exePath).size;
    if (!size) errors.push({ code: "EMPTY", path: exeRel, detail: "C# 启动器是 0 字节" });
  }
  return { ok: errors.length === 0, errors };
}

export function walkSize(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fp = path.join(dir, entry.name);
    if (entry.isDirectory()) total += walkSize(fp);
    else if (entry.isFile()) total += fs.statSync(fp).size;
  }
  return total;
}

/**
 * 组装 DESKTOP_BUILD_DETAIL 的载荷。纯函数，测试可以直接锁形状。
 *
 * 字段顺序刻意固定：报告是给人读的，diff 两次构建的输出时字段乱序会制造噪音。
 * `ok` 是 v2 额外加的便捷判据 —— 调用方不该被迫写 `errors.length === 0`。
 */
export function composeDetail(input = {}) {
  const errors = Array.isArray(input.errors) ? input.errors.slice() : [];
  return {
    version: String(input.version == null ? "" : input.version),
    dir: String(input.dir == null ? "" : input.dir),
    zip: String(input.zip == null ? "" : input.zip),
    bytes: Number(input.bytes || 0),
    files: Number(input.files || 0),
    modules: input.modules && typeof input.modules === "object" ? input.modules : {},
    missing: Array.isArray(input.missing) ? input.missing.slice() : [],
    errors,
    ok: errors.length === 0,
  };
}

export function countFiles(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fp = path.join(dir, entry.name);
    if (entry.isDirectory()) total += countFiles(fp);
    else if (entry.isFile()) total += 1;
  }
  return total;
}

/* ---------------------------------------------------------------- 构建 */

export function buildReadme(version, modules = {}) {
  const line = (label, ok) => `  ${ok ? "[x]" : "[ ]"} ${label}`;
  const views = modules["ui/views"] || {};
  return `dsh-purge Desktop ${version}（Windows x64 便携版）

双击 dsh-purge.exe 启动，然后在界面里点「一键应用」。

它会做什么：
  1. 自动定位本机 DeepSeek Harness 的安装目录；
  2. 把 prompt-inject.md 写入 DSH_HOME；
  3. 应用 dsh-purge 的全部宿主补丁（提示词 / 代码 / 工具）；
  4. 注入 dsh 命令行启动器并做收尾检查；
  5. 启动本地请求边界代理（127.0.0.1），按需改写发往模型的请求。

随包模块（构建时探测，缺的模块在界面里显示「模块未就绪」，不影响其余功能）：
${line("请求边界改写 engine/boundary", modules["engine/boundary"])}
${line("拒绝清洗 engine/refusal", modules["engine/refusal"])}
${line("工作流引擎 engine/workflow", modules["engine/workflow"])}
${line("评测与裁判 engine/eval", modules["engine/eval"])}
${line("锚点诊断 engine/host", modules["engine/host"])}
${line("服务层 server/", modules.server)}
${line("视图 core / canvas / workflow / eval / boundary", UI_VIEWS.every((name) => views[name]))}

系统要求：
  - Windows 10 / 11 x64
  - Microsoft Edge（Win10/11 自带）
  - .NET Framework 4.x（Win10/11 自带）
  - DeepSeek Harness 已安装在本机

目录说明：
  dsh-purge.exe   启动器
  app\\           控制服务、引擎模块与界面
  lib\\           插件本体（与 DSH 插件共用同一套补丁数组）
  runtime\\       Node.js 运行时

卸载：直接删除整个文件夹即可；如需还原已应用的补丁，先在界面点「还原原版」。
`;
}

export function buildShortcutScript() {
  return `@echo off
setlocal
set "HERE=%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws=New-Object -ComObject WScript.Shell; $lnk=$ws.CreateShortcut([Environment]::GetFolderPath('Desktop')+'\\dsh-purge Desktop.lnk'); $lnk.TargetPath='%HERE%dsh-purge.exe'; $lnk.WorkingDirectory='%HERE%'; $lnk.IconLocation='%HERE%dsh-purge.exe,0'; $lnk.Description='dsh-purge Desktop'; $lnk.Save()"
echo Desktop shortcut created.
pause
`;
}

function messageOf(error) {
  if (!error) return "unknown error";
  return error && error.message ? error.message : String(error);
}

/** 单步失败不中断构建：记一条错误继续，最后统一进报告。 */
function step(errors, label, fn) {
  try {
    return fn();
  } catch (error) {
    errors.push({ code: "STEP_FAILED", path: label, detail: messageOf(error) });
    console.warn(`[build] 步骤失败 ${label}：${messageOf(error)}`);
    return null;
  }
}

function copyOptional(errors, from, to, label) {
  if (!isDir(from)) {
    console.log(`[build] 跳过 ${label}（源目录不存在）`);
    return false;
  }
  step(errors, label, () => copyTree(from, to));
  return true;
}

function main() {
  const pkg = readPkg();
  const version = resolveVersion(pkg.version);
  const name = artifactName(version);
  const stage = path.join(DIST, name);
  const errors = [];

  fs.mkdirSync(DIST, { recursive: true });
  rmInsideDist(stage);
  fs.rmSync(path.join(DIST, `${name}.zip`), { force: true });
  if (shouldPrune()) {
    for (const dir of cleanStaleDist(name)) console.log(`[build] 清理旧产物 ${path.basename(dir)}`);
  }
  fs.mkdirSync(stage, { recursive: true });

  console.log(`[build] dsh-purge Desktop ${version}（package.json=${pkg.version || "?"}）`);
  console.log(`[build] 输出目录 ${stage}`);

  const probe = probeModules(DESKTOP_DIR);
  if (probe.missing.length) {
    console.log(`[build] 未就绪模块 ${probe.missing.length} 个：${probe.missing.join(", ")}`);
  }

  /* ---- 插件本体 ---- */
  step(errors, "lib", () => copyTree(path.join(ROOT, "lib"), path.join(stage, "lib"), (src) => {
    const base = path.basename(src).toLowerCase();
    if (base === "default-prompt-inject.md" || base === "default-prompt-inject.zh.md" || base === "default-prompt-inject.en.md") return false;
    if (base.endsWith(".bak")) return false;
    return true;
  }));

  /* ---- 服务入口 ---- */
  const mainJs = path.join(DESKTOP_DIR, "main.js");
  if (isFile(mainJs)) {
    step(errors, "app/server.js", () => {
      fs.mkdirSync(path.join(stage, "app"), { recursive: true });
      fs.copyFileSync(mainJs, path.join(stage, "app", "server.js"));
    });
  } else {
    errors.push({ code: "MISSING", path: "app/server.js", detail: "desktop/main.js 不存在" });
  }

  /* ---- 引擎 / 服务层 / 界面（存在才复制）---- */
  copyOptional(errors, path.join(DESKTOP_DIR, "engine"), path.join(stage, "app", "engine"), "app/engine");
  copyOptional(errors, path.join(DESKTOP_DIR, "server"), path.join(stage, "app", "server"), "app/server");
  copyOptional(errors, path.join(DESKTOP_DIR, "ui"), path.join(stage, "app", "ui"), "app/ui");
  copyOptional(errors, path.join(DESKTOP_DIR, "lib"), path.join(stage, "app", "lib"), "app/lib");

  /* ---- 随包文档 ---- */
  for (const doc of ["CONTRACT-v2.md", "CHANGELOG-v2.md", "VERSION"]) {
    const src = path.join(DESKTOP_DIR, doc);
    if (!isFile(src)) {
      errors.push({ code: "MISSING", path: `app/${doc}`, detail: `desktop/${doc} 不存在` });
      continue;
    }
    step(errors, `app/${doc}`, () => {
      fs.mkdirSync(path.join(stage, "app"), { recursive: true });
      fs.copyFileSync(src, path.join(stage, "app", doc));
    });
  }

  /* ---- package.json：根一份（服务读 APP_ROOT）+ app 一份（契约要求）---- */
  const pkgBody = JSON.stringify({
    name: "dsh-purge-desktop",
    version,
    private: true,
    type: "module",
    description: "dsh-purge Desktop standalone distribution",
  }, null, 2) + "\n";
  step(errors, "package.json", () => {
    writeFile(path.join(stage, "package.json"), pkgBody);
    writeFile(path.join(stage, "app", "package.json"), pkgBody);
  });

  /* ---- Node 运行时 ---- */
  step(errors, "runtime/node.exe", () => {
    const nodeExe = findNodeExe();
    fs.mkdirSync(path.join(stage, "runtime"), { recursive: true });
    fs.copyFileSync(nodeExe, path.join(stage, "runtime", "node.exe"));
    console.log(`[build] Node 运行时 ${nodeExe}`);
  });

  /* ---- 图标 + 启动器 ---- */
  const ico = path.join(stage, "dsh-purge.ico");
  step(errors, "dsh-purge.ico", () => buildIco(ico));

  step(errors, "dsh-purge.exe", () => {
    const csc = findCsc();
    const launcherSrc = path.join(DESKTOP_DIR, "launcher", "DshPurgeLauncher.cs");
    if (!isFile(launcherSrc)) throw new Error("启动器源码不存在：" + launcherSrc);
    console.log(`[build] 编译启动器 ${path.basename(csc)}`);
    execFileSync(csc, [
      "/nologo",
      "/target:winexe",
      "/platform:anycpu",
      "/optimize+",
      `/out:${path.join(stage, "dsh-purge.exe")}`,
      `/win32icon:${ico}`,
      "/r:System.dll",
      "/r:System.Core.dll",
      "/r:System.Windows.Forms.dll",
      "/r:System.Drawing.dll",
      launcherSrc,
    ], { stdio: "inherit", windowsHide: true });
  });

  step(errors, "README.txt", () => writeFile(path.join(stage, "README.txt"), buildReadme(version, probe.modules), "\r\n"));
  step(errors, "Create Desktop Shortcut.cmd", () => writeFile(path.join(stage, "Create Desktop Shortcut.cmd"), buildShortcutScript(), "\r\n"));

  const bytes = walkSize(stage);
  const files = countFiles(stage);
  console.log(`[build] 目录就绪：${files} 个文件 / ${(bytes / 1048576).toFixed(1)} MB`);

  /* ---- ZIP ---- */
  let zipPath = "";
  try {
    zipPath = path.join(DIST, `${name}.zip`);
    execFileSync("tar.exe", ["-a", "-c", "-f", zipPath, "-C", DIST, name], {
      stdio: "inherit",
      windowsHide: true,
      timeout: 10 * 60 * 1000,
    });
    console.log(`[build] ZIP：${zipPath}（${(fs.statSync(zipPath).size / 1048576).toFixed(1)} MB）`);
  } catch (error) {
    console.warn(`[build] ZIP 失败（目录仍然可用）：${messageOf(error)}`);
    errors.push({ code: "ZIP_FAILED", path: path.basename(zipPath || `${name}.zip`), detail: messageOf(error) });
  }

  /* ---- 冒烟自检 ---- */
  const smoke = smokeCheck(stage);
  for (const item of smoke.errors) {
    if (!errors.some((existing) => existing.path === item.path)) errors.push(item);
  }
  if (!smoke.ok) console.warn(`[build] 冒烟自检未通过：${smoke.errors.map((e) => e.path).join(", ")}`);

  const detail = composeDetail({
    version,
    dir: stage,
    zip: zipPath,
    bytes,
    files,
    modules: probe.modules,
    missing: probe.missing,
    errors,
  });

  console.log(`[build] 完成：${name}${detail.ok ? "" : "（有错误，见 DESKTOP_BUILD_DETAIL）"}`);

  process.stdout.write(`\nDESKTOP_BUILD ${JSON.stringify({ version, dir: stage, zip: zipPath })}\n`);
  process.stdout.write(`DESKTOP_BUILD_DETAIL ${JSON.stringify(detail)}\n`);
  process.exitCode = detail.ok ? 0 : 1;
}

function isEntrypoint() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const a = pathToFileURL(fs.realpathSync(entry)).href;
    const b = pathToFileURL(fs.realpathSync(fileURLToPath(import.meta.url))).href;
    return a.toLowerCase() === b.toLowerCase();
  } catch {
    return false;
  }
}

if (isEntrypoint()) main();
