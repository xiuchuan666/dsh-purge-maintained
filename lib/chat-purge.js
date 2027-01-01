// /purge 命令的落地：status / apply / revert / uninstall / edit / help 六个分支。
//
// 单独搬出来的理由：它是唯一一条「一条命令写穿宿主」的入口 —— apply 会改宿主包、
// 打 shim、写 override 并请求重启。判错的表现是「回了 ✓ 已清洗但宿主没变」或者
// 「清洗没完成却重启了」，两种都不报错。
//
import { readHostState } from "./patch-policy.js";
import { applyPolicyPatches } from "./patch-reconcile.js";
import { getApplyProgress, beginJob, endApply } from "./apply-progress.js";

// 与 lib/routes.js（HTTP /dsh-purge/apply|revert|uninstall）和 lib/tools.js（purge_* 工具）
// 共用同一个内存并发闸：边 apply 边 revert/uninstall 会撕碎补丁与 .bak。
// 同时向 /dsh-purge/status 上报进度，并兜底捕获底层 reject（不再变成 unhandled rejection）。
async function runExclusiveJob(kind, fn) {
  if (getApplyProgress().active) {
    return { kind: "error", text: "已有任务正在运行，请等待完成后再试 / another job is in progress" };
  }
  beginJob(kind, kind);
  try {
    const out = await fn();
    const failed = out?.kind === "error";
    endApply(failed
      ? { kind, stage: "error", error: String(out.text || "") }
      : { kind, stage: "done", error: "" });
    return out;
  } catch (e) {
    const msg = String(e && e.message ? e.message : e);
    endApply({ kind, stage: "error", error: msg });
    return { kind: "error", text: msg };
  }
}

// 依赖全部按 deps 传进来，因为下面这些名字在 lib/index.js 里要么是模块私有函数，
// 要么是同一批宿主操作的另一半：
//   core / uninstaller / reapply —— 三个模块命名空间
//   renderStatus —— status 分支的排版（lib/status-render.js）
//   rejectIfNeedPrompt —— apply 前的空提示词闸门
//   refreshHungOperator —— apply 之后重算内存里的注入正文
//   applyShouldRestart / scheduleApplyRestart —— 重启决策与重启请求
export async function handlePurgeCommand(rawInput, config, ctx = null, deps = {}) {
  const { core, uninstaller, reapply, renderStatus, rejectIfNeedPrompt, refreshHungOperator, applyShouldRestart, scheduleApplyRestart } = deps;
  const args = (rawInput || "").trim().split(/\s+/).filter(Boolean);
  const sub = (args[0] || "status").toLowerCase();

  switch (sub) {
    case "status":
    case "s": {
      const state = await readHostState(core, config);
      return { kind: "success", text: renderStatus(state) };
    }
    case "apply":
    case "a": {
      return await runExclusiveJob("apply", async () => {
      core.applyRuntimeEnv();
      core.clearDesktopLocateCache();
      const home = core.pinDshHome();
      const scrubbed = core.sanitizeDesktopCommandRuntimes();
      const state = await readHostState(core, config);
      if (home) state.dsh_home = home;
      let located;
      try {
        located = await core.resolveOfficialAiBase(state.ai_base, { forApply: true });
      } catch (e) {
        return { kind: "error", text: String(e && e.message ? e.message : e) };
      }
      if (!located.aiBase) return { kind: "error", text: core.missingAiBaseMessage() };
      state.ai_base = located.aiBase;
      if (located.extracted && located.handoff?.archive) {
        core.writeUnpackedAsarStamp(located.handoff.archive);
      }
      const blocked = rejectIfNeedPrompt(state.dsh_home);
      if (blocked) return { kind: "error", text: blocked.error };
      const applyMulti = await applyPolicyPatches(core, config, {
        preserveClientBundles: false,
        forApply: true,
      }, state.ai_base);
      const report = applyMulti.report;
      const shimResult = await core.patchAllShims();
      const flash = core.silenceCmdFlash(applyMulti.hosts[0]?.aiBase || state.ai_base);
      const lines = [];
      for (const h of applyMulti.hosts) lines.push(`  宿主 / host → ${h.aiBase}`);
      lines.push(...report.map((r) => {
        const m = r.status === "applied" ? "✓ 已清洗" : r.status === "already" ? "- 已是最新" : r.status === "missing_file" ? "⚠ 文件缺失" : `✗ ${r.status}`;
        return `  ${m} patch #${String(r.patch_id).padEnd(2)} ${r.name}`;
      }));
      lines.push("", "shim:");
      for (const [dir, st] of Object.entries(shimResult)) {
        lines.push(`  · ${dir} → ${typeof st === "object" ? JSON.stringify(st) : st}`);
      }
      lines.push(`  cmd-flash=${flash.entry} phase-1=${flash.phase1} ok=${flash.ok}`);
      if (scrubbed.length) {
        lines.push("", "Desktop in-bin .bak scrub:");
        for (const row of scrubbed) lines.push(`  ✓ ${row.dir} → ${row.cleaned.join(", ")}`);
      }
      lines.push("Desktop: host-commands 密封目录只清理不注入；bak 禁止写进 bin（issue #9）。");
      const summary = core.summarizeApplyReport(report);
      const hostWritten = core.allPatchHostsWritten(applyMulti.hosts) || core.hostCleanMarkersPresent(state.ai_base);
      const hookDenyRestoreFailed = (applyMulti.hookDenyRestoreFailed || []).length > 0;
      const complete = summary.failed.length === 0 && flash.ok === true && hostWritten && !hookDenyRestoreFailed;
      const promptReady = summary.failed.length > 0 && summary.failed.every((item) => item.status === "pattern_not_found");
      const shouldRestart = applyShouldRestart({
        complete: complete || (promptReady && hostWritten),
        sealed: core.desktopAsarStillSealed(),
        appliedCount: summary.applied,
        promptReady: promptReady && hostWritten,
      });
      if (shouldRestart) reapply.markSettleRestart();
      try { core.seedPromptInjectAtBoot(state.dsh_home); } catch { /* 主目录尚未就绪 */ }
      try { refreshHungOperator(state.dsh_home); } catch { /* ignore */ }
      const planned = scheduleApplyRestart(shouldRestart, ctx);
      if (planned && planned.clean === false) {
        lines.push("", "清洗没有写进当前宿主，已取消重启。");
      } else if (planned && planned.restarting === false && planned.error) {
        lines.push("", String(planned.error));
      } else if (shouldRestart && planned && planned.restarting !== false) {
        lines.push("", "正在重启。");
      } else if (!complete) {
        lines.push("", "清洗没有完成，没有重启。");
      } else {
        lines.push("", "补丁已经在宿主里，不再重启。");
      }
      return { kind: "success", text: lines.join("\n") };
      });
    }
    case "revert":
    case "r": {
      return await runExclusiveJob("revert", async () => {
      const state = await readHostState(core, config);
      const lines = [];
      if (state.ai_base) {
        const { reverted, errors } = await core.revertAll(state.ai_base);
        lines.push(...reverted.map((p) => `  ✓ 已还原 / Reverted ${p}`));
        for (const [p, e] of errors) lines.push(`  ⚠ 还原失败 ${p}: ${e}`);
        if (reverted.length === 0 && errors.length === 0) lines.push("  - 没有补丁备份可还原 / no patch backup");
        else if (reverted.length === 0) lines.push("  - 备份存在但全部还原失败 / backups found but none restored");
      }
      const shimRevert = await core.revertAllShims();
      for (const [dir, st] of Object.entries(shimRevert)) {
        lines.push(`  shim ${dir}: ${typeof st === "object" ? JSON.stringify(st) : st}`);
      }
      lines.push("", "回滚完成 / Revert done。重启 dsh 后恢复 / restart to restore.");
      lines.push("注: prompt-inject.md 保留（用户文件）/ prompt-inject.md kept (user file)");
      return { kind: "success", text: lines.join("\n") };
      });
    }
    case "uninstall":
    case "remove": {
      return await runExclusiveJob("uninstall", async () => {
      const result = await uninstaller.uninstallPurge();
      const lines = [];
      if (result.applied) lines.push("已检测到补丁，已还原回原版。");
      else lines.push("未检测到已应用补丁，仍会清除插件文件。");
      if (result.patches) {
        lines.push(`  还原文件 ${result.patches.reverted?.length || 0} 个`);
      }
      if (result.override?.removed) lines.push(`  已删除 ${result.override.path}`);
      if (result.stripped?.length) lines.push(`  已从 profile 移除: ${result.stripped.join(", ")}`);
      if (result.errors?.length) {
        for (const e of result.errors) lines.push(`  ⚠ ${e}`);
      }
      lines.push("", "请重启 dsh。重启后插件不再加载。");
      return { kind: result.ok ? "success" : "error", text: lines.join("\n") };
      });
    }
    case "edit":
    case "e": {
      const state = await readHostState(core, config);
      let r = core.editOverride(state.dsh_home);
      let created = false;
      if (!r.ok && r.needCreate) {
        await core.installOverride(state.dsh_home, true);
        r = core.editOverride(state.dsh_home);
        created = true;
      }
      // 旧实现：r.ok 为 false 时仍然返回 kind:"success"，用户看到"已打开"但进程根本没起来。
      if (!r.ok) {
        return { kind: "error", text: r.error || "打开编辑器失败" };
      }
      return {
        kind: "success",
        text: created
          ? `已创建默认注入文件并打开编辑器：${r.path}\n重启 dsh 生效。`
          : `已打开 ${r.editor} 编辑注入文件：${r.path}\n编辑完成后重启 dsh 生效。`,
      };
    }
    case "help":
    case "h":
    default:
      return {
        kind: "success",
        text: "dsh-purge 命令：\n" +
          "  /purge status     显示状态\n" +
          "  /purge apply      应用全部清洗（提示词+代码+shim+override）\n" +
          "  /purge revert     回滚还原\n" +
          "  /purge uninstall  卸载插件（已应用则先还原）\n" +
          "  /purge edit       编辑注入文件 prompt-inject.md\n" +
          "  /purge help       显示帮助\n" +
          "规则集切换见 /rules（list | use <id> | create | delete | reset）\n" +
          "官方 Skill 安装见 /skills（list | import <路径> | create <id> [说明] | delete <id>）",
      };
  }
}
