BEGIN;

SELECT plan(9);

SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"clerk_owner","role":"authenticated"}',
  true
);
SELECT set_config('request.jwt.claim.sub', 'clerk_owner', true);
SELECT set_config(
  'test.owner_org',
  public.create_organization('Owner Organization', 'SMB')::text,
  true
);

WITH inserted AS (
  INSERT INTO public.projects (
    organization_id,
    name,
    domain,
    normalized_url,
    verification_method
  )
  VALUES (
    current_setting('test.owner_org')::uuid,
    'Owner Website',
    'owner.example',
    'https://owner.example',
    'dns_txt'
  )
  RETURNING id
)
SELECT set_config('test.owner_project', (SELECT id::text FROM inserted), true);

SELECT set_config(
  'request.jwt.claims',
  '{"sub":"clerk_editor","role":"authenticated"}',
  true
);
SELECT set_config('request.jwt.claim.sub', 'clerk_editor', true);

-- Fixture setup: browser roles cannot add members (RLS), so add the editor as the service role.
SET LOCAL ROLE service_role;
INSERT INTO public.organization_members (organization_id, user_id, role)
VALUES (
  current_setting('test.owner_org')::uuid,
  'clerk_editor',
  'editor'
);
SET LOCAL ROLE authenticated;

SELECT throws_ok(
  $$
    UPDATE public.projects
    SET verification_status = 'verified'
    WHERE id = current_setting('test.owner_project')::uuid
  $$,
  '42501',
  -- Refused by the revoked column privilege before the protect trigger runs; either
  -- layer denying with 42501 is the required behaviour.
  NULL,
  'an editor cannot directly mark a project verified'
);

SELECT is(
  (
    SELECT verification_status
    FROM public.projects
    WHERE id = current_setting('test.owner_project')::uuid
  ),
  'pending',
  'direct verification update leaves the project pending'
);

SELECT set_config(
  'request.jwt.claims',
  '{"sub":"clerk_other","role":"authenticated"}',
  true
);
SELECT set_config('request.jwt.claim.sub', 'clerk_other', true);
SELECT set_config(
  'test.other_org',
  public.create_organization('Other Organization', 'Agency')::text,
  true
);

SELECT is(
  (
    SELECT count(id)::integer
    FROM public.site_verifications
  ),
  0,
  'another organization cannot read verification challenges'
);

SELECT set_config(
  'request.jwt.claims',
  '{"sub":"clerk_owner","role":"authenticated"}',
  true
);
SELECT set_config('request.jwt.claim.sub', 'clerk_owner', true);

SELECT throws_ok(
  $$
    SELECT app_private.create_verification_challenge(
      current_setting('test.owner_project')::uuid,
      'clerk_owner',
      'dns_txt',
      'asimply_verification_test_token_that_is_long_enough',
      clock_timestamp() + interval '24 hours'
    )
  $$,
  '42501',
  'permission denied for function create_verification_challenge',
  'browser clients cannot execute the service-only challenge RPC'
);

SET LOCAL ROLE service_role;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"clerk_owner","role":"service_role"}',
  true
);
SELECT set_config('request.jwt.claim.sub', 'clerk_owner', true);
SELECT is(
  (
    app_private.create_verification_challenge(
      current_setting('test.owner_project')::uuid,
      'clerk_owner',
      'dns_txt',
      'asimply_verification_test_token_that_is_long_enough',
      clock_timestamp() + interval '24 hours'
    ) is not null
  ),
  true,
  'the service role can create a challenge for an authorized owner'
);

SELECT lives_ok(
  $$
    SELECT app_private.create_verification_challenge(
      current_setting('test.owner_project')::uuid,
      'clerk_owner',
      'html_meta',
      'asimply_verification_replacement_token_that_is_long_enough',
      clock_timestamp() + interval '24 hours'
    )
  $$,
  'replacing a pending challenge succeeds'
);

SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"clerk_owner","role":"authenticated"}',
  true
);
SELECT set_config('request.jwt.claim.sub', 'clerk_owner', true);

SELECT is(
  (
    SELECT status
    FROM public.site_verifications
    WHERE project_id = current_setting('test.owner_project')::uuid
      AND status = 'pending'
  ),
  'pending',
  'challenge creation stores a pending challenge'
);

SELECT is(
  (
    SELECT count(id)::integer
    FROM public.site_verifications
    WHERE project_id = current_setting('test.owner_project')::uuid
      AND status = 'failed'
  ),
  1,
  'superseded challenges remain as failed history'
);

SELECT throws_ok(
  $$ SELECT token FROM public.site_verifications $$,
  '42501',
  NULL,
  'browser clients cannot select the challenge token column'
);

SELECT * FROM finish();
ROLLBACK;
