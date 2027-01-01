import { closeSync, fsyncSync, openSync, renameSync, unlinkSync, writeSync } from 'node:fs'
import { dirname } from 'node:path'

function renameWithRetry(from, to) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      renameSync(from, to)
      return
    } catch (error) {
      const transient = error && (error.code === 'EPERM' || error.code === 'EBUSY' || error.code === 'EACCES')
      if (!transient || attempt >= 4) throw error
      // Windows 被杀软/索引器短暂占用时 rename 会 EPERM，退避重试几次可恢复。
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * (attempt + 1))
    }
  }
}

/**
 * 先写临时文件、fsync、再 rename。
 * 直接 writeFileSync 覆盖原文件时，写到一半崩溃会留下半截 JSON；读侧又会把解析错
 * 吞成默认值，用户的设置就无声消失了。
 */
export function atomicWriteFileSync(file, text) {
  const tmp = file + '.tmp-' + process.pid + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
  const fd = openSync(tmp, 'w')
  try {
    writeSync(fd, text)
    try { fsyncSync(fd) } catch { /* 部分文件系统不支持，忽略 */ }
  } catch (error) {
    try { closeSync(fd) } catch { /* ignore */ }
    try { unlinkSync(tmp) } catch { /* ignore */ }
    throw error
  }
  try {
    closeSync(fd)
  } catch { /* ignore */ }
  try {
    renameWithRetry(tmp, file)
  } catch (error) {
    try { unlinkSync(tmp) } catch { /* ignore */ }
    throw error
  }
  // 目录 fsync 在部分平台不支持（Windows 打开目录会失败），尽力而为。
  try {
    const dfd = openSync(dirname(file), 'r')
    try { fsyncSync(dfd) } catch { /* ignore */ }
    try { closeSync(dfd) } catch { /* ignore */ }
  } catch { /* ignore */ }
}
