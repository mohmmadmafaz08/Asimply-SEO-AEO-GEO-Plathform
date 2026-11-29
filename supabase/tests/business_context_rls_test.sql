BEGIN;

SELECT plan(10);

SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"clerk_business_owner","role":"authenticated"}',
  true
);
SELECT set_config('request.jwt.claim.sub', 'clerk_business_owner', true);
SELECT set_config(
  'test.business_org_one',
  public.create_organization('Business Context One', 'SMB')::text,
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
    current_setting('test.business_org_one')::uuid,
    'Business Context Website One',
    'context-one.example',
    'https://context-one.example',
    'dns_txt',
    'business-context-test-token-one'
  )
  RETURNING id
)
SELECT set_config(
  'test.business_project_one',
  (SELECT id::text FROM inserted),
  true
);

SELECT set_config(
  'request.jwt.claims',
  '{"sub":"clerk_business_other","role":"authenticated"}',
  true
);
SELECT set_config('request.jwt.claim.sub', 'clerk_business_other', true);
SELECT set_config(
  'test.business_org_two',
  public.create_organization('Business Context Two', 'Agency')::text,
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
    current_setting('test.business_org_two')::uuid,
    'Business Context Website Two',
    'context-two.example',
    'https://context-two.example',
    'dns_txt',
    'business-context-test-token-two'
  )
  RETURNING id
)
SELECT set_config(
  'test.business_project_two',
  (SELECT id::text FROM inserted),
  true
);
INSERT INTO public.business_contexts (
  project_id,
  industry,
  target_locations,
  products_services,
  target_audience,
  competitor_urls
)
VALUES (
  current_setting('test.business_project_two')::uuid,
  'Other industry',
  ARRAY['Other location'],
  ARRAY['Other product'],
  'Other audience',
  ARRAY[]::text[]
);

SELECT set_config(
  'request.jwt.claims',
  '{"sub":"clerk_business_owner","role":"authenticated"}',
  true
);
SELECT set_config('request.jwt.claim.sub', 'clerk_business_owner', true);
INSERT INTO public.business_contexts (
  project_id,
  industry,
  target_locations,
  products_services,
  target_audience,
  competitor_urls
)
VALUES (
  current_setting('test.business_project_one')::uuid,
  'Initial industry',
  ARRAY['India'],
  ARRAY['Initial service'],
  'Initial audience',
  ARRAY[]::text[]
);
SELECT is(
  (
    SELECT count(*)::integer
    FROM public.business_contexts
    WHERE project_id = current_setting('test.business_project_one')::uuid
  ),
  1,
  'an authorized project editor can create one business context'
);

INSERT INTO public.business_contexts (
  project_id,
  industry,
  target_locations,
  products_services,
  target_audience,
  competitor_urls
)
VALUES (
  current_setting('test.business_project_one')::uuid,
  'Updated industry',
  ARRAY['India', 'Singapore'],
  ARRAY['Updated service'],
  'Updated audience',
  ARRAY['https://competitor.example/']
)
ON CONFLICT (project_id) DO UPDATE
SET industry = excluded.industry,
    target_locations = excluded.target_locations,
    products_services = excluded.products_services,
    target_audience = excluded.target_audience,
    competitor_urls = excluded.competitor_urls;
SELECT is(
  (
    SELECT industry
    FROM public.business_contexts
    WHERE project_id = current_setting('test.business_project_one')::uuid
  ),
  'Updated industry',
  'upsert updates the existing project context'
);
SELECT is(
  (
    SELECT count(*)::integer
    FROM public.business_contexts
    WHERE project_id = current_setting('test.business_project_one')::uuid
  ),
  1,
  'upsert does not create duplicate context rows'
);
SELECT is(
  (
    SELECT updated_at > created_at
    FROM public.business_contexts
    WHERE project_id = current_setting('test.business_project_one')::uuid
  ),
  true,
  'upsert updates the updated_at timestamp'
);

SELECT is(
  (
    SELECT count(*)::integer
    FROM public.business_contexts
    WHERE project_id = current_setting('test.business_project_two')::uuid
  ),
  0,
  'a member cannot read another organization business context'
);
SELECT throws_ok(
  $$
    INSERT INTO public.business_contexts (
      project_id,
      industry,
      target_locations,
      products_services,
      target_audience,
      competitor_urls
    )
    VALUES (
      current_setting('test.business_project_two')::uuid,
      'Unauthorized industry',
      ARRAY['Unauthorized location'],
      ARRAY['Unauthorized service'],
      'Unauthorized audience',
      ARRAY[]::text[]
    )
  $$,
  '42501',
  'new row violates row-level security policy for table "business_contexts"',
  'a member cannot create another organization business context'
);
SELECT is(
  (
    WITH updated AS (
      UPDATE public.business_contexts
      SET industry = 'Unauthorized update'
      WHERE project_id = current_setting('test.business_project_two')::uuid
      RETURNING id
    )
    SELECT count(*)::integer FROM updated
  ),
  0,
  'a member cannot update another organization business context'
);

SET LOCAL ROLE service_role;
INSERT INTO public.organization_members (organization_id, user_id, role)
VALUES (
  current_setting('test.business_org_one')::uuid,
  'clerk_business_viewer',
  'viewer'
);
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"clerk_business_viewer","role":"authenticated"}',
  true
);
SELECT set_config('request.jwt.claim.sub', 'clerk_business_viewer', true);
SELECT is(
  (
    SELECT count(*)::integer
    FROM public.business_contexts
    WHERE project_id = current_setting('test.business_project_one')::uuid
  ),
  1,
  'a viewer can read their organization business context'
);
SELECT is(
  (
    WITH updated AS (
      UPDATE public.business_contexts
      SET industry = 'Viewer update'
      WHERE project_id = current_setting('test.business_project_one')::uuid
      RETURNING id
    )
    SELECT count(*)::integer FROM updated
  ),
  0,
  'a viewer cannot update business context'
);
SELECT throws_ok(
  $$
    INSERT INTO public.business_contexts (
      project_id,
      industry,
      target_locations,
      products_services,
      target_audience,
      competitor_urls
    )
    VALUES (
      current_setting('test.business_project_one')::uuid,
      'Viewer industry',
      ARRAY['Viewer location'],
      ARRAY['Viewer service'],
      'Viewer audience',
      ARRAY[]::text[]
    )
  $$,
  '42501',
  'new row violates row-level security policy for table "business_contexts"',
  'a viewer cannot create business context'
);

SELECT * FROM finish();
ROLLBACK;
