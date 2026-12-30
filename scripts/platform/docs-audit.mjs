// Executable doc governance (replaces docs/doc-governance.md and the pending
// scripts/doc-audit.mjs item). Checks:
//   - deleted docs stay deleted (docs-as-code migration guard)
//   - only whitelisted living docs remain; everything else is a data/prompt/legal asset
//   - relative markdown links resolve (dead-link audit)
//   - living docs stay under their size budget (README/AGENTS)
//   - stale version snapshots are flagged (>=5 patch versions behind)
//   - orphan check for non-exempt docs
import fs from 'node:fs';
import path from 'node:path';
import {
  DOC_AUDIT_EXEMPT, DOC_SIZE_LIMITS, DELETED_DOCS, LIVING_DOCS,
} from './constraints.mjs';
import { listFiles, posix, readText, REPO_ROOT } from './common.mjs';

const DEFAULT_EXEMPT = [/^skills\//, ...DOC_AUDIT_EXEMPT];
const LINK_EXEMPT = new Set(['release-notes.md']);

function isExempt(file, exempt = DEFAULT_EXEMPT) {
  return exempt.some((re) => (re instanceof RegExp ? re.test(file) : file.startsWith(re)));
}

function lineCount(text) {
  return text.split(/\r?\n/).length;
}

/** Extract markdown link/image targets outside fenced code blocks and inline code. */
export function extractMarkdownLinks(text) {
  const out = [];
  let fence = null; // { char, len } — closing fence must use the same char and at least the same length
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (m) {
      const run = m[1];
      if (!fence) {
        fence = { char: run[0], len: run.length };
        continue;
      }
      if (run[0] === fence.char && run.length >= fence.len && m[2].trim() === '') {
        fence = null;
        continue;
      }
    }
    if (fence) continue;
    const withoutInline = line.replace(/`[^`]*`/g, '');
    // 目标可用 <...> 包住（允许空格），也支持普通形式；测试用 __test_target__ 标记。
    const re = /!?\[[^\]]*\]\(\s*(?:<([^>\n]+)>|([^)\s]+))(?:\s+["'][^"']*["'])?\s*\)/g;
    let hit;
    while ((hit = re.exec(withoutInline))) out.push({ line: line.trim(), target: hit[1] !== undefined ? hit[1] : hit[2] });
  }
  return out;
}

export function isExternalLink(target) {
  return /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('#') || target.startsWith('//');
}

export function resolveMarkdownLink(fromFile, target) {
  const clean = String(target || '').replace(/^<|>$/g, '').split('#')[0];
  if (!clean) return null;
  let decoded = clean;
  try { decoded = decodeURIComponent(clean); } catch { /* keep raw */ }
  const baseDir = path.posix.dirname(posix(fromFile));
  const joined = path.posix.normalize(path.posix.join(baseDir === '.' ? '' : baseDir, decoded));
  // `../../outside` must not become a "valid" link just because the file exists outside the repo.
  if (joined === '..' || joined.startsWith('../')) return null;
  return joined.replace(/^\.\//, '');
}

/**
 * Audit documentation under `root`. Returns structured facts instead of printing;
 * `scripts/doc-audit.mjs` and the platform rules both consume it.
 */
export function auditDocs(root = REPO_ROOT, options = {}) {
  const living = options.livingDocs || LIVING_DOCS;
  const deletedDocs = options.deletedDocs || DELETED_DOCS;
  const exempt = options.exempt || DEFAULT_EXEMPT;
  const sizeLimits = options.sizeLimits || DOC_SIZE_LIMITS;
  const livingSet = new Set(living);
  const issues = [];
  const docs = [];

  const markdownFiles = listFiles(root, '', { extensions: ['.md'] }).filter((f) => !f.startsWith('.tmp'));
  for (const file of markdownFiles) {
    const text = readText(root, file, '');
    const exempted = isExempt(file, exempt);
    const entry = {
      file,
      lines: lineCount(text),
      bytes: Buffer.byteLength(text, 'utf8'),
      exempt: exempted,
      living: livingSet.has(file),
    };
    docs.push(entry);

    if (!exempted && !entry.living) {
      issues.push({ kind: 'unexpected-doc', file, detail: '不在 LIVING_DOCS 白名单且不是受保护资产；请迁移为规则/测试或登记到 constraints' });
    }
    if (!exempted && entry.living && !LINK_EXEMPT.has(file)) {
      for (const link of extractMarkdownLinks(text)) {
        if (isExternalLink(link.target)) continue;
        const resolved = resolveMarkdownLink(file, link.target);
        if (!resolved) {
          issues.push({ kind: 'dead-link', file, detail: `${link.target} 越出仓库根（行：${link.line.slice(0, 80)}）` });
          continue;
        }
        if (!fs.existsSync(path.join(root, resolved))) {
          issues.push({ kind: 'dead-link', file, detail: `${link.target} -> ${resolved} 不存在（行：${link.line.slice(0, 80)}）` });
        }
      }
    }
    if (!exempted && entry.living) {
      const limit = sizeLimits[file] ?? 500;
      if (entry.lines > limit) {
        issues.push({ kind: 'doc-too-large', file, detail: `${entry.lines} 行 > 预算 ${limit} 行；拆成规则/测试或更新约束` });
      }
    }
  }

  for (const file of deletedDocs) {
    if (fs.existsSync(path.join(root, file))) {
      issues.push({ kind: 'stale-doc-present', file, detail: '文档已迁移为可执行规则，不得复活；如确需新增活文档请同时更新 constraints 白名单' });
    }
  }

  // Stale version snapshots: non-exempt living docs whose highest 1.1.x mention
  // is >=5 patch versions behind package.json.
  try {
    const manifest = JSON.parse(readText(root, 'package.json', '{}'));
    const cur = /^1\.1\.(\d+)/.exec(manifest.version || '');
    if (cur) {
      const currentPatch = Number(cur[1]);
      for (const entry of docs) {
        if (!entry.living || isExempt(entry.file, exempt) || entry.file === 'release-notes.md') continue;
        const text = readText(root, entry.file, '');
        const versions = [...text.matchAll(/\b1\.1\.(\d+)\b/g)].map((m) => Number(m[1]));
        if (versions.length && Math.max(...versions) <= currentPatch - 5 && !new RegExp(`\\b1\\.1\\.${currentPatch}\\b`).test(text)) {
          issues.push({ kind: 'stale-version', file: entry.file, detail: `最高只提到 1.1.${Math.max(...versions)}，当前 1.1.${currentPatch}` });
        }
      }
    }
  } catch { /* ignore manifest read errors; metadata rule reports them */ }

  // Orphans: living docs are roots; non-exempt leftover docs must be referenced somewhere.
  const textCache = new Map();
  const scanRefs = (name) => {
    if (textCache.has(name)) return textCache.get(name);
    let hit = false;
    for (const file of listFiles(root, '', { extensions: ['.md', '.mjs', '.js', '.json', '.yml', '.yaml', '.html'] })) {
      if (file === name) continue;
      const text = readText(root, file, '');
      if (text.includes(name)) { hit = true; break; }
    }
    textCache.set(name, hit);
    return hit;
  };
  for (const entry of docs) {
    if (entry.living || entry.exempt) continue;
    if (!scanRefs(entry.file)) issues.push({ kind: 'orphan-doc', file: entry.file, detail: '无任何文档/代码引用' });
  }

  return {
    ok: issues.length === 0,
    docs,
    issues,
    totals: {
      docs: docs.length,
      living: docs.filter((d) => d.living).length,
      exempt: docs.filter((d) => d.exempt).length,
      lines: docs.reduce((n, d) => n + d.lines, 0),
      bytes: docs.reduce((n, d) => n + d.bytes, 0),
    },
  };
}
