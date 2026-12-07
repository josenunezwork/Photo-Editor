/**
 * npm scripts are additive (docs:check).
 *
 * Every key in the merge base's `package.json#scripts` must still exist with a
 * byte-identical value. Scripts are referenced by docs, CI, the fleet and
 * tests through indirection (credential-absence tests, for example, break
 * silently when a live alias is renamed), so renaming or rewriting one is a
 * deliberate act recorded in `package-script-allowances.json`.
 *
 * An allowance names the exact transition `{script, from, to, reason}`
 * (`to: null` for a removal). It matches only that transition, so once the
 * change lands and the base carries the new value, the entry matches nothing
 * and is reported as consumed: delete it at the next edit. No base available
 * (shallow clone, no `origin`) skips the check with a notice.
 */
import { execFileSync } from 'node:child_process';

export interface ScriptAllowance {
  script: string;
  from: string;
  to: string | null;
  reason: string;
}

export interface ScriptChange {
  script: string;
  from: string;
  to: string | null;
}

export function scriptChanges(
  base: Readonly<Record<string, string>>,
  head: Readonly<Record<string, string>>,
): ScriptChange[] {
  const changes: ScriptChange[] = [];
  for (const [script, from] of Object.entries(base).sort(([a], [b]) => a.localeCompare(b))) {
    const to = Object.hasOwn(head, script) ? head[script]! : null;
    if (to !== from) changes.push({ script, from, to });
  }
  return changes;
}

export function parseScriptAllowances(text: string): ScriptAllowance[] {
  const value: unknown = JSON.parse(text);
  const list = (value as { allowances?: unknown }).allowances;
  if (!Array.isArray(list)) throw new Error('package-script-allowances.json: expected { "allowances": [] }.');
  return list.map((entry: unknown, index) => {
    const e = entry as Partial<ScriptAllowance>;
    if (typeof e.script !== 'string' || typeof e.from !== 'string'
      || !(typeof e.to === 'string' || e.to === null) || typeof e.reason !== 'string' || !e.reason.trim()) {
      throw new Error(`package-script-allowances.json entry ${index.toString()}: needs script, from, to (string or null) and a reason.`);
    }
    return { script: e.script, from: e.from, to: e.to, reason: e.reason };
  });
}

export interface ScriptAdditivityResult {
  failures: string[];
  consumed: ScriptAllowance[];
}

export function scriptAdditivity(
  base: Readonly<Record<string, string>>,
  head: Readonly<Record<string, string>>,
  allowances: readonly ScriptAllowance[],
): ScriptAdditivityResult {
  const used = new Set<ScriptAllowance>();
  const failures: string[] = [];
  for (const change of scriptChanges(base, head)) {
    const allowance = allowances.find((entry) =>
      entry.script === change.script && entry.from === change.from && entry.to === change.to);
    if (allowance) {
      used.add(allowance);
      continue;
    }
    failures.push(change.to === null
      ? `  - "${change.script}" was removed (base: ${JSON.stringify(change.from)}).`
      : `  - "${change.script}" changed from ${JSON.stringify(change.from)} to ${JSON.stringify(change.to)}.`);
  }
  return { failures, consumed: allowances.filter((entry) => !used.has(entry)) };
}

export type BaseScripts =
  | { status: 'ok'; ref: string; commit: string; scripts: Record<string, string> }
  | { status: 'skipped'; reason: string };

function git(root: string, args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

/** `package.json#scripts` at the merge base of `GATE_BASE` (default `origin/main`) and HEAD. */
export function readBaseScripts(root: string, ref = process.env.GATE_BASE || 'origin/main'): BaseScripts {
  let commit: string;
  try {
    git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    commit = git(root, ['merge-base', 'HEAD', ref]);
  } catch {
    return { status: 'skipped', reason: `no merge base with ${ref}` };
  }
  let text: string;
  try {
    text = git(root, ['show', `${commit}:package.json`]);
  } catch {
    return { status: 'skipped', reason: `no package.json at ${commit.slice(0, 12)}` };
  }
  const scripts = (JSON.parse(text) as { scripts?: Record<string, string> }).scripts ?? {};
  return { status: 'ok', ref, commit, scripts };
}
