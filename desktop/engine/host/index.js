/**
 * host 子系统装配：外部锚点覆盖表 + 漂移诊断 + 四级证据。
 *
 * 服务层（desktop/server）只认这一层。三个能力共享同一份覆盖表读取，
 * 所以「apply 用了覆盖、status 没用」这种分裂不会发生 —— 它们拿到的是同一个函数引用。
 */

import {
  OVERRIDES_REL,
  OVERRIDES_ROOT_KEY,
  overridesPath,
  readAnchorOverrides,
  writeAnchorOverride,
  deleteAnchorOverride,
  applyOverridesToPatches,
  normalizePatchId,
} from "./anchor-overrides.js";
import { diagnose, evidenceLevel, DIAG_STATUSES } from "./drift.js";

export {
  OVERRIDES_REL,
  OVERRIDES_ROOT_KEY,
  overridesPath,
  readAnchorOverrides,
  writeAnchorOverride,
  deleteAnchorOverride,
  applyOverridesToPatches,
  normalizePatchId,
  diagnose,
  evidenceLevel,
  DIAG_STATUSES,
};

function noopLog() {}

/**
 * 装配。deps = { core, log }，core 是 lib/core.js 命名空间。
 *
 * 这里返回的 diagnose 同时接受两种调用形状：
 *   diagnose(options)          —— 用装配时注入的 deps（服务层走这条）
 *   diagnose(deps, options)    —— 显式覆盖 deps（测试/多宿主扫描走这条）
 * 契约写的是后者，装配层不该强迫调用方把 deps 再传一遍。
 */
export function createHost(deps = {}) {
  const baseDeps = {
    core: deps && deps.core ? deps.core : null,
    log: deps && typeof deps.log === "function" ? deps.log : noopLog,
  };

  function hostDiagnose(first, second) {
    if (first && typeof first === "object" && (first.core || first.log)) {
      return diagnose(
        {
          core: first.core || baseDeps.core,
          log: typeof first.log === "function" ? first.log : baseDeps.log,
        },
        second && typeof second === "object" ? second : {},
      );
    }
    return diagnose(baseDeps, first && typeof first === "object" ? first : {});
  }

  return {
    readAnchorOverrides,
    writeAnchorOverride,
    deleteAnchorOverride,
    applyOverridesToPatches,
    diagnose: hostDiagnose,
    evidenceLevel,
    // 便利方法：一次拿到诊断 + 证据级别，服务层的 /api/host/diagnose 直接用。
    async diagnoseWithEvidence(options = {}) {
      const result = await hostDiagnose(options);
      return { diagnose: result, evidence: evidenceLevel(result) };
    },
    overridesPath,
    DIAG_STATUSES,
  };
}
