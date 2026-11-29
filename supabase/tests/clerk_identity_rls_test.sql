BEGIN;

SELECT plan(11);

SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"clerk_user_one","role":"authenticated"}',
  true
);
SELECT set_config('request.jwt.claim.sub', 'clerk_user_one', true);
SELECT set_config(
  'test.clerk_organization_one',
  public.create_organization('Organization One', 'SMB')::text,
  true
);
WITH inserted AS (
  INSERT INTO public.projects (
    organization_id,
    name,
    domain,
    normalized_url,
    verification_method,
    verification_token
  )
  VALUES (
    current_setting('test.clerk_organization_one')::uuid,
    'Website One',
    'one.example',
    'https://one.example',
    'dns_txt',
    'test-verification-one'
  )
  RETURNING id
)
SELECT set_config(
  'test.clerk_project_one',
  (SELECT id::text FROM inserted),
  true
);

SELECT set_config(
  'request.jwt.claims',
  '{"sub":"clerk_user_two","role":"authenticated"}',
  true
);
SELECT set_config('request.jwt.claim.sub', 'clerk_user_two', true);
SELECT set_config(
  'test.clerk_organization_two',
  public.create_organization('Organization Two', 'Agency')::text,
  true
);
WITH inserted AS (
  INSERT INTO public.projects (
    organization_id,
    name,
    domain,
    normalized_url,
    verification_method,
    verification_token
  )
  VALUES (
    current_setting('test.clerk_organization_two')::uuid,
    'Website Two',
    'two.example',
    'https://two.example',
    'dns_txt',
    'test-verification-two'
  )
  RETURNING id
)
SELECT set_config(
  'test.clerk_project_two',
  (SELECT id::text FROM inserted),
  true
);

SELECT set_config(
  'request.jwt.claims',
  '{"sub":"clerk_user_one","role":"authenticated"}',
  true
);
SELECT set_config('request.jwt.claim.sub', 'clerk_user_one', true);
SELECT is(
  (SELECT count(*)::integer FROM public.organizations),
  1,
  'a Clerk user can read only their organization'
);
SELECT is(
  (
    SELECT count(*)::integer
    FROM public.organization_members
    WHERE user_id = 'clerk_user_one'
  ),
  1,
  'the Clerk subject is stored as the organization member ID'
);
SELECT is(
  (
    SELECT count(*)::integer
    FROM public.projects
    WHERE id = current_setting('test.clerk_project_one')::uuid
  ),
  1,
  'a Clerk user can read their project'
);
SELECT is(
  (
    SELECT count(*)::integer
    FROM public.organizations
    WHERE id = current_setting('test.clerk_organization_two')::uuid
  ),
  0,
  'a Clerk user cannot read another organization'
);
SELECT is(
  (
    SELECT count(*)::integer
    FROM public.projects
    WHERE id = current_setting('test.clerk_project_two')::uuid
  ),
  0,
  'a Clerk user cannot read another project'
);
SELECT throws_ok(
  $$
    INSERT INTO public.organization_members (organization_id, user_id, role)
    VALUES (
      current_setting('test.clerk_organization_two')::uuid,
      'clerk_user_one',
      'owner'
    )
  $$,
  '42501',
  'new row violates row-level security policy for table "organization_members"',
  'a Clerk user cannot claim ownership of another organization'
);
SELECT is(
  (
    WITH updated AS (
      UPDATE public.projects
      SET archived = true
      WHERE id = current_setting('test.clerk_project_two')::uuid
      RETURNING id
    )
    SELECT count(*)::integer FROM updated
  ),
  0,
  'a Clerk user cannot update another organization project'
);

SELECT set_config(
  'request.jwt.claims',
  '{"sub":"clerk_user_two","role":"authenticated"}',
  true
);
SELECT set_config('request.jwt.claim.sub', 'clerk_user_two', true);
SELECT is(
  (SELECT count(*)::integer FROM public.organizations),
  1,
  'a second Clerk user can read only their organization'
);
SELECT is(
  (
    SELECT count(*)::integer
    FROM public.organizations
    WHERE id = current_setting('test.clerk_organization_one')::uuid
  ),
  0,
  'the second Clerk user cannot read the first organization'
);
SELECT is(
  (
    SELECT archived
    FROM public.projects
    WHERE id = current_setting('test.clerk_project_two')::uuid
  ),
  false,
  'an unauthorized project update leaves the row unchanged'
);
SELECT is(
  (
    SELECT name
    FROM public.organizations
    WHERE id = current_setting('test.clerk_organization_two')::uuid
  ),
  'Organization Two',
  'the second organization remains unchanged'
);

SELECT * FROM finish();
ROLLBACK;
