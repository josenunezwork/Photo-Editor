import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

// Self-contained on purpose: the workflow verifies this file's digest before
// loading it. Imports of checkout modules would escape that reviewed byte pin.
export const PROOF_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const PROOF_RUN_LIMIT = 20;
export const BROWSER_STEPS = ['Browser canaries', 'Agent Run browser canary'] as const;
const SHA = /^[0-9a-f]{40}$/;
const ZERO_SHA = '0'.repeat(40);

export interface ProofContext {
  eventName: string;
  ref: string;
  sha: string;
  repository: string;
  payloadRepository: string | undefined;
  runId: number;
  serverUrl: string;
}

export interface WorkflowRun {
  id: number;
  run_attempt: number;
  status: string;
  conclusion: string | null;
  event: string;
  head_branch: string | null;
  head_repository: { full_name: string } | null;
  head_sha: string;
}

export interface WorkflowStep {
  name: string;
  status: string;
  conclusion: string | null;
  completed_at: string | null;
}

export interface WorkflowJob {
  name: string;
  run_id: number;
  head_sha: string;
  status: string;
  conclusion: string | null;
  steps?: WorkflowStep[];
}

export interface ProofDependencies {
  now: () => number;
  head: () => string;
  isAncestor: (base: string, head: string) => boolean;
  diff: (base: string, head: string) => string;
  listRuns: () => Promise<WorkflowRun[]>;
  listJobs: (runId: number, attempt: number) => Promise<WorkflowJob[]>;
}

export interface TreeDelta {
  valid: boolean;
  proseOnly: boolean;
  paths: string[];
}

interface ExaminedProof {
  runId: number;
  sha: string;
  attempt: number;
  verdict: string;
  paths?: string[];
  pathCount?: number;
  pathsTruncated?: boolean;
  pathsSha256?: string;
}

export interface BrowserDecision {
  version: 1;
  decision: 'run' | 'reuse';
  reason: string;
  candidateSha: string;
  checkedAt: string;
  examined: ExaminedProof[];
  proof?: {
    sha: string;
    runId: number;
    attempt: number;
    url: string;
    ageMs: number;
    steps: { name: string; completedAt: string; ageMs: number }[];
    paths: string[];
    pathCount: number;
    pathsTruncated: boolean;
    pathsSha256: string;
  };
}

export function isProsePath(path: string): boolean {
  for (const char of path) {
    const code = char.charCodeAt(0);
    if (code <= 31 || code === 127 || code === 0xfffd || char === '\\') return false;
  }
  return /^(?:PLAN|README|CHANGELOG)\.md$/.test(path)
    || /^\.codex\/[^/]+\.md$/.test(path)
    || /^docs\/plan\/[^/]+\.md$/.test(path);
}

/** Parse the complete NUL-delimited raw tree diff, with rename detection off. */
export function parseTreeDelta(raw: string): TreeDelta {
  const invalid = { valid: false, proseOnly: false, paths: [] };
  if (raw === '') return { valid: true, proseOnly: true, paths: [] };
  if (!raw.endsWith('\0')) return invalid;
  const fields = raw.slice(0, -1).split('\0');
  if (fields.length % 2 !== 0) return invalid;
  const paths: string[] = [];
  const seenPaths = new Set<string>();
  let proseOnly = true;
  for (let i = 0; i < fields.length; i += 2) {
    const match = /^:([0-7]{6}) ([0-7]{6}) ([0-9a-f]{40}) ([0-9a-f]{40}) ([ADM])$/.exec(fields[i]);
    const path = fields[i + 1];
    if (!match || !path || seenPaths.has(path)) return invalid;
    seenPaths.add(path);
    const [, beforeMode, afterMode, beforeSha, afterSha, status] = match;
    const regular = status === 'A'
      ? beforeMode === '000000' && afterMode === '100644' && beforeSha === ZERO_SHA && afterSha !== ZERO_SHA
      : status === 'D'
        ? beforeMode === '100644' && afterMode === '000000' && beforeSha !== ZERO_SHA && afterSha === ZERO_SHA
        : beforeMode === '100644' && afterMode === '100644'
          && beforeSha !== ZERO_SHA && afterSha !== ZERO_SHA && beforeSha !== afterSha;
    paths.push(path);
    if (!regular || !isProsePath(path)) proseOnly = false;
  }
  return { valid: true, proseOnly, paths };
}

function positiveInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function recordedPaths(paths: string[]) {
  // GitHub caps each step summary at 1 MiB. Classification always uses every
  // path; bound only presentation and retain an identity for the complete list.
  const shown: string[] = [];
  let bytes = 0;
  for (const path of paths) {
    bytes += Buffer.byteLength(JSON.stringify(path), 'utf8');
    if (shown.length === 64 || bytes > 4096) break;
    shown.push(path);
  }
  return {
    paths: shown, pathCount: paths.length, pathsTruncated: shown.length < paths.length,
    pathsSha256: createHash('sha256').update(JSON.stringify(paths)).digest('hex'),
  };
}

function completionTime(value: string | null): number {
  if (typeof value !== 'string') return NaN;
  // The Actions API documents numeric offsets as well as UTC Z. Check the
  // calendar independently of the offset so Date.parse cannot normalize Feb 30.
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match) return NaN;
  const [, date, time, fraction = '', offset] = match;
  if (offset !== 'Z' && (Number(offset.slice(1, 3)) > 23 || Number(offset.slice(4)) > 59)) return NaN;
  const wallTime = `${date}T${time}.${fraction.padEnd(3, '0')}Z`;
  const wallMs = Date.parse(wallTime);
  if (!Number.isFinite(wallMs) || new Date(wallMs).toISOString() !== wallTime) return NaN;
  return Date.parse(value);
}

/** The only reuse return is after explicit same-attempt proof AND cumulative diff. */
export async function decideBrowserProof(
  context: ProofContext,
  dependencies: ProofDependencies,
): Promise<BrowserDecision> {
  const result: BrowserDecision = {
    version: 1,
    decision: 'run',
    reason: 'event-requires-full-browser-execution',
    candidateSha: context.sha,
    checkedAt: '',
    examined: [],
  };
  try {
    result.checkedAt = new Date(dependencies.now()).toISOString();
    if (context.eventName !== 'push' || context.ref !== 'refs/heads/main') return result;
    if (context.payloadRepository !== context.repository
      || !/^[\w.-]+\/[\w.-]+$/.test(context.repository)
      || !SHA.test(context.sha) || !positiveInteger(context.runId)
      || new URL(context.serverUrl).protocol !== 'https:') {
      result.reason = 'invalid-candidate-context';
      return result;
    }
    if (dependencies.head() !== context.sha) {
      result.reason = 'checkout-sha-mismatch';
      return result;
    }
    const runs = await dependencies.listRuns();
    if (!Array.isArray(runs)) throw new Error('Malformed workflow run list');
    const seen = new Set<number>();
    // Validate the bounded batch before any early success can hide duplicates.
    for (const run of runs.slice(0, PROOF_RUN_LIMIT)) {
      // A malformed entry is uncertain evidence, never a reason to accept a skip.
      if (!positiveInteger(run.id) || !positiveInteger(run.run_attempt) || !SHA.test(run.head_sha)
        || seen.has(run.id)) throw new Error('Ambiguous workflow run metadata');
      seen.add(run.id);
    }
    result.reason = 'no-recent-explicit-full-proof';
    for (const run of runs.slice(0, PROOF_RUN_LIMIT)) {
      const examined: ExaminedProof = {
        runId: run.id, sha: run.head_sha, attempt: run.run_attempt, verdict: 'ineligible-run',
      };
      result.examined.push(examined);
      if (run.id === context.runId || run.status !== 'completed' || run.conclusion !== 'success'
        || run.event !== 'push' || run.head_branch !== 'main'
        || run.head_repository?.full_name !== context.repository) continue;
      if (!dependencies.isAncestor(run.head_sha, context.sha)) {
        examined.verdict = 'not-an-ancestor';
        continue;
      }
      const delta = parseTreeDelta(dependencies.diff(run.head_sha, context.sha));
      Object.assign(examined, recordedPaths(delta.paths));
      if (!delta.valid) throw new Error('Malformed tree diff');
      if (!delta.proseOnly) {
        examined.verdict = 'non-prose-tree-delta';
        continue;
      }
      const jobs = await dependencies.listJobs(run.id, run.run_attempt);
      if (!Array.isArray(jobs)) throw new Error('Malformed attempt jobs');
      const matches = jobs.filter(job => job.name === 'build-and-test');
      if (matches.length > 1) throw new Error('Ambiguous build-and-test jobs');
      const job = matches[0];
      examined.verdict = 'browser-steps-not-explicit-success';
      if (!job || job.run_id !== run.id || job.head_sha !== run.head_sha
        || job.status !== 'completed' || job.conclusion !== 'success') continue;
      if (!Array.isArray(job.steps)) throw new Error('Missing attempt steps');
      const now = dependencies.now();
      result.checkedAt = new Date(now).toISOString();
      const steps: NonNullable<BrowserDecision['proof']>['steps'] = [];
      for (const name of BROWSER_STEPS) {
        const named = job.steps.filter(step => step.name === name);
        if (named.length > 1) throw new Error('Ambiguous browser steps');
        const step = named[0];
        if (!step || step.status !== 'completed' || step.conclusion !== 'success') break;
        const completed = completionTime(step.completed_at);
        const ageMs = now - completed;
        if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > PROOF_MAX_AGE_MS) {
          examined.verdict = 'browser-proof-stale-or-invalid-time';
          break;
        }
        steps.push({ name, completedAt: new Date(completed).toISOString(), ageMs });
      }
      if (steps.length !== BROWSER_STEPS.length) continue;
      // Recheck identity after async metadata access; checkout changes cannot gain reuse.
      if (dependencies.head() !== context.sha) throw new Error('Checkout changed during lookup');
      examined.verdict = 'reusable-explicit-full-proof';
      return {
        ...result,
        decision: 'reuse',
        reason: 'prose-only-delta-from-recent-explicit-full-pass',
        proof: {
          sha: run.head_sha, runId: run.id, attempt: run.run_attempt,
          url: `${context.serverUrl}/${context.repository}/actions/runs/${run.id}/attempts/${run.run_attempt}`,
          ageMs: Math.max(...steps.map(step => step.ageMs)), steps, ...recordedPaths(delta.paths),
        },
      };
    }
  } catch {
    // Do not print API error bodies or tokens. The decision record remains useful
    // even when metadata, ancestry, history or diff acquisition throws.
    result.reason = 'proof-unavailable-or-ambiguous';
  }
  return result;
}

export function gitProofDependencies(cwd: string): Pick<ProofDependencies, 'head' | 'isAncestor' | 'diff'> {
  const git = (...args: string[]) => execFileSync('git', args, {
    cwd, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_NO_REPLACE_OBJECTS: '1' },
  });
  return {
    head: () => git('rev-parse', 'HEAD').trim(),
    isAncestor: (base, head) => {
      try {
        git('merge-base', '--is-ancestor', base, head);
        return true;
      } catch (error) {
        if (error !== null && typeof error === 'object' && 'status' in error && error.status === 1) return false;
        throw error;
      }
    },
    diff: (base, head) => git('diff', '--raw', '-z', '--no-abbrev', '--no-renames',
      '--no-ext-diff', '--no-textconv', base, head, '--'),
  };
}

export function browserProofSummary(decision: BrowserDecision): string {
  const headline = decision.decision === 'reuse'
    ? 'REUSED — both browser suites skipped; no fresh browser pass'
    : 'RUN REQUIRED — both full browser suites are required';
  // Escape HTML-sensitive characters, including Markdown fences in path names.
  // The JSON itself stays machine-readable after JSON.parse (unicode escapes).
  const json = JSON.stringify(decision, null, 2).replace(/[<>&`]/g,
    char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return `## Browser gate decision\n\n**${headline}**\n\nReason: ${decision.reason}\n\n`
    + (decision.proof ? `Proof: ${decision.proof.url}\n\n` : '')
    + `\`\`\`json\n${json}\n\`\`\`\n`;
}
