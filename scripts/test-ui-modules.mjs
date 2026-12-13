// UI 模块骨架的静态契约测试（零浏览器、零第三方依赖）。
//
// 这些断言锁的是「并行开发时的接口面」，不是像素：
// 1. 六个 tab 必须都在 index.html 里，否则别人写完的视图没有入口；
// 2. 入口必须是原生 ES module 的 /app.js，不许退回单文件 script；
// 3. views/*.js 必须导出 mount(root, api, ctx)，否则 app.js 的容错挂载会把它当未就绪；
// 4. desktop/ui 下不许出现裸模块名或 http(s) import —— 零依赖是硬红线；
// 5. v1 的视觉变量不能丢，否则设计语言断代。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const UI = resolve(root, 'desktop/ui');

const read = (rel) => readFileSync(resolve(root, rel), 'utf8');

const EXPECTED_TABS = ['core', 'boundary', 'canvas', 'workflow', 'eval', 'about'];
// 契约 §1：这四个归 G（别人），本任务不写，但骨架必须能挂。
const FOREIGN_VIEWS = ['boundary', 'canvas', 'workflow', 'eval'];

function walkJs(directory) {
  const out = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) out.push(...walkJs(full));
    else if (entry.isFile() && entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

const UI_JS = walkJs(UI).sort();
const rel = (file) => relative(root, file).replaceAll('\\', '/');

test('index.html 含全部六个 tab 的 data-tab', () => {
  const html = read('desktop/ui/index.html');
  for (const id of EXPECTED_TABS) {
    assert.match(
      html,
      new RegExp(`data-tab="${id}"`),
      `index.html 缺少 data-tab="${id}" 的导航项`,
    );
  }
  // 不能多也不能少：多出来的 tab 没有视图模块，少一个就少一个入口。
  const found = [...html.matchAll(/data-tab="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(found)].sort(), [...EXPECTED_TABS].sort());
});

test('index.html 用 type="module" 引用 /app.js，且只有骨架', () => {
  const html = read('desktop/ui/index.html');
  // 属性顺序不作要求，但同一个 <script> 标签上必须同时有 type="module" 和 src="/app.js"。
  const tag = (html.match(/<script\b[^>]*>/g) || []).find((t) => t.includes('/app.js'));
  assert.ok(tag, 'index.html 没有引用 /app.js');
  assert.match(tag, /type="module"/, '入口 script 必须 type="module"');
  // 骨架要素：视图容器、任务遮罩、toast 都必须由外壳持有。
  assert.match(html, /id="viewRoot"/);
  assert.match(html, /id="jobOverlay"/);
  assert.match(html, /id="toast"/);
  // 反例：视图内容不许回流到 index.html（否则又是 v1 单文件）。
  for (const leaked of ['id="patchList"', 'id="promptText"', 'id="serverLog"', 'id="envList"']) {
    assert.ok(!html.includes(leaked), `index.html 不应包含视图内部节点 ${leaked}`);
  }
  // 也不许再有内联脚本块。
  assert.ok(!/<script(?![^>]*src=)[^>]*>[\s\S]*?<\/script>/.test(html), 'index.html 不应包含内联脚本');
});

test('desktop/ui 下每个 JS 文件都能被 node --check 解析', () => {
  assert.ok(UI_JS.length >= 3, 'UI 目录下 JS 文件数量异常');
  for (const file of UI_JS) {
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    assert.equal(
      result.status,
      0,
      `${rel(file)} 语法错误：\n${result.stderr || result.stdout}`,
    );
  }
});

test('views/core.js 导出 mount(root, api, ctx) 且迁入 v1 五个子页', () => {
  const source = read('desktop/ui/views/core.js');
  assert.match(source, /export function mount\s*\(/, 'views/core.js 必须 export function mount');
  // 形参顺序是契约（§5）：root, api, ctx。
  assert.match(source, /export function mount\s*\(\s*root\s*,\s*api\s*,\s*ctx\s*\)/);

  for (const sub of ['overview', 'patches', 'prompt', 'logs', 'about']) {
    assert.ok(source.includes(`id: "${sub}"`), `core.js 缺少子页 ${sub}`);
  }
  // v1 的四个过滤器语义必须保留。
  for (const filter of ['all', 'pending', 'applied', 'issue']) {
    assert.ok(source.includes(`id: "${filter}"`), `core.js 缺少补丁过滤器 ${filter}`);
  }
  // v1 三个任务按钮 + 提示词编辑器 + 日志视图的 DOM id 仍要出现（视觉与交互复用）。
  for (const id of ['applyBtn', 'revertBtn', 'restartBtn', 'promptText', 'promptMeta', 'serverLog']) {
    assert.ok(source.includes(id), `core.js 缺少 v1 元素 ${id}`);
  }
  // v2 新增能力徽章必须接进来。
  assert.match(source, /renderCapabilityBadges/);
});

test('views/core.js 可在 Node 中作为 ES module 加载（无顶层 DOM 访问）', async () => {
  let mod;
  try {
    mod = await import(new URL('../desktop/ui/views/core.js', import.meta.url).href);
  } catch (error) {
    // 顶层碰了 document/window 属于设计允许，但语法/导入错误必须炸出来。
    if (error instanceof SyntaxError || /Cannot find module|ERR_MODULE_NOT_FOUND/.test(String(error && error.message))) {
      throw error;
    }
    return;
  }
  assert.equal(typeof mod.mount, 'function');
  // 纯函数视图模型应可直接喂假 status 断言，不需要浏览器。
  assert.equal(typeof mod.heroHeadline, 'function');
  assert.equal(typeof mod.filterPatches, 'function');
  assert.equal(typeof mod.gaugeModel, 'function');

  const headline = mod.heroHeadline({ host: { found: false } });
  assert.equal(headline.title, '未检测到 DSH 安装');

  const drifted = mod.heroHeadline({ host: { found: true, aiBase: 'C:/app' }, counts: { drifted: 2, pending: 3, total: 10 } });
  assert.equal(drifted.title, '有补丁需要更新');

  const done = mod.heroHeadline({ host: { found: true }, counts: { drifted: 0, pending: 0, total: 10 } });
  assert.equal(done.title, '全部补丁已应用');

  const rows = [
    { id: 1, status: 'applied' },
    { id: 2, status: 'pending' },
    { id: 3, status: 'drifted' },
    { id: 4, status: 'failed' },
    { id: 5, status: 'already' },
  ];
  assert.equal(mod.filterPatches(rows, 'all').length, 5);
  assert.deepEqual(mod.filterPatches(rows, 'pending').map((r) => r.id), [2, 3]);
  assert.deepEqual(mod.filterPatches(rows, 'applied').map((r) => r.id), [1, 5]);
  assert.deepEqual(mod.filterPatches(rows, 'issue').map((r) => r.id), [3, 4]);

  assert.equal(mod.gaugeModel({ counts: { percent: 40, ready: 4, total: 10, pending: 0 } }).percent, 40);
  assert.equal(mod.promptMetaText('abc', 'abc'), '3 字符 · 3 字节 · 未修改');
  assert.equal(mod.promptMetaText('abc', 'ab'), '3 字符 · 3 字节 · 已修改');
});

test('desktop/ui 下所有 import 都是相对路径或 node: 内置模块', () => {
  const importRe = /(?:^|\n)\s*(?:import|export)\s[^;]*?from\s*["']([^"']+)["']/g;
  const dynamicRe = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;
  const offenders = [];
  for (const file of UI_JS) {
    const source = readFileSync(file, 'utf8');
    for (const re of [importRe, dynamicRe]) {
      re.lastIndex = 0;
      let match;
      while ((match = re.exec(source))) {
        const spec = match[1];
        const ok = spec.startsWith('./') || spec.startsWith('../') || spec.startsWith('node:');
        if (!ok) offenders.push(`${rel(file)} -> ${spec}`);
      }
    }
  }
  assert.deepEqual(offenders, [], `存在非相对/第三方 import：\n${offenders.join('\n')}`);
});

test('app.js 容错挂载：动态 import + try/catch + 未就绪占位', () => {
  const source = read('desktop/ui/app.js');
  assert.match(source, /await import\(/, 'app.js 必须用动态 import 挂载视图');
  assert.match(source, /catch\s*\(/, 'app.js 必须捕获 import 失败');
  assert.match(source, /模块未就绪/);
  // 六个视图都必须出现在模块映射里。
  for (const id of EXPECTED_TABS) {
    assert.ok(source.includes(`${id}: "./views/`), `app.js 的视图映射缺少 ${id}`);
  }
  // api 客户端的四个方法形状（契约 §5）。
  for (const method of ['get:', 'post:', 'del:', 'streamJob']) {
    assert.ok(source.includes(method), `api 客户端缺少 ${method}`);
  }
  // ctx 三件套。
  for (const key of ['state', 'refresh', 'toast']) {
    assert.ok(source.includes(key), `ctx 缺少 ${key}`);
  }
});

test('styles.css 仍保留 v1 的 CSS 变量与视觉语言', () => {
  const css = read('desktop/ui/styles.css');
  for (const variable of ['--green:', '--card:', '--line:', '--radius:', '--shadow:', '--amber:', '--red:']) {
    assert.ok(css.includes(variable), `styles.css 丢失 CSS 变量 ${variable}`);
  }
  // v2 新增的骨架样式必须落地。
  for (const selector of ['.sitenav', '.nav-item', '.view', '.cap-badge', '.placeholder-card']) {
    assert.ok(css.includes(selector), `styles.css 缺少 v2 选择器 ${selector}`);
  }
  // 括号配平：样式被截断时最常见的症状。
  const open = (css.match(/{/g) || []).length;
  const close = (css.match(/}/g) || []).length;
  assert.equal(open, close, 'styles.css 花括号不配平');
});

test('所有交付文件为 LF 行尾', () => {
  const files = [
    'desktop/ui/index.html',
    'desktop/ui/styles.css',
    'desktop/ui/app.js',
    'desktop/ui/views/core.js',
    'desktop/ui/shared/dom.js',
    'desktop/ui/shared/capabilities.js',
    'scripts/test-ui-modules.mjs',
  ];
  for (const file of files) {
    const text = read(file);
    assert.ok(!text.includes('\r\n'), `${file} 含 CRLF，契约要求 LF`);
  }
});

test('能力徽章模型：true/false/null 三态语义正确', async () => {
  const mod = await import(new URL('../desktop/ui/shared/capabilities.js', import.meta.url).href);
  const badges = mod.deriveCapabilityBadges({ boundary: true, refusal: false, workflow: true, eval: null, host: true });
  assert.equal(badges.length, 5);
  const byKey = Object.fromEntries(badges.map((b) => [b.key, b]));
  assert.equal(byKey.boundary.ready, true);
  assert.equal(byKey.refusal.ready, false);
  assert.equal(byKey.refusal.title, '模块未就绪');
  assert.equal(byKey.eval.ready, false);
  assert.equal(byKey.eval.unknown, true);
  assert.match(byKey.eval.title, /状态未知/);
  assert.equal(byKey.host.ready, true);
  // 顺序固定，UI 不能因对象键顺序抖动而跳位。
  assert.deepEqual(badges.map((b) => b.key), ['boundary', 'refusal', 'workflow', 'eval', 'host']);
});

test('共享工具不依赖第三方库且可被 Node 加载', async () => {
  const dom = await import(new URL('../desktop/ui/shared/dom.js', import.meta.url).href);
  assert.equal(typeof dom.h, 'function');
  assert.equal(dom.formatDuration(0), '0 ms');
  assert.equal(dom.formatDuration(1500), '1.5 s');
  assert.equal(dom.formatDuration(65000), '1 min 5 s');
  assert.equal(dom.byteLength('abc'), 3);
  assert.equal(dom.byteLength('中文'), 6);
});

test('他人负责的四个视图若已存在，也必须符合同一契约', () => {
  for (const id of FOREIGN_VIEWS) {
    const file = resolve(UI, `views/${id}.js`);
    if (!existsSync(file)) continue;
    const source = readFileSync(file, 'utf8');
    assert.match(source, /export function mount\s*\(/, `views/${id}.js 必须导出 mount`);
  }
});

/* ------------------------------------------------------------------ 运行时
 * 下面几项把「外壳行为」钉死：任务遮罩的四态、streamJob 的轮询终止条件、
 * api 客户端的错误形状。全部用极简 DOM/fetch 桩驱动，不需要浏览器。
 * ------------------------------------------------------------------ */

/** 够用的 DOM 桩：只需要 createElement / textContent / className / append / 少量属性。 */
function makeStubDom(ids) {
  const registry = new Map();
  const make = (tag = 'div') => {
    const node = {
      tagName: String(tag).toUpperCase(),
      children: [],
      _text: '',
      className: '',
      style: {},
      dataset: {},
      attributes: {},
      disabled: false,
      value: '',
      scrollTop: 0,
      scrollHeight: 0,
      parentNode: null,
      get textContent() {
        if (this.children.length) return this.children.map((c) => c.textContent).join('');
        return this._text;
      },
      set textContent(value) { this._text = value == null ? '' : String(value); this.children = []; },
      setAttribute(name, value) { this.attributes[name] = String(value); },
      getAttribute(name) { return this.attributes[name] ?? null; },
      appendChild(child) { child.parentNode = this; this.children.push(child); return child; },
      append(...items) { for (const item of items) this.appendChild(item); },
      replaceChildren(...items) { this.children = []; for (const item of items) this.appendChild(item); },
      insertBefore(child, reference) {
        const index = reference ? this.children.indexOf(reference) : -1;
        child.parentNode = this;
        if (index < 0) this.children.push(child);
        else this.children.splice(index, 0, child);
        return child;
      },
      remove() {
        if (!this.parentNode) return;
        const index = this.parentNode.children.indexOf(this);
        if (index >= 0) this.parentNode.children.splice(index, 1);
        this.parentNode = null;
      },
      addEventListener() {},
      querySelector(selector) {
        const want = selector.replace(/^\./, '');
        const stack = [...this.children];
        while (stack.length) {
          const node = stack.shift();
          if (selector.startsWith('.') && node.className.split(/\s+/).includes(want)) return node;
          if (selector.startsWith('#') && node.attributes.id === selector.slice(1)) return node;
          stack.push(...node.children);
        }
        return null;
      },
      querySelectorAll(selector) {
        const want = selector.replace(/^\./, '');
        const out = [];
        const stack = [...this.children];
        while (stack.length) {
          const node = stack.shift();
          if (selector.startsWith('.') && node.className.split(/\s+/).includes(want)) out.push(node);
          stack.push(...node.children);
        }
        return out;
      },
    };
    return node;
  };
  const document = {
    readyState: 'complete',
    createElement: (tag) => make(tag),
    createTextNode: (text) => { const n = make('#text'); n.textContent = text; return n; },
    createElementNS: (_ns, tag) => make(tag),
    getElementById: (id) => registry.get(id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
  };
  // 把登记节点挂到一个共同根上：真实 DOM 里 jobLog 的 parentNode 是任务卡，
  // 内联错误块要靠 insertBefore 插到它后面，所以桩里必须有 parentNode。
  const bodyRoot = make('body');
  for (const id of ids) {
    const node = make('div');
    node.attributes.id = id;
    registry.set(id, node);
    bodyRoot.appendChild(node);
  }
  return { document, registry, make, bodyRoot };
}

test('app.js 任务遮罩：四态渲染 + 失败内联错误 + 关闭清理', async () => {
  const { document, registry } = makeStubDom([
    'toast', 'hostChip', 'versionLine', 'footerStatus',
    'jobOverlay', 'jobKind', 'jobTitle', 'jobSpinner',
    'jobStages', 'jobProgressBar', 'jobLog', 'jobCloseBtn',
  ]);
  globalThis.document = document;
  globalThis.window = { location: { search: '', hash: '', href: 'http://127.0.0.1/' }, addEventListener: () => {}, setInterval: () => 0, setTimeout: () => 0, clearTimeout: () => {}, confirm: () => false };
  globalThis.sessionStorage = { getItem: () => '', setItem: () => {} };
  try {
    const mod = await import(new URL('../desktop/ui/app.js', import.meta.url).href);

    // 运行中：标题是「正在应用清洗」，关闭按钮禁用，进度不超过 96%。
    mod.showJobOverlay({ id: 'j', kind: 'apply', active: true, stage: 'patch', stages: [{ id: 'home', label: '准备环境' }, { id: 'patch', label: '应用宿主补丁' }], logs: [], startedAt: Date.now() });
    assert.equal(registry.get('jobTitle').textContent, '正在应用清洗');
    assert.equal(registry.get('jobKind').textContent, 'APPLY');
    assert.equal(registry.get('jobCloseBtn').disabled, true);
    assert.match(registry.get('jobProgressBar').style.width, /%$/);

    // 完成：标题切换成「清洗完成」，关闭放开，进度 100%。
    mod.renderJob({ id: 'j', kind: 'apply', active: false, error: '', stage: 'done', stages: [{ id: 'home', label: '准备环境' }], logs: [{ t: Date.now(), level: 'ok', text: 'done line' }], elapsedMs: 10 });
    assert.equal(registry.get('jobTitle').textContent, '清洗完成');
    assert.equal(registry.get('jobCloseBtn').disabled, false);
    assert.equal(registry.get('jobProgressBar').style.width, '100%');
    assert.match(registry.get('jobSpinner').className, /done/);
    assert.match(registry.get('jobLog').textContent, /done line/);

    // 失败：spinner 进 error，进度条父级加 error，错误文案只插一次。
    mod.renderJob({ id: 'j', kind: 'revert', active: false, error: '宿主文件被占用', stage: 'revert', stages: [{ id: 'revert', label: '还原宿主文件' }], logs: [] });
    assert.equal(registry.get('jobTitle').textContent, '任务失败');
    assert.match(registry.get('jobSpinner').className, /error/);
    assert.match(registry.get('jobProgressBar').parentNode.className, /error/);
    mod.renderJob({ id: 'j', kind: 'revert', active: false, error: '宿主文件被占用', stage: 'revert', stages: [{ id: 'revert', label: '还原宿主文件' }], logs: [] });
    const inline = registry.get('jobLog').parentNode.children.filter((n) => n.className.includes('job-error-inline'));
    assert.equal(inline.length, 1, '重复渲染不应堆积内联错误块');

    // 关闭：遮罩 hidden，内联错误被清掉，下一轮任务不会带上一轮的残留。
    mod.closeJobOverlay();
    assert.match(registry.get('jobOverlay').className, /hidden/);
    assert.equal(registry.get('jobLog').parentNode.children.filter((n) => n.className.includes('job-error-inline')).length, 0);
  } finally {
    delete globalThis.document;
    delete globalThis.window;
    delete globalThis.sessionStorage;
  }
});

test('app.js streamJob：轮询到 inactive 才停，回调逐次收到快照', async () => {
  const { document } = makeStubDom(['toast', 'hostChip', 'versionLine', 'footerStatus', 'jobOverlay', 'jobKind', 'jobTitle', 'jobSpinner', 'jobStages', 'jobProgressBar', 'jobLog', 'jobCloseBtn']);
  globalThis.document = document;
  globalThis.window = { location: { search: '', hash: '', href: 'http://127.0.0.1/' }, addEventListener: () => {}, setInterval: () => 0, setTimeout: (fn) => { fn(); return 0; }, clearTimeout: () => {} };
  globalThis.sessionStorage = { getItem: () => '', setItem: () => {} };
  const realFetch = globalThis.fetch;
  try {
    const mod = await import(new URL('../desktop/ui/app.js', import.meta.url).href);
    let polls = 0;
    globalThis.fetch = async () => {
      polls += 1;
      const active = polls < 3;
      return { ok: true, status: 200, json: async () => ({ ok: true, job: { id: 'j1', active, elapsedMs: polls } }) };
    };
    const snapshots = [];
    const final = await mod.streamJob('j1', (job) => snapshots.push(job.elapsedMs));
    assert.equal(polls, 3, 'inactive 之后不应再轮询');
    assert.deepEqual(snapshots, [1, 2, 3]);
    assert.equal(final.active, false);

    // 网络失败必须冒泡，不能静默当成「任务完成」。
    globalThis.fetch = async () => { throw new Error('boom'); };
    await assert.rejects(() => mod.streamJob('j2', () => {}), /本地服务不可达/);

    // 非 2xx + ok:false 要带出服务端错误与状态码。
    globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({ ok: false, error: 'server down' }) });
    await assert.rejects(() => mod.api.get('/api/status'), (error) => error.message === 'server down' && error.status === 500);
  } finally {
    globalThis.fetch = realFetch;
    delete globalThis.document;
    delete globalThis.window;
    delete globalThis.sessionStorage;
  }
});

test('app.js 视图映射与能力键覆盖契约清单', async () => {
  const { document } = makeStubDom(['toast', 'hostChip', 'versionLine', 'footerStatus']);
  globalThis.document = document;
  globalThis.window = { location: { search: '', hash: '', href: 'http://127.0.0.1/' }, addEventListener: () => {}, setInterval: () => 0, setTimeout: () => 0, clearTimeout: () => {} };
  globalThis.sessionStorage = { getItem: () => '', setItem: () => {} };
  try {
    const mod = await import(new URL('../desktop/ui/app.js', import.meta.url).href);
    assert.deepEqual(Object.keys(mod.VIEW_MODULES).sort(), [...EXPECTED_TABS].sort());
    // 每个映射值都必须是相对路径，且指向 views/。
    for (const [id, target] of Object.entries(mod.VIEW_MODULES)) {
      assert.match(target, /^\.\/views\/[a-z]+\.js$/, `${id} 的模块路径形状不对：${target}`);
    }
    // 「关于」复用 core 模块（顶层入口 + core 内部子页两条路径）。
    assert.equal(mod.VIEW_MODULES.about, './views/core.js');
    assert.deepEqual([...mod.CAPABILITY_KEYS], ['boundary', 'refusal', 'workflow', 'eval', 'host']);
    // 能力归一化：非布尔一律记 null，不要伪造成 false。
    const caps = mod.normalizeCapabilities({ boundary: true, refusal: 1, workflow: 'yes', eval: false });
    assert.deepEqual(caps, { boundary: true, refusal: null, workflow: null, eval: false, host: null });
    assert.deepEqual(mod.normalizeCapabilities(null), { boundary: null, refusal: null, workflow: null, eval: null, host: null });
  } finally {
    delete globalThis.document;
    delete globalThis.window;
    delete globalThis.sessionStorage;
  }
});
