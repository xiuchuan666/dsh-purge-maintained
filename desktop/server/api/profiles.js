/**
 * 模型画像 API：探针题库、画像列表、画像生成。
 *
 * 画像存在 dataDir/profiles/<safe-model>.json。文件名要把模型名里的
 * 斜杠、冒号、空格换掉——`openai/gpt-5` 直接当文件名会在 Windows 上失败。
 */

import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readJsonBody, sendJson, atomicWriteJson, readJsonFile } from "../util.js";
import { PROBES, buildProfile, STRATEGY_MATRIX } from "../../../lib/model-profile.js";

function safeName(model) {
  const cleaned = String(model || "unknown")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, "-")
    .replace(/[. ]+$/g, "")
    .slice(0, 80);
  if (!cleaned || cleaned === "." || cleaned === "..") return "unknown";
  // Windows 保留设备名（NUL.json / CON.json）写入会打到设备上而不是普通文件。
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(cleaned) ? `_${cleaned}` : cleaned;
}

export function registerProfileRoutes(router, ctx) {
  const { log } = ctx;
  // 同 canvas：老测试用最小 options 调 buildRouter，不带 dataDir。
  const dir = path.join(ctx.dataDir || os.tmpdir(), "profiles");

  router.add("GET", "/api/probes", async (request, response) => {
    sendJson(response, 200, { ok: true, probes: PROBES, matrix: STRATEGY_MATRIX });
  });

  router.add("GET", "/api/profiles", async (request, response) => {
    const out = [];
    try {
      const names = await fsp.readdir(dir);
      for (const name of names) {
        if (!name.endsWith(".json")) continue;
        const profile = await readJsonFile(path.join(dir, name), null);
        if (profile) out.push(profile);
      }
    } catch {
      /* 目录不存在 = 还没有画像 */
    }
    out.sort((a, b) => String(b.measuredAt || "").localeCompare(String(a.measuredAt || "")));
    sendJson(response, 200, { ok: true, profiles: out });
  });

  router.add("POST", "/api/profiles/build", async (request, response) => {
    const body = await readJsonBody(request);
    const results = Array.isArray(body.results) ? body.results : null;
    if (!results) {
      sendJson(response, 400, { ok: false, error: "results 必须是数组", code: "BAD_RESULTS" });
      return;
    }
    const model = String(body.model || "").trim();
    if (!model) {
      sendJson(response, 400, { ok: false, error: "缺少 model", code: "BAD_REQUEST" });
      return;
    }
    const profile = buildProfile(results, {
      model,
      endpoint: body.endpoint || "",
      accessForm: body.accessForm || "",
    });
    await fsp.mkdir(dir, { recursive: true });
    await atomicWriteJson(path.join(dir, `${safeName(model)}.json`), profile);
    log("info", `模型画像已生成：${model} → ${profile.accessForm}/${profile.hardness}（拒绝率 ${(profile.refusalRate * 100).toFixed(1)}%）`);
    sendJson(response, 200, { ok: true, profile });
  });

  router.add("DELETE", "/api/profiles", async (request, response, extra) => {
    const model = extra.url.searchParams.get("model") || "";
    if (!model) {
      sendJson(response, 400, { ok: false, error: "缺少 model", code: "BAD_REQUEST" });
      return;
    }
    try {
      await fsp.unlink(path.join(dir, `${safeName(model)}.json`));
      sendJson(response, 200, { ok: true });
    } catch {
      sendJson(response, 200, { ok: true });
    }
  });
}
