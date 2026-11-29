BEGIN;

SELECT plan(3);

SET LOCAL ROLE service_role;

SELECT is(
  public.consume_verification_rate_limit('verification-rate-test', 'create', 2, 600),
  true,
  'the first request is allowed'
);
SELECT is(
  public.consume_verification_rate_limit('verification-rate-test', 'create', 2, 600),
  true,
  'requests within the configured limit are allowed'
);
SELECT is(
  public.consume_verification_rate_limit('verification-rate-test', 'create', 2, 600),
  false,
  'requests over the configured limit are rejected'
);

SELECT * FROM finish();
ROLLBACK;
