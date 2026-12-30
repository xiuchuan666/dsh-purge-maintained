// Platform CLI tests: argument parsing, validated filters and exit-code semantics.
// Regression for: boolean flags swallowing positionals, unknown --area/--id
// silently exiting 0, missing test files reported as "0 files OK".
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, BOOLEAN_FLAGS } from './platform/cli.mjs';
import { REPO_ROOT, runCommand } from './platform/common.mjs';
import { makeSandbox } from './platform/sandbox.mjs';

function cliEnv() {
  const env = { ...process.env };
  for (const key of ['NODE_TEST_CONTEXT', 'NODE_TEST_WORKER_ID', 'NODE_TEST_REPORTER']) delete env[key];
  return env;
}

test('cli parseArgs: 布尔开关不吞后面的位置参数；--flag=值 支持显式开关', () => {
  const a = parseArgs(['--quiet', 'scripts/test-x.mjs', '--jobs', '3', '--no-isolate']);
  assert.deepEqual(a._, ['scripts/test-x.mjs']);
  assert.equal(a.quiet, true);
  assert.equal(a.jobs, '3');
  assert.equal(a['no-isolate'], true);
  assert.ok(BOOLEAN_FLAGS.has('quiet'));
  assert.equal(parseArgs(['--json=false']).json, false);
  assert.equal(parseArgs(['--json']).json, true);
  assert.equal(parseArgs(['--area', 'prompt,host']).area, 'prompt,host');
});

test('cli rules: 未知 --area / --id 返回 2，不再 0 rules 静默通过', () => {
  for (const args of [['rules', '--area', 'nope'], ['rules', '--id', 'nope.nope']]) {
    const r = runCommand(process.execPath, ['scripts/platform/cli.mjs', ...args], { cwd: REPO_ROOT, env: cliEnv() });
    assert.equal(r.status, 2, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /未知/);
  }
});

test('cli test: 未知 area / 不存在的文件返回 2；空选择不回退跑全量', () => {
  const badArea = runCommand(process.execPath, ['scripts/platform/cli.mjs', 'test', '--area', 'nope'], { cwd: REPO_ROOT, env: cliEnv() });
  assert.equal(badArea.status, 2, badArea.stdout + badArea.stderr);
  assert.match(badArea.stderr, /未知 area/);
  const badFile = runCommand(process.execPath, ['scripts/platform/cli.mjs', 'test', 'scripts/test-does-not-exist.mjs'], { cwd: REPO_ROOT, env: cliEnv() });
  assert.equal(badFile.status, 2, badFile.stdout + badFile.stderr);
  assert.match(badFile.stderr, /找不到测试文件/);
  const sb = makeSandbox('dsh-platform-cli-');
  try {
    fs.mkdirSync(path.join(sb.dir, 'scripts'), { recursive: true });
    const empty = runCommand(process.execPath, ['scripts/platform/cli.mjs', 'test', '--root', sb.dir, '--area', 'prompt'], { cwd: REPO_ROOT, env: cliEnv() });
    assert.equal(empty.status, 2, empty.stdout + empty.stderr);
    assert.match(empty.stderr, /没有匹配的测试文件/);
  } finally {
    sb.cleanup();
  }
});

test('cli test: --quiet 后跟文件不吞文件名（只跑该文件）', () => {
  const r = runCommand(process.execPath, ['scripts/platform/cli.mjs', 'test', '--quiet', 'test-platform-catalog.mjs'], { cwd: REPO_ROOT, env: cliEnv(), timeoutMs: 60000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /\[platform:test\] 1 files: 1 passed/, r.stdout.slice(-400));
});

test('cli test: --area 正常路径（沙箱里只跑匹配的测试文件）', () => {
  const sb = makeSandbox('dsh-platform-cli-area-');
  try {
    fs.mkdirSync(path.join(sb.dir, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(sb.dir, 'scripts', 'test-prompt-demo.mjs'), 'import test from "node:test";\ntest("ok", () => {});\n', 'utf8');
    fs.writeFileSync(path.join(sb.dir, 'scripts', 'test-patch-demo.mjs'), 'import test from "node:test";\ntest("ok", () => {});\n', 'utf8');
    const r = runCommand(process.execPath, ['scripts/platform/cli.mjs', 'test', '--root', sb.dir, '--area', 'prompt', '--jobs', '1'], { cwd: REPO_ROOT, env: cliEnv(), timeoutMs: 60000 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /\[platform:test\] 1 files: 1 passed/, r.stdout.slice(-400));
  } finally {
    sb.cleanup();
  }
});
