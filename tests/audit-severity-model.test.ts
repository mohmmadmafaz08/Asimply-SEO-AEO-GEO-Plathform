import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { categorySchema, severitySchema } from '../src/lib/api/auditApi.ts';
import { CATEGORIES, CATEGORY_LABELS, SEVERITIES, SEVERITY_LABELS } from '../src/features/audit/model.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const rules = read('../supabase/functions/_shared/analysis/rules.ts');
const migration = read('../supabase/migrations/20261129130000_analysis_runs.sql');

function union(source: string, typeName: string): string[] {
  const match = new RegExp(`export type ${typeName} = ([^;]+);`).exec(source);
  assert.ok(match, `${typeName} not found in rules.ts`);
  return [...match[1].matchAll(/'([a-z]+)'/g)].map((item) => item[1]);
}

function checkConstraint(column: string): string[] {
  const match = new RegExp(`${column} text not null check \\(${column} in \\(([^)]+)\\)\\)`).exec(migration);
  assert.ok(match, `${column} check constraint not found in the migration`);
  return [...match[1].matchAll(/'([a-z]+)'/g)].map((item) => item[1]);
}

/** Severities any rule can actually emit, read from the rule definitions. */
function emittedSeverities(): Set<string> {
  return new Set([...rules.matchAll(/finding\('[a-z0-9_.-]+', '[a-z]+', '([a-z]+)'/g)].map((item) => item[1]));
}

test('severities are identical in the rule engine, the database, the API schema and the UI', () => {
  const engine = union(rules, 'FindingSeverity');
  assert.deepEqual(engine, ['critical', 'high', 'medium', 'low']);
  assert.deepEqual(checkConstraint('severity'), engine);
  assert.deepEqual(severitySchema.options, engine);
  assert.deepEqual(SEVERITIES, engine);
  assert.deepEqual(Object.keys(SEVERITY_LABELS), engine);
});

test('every displayed severity is emitted by at least one implemented rule', () => {
  assert.deepEqual([...emittedSeverities()].sort(), [...SEVERITIES].sort());
});

test('categories are identical in the rule engine, the database, the API schema and the UI', () => {
  const engine = union(rules, 'FindingCategory');
  assert.deepEqual(checkConstraint('category').sort(), [...engine].sort());
  assert.deepEqual([...categorySchema.options].sort(), [...engine].sort());
  assert.deepEqual([...CATEGORIES].sort(), [...engine].sort());
  assert.deepEqual(Object.keys(CATEGORY_LABELS).sort(), [...engine].sort());
});
