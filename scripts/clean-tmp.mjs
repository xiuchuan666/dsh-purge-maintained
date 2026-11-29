#!/usr/bin/env node
// npm run clean —— 一次性验证产物清场（事故档案 A2 的机械化处置，见 docs/doc-governance.md）。
// 干三件事：
//   1. 根目录 .tmp-* 文件与目录（一次性验证的默认落点，.gitignore 同名规则挡 git，本脚本挡磁盘）
//   2. scripts/tmp-*.mjs 一次性脚本（晋升通道的入口端：晋升转正后改名 test-*.mjs，其余到期清掉）
//   3. 根目录孤儿 *.log（npm run check 重定向产物，.gitignore 已挡 git）
// 只清工作区顶层，不递归进 lib/docs/scripts 内部；node_modules 之外的大目录（如预演装树）
// 也必须用 .tmp- 前缀才会被本命令命中——这是「临时产物统一前缀」约定的机械执行点。
// --dry 只列出不删除。

import fs from 'node:fs';
import path from 'node:path';

const dry = process.argv.includes('--dry');
const root = process.cwd();
const GLOBS = [
  '.tmp-*',      // 一次性验证文件与目录（约定前缀）
  'scripts/tmp-*.mjs', // 一次性脚本（未晋升的）
  '*.log',       // 根目录孤儿日志
];

let files = 0, bytes = 0;

const sizeOf = (p) => {
  const st = fs.lstatSync(p);
  if (st.isDirectory()) {
    let n = 0;
    for (const e of fs.readdirSync(p)) n += sizeOf(path.join(p, e));
    return n;
  }
  return st.size;
};

for (const glob of GLOBS) {
  const dir = path.dirname(path.join(root, glob));
  const base = path.basename(glob);
  const m = base.match(/^(\*?[^*]*)\*(.*)$/); // 极简前缀*后缀展开
  if (!m) continue;
  const [, pre, suf] = m;
  for (const e of fs.readdirSync(dir)) {
    if (!e.startsWith(pre) || !e.endsWith(suf) || e.length < pre.length + suf.length) continue;
    const full = path.join(dir, e);
    if (dry) {
      const n = sizeOf(full);
      console.log(`[dry] ${path.relative(root, full)} (${(n / 1048576).toFixed(1)}MB)`);
      continue;
    }
    const n = sizeOf(full);
    fs.rmSync(full, { recursive: true, force: true });
    if (fs.existsSync(full)) { console.warn(`跳过（占用中）: ${full}`); continue; }
    bytes += n;
    files++;
    console.log(`清除 ${path.relative(root, full)} (${(n / 1048576).toFixed(1)}MB)`);
  }
}

console.log(dry ? '[dry] 未删除任何文件' : `清场完成`);
process.exit(0);
