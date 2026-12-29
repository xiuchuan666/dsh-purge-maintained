#!/usr/bin/env node
// Document audit implementation (the old docs/doc-governance.md listed this as
// a pending item). Delegates to the platform's executable doc governance.
// Usage: node scripts/doc-audit.mjs [--json]
import { auditDocs } from './platform/docs-audit.mjs';
import { REPO_ROOT } from './platform/common.mjs';

const json = process.argv.includes('--json');
const report = auditDocs(REPO_ROOT);
if (json) {
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
} else {
  const t = report.totals;
  console.log(`[doc-audit] ${t.docs} markdown files (${t.living} living, ${t.exempt} exempt), ${t.lines} lines / ${Math.round(t.bytes / 1024)} KB`);
  for (const i of report.issues) console.log(`[${report.ok ? 'WARN' : 'FAIL'}] ${i.kind}: ${i.file} — ${i.detail}`);
  console.log(`[doc-audit] ${report.ok ? 'PASS' : `FAIL (${report.issues.length} issues)`}`);
}
process.exitCode = report.ok ? 0 : 1;
