// Isolated temp workspace + environment guard for tests and platform workers.
// Pain point this solves: tests that mutate process.env (DSH_HOME / DSH_BASE /
// APPDATA / ...) or rely on a shared os.tmpdir() leak state across test files.
// Every sandbox gets its own directory tree; withEnv always restores keys in
// finally, including when the callback throws or rejects.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function makeSandbox(prefix = 'dsh-platform-sandbox-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const at = (...parts) => path.join(dir, ...parts);
  fs.mkdirSync(at('tmp'), { recursive: true });
  fs.mkdirSync(at('home'), { recursive: true });
  fs.mkdirSync(at('dsh-home'), { recursive: true });
  fs.mkdirSync(at('appdata'), { recursive: true });
  fs.mkdirSync(at('localappdata'), { recursive: true });
  return {
    dir,
    path: at,
    tmp: at('tmp'),
    home: at('home'),
    dshHome: at('dsh-home'),
    appdata: at('appdata'),
    localappdata: at('localappdata'),
    cleanup() {
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      } catch { /* ignore */ }
    },
  };
}

/**
 * Environment map for a test worker: every host-sensitive variable points at
 * the sandbox, so a buggy test can never touch the real DSH home / plugin store
 * / temp logs. PATH keeps the system entries plus the node runtime directory
 * (spawned tests invoke tasklist/taskkill/git on some platforms) but removes
 * project-local bin overrides when isolatePath is true.
 */
export function buildWorkerEnv(baseEnv = process.env, sandboxDir, options = {}) {
  const { isolatePath = false } = options;
  const env = { ...baseEnv };
  const dir = sandboxDir;
  const owned = new Set();
  const set = (k, v) => { env[k] = v; owned.add(k); };
  set('DSH_HOME', path.join(dir, 'dsh-home'));
  set('DSH_BASE', path.join(dir, 'dsh-base'));
  set('DSH_INSTALL_DIR', path.join(dir, 'dsh-install'));
  set('DSH_PROFILE', 'desktop');
  set('DSH_PROFILE_DIR', path.join(dir, 'dsh-profile'));
  set('DSH_NODE_EXECUTABLE', path.join(dir, 'DeepSeek Harness.exe'));
  set('APPDATA', path.join(dir, 'appdata'));
  set('LOCALAPPDATA', path.join(dir, 'localappdata'));
  set('TMP', path.join(dir, 'tmp'));
  set('TEMP', path.join(dir, 'tmp'));
  set('TMPDIR', path.join(dir, 'tmp'));
  set('USERPROFILE', path.join(dir, 'home'));
  set('HOME', path.join(dir, 'home'));
  set('npm_config_prefix', path.join(dir, 'npm-global'));
  set('DSH_PLATFORM_ISOLATED', '1');
  set('DSH_PLATFORM_SANDBOX', dir);
  // A nested `node --test` inherits NODE_TEST_CONTEXT and would silently skip
  // running the child file ("run() is being called recursively"). Strip it so
  // the platform can run tests from inside a test (and so worker results are real).
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_TEST_REPORTER;
  delete env.NODE_TEST_WORKER_ID;
  // Any other host-specific DSH_* (DSH_WEB_URL / DSH_SESSION_ID / DSH_DESKTOP_INSTALL /
  // DSH_PURGE_*) must not leak from the parent environment into the sandbox.
  for (const key of Object.keys(env)) {
    if (key.startsWith('DSH_') && !owned.has(key)) delete env[key];
  }
  if (isolatePath) {
    const nodeDir = path.dirname(process.execPath);
    const sys = process.platform === 'win32'
      ? [path.join(process.env.SystemRoot || 'C:/Windows', 'System32'), nodeDir]
      : [nodeDir, '/usr/local/bin', '/usr/bin', '/bin'];
    env.PATH = sys.join(path.delimiter);
    if (process.platform === 'win32') env.Path = env.PATH;
  }
  return env;
}

/** Save/restore a set of process.env keys around an async callback. */
export async function withEnv(vars, fn) {
  const saved = new Map();
  for (const key of Object.keys(vars || {})) {
    saved.set(key, Object.prototype.hasOwnProperty.call(process.env, key) ? process.env[key] : undefined);
  }
  try {
    for (const [key, val] of Object.entries(vars || {})) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = String(val);
    }
    return await fn();
  } finally {
    for (const [key, val] of saved) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  }
}

/** Run a function while pretending process.platform is another value. */
export function withPlatform(platform, fn) {
  const desc = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  const restore = () => {
    if (desc) Object.defineProperty(process, 'platform', desc);
  };
  let result;
  try {
    result = fn();
  } catch (error) {
    restore();
    throw error;
  }
  // Async callbacks keep the fake platform until the returned promise settles;
  // restoring synchronously here left every post-await check seeing the real OS.
  if (result && typeof result.then === 'function') {
    return Promise.resolve(result).finally(restore);
  }
  restore();
  return result;
}
