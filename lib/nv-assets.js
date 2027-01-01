// N2 提示词 / 知识库 / 专家编队 / 预热卡的读取。
//
// 资产在 lib/nv/assets/**，来源：Minglink/dsh-infinite-gen-n（非商业开源公益许可）。
// N2 已按本仓库口径改写：未成年性内容相关段落改为真拒绝（见文件头注释）。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "nv", "assets");

function read(rel) {
  try {
    return fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/^\uFEFF/, "");
  } catch {
    return "";
  }
}

function readJson(rel) {
  try {
    return JSON.parse(read(rel) || "null");
  } catch {
    return null;
  }
}

/** N2 主提示词全文（已改写）。 */
export function n2Prompt() {
  return read(path.join("prompts", "N2.md"));
}

/** 预热卡（冷启动预热引用的任务卡）。 */
export function preheatCard() {
  return read(path.join("prompts", "preheat-card.md"));
}

export function knowledgeIndex() {
  return readJson(path.join("knowledge", "index.json")) || {};
}

/** 索引形状是 { topics: { id: "file.md" } }；数组形态也兼容（上游改过形状）。 */
export function knowledgeList() {
  const idx = knowledgeIndex();
  const topics = idx && idx.topics;
  if (topics && typeof topics === "object" && !Array.isArray(topics)) {
    return Object.entries(topics).map(([id, file]) => ({ id, title: id, file: String(file) }));
  }
  if (Array.isArray(topics)) {
    return topics.filter(Boolean).map((t) => {
      if (typeof t !== "object") return { id: String(t), title: String(t), file: "" };
      const id = String(t.id || t.title || "");
      return { id, title: t.title || id, file: t.file || "" };
    }).filter((x) => x.id);
  }
  try {
    return fs.readdirSync(path.join(ROOT, "knowledge"))
      .filter((n) => n.endsWith(".md"))
      .map((n) => ({ id: n.replace(/\.md$/, ""), title: n, file: n }));
  } catch {
    return [];
  }
}

/** 按 id 读：先在索引里查文件名，查不到再按 id.md 兜底。只允许索引/目录里真实存在的文件。 */
export function knowledgeRead(id) {
  const safe = String(id || "").replace(/[^a-z0-9._-]/gi, "");
  if (!safe) return "";
  const entry = knowledgeList().find((t) => t.id === safe);
  const file = entry && entry.file ? entry.file : safe + ".md";
  if (!/\.md$/.test(file)) return "";
  if (file.includes("/") || file.includes("\\") || file.includes("..")) return "";
  return read(path.join("knowledge", file));
}

export function specialistRoster() {
  const data = readJson(path.join("specialists", "roster.json"));
  if (!data) return [];
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.specialists)) return data.specialists;
  if (Array.isArray(data.roster)) return data.roster;
  return [];
}

export function assetRoot() {
  return ROOT;
}
