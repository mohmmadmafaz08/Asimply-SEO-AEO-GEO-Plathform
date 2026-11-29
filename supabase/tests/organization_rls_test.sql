BEGIN;

SELECT plan(8);

INSERT INTO auth.users (id, email)
VALUES
  ('11111111-1111-4111-8111-111111111111', 'rls-owner-one@example.test'),
  ('22222222-2222-4222-8222-222222222222', 'rls-owner-two@example.test');

SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}',
  true
);
SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
SELECT set_config(
  'test.organization_one',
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
    current_setting('test.organization_one')::uuid,
    'Website One',
    'one.example',
    'https://one.example',
    'dns_txt',
    'test-verification-one'
  )
  RETURNING id
)
SELECT set_config('test.project_one', (SELECT id::text FROM inserted), true);

SELECT set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}',
  true
);
SELECT set_config(
  'test.organization_two',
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
    current_setting('test.organization_two')::uuid,
    'Website Two',
    'two.example',
    'https://two.example',
    'dns_txt',
    'test-verification-two'
  )
  RETURNING id
)
SELECT set_config('test.project_two', (SELECT id::text FROM inserted), true);

SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}',
  true
);

SELECT is(
  (SELECT count(*)::integer FROM public.organizations),
  1,
  'a member can read their organization'
);
SELECT is(
  (SELECT count(*)::integer FROM public.projects WHERE id = current_setting('test.project_one')::uuid),
  1,
  'a member can read their organization project'
);
SELECT is(
  (SELECT count(*)::integer FROM public.organizations WHERE id = current_setting('test.organization_two')::uuid),
  0,
  'a member cannot read another organization'
);
SELECT is(
  (SELECT count(*)::integer FROM public.projects WHERE id = current_setting('test.project_two')::uuid),
  0,
  'a member cannot read another organization project'
);
SELECT is(
  (
    WITH updated AS (
      UPDATE public.projects
      SET archived = true
      WHERE id = current_setting('test.project_two')::uuid
      RETURNING id
    )
    SELECT count(*)::integer FROM updated
  ),
  0,
  'a member cannot update another organization project'
);
SELECT is(
  (
    WITH updated AS (
      UPDATE public.organizations
      SET name = 'Changed by another organization'
      WHERE id = current_setting('test.organization_two')::uuid
      RETURNING id
    )
    SELECT count(*)::integer FROM updated
  ),
  0,
  'a member cannot update another organization'
);

SELECT set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}',
  true
);
SELECT is(
  (SELECT archived FROM public.projects WHERE id = current_setting('test.project_two')::uuid),
  false,
  'an unauthorized update leaves the other project unchanged'
);
SELECT is(
  (SELECT name FROM public.organizations WHERE id = current_setting('test.organization_two')::uuid),
  'Organization Two',
  'an unauthorized update leaves the other organization unchanged'
);

SELECT * FROM finish();
ROLLBACK;
