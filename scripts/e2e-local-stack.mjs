// Queries for the isolated local Supabase stack used by signed-in E2E (ADR 0004). The Supabase
// CLI targets the local stack when neither --linked nor --remote is given, so these arguments
// can never read or write the hosted project.

/** `supabase` CLI arguments for one SQL statement against the local stack, with JSON output. */
export function localQueryArgs(sql) {
  return ['db', 'query', '--output-format', 'json', sql];
}
