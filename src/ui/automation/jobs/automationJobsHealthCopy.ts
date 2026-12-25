import { APP_NAME } from '@/lib/brand';
import { type AutomationJobsHealthIssue } from '@/ui/automation/jobs/automationJobsHealth';

export function automationJobsRunnerUnavailableBody(reason: 'insecure-context' | 'web-locks-missing' | 'web-locks-rejected' | null): string {
  if (reason === 'insecure-context') return `Open ${APP_NAME} over HTTPS to resume queued work.`;
  if (reason === 'web-locks-rejected') return 'The browser blocked coordination between tabs. Reload in a secure browser context to resume queued work.';
  return `Open ${APP_NAME} in a secure browser that supports Web Locks to resume queued work.`;
}

export function automationJobsHealthBody(issue: Exclude<AutomationJobsHealthIssue, 'runner-unavailable'>): string {
  switch (issue) {
    case 'fatal-load': return 'Could not load activity history on this device. Retry to check the status. Work in another tab may still be in progress.';
    case 'mutation-unconfirmed': return 'Could not confirm the last change. Check the saved entry before trying again.';
    case 'runner-stopped': return 'Work stopped unexpectedly. Queued recipes are saved on this device. This tab will retry while it stays open.';
    case 'snapshot-stale': return 'Could not refresh activity. You’re seeing the last saved status.';
  }
}
