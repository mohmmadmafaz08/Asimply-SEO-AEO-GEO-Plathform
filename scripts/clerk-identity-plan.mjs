// Plans moving app data from Clerk development user ids to Clerk production user ids.
// Pure functions: no network, no database. Used by scripts/migrate-clerk-identities.mjs.
//
// Only the columns that grant access are rewritten: organization_members.user_id and
// organizations.created_by. History (analysis_runs.requested_by, verification_audit_log,
// verification_rate_limits) keeps the original development id; the production user's Clerk
// external_id records that id, so history stays attributable.

const CLERK_USER_ID = /^user_[A-Za-z0-9]+$/;

function assertUserId(id) {
  if (typeof id !== 'string' || !CLERK_USER_ID.test(id)) throw new Error(`${JSON.stringify(id)} is not a Clerk user id`);
  return id;
}

const lower = (emails) => emails.map((email) => email.toLowerCase());

/**
 * @param {{ devUsers: {id: string, verifiedEmails: string[]}[],
 *           prodUsers: {id: string, verifiedEmails: string[], externalId: string | null}[],
 *           references: {userId: string, memberships: number, orgsCreated: number}[] }} input
 * @returns {{ mappings: {oldId: string, newId: string, memberships: number, orgsCreated: number}[],
 *             blocked: {oldId: string, reason: string}[] }}
 */
export function planIdentityMigration({ devUsers, prodUsers, references }) {
  references.forEach((ref) => assertUserId(ref.userId));
  const devById = new Map(devUsers.map((user) => [user.id, user]));
  const prodIds = new Set(prodUsers.map((user) => user.id));
  const referenced = new Set(references.map((ref) => ref.userId));
  const candidates = [];
  const blocked = [];

  for (const ref of references) {
    if (prodIds.has(ref.userId)) continue; // already a production identity
    const devUser = devById.get(ref.userId);
    if (!devUser) { blocked.push({ oldId: ref.userId, reason: 'not in the development instance; left unchanged' }); continue; }
    const linked = prodUsers.filter((user) => user.externalId === ref.userId);
    const emails = new Set(lower(devUser.verifiedEmails));
    const matches = linked.length ? linked : prodUsers.filter((user) => lower(user.verifiedEmails).some((e) => emails.has(e)));
    if (matches.length === 0) { blocked.push({ oldId: ref.userId, reason: 'no production user with the same verified email' }); continue; }
    if (matches.length > 1) { blocked.push({ oldId: ref.userId, reason: 'more than one production user matches; resolve by hand' }); continue; }
    const newId = assertUserId(matches[0].id);
    if (referenced.has(newId)) { blocked.push({ oldId: ref.userId, reason: `production user ${newId} already has application data` }); continue; }
    candidates.push({ oldId: ref.userId, newId, memberships: ref.memberships, orgsCreated: ref.orgsCreated });
  }

  const targets = new Map();
  for (const c of candidates) targets.set(c.newId, (targets.get(c.newId) ?? 0) + 1);
  const mappings = [];
  for (const c of candidates) {
    if (targets.get(c.newId) > 1) blocked.push({ oldId: c.oldId, reason: `production user ${c.newId} matches more than one development user` });
    else mappings.push(c);
  }
  return { mappings, blocked };
}

/** One atomic DO statement. Any row-count mismatch raises, which rolls back every change. */
export function buildApplySql(mappings) {
  if (mappings.length === 0) throw new Error('nothing to migrate');
  const steps = mappings.map(({ oldId, newId, memberships, orgsCreated }) => {
    assertUserId(oldId); assertUserId(newId);
    return [
      `  update public.organization_members set user_id = '${newId}' where user_id = '${oldId}';`,
      '  get diagnostics changed = row_count;',
      `  if changed <> ${Number(memberships)} then raise exception 'memberships for ${oldId}: expected ${Number(memberships)}, changed %', changed; end if;`,
      `  update public.organizations set created_by = '${newId}' where created_by = '${oldId}';`,
      '  get diagnostics changed = row_count;',
      `  if changed <> ${Number(orgsCreated)} then raise exception 'organizations for ${oldId}: expected ${Number(orgsCreated)}, changed %', changed; end if;`,
    ].join('\n');
  });
  return `do $migrate$\ndeclare changed integer;\nbegin\n${steps.join('\n')}\nend\n$migrate$;`;
}
