// dsh-tools-pipeline 这个文件键在 0.3.0 的落点解析（lib/core.js 的 dshToolsPipelineTargets）。
//
// 为什么单独钉：0.3.0 把 dsh-tools 打包成 index.js + pipeline.js（只剩 re-export 垫片）+ shared-<hash>.js。
// 垫片里一条针都没有，登记进去会被判成 drifted；实现搬走之后必须改登记 shared 块，
// 而 shared 的文件名带内容哈希，写死路径下一次构建就失效 —— 所以是 readdir 扫描。
// 这套判据错一次的表现是「#62 静默失效、状态页却全绿」，所以四种树形都要钉住。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const core = await import(pathToFileURL(path.join(root, 'lib', 'core.js')).href)

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'dshp-pipeline-targets-'))
const HOME = path.join(TMP, 'home')
fs.mkdirSync(HOME, { recursive: true })

test.after(() => {
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 3 })
})

/** 造一棵只带 dsh-tools 的假宿主树；files 是 <pkg>/<rel> -> 内容。 */
function tree(tag, files) {
  const ai = path.join(TMP, tag, 'node_modules', '@deepseek-ai')
  for (const [rel, text] of Object.entries(files)) {
    const fp = path.join(ai, rel)
    fs.mkdirSync(path.dirname(fp), { recursive: true })
    fs.writeFileSync(fp, text, 'utf8')
  }
  return ai
}

const REAL_PIPELINE = 'const approval = ctx.get("approval");\nasync function serviceAsk(exec, ask) { return approval; }\n'
const SHIM_PIPELINE = 'import { a as DEFAULT_MAX_PARALLEL_TOOL_CALLS, t as ToolExecutionPipeline } from "./shared-DQyaYz78.js";\nexport { ToolExecutionPipeline, DEFAULT_MAX_PARALLEL_TOOL_CALLS };\n'
const SHARED = 'var ToolExecutionPipeline = class { async serviceAsk(exec, ask) { return { kind: "allow" }; } };\n'

function pipelineTargets(ai) {
  const files = core.targetFiles(ai, HOME)
  const v = files['dsh-tools-pipeline']
  if (!v) return []
  return (Array.isArray(v) ? v : [v]).map((fp) => path.basename(fp)).sort()
}

test('老版本：pipeline.js 本身是实现（旁边即使有 shared 块也不登记它）', () => {
  const ai = tree('legacy', {
    'dsh-tools/lib/index.js': 'export {};\n',
    'dsh-tools/lib/pipeline.js': REAL_PIPELINE,
    // 0.2.2-rc.5 真机上就有一个不含审批逻辑的 shared 块，登记进去会假漂移。
    'dsh-tools/lib/shared-DGx6D7zk.js': 'var unrelated = 1;\n',
  })
  assert.deepEqual(pipelineTargets(ai), ['pipeline.js'])
})

test('0.3.0：pipeline.js 退化成 re-export 垫片 → 只登记 shared-<hash>.js', () => {
  const ai = tree('shim', {
    'dsh-tools/lib/index.js': 'export {};\n',
    'dsh-tools/lib/pipeline.js': SHIM_PIPELINE,
    'dsh-tools/lib/shared-DQyaYz78.js': SHARED,
  })
  assert.deepEqual(pipelineTargets(ai), ['shared-DQyaYz78.js'])
})

test('哈希换名：shared-<hash>.js 换了名字也照样解析得到', () => {
  const ai = tree('rehash', {
    'dsh-tools/lib/pipeline.js': SHIM_PIPELINE.replace('shared-DQyaYz78.js', 'shared-Zzz11111.js'),
    'dsh-tools/lib/shared-Zzz11111.js': SHARED,
  })
  assert.deepEqual(pipelineTargets(ai), ['shared-Zzz11111.js'])
})

test('垫片没了、只剩 shared 块：仍然登记 shared 块', () => {
  const ai = tree('shared-only', {
    'dsh-tools/lib/shared-abc12345.js': SHARED,
  })
  assert.deepEqual(pipelineTargets(ai), ['shared-abc12345.js'])
})

test('既没有 pipeline.js 也没有 shared 块：这个键直接不登记（no-file，不是漂移）', () => {
  const ai = tree('empty', {
    'dsh-tools/lib/index.js': 'export {};\n',
  })
  assert.deepEqual(pipelineTargets(ai), [])
})

test('run_code 本体搬包：tool-executor-ptc 键同时认旧包与 dsh-tool-registry-ptc', () => {
  const old = tree('ptc-old', {
    'dsh-tool-executor-ptc/lib/index.js': 'export const run_code = 1;\n',
    'dsh-tool-executor-ptc/lib/types/ptc.js': 'export const ptc = 1;\n',
  })
  const neu = tree('ptc-new', {
    'dsh-tool-registry-ptc/lib/index.js': 'export const run_code = 1;\n',
    'dsh-tool-registry-ptc/lib/types/ptc.js': 'export const ptc = 1;\n',
  })
  const pick = (ai, key) => {
    const v = core.targetFiles(ai, HOME)[key]
    return (Array.isArray(v) ? v : [v]).filter(Boolean).map((fp) => fp.split(path.sep).join('/'))
  }
  assert.equal(pick(old, 'tool-executor-ptc').length, 1, '旧树只该有一处落点')
  assert.ok(pick(old, 'tool-executor-ptc')[0].endsWith('dsh-tool-executor-ptc/lib/index.js'))
  assert.equal(pick(neu, 'tool-executor-ptc').length, 1, '新树只该有一处落点')
  assert.ok(pick(neu, 'tool-executor-ptc')[0].endsWith('dsh-tool-registry-ptc/lib/index.js'))
  assert.ok(pick(old, 'tool-executor-ptc-types')[0].endsWith('dsh-tool-executor-ptc/lib/types/ptc.js'))
  assert.ok(pick(neu, 'tool-executor-ptc-types')[0].endsWith('dsh-tool-registry-ptc/lib/types/ptc.js'))
})
