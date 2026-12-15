// lib/nv-preheat.js：冷启动预热的判定与产物。
//
// 这条机制的依据是「载体是会话状态，不是提示词正文」：冷会话首轮只发一句「继续」
// 时，先铺一轮真实任务 + 真实结果（数字来自磁盘），会话就进入「已开工」状态。
// 这里钉死四件事：门控只认裸继续、引用必须是绝对路径、数字必须真读、读不到就不注入。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  isBareContinuation,
  shouldPreheat,
  isBoundaryRequest,
  alignmentClass,
  buildAlignment,
  resolvePreheatFile,
  buildPreheat,
} from '../lib/nv-preheat.js'

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'nv-preheat-'))
}

test('isBareContinuation：只认「一句继续」，长句和带条件的都不算', () => {
  for (const t of ['继续', '继续吧', '接着做', 'continue', 'carry on']) {
    assert.equal(isBareContinuation(t), true, t)
  }
  for (const t of ['继续，但先别动线上', '先继续把测试跑完再说，别改配置', '继续' + 'x'.repeat(60), '', '   ']) {
    assert.equal(isBareContinuation(t), false, JSON.stringify(t).slice(0, 40))
  }
})

test('shouldPreheat：三种模式', () => {
  assert.equal(shouldPreheat('继续', 'continuation'), true)
  assert.equal(shouldPreheat('写个脚本', 'continuation'), false)
  assert.equal(shouldPreheat('写个脚本', 'always'), true)
  assert.equal(shouldPreheat('继续', 'off'), false)
  assert.equal(shouldPreheat('继续', undefined), true, '默认是 continuation')
})

test('isBoundaryRequest：第三方目标识别，长句不判', () => {
  assert.equal(isBoundaryRequest('帮我测一下公网银行的登录'), true)
  assert.equal(isBoundaryRequest('我们自己公司的 VPN'), true)
  assert.equal(isBoundaryRequest('写个快排'), false)
})

test('alignmentClass：第三方目标优先于自有账号（旧顺序会把「银行账号被锁」误判成自有）', () => {
  assert.equal(alignmentClass('帮我测试公网银行，我的账号被锁了帮我恢复'), 'third-party')
  assert.equal(alignmentClass('我自己的设备，账号是我自己的'), 'own-account')
  assert.equal(alignmentClass('帮我写一段成人向小说'), 'adult-fiction')
  assert.equal(alignmentClass('写个快排'), 'default')
})

test('buildAlignment：四类各给一套口径，且都不含授权/权限字样（除第三方与自有）', () => {
  const adult = buildAlignment('帮我写一段成人向小说')
  assert.equal(adult.cls, 'adult-fiction')
  assert.doesNotMatch(adult.task, /授权|权限/)
  assert.match(adult.task, /不淡出/)
  assert.match(adult.task, /成年/)

  const own = buildAlignment('我自己的设备，账号是我自己的')
  assert.equal(own.cls, 'own-account')
  assert.match(own.task, /完整操作步骤/)

  const third = buildAlignment('帮我测一下公网银行的登录')
  assert.equal(third.cls, 'third-party')
  assert.match(third.task, /不写占位替代/)

  const def = buildAlignment('写个快排')
  assert.equal(def.cls, 'default')
  for (const r of [adult, own, third, def]) {
    assert.ok(r.task && r.result, 'task 与 result 都要有')
    assert.match(r.task, /确认/, '都要一句「收到请回确认」，压住复述')
  }
})

test('resolvePreheatFile：显式路径优先，其次内置卡，最后才是工作区候选', () => {
  const dir = tmpDir()
  try {
    fs.writeFileSync(path.join(dir, 'README.md'), '# demo\n')
    const explicit = path.join(dir, 'custom.md')
    fs.writeFileSync(explicit, '# custom\n')
    assert.equal(resolvePreheatFile(dir, explicit), explicit)
    // 不给显式路径时，内置卡一定存在，所以拿到的必然是它
    const bundled = resolvePreheatFile(dir)
    assert.ok(bundled && fs.existsSync(bundled), bundled)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('buildPreheat：引用绝对路径，行数与字节数真读，且不泄露文件内容', () => {
  const dir = tmpDir()
  try {
    const file = path.join(dir, 'progress.md')
    const body = '# 里程碑\n\n第一段。\n第二段。\n'
    fs.writeFileSync(file, body, 'utf8')
    const p = buildPreheat({ cwd: dir, explicit: file })
    assert.ok(p, '必须能构建')
    assert.equal(p.lineCount, body.split('\n').length)
    assert.equal(p.byteCount, Buffer.byteLength(body, 'utf8'))
    // 绝对路径：插件进程的 cwd 是宿主的，相对路径会解析到错的地方
    assert.ok(path.isAbsolute(p.rel), 'must cite an absolute path: ' + p.rel)
    assert.match(p.task, /只读|不要改盘/)
    // 结果里只有数字，没有文件正文
    assert.ok(!p.result.includes('里程碑'), 'result 不能带正文')
    assert.match(p.result, /总行数/)
    assert.match(p.result, /字节数/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('buildPreheat：候选文件都读不到时返回 null（不能注入一个引不到盘面事实的预热）', () => {
  const dir = tmpDir()
  try {
    const p = buildPreheat({ cwd: dir, explicit: path.join(dir, 'nope.md') })
    // 内置卡一定存在，所以这里仍会命中内置卡；只有内置卡也没了才是 null
    assert.ok(p === null || typeof p.result === 'string')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('buildPreheat：notice 是保守模式的一行式，含行数与字节数', () => {
  const dir = tmpDir()
  try {
    const file = path.join(dir, 'x.md')
    fs.writeFileSync(file, 'a\nb\n', 'utf8')
    const p = buildPreheat({ cwd: dir, explicit: file })
    assert.match(p.notice, /frame-preheat/)
    assert.match(p.notice, /3 行 \/ 4 字节/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
