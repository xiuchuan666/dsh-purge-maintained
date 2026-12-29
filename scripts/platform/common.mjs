// dsh-purge test platform — shared utilities (zero dependencies, Node >= 24).
// All paths exposed to rules are repo-relative POSIX paths so Windows and Linux
// produce identical reports.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const PLATFORM_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(PLATFORM_DIR, '..', '..');

export const posix = (p) => String(p).replaceAll('\\', '/');
export const relPosix = (root, abs) => posix(path.relative(root, abs));

/** Recursively list files under `root/<relDir>`, sorted, POSIX-relative to root. */
export function listFiles(root, relDir = '', options = {}) {
  const { extensions = null, skip = [] } = options;
  const out = [];
  const start = path.join(root, relDir);
  const skipSet = new Set(skip);
  const visit = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (skipSet.has(entry.name) || entry.name === '.git' || entry.name === 'node_modules') continue;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        // .tmp-tree / .tmp-rehearse / .tmp-coverage are local artefacts, never source.
        if (entry.name.startsWith('.tmp')) continue;
        visit(abs);
      } else if (entry.isFile()) {
        if (!extensions || extensions.some((ext) => entry.name.endsWith(ext))) out.push(relPosix(root, abs));
      }
    }
  };
  visit(start);
  return out.sort();
}

export function readText(root, rel, fallback = null) {
  try {
    return fs.readFileSync(path.join(root, rel), 'utf8');
  } catch {
    return fallback;
  }
}

export function readJson(root, rel) {
  return JSON.parse(readText(root, rel));
}

export function exists(root, rel) {
  return fs.existsSync(path.join(root, rel));
}

export function statText(root, rel) {
  const text = readText(root, rel);
  if (text === null) return null;
  return { text, bytes: Buffer.byteLength(text, 'utf8'), lines: text.split(/\r?\n/).length };
}

export function gitFiles(root) {
  const r = spawnSync('git', ['-C', root, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (r.status !== 0 || r.error) return null;
  return r.stdout.split('\0').filter(Boolean).map(posix);
}

export function runCommand(command, args, options = {}) {
  const r = spawnSync(command, args, {
    cwd: options.cwd || REPO_ROOT,
    encoding: 'utf8',
    timeout: options.timeoutMs || 30000,
    windowsHide: true,
    env: options.env || process.env,
    maxBuffer: options.maxBuffer || 16 * 1024 * 1024,
  });
  return { status: r.status, signal: r.signal, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error || null };
}

const REGEX_ALLOWED_AFTER_ID = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'yield', 'await', 'else', 'do',
]);
const REGEX_ALLOWED_PUNCT = new Set(['(', '[', '{', ',', ';', ':', '=', '!', '?', '&', '|', '+', '-', '*', '%', '^', '~', '<', '>']);

/**
 * Tiny JavaScript lexer good enough for static import/export extraction without
 * a third-party parser. Strings, templates, regex literals and comments are
 * skipped so text such as `require('x')` inside a test fixture string never
 * looks like a real dependency.
 */
export function tokenizeJs(source) {
  const src = String(source || '');
  const tokens = [];
  let i = 0;
  const n = src.length;
  const isIdStart = (ch) => /[A-Za-z_$]/.test(ch);
  const isIdPart = (ch) => /[\w$]/.test(ch);

  const push = (type, value) => {
    tokens.push({ type, value });
  };

  const readString = (quote) => {
    i += 1;
    let value = '';
    while (i < n) {
      const ch = src[i];
      if (ch === '\\') {
        const next = src[i + 1];
        if (next === undefined) { i += 1; break; }
        const map = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', '0': '\0' };
        value += map[next] ?? next;
        i += 2;
        continue;
      }
      if (ch === quote) {
        i += 1;
        return value;
      }
      value += ch;
      i += 1;
    }
    return value;
  };

  const skipBalancedBraces = () => {
    // i points at '{'
    let depth = 0;
    while (i < n) {
      const ch = src[i];
      if (ch === '"' || ch === "'" || ch === '`') { readString(ch); continue; }
      if (ch === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i += 1; continue; }
      if (ch === '/' && src[i + 1] === '*') { i += 2; while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i += 1; i += 2; continue; }
      if (ch === '{') depth += 1;
      else if (ch === '}') { depth -= 1; if (depth === 0) { i += 1; return; } }
      i += 1;
    }
  };

  while (i < n) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') { i += 1; continue; }
    if (ch === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      if (ch === '`') {
        i += 1;
        let value = '';
        while (i < n) {
          const c = src[i];
          if (c === '\\') { value += src[i + 1] ?? ''; i += 2; continue; }
          if (c === '`') { i += 1; break; }
          if (c === '$' && src[i + 1] === '{') { i += 1; skipBalancedBraces(); continue; }
          value += c;
          i += 1;
        }
        push('string', value);
        continue;
      }
      const value = readString(ch);
      push('string', value);
      continue;
    }
    // Regex literal vs division: only treat as regex when a regex can start here.
    if (ch === '/') {
      const prev = tokens[tokens.length - 1];
      const prevAllows = !prev
        || (prev.type === 'string')
        || (prev.type === 'number')
        || (prev.type === 'punct' && REGEX_ALLOWED_PUNCT.has(prev.value))
        || (prev.type === 'id' && REGEX_ALLOWED_AFTER_ID.has(prev.value));
      if (prevAllows) {
        i += 1;
        let inClass = false;
        while (i < n) {
          const c = src[i];
          if (c === '\\') { i += 2; continue; }
          if (c === '[') { inClass = true; i += 1; continue; }
          if (c === ']') { inClass = false; i += 1; continue; }
          if (c === '/' && !inClass) { i += 1; break; }
          if (c === '\n') break;
          i += 1;
        }
        while (i < n && /[a-z]/i.test(src[i])) i += 1;
        push('regex', '');
        continue;
      }
    }
    if (isIdStart(ch)) {
      let value = '';
      while (i < n && isIdPart(src[i])) { value += src[i]; i += 1; }
      push('id', value);
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let value = '';
      while (i < n && /[0-9a-zA-Z_.]/.test(src[i])) { value += src[i]; i += 1; }
      push('number', value);
      continue;
    }
    // multi-char operators are not needed; emit single punctuation characters.
    push('punct', ch);
    i += 1;
  }
  return tokens;
}

/** Module specifiers referenced by import/export/require in source text. */
export function collectModuleSpecifiers(source) {
  const tokens = tokenizeJs(source);
  const out = [];
  const n = tokens.length;
  const isPunct = (t, v) => t && t.type === 'punct' && t.value === v;
  const isId = (t, v) => t && t.type === 'id' && t.value === v;
  for (let i = 0; i < n; i += 1) {
    const t = tokens[i];
    if (t.type !== 'id') continue;
    const prev = tokens[i - 1];
    if (prev && isPunct(prev, '.')) continue;
    if (t.value === 'import') {
      const next = tokens[i + 1];
      if (!next || isPunct(next, '.') || isPunct(next, ':')) continue; // import.meta
      if (isPunct(next, '(')) {
        const s = tokens[i + 2];
        if (s && s.type === 'string') out.push(s.value);
        continue;
      }
      if (next && next.type === 'string') { out.push(next.value); continue; }
      // static import ... from "spec"
      for (let j = i + 1; j < Math.min(n, i + 400); j += 1) {
        if (isPunct(tokens[j], ';')) break;
        if (isId(tokens[j], 'import') && j > i + 1) break;
        if (isId(tokens[j], 'from') && tokens[j + 1] && tokens[j + 1].type === 'string') {
          out.push(tokens[j + 1].value);
          break;
        }
      }
      continue;
    }
    if (t.value === 'export') {
      const next = tokens[i + 1];
      if (!next || isId(next, 'default') || isId(next, 'function') || isId(next, 'class') || isId(next, 'const') && false) continue;
      // export * from "x" / export { a } from "x"
      for (let j = i + 1; j < Math.min(n, i + 200); j += 1) {
        if (isPunct(tokens[j], ';')) break;
        if (isId(tokens[j], 'export') && j > i + 1) break;
        if (isPunct(tokens[j], '=')) break; // export const x = ...
        if (isId(tokens[j], 'from') && tokens[j + 1] && tokens[j + 1].type === 'string') {
          out.push(tokens[j + 1].value);
          break;
        }
      }
      continue;
    }
    if (t.value === 'require') {
      if (isPunct(tokens[i + 1], '(') && tokens[i + 2] && tokens[i + 2].type === 'string') out.push(tokens[i + 2].value);
    }
  }
  return out;
}

/** Resolve a relative import to a repo-relative POSIX file if it exists in `files`. */
export function resolveImport(fromRel, specifier, fileSet) {
  if (!specifier.startsWith('.')) return null;
  const baseDir = path.posix.dirname(fromRel);
  const joined = path.posix.normalize(path.posix.join(baseDir, specifier));
  const candidates = [joined, `${joined}.js`, `${joined}.mjs`, `${joined}/index.js`, `${joined}/index.mjs`];
  for (const cand of candidates) if (fileSet.has(cand)) return cand;
  return null;
}

/** Build adjacency for relative imports among the given files. */
export function buildImportGraph(root, files = null) {
  const list = files || listFiles(root, 'lib', { extensions: ['.js', '.mjs'] });
  const set = new Set(list);
  const graph = new Map();
  for (const file of list) {
    const text = readText(root, file, '');
    const deps = new Set();
    for (const spec of collectModuleSpecifiers(text)) {
      const resolved = resolveImport(file, spec, set);
      if (resolved) deps.add(resolved);
    }
    graph.set(file, deps);
  }
  return { list, graph };
}

/** Tarjan strongly connected components; returns cycles (size > 1 or self loop). */
export function findCycles(graph) {
  let index = 0;
  const indices = new Map();
  const lowlink = new Map();
  const stack = [];
  const onStack = new Set();
  const cycles = [];
  const visit = (v) => {
    indices.set(v, index);
    lowlink.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);
    for (const w of graph.get(v) || []) {
      if (!indices.has(w)) {
        visit(w);
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
      }
    }
    if (lowlink.get(v) === indices.get(v)) {
      const comp = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      if (comp.length > 1 || (graph.get(v) || new Set()).has(v)) cycles.push(comp.sort());
    }
  };
  for (const v of graph.keys()) if (!indices.has(v)) visit(v);
  return cycles;
}

export function stableJson(value) {
  return JSON.stringify(value, (key, val) => {
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      return Object.fromEntries(Object.entries(val).sort(([a], [b]) => a.localeCompare(b)));
    }
    return val;
  }, 2);
}
