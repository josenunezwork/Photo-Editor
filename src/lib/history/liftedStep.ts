import type { Command } from '@/state/history';

const LABEL = { lifted: 'Take a thing off the photo', moved: 'Move a thing' } as const;
const keyFor = (thingId: string) => 'lifted:' + thingId;

/** The step that takes the layer `thingId` off a photo. */
export const liftedStep = (thingId: string) => ({ label: LABEL.lifted, coalesceKey: keyFor(thingId) });

/** The step that takes a thing off a photo and puts it down elsewhere at once. */
export const MOVED_STEP = { label: LABEL.moved } as const;

/** Taking a thing off a photo and moving it for the first time is one step: what that move goes into History as, or null where it is a step of its own. */
export const firstMoveOfLifted = (top: Command | undefined, movedIds: readonly string[]) =>
  (top?.label === LABEL.lifted && movedIds.length === 1 && top.coalesceKey === keyFor(movedIds[0]!) ? { label: LABEL.moved, coalesceKey: top.coalesceKey } : null);
