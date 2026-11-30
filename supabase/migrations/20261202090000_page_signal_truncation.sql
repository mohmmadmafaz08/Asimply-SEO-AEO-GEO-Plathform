-- M4.4: a signal family can be "truncated" (collected, but capped before every item was stored).
-- Replaces the check function only; every stored value remains valid.
create or replace function app_private.valid_signal_status(p_status jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p_status) = 'object' and not exists (
    select 1 from jsonb_each_text(p_status) as entry
    where entry.key not in ('rendered_head', 'source_head', 'response_headers', 'redirects', 'headings',
                            'links', 'images', 'structured_data', 'questions', 'entities', 'content')
       or entry.value not in ('collected', 'truncated', 'unavailable', 'not_checked')
  );
$$;
