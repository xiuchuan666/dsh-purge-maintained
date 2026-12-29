// Executable constraints migrated from the former Government/Maintenance
// documents. Docs are gone; these arrays are the source of truth for the rules.
export const PLATFORM_SCHEMA = 'dsh-platform-rules/1';

// GOVERNANCE red line #2: big historical files are frozen ("只修不增").
// Budgets were recorded when the platform landed on 1.1.127; lowering is fine,
// growing requires an explicit, reviewable edit to this file.
export const FROZEN_FILES = Object.freeze([
  { file: 'lib/core.js', maxLines: 5606, maxBytes: 222490 },
  { file: 'lib/desktop.js', maxLines: 2275, maxBytes: 97070 },
  { file: 'lib/redteam/store-core.js', maxLines: 3823, maxBytes: 247320 },
  { file: 'client.js', maxLines: 9554, maxBytes: 556019 },
]);

// Known historical import cycle(s) among lib/** modules. Any new cycle fails.
export const KNOWN_CYCLES = Object.freeze([
  Object.freeze(['lib/bin-preflight.js', 'lib/core.js', 'lib/desktop.js', 'lib/hide-console.js']),
]);

// Runtime/browser packages provided by the host shell, not npm dependencies.
// Anything else bare in lib/bin/scripts is a third-party dependency and fails.
export const HOST_PROVIDED_IMPORTS = Object.freeze(new Set([
  '@deepseek-ai/dsh-llm', // lib/net-scope.js dynamic host helper
  'react',                // lib/redteam/client.js browser module (host seed)
  'react-dom',            // injected Dock portal helper (string only; kept as allowlist for real usage)
]));

// Non-test source trees that ship in the package or drive the platform.
export const SOURCE_ROOTS = Object.freeze(['lib', 'bin', 'scripts']);

// Documentation that was intentionally removed and replaced by executable
// tests in scripts/platform/** + scripts/test-platform-*.mjs.
export const DELETED_DOCS = Object.freeze([
  'GOVERNANCE.md',
  'MAINTENANCE.md',
  'docs/test-map.md',
  'docs/doc-governance.md',
  'docs/install-process.md',
  'docs/patch-policy.md',
  'docs/patch-impact.md',
  'docs/p2-injection-refactor-plan.md',
  'docs/host-0.3.0-rc1-notes.md',
  'docs/host-adopt-runbook.md',
  'docs/plugin-intro.md',
  'docs/v2-integration-status.md',
  'docs/prompt-v8-design.md',
  'docs/prompt-variants-report.md',
  'docs/architecture.html',
  'docs/maintenance-choke-facility.md',
  'docs/maintenance-client-chain.md',
  'docs/maintenance-core-split.md',
  'docs/maintenance-host-baseline.md',
  'docs/maintenance-metadata-cleanup.md',
  'docs/maintenance-verification.md',
  'docs/eval/README.md',
  'docs/eval/measurement-100.md',
  'docs/eval/200x-final-report.md',
  'docs/superpowers/plans/2026-11-10-metadata-cleanup.md',
  'docs/superpowers/plans/2026-11-11-core-split.md',
  'docs/superpowers/specs/2026-11-11-test-mechanism-design.md',
]);

// Living prose docs. Everything else markdown-ish must be a data/prompt/legal
// fixture covered by DOC_AUDIT_EXEMPT (or the platform rules fail).
export const LIVING_DOCS = Object.freeze([
  'README.md',
  'AGENTS.md',
  'release-notes.md',
]);

export const DOC_AUDIT_EXEMPT = Object.freeze([
  /^LICENSE(?:-|\.|$)/,
  /^NOTICE$/,
  /^docs\/prompt-inject-v\d+\.md$/,
  /^docs\/eval\//,
  /^docs\/origin\//,
  /^docs\/preview\//,
  /^docs\/notice\//,
  /^docs\/redteam-upstream-/,
  /^docs\/drill-auth-legal\.html$/,
  /^desktop\//,
  /^lib\/nv\/assets\//,
]);

// Max lines for living docs (release-notes is a changelog and exempt).
export const DOC_SIZE_LIMITS = Object.freeze({
  'README.md': 500,
  'AGENTS.md': 120,
  'release-notes.md': Number.MAX_SAFE_INTEGER,
});

// Patches that the 1.1.124+ policy deliberately skips by default because they
// disable official host efficiency designs (not security unlocks).
export const EXPECTED_POLICY_SKIPPED = Object.freeze([18, 19, 22, 23, 24, 55, 72, 75]);

// Unlock-critical patches must never be silently dropped by policy changes.
export const UNLOCK_CRITICAL_PATCH_IDS = Object.freeze([
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17,
  25, 26, 29, 30, 31, 32, 33, 34, 35, 36, 37, 43, 47, 48, 49, 50,
  51, 53, 54, 57, 59, 60, 61, 62, 63, 64, 65, 70, 71, 76, 89, 90, 91, 94,
]);

export const EXPECTED_PATCH_COUNT = 88;
export const EXPECTED_PATCH_TARGET = '0.3.0-rc.5';
export const MAX_TEST_FILE_LINES = 5000; // sanity guard against accidentally committing huge generated test fixtures
