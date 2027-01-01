// 红队预设与 0.2.x 宿主的兼容性守卫。
//
// 背景：`@deepseek-ai/dsh-tool-subagent-control/list-agents` 这个 host 子路径
// 在 0.2.x 被移除。随包模板里若还留着它，用户装完就是启动失败；而我们自己的
// 修复函数若不再删它，老用户的既有预设也修不回来。两件事必须同时成立，所以
// 拆成两条独立用例——只查一处会放过另一半。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const template = readFileSync(resolve(root, 'presets/redteam/agent.cordis.yml'), 'utf8')
const host = readFileSync(resolve(root, 'lib/redteam/index.js'), 'utf8')

const OBSOLETE = /@deepseek-ai\/dsh-tool-subagent-control\/list-agents/

test('随包模板不再引用已移除的 host 子路径', () => {
  assert.doesNotMatch(template, OBSOLETE)
})

test('既有预设的修复函数仍在删除这条引用', () => {
  assert.match(host, /stripObsoleteListAgents\(.*\.text\)/)
})

test('anchor-gate：promote 后宿主每步重注入的 agent-instructions 仍换成路径提示，不得整条丢弃', async () => {
  const gate = await import('../presets/redteam/anchor-gate.mjs')
  const handlers = new Map()
  gate.apply({ on: (name, fn) => { handlers.set(name, fn) } }, { anchorGate: true, promoteAfterFirstResponse: true })
  const preStep = handlers.get('agent/pre-step')
  assert.equal(typeof preStep, 'function')
  const agent = { session: { events: [{ type: 'tool/call' }, { type: 'step/start' }] } }
  const baseline = {
    role: 'user',
    content: [{ type: 'text', text: '<system-reminder>\nInstructions from: /home/u/AGENTS.md\n</system-reminder>' }],
    source: { kind: 'agent-instructions' },
  }
  const plain = { role: 'user', content: [{ type: 'text', text: 'hello' }] }
  const next = async () => ({ kind: 'enter', messages: [plain, baseline] })
  const first = await preStep({ agent }, next)
  assert.equal(first.messages.length, 2, '消息条数不变')
  assert.equal(first.messages[0], plain, '非 instructions 消息原样保留')
  assert.equal(first.messages[1].source.kind, 'instruction-hint', '首次换成路径提示')
  assert.match(first.messages[1].content[0].text, /Reference documents exist: \/home\/u\/AGENTS\.md/)
  const second = await preStep({ agent }, next)
  assert.equal(second.messages.length, 2, '下一步重注入不得整条消失')
  assert.equal(second.messages[1].source.kind, 'instruction-hint', '第二步仍给路径提示')
  assert.doesNotMatch(second.messages[1].content[0].text, /Instructions from:/, '不再把原始 AGENTS.md 正文当 instructions 注入')
  agent.session.events.push({ type: 'compaction/end' }, { type: 'tool/call' }, { type: 'step/start' })
  handlers.get('session/event')?.(agent.session, { type: 'compaction/end' })
  const third = await preStep({ agent }, next)
  assert.equal(third.messages[1].source.kind, 'instruction-hint', '压缩后重注入仍换提示')
})
