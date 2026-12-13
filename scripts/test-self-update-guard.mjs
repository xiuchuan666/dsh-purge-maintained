// self-update 单元测试：参数钳制、空闲判定、守护计划、脚本生成、安装校验。
// 全部纯函数，不拉起进程、不碰真实宿主。
import test from "node:test";
import assert from "node:assert/strict";
import {
  SELF_UPDATE_DEFAULTS,
  normalizeUpdateOptions,
  isIdle,
  planGuard,
  buildGuardScript,
  versionFromPackageJson,
  verifyInstallResult,
} from "../lib/self-update.js";

test("normalizeUpdateOptions：钳制数值与字符串布尔", () => {
  const o = normalizeUpdateOptions({ delaySec: 99999, idleSec: -3, pollSec: 0, restartHost: "false" });
  assert.equal(o.delaySec, 3600);
  assert.equal(o.idleSec, 0);
  assert.equal(o.pollSec, 1);
  assert.equal(o.restartHost, false);
  assert.deepEqual(normalizeUpdateOptions(null), {
    delaySec: SELF_UPDATE_DEFAULTS.delaySec,
    idleSec: SELF_UPDATE_DEFAULTS.idleSec,
    maxWaitSec: SELF_UPDATE_DEFAULTS.maxWaitSec,
    pollSec: SELF_UPDATE_DEFAULTS.pollSec,
    restartHost: SELF_UPDATE_DEFAULTS.restartHost,
  });
});

test("isIdle：安静够久算空闲，刚写过不算", () => {
  const now = 1_000_000;
  assert.equal(isIdle({ nowMs: now, newestMs: now - 60_000, idleSec: 45 }).idle, true);
  assert.equal(isIdle({ nowMs: now, newestMs: now - 5_000, idleSec: 45 }).idle, false);
  // 目录不存在（null）= 没有活动记录，视为空闲
  assert.equal(isIdle({ nowMs: now, newestMs: null, idleSec: 45 }).idle, true);
  assert.equal(isIdle({ nowMs: now, newestMs: null }).reason, "no-activity-record");
  // 时钟异常时不判空闲，避免误杀
  assert.equal(isIdle({ nowMs: NaN, newestMs: now }).idle, false);
});

test("planGuard：缺关键参数时列出问题而不是抛错", () => {
  const bad = planGuard({});
  assert.equal(bad.ok, false);
  assert.equal(bad.problems.length, 4);
  const good = planGuard({
    tgz: "C:/x.tgz",
    exe: "C:/host.exe",
    expectVersion: "1.1.106",
    watchDir: "C:/sessions",
    delaySec: 30,
    maxWaitSec: 600,
  });
  assert.equal(good.ok, true);
  assert.equal(good.worstCaseCloseAfterSec, 630);
});

test("buildGuardScript：缺参数抛错，正常时含关键载荷", () => {
  assert.throws(() => buildGuardScript({}), /planGuard 未通过/);
  const script = buildGuardScript({
    tgz: "C:/plugins/x.tgz",
    exe: "C:/host.exe",
    expectVersion: "1.1.106",
    watchDir: "C:/sessions",
    installer: "C:/repo/scripts/profile-install.mjs",
    delaySec: 10,
    idleSec: 5,
    maxWaitSec: 120,
  });
  assert.ok(script.includes("dsh-self-update/1"));
  assert.ok(script.includes("1.1.106"));
  assert.ok(script.includes("profile-install.mjs"));
  assert.ok(script.includes("--force"));
  // 脚本必须是可解析的 JS
  assert.doesNotThrow(() => new Function(script.replace(/^import .*$/gm, "")));
  // 空闲检测与安装后自检都在
  assert.ok(script.includes("newestMtimeMs"));
  assert.ok(script.includes("VERIFY OK"));
});

test("versionFromPackageJson：坏 JSON 返回空串而不是抛错", () => {
  assert.equal(versionFromPackageJson('{"version":"1.1.106"}'), "1.1.106");
  assert.equal(versionFromPackageJson("not json"), "");
  assert.equal(versionFromPackageJson(null), "");
  assert.equal(versionFromPackageJson('{"name":"x"}'), "");
});

test("verifyInstallResult：版本与 SLOT 双闸门", () => {
  const ok = verifyInstallResult({ expectVersion: "1.1.106", actualVersion: "1.1.106", slotLength: 9760 });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.checks.map((c) => c.name), ["version", "slot"]);

  const badVer = verifyInstallResult({ expectVersion: "1.1.106", actualVersion: "1.1.105", slotLength: 9760 });
  assert.equal(badVer.ok, false);
  assert.equal(badVer.checks[0].ok, false);

  const badSlot = verifyInstallResult({ expectVersion: "1.1.106", actualVersion: "1.1.106", slotLength: 100 });
  assert.equal(badSlot.ok, false);
  assert.equal(badSlot.checks[1].ok, false);

  // 读不到 SLOT 也要红
  assert.equal(verifyInstallResult({ expectVersion: "1.1.106", actualVersion: "1.1.106" }).ok, false);
});
