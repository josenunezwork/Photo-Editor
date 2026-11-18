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
  if (reason === 'insecure-context') return 'Open GIMPshop Web over HTTPS to resume queued work.';
  if (reason === 'web-locks-rejected') return 'The browser blocked coordination between tabs. Reload in a secure browser context to resume queued work.';
  return 'Open GIMPshop Web in a secure browser that supports Web Locks to resume queued work.';
}

export function automationJobsHealthBody(issue: Exclude<AutomationJobsHealthIssue, 'runner-unavailable'>): string {
  switch (issue) {
    case 'fatal-load': return 'Could not load activity history on this device. Retry to check the status. Work in another tab may still be in progress.';
    case 'mutation-unconfirmed': return 'Could not confirm the last change. Check the saved entry before trying again.';
    case 'runner-stopped': return 'Work stopped unexpectedly. Queued recipes are saved on this device. This tab will retry while it stays open.';
    case 'snapshot-stale': return 'Could not refresh activity. You’re seeing the last saved status.';
  }
}
