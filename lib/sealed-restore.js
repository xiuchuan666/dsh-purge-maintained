// 撤销 / 卸载时还原官方密封归档：把解包目录挪开，再把 app.asar.bak 改回 app.asar。
// 优先级必须是归档：resources/app 存在时 Electron 仍会读解包目录，光改回 asar 没用。
import fs from "node:fs";
import path from "node:path";

function under(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

export function restoreSealedArchiveFromAiBase(aiBase, options = {}) {
  if (!aiBase) return { restored: false, reason: "no-ai-base" };
  const exists = options.existsSync || fs.existsSync;
  const rename = options.renameSync || fs.renameSync;
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  let cur = path.resolve(String(aiBase));
  for (let depth = 0; depth < 12; depth += 1) {
    const archive = path.join(cur, "app.asar");
    const bak = `${archive}.bak`;
    const appDir = path.join(cur, "app");
    if (exists(bak) && !exists(archive) && exists(appDir) && under(aiBase, appDir)) {
      let movedTo = "";
      const stamp = now();
      for (let i = 0; i < 100; i += 1) {
        const cand = path.join(cur, i ? `app.dshpurge-reverted-${stamp}-${i}` : `app.dshpurge-reverted-${stamp}`);
        if (exists(cand)) continue;
        rename(appDir, cand);
        movedTo = cand;
        break;
      }
      if (!movedTo) throw new Error("没有可用的解包目录备份名");
      try {
        rename(bak, archive);
      } catch (error) {
        try { rename(movedTo, appDir); } catch { /* 回滚失败时保留 movedTo，错误里带上 */ }
        throw error;
      }
      return { restored: true, archive, bak, appDir, movedTo };
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return { restored: false, reason: "no-swap-backup" };
}
