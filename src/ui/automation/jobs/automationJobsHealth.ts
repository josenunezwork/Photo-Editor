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

