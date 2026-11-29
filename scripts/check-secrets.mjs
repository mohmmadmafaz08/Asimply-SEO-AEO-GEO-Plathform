#!/usr/bin/env node
// Blocks credentials from entering git. Prints file, line, type and fingerprint; never values.
// Usage: node scripts/check-secrets.mjs --staged    (pre-commit hook: the staged versions)
//        node scripts/check-secrets.mjs             (every tracked file; used in CI)
//        node scripts/check-secrets.mjs --history   (every file version in every ref)
import { execFileSync } from 'node:child_process';
import { forbiddenPath, scanText } from './secret-patterns.mjs';

const mode = process.argv.includes('--staged') ? 'staged' : process.argv.includes('--history') ? 'history' : 'tracked';
const git = (args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
const SKIP = /(^|\/)(package-lock\.json|bun\.lock)$|(^|\/)node_modules\//;

/** [{ path, blob, where }] for the selected mode. */
function targets() {
  if (mode === 'staged') {
    return git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']).split('\0').filter(Boolean)
      .map((path) => ({ path, blob: `:${path}`, where: 'staged' }));
  }
  const commits = mode === 'history' ? git(['rev-list', '--all']).trim().split('\n') : ['HEAD'];
  const byBlob = new Map();
  for (const commit of commits) {
    for (const entry of git(['ls-tree', '-r', '-z', commit]).split('\0').filter(Boolean)) {
      const match = /^\d+ blob ([0-9a-f]+)\t(.+)$/s.exec(entry);
      if (match) byBlob.set(match[1], { path: match[2], blob: match[1], where: commit.slice(0, 7) });
    }
  }
  return [...byBlob.values()];
}

const problems = [];
for (const { path, blob, where } of targets()) {
  const reason = forbiddenPath(path);
  if (reason) problems.push(`${path} (${where}): ${reason} must not be committed`);
  if (SKIP.test(path)) continue;
  let text;
  try { text = git(['cat-file', '-p', blob]); } catch { continue; }
  if (text.includes('\u0000')) continue;
  for (const finding of scanText(text)) {
    problems.push(`${path}:${finding.line} (${where}): ${finding.type} [fp ${finding.fingerprint}]`);
  }
}

if (problems.length) {
  console.error(`✗ Possible credentials (${mode}):\n  ${problems.join('\n  ')}`);
  console.error('\nRemove them and keep secrets in git-ignored .env files or a secret store. If a real secret was ever');
  console.error('committed or pushed, rotate it: deleting it from the file does not remove it from history.');
  process.exit(1);
}
console.log(`✓ No credentials found (${mode}).`);
