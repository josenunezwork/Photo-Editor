import type { AgentShiftSnapshotV1 } from '@/lib/automation/project/jobs/shiftWindow';

export interface AgentShiftBurndownV1 {
  readonly completed: string;
  readonly parked: string;
  readonly failed: string;
  readonly window: string;
  readonly nextStart: string | null;
}

const STOP_COPY = {
  items: 'Item ceiling reached',
  window: 'Time window ended',
  failures: 'Failure ceiling reached',
  operator: 'Ended by the operator',
} as const;

export function formatAgentShiftClockV1(timestamp: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return 'Unknown time';
  }
}

export function agentShiftBurndownV1(
  snapshot: AgentShiftSnapshotV1,
  nextNotBeforeAt: number | null,
  formatTime: (timestamp: number) => string = formatAgentShiftClockV1,
): AgentShiftBurndownV1 {
  return {
    completed: `${snapshot.completed} / ${snapshot.maxItems}`,
    parked: String(snapshot.parked),
    failed: String(snapshot.failed),
    window: snapshot.state === 'open'
      ? `Ends at ${formatTime(snapshot.endsAt)}`
      : STOP_COPY[snapshot.reason],
    nextStart: nextNotBeforeAt === null
      ? null
      : `Next scheduled job starts no earlier than ${formatTime(nextNotBeforeAt)}.`,
  };
}
