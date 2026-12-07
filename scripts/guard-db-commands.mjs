#!/usr/bin/env node
// Claude Code PreToolUse hook (.claude/settings.json): blocks shell commands that would destroy local or hosted
// database data, and asks the user before the guarded workflow replaces local data. CLAUDE.md "Data protection".
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const DENY = [
  [/\bsupabase(\.exe)?\b[^\n|;&]*\bdb\s+reset\b/i,
    'Raw `supabase db reset` wipes the persistent local database. Use `npm run db:local -- backup`, then the guarded `npm run db:local -- reset --backup <id> --user-approved` after the user approves.'],
  [/\bsupabase(\.exe)?\b[^\n|;&]*\bstop\b[^\n|;&]*--no-backup\b/i,
    '`supabase stop --no-backup` deletes the local database volume.'],
  [/\bsupabase(\.exe)?\b[^\n|;&]*\bdb\s+push\b/i,
    '`supabase db push` changes a hosted database: it needs the user\'s explicit approval.'],
  [/\bdocker\b[^\n|;&]*\b(volume\s+(rm|prune)|system\s+prune\b[^\n|;&]*--volumes)\b/i,
    'Removing Docker volumes deletes the local Supabase database.'],
  [/\bdocker\b[^\n|;&]*\brm\b[^\n|;&]*\bsupabase_db_/i,
    'Removing the local database container risks its data volume.'],
  [/\bdropdb\b|\bdrop\s+database\s+(if\s+exists\s+)?"?postgres"?\b/i,
    'Dropping the active database destroys the persistent development data.'],
];

const ASK = [
  [/\b(db:local|local-db\.mjs)\b[^\n|;&]*\b(reset|restore)\b/,
    'This replaces local database data. Run it only after the user explicitly approved this reset or restore.'],
];

/** Decision for one shell command: { decision: 'deny' | 'ask', reason } or null to allow. */
export function classify(command) {
  const text = String(command ?? '');
  for (const [pattern, reason] of DENY) if (pattern.test(text)) return { decision: 'deny', reason };
  for (const [pattern, reason] of ASK) if (pattern.test(text)) return { decision: 'ask', reason };
  return null;
}

async function main() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  let input;
  try { input = JSON.parse(raw.replace(/^﻿/, '')); } catch { return; }
  const verdict = classify(input?.tool_input?.command);
  if (!verdict) return;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: {
    hookEventName: 'PreToolUse', permissionDecision: verdict.decision, permissionDecisionReason: verdict.reason,
  } }));
}

// Run only as a script (tests import classify). Windows drive letters differ in case between the two spellings.
const invoked = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href.toLowerCase() : '';
if (invoked === import.meta.url.toLowerCase()) await main();
