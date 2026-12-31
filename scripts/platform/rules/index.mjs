// Built-in rule registry. Order is the reporting order.
import { governanceRules } from './governance.mjs';
import { docsRules } from './docs.mjs';
import { patchRules } from './patches.mjs';
import { testRules } from './tests.mjs';
import { incidentRules } from './incidents.mjs';
import { armorRules } from './armor.mjs';

export const ALL_RULES = Object.freeze([
  ...governanceRules,
  ...docsRules,
  ...patchRules,
  ...testRules,
  ...incidentRules,
  ...armorRules,
]);

export const RULE_AREAS = Object.freeze([...new Set(ALL_RULES.map((r) => r.area))]);
