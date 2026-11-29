BEGIN;

SELECT plan(7);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"clerk_owner","role":"authenticated"}', true);
SELECT set_config('request.jwt.claim.sub', 'clerk_owner', true);
SELECT set_config(
  'test.owner_org',
  public.create_organization('Completion Owner Org', 'SMB')::text,
  true
);

WITH inserted AS (
  INSERT INTO public.projects (organization_id, name, domain, normalized_url, verification_method)
  VALUES (
    current_setting('test.owner_org')::uuid,
    'Completion Website',
    'completion.example',
    'https://completion.example',
    'html_meta'
  )
  RETURNING id
)
SELECT set_config('test.project', (SELECT id::text FROM inserted), true);

SELECT set_config('request.jwt.claims', '{"sub":"clerk_intruder","role":"authenticated"}', true);
SELECT set_config('request.jwt.claim.sub', 'clerk_intruder', true);
SELECT public.create_organization('Intruder Org', 'Agency');

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);

SELECT set_config(
  'test.old_challenge',
  (app_private.create_verification_challenge(
    current_setting('test.project')::uuid,
    'clerk_owner',
    'html_meta',
    'asimply-verification-old-challenge-token-0123456789',
    clock_timestamp() + interval '24 hours'
  ) ->> 'id'),
  true
);
SELECT set_config(
  'test.new_challenge',
  (app_private.create_verification_challenge(
    current_setting('test.project')::uuid,
    'clerk_owner',
    'html_meta',
    'asimply-verification-new-challenge-token-0123456789',
    clock_timestamp() + interval '24 hours'
  ) ->> 'id'),
  true
);

SELECT throws_ok(
  $$
    SELECT app_private.complete_verification(
      current_setting('test.project')::uuid,
      current_setting('test.old_challenge')::uuid,
      'clerk_owner'
    )
  $$,
  'AS001',
  'Verification challenge was superseded by a newer challenge',
  'a superseded challenge cannot complete verification'
);

SELECT is(
  (SELECT verification_status FROM public.projects WHERE id = current_setting('test.project')::uuid),
  'pending',
  'rejecting a superseded challenge leaves the project unverified'
);

SELECT throws_ok(
  $$
    SELECT app_private.complete_verification(
      current_setting('test.project')::uuid,
      current_setting('test.new_challenge')::uuid,
      'clerk_intruder'
    )
  $$,
  '42501',
  'Only organization owners and admins can verify websites',
  'a member of another organization cannot complete verification'
);

SELECT is(
  app_private.complete_verification(
    current_setting('test.project')::uuid,
    current_setting('test.new_challenge')::uuid,
    'clerk_owner'
  ) ->> 'status',
  'verified',
  'the current challenge completes verification'
);

SELECT is(
  (SELECT verification_status FROM public.projects WHERE id = current_setting('test.project')::uuid),
  'verified',
  'the project is marked verified'
);

SELECT is(
  app_private.complete_verification(
    current_setting('test.project')::uuid,
    current_setting('test.new_challenge')::uuid,
    'clerk_owner'
  ) ->> 'status',
  'verified',
  'repeating completion of a verified challenge is idempotent'
);

SELECT is(
  (
    SELECT count(*)::integer
    FROM public.verification_audit_log
    WHERE verification_id = current_setting('test.new_challenge')::uuid
      AND action = 'verification_succeeded'
  ),
  1,
  'an idempotent repeat does not write a second success audit entry'
);

SELECT * FROM finish();
ROLLBACK;
