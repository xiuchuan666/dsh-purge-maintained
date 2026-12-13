// 桌面发行版的纯逻辑与本地 HTTP 边界。
// 关键失效模式：
// 1. 状态页把补丁数量或宿主路径映射错，用户看到 100% 但实际没打；
// 2. 静态文件路径穿越，把 app 目录外的文件读出来；
// 3. 两个任务并发跑，同一个宿主被两套 apply 交错写；
// 4. 日志无上限，88 条补丁的失败明细把轮询响应拖爆。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildStatusView, statusLabel } from '../desktop/lib/status-view.js';
import { createJobStore } from '../desktop/lib/jobs.js';
import { resolveStaticPath, tokenEquals } from '../desktop/lib/http-util.js';
import { buildRouter } from '../desktop/main.js';

const PATCHES = [
  { id: 1, name: 'WORKSPACE_CONTEXT_INTRO', layer: '提示词' },
  { id: 4, name: 'SYSTEM_PROMPT_PERSONA', layer: '提示词' },
  { id: 76, name: 'PRESET_UNRESTRICTED_IDENTITY_STRIP', layer: '提示词' },
];

function fakeState() {
  return {
    surface: 'desktop',
    dsh_home: 'C:/Users/test/.dsh',
    ai_base: 'C:/Apps/DeepSeek Harness/resources/app/dsh/node_modules/@deepseek-ai',
    ai_base_scope: 'desktop',
    desktop_exe: 'C:/Apps/DeepSeek Harness/DeepSeek Harness.exe',
    desktop_install: 'C:/Apps/DeepSeek Harness',
    host_version: '0.2.2-rc.5',
    host_supported: true,
    host_target: '0.2.2-rc.5',
    display_patches: [
      { id: 1, ids: [1], status: 'applied' },
      { id: 4, ids: [4], status: 'pending' },
      { id: 76, ids: [76], status: 'drifted' },
    ],
    display_applied: 1,
    display_pending: 1,
    display_skipped: 0,
    display_drifted: 1,
    display_total: 3,
    display_ready: 1,
    override_path: 'C:/Users/test/.dsh/prompt-inject.md',
    override_status: 'default',
    prompt_source: 'default',
    has_backup: true,
    shim_scope: 'path',
    shim_cmd: 'patched',
    shim_ps1: 'patched',
    shim_bin: 'patched',
    shim_dir: 'C:/Users/test/AppData/Roaming/npm',
    files: { 'dsh-agent-instructions': ['C:/a', 'C:/b'], 'dsh-agent-loop': 'C:/c' },
  };
}

test('buildStatusView 保留补丁顺序、名称与统计', () => {
  const view = buildStatusView(fakeState(), PATCHES, { appVersion: '1.2.3', pluginVersion: '1.2.3', dataDir: 'C:/data' });
  assert.equal(view.app.version, '1.2.3');
  assert.equal(view.app.dataDir, 'C:/data');
  assert.equal(view.host.found, true);
  assert.equal(view.host.version, '0.2.2-rc.5');
  assert.equal(view.counts.applied, 1);
  assert.equal(view.counts.pending, 1);
  assert.equal(view.counts.drifted, 1);
  assert.equal(view.counts.total, 3);
  assert.equal(view.patches[0].name, 'WORKSPACE_CONTEXT_INTRO');
  assert.equal(view.patches[1].statusLabel, '待应用');
  assert.equal(view.patches[2].statusLabel, '已漂移');
  assert.deepEqual(view.files['dsh-agent-instructions'], ['C:/a', 'C:/b']);
});

test('buildStatusView 在无宿主时给出空状态而不是伪造数字', () => {
  const view = buildStatusView({ display_patches: [], dsh_home: 'C:/h' }, PATCHES, {});
  assert.equal(view.host.found, false);
  assert.equal(view.counts.total, 0);
  assert.equal(view.counts.percent, 0);
  assert.deepEqual(view.patches, []);
});

test('statusLabel 对未知状态原样返回', () => {
  assert.equal(statusLabel('applied'), '已应用');
  assert.equal(statusLabel('something-new'), 'something-new');
  assert.equal(statusLabel(''), '未知');
});

test('JobStore 同时只允许一个任务，完成后可再启动', () => {
  const jobs = createJobStore(() => 1000);
  const first = jobs.start('apply', [{ id: 'home', label: '准备' }]);
  assert.equal(first.active, true);
  assert.throws(() => jobs.start('apply', []), (error) => error.code === 'JOB_ACTIVE');
  jobs.stage('patch', '打补丁');
  jobs.log('ok', 'done');
  const finished = jobs.finish({ complete: true });
  assert.equal(finished.active, false);
  assert.equal(finished.stage, 'done');
  assert.equal(finished.result.complete, true);
  const second = jobs.start('revert', [{ id: 'locate', label: '定位' }]);
  assert.equal(second.kind, 'revert');
});

test('JobStore 日志上限不会无限增长', () => {
  const jobs = createJobStore(() => 1);
  jobs.start('apply', []);
  for (let i = 0; i < 700; i += 1) jobs.log('info', 'line ' + i);
  const snap = jobs.snapshot();
  assert.equal(snap.logs.length, 600);
  assert.equal(snap.logs[0].text, 'line 100');
});

test('resolveStaticPath 阻止目录穿越并允许正常文件', () => {
  const root = path.resolve('desktop/ui');
  assert.equal(resolveStaticPath(root, '/'), path.join(root, 'index.html'));
  assert.equal(resolveStaticPath(root, '/app.js'), path.join(root, 'app.js'));
  assert.equal(resolveStaticPath(root, '/..%2f..%2fpackage.json'), null);
  assert.equal(resolveStaticPath(root, '/..\\..\\package.json'), null);
  assert.equal(resolveStaticPath(root, '/%00index.html'), null);
});

test('tokenEquals 只认等长且一致的 token', () => {
  assert.equal(tokenEquals('abc', 'abc'), true);
  assert.equal(tokenEquals('abc', 'abd'), false);
  assert.equal(tokenEquals('abc', 'abcd'), false);
  assert.equal(tokenEquals('', ''), false);
});

test('buildRouter 健康检查公开、其他 API 需要 token、静态页可读', async () => {
  // v2 的 buildRouter 需要完整依赖（服务层从 v1 的单文件拆出来了）。
  // 这里给最小可用桩：uiDir 指向真实 desktop/ui，其余用空实现。
  const uiDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'desktop', 'ui');
  const jobs = createJobStore();
  const server = http.createServer(
    buildRouter({
      token: 'test-token',
      uiDir,
      engines: { capabilities: { boundary: false, refusal: false, workflow: false, eval: false, host: false }, engines: {} },
      core: null,
      jobs,
      dataDir: os.tmpdir(),
      dshHome: os.tmpdir(),
      log: () => {},
      version: '2.0.0-test',
      logs: [],
      statusApi: { get: async () => ({ surface: 'web' }) },
      jobApi: {
        apply: () => jobs.start('apply', []),
        revert: () => jobs.start('revert', []),
        restart: () => jobs.start('restart', []),
      },
      promptApi: {
        get: async () => ({ ok: true, content: '' }),
        save: async () => ({ ok: true }),
        reset: async () => ({ ok: true }),
      },
    }),
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const base = 'http://127.0.0.1:' + port;
  try {
    const health = await fetch(base + '/api/health');
    assert.equal(health.status, 200);
    const healthBody = await health.json();
    assert.equal(healthBody.ok, true);

    const unauthorized = await fetch(base + '/api/meta');
    assert.equal(unauthorized.status, 401);

    const meta = await fetch(base + '/api/meta', { headers: { 'x-dsh-purge-token': 'test-token' } });
    assert.equal(meta.status, 200);
    const metaBody = await meta.json();
    assert.equal(metaBody.app, 'dsh-purge-desktop');

    const index = await fetch(base + '/');
    assert.equal(index.status, 200);
    const html = await index.text();
    assert.ok(html.includes('dsh-purge'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
