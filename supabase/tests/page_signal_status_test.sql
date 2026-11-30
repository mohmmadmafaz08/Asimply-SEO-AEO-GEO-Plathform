BEGIN;
SELECT plan(5);

SELECT ok(app_private.valid_signal_status('{"links":"truncated","images":"collected","source_head":"unavailable","entities":"not_checked"}'),
  'truncated is a valid signal status next to collected, unavailable and not_checked');
SELECT ok(NOT app_private.valid_signal_status('{"links":"partial"}'), 'an unknown status is still rejected');
SELECT ok(NOT app_private.valid_signal_status('{"made_up":"collected"}'), 'an unknown signal family is still rejected');
SELECT ok(app_private.valid_signal_status('{"response_headers":"truncated","redirects":"collected"}'),
  'server response headers and redirects accept the new status');
SELECT ok(NOT app_private.valid_signal_status('[]'), 'the status map must be an object');

SELECT * FROM finish();
ROLLBACK;
