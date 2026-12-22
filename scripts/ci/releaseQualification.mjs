// @ts-check
// The release decision of .github/workflows/deploy-static.yml, kept out of the workflow so it can be tested.

/** Events whose CI run is the full proof of the commit itself. A pull-request run tests a synthetic merge commit. */
const PROOF_EVENTS = ['schedule', 'workflow_dispatch'];

/**
 * Whether a commit may be released: `proven` by a green full CI run of that exact commit, `run-full` when none exists
 * (the release then runs the full CI itself), otherwise `blocked`. The newest run decides whatever its result, so a
 * newer red, cancelled or unfinished run is never hidden behind an older green one. "Newest" goes by the latest attempt:
 * a re-run keeps its first `created_at`, and by that date a run that is red now could hide behind a later green one.
 * @param {{
 *   runs: readonly { id: number, event: string, status: string | null, conclusion: string | null, head_sha: string,
 *     created_at: string, run_started_at?: string, html_url: string, head_repository?: { full_name?: string } | null }[],
 *   sha: string, repository: string,
 * }} input
 * @returns {{ decision: 'proven' | 'run-full' | 'blocked', reason: string }}
 */
export function releaseQualification({ runs, sha, repository }) {
  const started = (/** @type {{ created_at: string, run_started_at?: string }} */ run) => Date.parse(run.run_started_at ?? run.created_at);
  const latest = runs
    .filter(run => run.head_sha === sha && run.head_repository?.full_name === repository && PROOF_EVENTS.includes(run.event))
    .sort((a, b) => started(b) - started(a) || b.id - a.id)[0];
  if (!latest) return { decision: 'run-full', reason: `No full CI run of ${sha} exists; this release runs it before deploying.` };
  if (latest.status === 'completed' && latest.conclusion === 'success') return { decision: 'proven', reason: `${sha} is proven by ${latest.html_url}` };
  return { decision: 'blocked', reason: `The newest full CI run of ${sha} is not green: ${latest.html_url} (${latest.status}/${latest.conclusion}). Run CI for this exact ref and dispatch again after it succeeds.` };
}
