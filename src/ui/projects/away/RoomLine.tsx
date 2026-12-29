import { useMemo } from 'react';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { BAND_LINE, GHOST, SECONDARY } from '@/ui/projects/projectButtonStyles';
import { ProjectLineGlyph } from '@/ui/projects/projectHoldGlyphs';
import { ROOM_LIMIT_BYTES, roomFor, roomJobsFrom, type RoomState } from './room';
import { ROOM_COPY as COPY } from './roomCopy';

const EMPTY_ROOM: RoomState = Object.freeze({
  leftBytes: ROOM_LIMIT_BYTES,
  fits: null,
  showFits: false,
  full: false,
  needsComputerRoom: false,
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

// A sentence and its one control; a long sentence may push the control to a second line.
const ROW = `${BAND_LINE} flex-wrap gap-y-1`;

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
  const openLabel = largestName ? COPY.openProject(largestName) : null;
  const othersRow = largest ? (
    <div className={ROW} data-room-others="true">
      <p className="min-w-0 tabular-nums">{COPY.others(largestName, room.others.length, room.othersBytes)}</p>
      {openLabel && onOpenProject ? (
        // A project's name can be any length: the label is cut at 16rem so it cannot push the line, and the tooltip has all of it.
        <Tooltip content={openLabel} side="top">
          <button
            type="button"
            className={`${GHOST} ml-auto`}
            data-room-open-project={largest.projectId}
            onClick={() => onOpenProject(largest.projectId)}
          >
            <span className="max-w-[16rem] truncate">{openLabel}</span>
          </button>
        </Tooltip>
      ) : null}
    </div>
  ) : null;

  if (room.full) {
    return (
      <div className="space-y-1 text-[12px] text-secondary" data-room-line="full">
        <div className="flex items-center gap-1.5">
          <ProjectLineGlyph kind="alert" className="text-warn" />
          <p className="text-primary" role="status">{COPY.paused}</p>
        </div>
        {room.waiting > 0 || !room.needsComputerRoom ? (
          <div className={ROW}>
            {room.waiting > 0 ? <p className="min-w-0 tabular-nums">{COPY.waiting(room.waiting)}</p> : null}
            {room.needsComputerRoom ? null : (
              <button type="button" className={`${SECONDARY} ml-auto`} data-room-make-room="true" onClick={onMakeRoom}>
                {COPY.makeRoom}
              </button>
            )}
          </div>
        ) : null}
        <p className="text-secondary">{room.needsComputerRoom ? COPY.computerFull : COPY.makeRoomHelp}</p>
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
