create or replace function app_private.consume_verification_rate_limit(
  p_actor_user_id text,
  p_action text,
  p_max_requests integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  resulting_count integer;
begin
  if p_actor_user_id is null
    or length(btrim(p_actor_user_id)) = 0
    or p_action not in ('create', 'verify')
    or p_max_requests < 1
    or p_window_seconds < 1
  then
    raise exception 'Invalid rate limit parameters'
      using errcode = '22023';
  end if;

  insert into public.verification_rate_limits (
    actor_user_id,
    action,
    window_started_at,
    request_count
  )
  values (
    p_actor_user_id,
    p_action,
    v_now,
    1
  )
  on conflict (actor_user_id, action)
  do update set
    window_started_at = case
      when public.verification_rate_limits.window_started_at
        <= v_now - make_interval(secs => p_window_seconds)
      then v_now
      else public.verification_rate_limits.window_started_at
    end,
    request_count = case
      when public.verification_rate_limits.window_started_at
        <= v_now - make_interval(secs => p_window_seconds)
      then 1
      else public.verification_rate_limits.request_count + 1
    end
  returning request_count into resulting_count;

  return resulting_count <= p_max_requests;
end;
$$;

revoke all on function app_private.consume_verification_rate_limit(text, text, integer, integer)
  from public, anon, authenticated, service_role;
grant execute on function app_private.consume_verification_rate_limit(text, text, integer, integer)
  to service_role;

create or replace function public.consume_verification_rate_limit(
  p_actor_user_id text,
  p_action text,
  p_max_requests integer,
  p_window_seconds integer
)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select app_private.consume_verification_rate_limit(
    p_actor_user_id,
    p_action,
    p_max_requests,
    p_window_seconds
  );
$$;

revoke all on function public.consume_verification_rate_limit(text, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.consume_verification_rate_limit(text, text, integer, integer)
  to service_role;