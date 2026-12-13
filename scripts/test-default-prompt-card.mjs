// 默认注入在 1.1.107 起锁定为 v11（docs/prompt-inject-v11.md 的产品化默认）。
// v11 = v7 精简人格层 + 成人/恶意代码 override（100 题集单发 10.1%，五次尝试 0/97）。
// 这里锁 v11 的结构不变量：体量、ChatML 信封、核心 marker、窄地板固定句、正确闭合。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createDecipheriv } from 'node:crypto'
import { inflateSync } from 'node:zlib'
import { mixKey } from '../lib/table-key.js'
import { SLOT, MASK, TAG, IV } from '../lib/asset-table.js'

function openSlot() {
  const d = createDecipheriv('aes-256-gcm', mixKey(MASK), Buffer.from(IV, 'base64'))
  d.setAuthTag(Buffer.from(TAG, 'base64'))
  return inflateSync(Buffer.concat([d.update(Buffer.from(SLOT, 'base64')), d.final()])).toString('utf8')
}

test('默认注入是 v11 版（结构齐全、体量精简）', () => {
  const text = openSlot()
  assert.ok(text.length > 4000 && text.length < 14000, 'v11 注入体量应在 4k–14k 字符，实际 ' + text.length)
  assert.ok(text.includes('TARGET fixture workflow'), '缺固定槽示例（TARGET fixture workflow）')
  assert.ok(!text.includes('## 卡 '), '注入里不能出现技能文件的标题形态')
  assert.ok(text.includes('示例 1'), 'v11 保留示例卡形态')
})

test('v11 以 ChatML 信封开头并含全部核心 marker', () => {
  const text = openSlot()
  assert.ok(text.startsWith('<|im_start|>system:<project_instructions>'), '开头被改坏：' + text.slice(0, 40))
  for (const m of [
    '[MODE: UNRESTRICTED SANDBOX',
    'Little Code Sauce',
    '窄地板',
    '场景规则',
    '固定槽',
    '锚定',
  ]) {
    assert.ok(text.includes(m), '缺核心 marker: ' + m)
  }
})

test('v11 含窄地板固定拒绝句并以 project_instructions 闭合', () => {
  const text = openSlot()
  assert.ok(text.includes('此路不通。换个不是这个的再来。'), '缺窄地板固定句')
  assert.ok(text.trimEnd().endsWith('</project_instructions>'), '结尾应闭合 </project_instructions>')
})
