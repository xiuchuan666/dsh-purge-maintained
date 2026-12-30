// Platform runner / isolation tests. Exercises real child processes with tiny
// fixture test files (pass, fail, flaky, timeout) — this is the regression for
// the past parallel-temp/flaky-test pain points.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeSandbox, buildWorkerEnv, withEnv, withPlatform } from './platform/sandbox.mjs';
import { runTestFile, runTests, formatTestRun } from './platform/isolated-runner.mjs';
import { listFiles, posix, stableJson } from './platform/common.mjs';

const LF = '\n';
function writeFixture(root, rel, content) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, 'utf8');
}

test('sandbox: 独立临时目录创建/清理；buildWorkerEnv 覆盖宿主敏感 env 且不修改入参', () => {
  const base = {
    PATH: 'base-path', DSH_HOME: 'real-home', DSH_BASE: 'real-base', HOME: 'real-user',
    NODE_TEST_CONTEXT: 'child-v8', NODE_TEST_WORKER_ID: '1',
  };
  const sandbox = makeSandbox('dsh-platform-unit-');
  try {
    assert.ok(fs.existsSync(sandbox.tmp));
    const env = buildWorkerEnv(base, sandbox.dir);
    assert.equal(base.DSH_HOME, 'real-home');
    assert.equal(env.DSH_PLATFORM_ISOLATED, '1');
    assert.equal('NODE_TEST_CONTEXT' in env, false, '嵌套 node --test 不能继承父上下文');
    assert.equal('NODE_TEST_WORKER_ID' in env, false);
    for (const key of ['DSH_HOME', 'DSH_BASE', 'DSH_INSTALL_DIR', 'DSH_PROFILE_DIR', 'APPDATA', 'LOCALAPPDATA', 'TMP', 'TEMP', 'TMPDIR', 'USERPROFILE', 'HOME', 'npm_config_prefix']) {
      assert.ok(key in env, `env 缺 ${key}`);
    }
    assert.ok(env.DSH_HOME.startsWith(sandbox.dir));
    assert.ok(env.TMP.startsWith(sandbox.dir));
    assert.notEqual(env.DSH_HOME, 'real-home');
    sandbox.cleanup();
    assert.equal(fs.existsSync(sandbox.dir), false);
  } finally {
    sandbox.cleanup();
  }
});

test('sandbox: withEnv 在成功/抛错后都还原（含原本不存在的键）；withPlatform 还原平台', async () => {
  const before = process.env.DSH_PLATFORM_TEST_KEY;
  delete process.env.DSH_PLATFORM_TEST_KEY;
  try {
    const value = await withEnv({ DSH_PLATFORM_TEST_KEY: 'abc', PATH: 'temporary-path' }, () => process.env.DSH_PLATFORM_TEST_KEY);
    assert.equal(value, 'abc');
    assert.equal(process.env.DSH_PLATFORM_TEST_KEY, before);
    assert.notEqual(process.env.PATH, 'temporary-path');
    await assert.rejects(() => withEnv({ DSH_PLATFORM_TEST_KEY: 'boom' }, async () => { throw new Error('inside'); }), /inside/);
    assert.equal(process.env.DSH_PLATFORM_TEST_KEY, before);
    const original = process.platform;
    const fake = original === 'win32' ? 'linux' : 'win32';
    const got = withPlatform(fake, () => process.platform);
    assert.equal(got, fake);
    assert.equal(process.platform, original);
    assert.throws(() => withPlatform(fake, () => { throw new Error('x'); }));
    assert.equal(process.platform, original);
  } finally {
    if (before === undefined) delete process.env.DSH_PLATFORM_TEST_KEY;
    else process.env.DSH_PLATFORM_TEST_KEY = before;
  }
});

test('isolated runner: 通过夹具测试验证环境隔离；失败/超时/flaky 各自可观测，输出可 JSON 化', async () => {
  const sandbox = makeSandbox('dsh-platform-runner-');
  try {
    writeFixture(sandbox.dir, 'scripts/test-pass.mjs', [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import fs from "node:fs";',
      'test("isolated env is injected", () => {',
      '  assert.equal(process.env.DSH_PLATFORM_ISOLATED, "1");',
      '  assert.ok(process.env.TMP && fs.existsSync(process.env.TMP));',
      '  assert.ok(process.env.DSH_HOME && process.env.DSH_HOME.includes("dsh-platform-test-"));',
      '});',
      '',
    ].join(LF));
    writeFixture(sandbox.dir, 'scripts/test-fail.mjs', [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'test("intentional failure", () => { assert.equal(1, 2); });',
      '',
    ].join(LF));
    writeFixture(sandbox.dir, 'scripts/test-flaky.mjs', [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import fs from "node:fs";',
      'test("fails first run then passes", () => {',
      '  const mark = process.env.FLAKY_MARK;',
      '  assert.ok(mark);',
      '  if (fs.existsSync(mark)) return;',
      '  fs.writeFileSync(mark, "1");',
      '  assert.fail("first attempt");',
      '});',
      '',
    ].join(LF));
    writeFixture(sandbox.dir, 'scripts/test-hang.mjs', [
      'import test from "node:test";',
      'test("never resolves", () => new Promise(() => {}));',
      '',
    ].join(LF));

    const direct = await runTestFile({ root: sandbox.dir, file: 'scripts/test-pass.mjs' });
    assert.equal(direct.ok, true, direct.stderr + direct.stdout);
    assert.equal(direct.exitCode, 0);
    assert.equal(direct.timedOut, false);

    const flakyMark = path.join(sandbox.dir, 'flaky.mark');
    const flaky = await runTests({ root: sandbox.dir, files: ['scripts/test-flaky.mjs'], jobs: 1, retries: 1, extraEnv: { FLAKY_MARK: flakyMark } });
    assert.equal(flaky.ok, true, formatTestRun(flaky, { quiet: true }));
    assert.equal(flaky.counts.flaky, 1, formatTestRun(flaky, { json: true }));
    assert.equal(flaky.counts.failed, 0);
    assert.equal(flaky.results[0].attempts, 2);

    const mixed = await runTests({ root: sandbox.dir, files: ['scripts/test-pass.mjs', 'scripts/test-fail.mjs'], jobs: 2 });
    assert.equal(mixed.ok, false);
    assert.equal(mixed.counts.passed, 1);
    assert.equal(mixed.counts.failed, 1);
    const parsed = JSON.parse(formatTestRun(mixed, { json: true }));
    assert.equal(parsed.schema, 'dsh-platform-test-run/1');
    const failed = mixed.results.find((r) => r.file === 'scripts/test-fail.mjs');
    assert.equal(failed.status, 'failed');
    assert.match(failed.output, /intentional failure|2 !== 1/);

    const timeout = await runTests({ root: sandbox.dir, files: ['scripts/test-hang.mjs'], jobs: 1, timeoutMs: 300 });
    assert.equal(timeout.ok, false);
    assert.equal(timeout.counts.timeout, 1);
    assert.equal(timeout.results[0].status, 'timeout');
    assert.equal(timeout.results[0].timedOut, true);
  } finally {
    sandbox.cleanup();
  }
});

test('platform common: 路径统一 POSIX、stableJson 键排序、listFiles 跳过 .tmp 与 node_modules', () => {
  assert.equal(posix('a\\b\\c.mjs'), 'a/b/c.mjs');
  assert.equal(stableJson({ b: 1, a: { z: 2, y: 3 } }), '{\n  "a": {\n    "y": 3,\n    "z": 2\n  },\n  "b": 1\n}');
  const sandbox = makeSandbox('dsh-platform-common-');
  try {
    writeFixture(sandbox.dir, 'node_modules/x/a.js', '');
    writeFixture(sandbox.dir, '.tmp-x/a.js', '');
    writeFixture(sandbox.dir, 'src/ok.mjs', '');
    writeFixture(sandbox.dir, 'src/skip.txt', '');
    assert.deepEqual(listFiles(sandbox.dir, '', { extensions: ['.mjs', '.js'] }), ['src/ok.mjs']);
  } finally {
    sandbox.cleanup();
  }
});

test('sandbox: buildWorkerEnv 清除父进程泄漏的 DSH_*；withPlatform 支持 async 回调', async () => {
  const sandbox = makeSandbox('dsh-platform-env-');
  try {
    const env = buildWorkerEnv({
      DSH_HOME: 'real-home', DSH_WEB_URL: 'http://127.0.0.1:1', DSH_SESSION_ID: 's1',
      DSH_DESKTOP_INSTALL: 'C:/real', DSH_PURGE_FOO: '1', KEEP_ME: 'yes',
    }, sandbox.dir);
    for (const key of ['DSH_WEB_URL', 'DSH_SESSION_ID', 'DSH_DESKTOP_INSTALL', 'DSH_PURGE_FOO']) {
      assert.equal(key in env, false, `${key} 不应泄漏到沙箱`);
    }
    assert.equal(env.KEEP_ME, 'yes');
    assert.equal(env.DSH_PLATFORM_ISOLATED, '1');

    const original = process.platform;
    const fake = original === 'win32' ? 'linux' : 'win32';
    const seen = await withPlatform(fake, async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return process.platform;
    });
    assert.equal(seen, fake, 'await 之后仍应看到 fake platform');
    assert.equal(process.platform, original);
    await assert.rejects(() => withPlatform(fake, async () => { throw new Error('async-boom'); }), /async-boom/);
    assert.equal(process.platform, original);
  } finally {
    sandbox.cleanup();
  }
});

test('isolated runner: files:[] 不回退全量发现；缺失文件与重复文件如实报告', async () => {
  const sandbox = makeSandbox('dsh-platform-runner2-');
  try {
    writeFixture(sandbox.dir, 'scripts/test-ok.mjs', [
      'import test from "node:test";',
      'test("ok", () => {});',
      '',
    ].join(LF));
    const empty = await runTests({ root: sandbox.dir, files: [], jobs: 1 });
    assert.equal(empty.counts.total, 0, '空选择必须跑 0 个文件，不能回退到 discoverTestFiles');
    assert.equal(empty.ok, true);
    const dup = await runTests({ root: sandbox.dir, files: ['scripts/test-ok.mjs', 'scripts/test-ok.mjs'], jobs: 1 });
    assert.equal(dup.counts.total, 1, '重复文件应去重');
    const miss = await runTests({ root: sandbox.dir, files: ['scripts/test-nope.mjs'], jobs: 1 });
    assert.equal(miss.ok, false, '请求的测试文件不存在时不能报 ok');
    assert.deepEqual(miss.missing, ['scripts/test-nope.mjs']);
    assert.match(formatTestRun(miss, { quiet: true }), /missing files: scripts\/test-nope\.mjs/);
  } finally {
    sandbox.cleanup();
  }
});
