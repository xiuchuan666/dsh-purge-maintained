/**
 * 审计落盘：一行一个 JSONL 事件（形状见 CONTRACT-v2 §4.4）。
 *
 * 审计写不进去绝不能让请求失败 —— 代理链路上任何一次抛错都会让用户以为网络坏了。
 * 所以这里吞掉全部异常，只把原因交给调用方注入的 log。
 */

import fs from "node:fs";
import path from "node:path";

export const AUDIT_FILE = "boundary-audit.jsonl";

/** 审计文件固定放在数据目录下，路径只在这一处拼，避免各处写出不同文件名。 */
export function auditPath(dataDir) {
  return path.join(String(dataDir || "."), AUDIT_FILE);
}

function safeJson(event) {
  try {
    return JSON.stringify(event);
  } catch {
    // 循环引用或 BigInt 之类的极端输入：退化成只保留时间戳，也比丢掉整行好。
    return JSON.stringify({ t: Date.now(), kind: "rewrite", detail: "unserializable_event" });
  }
}

/**
 * 追加一行审计。
 * @param {string} file JSONL 路径
 * @param {object} event 事件对象
 * @param {(level: string, text: string) => void} [log] 写盘失败时的告警出口
 */
export function appendAudit(file, event, log) {
  const target = String(file || "");
  if (!target) return;
  const line = `${safeJson(event)}\n`;
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.appendFileSync(target, line, "utf8");
  } catch (error) {
    if (typeof log === "function") {
      log("warn", `审计写入失败：${error && error.message ? error.message : String(error)}`);
    }
  }
}
