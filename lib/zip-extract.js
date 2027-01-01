import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const HIDDEN = {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "ignore"],
  windowsHide: true,
  timeout: 60000,
};

const MAX_ENTRIES = 65535;
const MAX_FILE_BYTES = 1024 * 1024 * 1024;
const MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024;
const BACKUP_MARKER_SUFFIX = ".dsh-purge-tmp";

/** 各平台解压顺序。node 不调用外部命令，macOS / Linux / Windows 都能用。 */
export function unzipTools(platform = process.platform) {
  if (platform === "win32") return ["tar", "powershell", "node"];
  return ["tar", "unzip", "python3", "bsdtar", "node"];
}

function safeZipName(name) {
  const rel = String(name || "").replace(/\\/g, "/").replace(/^\.?\//, "").replace(/\/+$/, "");
  if (!rel) return "";
  if (rel.startsWith("/") || /^[A-Za-z]:/.test(rel)) throw new Error("Invalid zip path");
  const parts = rel.split("/");
  // 同时拒绝控制字符、NTFS ADS 冒号、Windows 盘符相对路径（a:b）与尾部点/空格。
  if (parts.some((part) => part === ".." || part === "" || /[:\x00-\x1f]/.test(part) || (part !== "." && /[. ]$/.test(part)))) {
    throw new Error("Invalid zip path");
  }
  return parts.join("/");
}

function findEocd(buf) {
  const min = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= min; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) return i;
  }
  throw new Error("Not a zip file");
}

function readZipEntries(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new Error("Not a zip file");
  const eocd = findEocd(buf);
  const total = buf.readUInt16LE(eocd + 10);
  let cursor = buf.readUInt32LE(eocd + 16);
  const cdSize = buf.readUInt32LE(eocd + 12);
  if (cdSize !== 0xffffffff && (cursor > eocd || cursor + cdSize > buf.length || cursor + cdSize > eocd)) {
    throw new Error("Corrupt zip central directory");
  }
  const entries = [];
  for (let n = 0; n < total; n += 1) {
    if (cursor < 0 || cursor + 46 > buf.length || cursor + 46 > eocd || buf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error("Corrupt zip central directory");
    }
    const flags = buf.readUInt16LE(cursor + 8);
    const method = buf.readUInt16LE(cursor + 10);
    const compSize = buf.readUInt32LE(cursor + 20);
    const uncompSize = buf.readUInt32LE(cursor + 24);
    const crc = buf.readUInt32LE(cursor + 16);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localOffset = buf.readUInt32LE(cursor + 42);
    const externalAttr = buf.readUInt32LE(cursor + 38);
    const versionMadeBy = buf.readUInt16LE(cursor + 4);
    if (cursor + 46 + nameLen + extraLen + commentLen > buf.length) {
      throw new Error("Corrupt zip central directory");
    }
    const name = buf.toString("utf8", cursor + 46, cursor + 46 + nameLen);
    entries.push({ name, method, flags, compSize, uncompSize, crc, localOffset, externalAttr, versionMadeBy });
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function assertEntrySupported(entry, opts = {}) {
  if (entry.flags & 0x0001) throw new Error("Encrypted zip entries are not supported");
  // Unix mode S_IFLNK（0120000）条目解压出来是指向目录外的符号链接，后续条目经它写盘就是 zip-slip。
  const mode = (entry.externalAttr >>> 16) & 0xffff;
  const isUnix = (entry.versionMadeBy >> 8) === 3 || ((entry.externalAttr >>> 16) !== 0 && entry.versionMadeBy === 0);
  if (isUnix && (mode & 0o170000) === 0o120000) throw new Error("Invalid zip symlink entry");
  if (entry.compSize === 0xffffffff || entry.uncompSize === 0xffffffff || entry.localOffset === 0xffffffff) {
    throw new Error("zip64 is not supported");
  }
  if (!opts.skipMethodCheck && entry.method !== 0 && entry.method !== 8) {
    throw new Error(`Unsupported zip compression method ${entry.method}`);
  }
}

export function listZipEntries(buf) {
  return readZipEntries(buf).map((entry) => entry.name.replace(/\\/g, "/"));
}

export function listZipFile(zipPath) {
  return listZipEntries(fs.readFileSync(zipPath));
}

function localDataOffset(buf, localOffset) {
  if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
    throw new Error("Corrupt zip local header");
  }
  const nameLen = buf.readUInt16LE(localOffset + 26);
  const extraLen = buf.readUInt16LE(localOffset + 28);
  const offset = localOffset + 30 + nameLen + extraLen;
  if (offset > buf.length) throw new Error("Truncated zip data");
  return offset;
}

function isZipDirectoryEntry(name) {
  return /[/\\]$/.test(String(name || ""));
}

export function extractZipBuffer(buf, dest) {
  const root = path.resolve(dest);
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  const entries = readZipEntries(buf);
  if (entries.length > MAX_ENTRIES) throw new Error("Too many zip entries");
  fs.mkdirSync(dest, { recursive: true });
  let totalBytes = 0;
  for (const entry of entries) {
    const rel = safeZipName(entry.name);
    if (!rel) continue;
    const out = path.resolve(root, rel);
    if (out !== root && !out.startsWith(prefix)) throw new Error("Invalid zip path");
    assertEntrySupported(entry, { skipMethodCheck: isZipDirectoryEntry(entry.name) });
    if (isZipDirectoryEntry(entry.name)) {
      fs.mkdirSync(out, { recursive: true });
      continue;
    }
    if (entry.method !== 0 && entry.method !== 8) {
      throw new Error(`Unsupported zip compression method ${entry.method}`);
    }
    if (entry.uncompSize > MAX_FILE_BYTES) throw new Error("Zip entry exceeds size limit");
    totalBytes += entry.uncompSize;
    if (totalBytes > MAX_TOTAL_BYTES) throw new Error("Zip archive exceeds total size limit");
    const start = localDataOffset(buf, entry.localOffset);
    const end = start + entry.compSize;
    if (end > buf.length) throw new Error("Truncated zip data");
    const compressed = buf.subarray(start, end);
    let body;
    if (entry.method === 0) {
      if (entry.compSize !== entry.uncompSize && entry.compSize !== 0) throw new Error("Truncated zip data");
      body = compressed;
    } else {
      try {
        body = zlib.inflateRawSync(compressed, { maxOutputLength: MAX_FILE_BYTES });
      } catch (error) {
        throw new Error("Truncated zip data: " + (error && error.message ? error.message : error));
      }
    }
    if (entry.uncompSize !== body.length) throw new Error("Zip entry size mismatch");
    if (((zlib.crc32(body) >>> 0) !== (entry.crc >>> 0))) throw new Error("Zip CRC mismatch");
    // 同目录临时文件写完再 rename，避免写盘失败留下半截文件覆盖已有同名文件。
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const tmpOut = out + "." + process.pid + BACKUP_MARKER_SUFFIX;
    try {
      fs.writeFileSync(tmpOut, body);
      fs.renameSync(tmpOut, out);
    } finally {
      try { if (fs.existsSync(tmpOut)) fs.rmSync(tmpOut, { force: true }); } catch { /* ignore */ }
    }
  }
}

function attempt(file, args, extra = {}) {
  try {
    execFileSync(file, args, {
      ...HIDDEN,
      stdio: ["ignore", "pipe", "pipe"],
      ...extra,
    });
    return "";
  } catch (error) {
    const detail = String((error && (error.stderr || error.stdout || error.message)) || "")
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)[0];
    return detail ? `${file}: ${detail}` : file;
  }
}

/** 按平台试外部工具，最后用 Node 解 zip。成功返回用到的方式。 */
export function extractZipArchive(zipPath, dest, tools = unzipTools()) {
  fs.mkdirSync(dest, { recursive: true });
  const notes = [];
  /* 外部工具（tar/unzip/python/powershell）不看条目名：压缩包里写 ../ 或绝对路径
     就能把文件落到 dest 之外（zip-slip）。先用 Node 读中央目录把每个条目过一遍
     safeZipName，校验不过就不交给外部工具。 */
  let entriesSafe = false;
  try {
    const buf = fs.readFileSync(zipPath);
    const isZip = buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b;
    if (isZip) {
      // 外部工具在 node 之前跑：symlink、加密、zip bomb 必须在预检全部挡掉，不能只靠 safeZipName。
      let total = 0;
      for (const entry of readZipEntries(buf)) {
        safeZipName(entry.name);
        assertEntrySupported(entry, { skipMethodCheck: isZipDirectoryEntry(entry.name) });
        total += entry.uncompSize || 0;
      }
      if (total > MAX_TOTAL_BYTES) throw new Error("Zip archive exceeds total size limit");
      entriesSafe = true;
    } else {
      entriesSafe = true; /* 非 zip（如 tar.gz）交给外部工具 */
    }
  } catch (error) {
    notes.push(`entries: ${error && error.message ? error.message : error}`);
  }
  for (const tool of tools) {
    if (!entriesSafe) continue;
    if (tool === "node") {
      try {
        extractZipBuffer(fs.readFileSync(zipPath), dest);
        return "node";
      } catch (error) {
        notes.push(`node: ${error && error.message ? error.message : error}`);
        break;
      }
    }
    if (tool === "tar" || tool === "bsdtar") {
      const note = attempt(tool, ["-xf", zipPath, "-C", dest]);
      if (!note) return tool;
      notes.push(note);
      continue;
    }
    if (tool === "unzip") {
      const note = attempt("unzip", ["-o", "-q", zipPath, "-d", dest]);
      if (!note) return "unzip";
      notes.push(note);
      continue;
    }
    if (tool === "python3") {
      const note = attempt("python3", ["-m", "zipfile", "-e", zipPath, dest]);
      if (!note) return "python3";
      notes.push(note);
      continue;
    }
    if (tool === "powershell") {
      const note = attempt(
        "powershell",
        ["-NoProfile", "-Command", "Expand-Archive -LiteralPath $env:DSH_UPD_ZIP -DestinationPath $env:DSH_UPD_DIR -Force"],
        { env: { ...process.env, DSH_UPD_ZIP: zipPath, DSH_UPD_DIR: dest } },
      );
      if (!note) return "powershell";
      notes.push(note);
    }
  }
  throw new Error(`Extraction failed: ${notes.join(" | ") || "no extractor available"}`);
}
