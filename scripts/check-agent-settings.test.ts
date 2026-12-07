import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

/**
 * Claude Code agents in this repository must not be able to run destructive git without a prompt:
 * AGENTS.md session hygiene forbids `stash`, `checkout -- <file>`, `reset --hard` and `add -A` in
 * shared trees, and pushing is the owner's word. `.claude/settings.json` turns that rule into a
 * permission deny list. Claude Code evaluates `deny` before `allow`, so a broad allow such as
 * `Bash(git add:*)` cannot re-admit `git add -A`; what this test refuses is a deny entry going
 * missing, or an allow entry that names a denied command (or a narrower form of one).
 */
const SETTINGS = new URL('../.claude/settings.json', import.meta.url);

/** The command prefixes that must be denied. Each becomes `Bash(<prefix>:*)`. */
const DENIED_GIT = [
  'git stash',
  'git checkout --',
  'git restore',
  'git reset --hard',
  'git add -A',
  'git add --all',
  'git add .',
  'git push',
  'git tag -d',
  'git tag -f',
  'git clean',
  'git filter-repo',
  'git filter-branch',
] as const;

/** Broad allows that were removed because each one reaches a denied form or discards work. */
const NEVER_ALLOWED = ['git stash', 'git restore', 'git checkout'] as const;

/** Non-destructive branch movement stays prompt-free. */
const STILL_ALLOWED = ['git switch', 'git branch'] as const;

const READ_DENIES = ['Read(.env)', 'Read(.env.*)', 'Read(**/*.pem)', 'Read(**/id_rsa*)'] as const;

interface Permissions { allow: string[]; deny: string[] }

function permissions(): Permissions {
  const parsed = JSON.parse(readFileSync(SETTINGS, 'utf8')) as { permissions?: Partial<Permissions> };
  return { allow: parsed.permissions?.allow ?? [], deny: parsed.permissions?.deny ?? [] };
}

/** `Bash(git add:*)` → `git add`; `Bash(npm install)` → `npm install`; anything else → null. */
function bashCommand(rule: string): string | null {
  const match = /^Bash\((.+?)(?::\*)?\)$/.exec(rule);
  return match ? match[1]!.trim() : null;
}

describe('.claude/settings.json agent permissions', () => {
  const { allow, deny } = permissions();
  const allowedCommands = allow.map(bashCommand).filter((command): command is string => command !== null);

  it('denies every destructive git command', () => {
    const missing = DENIED_GIT.filter((command) => !deny.includes(`Bash(${command}:*)`));
    expect(missing).toEqual([]);
  });

  it('allows none of the denied commands, nor a narrower form of one', () => {
    const contradictions = allowedCommands.filter((command) =>
      DENIED_GIT.some((denied) => command === denied || command.startsWith(`${denied} `)));
    expect(contradictions).toEqual([]);
    expect(allow.filter((rule) => deny.includes(rule))).toEqual([]);
  });

  it('no longer allows the broad stash, restore and checkout rules', () => {
    expect(allowedCommands.filter((command) => (NEVER_ALLOWED as readonly string[]).includes(command))).toEqual([]);
  });

  it('keeps branch switching allowed and the secret-file read denies in place', () => {
    expect(STILL_ALLOWED.filter((command) => !allowedCommands.includes(command))).toEqual([]);
    expect(READ_DENIES.filter((rule) => !deny.includes(rule))).toEqual([]);
  });
});
