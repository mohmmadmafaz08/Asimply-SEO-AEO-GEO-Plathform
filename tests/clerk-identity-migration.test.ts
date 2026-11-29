import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildApplySql, planIdentityMigration } from '../scripts/clerk-identity-plan.mjs';

const dev = [
  { id: 'user_devOwnerA', verifiedEmails: ['a@example.com'] },
  { id: 'user_devOwnerB', verifiedEmails: ['b@example.com'] },
];
const prod = [
  { id: 'user_prodA', verifiedEmails: ['a@example.com'], externalId: null },
  { id: 'user_prodB', verifiedEmails: ['b@example.com'], externalId: null },
];
const refs = [
  { userId: 'user_devOwnerA', memberships: 2, orgsCreated: 2 },
  { userId: 'user_devOwnerB', memberships: 1, orgsCreated: 1 },
];

test('maps each referenced development user to the production user with the same verified email', () => {
  const plan = planIdentityMigration({ devUsers: dev, prodUsers: prod, references: refs });
  assert.deepEqual(plan.mappings, [
    { oldId: 'user_devOwnerA', newId: 'user_prodA', memberships: 2, orgsCreated: 2 },
    { oldId: 'user_devOwnerB', newId: 'user_prodB', memberships: 1, orgsCreated: 1 },
  ]);
  assert.deepEqual(plan.blocked, []);
});

test('prefers an explicit external_id link over email matching', () => {
  const prodUsers = [
    { id: 'user_prodA', verifiedEmails: ['a@example.com'], externalId: null },
    { id: 'user_prodLinked', verifiedEmails: ['other@example.com'], externalId: 'user_devOwnerA' },
  ];
  const plan = planIdentityMigration({ devUsers: dev, prodUsers, references: [refs[0]] });
  assert.equal(plan.mappings[0].newId, 'user_prodLinked');
});

test('matches emails case-insensitively and ignores unverified addresses', () => {
  const prodUsers = [{ id: 'user_prodA', verifiedEmails: ['A@Example.com'], externalId: null }];
  const devUsers = [{ id: 'user_devOwnerA', verifiedEmails: ['a@example.com'] }];
  const plan = planIdentityMigration({ devUsers, prodUsers, references: [refs[0]] });
  assert.equal(plan.mappings[0].newId, 'user_prodA');
});

test('blocks a user that no longer exists in the development instance', () => {
  const plan = planIdentityMigration({ devUsers: [], prodUsers: prod, references: [refs[0]] });
  assert.deepEqual(plan.mappings, []);
  assert.match(plan.blocked[0].reason, /not in the development instance/);
});

test('blocks when no production user has the same verified email', () => {
  const plan = planIdentityMigration({ devUsers: dev, prodUsers: [], references: [refs[0]] });
  assert.match(plan.blocked[0].reason, /no production user/);
});

test('blocks an ambiguous match instead of guessing', () => {
  const prodUsers = [
    { id: 'user_prodA1', verifiedEmails: ['a@example.com'], externalId: null },
    { id: 'user_prodA2', verifiedEmails: ['a@example.com'], externalId: null },
  ];
  const plan = planIdentityMigration({ devUsers: dev, prodUsers, references: [refs[0]] });
  assert.match(plan.blocked[0].reason, /more than one production user/);
});

test('blocks a production user that already has application data', () => {
  const references = [...refs, { userId: 'user_prodA', memberships: 1, orgsCreated: 0 }];
  const plan = planIdentityMigration({ devUsers: dev, prodUsers: prod, references });
  assert.ok(plan.blocked.some((b) => b.oldId === 'user_devOwnerA' && /already has/.test(b.reason)));
});

test('blocks two development users mapping to one production user', () => {
  const devUsers = [
    { id: 'user_devOwnerA', verifiedEmails: ['a@example.com'] },
    { id: 'user_devOwnerB', verifiedEmails: ['a@example.com'] },
  ];
  const plan = planIdentityMigration({ devUsers, prodUsers: prod, references: refs });
  assert.equal(plan.mappings.length, 0);
  assert.equal(plan.blocked.length, 2);
});

test('rejects identifiers that are not Clerk user ids', () => {
  assert.throws(() => planIdentityMigration({
    devUsers: dev, prodUsers: prod, references: [{ userId: "x'; drop table t; --", memberships: 1, orgsCreated: 0 }],
  }), /not a Clerk user id/);
  assert.throws(() => buildApplySql([{ oldId: 'user_a', newId: "user_b'--", memberships: 1, orgsCreated: 0 }]), /not a Clerk user id/);
});

test('apply SQL is one atomic statement that checks every row count and touches only authorization columns', () => {
  const sql = buildApplySql([{ oldId: 'user_devOwnerA', newId: 'user_prodA', memberships: 2, orgsCreated: 1 }]);
  assert.match(sql, /^do \$migrate\$/);
  assert.equal((sql.match(/;\s*$/gm) ?? []).length > 0, true);
  assert.match(sql, /update public\.organization_members set user_id = 'user_prodA' where user_id = 'user_devOwnerA'/);
  assert.match(sql, /update public\.organizations set created_by = 'user_prodA' where created_by = 'user_devOwnerA'/);
  assert.match(sql, /if changed <> 2 then raise exception/);
  assert.match(sql, /if changed <> 1 then raise exception/);
  assert.doesNotMatch(sql, /analysis_runs|verification_audit_log|delete/i);
});

test('apply SQL refuses an empty plan', () => {
  assert.throws(() => buildApplySql([]), /nothing to migrate/);
});
