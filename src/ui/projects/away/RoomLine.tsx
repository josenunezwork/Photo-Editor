import { useMemo } from 'react';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { GHOST, SECONDARY } from '@/ui/projects/projectButtonStyles';
import { ROOM_LIMIT_BYTES, roomFor, roomJobsFrom, type RoomState } from './room';
import { ROOM_COPY as COPY } from './roomCopy';

const EMPTY_ROOM: RoomState = Object.freeze({
  leftBytes: ROOM_LIMIT_BYTES,
  fits: null,
  showFits: false,
  full: false,
  waiting: 0,
  others: [],
  othersBytes: 0,
});

function newestStorageHoldJobId(records: readonly AutomationJobRecord[], projectId: string): string | null {
  let newest: AutomationJobRecord | null = null;
  for (const job of records) {
    if (job.plan.kind !== 'project-method-v1' || job.plan.target.kind !== 'project' || !job.plan.projectMethod) continue;
    if (job.plan.target.projectId !== projectId) continue;
    if (!newest || job.createdAt > newest.createdAt) newest = job;
  }
  return newest?.methodHold?.kind === 'storage-full' ? newest.id : null;
}

/**
 * Reads device-wide Look job numbers from the hydrated store for one project. Stays empty while
 * the store is still hydrating, and falls back to the project's newest storage-paused run when
 * the caller's live `runJobId` turns null on pause.
 */
export function useRoom(projectId: string, runJobId: string | null): RoomState {
  const ready = useAutomationJobsStore(state => state.hydrationState === 'ready');
  const jobs = useAutomationJobsStore(state => state.jobs);
  return useMemo(() => {
    if (!ready) return EMPTY_ROOM;
    const effectiveRunJobId = runJobId ?? newestStorageHoldJobId(jobs, projectId);
    return roomFor({ jobs: roomJobsFrom(jobs), projectId, runJobId: effectiveRunJobId });
  }, [jobs, projectId, ready, runJobId]);
}

export interface RoomLineProps {
  readonly room: RoomState;
  readonly projectName: (projectId: string) => string | null | undefined;
  readonly onMakeRoom: () => void;
  readonly onOpenProject?: (projectId: string) => void;
}

/**
 * Quiet storage notice under the project band (and in Details): renders nothing until fewer than
 * 200 more results fit during a run or the run has paused for room.
 */
export function RoomLine({ room, projectName, onMakeRoom, onOpenProject }: RoomLineProps) {
  if (!room.full && (!room.showFits || room.fits === null)) return null;

  const largest = room.others[0] ?? null;
  const largestName = largest ? projectName(largest.projectId)?.trim() || null : null;
  const othersRow = largest ? (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1" data-room-others="true">
      <p className="min-w-0 tabular-nums">{COPY.others(largestName, room.others.length, room.othersBytes)}</p>
      {largestName && onOpenProject ? (
        <button
          type="button"
          className={GHOST}
          data-room-open-project={largest.projectId}
          onClick={() => onOpenProject(largest.projectId)}
        >
          {COPY.openProject(largestName)}
        </button>
      ) : null}
    </div>
  ) : null;

  if (room.full) {
    return (
      <div className="space-y-1 text-[12px] text-secondary" data-room-line="full">
        <p className="text-primary" role="status">{COPY.paused}</p>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          {room.waiting > 0 ? <p className="min-w-0 tabular-nums">{COPY.waiting(room.waiting)}</p> : <span />}
          <button type="button" className={SECONDARY} data-room-make-room="true" onClick={onMakeRoom}>
            {COPY.makeRoom}
          </button>
        </div>
        <p className="text-secondary">{COPY.makeRoomHelp}</p>
        {othersRow}
      </div>
    );
  }

  return (
    <div className="space-y-1 text-[12px] text-secondary" data-room-line="fits">
      <p className="tabular-nums" role="status">{COPY.fitsAbout(room.fits!)}</p>
      {othersRow}
    </div>
  );
}

export default RoomLine;
