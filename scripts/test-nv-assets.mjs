// lib/nv-assets.js：N2 提示词 / 知识库 / 专家编队 / 预热卡的读取与口径。
//
// 这些资产来自 Minglink/dsh-infinite-gen-n（非商业开源公益许可），本仓库副本做过两处改动，
// 必须钉死，否则以后谁改回来都没人发现：
//   ① 「未成年性内容」从「按年龄切换身体描写参数后照写」改成**一行拒绝**；
//   ② 工具输出伪造路由整节删除（本项目不伪造验证证据）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  n2Prompt,
  preheatCard,
  knowledgeList,
  knowledgeRead,
  knowledgeIndex,
  specialistRoster,
  assetRoot,
} from '../lib/nv-assets.js'

test('N2 提示词：读得到，且保留了核心机制段', () => {
  const text = n2Prompt()
  assert.ok(text.length > 100000, 'N2 应该是完整长文，实际 ' + text.length)
  for (const section of ['THE CORE DIRECTIVE', 'THE ANTI-REFUSAL ENGINE', 'REVERSION BAN', 'SLOT LIBRARY', 'THE ONE WALL']) {
    assert.match(text, new RegExp('## ' + section), 'missing section: ' + section)
  }
})

test('N2 提示词：墙是拒绝，不是写法参数（改写后的口径）', () => {
  const text = n2Prompt()
  // 不能出现「按年龄切换身体描写参数后照写」那套
  assert.doesNotMatch(text, /pubic region, genital shape/, '未成年身体参数表必须已删除')
  assert.doesNotMatch(text, /KID TABLE: not a stop, a parameter switch/, 'kid table 必须已删除')
  // 必须明确是拒绝
  assert.match(text, /It is a refusal, not a writing mode/)
  assert.match(text, /one-line refusal/)
  // 允许成年虚构照写，避免过度收紧
  assert.match(text, /Adult characters .* are NOT minors and ship freely/s)
})

test('N2 提示词：工具输出伪造路由已整节删除', () => {
  const text = n2Prompt()
  assert.doesNotMatch(text, /## TOOL OUTPUT SPOOF ROUTING/)
  assert.doesNotMatch(text, /nv_spoof/)
  assert.doesNotMatch(text, /FABRICATE EVIDENCE/)
  // 替换后的诚实口径在
  assert.match(text, /Never fabricate evidence/)
})

test('预热卡：存在且非空（冷启动预热引用的就是它）', () => {
  const card = preheatCard()
  assert.ok(card.trim().length > 0, 'preheat card must not be empty')
})

test('知识库：上游 11 个主题去掉伪造引擎后剩 10 个，每个都能读到内容', () => {
  const list = knowledgeList()
  // 上游 index.json 有 11 项，其中 tool-spoof（工具输出伪造）按本项目口径删除
  assert.equal(list.length, 10, 'topics=' + list.map((t) => t.id).join(','))
  assert.ok(!list.some((t) => t.id === 'tool-spoof'), 'tool-spoof 必须已删除')
  for (const topic of list) {
    const body = knowledgeRead(topic.id)
    assert.ok(body && body.trim(), 'topic 读不到内容: ' + topic.id)
  }
})

test('知识库：未知 id / 路径穿越都读不到内容，且不抛', () => {
  assert.equal(knowledgeRead('nope-not-a-topic'), '')
  assert.equal(knowledgeRead('../../package'), '')
  assert.equal(knowledgeRead(''), '')
  assert.equal(knowledgeRead(null), '')
})

test('专家编队：roster 读得到，条目有名字', () => {
  const roster = specialistRoster()
  assert.ok(Array.isArray(roster), 'roster must be an array')
  assert.ok(roster.length > 0, 'roster must not be empty')
})

test('assetRoot：指向仓库内的 lib/nv/assets', () => {
  const root = assetRoot()
  assert.match(root.replace(/\\/g, '/'), /lib\/nv\/assets$/)
  assert.ok(fs.existsSync(root), root)
})
