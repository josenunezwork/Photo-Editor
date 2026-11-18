import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';

type JobsChangedMessage = { type: 'jobs-changed'; jobId: string };

function isJobsChangedMessage(value: unknown): value is JobsChangedMessage {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as { type?: unknown; jobId?: unknown };
  return candidate.type === 'jobs-changed' && typeof candidate.jobId === 'string' && candidate.jobId.length > 0 && candidate.jobId.length <= 512;
}

/**
 * Reads the jobs-only wire from editor tabs still running an older version.
 * Retire a failed channel before touching browser teardown, so even a retained
 * handler cannot refresh a later owner. The provider's fallback poll remains
 * responsible for discovery when this channel is unavailable.
 */
export function subscribeLegacyAutomationJobNotifications(onChanged: () => void): () => void {
  let channel: BroadcastChannel | null = null;

  const retireChannel = (): void => {
    const retired = channel;
    channel = null;
    if (!retired) return;
    try {
      retired.onmessage = null;
    } catch {
      // The channel identity check still retires a handler that cannot detach.
    }
    try {
      retired.close();
    } catch {
      // Browser teardown cannot invalidate an already committed job result.
    }
  };

  try {
    if (typeof BroadcastChannel === 'function') {
      const opened = new BroadcastChannel(scopedResourceName(PROCESS_RESOURCE_NAMES.automationJobs));
      channel = opened;
      opened.onmessage = (event: MessageEvent<unknown>) => {
        if (channel !== opened || !isJobsChangedMessage(event.data)) return;
        try {
          onChanged();
        } catch {
          // Peer discovery carries no execution authority or receipt writes.
        }
      };
    }
  } catch {
    retireChannel();
  }

  return retireChannel;
}
