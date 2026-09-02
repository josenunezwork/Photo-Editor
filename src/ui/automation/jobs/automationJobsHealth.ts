export type AutomationJobsHealthIssue = 'fatal-load' | 'mutation-unconfirmed' | 'runner-unavailable' | 'runner-stopped' | 'snapshot-stale';

export interface AutomationJobsHealthInput {
  fatalLoadUnavailable: boolean;
  mutationUnconfirmed: boolean;
  runnerUnavailable: boolean;
  runnerStopped: boolean;
  snapshotStale: boolean;
}

export interface AutomationJobsHealth {
  issues: readonly AutomationJobsHealthIssue[];
  primaryIssue: AutomationJobsHealthIssue | null;
  isFatal: boolean;
}

/**
 * Deliberately projects only durable state booleans. Provider, IndexedDB, and
 * runner error strings are diagnostic implementation details and must never
 * become operator-facing Jobs copy.
 */
export function automationJobsHealth(input: AutomationJobsHealthInput): AutomationJobsHealth {
  const issues: AutomationJobsHealthIssue[] = [];
  if (input.fatalLoadUnavailable) issues.push('fatal-load');
  if (input.mutationUnconfirmed) issues.push('mutation-unconfirmed');
  if (input.runnerUnavailable) issues.push('runner-unavailable');
  // A missing capability is the actionable root condition. A stale pump
  // failure alongside it adds no distinct recovery path for the operator.
  if (!input.runnerUnavailable && input.runnerStopped) issues.push('runner-stopped');
  if (input.snapshotStale) issues.push('snapshot-stale');
  return { issues, primaryIssue: issues[0] ?? null, isFatal: input.fatalLoadUnavailable };
}

export function automationJobsRunnerUnavailableBody(reason: 'insecure-context' | 'web-locks-missing' | 'web-locks-rejected' | null): string {
  if (reason === 'insecure-context') return 'The local runner is unavailable because this page is not in a secure browser context. Open GIMPshop Web over HTTPS before resuming queued Jobs.';
  if (reason === 'web-locks-rejected') return 'The local runner is unavailable because this browser rejected the Web Locks request. Keep Jobs open and reload in a secure browser context before resuming queued work.';
  return 'The local runner is unavailable because this browser does not provide Web Locks. Open GIMPshop Web in a secure, supported browser before resuming queued Jobs.';
}

export function automationJobsHealthBody(issue: Exclude<AutomationJobsHealthIssue, 'runner-unavailable'>): string {
  switch (issue) {
    case 'fatal-load': return 'Local job history could not be loaded. Retry before relying on this view or issuing another Jobs command. This notice does not confirm that work in another tab has stopped.';
    case 'mutation-unconfirmed': return 'The last Jobs change was not confirmed. Do not assume it took effect; review the saved job before trying again.';
    case 'runner-stopped': return 'The local runner stopped unexpectedly. Queued Jobs remain saved locally; this tab will retry automatically while it stays open.';
    case 'snapshot-stale': return 'Jobs could not refresh. This view shows the last saved local snapshot and may be out of date.';
  }
}
