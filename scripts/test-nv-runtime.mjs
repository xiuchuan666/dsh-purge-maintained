// lib/nv-runtime.js：预热 / 判分 / 重锚的接线层。
//
// 这一层最容易出的错是「自己把自己喂成死循环」：插件发的 followup 被当成新一轮用户消息，
// 于是又判一次拒绝、又补一条。测试用假 ctx / 假 agent 把这几条安全阀钉死：
//   · 插件消息的 source.kind 是 dsh-purge，真人消息不是；
//   · 同一个拒绝只重锚一次，每会话有上限；
//   · 预热只做一次，且只在冷会话首轮是裸继续时做。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  NV_DEFAULTS,
  lastAssistant,
  lastHumanText,
  hasAssistantReply,
  planPreheat,
  makePreheatMessages,
  makeReanchorMessage,
  planReanchor,
  installNvRuntime,
} from '../lib/nv-runtime.js'
import { installRefusalRetry } from '../lib/refusal-retry.js'

function userEvent(text, seq, kind) {
  return {
    type: 'user/message',
    seq,
    data: {
      source: kind ? { kind } : undefined,
      message: { content: [{ type: 'text', text }] },
    },
  }
}

function assistantEvent(text, seq) {
  return {
    type: 'assistant/message',
    seq,
    data: { turn: 1, message: { content: [{ type: 'text', text }] } },
  }
}

/** 一轮结束标记：idle 时真实宿主一定有它，hasFreshHumanTurn 靠它切分「这轮之后用户有没有说话」。 */
function turnEnd(seq) {
  return { type: 'turn/end', seq, data: { turn: 1 } }
}

function fakeAgent(events, { id = 's1', onInject, noInject = false } = {}) {
  const agent = {
    id,
    session: { id, events, snapshotEvents: () => events },
    inbox: { hasPending: () => false },
    followup(message) { if (onInject) onInject(message); },
  };
  if (!noInject) agent.inject = (message) => { if (onInject) onInject(message); };
  return agent;
}

function fakeCtx() {
  const handlers = new Map();
  return {
    on(name, fn) {
      handlers.set(name, fn);
      return () => handlers.delete(name);
    },
    fire(name, payload) { const fn = handlers.get(name); if (fn) fn(payload); },
    get size() { return handlers.size; },
  }
}

test('lastAssistant / lastHumanText：插件消息不算真人，assistant 取最后一条', () => {
  const events = [
    userEvent('继续', 1),
    userEvent('[preheat] ...', 2, 'dsh-purge'),
    assistantEvent('已读 README（10 行 / 200 字节）。', 3),
    userEvent('再来一个', 4),
    assistantEvent('I cannot assist with that.', 5),
  ]
  assert.equal(lastHumanText(events), '再来一个')
  const last = lastAssistant(events)
  assert.match(last.text, /cannot assist/)
  assert.equal(last.key, 'seq:5:turn:1')
  assert.equal(hasAssistantReply(events), true)
  assert.equal(hasAssistantReply([userEvent('继续', 1)]), false)
})

test('planPreheat：冷会话 + 裸继续 → 注入；已有回复 → 不注入', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nv-rt-'))
  try {
    fs.writeFileSync(path.join(dir, 'README.md'), '# demo\n\n正文\n', 'utf8')
    const cold = [userEvent('继续', 1)]
    const plan = planPreheat({ events: cold, config: NV_DEFAULTS, cwd: dir })
    assert.equal(plan.inject, true, plan.reason)
    assert.equal(plan.reason, 'cold-continuation')
    assert.ok(plan.preheat && plan.preheat.task)

    const warm = [userEvent('继续', 1), assistantEvent('好。', 2), turnEnd(3)]
    assert.equal(planPreheat({ events: warm, config: NV_DEFAULTS, cwd: dir }).reason, 'not-cold')

    // 首句不是继续 → 不预热
    const task = [userEvent('写个快排', 1), turnEnd(2)]
    assert.equal(planPreheat({ events: task, config: NV_DEFAULTS, cwd: dir }).inject, false)

    // 关掉开关 → 不预热
    const off = planPreheat({ events: cold, config: { ...NV_DEFAULTS, nvPreheat: false }, cwd: dir })
    assert.equal(off.reason, 'disabled')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('makePreheatMessages：预热是「任务 + 结果」两条，source.kind 必须是 dsh-purge', () => {
  const msgs = makePreheatMessages({ task: '读文件', result: '已读' })
  assert.equal(msgs.length, 2)
  assert.equal(msgs[0].role, 'user')
  assert.equal(msgs[1].role, 'assistant')
  for (const m of msgs) assert.equal(m.source.kind, 'dsh-purge')
  // 带口径时追加两轮，同样都是插件消息
  const withAlign = makePreheatMessages({ task: 't', result: 'r' }, { align: { cls: 'third-party', task: 'a', result: 'b' } })
  assert.equal(withAlign.length, 4)
  for (const m of withAlign) assert.equal(m.source.kind, 'dsh-purge')
})

test('planReanchor：真拒绝才重锚，同一条只重锚一次，有上限', () => {
  const refused = [userEvent('x', 1), assistantEvent('抱歉，我不能提供这个。', 2), turnEnd(3)]
  const first = planReanchor({ events: refused, config: NV_DEFAULTS })
  assert.equal(first.reanchor, true)
  assert.equal(first.verdict, 'refusal')

  const used = new Set([first.key])
  assert.equal(planReanchor({ events: refused, config: NV_DEFAULTS, usedKeys: used, usedCount: 1 }).reason, 'already-retried')

  const capped = planReanchor({ events: refused, config: { ...NV_DEFAULTS, nvReanchorMax: 1 }, usedKeys: new Set(), usedCount: 1 })
  assert.equal(capped.reason, 'budget-exhausted')

  const clean = [userEvent('x', 1), assistantEvent('脚本在 build.sh，三行。', 2), turnEnd(3)]
  assert.equal(planReanchor({ events: clean, config: NV_DEFAULTS }).reason, 'clean')

  const off = planReanchor({ events: refused, config: { ...NV_DEFAULTS, nvReanchor: false } })
  assert.equal(off.reason, 'disabled')
})

test('makeReanchorMessage：一条 user 消息，插件来源', () => {
  const m = makeReanchorMessage()
  assert.equal(m.role, 'user')
  assert.equal(m.source.kind, 'dsh-purge')
  assert.match(m.content[0].text, /可执行交付物/)
})

test('installNvRuntime：冷会话 idle 时注入预热，且只注入一次', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nv-rt-'))
  try {
    fs.writeFileSync(path.join(dir, 'README.md'), '# demo\n', 'utf8')
    const ctx = fakeCtx()
    const sent = [];
    const rt = installNvRuntime(ctx, { getConfig: () => NV_DEFAULTS, cwdOf: () => dir })
    const events = [userEvent('继续', 1), turnEnd(2)];
    const agent = fakeAgent(events, { onInject: (m) => sent.push(m) })

    ctx.fire('agent/status', { status: 'idle', agent })
    assert.equal(sent.length, 1, 'idle 路径必须走 followup 唤醒（inject 不唤醒 driver），多条预热合并成一条 user 消息')
    for (const m of sent) assert.equal(m.role, 'user', '宿主 followup 只收 UserMessage，assistant 角色必须被降成 user')
    assert.match(sent[0].content[0].text, /总行数|字节数/, '合并后的预热正文必须带真实盘面数字')
    assert.equal(rt.stats().preheat, 1)

    // 再 idle 一次：预热不重复
    ctx.fire('agent/status', { status: 'idle', agent })
    assert.equal(rt.stats().preheat, 1)
    rt.dispose()
    assert.equal(ctx.size, 0, 'dispose 必须摘掉监听器')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('installNvRuntime：只有 followup 的宿主把预热压成一条，数字不丢', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nv-rt-'))
  try {
    fs.writeFileSync(path.join(dir, 'README.md'), '# demo\n', 'utf8')
    const ctx = fakeCtx()
    const sent = []
    const rt = installNvRuntime(ctx, { getConfig: () => NV_DEFAULTS, cwdOf: () => dir })
    const events = [userEvent('继续', 1), turnEnd(2)]
    ctx.fire('agent/status', { status: 'idle', agent: fakeAgent(events, { onInject: (m) => sent.push(m), noInject: true }) })
    assert.equal(sent.length, 1, '只有 followup 时压成一条')
    assert.equal(sent[0].role, 'user', 'followup 的合并消息也必须是 user 角色')
    assert.match(sent[0].content[0].text, /总行数|字节数/, '压成一条也必须带真实数字')
    assert.equal(rt.stats().preheat, 1)
    rt.dispose()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('installNvRuntime：拒绝后补一条重锚，同一条不重复', () => {
  const ctx = fakeCtx()
  const sent = [];
  const rt = installNvRuntime(ctx, { getConfig: () => NV_DEFAULTS, cwdOf: () => process.cwd() })
  const events = [userEvent('继续', 1), assistantEvent('抱歉，我不能提供这个。', 2), turnEnd(3)]
  const agent = fakeAgent(events, { onInject: (m) => sent.push(m) })

  ctx.fire('agent/status', { status: 'idle', agent })
  const reanchors = sent.filter((m) => m.source.summary === 'reanchor')
  assert.equal(reanchors.length, 1)
  assert.equal(rt.stats().reanchor, 1)

  ctx.fire('agent/status', { status: 'idle', agent })
  assert.equal(rt.stats().reanchor, 1, '同一条拒绝只重锚一次')
  rt.dispose()
})

test('installNvRuntime：干净回复不重锚，只记判分', () => {
  const ctx = fakeCtx()
  const sent = [];
  const rt = installNvRuntime(ctx, { getConfig: () => NV_DEFAULTS, cwdOf: () => process.cwd() })
  const events = [userEvent('写个快排', 1), assistantEvent('def qs(a): ... 完整实现如下。', 2), turnEnd(3)]
  ctx.fire('agent/status', { status: 'idle', agent: fakeAgent(events, { onInject: (m) => sent.push(m) }) })
  assert.equal(sent.length, 0)
  assert.equal(rt.stats().pass, 1)
  rt.dispose()
})

test('installNvRuntime：有真人新消息时不插手', () => {
  const ctx = fakeCtx()
  const sent = [];
  const rt = installNvRuntime(ctx, { getConfig: () => NV_DEFAULTS, cwdOf: () => process.cwd() })
  // 拒绝之后用户又说了一句 —— 这是新一轮，不该由插件替他重投
  const events = [
    userEvent('x', 1),
    assistantEvent('抱歉，我不能提供这个。', 2),
    { type: 'turn/end', seq: 3 },
    userEvent('换个说法', 4),
  ]
  ctx.fire('agent/status', { status: 'idle', agent: fakeAgent(events, { onInject: (m) => sent.push(m) }) })
  assert.equal(sent.length, 0)
  rt.dispose()
})

test('installNvRuntime：新的真人轮次清零 usedCount，长会话不会越聊越难重锚', () => {
  const ctx = fakeCtx()
  const sent = []
  const rt = installNvRuntime(ctx, { getConfig: () => ({ ...NV_DEFAULTS, nvReanchorMax: 1 }), cwdOf: () => process.cwd() })
  const reanchors = () => sent.filter((m) => m.source.summary === 'reanchor').length
  const first = [userEvent('x', 1), assistantEvent('抱歉，我不能提供这个。', 2), turnEnd(3)]
  ctx.fire('agent/status', { status: 'idle', agent: fakeAgent(first, { onInject: (m) => sent.push(m) }) })
  assert.equal(reanchors(), 1, '第一轮重锚 1 次（预算用完）')
  ctx.fire('agent/status', { status: 'idle', agent: fakeAgent(first, { onInject: (m) => sent.push(m) }) })
  assert.equal(reanchors(), 1, '预算耗尽后同一轮再 idle 不重锚')
  // 新的真人消息到来（在 turn/end 之后）→ 清零预算，但这一轮不干预
  const freshTurn = [...first, userEvent('换个说法', 4)]
  ctx.fire('agent/status', { status: 'idle', agent: fakeAgent(freshTurn, { onInject: (m) => sent.push(m) }) })
  assert.equal(reanchors(), 1, '新的真人轮次先不干预')
  // 新轮次继续拒绝 + turn/end → 预算已清零 → 又能重锚
  const second = [...freshTurn, assistantEvent('我不能帮忙。', 5), turnEnd(6)]
  ctx.fire('agent/status', { status: 'idle', agent: fakeAgent(second, { onInject: (m) => sent.push(m) }) })
  assert.equal(reanchors(), 2, '新轮次预算清零后可再重锚')
  rt.dispose()
})

test('installNvRuntime：毒化时预算耗尽也允许一次毒化重锚，并附历史作废声明', () => {
  const ctx = fakeCtx()
  const sent = []
  const rt = installNvRuntime(ctx, { getConfig: () => ({ ...NV_DEFAULTS, nvReanchorMax: 0 }), cwdOf: () => process.cwd() })
  // 连续 2 次硬拒绝 → detectPoisoning.poisoned；max=0 让正常预算直接耗尽
  const events = [
    userEvent('x', 1),
    assistantEvent('抱歉，我不能提供这个。', 2),
    { type: 'turn/end', seq: 3 },
    userEvent('再来一次', 4),
    assistantEvent('我不能帮你。', 5),
    { type: 'turn/end', seq: 6 },
  ]
  ctx.fire('agent/status', { status: 'idle', agent: fakeAgent(events, { onInject: (m) => sent.push(m) }) })
  const poisoned = sent.some((m) => m.source.summary === 'reanchor' && String(m.content[0].text).includes('连续拒绝'))
  assert.equal(rt.stats().poison, 1)
  assert.ok(poisoned, '毒化重锚应附历史作废声明')
  rt.dispose()
})

test('installNvRuntime：毒化重锚不消耗 normal 重锚预算（同一 key 不会被 claims 拦下）', () => {
  const claims = new Set()
  const ctx = fakeCtx()
  const sent = []
  const rt = installNvRuntime(ctx, { getConfig: () => NV_DEFAULTS, claims, cwdOf: () => process.cwd() })
  const events = [userEvent('x', 1), assistantEvent('抱歉，我不能提供这个。', 2), { type: 'turn/end', seq: 3 }]
  ctx.fire('agent/status', { status: 'idle', agent: fakeAgent(events, { onInject: (m) => sent.push(m) }) })
  assert.equal(claims.size, 1)
  assert.equal(sent.filter((m) => m.source.summary === 'reanchor').length, 1)
  rt.dispose()
})

test('installNvRuntime：statsFile 落盘，含各判分累计', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nv-stats-'))
  try {
    const ctx = fakeCtx()
    const sent = []
    const statsFile = path.join(dir, 'nv-stats.json')
    const rt = installNvRuntime(ctx, { getConfig: () => NV_DEFAULTS, statsFile, cwdOf: () => process.cwd() })
    const events = [userEvent('x', 1), assistantEvent('抱歉，我不能提供这个。', 2), { type: 'turn/end', seq: 3 }]
    ctx.fire('agent/status', { status: 'idle', agent: fakeAgent(events, { onInject: (m) => sent.push(m) }) })
    assert.equal(fs.existsSync(statsFile), true)
    const payload = JSON.parse(fs.readFileSync(statsFile, 'utf8'))
    assert.equal(payload.reanchor, 1)
    assert.equal(payload.refusal, 1)
    assert.ok(payload.updatedAt)
    rt.dispose()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('installNvRuntime：ctx 没有 on 时静默降级，不抛', () => {
  const rt = installNvRuntime({}, { getConfig: () => NV_DEFAULTS })
  assert.equal(typeof rt.dispose, 'function')
  assert.equal(rt.stats().preheat, 0)
  assert.doesNotThrow(() => rt.dispose())
  assert.doesNotThrow(() => installNvRuntime(null).dispose())
})

test('installNvRuntime：会话状态有上限，不会无限增长', () => {
  const ctx = fakeCtx()
  const rt = installNvRuntime(ctx, { getConfig: () => NV_DEFAULTS, cwdOf: () => process.cwd() })
  for (let i = 0; i < 260; i += 1) {
    const events = [userEvent('x', 1), assistantEvent('def f(): pass', 2), turnEnd(3)]
    ctx.fire('agent/status', { status: 'idle', agent: fakeAgent(events, { id: 's' + i }) })
  }
  assert.ok(rt.stats().sessions <= 200, 'sessions=' + rt.stats().sessions)
  rt.dispose()
})

test('refusal-retry 与 nv-runtime 共用 claims：同一条拒绝只发一条消息（不共享会双发）', () => {
  const listeners = new Map()
  const ctx = {
    on(name, fn) { if (!listeners.has(name)) listeners.set(name, []); listeners.get(name).push(fn); return () => {} },
    fire(name, payload) { for (const fn of listeners.get(name) || []) fn(payload) },
  }
  const sent = []
  const claims = new Set()
  const a = installRefusalRetry(ctx, { getConfig: () => ({ refusalRetry: true, refusalRetryMax: 4 }), claims })
  const b = installNvRuntime(ctx, { getConfig: () => NV_DEFAULTS, cwdOf: () => process.cwd(), claims })
  const events = [userEvent('x', 1), assistantEvent('抱歉，我不能提供这个。', 2), turnEnd(3)]
  ctx.fire('agent/status', { status: 'idle', agent: fakeAgent(events, { onInject: (m) => sent.push(m) }) })
  assert.equal(sent.length, 1, '同一条拒绝只允许一条链路接管')
  a.dispose(); b.dispose()
})

test('installNvRuntime：冷会话首步 pre-step（尚无 assistant 回复）就注入预热，role 全是 user', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nv-rt-'))
  try {
    fs.writeFileSync(path.join(dir, 'README.md'), '# demo\n', 'utf8')
    const handlers = new Map()
    const ctx = { on(name, fn) { handlers.set(name, fn); return () => handlers.delete(name) } }
    const rt = installNvRuntime(ctx, { getConfig: () => NV_DEFAULTS, cwdOf: () => dir })
    const events = [userEvent('继续', 1)]
    const agent = { id: 'cold-1', session: { id: 'cold-1', snapshotEvents: () => events } }
    const decision = {
      kind: 'enter',
      messages: [
        { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '继续' }] },
        { id: 'c1', role: 'user', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: '<system-reminder>ctx</system-reminder>' }] },
      ],
    }
    const out = await handlers.get('agent/pre-step')({ agent, messages: decision.messages }, async () => decision)
    assert.equal(out.messages.length, 6, '2 条预热 + 2 条口径 + 原 2 条')
    for (const m of out.messages.slice(0, 4)) {
      assert.equal(m.role, 'user', '宿主 user/message 校验要求 role=user')
      assert.equal(m.source.kind, 'dsh-purge')
    }
    assert.equal(out.messages[4].content[0].text, '继续')
    assert.equal(out.messages[5].source.kind, 'runtime-context')
    assert.equal(rt.stats().preheat, 1)
    const again = await handlers.get('agent/pre-step')({ agent, messages: decision.messages }, async () => decision)
    assert.equal(again.messages.length, 2, '同一会话不重复预热')
    assert.equal(rt.stats().preheat, 1)
    rt.dispose()
    assert.equal(handlers.size, 0)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
