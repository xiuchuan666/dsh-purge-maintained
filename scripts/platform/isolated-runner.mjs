// Isolated test-file runner. Each file runs in its own `node --test` process
// with a private sandbox (TMP/TEMP/DSH_*/HOME/APPDATA/...); failures can be
// retried to expose flaky tests without letting one file poison another.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { makeSandbox, buildWorkerEnv } from './sandbox.mjs';
import { listFiles, posix } from './common.mjs';

export function discoverTestFiles(root) {
  return listFiles(root, 'scripts', { extensions: ['.mjs'] })
    .filter((f) => /^scripts\/test-.*\.mjs$/.test(f))
    .sort();
}

function killTree(child) {
  try {
    if (process.platform === 'win32' && child.pid) {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    } else {
      child.kill('SIGKILL');
    }
  } catch { /* ignore */ }
}

/** Run one test file in an isolated child. Never rejects; returns structured facts. */
export function runTestFile(options) {
  const {
    root,
    file,
    timeoutMs = 120000,
    isolate = true,
    keep = false,
    extraEnv = null,
  } = options || {};
  return new Promise((resolve) => {
    const sandbox = isolate ? makeSandbox('dsh-platform-test-') : null;
    const env = sandbox
      ? buildWorkerEnv(process.env, sandbox.dir, { isolatePath: false })
      : { ...process.env };
    if (sandbox) {
      // buildWorkerEnv returns a fresh map with NODE_TEST_CONTEXT et al removed;
      // do not merge back over process.env or those keys would be resurrected.
      env.DSH_PLATFORM_ISOLATED = '1';
    }
    if (extraEnv) Object.assign(env, extraEnv);
    const started = performance.now();
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    let child;
    const append = (bucket, chunk) => {
      let next = bucket + chunk.toString('utf8');
      if (next.length > 60000) next = next.slice(-45000);
      return next;
    };
    const finish = (exitCode, signal, error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (sandbox && !keep) sandbox.cleanup();
      resolve({
        file,
        ok: exitCode === 0 && !timedOut && !error,
        exitCode: typeof exitCode === 'number' ? exitCode : -1,
        signal: signal || null,
        timedOut,
        error: error ? String(error.message || error) : '',
        durationMs: Math.round(performance.now() - started),
        stdout,
        stderr,
        sandbox: sandbox ? sandbox.dir : null,
      });
    };
    let timer = null;
    try {
      child = spawn(process.execPath, ['--test', '--test-reporter=spec', file], {
        cwd: root,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (error) {
      finish(-1, null, error);
      return;
    }
    child.stdout.on('data', (chunk) => { stdout = append(stdout, chunk); });
    child.stderr.on('data', (chunk) => { stderr = append(stderr, chunk); });
    child.on('error', (error) => finish(-1, null, error));
    child.on('close', (code, signal) => finish(code, signal, null));
    timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
      // If taskkill itself fails to fire close, resolve shortly after.
      setTimeout(() => finish(-1, 'SIGKILL', new Error(`timeout after ${timeoutMs}ms`)), 1500).unref?.();
    }, timeoutMs);
    timer.unref?.();
  });
}

/**
 * Run many test files with bounded concurrency.
 * options: { root, files?, jobs?, retries?, timeoutMs?, isolate?, onResult? }
 */
export async function runTests(options) {
  const {
    root,
    files: requested = null,
    jobs = 4,
    retries = 0,
    timeoutMs = 120000,
    isolate = true,
    onResult = null,
    extraEnv = null,
  } = options || {};
  const all = Array.isArray(requested) ? requested.map(posix) : discoverTestFiles(root);
  const unique = [...new Set(all)];
  const missing = unique.filter((f) => !fs.existsSync(path.join(root, f)));
  const files = unique.filter((f) => fs.existsSync(path.join(root, f)));
  const results = new Array(files.length);
  const started = performance.now();
  let next = 0;
  const workerCount = Math.max(1, Math.min(Number(jobs) || 1, files.length || 1));
  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = next;
      next += 1;
      if (index >= files.length) return;
      const file = files[index];
      let attempts = 0;
      let last = null;
      let totalMs = 0;
      let flaky = false;
      while (attempts <= retries) {
        attempts += 1;
        last = await runTestFile({ root, file, timeoutMs, isolate, extraEnv });
        totalMs += last.durationMs;
        if (last.ok) { flaky = attempts > 1; break; }
      }
      const status = last.ok ? (flaky ? 'flaky' : 'passed') : (last.timedOut ? 'timeout' : 'failed');
      const result = {
        file,
        status,
        attempts,
        durationMs: totalMs,
        exitCode: last.exitCode,
        timedOut: last.timedOut,
        error: last.error,
        output: last.ok ? '' : [last.stderr, last.stdout].filter(Boolean).join('\n'),
      };
      results[index] = result;
      if (typeof onResult === 'function') {
        try { onResult(result); } catch { /* 回调异常不能中断整个 runner */ }
      }
    }
  });
  await Promise.all(workers);
  const counts = { total: results.length, passed: 0, flaky: 0, failed: 0, timeout: 0 };
  for (const r of results) {
    if (!r) continue;
    if (r.status === 'passed') counts.passed += 1;
    else if (r.status === 'flaky') counts.flaky += 1;
    else if (r.status === 'timeout') counts.timeout += 1;
    else counts.failed += 1;
  }
  return {
    schema: 'dsh-platform-test-run/1',
    startedAt: new Date().toISOString(),
    durationMs: Math.round(performance.now() - started),
    ok: counts.failed === 0 && counts.timeout === 0 && missing.length === 0,
    counts,
    missing,
    jobs: workerCount,
    retries,
    isolate,
    results,
  };
}

export function formatTestRun(result, { json = false, quiet = false, limitOutput = 6000 } = {}) {
  if (json) return JSON.stringify(result, null, 2);
  const lines = [];
  if (!quiet) {
    for (const r of result.results || []) {
      if (!r) continue;
      const mark = r.status === 'passed' ? 'PASS' : r.status === 'flaky' ? 'FLAKY' : r.status === 'timeout' ? 'TIMEOUT' : 'FAIL';
      lines.push(`[${mark}] ${r.file} (${r.durationMs}ms${r.attempts > 1 ? `, attempts=${r.attempts}` : ''})`);
      if (r.status !== 'passed' && r.output) {
        const tail = r.output.slice(-limitOutput);
        lines.push(tail.split(/\r?\n/).map((l) => `    ${l}`).join('\n'));
      }
    }
  }
  const c = result.counts;
  if (Array.isArray(result.missing) && result.missing.length) {
    lines.push(`[platform:test] missing files: ${result.missing.join(', ')}`);
  }
  lines.push(`[platform:test] ${c.total} files: ${c.passed} passed / ${c.flaky} flaky / ${c.failed} failed / ${c.timeout} timeout (${result.durationMs}ms, jobs=${result.jobs}, retries=${result.retries}, isolate=${result.isolate})`);
  return lines.join('\n');
}

export const _internal = { killTree };
