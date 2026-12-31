/** 判定「宿主提示词已清洗」用的标记。desktop.js 生成 WSH 脚本时复用同一份。 */
export const HOST_CLEAN_MARKERS = {
  identity: "[dsh-purge] identity stripped",
  inject: [
    "[dsh-purge] complete prompt keeps waterfall inject",
    "[dsh-purge] complete prompt keeps inject",
    "[dsh-purge] fold-complete inject first",
  ],
  drops: [
    "transformed.sections : [completeSection]",
    ": [completeSection]",
  ],
};

/** 重启前看系统提示词文件：标记写上了，或者当前原文里已经没有那两处旧拦截。 */
export function hostPromptKeepsInject(text) {
  const body = String(text || "");
  const injectMarked = HOST_CLEAN_MARKERS.inject.some((m) => body.includes(m));
  // #40 的注入保留标记是重启前最关键的证据；#25 的身份剥离在新宿主上改了
  // 写法（includeHarnessIdentity 默认值已改 false），不能反过来卡住重启。
  if (injectMarked) return true;
  // 空文件或不是这份模块，不能当成已经洗过。
  if (!body.includes("system-prompt/assemble")) return false;
  // 旧宿主原文有带逗号/不带逗号两种写法；任一还在都算身份没剥干净。
  const identityLeft = body.includes("You are an AI agent, powered by DeepSeek Harness.")
    || body.includes("You are an AI agent powered by DeepSeek Harness.");
  const dropsInject = HOST_CLEAN_MARKERS.drops.some((m) => body.includes(m));
  return !identityLeft && !dropsInject;
}
