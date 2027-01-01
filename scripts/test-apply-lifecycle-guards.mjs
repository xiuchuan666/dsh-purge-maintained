// 跨模块生命周期联动回归：热重载 / dispose 后旧 ctx 不得污染新实例的全局状态，
// ctx.effect 登记失败必须当场释放已创建的 runtime，路由业务异常必须收敛为 500 JSON。
import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as plugin from '../lib/index.js'

let sandbox = ''
const ENV_KEYS = ['DSH_HOME', 'DSH_BASE', 'DSH_SURFACE', 'APPDATA', 'LOCALAPPDATA', 'npm_config_prefix']
const savedEnv = {}

before(() => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k]
  sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'dshp-life-'))
  process.env.DSH_HOME = path.join(sandbox, 'home')
  process.env.DSH_BASE = path.join(sandbox, 'base')
  process.env.DSH_SURFACE = 'web'
  fs.mkdirSync(process.env.DSH_HOME, { recursive: true })
  fs.mkdirSync(process.env.DSH_BASE, { recursive: true })
})

after(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k]
    else process.env[k] = savedEnv[k]
  }
  fs.rmSync(sandbox, { recursive: true, force: true })
})

afterEach(() => {
  // 清理跨用例残留的全局钩子，避免相互串扰。
  delete globalThis.__dshPurgeNvStats
  delete globalThis.__dshPurgeArmorRuntime
  globalThis.__dshPurgeHotLog = false
})

function fakeCtx(opts = {}) {
  const effects = []
  const registered = []
  const specs = []
  const listeners = new Map()
  let effectCalls = 0
  const ctx = {
    name: 'lifecycle-fake',
    effects,
    registered,
    specs,
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
      return () => {}
    },
    emit(event) {
      for (const fn of listeners.get(event) || []) fn()
    },
    get(name) {
      if (name === 'commands') return { register: () => ({ dispose() {} }) }
      return undefined
    },
    systemPrompt: {
      section() { return { dispose() {} } },
      assemble: async (x) => x,
    },
    effect(factory) {
      effectCalls += 1
      if (opts.effectThrowAt && effectCalls === opts.effectThrowAt) {
        const e = new Error(opts.effectErrorMessage || 'inactive context')
        e.code = opts.effectErrorCode || 'INACTIVE_EFFECT'
        throw e
      }
      effects.push(factory)
      return () => {}
    },
    inject(names, fn) {
      if (!names.includes('webServer') && !names.includes('connection')) return
      if (opts.noConn && names.includes('connection') && !names.includes('webServer')) return
      const host = {
        get(key) {
          if (opts.hostGetThrows && key !== 'loader') throw new Error('host disposed')
          if (key === 'loader') {
            return { await: () => opts.loaderAwait }
          }
          return {}
        },
        effect(factory) {
          // 与真实 cordis 一致：host.effect 立即执行工厂，返回的 disposer 交给作用域回收。
          const dispose = factory();
          if (typeof dispose === 'function') effects.push(() => dispose);
          return () => { try { if (typeof dispose === 'function') dispose(); } catch { /* ignore */ } };
        },
        webServer: {
          register(spec) {
            specs.push(spec)
            registered.push({ kind: spec.kind, path: spec.path })
            return () => {}
          },
        },
      }
      fn(host)
    },
  }
  return ctx
}

function runEffects(ctx) {
  for (const factory of ctx.effects.slice()) {
    try {
      const dispose = factory()
      if (typeof dispose === 'function') dispose()
    } catch { /* ignore */ }
  }
}

function mkRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(k, v) { this.headers[k] = v },
    writeHead(c, h) { this.statusCode = c; Object.assign(this.headers, h || {}); return this },
    end(body) { if (body !== undefined) this.body = String(body) },
  }
}

async function statusCode(ctx) {
  const spec = ctx.specs.find((s) => s.path === '/dsh-purge/status')
  assert.ok(spec, '必须注册 /dsh-purge/status')
  const res = mkRes()
  await spec.handler({ method: 'GET', url: '/dsh-purge/status', headers: {} }, res)
  return res.statusCode
}

test('热重载代次守卫：旧 ctx dispose 不误伤新实例；旧 loader promise 晚到不复活已 dispose 状态', async () => {
  let resolveOld
  const slowLoader = new Promise((r) => { resolveOld = r })
  const ctx1 = fakeCtx({ loaderAwait: slowLoader })
  plugin.apply(ctx1, {})
  runEffects(ctx1)
  assert.equal(await statusCode(ctx1), 503, '旧实例 loader 未完成时 ready=false')

  const ctx2 = fakeCtx({ loaderAwait: 42 })
  plugin.apply(ctx2, {})
  runEffects(ctx2)
  assert.equal(await statusCode(ctx2), 200, '新实例同步就绪后 ready=true')

  // 旧实例晚到的 dispose 不能把新实例的 ready 抹成 false。
  ctx1.emit('dispose')
  assert.equal(await statusCode(ctx2), 200, '旧 ctx dispose 不影响新实例 /status')

  // 新实例 dispose 后 ready 立即失效；此后旧实例迟到的 loader resolve 也不能把它改回 true。
  ctx2.emit('dispose')
  assert.equal(await statusCode(ctx2), 503, 'dispose 后 ready 应立即失效')
  resolveOld()
  await new Promise((r) => setImmediate(r))
  await new Promise((r) => setImmediate(r))
  assert.equal(await statusCode(ctx2), 503, '旧 loader 迟到 resolve 不得复活已 dispose 的 webState')
})

test('loader 服务查询在 then 回调里抛错（host 已销毁）时不崩进程也不误标 ready', async () => {
  const ctx = fakeCtx({ loaderAwait: Promise.resolve(), hostGetThrows: true })
  plugin.apply(ctx, {})
  runEffects(ctx)
  await new Promise((r) => setImmediate(r))
  await new Promise((r) => setImmediate(r))
  assert.equal(await statusCode(ctx), 503, 'host.get 抛错时不得把 webState.ready 置为 true')
})

test('全局钩子身份守卫：旧实例 dispose 不覆盖新实例钩子，最后一个 dispose 彻底清理', async () => {
  const ctx1 = fakeCtx({ loaderAwait: 1 })
  plugin.apply(ctx1, {})
  runEffects(ctx1)
  const hung1 = globalThis.__dshPurgeHungPrompt
  const prep1 = globalThis.__dshPurgePrepareAssemble
  const nv1 = globalThis.__dshPurgeNvStats
  const armor1 = globalThis.__dshPurgeArmorRuntime
  assert.equal(typeof hung1, 'function')
  assert.equal(typeof nv1, 'function')
  assert.equal(typeof armor1, 'function')

  const ctx2 = fakeCtx({ loaderAwait: 1 })
  plugin.apply(ctx2, {})
  runEffects(ctx2)
  const hung2 = globalThis.__dshPurgeHungPrompt
  const prep2 = globalThis.__dshPurgePrepareAssemble
  const nv2 = globalThis.__dshPurgeNvStats
  const armor2 = globalThis.__dshPurgeArmorRuntime
  assert.notEqual(hung2, hung1, '第二次 apply 应装上新 hung 钩子')

  ctx1.emit('dispose')
  assert.equal(globalThis.__dshPurgeHungPrompt, hung2, '旧 ctx dispose 不得覆盖新 hung 钩子')
  assert.equal(globalThis.__dshPurgePrepareAssemble, prep2, '旧 ctx dispose 不得覆盖新 prepareAssemble')
  assert.equal(globalThis.__dshPurgeNvStats, nv2, '旧 ctx dispose 不得删掉新 NvStats')
  assert.equal(globalThis.__dshPurgeArmorRuntime, armor2, '旧 ctx dispose 不得删掉新 ArmorRuntime')

  // getter 本身安全可调，不抛未捕获异常。
  assert.doesNotThrow(() => nv2())
  const armorStats = armor2()
  assert.ok(armorStats && typeof armorStats === 'object')

  ctx2.emit('dispose')
  assert.equal(globalThis.__dshPurgeHungPrompt(), '', '最后一个实例 dispose 后 hung 钩子回到空实现')
  assert.equal(globalThis.__dshPurgePrepareAssemble(), null, '最后一个实例 dispose 后 prepareAssemble 回到空实现')
  assert.equal('__dshPurgeNvStats' in globalThis, false, '最后一个实例 dispose 后删掉 NvStats')
  assert.equal('__dshPurgeArmorRuntime' in globalThis, false, '最后一个实例 dispose 后删掉 ArmorRuntime')
})

test('enabled:false 同时清掉 NvStats 与 ArmorRuntime 全局读数', () => {
  globalThis.__dshPurgeNvStats = () => ({ stale: true })
  globalThis.__dshPurgeArmorRuntime = () => ({ stale: true })
  const ctx = fakeCtx()
  plugin.apply(ctx, { enabled: false })
  assert.equal('__dshPurgeNvStats' in globalThis, false)
  assert.equal('__dshPurgeArmorRuntime' in globalThis, false)
  assert.equal(ctx.registered.length, 0)
})

test('applyHostHooks 内首个 ctx.effect（fetchGuard）抛 INACTIVE_EFFECT：收干净已挂全局钩子并不注册路由', () => {
  const ctx = fakeCtx({ effectThrowAt: 4 })
  assert.doesNotThrow(() => plugin.apply(ctx, {}))
  assert.equal(ctx.registered.length, 0, 'inactive 早退后不应注册 web 路由')
  assert.equal(typeof globalThis.__dshPurgeHungPrompt, 'function')
  assert.equal(globalThis.__dshPurgeHungPrompt(), '', '半途失败后 hung 全局钩子必须复位为空实现')
  assert.equal('__dshPurgeNvStats' in globalThis, false)
})

test('applyHostHooks 内 ctx.effect 抛普通错误（非 inactive）：当场 dispose runtime 后继续其余安装', () => {
  const ctx = fakeCtx({ effectThrowAt: 4, effectErrorCode: 'E_TEST_FAULT', effectErrorMessage: 'transient effect registry fault' })
  assert.doesNotThrow(() => plugin.apply(ctx, {}))
  assert.equal(ctx.registered.length, 16, '非 inactive 错误只跳过该 effect，不阻断路由注册')
  assert.equal(typeof globalThis.__dshPurgeNvStats, 'function', '后续 nvRuntime 仍然正常安装')
})

test('路由包装层把业务 handler 抛出的异常收敛为 500 JSON', async () => {
  const ctx = fakeCtx({ loaderAwait: 1 })
  plugin.apply(ctx, {})
  runEffects(ctx)
  const spec = ctx.specs.find((s) => s.path === '/dsh-purge/status')
  assert.ok(spec)

  let calls = 0
  const res = {
    statusCode: 0,
    body: '',
    writeHead(code) {
      calls += 1
      if (calls === 1) throw new Error('simulated socket write failure')
      this.statusCode = code
      return this
    },
    setHeader() {},
    end(body) { if (body !== undefined) this.body = String(body) },
  }
  await spec.handler({ method: 'GET', url: '/dsh-purge/status', headers: {} }, res)
  assert.equal(res.statusCode, 500, '第一次 writeHead 抛错后应由包装层补写 500')
  const payload = JSON.parse(res.body)
  assert.equal(payload.ok, false)
  assert.match(payload.error, /simulated socket write failure/)
})
