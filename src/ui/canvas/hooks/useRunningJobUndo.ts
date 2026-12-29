import { useCallback, useEffect, useRef, useState, type MutableRefObject, type SetStateAction } from 'react';

import { noteCanvasDraft, registerCanvasDraftUndo, type CanvasDraft } from '@/lib/shell/canvasDraftUndo';
import type { ShowNotification } from '@/lib/platform/notifications';
import { wandSelectionBusyLabel } from '@/ui/canvas/busyOverlayCopy';

const UNDO_OWNER = 'running-job';
const STILL_WORKING = 'Still working. You can undo this when it is done.';

/** A job on the open photo that can be stopped until it writes its result. */
export interface CancellableBusyWork {
  readonly cancel: () => void;
  readonly label: string;
  readonly owner: object;
}

interface RunningJobPorts {
  /** The slot of the jobs that wait once more after their pixels are on the photo, before History has the step. */
  readonly writingRef: { readonly current: object | null };
  /** Every job behind the busy line, also those that nothing can stop. */
  readonly busyRef: { readonly current: ReadonlySet<{ readonly label: string }> };
  readonly busyLabel: string | null;
  readonly say: ShowNotification;
}

/** "Fill · 25%" is the Fill, and a wand at work is a selection. */
const jobName = (label: string): string => (label === wandSelectionBusyLabel ? 'Selection' : label.split(' · ')[0]!);

/**
 * The job that runs on the open photo, as a step of Undo: Undo stops it, and the step before it stays. A job that cannot be
 * stopped, or is already writing its result, keeps the press with one sentence, so it never leaves half a result.
 */
export function useRunningJobUndo({ writingRef, busyRef, busyLabel, say }: RunningJobPorts): {
  readonly cancellableBusyWork: CancellableBusyWork | null;
  readonly cancellableBusyWorkRef: MutableRefObject<CancellableBusyWork | null>;
  readonly setCancellableBusyWork: (next: SetStateAction<CancellableBusyWork | null>) => void;
  /** Holds a job's place while its code loads; the returned function gives it up and says whether the job is still wanted. */
  readonly holdWhileLoading: (label: string) => () => boolean;
} {
  const [cancellableBusyWork, show] = useState<CancellableBusyWork | null>(null);
  const cancellableBusyWorkRef = useRef<CancellableBusyWork | null>(null);
  // Stopped, but its last wait has not ended: it can change nothing any more, so the next press goes on to the step before.
  const stopped = useRef(new WeakSet<object>());

  const read = useCallback((): CanvasDraft | null => {
    const work = cancellableBusyWorkRef.current;
    const mark = work?.owner ?? writingRef.current ?? [...busyRef.current].at(-1);
    if (!mark || stopped.current.has(mark)) return null;
    const label = work?.label ?? [...busyRef.current].at(-1)?.label;
    return { kind: UNDO_OWNER, label: label ? jobName(label) : 'Edit', mark };
  }, [busyRef, writingRef]);

  const setCancellableBusyWork = useCallback((next: SetStateAction<CancellableBusyWork | null>) => {
    const resolved = typeof next === 'function' ? next(cancellableBusyWorkRef.current) : next;
    cancellableBusyWorkRef.current = resolved;
    show(resolved);
    noteCanvasDraft(read(), UNDO_OWNER);
  }, [read]);

  const holdWhileLoading = useCallback((label: string) => {
    const owner = {};
    if (cancellableBusyWorkRef.current === null) {
      setCancellableBusyWork({ cancel: () => undefined, label, owner });
    }
    return () => {
      setCancellableBusyWork((current) => (current?.owner === owner ? null : current));
      return !stopped.current.has(owner);
    };
  }, [setCancellableBusyWork]);

  useEffect(() => registerCanvasDraftUndo({
    read,
    stepBack: () => {
      const work = cancellableBusyWorkRef.current;
      if (!work) { say(STILL_WORKING, 'info'); return; }
      stopped.current.add(work.owner);
      work.cancel();
    },
  }, UNDO_OWNER), [read, say]);
  // Jobs that nothing can stop only show their busy line.
  useEffect(() => { noteCanvasDraft(read(), UNDO_OWNER); }, [busyLabel, read]);

  return { cancellableBusyWork, cancellableBusyWorkRef, setCancellableBusyWork, holdWhileLoading };
}
