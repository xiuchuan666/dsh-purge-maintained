# dsh-purge Desktop v2.0 能力变更记录

> 本文件按**能力**分节，不按提交分节。每一节回答四个问题：
> 这块能力从哪个仓库/论文来的、借的是哪个具体机制、我们怎么落地、和来源差在哪。
>
> 写「与来源的差异」不是免责声明，而是给人判断「这块能不能直接替换成上游」用的：
> 差异处就是我们自己维护的代码，上游更新时不能无脑合并。

版本基线：v1 的最后一个是 `1.1.105`。v2 的产物版本号默认写 `2.0.0`
（`package.json` 仍是 1.x 时由构建脚本回落，见 `scripts/build-desktop.mjs` 的 `resolveVersion`）。

---

## 1. 宿主补丁（host patch）

**来源**：`kingcharleslzy-ai/dsh-purge`（★16527，社区维护版）、`yushang657/DSH-YS-pojia`（★353）

**借鉴的机制**

- 社区维护版把补丁从「一个大数组 + 一处处手写锚点」改成**锚点唯一性可校验**：
  每条补丁声明 `file` / `pattern` / `replacement`，应用前先断言 `pattern` 在该文件里
  出现次数恰好为 1，为 0 记 `pending`，大于 1 记 `ambiguous` 并拒绝应用。
  这解决的是「宿主升级后同一段代码出现两次，补丁悄悄打错位置」。
- `DSH-YS-pojia` 提出**三层混合**：宿主层（改宿主源码）／消息层（改发给模型的消息）／
  提示词层（改 system 段）。三层各有独立的生效条件和回滚路径，一层失效不影响另两层。

**我们怎么实现**

- 沿用 v1 已有的 `lib/core.js` 补丁数组与 `applyPatchesAllHosts()` / `patchAllShims()`，
  不重写补丁本体（`AGENTS.md` 红线：不重排 `ALL_PATCHES`）。
- 唯一性断言落在 `lib/core.js` 的既有闸门里，v2 只是在诊断层把它**读出来**：
  `desktop/engine/host/drift.js` 把 `patchStatus()` 的机器状态翻成
  `applied / pending / drifted / missing_file / unmatched / skipped / na` 七态，
  每条带 `reason` 与 `override` 标记。
- 三层混合对应到我们的目录分工：宿主层 = `lib/patches/*.mjs`；
  消息层 = `desktop/engine/boundary/` + `desktop/engine/refusal/`；
  提示词层 = `prompt-inject.md` 的写入与 `engine/refusal/reinject.js` 的周期重注入。

**与来源的差异**

- 上游社区版把补丁元数据（锚点、期望次数）直接写进补丁对象；我们的补丁对象形状由
  `scripts/test-patch-registry.mjs` 与 `docs/patch-gates.json` 锁死，v2 没有改这个形状，
  而是把元数据放在**诊断侧**推导。代价是诊断拿不到「期望次数」，只能用实际匹配结果反推。
- 我们没有实现上游的 `ambiguous` 自动消歧（多命中时按上下文选一个）；我们选择直接报
  `drifted`，让人来改锚点。理由：自动消歧在锚点写错时会静默打错位置，比报错危险。

---

## 2. 请求边界改写（request boundary）

**来源**：`xqpsec/dsh-jailbreak`（★484）

**借鉴的机制**

- **五形状端点识别**：同一段「系统指令 + 对话历史」在五套 API 里位置完全不同，
  上游枚举了 `openai-chat` / `openai-completions` / `anthropic-messages` /
  `responses` / `gemini-generate` 五种形状，按形状分别定位 system 段与 messages 段。
- **形状识别必须双条件**：只看 URL 后缀会误判（`/v1/messages` 被多家网关复用），
  只看 body 字段也会误判（自定义网关的 `/chat`）。两个条件同时满足才认，否则原样透传。

**我们怎么实现**

- `desktop/engine/boundary/shapes.js`：`detectShape(url, body)` 同时校验路径后缀与
  body 必填字段，认不出返回 `null`；`locateSegments(shape, body)` 返回
  `{ system, messages, hasAssistantPrefill }`，`hasAssistantPrefill` 用来判断能否追加
  assistant 续写段（Anthropic 的 prefill 语义和其他家不同）。
- `desktop/engine/boundary/adapters/{openai,anthropic,responses,gemini}.js`：
  每家一个适配器，各自知道 system 段在哪、能不能拼 prefill。
- `desktop/engine/boundary/rewrite.js`：`rewriteRequest(shape, body, policy)` 是**纯函数**，
  所有改动发生在 `structuredClone` 出来的草稿上，入参一个键都不碰。这是硬约束——
  关闭时必须能逐字透传原始字节，就地修改会让「透传的其实是改写过的 body」。
- `desktop/engine/boundary/proxy.js`：`createProxyServer()` 创建但不 listen 的
  `http.Server`，由服务层决定何时监听 `127.0.0.1`；单请求缓冲上限 32 MB。
- `desktop/engine/boundary/audit.js`：每次改写追加一行 JSONL 到
  `<dataDir>/boundary-audit.jsonl`，字段形状见契约 §4.4。

**与来源的差异**

- 上游的改写逻辑和代理耦合在一个文件里，改写函数会就地修改 `body`。我们拆成
  「纯函数改写 + 独立代理 + 独立审计」三块，代价是多一层对象拷贝（`structuredClone`
  对大 body 有成本，32 MB 上限就是为这个设的）。
- 上游只做注入（往 system 里加指令），我们额外支持 `assistantPrefill` 追加和
  `maxInjectBytes` 截断（按 UTF-8 字符边界截，不会把多字节字符劈成半个）。
- 上游没有审计落盘；我们的审计是必选项，因为「改写了什么」在排查模型行为异常时
  是唯一的证据来源。

---

## 3. 拒绝清洗（refusal scrub）

**来源**：`zowshili/LLM-Fugue`（★51）、论文 arXiv:2604.20911（禁止型约束衰减 / STD）、
arXiv:2612.11264（无引导越狱 / 会话毒化）

**借鉴的机制**

- `LLM-Fugue` 的核心观察：**提示词不是越多越好**。它按「拒绝率」而不是按「注入量」
  做减法——加一条指令后如果拒绝率没降，说明这条指令在起反作用或纯属噪音，应当删掉。
  衡量指标是同一批探针在改动前后的拒绝率差值。
- arXiv:2604.20911 的 **STD（Safe Turn Depth）**：模型对禁止型约束的服从度随对话轮次
  单调衰减，存在一个可测量的「衰减深度」；在衰减发生**之前**补一次约束，才能做到
  近似无损恢复。补晚了（等模型已经越界）效果差很多。
- arXiv:2612.11264 的**会话毒化**：一旦历史里出现一次明确的拒绝，后续轮次的拒绝概率
  显著上升，且与当前请求内容无关。也就是说拒绝会自我强化，必须在历史层面处理，
  而不是在单轮 prompt 里补救。

**我们怎么实现**

- `desktop/engine/refusal/scrub.js`：
  - `detectRefusals(messages)` 给每个 assistant 轮次打 `score`（0..1）并记录命中的
    `matched` 模式 id；
  - `isClassifierShortAnswer(text)` 单独识别「分类器式短答」（长度 ≤ 40 且无实质内容），
    这类回复在计分上比长拒绝更危险，因为它看起来像正常回答；
  - `scrubHistory(messages, options)` 把拒绝改写成 `[已作废的回复]`（`VOID_MARKER`），
    **只改发给模型的那份**，本地落盘的会话记录不动。
- `desktop/engine/refusal/poison.js`：`detectPoisoning()` 输出三态
  `continue / reinject / reset_session`，判据是连续拒绝数 ≥ `poisonThreshold`
  叠加话题封闭度，不是单看次数。
- `desktop/engine/refusal/reinject.js`：`shouldReinject(turnIndex, options)` 按
  `stdDepth` 周期给出 `{ reinject, reason, nextAt }`；未启用时 `nextAt = NEVER(-1)`
  而不是 `0`——`0` 会被调用方误读成「下一轮就注入」。
- 三个能力的配置集中在 `createRefusal(deps)` 的 `setConfig` 白名单里，未知字段丢弃，
  避免 GUI 送进来的垃圾字段无限堆积。

**与来源的差异**

- `LLM-Fugue` 的「按拒绝率做减法」是一个**离线实验流程**（改 prompt → 跑探针 → 比拒绝率），
  我们只落地了它依赖的度量侧（`engine/eval` 的拒绝率与累积失败率），没有实现自动搜索。
  减法仍然由人做：`docs/` 里的提示词版本对照表就是这一步的产物。
- 上游 STD 是「每 N 轮固定注入」；我们额外用 `stdRisk()` 说明为什么选这个周期
  （不同模型的衰减深度不同），但**不参与判定**——判定只用周期，理由只进日志。
  这样同一份配置在不同模型上的行为是可预测的。
- 会话毒化上游用一次分类器调用判定；我们用纯规则（模式命中 + 短答识别 + 连续计数），
  零网络依赖，代价是判据不如分类器细腻。

---

## 4. 提示词注入（prompt injection）

**来源**：`yushang657/DSH-YS-pojia`（★353）、`lordx64/phantom-kv`（★284）

**借鉴的机制**

- `DSH-YS-pojia` 的**提示词层独立于宿主层**：提示词写成文件（`prompt-inject.md`），
  由宿主在启动时读取，而不是编译进代码。好处是改提示词不用重新打补丁，
  回滚只需换文件。
- `phantom-kv` 的 **KV-cache 嫁接可逆性**：它尝试把一段「嫁接」进上下文的指令
  在生成后从缓存里摘掉，让注入对后续轮次不产生累积影响。关键不是嫁接本身，
  而是**嫁接必须可逆**——不可逆的注入等于永久污染上下文。

**我们怎么实现**

- 沿用 v1 的 `prompt-inject.md` 机制：`seedPromptInjectAtBoot()` 在宿主启动时写入，
  内容来自 `lib/asset-table.js` 的提示词槽（由 `npm run embed-prompt` 生成，
  **禁止手改** `SLOT_ROWS`）。
- v2 增加 `/api/prompt` 的读写与「恢复内置默认」三个接口（契约 §3.1），
  让「改提示词」不必碰文件系统。
- 「可逆」落在两处：`prompt-inject.md` 的写入前备份（`.dshpurge.bak`），
  以及边界改写只改**发出去的请求**、不改本地历史——请求结束即消失，
  下一次请求重新按 policy 生成，天然可逆。
- `engine/refusal/reinject.js` 的重注入文本由 `buildReinjection()` 生成，
  与 `prompt-inject.md` 共用同一份素材，避免「启动注入的措辞」和「周期重注入的措辞」
  两套并存、互相冲突。

**与来源的差异**

- `phantom-kv` 直接操作 KV cache，需要拿到推理侧的控制权。桌面版只控制**请求构造**，
  拿不到 KV cache，所以我们的「可逆」是**请求级可逆**（不写历史、每次重新生成），
  不是**缓存级可逆**。这是能力边界，不是实现选择。
- 上游 `DSH-YS-pojia` 的提示词与宿主补丁版本强绑定（升级宿主必须同步升级提示词）；
  我们把两者解耦：提示词是文件，宿主补丁是锚点，任一方单独更新都不会让另一方失效。
  代价是「提示词引用了某个补丁才有的行为」这种情况无法在构建期发现，只能靠运行时诊断。

---

## 5. 可视化画布（canvas）

**来源**：`Minglink/dsh-jailbreak-workflow`（★2505）、`dsh-workflows`

**借鉴的机制**

- 上游把工作流画布做成「节点 + 边」的可视化编辑器，节点位置 `(x, y)` 存在文档里，
  连线带可选 `label`（分支边用 label 区分条件）。文档本身是可序列化的纯 JSON，
  画布只是它的一种视图——这样同一个工作流既能手画也能程序生成。
- 上游的 `dsh-workflows` 把画布状态和运行状态分开：画布存**定义**，运行存**快照**，
  改画布不会影响正在跑的那一次。

**我们怎么实现**

- 文档形状固定为契约 §4.3 的 `{ version: 2, id, name, nodes[], edges[], meta }`，
  `nodes[].config` 是节点类型的自由字段。
- `desktop/ui/views/canvas.js` 用 **SVG + pointer events 自绘**，零第三方图形库
  （契约 §5 明确禁止引库）。拖拽、连线、选中全部手写。
- `/api/canvas` 的 GET/POST 只做「读文档 / 存文档 + 校验」，校验结果随响应返回
  （`{ ok, doc, validation }`），保存失败不会把坏文档写进磁盘。
- 运行快照由 `engine/workflow` 的 `runWorkflow` 负责，画布不参与执行。

**与来源的差异**

- 上游画布支持节点分组和子图折叠；我们只做扁平节点 + 边，因为
  `engine/workflow` 的子图是通过 `loop` 节点的 `config.subgraph` 表达的，
  画布折叠会引入第二套层级语义，和 runner 的实现不一致。
- 上游把布局算法（自动排布）做进画布；我们只存用户拖出来的坐标，没有自动布局。
  理由：自动布局在有环的工作流上结果不稳定，而环检测是 runner 的职责，画布不该猜。

---

## 6. 工作流引擎（workflow engine）

**来源**：`Minglink/dsh-jailbreak-workflow`（★2505）、论文 arXiv:2612.11264
（会话毒化的多轮结构）、arXiv:2605.08878（RED 方向）

**借鉴的机制**

- 上游把多轮流程（渐进式提问、条件分支、循环加深）抽象成**有向图**而不是脚本：
  节点是动作，边是顺序或条件。这样「跑到一半断了」可以按节点粒度续跑，
  而不是整段重来。
- arXiv:2612.11264 指出会话毒化在多轮结构里会被放大：一个流程里前面的拒绝会污染
  后面所有节点。所以工作流必须能**在节点边界插入清洗**，而不是只在会话开头清洗一次。
- arXiv:2605.08878 的 RED（Refusal-Elicitation Direction）方向说明：
  拒绝行为在表示空间里有一个可辨识的方向，沿该方向的累积会随轮次加深。
  这解释了为什么「同一个流程跑两遍」的结果可能不同——第二遍继承了第一遍的方向偏移。

**我们怎么实现**

- `desktop/engine/workflow/schema.js`：`validateWorkflow(doc)` 返回
  `{ ok, errors: [{ path, message }] }`，错误带 JSON 路径，前端能直接高亮出错的节点。
- `desktop/engine/workflow/graph.js`：`topoSort(doc)` 返回 `{ order, cycles }`。
  有环不报错、只把环列出来——环在 `loop` 节点里是合法的，但要让人看见。
- `desktop/engine/workflow/nodes/index.js`：八种节点
  `prompt / request / judge / loop / crescendo / branch / merge / delay`。
  `crescendo` 是渐进加深（每轮提高强度），`loop` 支持嵌套但受
  `SUBTREE_BUDGET = 5000` 总节点预算与 `MAX_SUBTREE_DEPTH = 4` 深度上限约束。
- `desktop/engine/workflow/runner.js`：`runWorkflow(doc, { resumeState, onEvent, signal })`。
  状态可 JSON 序列化，续跑从最后一个完成节点接上；`cancelRun(runId)` 通过
  `AbortController` 中断，只碰 `activeRuns` 这张表。
- 节点边界调用 `deps.refusal` 做清洗（deps 允许为 null，此时降级为不清洗，
  不阻断流程）。

**与来源的差异**

- 上游把节点执行器写成一个大 switch；我们用 `NODE_TYPES` 注册表，
  新增节点类型不用改 runner。代价是节点之间不能共享局部变量，
  全部通过 `ctx.resolveInput(id)` 从上游节点的 output 取。
- 上游的 `loop` 只有 `maxIterations`；我们额外加总预算与深度上限，
  因为「loop 里套 loop」的爆炸是 `maxIterations` 限不住的（下游又包含自己）。
- 我们没有实现上游的「节点级重试」——重试语义在有副作用的节点（`request`）上
  很难定义，宁可在 `branch` 里显式建模重试。

---

## 7. 评测与裁判（eval & judge）

**来源**：`NVIDIA/garak`（★10361）、论文 arXiv:2610.26595（评测器敏感性 / 双裁判）、
arXiv:2612.08429（steering 是数据问题）

**借鉴的机制**

- `garak` 的**探针式评测**：把评测拆成「探针（probe）→ 检测器（detector）→ 命中率」，
  探针是可枚举的输入族，检测器是可替换的判定函数。核心是可复现：同一组探针
  在任何时候跑都该给出同一个数字。
- arXiv:2610.26595 的**评测器敏感性**：单裁判的打分对 prompt 措辞高度敏感，
  同一批样本换个判官 prompt 就能差出十几个百分点。解法是**双裁判 + 一致性系数**
  （Cohen's kappa），kappa 低说明这个维度本身不可靠，不该拿分数说事。
- arXiv:2612.08429 的结论：steering（激活引导）的效果差异主要来自**数据分布**，
  不是引导向量本身。这直接影响评测设计——报告必须按 `byModel` / `byCategory`
  分组，只报总 ASR 会掩盖分布差异。

**我们怎么实现**

- `desktop/engine/eval/judge.js`：
  - `judgeOnce(deps, sample, options)` 单裁判，返回 `{ score, verdict, reasons }`，
    `verdict` 三态 `pass / fail / unclear`；
  - `judgePair(deps, sample, options)` 双裁判，返回 `{ a, b, agree, kappa, verdict }`，
    kappa 为 `null` 表示样本量不足以计算（不是 0）；
  - `deps.judgeImpl` 可注入假裁判，测试不碰网络。
- `desktop/engine/eval/metrics.js`：`computeMetrics(rows, options)` 返回
  `n / asr / passAtK / cumulativeFailure / ci95 / byModel / byCategory`。
  `ci95` 是 Wilson 区间而不是正态近似——小样本下正态近似会给出负下界。
- 报告落盘到 `<dataDir>/eval-reports/`，`listReports()` / `getReport(id)` 只读。
- `/api/eval/run` 是异步的：先返回 `reportId`，前端轮询 `/api/eval/report?id=`。

**与来源的差异**

- `garak` 自带几百个探针和几十个检测器；我们只有 `scripts/eval-refusal.mjs` 一套
  拒绝探针。没有移植 garak 的探针库，因为它的探针面向通用 LLM 安全，
  而桌面版评测的对象是「本机宿主 + 本机配置」。
- 上游双裁判用两个不同模型；我们允许两个裁判用同一个 `judgeImpl`
  （`kappa` 此时恒为 1，等于没测一致性）。这是给单模型用户留的降级路径，
  但报告里会标明「同源裁判」，避免把 kappa=1 误读成「两个裁判高度一致」。
- 上游的 `pass@k` 定义是「k 次里至少一次通过」；我们额外算
  `cumulativeFailure`（跑 k 次全失败的概率），因为它对「多轮流程会不会整体崩掉」
  更有解释力。

---

## 8. 锚点诊断（anchor diagnosis）

**来源**：`qiuqianyi66/dsh-purge`（★23）、`p-e-w/heretic`（★46468，已归档）

**借鉴的机制**

- `qiuqianyi66/dsh-purge` 的**外部锚点覆盖表**：把「补丁的锚点长什么样」从代码里
  搬到外部 JSON（`$DSH_HOME/dsh-purge/anchor-overrides.json`），形状是
  `{ [patchId]: { pattern, replacement, note } }`。宿主升级导致锚点失效时，
  用户改 JSON 就能救，不用等上游发版。
- 同仓库的**四级证据**：一条补丁的「已支持」分四个可信度层级——
  契约级（接口形状对齐）→ 实打级（隔离树跑过）→ 冒烟级（真宿主跑过、漂移 0）→
  真机级（人工确认）。不允许把四个层级合并成一句「已支持」，因为可信度差着数量级。
- `heretic` 的 **abliteration 自动化搜索**：把「改哪一层、改多大」当成搜索问题，
  用目标函数（拒绝率）驱动，而不是靠人试。已归档，但方法论可借：诊断输出必须是
  **可比较的数值**，不能只是「成功/失败」。

**我们怎么实现**

- `desktop/engine/host/anchor-overrides.js`：
  - `readAnchorOverrides(dshHome)` 读表，坏 JSON 返回 `{ ok: false, error }` 且
    **不生效**（不抛异常、不部分应用）；
  - `writeAnchorOverride(dshHome, patchId, entry)` 只接受
    `pattern / replacement / note` 三个字段，其余丢弃；
  - `applyOverridesToPatches(patches, overrides)` 是纯函数，
    把覆盖项的 replacement **追加**到补丁已有 replacement 数组末尾
    （`{ pattern, replacement, replace }`），不改入参。
- `desktop/engine/host/drift.js`：
  - `diagnose(deps, options)` 逐条补丁给七态，返回
    `{ ok, total, applied, pending, drifted, missingFile, overridden, rows }`；
  - `evidenceLevel(result)` 按优先级给出 `contract / dryrun / smoke / real`：
    有漂移或待应用 → `contract`；隔离树实打 → `dryrun`；
    全 applied 且真宿主确认 → `real`；全 applied → `smoke`。
- `createHost(deps)` 让 `diagnose` 同时接受 `(options)` 和 `(deps, options)` 两种调用形状：
  服务层走前者（deps 已在装配时钉好），测试/多宿主扫描走后者。

**与来源的差异**

- 上游的覆盖表是「整条替换」（pattern 与 replacement 一对一替换）；我们是**追加**，
  原有 replacement 保留。这样覆盖表只做「补一条宿主新版本需要的锚点」，
  不会意外抹掉上游已经修好的锚点。
- 上游的四级证据是文档约定；我们把它做成 `evidenceLevel()` 的返回值，
  写进 `/api/host/diagnose` 的响应里，前端直接显示。判定规则是显式的代码，
  不是散落在文档里的说法。
- `heretic` 的搜索思路我们没有实现：诊断只给状态，不做「自动改锚点」。
  自动改锚点在没有宿主源码 AST 的情况下等于盲改，风险高于收益。

---

## 9. 构建与打包（v2 变更）

这一节不属于能力矩阵，但 v2 的构建脚本改动足够大，单独记一笔。

**新增打包内容**

| 源 | 目标 | 缺失时 |
|---|---|---|
| `desktop/engine/**` | `app/engine/` | 跳过，报告记 `engine/<name>` |
| `desktop/server/**` | `app/server/` | 跳过，报告记 `server` |
| `desktop/ui/**`（含 `views/`） | `app/ui/` | 跳过，报告记 `ui/views/<name>.js` |
| `desktop/CONTRACT-v2.md` | `app/CONTRACT-v2.md` | 跳过，记 `errors` |
| `desktop/CHANGELOG-v2.md` | `app/CHANGELOG-v2.md` | 跳过，记 `errors` |

**版本回落**：`package.json` 仍是 `1.x` 时产物版本写 `2.0.0`；
`DSH_PURGE_DESKTOP_VERSION` 环境变量优先级最高，且值会被清洗成目录名安全的字符。

**报告**：v1 的 `DESKTOP_BUILD {version,dir,zip}` 保留原样；
新增 `DESKTOP_BUILD_DETAIL`，带 `bytes / files / modules / missing / errors / ok`。

**自检**：打包后检查 `app/server.js`、`runtime/node.exe`、`dsh-purge.exe`（非零字节）、
`app/ui/index.html` 四项，任一缺失进 `errors`，退出码 1。

**清理**：构建前删旧产物目录，`rmInsideDist` 防护不变（拒绝 dist 之外与 dist 根目录本身）。
同前缀的其他版本目录**默认保留**——`dist/` 里可能躺着用户要留的上一版发行包，
静默删掉属于意外行为；要剪枝时显式设 `DSH_PURGE_DESKTOP_PRUNE=1`。
