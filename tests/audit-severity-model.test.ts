import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { categorySchema, severitySchema } from '../src/lib/api/auditSchemas.ts';
import { CATEGORIES, CATEGORY_LABELS, HOMEPAGE_CATEGORIES, SEVERITIES, SEVERITY_LABELS } from '../src/features/audit/model.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const homepageRules = read('../supabase/functions/_shared/analysis/rules.ts');
const pageRuleTypes = read('../supabase/functions/_shared/crawl/rules/types.ts');
const runsMigration = read('../supabase/migrations/20261129130000_analysis_runs.sql');
const siteMigration = read('../supabase/migrations/20261130120000_site_crawl_schema.sql');

function union(source: string, typeName: string): string[] {
  const match = new RegExp(`export type ${typeName} =([^;]+);`).exec(source);
  assert.ok(match, `${typeName} not found`);
  return [...match[1].matchAll(/'([a-z_]+)'/g)].map((item) => item[1]);
}

function checkConstraint(source: string, pattern: RegExp): string[] {
  const match = pattern.exec(source);
  assert.ok(match, 'check constraint not found in the migration');
  return [...match[1].matchAll(/'([a-z_]+)'/g)].map((item) => item[1]);
}

/** Severities any homepage rule can actually emit, read from the rule definitions. */
function emittedSeverities(): Set<string> {
  return new Set([...homepageRules.matchAll(/finding\('[a-z0-9_.-]+', '[a-z]+', '([a-z]+)'/g)].map((item) => item[1]));
}

/** Categories the site rules (M4.5c) emit, read from their definitions. */
function siteRuleCategories(): string[] {
  const dir = new URL('../supabase/functions/_shared/crawl/site-rules/', import.meta.url);
  const files = ['duplicates.ts', 'links.ts', 'declared-targets.ts', 'orphans.ts'].map((file) => readFileSync(new URL(file, dir), 'utf8'));
  return [...new Set(files.flatMap((source) => [...source.matchAll(/category: '([a-z_]+)'/g)].map((item) => item[1])))];
}

test('severities are identical in the rule engines, the database, the API schema and the UI', () => {
  const engine = union(homepageRules, 'FindingSeverity');
  assert.deepEqual(engine, ['critical', 'high', 'medium', 'low']);
  assert.deepEqual(union(pageRuleTypes, 'RuleSeverity'), engine);
  assert.deepEqual(checkConstraint(runsMigration, /severity text not null check \(severity in \(([^)]+)\)\)/), engine);
  assert.deepEqual(severitySchema.options, engine);
  assert.deepEqual(SEVERITIES, engine);
  assert.deepEqual(Object.keys(SEVERITY_LABELS), engine);
});

test('every displayed severity is emitted by at least one implemented rule', () => {
  assert.deepEqual([...emittedSeverities()].sort(), [...SEVERITIES].sort());
});

test('the UI knows every category the database accepts and every rule engine emits (the M4.6 regression)', () => {
  const database = checkConstraint(siteMigration, /analysis_findings_category_check check \(category in \(([^)]+)\)\)/).sort();
  const emitted = [...new Set([...union(homepageRules, 'FindingCategory'), ...union(pageRuleTypes, 'RuleCategory'), ...siteRuleCategories()])].sort();
  assert.deepEqual(emitted, database, 'the engines together emit exactly the categories the database accepts');
  assert.deepEqual([...categorySchema.options].sort(), database);
  assert.deepEqual([...CATEGORIES].sort(), database);
  assert.deepEqual(Object.keys(CATEGORY_LABELS).sort(), database);
  assert.deepEqual([...HOMEPAGE_CATEGORIES].sort(), union(homepageRules, 'FindingCategory').sort(),
    'homepage runs show only the categories their engine checks');
});
