// Minimal rule engine for the platform's doc-as-code / governance invariants.
// Rules are pure-ish async functions receiving a context; failures never abort
// the run (the summary reports every rule), matching the repo's "one red line
// must name the exact invariant" culture.
import { PLATFORM_SCHEMA } from './constraints.mjs';

export function defineRule(rule) {
  if (!rule || typeof rule !== 'object') throw new Error('rule must be an object');
  for (const key of ['id', 'area', 'title', 'run']) {
    if (!rule[key]) throw new Error(`rule missing ${key}`);
  }
  if (typeof rule.run !== 'function') throw new Error(`rule ${rule.id} run must be a function`);
  return Object.freeze({
    severity: 'error',
    replaces: [],
    tags: [],
    ...rule,
  });
}

function withTimeout(promise, ms, id) {
  if (!ms || !Number.isFinite(ms)) return promise;
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`rule ${id} timed out after ${ms}ms`)), ms);
      if (typeof timer.unref === 'function') timer.unref();
    }),
  ]).finally(() => clearTimeout(timer));
}

export async function runRules(rules, options = {}) {
  const { root, areas = null, ids = null, tags = null, timeoutMs = 120000, onResult = null } = options;
  const areaSet = areas && areas.length ? new Set(areas) : null;
  const idSet = ids && ids.length ? new Set(ids) : null;
  const tagSet = tags && tags.length ? new Set(tags) : null;
  const selected = rules.filter((rule) => {
    if (areaSet && !areaSet.has(rule.area)) return false;
    if (idSet && !idSet.has(rule.id)) return false;
    if (tagSet && !(rule.tags || []).some((t) => tagSet.has(t))) return false;
    return true;
  });
  const results = [];
  const startedAt = new Date().toISOString();
  const startedAll = performance.now();
  for (const rule of selected) {
    const started = performance.now();
    let status = 'pass';
    let detail = '';
    let evidence = null;
    try {
      const out = await withTimeout(Promise.resolve().then(() => rule.run({ root })), timeoutMs, rule.id);
      if (out === false) {
        status = 'fail';
        detail = 'rule returned false';
      } else if (out && typeof out === 'object') {
        if (out.ok === false) { status = rule.severity === 'warn' ? 'warn' : 'fail'; detail = out.detail || ''; }
        else if (out.ok === true) { status = 'pass'; detail = out.detail || ''; }
        evidence = out.evidence ?? null;
      } else if (typeof out === 'string') {
        detail = out;
      }
    } catch (error) {
      status = rule.severity === 'warn' ? 'warn' : 'fail';
      detail = error && error.message ? error.message : String(error);
    }
    const result = {
      id: rule.id,
      area: rule.area,
      title: rule.title,
      severity: rule.severity,
      replaces: rule.replaces || [],
      tags: rule.tags || [],
      status,
      detail,
      evidence,
      durationMs: Math.round((performance.now() - started) * 100) / 100,
    };
    results.push(result);
    if (typeof onResult === 'function') {
      try { onResult(result); } catch { /* 回调异常不能打断剩余规则 */ }
    }
  }
  const counts = { total: results.length, pass: 0, fail: 0, warn: 0 };
  for (const r of results) counts[r.status] += 1;
  return {
    schema: PLATFORM_SCHEMA,
    startedAt,
    durationMs: Math.round((performance.now() - startedAll) * 100) / 100,
    ok: counts.fail === 0,
    counts,
    results,
  };
}

export function formatRuleReport(report, { quiet = false, json = false } = {}) {
  if (json) return JSON.stringify(report, null, 2);
  const lines = [];
  if (!quiet) {
    for (const r of report.results) {
      const mark = r.status === 'pass' ? 'PASS' : r.status === 'warn' ? 'WARN' : 'FAIL';
      const replaces = r.replaces && r.replaces.length ? ` [replaces: ${r.replaces.join('; ')}]` : '';
      lines.push(`[${mark}] ${r.id} — ${r.title}${replaces}`);
      if (r.detail && r.status !== 'pass') lines.push(`       ${r.detail.split(/\r?\n/).join('\n       ')}`);
    }
  } else {
    for (const r of report.results) {
      if (r.status === 'pass') continue;
      lines.push(`[${r.status.toUpperCase()}] ${r.id} — ${r.title}`);
      if (r.detail) lines.push(`       ${r.detail.split(/\r?\n/).join('\n       ')}`);
    }
  }
  lines.push(`[platform:rules] ${report.counts.total} rules: ${report.counts.pass} pass / ${report.counts.warn} warn / ${report.counts.fail} fail (${report.durationMs}ms)`);
  return lines.join('\n');
}
