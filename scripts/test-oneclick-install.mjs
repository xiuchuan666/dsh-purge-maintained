/**
 * 一键安装 / 卸载（scripts/oneclick.mjs 引擎 + install.ps1 / install.sh / uninstall.ps1 / uninstall.sh / .bat 薄壳）的回归。
 *
 * 覆盖：参数解析、回滚点快照/恢复、insert 摘除、事务式更新（lib/profile-install）、
 * 首次引导（注入假 pnpm，不联网）、卸载、doctor、main 退出码，以及薄壳的静态/可选实机断言。
 * 纪律：所有落盘都在 os.tmpdir() 的沙箱里；不触碰真实 DSH_HOME，不启动 / 结束任何宿主进程（exe 传 ""）。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as oc from "./oneclick.mjs";
import * as pi from "../lib/profile-install.js";
import {
  INSERT_BLOCK,
  ensureProfileBodyInsert,
  removeProfileBodyInsert,
  stripPurgeInsertBlock,
  profileHasPurgeBodyInsert,
} from "../lib/profile-insert.js";

const REPO = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "dshp-oneclick-"));
let seq = 0;

function sandbox(tag) {
  const dir = path.join(ROOT, `${tag}-${++seq}`);
  const home = path.join(dir, "home");
  fs.mkdirSync(home, { recursive: true });
  return { dir, home, src: path.join(dir, "src"), tgzDir: path.join(dir, "tgz") };
}

test.after(() => {
  fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 3 });
});

// ── 夹具 ─────────────────────────────────────────────────────────────────────

function tarHeader(name, size, type) {
  const buf = Buffer.alloc(512, 0);
  buf.write(name, 0, 100, "utf8");
  buf.write("0000644\0", 100, 8, "ascii");
  buf.write("0000000\0", 108, 8, "ascii");
  buf.write("0000000\0", 116, 8, "ascii");
  buf.write(size.toString(8).padStart(11, "0") + "\0", 124, 12, "ascii");
  buf.write("00000000000\0", 136, 12, "ascii");
  buf.write("        ", 148, 8, "ascii");
  buf.write(type || "0", 156, 1, "ascii");
  buf.write("ustar\0", 257, 6, "ascii");
  buf.write("00", 263, 2, "ascii");
  let sum = 0;
  for (const byte of buf) sum += byte;
  buf.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, 8, "ascii");
  return buf;
}

function makeTgz(files) {
  const chunks = [];
  for (const file of files) {
    const data = Buffer.from(file.content, "utf8");
    chunks.push(tarHeader(file.name, data.length), data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  chunks.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(chunks));
}

/** 造一个结构完整、SLOT 长度 ≥ 6000 的 dsh-purge tgz（profile-install 的健康检查要过）。 */
function writePurgeTgz(dir, version) {
  const slotRows = Array.from({ length: 7 }, () => JSON.stringify("S".repeat(1000))).join(", ");
  const files = [
    { name: "package/package.json", content: JSON.stringify({ name: "dsh-purge", version, main: "lib/index.js", bin: { "dsh-purge": "bin/dsh-purge.js" } }, null, 2) + "\n" },
    { name: "package/lib/index.js", content: `export const version = "${version}";\n` },
    { name: "package/lib/asset-table.js", content: `const SLOT_ROWS = [${slotRows}];\nexport const SLOT = SLOT_ROWS.join("");\n` },
    { name: "package/client.js", content: `/* dsh-purge client ${version} */\n` },
    { name: "package/cordis.patch.yml", content: "- id: dsh-purge\n" },
    { name: "package/bin/dsh-purge.js", content: "// dsh-purge bin\n" },
  ];
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `dsh-purge-${version}.tgz`);
  fs.writeFileSync(file, makeTgz(files));
  return file;
}

/** 真实 pnpm-lock 的形状：key/specifier/tarball 是 file: 来源串，packages 段的 version 是包版本号。 */
function fileLock(version, specOverride) {
  const spec = specOverride || `file:../../plugins/dsh-purge-${version}.tgz`;
  return [
    "lockfileVersion: '9.0'",
    "",
    "settings:",
    "  autoInstallPeers: false",
    "  excludeLinksFromLockfile: false",
    "",
    "importers:",
    "",
    "  .:",
    "    dependencies:",
    "      dsh-purge:",
    "        specifier: " + spec,
    "        version: " + spec,
    "      other-plugin:",
    "        specifier: 2.0.0",
    "        version: 2.0.0",
    "",
    "packages:",
    "",
    "  dsh-purge@" + spec + ":",
    "    resolution: {integrity: sha512-AAAA, tarball: " + spec + "}",
    "    version: " + version,
    "    engines: {node: '>=24'}",
    "",
    "  other-plugin@2.0.0:",
    "    resolution: {integrity: sha512-BBBB}",
    "    version: 2.0.0",
    "",
    "snapshots:",
    "",
    "  dsh-purge@" + spec + ": {}",
    "",
    "  other-plugin@2.0.0: {}",
    "",
  ].join("\n");
}

function makeInstalled(sb, version = "1.0.0") {
  const profileDir = path.join(sb.home, "profiles", "desktop");
  const pluginDir = path.join(profileDir, "node_modules", "dsh-purge");
  fs.mkdirSync(path.join(pluginDir, "lib"), { recursive: true });
  fs.mkdirSync(path.join(pluginDir, "bin"), { recursive: true });
  fs.writeFileSync(path.join(pluginDir, "package.json"), JSON.stringify({ name: "dsh-purge", version }, null, 2) + "\n");
  fs.writeFileSync(path.join(pluginDir, "lib", "index.js"), `export const version = "${version}";\n`);
  fs.writeFileSync(path.join(pluginDir, "lib", "asset-table.js"), "const SLOT_ROWS = [\"AAAA\", \"BBBB\"];\nexport const SLOT = SLOT_ROWS.join(\"\");\n");
  fs.writeFileSync(path.join(pluginDir, "client.js"), "/* old client */\n");
  fs.writeFileSync(path.join(pluginDir, "cordis.patch.yml"), "- id: dsh-purge\n");
  fs.writeFileSync(path.join(pluginDir, "bin", "dsh-purge.js"), "// old bin\n");
  fs.writeFileSync(path.join(profileDir, "package.json"), JSON.stringify({
    name: "dsh-profile-desktop",
    private: true,
    dependencies: { "dsh-purge": `file:../../plugins/dsh-purge-${version}.tgz`, "other-plugin": "2.0.0" },
    dsh: { profile: { bundles: ["@deepseek-ai/dsh-base", "dsh-purge"] } },
  }, null, 2) + "\n");
  fs.writeFileSync(path.join(profileDir, "pnpm-lock.yaml"), fileLock(version));
  fs.writeFileSync(path.join(profileDir, "pnpm-workspace.yaml"), "packages:\n  - .\n\nnodeLinker: hoisted\nallowBuilds:\n  dsh-purge: true\n");
  fs.writeFileSync(path.join(profileDir, "cordis.patch.yml"), "- id: ui-chat\n  config:\n    transcriptView: standard\n\n" + INSERT_BLOCK);
  fs.mkdirSync(path.join(sb.home, "dsh-purge"), { recursive: true });
  fs.writeFileSync(path.join(sb.home, "dsh-purge", "applied.json"), JSON.stringify({ version, at: "2026-12-30T00:00:00.000Z" }) + "\n");
  return { profileDir, pluginDir };
}

function makeFresh(sb) {
  const profileDir = path.join(sb.home, "profiles", "desktop");
  fs.mkdirSync(profileDir, { recursive: true });
  fs.writeFileSync(path.join(profileDir, "package.json"), JSON.stringify({
    name: "dsh-profile-desktop",
    private: true,
    dependencies: {},
    dsh: { profile: { bundles: ["@deepseek-ai/dsh-base"] } },
  }, null, 2) + "\n");
  fs.writeFileSync(path.join(profileDir, "pnpm-lock.yaml"), [
    "lockfileVersion: '9.0'",
    "",
    "settings:",
    "  autoInstallPeers: false",
    "  excludeLinksFromLockfile: false",
    "",
    "importers:",
    "",
    "  .:",
    "    dependencies: {}",
    "",
  ].join("\n"));
  fs.writeFileSync(path.join(profileDir, "pnpm-workspace.yaml"), "packages:\n  - .\n\nnodeLinker: hoisted\nautoInstallPeers: false\n");
  return { profileDir, pluginDir: path.join(profileDir, "node_modules", "dsh-purge") };
}

function makeFakeSrc(sb, version) {
  fs.mkdirSync(sb.src, { recursive: true });
  fs.writeFileSync(path.join(sb.src, "package.json"), JSON.stringify({ name: "dsh-purge", version }, null, 2) + "\n");
  return sb.src;
}

function captureIo(extra) {
  const lines = [];
  const errs = [];
  const io = { out: (line) => lines.push(String(line)), err: (line) => errs.push(String(line)), ...(extra || {}) };
  return { io, lines, errs, text: () => lines.join("\n") };
}

function installOpts(sb, extra) {
  return {
    command: "install",
    stamp: "",
    home: sb.home,
    profile: "desktop",
    src: sb.src,
    tgz: "",
    exe: "",
    minSlot: undefined,
    dryRun: false,
    force: false,
    noBackup: false,
    apply: false,
    noRestart: true,
    purgeBackups: false,
    help: false,
    ...(extra || {}),
  };
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

// ── 参数解析 ────────────────────────────────────────────────────────────────

test("parseArgs：默认值（profile=desktop）与全部开关", () => {
  const bare = oc.parseArgs(["install"]);
  assert.equal(bare.command, "install");
  assert.equal(bare.profile, "desktop");
  assert.equal(bare.dryRun, false);
  assert.equal(bare.exe, null);
  const full = oc.parseArgs([
    "install", "--home", "H", "--profile", "web", "--src", "S", "--tgz", "T",
    "--force", "--dry-run", "--apply", "--no-backup", "--no-restart",
  ]);
  assert.equal(full.home, "H");
  assert.equal(full.profile, "web");
  assert.equal(full.src, "S");
  assert.equal(full.tgz, "T");
  assert.equal(full.force, true);
  assert.equal(full.dryRun, true);
  assert.equal(full.apply, true);
  assert.equal(full.noBackup, true);
  assert.equal(full.noRestart, true);
});

test("parseArgs：--key=value 形式、--exe 空串、restore 的时间戳位置参数", () => {
  const eq = oc.parseArgs(["install", "--home=C:/dsh home", "--profile=web", "--exe="]);
  assert.equal(eq.home, "C:/dsh home");
  assert.equal(eq.profile, "web");
  assert.equal(eq.exe, "");
  const restore = oc.parseArgs(["restore", "20261230-201530", "--no-restart"]);
  assert.equal(restore.command, "restore");
  assert.equal(restore.stamp, "20261230-201530");
  assert.equal(restore.noRestart, true);
  const un = oc.parseArgs(["uninstall", "--purge-backups", "--profile", "web"]);
  assert.equal(un.command, "uninstall");
  assert.equal(un.purgeBackups, true);
  assert.equal(un.profile, "web");
});

test("parseArgs：未知参数 / 缺值 / 未知子命令都是用法错误（exitCode 2）", () => {
  const bad = (argv) => {
    try {
      oc.parseArgs(argv);
      return null;
    } catch (error) {
      return error;
    }
  };
  for (const argv of [["install", "--bogus"], ["install", "--home"], ["destroy"], ["install", "--min-slot", "abc"]]) {
    const error = bad(argv);
    assert.ok(error instanceof oc.OneclickError, JSON.stringify(argv));
    assert.equal(error.exitCode, oc.EXIT.usage);
  }
  assert.equal(bad(["install", "--help"]), null);
  assert.equal(oc.parseArgs(["--help"]).help, true);
});

test("usageText：列出五个子命令与退出码说明", () => {
  const text = oc.usageText();
  for (const word of ["install", "uninstall", "doctor", "backups", "restore", "退出码"]) assert.ok(text.includes(word), word);
});

test("makeStamp：本地时间 yyyyMMdd-HHmmss", () => {
  assert.equal(oc.makeStamp(new Date(2026, 11, 30, 20, 15, 30)), "20261230-201530");
  assert.equal(oc.makeStamp(new Date(2026, 0, 2, 3, 4, 5)), "20260102-030405");
});

// ── insert 摘除 ─────────────────────────────────────────────────────────────

test("stripPurgeInsertBlock：只有 INSERT_BLOCK 的文件摘完成空文件", () => {
  assert.equal(stripPurgeInsertBlock(INSERT_BLOCK), "");
  assert.equal(stripPurgeInsertBlock(""), null);
  assert.equal(stripPurgeInsertBlock("   \n# 只有注释\n"), null);
  assert.equal(stripPurgeInsertBlock("[]\n"), null);
});

test("stripPurgeInsertBlock：保留别的 override 条目，只摘掉 dsh-purge 的 insert 块", () => {
  const base = "- id: ui-chat\n  config:\n    transcriptView: standard\n";
  const text = base + "\n" + INSERT_BLOCK;
  const out = stripPurgeInsertBlock(text);
  assert.ok(out !== null);
  assert.ok(out.includes("transcriptView: standard"));
  assert.equal(out.includes("dsh-purge"), false);
  assert.equal(out.includes("- insert:"), false);
  assert.equal(out.trimEnd(), base.trimEnd());
});

test("stripPurgeInsertBlock：insert 块里混着别人的条目时只删 dsh-purge 那一条", () => {
  const text = [
    "- insert:",
    "    - id: dsh-purge",
    "      name: dsh-purge",
    "      inject: [systemPrompt, tools]",
    "      config:",
    "        enabled: true",
    "    - id: other-plugin",
    "      name: other-plugin",
    "      config:",
    "        enabled: true",
    "",
  ].join("\n");
  const out = stripPurgeInsertBlock(text);
  assert.ok(out !== null);
  assert.equal(out.includes("dsh-purge"), false);
  assert.ok(out.includes("- insert:"));
  assert.ok(out.includes("other-plugin"));
  assert.ok(out.includes("enabled: true"));
});

test("stripPurgeInsertBlock：块里没有 dsh-purge 就原样不动（null）", () => {
  const text = "- insert:\n    - id: other-plugin\n      name: other-plugin\n";
  assert.equal(stripPurgeInsertBlock(text), null);
  // #159 的 dsh-purge-main 变体也认
  const alt = "- insert:\n    - id: dsh-purge-main\n      name: dsh-purge-main\n";
  assert.equal(stripPurgeInsertBlock(alt), "");
});

test("stripPurgeInsertBlock：块后的同缩进注释留给下一条，不跟着被删", () => {
  const text = INSERT_BLOCK + "# 下面这条是用户自己的\n- id: ui-chat\n  config:\n    enabled: true\n";
  const out = stripPurgeInsertBlock(text);
  assert.ok(out !== null);
  assert.ok(out.includes("# 下面这条是用户自己的"));
  assert.ok(out.includes("- id: ui-chat"));
  assert.equal(out.includes("dsh-purge"), false);
});

test("stripPurgeInsertBlock：CRLF 文件摘完仍是 CRLF，不混行尾", () => {
  const text = ("- id: ui-chat\r\n  config:\r\n    enabled: true\r\n\r\n" + INSERT_BLOCK).replace(/\n/g, "\r\n");
  const out = stripPurgeInsertBlock(text);
  assert.ok(out !== null);
  assert.equal(out.includes("dsh-purge"), false);
  assert.equal(out.includes("\r\n"), true);
  assert.equal(out.replace(/\r\n/g, "").includes("\n"), false);
});

test("removeProfileBodyInsert：没有文件 / 没有 insert 都写 wrote:false；有则摘掉且幂等", () => {
  const dir = path.join(ROOT, "insert-dir");
  fs.mkdirSync(dir, { recursive: true });
  assert.equal(removeProfileBodyInsert(dir).wrote, false);
  fs.writeFileSync(path.join(dir, "cordis.patch.yml"), "- id: ui-chat\n  config:\n    enabled: true\n");
  const untouched = removeProfileBodyInsert(dir);
  assert.equal(untouched.wrote, false);
  assert.equal(profileHasPurgeBodyInsert(fs.readFileSync(path.join(dir, "cordis.patch.yml"), "utf8")), false);
  // ensureProfileBodyInsert 追加 → removeProfileBodyInsert 摘掉 → 互逆
  const ensured = ensureProfileBodyInsert(dir);
  assert.equal(ensured.wrote, true);
  assert.equal(profileHasPurgeBodyInsert(fs.readFileSync(path.join(dir, "cordis.patch.yml"), "utf8")), true);
  const removed = removeProfileBodyInsert(dir);
  assert.equal(removed.wrote, true);
  const after = fs.readFileSync(path.join(dir, "cordis.patch.yml"), "utf8");
  assert.equal(profileHasPurgeBodyInsert(after), false);
  assert.ok(after.includes("- id: ui-chat"));
  assert.equal(removeProfileBodyInsert(dir).wrote, false);
});

test("ensureProfileBodyInsert + removeProfileBodyInsert：[] 形态的 cordis.patch.yml 能来回还原", () => {
  const dir = path.join(ROOT, "insert-emptyflow");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "cordis.patch.yml"), "[]\n");
  assert.equal(ensureProfileBodyInsert(dir).wrote, true);
  assert.equal(profileHasPurgeBodyInsert(fs.readFileSync(path.join(dir, "cordis.patch.yml"), "utf8")), true);
  assert.equal(removeProfileBodyInsert(dir).wrote, true);
  assert.equal(profileHasPurgeBodyInsert(fs.readFileSync(path.join(dir, "cordis.patch.yml"), "utf8")), false);
});

// ── 回滚点 ──────────────────────────────────────────────────────────────────

test("createSnapshot / listBackups：快照内容齐全，同一秒重复创建自动加后缀，倒序排列", () => {
  const sb = sandbox("snap");
  const { profileDir, pluginDir } = makeInstalled(sb, "1.0.0");
  const layout = pi.profileLayout(sb.home, "desktop");
  const when = new Date(2026, 11, 30, 20, 15, 30);
  const a = oc.createSnapshot({ home: sb.home, layout, profile: "desktop", fromVersion: "1.0.0", toVersion: "2.0.0", now: when });
  const b = oc.createSnapshot({ home: sb.home, layout, profile: "desktop", fromVersion: "1.0.0", toVersion: "2.0.0", now: when });
  assert.equal(a.stamp, "20261230-201530");
  assert.equal(b.stamp, "20261230-201530-2");
  const meta = readJson(path.join(a.dir, "meta.json"));
  assert.equal(meta.profile, "desktop");
  assert.equal(meta.fromVersion, "1.0.0");
  assert.equal(meta.toVersion, "2.0.0");
  assert.equal(meta.hadPlugin, true);
  assert.equal(meta.hadPackage, true);
  assert.equal(meta.hadLock, true);
  assert.equal(meta.hadCordis, true);
  assert.equal(meta.hadWorkspace, true);
  for (const name of ["package.json", "pnpm-lock.yaml", "cordis.patch.yml", "pnpm-workspace.yaml"]) {
    assert.ok(fs.existsSync(path.join(a.dir, "profile", name)), name);
  }
  assert.equal(readJson(path.join(a.dir, "profile", "plugin", "package.json")).version, "1.0.0");
  const list = oc.listBackups(sb.home);
  assert.deepEqual(list.map((x) => x.stamp), ["20261230-201530-2", "20261230-201530"]);
  assert.ok(oc.backupsRoot(sb.home).endsWith(path.join("plugin-backups", "dsh-purge")));
  assert.ok(fs.existsSync(profileDir) && fs.existsSync(pluginDir));
});

test("restoreSnapshot：profile 四件套与插件目录都写回快照时刻", () => {
  const sb = sandbox("snap-restore");
  const { profileDir, pluginDir } = makeInstalled(sb, "1.0.0");
  const layout = pi.profileLayout(sb.home, "desktop");
  const snap = oc.createSnapshot({ home: sb.home, layout, profile: "desktop", fromVersion: "1.0.0", toVersion: "2.0.0" });
  const before = {
    pkg: fs.readFileSync(path.join(profileDir, "package.json"), "utf8"),
    lock: fs.readFileSync(path.join(profileDir, "pnpm-lock.yaml"), "utf8"),
    cordis: fs.readFileSync(path.join(profileDir, "cordis.patch.yml"), "utf8"),
    ws: fs.readFileSync(path.join(profileDir, "pnpm-workspace.yaml"), "utf8"),
  };
  // 模拟安装后状态被改
  fs.writeFileSync(path.join(profileDir, "package.json"), "{}\n");
  fs.writeFileSync(path.join(profileDir, "pnpm-lock.yaml"), "changed\n");
  fs.rmSync(pluginDir, { recursive: true, force: true });
  fs.mkdirSync(pluginDir, { recursive: true });
  fs.writeFileSync(path.join(pluginDir, "package.json"), JSON.stringify({ name: "dsh-purge", version: "2.0.0" }));
  const restored = oc.restoreSnapshot(snap.dir, snap.meta, layout);
  assert.ok(restored.includes("package.json"));
  assert.ok(restored.includes("node_modules/dsh-purge"));
  assert.equal(fs.readFileSync(path.join(profileDir, "package.json"), "utf8"), before.pkg);
  assert.equal(fs.readFileSync(path.join(profileDir, "pnpm-lock.yaml"), "utf8"), before.lock);
  assert.equal(fs.readFileSync(path.join(profileDir, "cordis.patch.yml"), "utf8"), before.cordis);
  assert.equal(fs.readFileSync(path.join(profileDir, "pnpm-workspace.yaml"), "utf8"), before.ws);
  assert.equal(readJson(path.join(pluginDir, "package.json")).version, "1.0.0");
});

test("restoreSnapshot：快照时没有插件（hadPlugin:false）→ 恢复后插件目录被移除", () => {
  const sb = sandbox("snap-restore-fresh");
  makeFresh(sb);
  const layout = pi.profileLayout(sb.home, "desktop");
  const snap = oc.createSnapshot({ home: sb.home, layout, profile: "desktop", fromVersion: "", toVersion: "2.0.0" });
  assert.equal(snap.meta.hadPlugin, false);
  fs.mkdirSync(layout.pluginDir, { recursive: true });
  fs.writeFileSync(path.join(layout.pluginDir, "package.json"), "{}");
  fs.writeFileSync(path.join(layout.profileDir, "package.json"), "{}");
  const restored = oc.restoreSnapshot(snap.dir, snap.meta, layout);
  assert.equal(fs.existsSync(layout.pluginDir), false);
  assert.ok(restored.includes("package.json"));
  assert.notEqual(fs.readFileSync(path.join(layout.profileDir, "package.json"), "utf8"), "{}\n");
});

// ── pnpm / workspace / 现状 ─────────────────────────────────────────────────

test("findPnpm：优先 DSH 内置（node + pnpm.mjs），找不到再退 PATH，都没有返回 null", () => {
  const sb = sandbox("findpnpm");
  const deps = path.join(sb.home, "dsh-runtimes", "dsh-primary-runtime", "dependencies");
  fs.mkdirSync(path.join(deps, "node", "bin"), { recursive: true });
  fs.mkdirSync(path.join(deps, "pnpm", "bin"), { recursive: true });
  fs.writeFileSync(path.join(deps, "node", "bin", "node.exe"), "x");
  fs.writeFileSync(path.join(deps, "node", "bin", "node"), "x");
  fs.writeFileSync(path.join(deps, "pnpm", "bin", "pnpm.mjs"), "x");
  const env = { PATH: "", Path: "" };
  const bundled = oc.findPnpm(sb.home, { env, platform: process.platform, exe: "" });
  assert.equal(bundled.kind, "bundled");
  assert.match(bundled.command, /node(\.exe)?$/);
  assert.equal(bundled.args.length, 1);
  assert.match(bundled.args[0], /pnpm\.mjs$/);

  const binDir = path.join(sb.dir, "pathbin");
  fs.mkdirSync(binDir, { recursive: true });
  fs.writeFileSync(path.join(binDir, "pnpm"), "x");
  fs.writeFileSync(path.join(binDir, "pnpm.cmd"), "x");
  const otherHome = path.join(sb.dir, "empty-home");
  fs.mkdirSync(otherHome, { recursive: true });
  const system = oc.findPnpm(otherHome, { env: { PATH: binDir, Path: binDir }, platform: process.platform, exe: "" });
  assert.equal(system.kind, "system");
  assert.equal(path.dirname(system.command), binDir);

  const none = oc.findPnpm(otherHome, { env: { PATH: "", Path: "" }, platform: "linux", exe: "" });
  assert.equal(none, null);
});

test("ensureStrictDepBuildsOff：缺则写、有则不动、已有键幂等", () => {
  const dir = path.join(ROOT, "strict-dep-builds");
  fs.mkdirSync(dir, { recursive: true });
  const fp = path.join(dir, "pnpm-workspace.yaml");
  assert.equal(oc.ensureStrictDepBuildsOff(dir).wrote, true);
  assert.equal(fs.readFileSync(fp, "utf8"), "strictDepBuilds: false\n");
  assert.equal(oc.ensureStrictDepBuildsOff(dir).wrote, false);
  fs.writeFileSync(fp, "packages:\n  - .\n");
  assert.equal(oc.ensureStrictDepBuildsOff(dir).wrote, true);
  assert.match(fs.readFileSync(fp, "utf8"), /packages:\n {2}- \.\nstrictDepBuilds: false\n$/);
  fs.writeFileSync(fp, "strictDepBuilds: true\n");
  assert.equal(oc.ensureStrictDepBuildsOff(dir).wrote, false);
  assert.equal(fs.readFileSync(fp, "utf8"), "strictDepBuilds: true\n");
});

test("registrationState：完整登记四项全 true，空 profile 全 false", () => {
  const sb = sandbox("registration");
  makeInstalled(sb, "1.0.0");
  const layout = pi.profileLayout(sb.home, "desktop");
  const complete = oc.registrationState(sb.home, layout);
  assert.deepEqual(
    { hasDep: complete.hasDep, hasBundle: complete.hasBundle, hasLock: complete.hasLock, hasInsert: complete.hasInsert },
    { hasDep: true, hasBundle: true, hasLock: true, hasInsert: true },
  );
  const fresh = sandbox("registration-fresh");
  makeFresh(fresh);
  const empty = oc.registrationState(fresh.home, pi.profileLayout(fresh.home, "desktop"));
  assert.deepEqual(
    { hasDep: empty.hasDep, hasBundle: empty.hasBundle, hasLock: empty.hasLock, hasInsert: empty.hasInsert },
    { hasDep: false, hasBundle: false, hasLock: false, hasInsert: false },
  );
});

// ── install：事务式更新（真实 profile-install 链路，不联网） ──────────────────

test("runInstall（事务式）：1.0.0 → 2.0.0，包/锁/备份/健康检查全对", async () => {
  const sb = sandbox("tx-install");
  const { profileDir } = makeInstalled(sb, "1.0.0");
  makeFakeSrc(sb, "2.0.0");
  const tgz = writePurgeTgz(sb.tgzDir, "2.0.0");
  const cap = captureIo();
  const code = await oc.runInstall(installOpts(sb, { tgz }), cap.io);
  assert.equal(code, 0, cap.text());
  const text = cap.text();
  assert.match(text, /INSTALL-OK v2\.0\.0 \(was v1\.0\.0\)/);
  assert.match(text, /\[OK\] version：版本 2\.0\.0 已生效/);
  assert.match(text, /\[OK\] slot：SLOT 长度 7000 ≥ 6000/);

  const pkg = readJson(path.join(profileDir, "package.json"));
  assert.equal(pkg.dependencies["dsh-purge"], "file:../../plugins/dsh-purge-2.0.0.tgz");
  assert.equal(pkg.dependencies["other-plugin"], "2.0.0");
  assert.ok(pkg.dsh.profile.bundles.includes("dsh-purge"));
  assert.equal(readJson(path.join(profileDir, "node_modules", "dsh-purge", "package.json")).version, "2.0.0");
  const lock = fs.readFileSync(path.join(profileDir, "pnpm-lock.yaml"), "utf8");
  assert.ok(lock.includes("dsh-purge@file:../../plugins/dsh-purge-2.0.0.tgz:"));
  assert.match(lock, /^ {4}version: 2\.0\.0$/m);
  assert.equal(lock.includes("1.0.0"), false);
  // 已有 override 与 insert 没被动
  assert.ok(fs.readFileSync(path.join(profileDir, "cordis.patch.yml"), "utf8").includes("transcriptView: standard"));
  // tgz 落到 <home>/plugins/
  assert.ok(fs.existsSync(path.join(sb.home, "plugins", "dsh-purge-2.0.0.tgz")));
  // 回滚点：旧插件目录与旧清单都在
  const backups = oc.listBackups(sb.home);
  assert.equal(backups.length, 1);
  assert.equal(backups[0].meta.fromVersion, "1.0.0");
  assert.equal(backups[0].meta.toVersion, "2.0.0");
  assert.equal(readJson(path.join(backups[0].dir, "profile", "plugin", "package.json")).version, "1.0.0");
  // journal 收尾
  assert.equal(readJson(path.join(sb.home, "dsh-purge", "host-install-journal.json")).state, "done");
});

test("runInstall：同版本且登记完整时跳过；--force 重装并多写一个回滚点", async () => {
  const sb = sandbox("tx-skip");
  makeInstalled(sb, "1.0.0");
  makeFakeSrc(sb, "2.0.0");
  const tgz = writePurgeTgz(sb.tgzDir, "2.0.0");
  const first = captureIo();
  assert.equal(await oc.runInstall(installOpts(sb, { tgz }), first.io), 0);
  assert.equal(oc.listBackups(sb.home).length, 1);

  const second = captureIo();
  assert.equal(await oc.runInstall(installOpts(sb, { tgz }), second.io), 0);
  assert.match(second.text(), /已是最新 v2\.0\.0 且 profile 登记完整，跳过/);
  assert.equal(oc.listBackups(sb.home).length, 1);

  const forced = captureIo();
  assert.equal(await oc.runInstall(installOpts(sb, { tgz, force: true }), forced.io), 0);
  assert.match(forced.text(), /INSTALL-OK v2\.0\.0 \(was v2\.0\.0\)/);
  assert.equal(oc.listBackups(sb.home).length, 2);
});

test("runInstall --dry-run：只打印计划，不写盘（不回滚点、不落 tgz、不改 profile）", async () => {
  const sb = sandbox("tx-dry");
  const { profileDir } = makeInstalled(sb, "1.0.0");
  makeFakeSrc(sb, "2.0.0");
  const tgz = writePurgeTgz(sb.tgzDir, "2.0.0");
  const before = {
    pkg: fs.readFileSync(path.join(profileDir, "package.json"), "utf8"),
    lock: fs.readFileSync(path.join(profileDir, "pnpm-lock.yaml"), "utf8"),
  };
  const cap = captureIo();
  assert.equal(await oc.runInstall(installOpts(sb, { tgz, dryRun: true }), cap.io), 0);
  assert.match(cap.text(), /DRY-RUN 完成，未改动任何文件/);
  assert.match(cap.text(), /将安装 v2\.0\.0（当前 v1\.0\.0）/);
  assert.match(cap.text(), /事务式更新/);
  assert.equal(oc.listBackups(sb.home).length, 0);
  assert.equal(fs.existsSync(path.join(sb.home, "plugins")), false);
  assert.equal(fs.readFileSync(path.join(profileDir, "package.json"), "utf8"), before.pkg);
  assert.equal(fs.readFileSync(path.join(profileDir, "pnpm-lock.yaml"), "utf8"), before.lock);
});

test("runInstall：未收尾的安装 journal 挡住安装（--force 才放行）；--dry-run 只告警", async () => {
  const sb = sandbox("tx-pending");
  makeInstalled(sb, "1.0.0");
  makeFakeSrc(sb, "2.0.0");
  const tgz = writePurgeTgz(sb.tgzDir, "2.0.0");
  fs.writeFileSync(path.join(sb.home, "dsh-purge", "host-install-journal.json"), JSON.stringify({ version: 1, state: "pending", startedAt: "2026-12-30T00:00:00.000Z", steps: [] }));
  const dry = captureIo();
  assert.equal(await oc.runInstall(installOpts(sb, { tgz, dryRun: true }), dry.io), 0);
  assert.match(dry.text(), /有未收尾的安装 journal/);
  await assert.rejects(
    oc.runInstall(installOpts(sb, { tgz }), captureIo().io),
    (error) => error instanceof oc.OneclickError && /上一次安装未收尾/.test(error.message) && error.exitCode === 3,
  );
  assert.equal(readJson(path.join(sb.home, "profiles", "desktop", "node_modules", "dsh-purge", "package.json")).version, "1.0.0");
  assert.equal(oc.listBackups(sb.home).length, 0);
  const forced = captureIo();
  assert.equal(await oc.runInstall(installOpts(sb, { tgz, force: true }), forced.io), 0, forced.text());
  assert.equal(readJson(path.join(sb.home, "profiles", "desktop", "node_modules", "dsh-purge", "package.json")).version, "2.0.0");
});

test("runRestore / runBackups：把 2.0.0 回滚回 1.0.0（清单 + 锁 + 插件目录）", async () => {
  const sb = sandbox("tx-restore");
  const { profileDir } = makeInstalled(sb, "1.0.0");
  makeFakeSrc(sb, "2.0.0");
  const tgz = writePurgeTgz(sb.tgzDir, "2.0.0");
  assert.equal(await oc.runInstall(installOpts(sb, { tgz }), captureIo().io), 0);
  const stamp = oc.listBackups(sb.home)[0].stamp;

  const listCap = captureIo();
  assert.equal(oc.runBackups({ ...installOpts(sb), command: "backups" }, listCap.io), 0);
  assert.ok(listCap.text().includes(stamp));
  assert.ok(listCap.text().includes("v1.0.0 → v2.0.0"));

  const cap = captureIo();
  const code = await oc.runRestore({ ...installOpts(sb), command: "restore", stamp }, cap.io);
  assert.equal(code, 0, cap.text());
  assert.match(cap.text(), new RegExp("RESTORE-OK " + stamp));
  assert.equal(readJson(path.join(profileDir, "node_modules", "dsh-purge", "package.json")).version, "1.0.0");
  const pkg = readJson(path.join(profileDir, "package.json"));
  assert.equal(pkg.dependencies["dsh-purge"], "file:../../plugins/dsh-purge-1.0.0.tgz");
  const lock = fs.readFileSync(path.join(profileDir, "pnpm-lock.yaml"), "utf8");
  assert.ok(lock.includes("dsh-purge@file:../../plugins/dsh-purge-1.0.0.tgz:"));
  assert.equal(lock.includes("2.0.0"), true); // other-plugin 的 2.0.0 还在
  assert.equal(lock.includes("dsh-purge-2.0.0.tgz"), false);
  // 回滚点本身还在（可重复回滚）
  assert.equal(oc.listBackups(sb.home).length, 1);
});

test("runRestore：不存在的回滚点 / 缺时间戳 → OneclickError（exitCode 3 / 2）", async () => {
  const sb = sandbox("tx-restore-bad");
  makeInstalled(sb, "1.0.0");
  const missing = captureIo();
  await assert.rejects(
    oc.runRestore({ ...installOpts(sb), command: "restore", stamp: "19990101-000000" }, missing.io),
    (error) => error instanceof oc.OneclickError && /回滚点不存在/.test(error.message) && error.exitCode === 3,
  );
  await assert.rejects(
    oc.runRestore({ ...installOpts(sb), command: "restore", stamp: "" }, captureIo().io),
    (error) => error instanceof oc.OneclickError && error.exitCode === 2,
  );
});

test("runInstall --apply：调 runApply；成功 ok，失败返回 1 且提示重试", async () => {
  const sb = sandbox("tx-apply");
  makeInstalled(sb, "1.0.0");
  makeFakeSrc(sb, "2.0.0");
  const tgz = writePurgeTgz(sb.tgzDir, "2.0.0");
  const calls = [];
  const cap = captureIo({ runApply: (srcDir, home) => { calls.push({ srcDir, home }); return { status: 0 }; } });
  assert.equal(await oc.runInstall(installOpts(sb, { tgz, apply: true, force: true }), cap.io), 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].home, sb.home);
  assert.match(cap.text(), /\[OK\] 补丁已应用/);

  const bad = captureIo({ runApply: () => ({ status: 1 }) });
  assert.equal(await oc.runInstall(installOpts(sb, { tgz, apply: true, force: true }), bad.io), 1);
  assert.match(bad.text(), /dsh-purge --apply 失败（exit 1）/);
  assert.match(bad.text(), /INSTALL-OK v2\.0\.0.*--apply 未成功/);
});

// ── install：首次引导（注入假 pnpm） ────────────────────────────────────────

function fakePnpmAdd(log, behavior) {
  return (pnpm, args, options) => {
    log.push({ pnpm, args: [...args], cwd: options.cwd });
    if (behavior === "fail") return { status: 1, stdout: "", stderr: "ERR_PNPM_FAKE boom" };
    const spec = args[args.length - 1];
    assert.match(spec, /^file:\.\.\/\.\.\/plugins\/dsh-purge-[\w.-]+\.tgz$/);
    const tgzPath = path.resolve(options.cwd, spec.slice("file:".length));
    const pkgFile = path.join(options.cwd, "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"));
    pkg.dependencies = pkg.dependencies || {};
    pkg.dependencies["dsh-purge"] = spec;
    fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + "\n");
    const stage = path.join(options.cwd, "node_modules", ".stage");
    fs.rmSync(stage, { recursive: true, force: true });
    pi.extractTgz(tgzPath, stage);
    const target = path.join(options.cwd, "node_modules", "dsh-purge");
    fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(path.join(stage, "package"), target);
    fs.rmSync(stage, { recursive: true, force: true });
    const meta = JSON.parse(fs.readFileSync(path.join(target, "package.json"), "utf8"));
    fs.writeFileSync(path.join(options.cwd, "pnpm-lock.yaml"), fileLock(meta.version, spec));
    if (behavior === "exit1-but-landed") return { status: 1, stdout: "", stderr: "ERR_PNPM_IGNORED_BUILDS" };
    return { status: 0, stdout: "", stderr: "" };
  };
}

test("runInstall（首次引导）：pnpm add → 补 bundles / insert / allowBuilds → 健康检查通过", async () => {
  const sb = sandbox("boot-install");
  const { profileDir } = makeFresh(sb);
  makeFakeSrc(sb, "2.0.0");
  const tgz = writePurgeTgz(sb.tgzDir, "2.0.0");
  const log = [];
  const cap = captureIo({
    findPnpm: () => ({ kind: "bundled", command: "fake-node", args: ["fake-pnpm"], label: "fake pnpm" }),
    runPnpm: fakePnpmAdd(log, "ok"),
  });
  const code = await oc.runInstall(installOpts(sb, { tgz }), cap.io);
  assert.equal(code, 0, cap.text());
  const text = cap.text();
  assert.match(text, /首次引导/);
  assert.match(text, /\[OK\] pnpm add 完成/);
  assert.match(text, /已补写 dsh\.profile\.bundles、cordis\.patch\.yml insert/);
  assert.match(text, /INSTALL-OK v2\.0\.0 \(was none\)/);
  assert.equal(log.length, 1);
  assert.deepEqual(log[0].args.slice(0, 2), ["add", "--ignore-workspace-root-check"]);
  assert.equal(log[0].cwd, profileDir);

  const pkg = readJson(path.join(profileDir, "package.json"));
  assert.equal(pkg.dependencies["dsh-purge"], "file:../../plugins/dsh-purge-2.0.0.tgz");
  assert.ok(pkg.dsh.profile.bundles.includes("dsh-purge"));
  const cordis = fs.readFileSync(path.join(profileDir, "cordis.patch.yml"), "utf8");
  assert.equal(profileHasPurgeBodyInsert(cordis), true);
  const ws = fs.readFileSync(path.join(profileDir, "pnpm-workspace.yaml"), "utf8");
  assert.match(ws, /strictDepBuilds: false/);
  assert.match(ws, /allowBuilds:\n {2}dsh-purge: true/);
  assert.equal(readJson(path.join(profileDir, "node_modules", "dsh-purge", "package.json")).version, "2.0.0");
  const backups = oc.listBackups(sb.home);
  assert.equal(backups.length, 1);
  assert.equal(backups[0].meta.hadPlugin, false);
});

test("runInstall（首次引导）：pnpm 退出码非 0 但包已落盘 → 警告后继续成功", async () => {
  const sb = sandbox("boot-exit1");
  makeFresh(sb);
  makeFakeSrc(sb, "2.0.0");
  const tgz = writePurgeTgz(sb.tgzDir, "2.0.0");
  const cap = captureIo({
    findPnpm: () => ({ kind: "bundled", command: "fake-node", args: ["fake-pnpm"], label: "fake pnpm" }),
    runPnpm: fakePnpmAdd([], "exit1-but-landed"),
  });
  const code = await oc.runInstall(installOpts(sb, { tgz }), cap.io);
  assert.equal(code, 0, cap.text());
  assert.match(cap.text(), /pnpm add 退出码 1（多半是 postinstall 构建审批被拦）/);
  assert.match(cap.text(), /INSTALL-OK v2\.0\.0/);
});

test("runInstall（首次引导）：pnpm add 失败 → 报错并用回滚点还原 profile（含 pnpm-workspace.yaml）", async () => {
  const sb = sandbox("boot-fail");
  const { profileDir } = makeFresh(sb);
  const wsBefore = fs.readFileSync(path.join(profileDir, "pnpm-workspace.yaml"), "utf8");
  const pkgBefore = fs.readFileSync(path.join(profileDir, "package.json"), "utf8");
  makeFakeSrc(sb, "2.0.0");
  const tgz = writePurgeTgz(sb.tgzDir, "2.0.0");
  const cap = captureIo({
    findPnpm: () => ({ kind: "bundled", command: "fake-node", args: ["fake-pnpm"], label: "fake pnpm" }),
    runPnpm: fakePnpmAdd([], "fail"),
  });
  await assert.rejects(
    oc.runInstall(installOpts(sb, { tgz }), cap.io),
    (error) => error instanceof oc.OneclickError && /pnpm add 失败（exit 1）/.test(error.message) && /ERR_PNPM_FAKE boom/.test(error.message) && error.exitCode === 3,
  );
  assert.match(cap.text(), /首次安装失败，已用回滚点 .* 还原/);
  assert.equal(fs.readFileSync(path.join(profileDir, "package.json"), "utf8"), pkgBefore);
  assert.equal(fs.readFileSync(path.join(profileDir, "pnpm-workspace.yaml"), "utf8"), wsBefore);
  assert.equal(fs.existsSync(path.join(profileDir, "node_modules", "dsh-purge")), false);
  // 回滚点仍在，便于人工排查
  assert.equal(oc.listBackups(sb.home).length, 1);
});

test("runInstall：找不到 pnpm 时给出明确指引（不落盘改 profile）", async () => {
  const sb = sandbox("boot-nopnpm");
  const { profileDir } = makeFresh(sb);
  const pkgBefore = fs.readFileSync(path.join(profileDir, "package.json"), "utf8");
  makeFakeSrc(sb, "2.0.0");
  const tgz = writePurgeTgz(sb.tgzDir, "2.0.0");
  const cap = captureIo({ findPnpm: () => null });
  await assert.rejects(
    oc.runInstall(installOpts(sb, { tgz }), cap.io),
    (error) => error instanceof oc.OneclickError && /找不到 pnpm/.test(error.message),
  );
  assert.equal(fs.readFileSync(path.join(profileDir, "package.json"), "utf8"), pkgBefore);
});

// ── uninstall ───────────────────────────────────────────────────────────────

function uninstallOpts(sb, extra) {
  return { ...installOpts(sb, { noRestart: true, exe: "" }), command: "uninstall", ...(extra || {}) };
}

test("runUninstall：pnpm 缺失时走直改兜底 —— 清依赖/bundles/insert/插件目录/数据目录，保留回滚点", async () => {
  const sb = sandbox("uninstall");
  const { profileDir, pluginDir } = makeInstalled(sb, "1.0.0");
  const layout = pi.profileLayout(sb.home, "desktop");
  oc.createSnapshot({ home: sb.home, layout, profile: "desktop", fromVersion: "1.0.0", toVersion: "2.0.0" });
  const calls = [];
  const cap = captureIo({
    findPnpm: () => null,
    runUninstallCli: (srcDir, home) => {
      calls.push({ srcDir, home });
      fs.rmSync(path.join(home, "dsh-purge"), { recursive: true, force: true });
      return { status: 0, stdout: "未检测到已应用补丁，仍会清除插件文件。\n已从 profile 移除: desktop\n卸载完成。请重启 dsh。\n", stderr: "" };
    },
  });
  const code = await oc.runUninstall(uninstallOpts(sb), cap.io);
  assert.equal(code, 0, cap.text());
  const text = cap.text();
  assert.match(text, /找不到 pnpm，跳过 pnpm remove/);
  assert.match(text, /\[OK\] dsh-purge --uninstall 完成：.*已从 profile 移除: desktop.*卸载完成/);
  assert.match(text, /\[OK\] desktop \/ cordis\.patch\.yml：已移除 dsh-purge insert/);
  assert.match(text, /UNINSTALL-OK：已卸载 dsh-purge/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].home, sb.home);

  const pkg = readJson(path.join(profileDir, "package.json"));
  assert.equal(pkg.dependencies["dsh-purge"], undefined);
  assert.equal(pkg.dependencies["other-plugin"], "2.0.0");
  assert.equal(pkg.dsh.profile.bundles.includes("dsh-purge"), false);
  assert.equal(pkg.dsh.profile.bundles.includes("@deepseek-ai/dsh-base"), true);
  const cordis = fs.readFileSync(path.join(profileDir, "cordis.patch.yml"), "utf8");
  assert.equal(profileHasPurgeBodyInsert(cordis), false);
  assert.ok(cordis.includes("transcriptView: standard"));
  assert.equal(fs.existsSync(pluginDir), false);
  assert.equal(fs.existsSync(path.join(sb.home, "dsh-purge")), false);
  // 回滚点保留（未加 --purge-backups）
  assert.equal(oc.listBackups(sb.home).length, 1);
});

test("runUninstall：有 pnpm 时先 pnpm remove（remove dsh-purge / cwd=profile）；失败则回退直改并告警", async () => {
  const sb = sandbox("uninstall-pnpm");
  makeInstalled(sb, "1.0.0");
  const log = [];
  const okIo = captureIo({
    findPnpm: () => ({ kind: "bundled", command: "fake-node", args: ["fake-pnpm"], label: "fake pnpm" }),
    runPnpm: (pnpm, args, options) => {
      log.push({ args: [...args], cwd: options.cwd });
      // 模拟 pnpm remove：摘掉 dependencies 里的 dsh-purge（bundles 留给 CLI/清扫）
      const pkgFile = path.join(options.cwd, "package.json");
      const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"));
      delete pkg.dependencies["dsh-purge"];
      fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + "\n");
      return { status: 0, stdout: "", stderr: "" };
    },
    runUninstallCli: () => ({ status: 0, stdout: "", stderr: "" }),
  });
  assert.equal(await oc.runUninstall(uninstallOpts(sb), okIo.io), 0, okIo.text());
  assert.deepEqual(log[0].args, ["remove", "dsh-purge"]);
  assert.equal(log[0].cwd, path.join(sb.home, "profiles", "desktop"));
  assert.match(okIo.text(), /\[OK\] pnpm remove：desktop 的 package\.json/);
  assert.equal(readJson(path.join(sb.home, "profiles", "desktop", "package.json")).dsh.profile.bundles.includes("dsh-purge"), false);

  const sb2 = sandbox("uninstall-pnpm-fail");
  makeInstalled(sb2, "1.0.0");
  const failIo = captureIo({
    findPnpm: () => ({ kind: "system", command: "fake-pnpm", args: [], label: "fake pnpm" }),
    runPnpm: () => ({ status: 1, stdout: "", stderr: "boom" }),
    runUninstallCli: () => ({ status: 0, stdout: "", stderr: "" }),
  });
  assert.equal(await oc.runUninstall(uninstallOpts(sb2), failIo.io), 0, failIo.text());
  assert.match(failIo.text(), /pnpm remove 失败（exit 1，profile desktop）：改为直接改写 profile 清单/);
});

test("runUninstall：dsh-purge --uninstall 失败 → 抛错中止，不动 profile 清单", async () => {
  const sb = sandbox("uninstall-cli-fail");
  const { profileDir } = makeInstalled(sb, "1.0.0");
  const before = fs.readFileSync(path.join(profileDir, "package.json"), "utf8");
  const cap = captureIo({
    findPnpm: () => null,
    runUninstallCli: () => ({ status: 1, stdout: "some out", stderr: "revert exploded" }),
  });
  await assert.rejects(
    oc.runUninstall(uninstallOpts(sb), cap.io),
    (error) => error instanceof oc.OneclickError && /dsh-purge --uninstall 失败（exit 1）/.test(error.message) && /revert exploded/.test(error.message),
  );
  assert.equal(fs.readFileSync(path.join(profileDir, "package.json"), "utf8"), before);
  assert.equal(readJson(path.join(profileDir, "node_modules", "dsh-purge", "package.json")).version, "1.0.0");
});

test("runUninstall --purge-backups：连 plugin-backups/dsh-purge 一起删；--dry-run 不动任何文件", async () => {
  const sb = sandbox("uninstall-purge");
  const { profileDir } = makeInstalled(sb, "1.0.0");
  const layout = pi.profileLayout(sb.home, "desktop");
  oc.createSnapshot({ home: sb.home, layout, profile: "desktop", fromVersion: "1.0.0", toVersion: "2.0.0" });
  const dry = captureIo({
    findPnpm: () => null,
    runUninstallCli: () => {
      throw new Error("dry-run 不该跑到 CLI");
    },
  });
  assert.equal(await oc.runUninstall(uninstallOpts(sb, { dryRun: true }), dry.io), 0, dry.text());
  assert.match(dry.text(), /DRY-RUN 完成，未改动任何文件/);
  assert.equal(readJson(path.join(profileDir, "package.json")).dependencies["dsh-purge"], "file:../../plugins/dsh-purge-1.0.0.tgz");
  assert.equal(oc.listBackups(sb.home).length, 1);

  const cap = captureIo({
    findPnpm: () => null,
    runUninstallCli: () => ({ status: 0, stdout: "", stderr: "" }),
  });
  assert.equal(await oc.runUninstall(uninstallOpts(sb, { purgeBackups: true }), cap.io), 0, cap.text());
  assert.match(cap.text(), /已删除回滚点目录/);
  assert.equal(fs.existsSync(oc.backupsRoot(sb.home)), false);
});

test("runUninstall：没有安装痕迹 → nothing to do，退出 0", async () => {
  const sb = sandbox("uninstall-clean");
  makeFresh(sb);
  const cap = captureIo({ findPnpm: () => null });
  assert.equal(await oc.runUninstall(uninstallOpts(sb), cap.io), 0);
  assert.match(cap.text(), /没有发现 dsh-purge 的安装痕迹，无需卸载/);
  assert.match(cap.text(), /UNINSTALL-OK \(nothing to do\)/);
});

// ── doctor ──────────────────────────────────────────────────────────────────

test("runDoctor：完整安装 → DOCTOR-OK（exit 0）；只读，不改文件", async () => {
  const sb = sandbox("doctor-ok");
  makeInstalled(sb, "1.0.0");
  makeFakeSrc(sb, "2.0.0");
  const tgz = writePurgeTgz(sb.tgzDir, "2.0.0");
  assert.equal(await oc.runInstall(installOpts(sb, { tgz }), captureIo().io), 0);
  const before = fs.readFileSync(path.join(sb.home, "profiles", "desktop", "package.json"), "utf8");
  const cap = captureIo({ findPnpm: () => null });
  const code = await oc.runDoctor({ ...installOpts(sb), command: "doctor" }, cap.io);
  assert.equal(code, 0, cap.text());
  assert.match(cap.text(), /DOCTOR-OK/);
  assert.match(cap.text(), /已安装 {5}: v2\.0\.0/);
  assert.equal(fs.readFileSync(path.join(sb.home, "profiles", "desktop", "package.json"), "utf8"), before);
});

test("runDoctor：未安装 / 缺登记 → DOCTOR-FAIL（exit 4）并逐项列出", async () => {
  const sb = sandbox("doctor-fresh");
  makeFresh(sb);
  const cap = captureIo({ findPnpm: () => null });
  const code = await oc.runDoctor({ ...installOpts(sb), command: "doctor" }, cap.io);
  assert.equal(code, oc.EXIT.doctor);
  assert.match(cap.text(), /未安装 dsh-purge/);
  assert.match(cap.text(), /DOCTOR-FAIL（1 项异常）/);

  const sb2 = sandbox("doctor-partial");
  makeInstalled(sb2, "1.0.0");
  // 破坏登记：把 bundles 里的 dsh-purge 摘掉、删掉 cordis.patch.yml
  const pkgFile = path.join(sb2.home, "profiles", "desktop", "package.json");
  const pkg = readJson(pkgFile);
  pkg.dsh.profile.bundles = pkg.dsh.profile.bundles.filter((x) => x !== "dsh-purge");
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + "\n");
  fs.rmSync(path.join(sb2.home, "profiles", "desktop", "cordis.patch.yml"));
  const cap2 = captureIo({ findPnpm: () => null });
  const code2 = await oc.runDoctor({ ...installOpts(sb2), command: "doctor" }, cap2.io);
  assert.equal(code2, oc.EXIT.doctor);
  assert.match(cap2.text(), /dsh\.profile\.bundles 缺 dsh-purge/);
  assert.match(cap2.text(), /cordis\.patch\.yml 缺 dsh-purge insert/);
  assert.match(cap2.text(), /DOCTOR-FAIL/);
});

// ── main() 退出码 ───────────────────────────────────────────────────────────

test("main：--help → 0；未知子命令 → 2；backups 空 → 0；未知参数 → 2", async () => {
  const sb = sandbox("main");
  makeFresh(sb);
  const help = captureIo();
  assert.equal(await oc.main(["--help"], help.io), 0);
  assert.ok(help.text().includes("用法："));
  const bogus = captureIo();
  assert.equal(await oc.main(["bogus"], bogus.io), 2);
  assert.match(bogus.errs.join("\n"), /未知子命令/);
  const none = captureIo();
  assert.equal(await oc.main([], none.io), 2);
  const badFlag = captureIo();
  assert.equal(await oc.main(["install", "--nope"], badFlag.io), 2);
  const backups = captureIo();
  assert.equal(await oc.main(["backups", "--home", sb.home], backups.io), 0);
  assert.match(backups.text(), /还没有回滚点/);
});

// ── 薄壳：静态断言 + Windows 实机（可选） ──────────────────────────────────

function readText(file) {
  let text = fs.readFileSync(path.join(REPO, file), "utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return text;
}

test("薄壳文件齐全；.bat 调对 ps1 与开关（一键安装 = -Force -Apply）", () => {
  for (const file of ["install.ps1", "uninstall.ps1", "install.sh", "uninstall.sh", "一键安装.bat", "一键卸载.bat"]) {
    assert.ok(fs.existsSync(path.join(REPO, file)), file);
  }
  const installBat = readText("一键安装.bat");
  assert.match(installBat, /chcp 65001/);
  assert.match(installBat, /-File "%~dp0install\.ps1" -Force -Apply %\*/);
  assert.match(installBat, /exit \/b %EC%/);
  assert.match(installBat, /if not defined NO_PAUSE/);
  const uninstallBat = readText("一键卸载.bat");
  assert.match(uninstallBat, /-File "%~dp0uninstall\.ps1" %\*/);
  assert.equal(uninstallBat.includes("-Apply"), false);
  assert.match(uninstallBat, /exit \/b %EC%/);
  // .bat 只放 ASCII（cmd 代码页问题），行尾 CRLF
  for (const file of ["一键安装.bat", "一键卸载.bat"]) {
    const raw = fs.readFileSync(path.join(REPO, file), "utf8");
    assert.equal(/[^\x00-\x7f]/.test(raw), false, file + " 含非 ASCII");
    assert.equal(raw.replace(/\r\n/g, "").includes("\n"), false, file + " 不是纯 CRLF");
  }
});

test("install.ps1 / uninstall.ps1：UTF-8 BOM + 纯 CRLF，参数与引擎调用齐全", () => {
  for (const file of ["install.ps1", "uninstall.ps1"]) {
    const raw = fs.readFileSync(path.join(REPO, file), "utf8");
    assert.equal(raw.charCodeAt(0), 0xfeff, file + " 缺 UTF-8 BOM（Windows PowerShell 5.1 会把中文读成乱码）");
    assert.equal(raw.replace(/\r\n/g, "").includes("\n"), false, file + " 不是纯 CRLF");
  }
  const install = readText("install.ps1");
  for (const needle of [
    "[string]$Profile = \"desktop\"", "[string]$DshHome = \"\"", "[string]$LocalZip = \"\"",
    "[switch]$DryRun", "[switch]$Force", "[switch]$Apply", "[switch]$NoBackup", "[switch]$NoRestart",
    "[switch]$ListBackups", "[string]$Restore", "[switch]$Doctor", "[switch]$Remote",
    "scripts\\oneclick.mjs", "--dry-run", "--force", "--apply", "--no-backup", "--no-restart",
    "archive/refs/heads/main.zip", "Expand-Archive", "dsh-runtimes\\dsh-primary-runtime\\dependencies\\node\\bin\\node.exe",
  ]) {
    assert.ok(install.includes(needle), "install.ps1 缺 " + needle);
  }
  const uninstall = readText("uninstall.ps1");
  for (const needle of [
    "[string]$Profile = \"desktop\"", "[string]$DshHome = \"\"", "[switch]$DryRun",
    "[switch]$PurgeBackups", "[switch]$NoRestart", "\"uninstall\"", "--purge-backups", "--no-restart",
    "scripts\\oneclick.mjs",
  ]) {
    assert.ok(uninstall.includes(needle), "uninstall.ps1 缺 " + needle);
  }
});

test("install.sh / uninstall.sh：bash 头 + LF（无 CR），shebang 可执行位并调用引擎", () => {
  for (const file of ["install.sh", "uninstall.sh"]) {
    const raw = fs.readFileSync(path.join(REPO, file), "utf8");
    assert.equal(raw.startsWith("#!/usr/bin/env bash\n"), true, file + " shebang");
    assert.equal(raw.includes("\r"), false, file + " 含 CR（bash 会报 $'\\r': command not found）");
    assert.match(raw, /set -euo pipefail/);
    assert.match(raw, /scripts\/oneclick\.mjs/);
    assert.match(raw, /trap cleanup EXIT/);
  }
  const install = readText("install.sh");
  for (const needle of ["--dry-run", "--force", "--apply", "--no-backup", "--no-restart", "archive/refs/heads/main.zip", "ditto -x -k"]) {
    assert.ok(install.includes(needle), "install.sh 缺 " + needle);
  }
  const uninstall = readText("uninstall.sh");
  for (const needle of ["--dry-run", "--purge-backups", "--no-restart", "\"uninstall\""]) {
    assert.ok(uninstall.includes(needle), "uninstall.sh 缺 " + needle);
  }
  // 有 bash 的环境（CI / macOS / Linux）顺手做一次语法检查
  const bash = spawnSync("bash", ["-n", path.join(REPO, "install.sh")], { encoding: "utf8" });
  if (!bash.error) {
    assert.equal(bash.status, 0, bash.stderr);
    const bash2 = spawnSync("bash", ["-n", path.join(REPO, "uninstall.sh")], { encoding: "utf8" });
    assert.equal(bash2.status, 0, bash2.stderr);
  }
});

test("PowerShell 实机（仅 Windows）：install.ps1 -Doctor 在沙箱上 DOCTOR-OK；-DryRun 走引擎", { skip: process.platform !== "win32" }, async () => {
  const powershell = "powershell.exe";
  const probe = spawnSync(powershell, ["-NoProfile", "-Command", "$PSVersionTable.PSVersion.Major"], { encoding: "utf8" });
  if (probe.error || probe.status !== 0) return; // 没装 Windows PowerShell 就跳过
  const sb = sandbox("ps1-e2e");
  makeInstalled(sb, "1.0.0");
  makeFakeSrc(sb, "2.0.0");
  const tgz = writePurgeTgz(sb.tgzDir, "2.0.0");
  assert.equal(await oc.runInstall(installOpts(sb, { tgz }), captureIo().io), 0);

  const doctor = spawnSync(
    powershell,
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(REPO, "install.ps1"), "-Doctor", "-DshHome", sb.home, "-Profile", "desktop"],
    { cwd: REPO, encoding: "utf8", timeout: 120000 },
  );
  assert.equal(doctor.status, 0, String(doctor.stderr || "") + String(doctor.stdout || "").slice(-800));
  assert.ok(String(doctor.stdout).includes("DOCTOR-OK"), String(doctor.stdout).slice(-800));
  assert.ok(String(doctor.stdout).includes("v2.0.0"));

  const fresh = sandbox("ps1-e2e-new");
  makeFresh(fresh);
  makeFakeSrc(fresh, "2.0.0");
  const write = spawnSync(
    powershell,
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(REPO, "install.ps1"), "-DryRun", "-NoRestart", "-DshHome", fresh.home, "-Profile", "desktop"],
    { cwd: REPO, encoding: "utf8", timeout: 120000 },
  );
  assert.equal(write.status, 0, String(write.stderr || "") + String(write.stdout || "").slice(-800));
  assert.ok(String(write.stdout).includes("DRY-RUN 完成"), String(write.stdout).slice(-800));
  assert.equal(oc.listBackups(fresh.home).length, 0, "DryRun 不该写回滚点");
});

test("首要入口口径：README / AGENTS / install playbook 都把一键安装排在第一位，并写明改源码后自动 npm pack", async () => {
  const readme = readText("README.md");
  const start = readme.indexOf("## 快速开始");
  assert.ok(start >= 0, "README 缺少 ## 快速开始");
  const sec = readme.slice(start, readme.indexOf("\n## ", start + 1));
  assert.match(sec, /一键安装脚本是插件安装的首要入口/);
  assert.ok(sec.indexOf("一键安装") < sec.indexOf("dsh plugin"), "README 快速开始必须先讲一键安装，再提回退手动链路");
  assert.match(sec, /npm pack/);
  assert.match(sec, /不需要手动重新打包 TGZ/);
  // 更新策略同样以一键安装为首选，不再把手动 npm pack 列为步骤
  const upd = readme.slice(readme.indexOf("## 更新策略"), readme.indexOf("\n## 排障"));
  assert.match(upd, /首选一键安装/);
  assert.equal(/```sh\r?\n[\s\S]*?\r?\nnpm pack\r?\n/.test(upd), false, "更新策略不应再把手动 npm pack 当步骤");

  const agents = readText("AGENTS.md");
  assert.ok(/一键安装[^\n]*首要入口|首要入口[^\n]*一键安装/.test(agents), "AGENTS.md 必须声明一键安装是首要入口");
  assert.equal(/只走[^\n]*profile:install/.test(agents), false, "AGENTS.md 不得再说安装「只走 profile:install」");

  const { PLAYBOOKS } = await import("./platform/playbooks.mjs");
  const pb = PLAYBOOKS.find((p) => p.id === "install");
  assert.ok(pb, "缺少 install playbook");
  assert.match(pb.purpose, /首要入口/);
  assert.match(pb.steps[0].do, /一键安装/);
  assert.match(pb.steps[0].do, /oneclick\.mjs/);
  assert.match(pb.steps[1].do, /npm pack/);
  assert.match(pb.steps[1].do, /不需要手动/);
  const profileIdx = pb.steps.findIndex((s) => /profile-install\.mjs/.test(s.do));
  assert.ok(profileIdx > 0, "profile-install 只能作为底层引擎出现在一键安装之后");
});
