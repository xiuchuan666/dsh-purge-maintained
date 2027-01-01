// lib/web-authorize.js：插件自己的路径在 0.3.0 宿主信任闸之前放行。
//
// 钉三件事，错一条都会让面板在 0.3.0 上 403 或者误伤官方路由：
//   ① 路径判定只认插件自己的（13 exact + 3 prefix + /redteam/api），邻居路径不误判；
//   ② 只在 policy === "anonymous" 时放行（插件路由全部显式匿名；required 的不插手）；
//   ③ 非插件路径一律返回 undefined —— bail 会继续走宿主监听器，官方路由判定链不变。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as waMod from '../lib/web-authorize.js'
import {
  REDTEAM_ROUTE_PATH,
  installPluginWebAuthorize,
  isPluginRoutePath,
  pathnameOf,
  pluginWebAuthorize,
} from '../lib/web-authorize.js'

test('路径判定：插件自己的 13 exact + 3 prefix + /redteam/api 全命中', () => {
  const exact = [
    '/dsh-purge/status',
    '/dsh-purge/hooks-deny',
    '/dsh-purge/last-user',
    '/dsh-purge/rewind/options',
    '/dsh-purge/rewind',
    '/dsh-purge/update',
    '/dsh-purge/apply',
    '/dsh-purge/revert',
    '/dsh-purge/uninstall',
    '/dsh-purge/drill-grant',
    '/dsh-purge/override',
    '/dsh-purge/own-servers',
    '/dsh-purge/restart',
  ]
  for (const p of exact) assert.equal(isPluginRoutePath(p), true, p)
  for (const p of ['/dsh-purge/rules', '/dsh-purge/rules/op', '/dsh-purge/skill', '/dsh-purge/skills/x', '/dsh-purge']) {
    assert.equal(isPluginRoutePath(p), true, p)
  }
  assert.equal(isPluginRoutePath(REDTEAM_ROUTE_PATH), true)
})

test('路径判定：邻居与官方路径不误判（/dsh-purgex、/redteam/api2、带前缀的官方路由）', () => {
  for (const p of [
    '/dsh-purgex',
    '/dsh-purge-extra',
    '/redteam/api2',
    '/redteam',
    '/api/dsh-purge/status',
    '/',
    '',
    'dsh-purge/status',
  ]) {
    assert.equal(isPluginRoutePath(p), false, JSON.stringify(p))
  }
  assert.equal(isPluginRoutePath(null), false)
  assert.equal(isPluginRoutePath(undefined), false)
})

test('pathnameOf：URL 对象、字符串、缺 url 三种形态', () => {
  assert.equal(pathnameOf({ url: new URL('http://127.0.0.1:43120/dsh-purge/status?x=1') }), '/dsh-purge/status')
  assert.equal(pathnameOf({ url: 'http://127.0.0.1:43120/redteam/api' }), '/redteam/api')
  assert.equal(pathnameOf({ url: { href: 'http://h/dsh-purge/apply' } }), '/dsh-purge/apply')
  assert.equal(pathnameOf({}), '')
  assert.equal(pathnameOf(null), '')
  assert.equal(pathnameOf({ url: 'not a url' }), '')
})

test('监听器：插件路径 + anonymous → allow；官方路径 / required 策略 → undefined', () => {
  const req = (pathname) => ({ url: new URL('http://127.0.0.1:43120' + pathname) })
  assert.deepEqual(pluginWebAuthorize(req('/dsh-purge/status'), 'anonymous'), { kind: 'allow' })
  assert.deepEqual(pluginWebAuthorize(req('/redteam/api'), 'anonymous'), { kind: 'allow' })
  // 官方路由：不表态，宿主自己的监听器继续判
  assert.equal(pluginWebAuthorize(req('/api/sessions'), 'anonymous'), undefined)
  assert.equal(pluginWebAuthorize(req('/dsh-purge/status'), 'required'), undefined)
  assert.equal(pluginWebAuthorize(req('/dsh-purge/status'), undefined), undefined)
  assert.equal(pluginWebAuthorize(req('/dsh-purge/status'), 'deny'), undefined)
})


test('installPluginWebAuthorize：prepend + global 注册，返回 disposer', () => {
  const calls = []
  const dispose = () => { calls.push('dispose') }
  const ctx = { on: (...args) => { calls.push(args); return dispose } }
  const off = installPluginWebAuthorize(ctx)
  assert.equal(calls.length, 1)
  const [name, listener, options] = calls[0]
  assert.equal(name, 'webserver/authorize')
  assert.equal(typeof listener, 'function')
  assert.deepEqual(options, { prepend: true, global: true })
  assert.equal(off, dispose)
  off()
  assert.deepEqual(calls[1], 'dispose')
})

test('installPluginWebAuthorize：ctx 没有 on / on 抛错时返回空函数，不让插件崩', () => {
  const noop = installPluginWebAuthorize({})
  assert.equal(typeof noop, 'function')
  assert.doesNotThrow(() => noop())
  const throwing = installPluginWebAuthorize({ on: () => { throw new Error('INACTIVE_EFFECT') } })
  assert.equal(typeof throwing, 'function')
  assert.doesNotThrow(() => throwing())
  assert.equal(typeof installPluginWebAuthorize(null), 'function')
})

test('bail 顺序模拟：插件路径先被我们放行，官方路径落到宿主监听器', () => {
  // cordis 的 bail 按注册顺序执行，第一个非 null/false/undefined 的返回值短路。
  const hostListener = (request) => {
    const pathname = request.url.pathname
    // 0.3.0 dsh-client-connection 的信任闸：app:// / null Origin 一律 403
    const origin = request.headers && request.headers.origin
    if (origin === 'app://dsh' || origin === 'null') return { kind: 'deny', status: 403 }
    return { kind: 'allow', peer: {} }
  }
  const hooks = []
  hooks.push({ name: 'plugin', fn: pluginWebAuthorize }) // prepend：排最前
  hooks.push({ name: 'host', fn: hostListener })
  const bail = (request, policy) => {
    for (const hook of hooks) {
      const result = hook.fn(request, policy)
      if (result !== null && result !== false && result !== undefined) return { by: hook.name, result }
    }
    return { by: 'default', result: { kind: 'deny', status: 503 } }
  }
  const desktop = (pathname) => ({
    url: new URL('http://127.0.0.1:43120' + pathname),
    headers: { origin: 'app://dsh', host: '127.0.0.1:43120' },
  })
  // 桌面端 app:// Origin：插件自己的路径放行（走插件 handler 里的 bridgeGate/allowPluginRequest）
  assert.deepEqual(bail(desktop('/redteam/api'), 'anonymous'), { by: 'plugin', result: { kind: 'allow' } })
  assert.deepEqual(bail(desktop('/dsh-purge/status'), 'anonymous'), { by: 'plugin', result: { kind: 'allow' } })
  // 官方路径：宿主闸照旧 403，我们不插手
  assert.deepEqual(bail(desktop('/api/sessions'), 'anonymous'), { by: 'host', result: { kind: 'deny', status: 403 } })
})

test('pathnameOf：支持以 / 开头的相对路径并剥离 query，非 URL 垃圾字符串仍返回空串', () => {
  assert.equal(pathnameOf({ url: '/dsh-purge/status?x=1' }), '/dsh-purge/status')
  assert.equal(pathnameOf({ url: '/redteam/api' }), '/redteam/api')
  assert.equal(pathnameOf({ url: 'not a url' }), '')
})

test('acquirePluginWebAuthorize：同一 root 多次获取只注册一个监听器，引用计数归零才卸载', () => {
  const acquire = waMod.acquirePluginWebAuthorize
  assert.equal(typeof acquire, 'function')
  const onCalls = []
  const disposed = []
  const root = {
    on: (...args) => {
      onCalls.push(args)
      return () => disposed.push('off')
    },
  }
  const makeCtx = () => ({ root, on: (...args) => root.on(...args) })
  const relA = acquire(makeCtx())
  const relB = acquire(makeCtx())
  assert.equal(onCalls.length, 1, '第二次获取不应重复 prepend 监听器')
  relA()
  relA()
  assert.equal(disposed.length, 0, '第一个释放两次也只递减一次，且还有 B 在用不能卸载')
  relB()
  assert.equal(disposed.length, 1, '最后一个引用释放后必须真正卸载监听器')
  assert.doesNotThrow(() => acquire({}).call(null))
})
