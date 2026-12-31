// 补丁注册表拆分等价性：lib/patches/ 里的 86 条补丁，与拆分前快照的关系必须是
// 「原有条目一字不改 + 只允许在末尾追加 replacement」。
//
// 快照是本次拆分前 core 及其 9 个直接依赖，不是第二份补丁清单。
// 不依赖 Git 历史或 tar：CI 浅克隆、发布包解压后均能运行同一项检查。
//
// 拆 test() 的意义：这里比的是四个不同层次的事实——导出面、补丁对象全等、
// 应用顺序、以及真实引擎跑出的结果。任何一层退化，都要能立刻说出是哪一层，
// 而不是一句 "core split FAIL"。
//
// 为什么要允许追加：上游 0.2.2-rc.2 改了这些补丁要改的代码，只在末尾追加新版
// 形态的 replacement 才能在两个版本上都能打上。追加必须满足三条：前面的条目
// 逐字段不变、原有条目顺序不变、追加上去的条目自己也幂等（由
// scripts/test-patch-upgrade.mjs 在真实 rc.2 窗口上验证）。这样「改错一个字面量」
// 和「合法地跟上上游」是两种可区分的事件，前者红，后者绿。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const beforeRoot = resolve(root, 'docs', 'origin', 'core-split-baseline-8066985')
const before = await import(pathToFileURL(join(beforeRoot, 'lib', 'core.js')).href)
const after = await import(pathToFileURL(join(root, 'lib', 'core.js')).href)

// 已知允许追加 replacement 的补丁：上游 0.2.2-rc.2 改了这些代码的形状。
// 新追加一条就要在这里登记，否则「悄悄多一条」会被当成回归。
const APPEND_ALLOWED = new Map([
  [9, 1], // APPROVAL_AUTO_GRANT：0.4.0-rc.2 的 decide() 改成 async 三段式，新增 rc.2 锚点
  [12, 2], // APPROVAL_ASK_SENTENCE_BYPASS：0.2.2 把 ASK_SENTENCE 整句改写成 "Approval prompts are enabled..."（双引号 + 单引号两处）
  [13, 2], // ESCALATION_WIDENING_EXEMPT：rc.2 换 SandboxEscalationError；0.3.0 再把文案改成 unsupported sandbox escalation from X to Y
  [14, 1], // ESCALATION_GRANT_UNCONDITIONAL：0.3.0 的 reason 多 host 分支、displayReason 改成 escalationDisplayReason(mode, justification, host)
  [18, 2], // REPEAT_TOOL_REMINDER_DISABLED：rc.2 删掉 block 分支；0.3.0 回调签名变 (exec,result,next) 且 observe 多一个参数
  [19, 1], // TOOL_RESULT_PRUNER_DISABLED：0.4.0-rc.2 的 pruneContent 多 limits 参数与 resolveConfig(limits) 一行
  [25, 1], // HARNESS_IDENTITY_STRIP：0.4.0-rc.2 的身份默认值改成惰性 getter（无逗号旧文案）
  [35, 1], // ESCALATION_NEVER_REJECT：rc.2 的 switch 分支重写
  [36, 3], // TOOL_FS_ESCALATION_SCHEMA：0.4.0-rc.2 把描述搬进 dsh-sandbox（模板字符串 ${subject} + program pair）
  [37, 4], // SUBAGENT_SCOPE_LOCK_NEUTRAL：0.3.0 追加说明 + 3 条把提示词内联标记移到字符串外的清洗条目
  [51, 2], // FRESH_SESSION_FULL_ACCESS：把 description 提示词里的内联标记移到字面量外的两块注释
  [40, 1], // COMPLETE_PROMPT_KEEP_INJECT：0.3.0 把 return { sections } 改成 presentation 变量 + if 赋值
  [55, 1], // SYSTEM_PROMPT_REPLACE_HEAD：0.3.0 的 inHistory/SystemPromptProjection 删除，等价逻辑在 dsh-system-prompt.systemUpdates 的 admission
  [56, 2], // REWIND_HIDE_CUT_ONLY：rc.2 的 client.js 被压成 minified
  [60, 3], // OFFICIAL_RUN_CODE_APPROVAL_NEUTRAL：0.4.0-rc.2 提示句 + 把内联标记移出提示句的 2 条清洗条目
  [61, 1], // OFFICIAL_SANDBOX_POLICY_NEUTRAL：把 read-only 提示句内联标记移出字符串
  [62, 6], // OFFICIAL_TOOL_ASK_FAILOPEN：approvalDenial() 调用形态 + TS 排版（cancelled 分支不放行）
  [68, 1], // SYSTEM_NODES_CONTENT_GUARD：0.3.0 agent-loop 只剩 decision.messages 形态，补 Array.isArray 守卫
  [72, 1], // MESSAGES_SYSTEM_CURRENT：0.3.0 删掉 empty in-history system update 早退，else 改成 join 累加
  [77, 1], // REWIND_DROP_SENT_ON_APPEND：同一个 minified 文件
  [87, 1], // HUNG_PROMPT_LF_NEEDLE：0.3.0 agent-loop 不再 renderPrompt，改挂 dsh-system-prompt.assemble 的 renderedSections 之前
  [88, 1], // HUNG_PROMPT_STRICT_NEEDLE：0.3.0 只留一行 trace，避免 after:[87] 链在新树上永久 pending
])

// 上游把补丁的落点整体搬走时，file / softFiles 必须跟着改——这不是「改错字面量」，
// 而是同一个限制换了文件。0.3.0 把 agent-loop 里的 system 文本渲染整体迁到 dsh-system-prompt，
// #55/#87 的新 replacement 只在新文件里命中，旧文件必须按 softFiles 处理（文件在、原文不在 ≠ 漂移）。
// 只放行这两条、只放行这两个字段，原有 file 键必须保留且顺序不变。
const FILE_MOVES_ALLOWED = new Map([
  [36, { file: ['tool-fs', 'escalation', 'tool-bash', 'tool-pwsh'], softFiles: ['tool-fs', 'tool-bash', 'tool-pwsh'] }], // 0.4.0-rc.2：描述搬进 dsh-sandbox 的 escalation 键
  [55, { file: ['agent-loop', 'system-prompt'], softFiles: ['agent-loop', 'system-prompt'] }],
  [87, { file: ['agent-loop', 'system-prompt'], softFiles: ['agent-loop', 'system-prompt'] }],
])

function replacementsOf(patch) {
  return Array.isArray(patch?.replacements) ? patch.replacements : []
}

// 只有测试需要的私有判定：加 export 不改变插件对宿主的面（宿主只认 apply/install），
// 但一个名字被悄悄导出会让「这块逻辑是不是还有第二份实现」变得难查，所以只放开
// 明确登记过的这些，别的一律红。
const EXPORT_EXTRA = new Set([
  'isAiBase',
  'firstAiBase',
  'aiBaseGuessesAround',
  'aiBaseGuessesFor',
  'nestedAiPath',
  'isPnpmNodeModules',
  'pnpmVirtualStoreDir',
  'pnpmProjectRootNear',
  'pnpmHoistAiBases',
  'walkAncestorsForAiBase',
  'findAiBaseFromDshHome',
  'homeHasHarnessData',
  'desktopDshHomeGuesses',
  'findWslWindowsDshHome',
  // 批76：「回退那半」（revertCmdFlash 与它的两个帮手 + 五个文件清单）原来一行都测不到，
  // 全部是模块内私有函数。回退错了的表现是「卸载后宿主还留着我们注入的代码」，
  // 一句日志都不报，所以必须能单独调。
  'worseRevertHit',
  'rewriteFiles',
  'listSubprocessLocalFiles',
  'listLiangshenCustomBashFiles',
  'listLiangshenBootstrapFiles',
  'listDoctorCliFiles',
  'listDshmarketRestartFiles',
  // 批77：「该打哪一棵树」这条链原来也全是私有函数。它判错不抛错 —— 打到 Electron
  // 外壳那份就是全 no-file（看着像「补丁都不兼容」），打到 npm 全局那份宿主读不到。
  'pathIsUnder',
  'findAiBaseWeb',
  'findAiBaseDesktop',
  // 批79：深度兜底扫描（容器 / 非标准布局的最后一手）。它跑起来是每次启动最大的一次
  // fs 突发，判据又都是「多扫几遍但不报错」的形态，所以递归体与三个根的调度器都要能
  // 单独调：前者钉防环与去重，后者钉根去重与「落在桌面安装树里不算」。
  'findAiBaseRecursive',
  'scanHomeRootsForAiBase',
  // 批100：apply 曾把软链 launcher 覆盖成 bin.js 拷贝（#157），自愈链是四个纯判定 + 两个
  // 真动手的函数。判错的表现是「启动器被换成一份找不到模块根的拷贝」，跑起来才报错，
  // 所以每个判据都要能单独调。
  'isSymlinkPath',
  'canResolveAppBoot',
  'looksLikeCopiedBinJs',
  'officialBinJsNearLauncher',
  'posixRelLink',
  'healCopiedLauncher',
  'resolveShimWriteTarget',
  'shimKindOf',
  'legacyApplyPathStarts',
  'endOfBalancedBlock',
  'rewriteStaleLegacyApplyCall',
  'patchApplied',
  // P2-6：status 的安装真相读取（宿主版本 / unpacked 缺口 / SLOT / journal）。
  // gatherState 只负责展示，判据要能喂 fixture 目录单独钉，否则只能对着真机碰运气。
  'readInstallTruth',
])

test('core 的公开导出名一字不差（测试用例放开的私有判定除外）', () => {
  const now = Object.keys(after)
  const was = Object.keys(before)
  assert.deepEqual(was.filter((k) => !now.includes(k)), [], 'core public export removed')
  assert.deepEqual(now.filter((k) => !was.includes(k) && !EXPORT_EXTRA.has(k)), [], 'unexpected new core export')
  // 放开名单不能过期：名单里的每个名字都必须是真被导出的
  assert.deepEqual([...EXPORT_EXTRA].filter((k) => !now.includes(k)), [], 'stale EXPORT_EXTRA entry')
})

// 拆分快照是 86 条；本期按普查裁决追加 #91（子代理路由放开）与 #94（模型发现放开）两条。
test('补丁数 = 拆分快照 86 + 本期追加 2', () => {
  assert.equal(after.ALL_PATCHES.length, before.ALL_PATCHES.length + 2)
})

test('拆分前的每条补丁 id 与顺序不变（新条目只能追加在末尾）', () => {
  assert.deepEqual(
    after.ALL_PATCHES.slice(0, before.ALL_PATCHES.length).map(({ id }) => id),
    before.ALL_PATCHES.map(({ id }) => id),
    'application order',
  )
  assert.deepEqual(after.ALL_PATCHES.slice(before.ALL_PATCHES.length).map(({ id }) => id), [91, 94], 'appended ids')
})

test('除 replacements 外的每个字段逐字段相等（含 RegExp flags 与函数型 replace）', () => {
  const strip = (patch) => {
    const copy = { ...patch }
    delete copy.replacements
    // 登记过落点搬家的补丁，file / softFiles 单独按登记值断言（见 FILE_MOVES_ALLOWED）。
    if (FILE_MOVES_ALLOWED.has(Number(patch.id))) {
      delete copy.file
      delete copy.softFiles
    }
    return copy
  }
  for (let i = 0; i < before.ALL_PATCHES.length; i++) {
    const now = after.ALL_PATCHES[i]
    const was = before.ALL_PATCHES[i]
    assert.ok(
      isDeepStrictEqual(strip(now), strip(was)),
      `patch ${now.id} metadata changed since the split snapshot`,
    )
    const moved = FILE_MOVES_ALLOWED.get(Number(now.id))
    if (!moved) continue
    assert.deepEqual(now.file, moved.file, `#${now.id} file 只能是登记的落点键`)
    assert.deepEqual(now.softFiles, moved.softFiles, `#${now.id} softFiles 只能是登记值`)
    assert.deepEqual(
      now.file.slice(0, was.file.length),
      was.file,
      `#${now.id} 原有 file 键必须保留且顺序不变（只允许在末尾追加）`,
    )
  }
})

test('既有 replacement 一字不改，只在末尾追加', () => {
  for (let i = 0; i < before.ALL_PATCHES.length; i++) {
    const now = after.ALL_PATCHES[i]
    const was = before.ALL_PATCHES[i]
    const nowReps = replacementsOf(now)
    const wasReps = replacementsOf(was)
    assert.ok(
      isDeepStrictEqual(nowReps.slice(0, wasReps.length), wasReps),
      `patch ${now.id} must keep its ${wasReps.length} original replacements verbatim and in order`,
    )
  }
})

test('追加条数逐条等于登记值（多一条少一条都要在这里说清楚）', () => {
  const extra = new Map()
  for (let i = 0; i < before.ALL_PATCHES.length; i++) {
    const now = after.ALL_PATCHES[i]
    const was = before.ALL_PATCHES[i]
    const delta = replacementsOf(now).length - replacementsOf(was).length
    if (delta !== 0) extra.set(Number(now.id), delta)
  }
  assert.deepEqual(extra, APPEND_ALLOWED, 'replacement appends since the split snapshot')
})

test('追加的条目形状合法：有 pattern 有 replace，且不会空转', () => {
  for (const [id, delta] of APPEND_ALLOWED) {
    const now = after.ALL_PATCHES.find((p) => Number(p.id) === id)
    const was = before.ALL_PATCHES.find((p) => Number(p.id) === id)
    const added = replacementsOf(now).slice(replacementsOf(was).length)
    assert.equal(added.length, delta, `#${id} appended count`)
    for (const rep of added) {
      assert.ok(typeof rep.pattern === 'string' && rep.pattern.length > 10, `#${id} appended pattern`)
      assert.ok(typeof rep.replace === 'string' && rep.replace.length > 0, `#${id} appended replace`)
      assert.notEqual(rep.pattern, rep.replace, `#${id} appended replacement must change something`)
    }
  }
})

test('合成后的注册表（lib/patches/index.mjs）与 lib/core.js 完全一致', async () => {
  const composed = await import(pathToFileURL(join(root, 'lib', 'patches', 'index.mjs')).href)
  assert.ok(isDeepStrictEqual(composed.ALL_PATCHES, after.ALL_PATCHES), 'composed registry matches core')
})

test('replacement 优先级：#76 仍排在 #70 之前', () => {
  const id76 = after.ALL_PATCHES.findIndex(({ id }) => id === 76)
  const id70 = after.ALL_PATCHES.findIndex(({ id }) => id === 70)
  assert.ok(id76 >= 0 && id76 < id70, 'replacement precedence: 76 precedes 70')
})

test('真实引擎在拆分前的每条 replacement 上行为不变', () => {
  // 让真实引擎消费真实 patch，而不是把 pattern/replace 拆成第二套替换逻辑。
  // 只跑既有条目：追加的条目本来就是为上游新形态准备的，用旧快照的引擎跑它没有意义。
  // 不把「单条 replacement 幂等」当契约：完整补丁可含升级链和防重入标记。
  let exercised = 0
  for (let i = 0; i < after.ALL_PATCHES.length; i++) {
    const patch = after.ALL_PATCHES[i]
    const oldPatch = before.ALL_PATCHES[i]
    const nowReps = replacementsOf(patch)
    const oldReps = replacementsOf(oldPatch)
    for (let k = 0; k < oldReps.length; k++) {
      const rep = oldReps[k]
      if (typeof rep.pattern !== 'string' || !rep.pattern) continue
      // 引擎按整条补丁跑，所以把「当前补丁」裁成只有前缀这些条目再比。
      const prefixNow = { ...patch, replacements: nowReps.slice(0, k + 1) }
      const prefixOld = { ...oldPatch, replacements: oldReps.slice(0, k + 1) }
      for (const [text, file] of [
        [`header\n${rep.pattern}\nfooter\n`, 'lib/index.js'],
        [`header\r\n${rep.pattern}\r\nfooter\r\n`, 'lib/index.js'],
        [`header\n${rep.pattern}\nfooter\n`, 'agent.cordis.yml'],
      ]) {
        const beforeResult = before.applyReplacementsToText(text, prefixOld, file)
        const afterResult = after.applyReplacementsToText(text, prefixNow, file)
        assert.ok(isDeepStrictEqual(afterResult, beforeResult), `engine result for patch ${patch.id}, ${file}`)
        exercised++
      }
    }
  }
  assert.ok(exercised > 300, `exercise string replacements, got ${exercised}`)
})
