// The `awake` section: keeps the app from being suspended (App Nap, system idle sleep) while a long
// run or export works. A hold is one `powerSaveBlocker` of type `prevent-app-suspension`; the
// renderer sees only a minted id. Release is idempotent, at most MAX_HOLDS are live, and every hold
// is released when the app window closes, when its page reloads or crashes, and when the app quits. A live hold keeps the app alive
// after its window closes: main hides the window instead (stayAlive.ts).

import { randomBytes } from 'node:crypto';

import { DesktopSectionError, type DesktopSection, type SectionContext } from '../ipcRouter';

export const MAX_HOLDS = 16;

export interface PowerBlocker {
  start(type: 'prevent-app-suspension'): number;
  stop(id: number): void;
}

export interface AwakeDeps {
  readonly blocker: PowerBlocker;
  /** Calls `listener` whenever an app window closes; returns nothing. */
  readonly onWindowClosed: (listener: () => void) => void;
}

function electronDeps(): AwakeDeps {
  // A runtime require keeps `electron` out of this bundle and out of module load in tests.
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- electron is external to the section bundle.
  const electron = require('electron') as typeof import('electron');
  return {
    blocker: electron.powerSaveBlocker,
    onWindowClosed: (listener) => {
      electron.app.on('browser-window-created', (_event: unknown, created: { on(event: 'closed', listener: () => void): unknown }) => { created.on('closed', listener); });
    },
  };
}

export function createSection(_context: SectionContext, deps?: AwakeDeps): DesktopSection {
  const { blocker, onWindowClosed } = deps ?? electronDeps();
  const holds = new Map<string, number>();

  const stopQuietly = (blockerId: number): void => {
    try { blocker.stop(blockerId); } catch { /* A blocker the system already dropped has nothing left to stop. */ }
  };
  const releaseAll = (): void => {
    for (const blockerId of holds.values()) stopQuietly(blockerId);
    holds.clear();
  };
  onWindowClosed(releaseAll);

  const liveHolds = (): number => holds.size;
  const hold = (): { readonly id: string } => {
    if (holds.size >= MAX_HOLDS) throw new DesktopSectionError('too-large');
    const blockerId = blocker.start('prevent-app-suspension');
    const id = randomBytes(16).toString('hex');
    holds.set(id, blockerId);
    return { id };
  };
  const release = (id: string): null => {
    const blockerId = holds.get(id);
    if (blockerId !== undefined) {
      holds.delete(id);
      stopQuietly(blockerId);
    }
    return null;
  };

  return {
    handlers: {
      'awake.hold': hold,
      'awake.release': ({ id }) => release(id),
      'awake.status': () => ({ held: holds.size > 0 }),
    },
    stop: releaseAll,
    pageGone: releaseAll,
    keepsAppAlive: () => (holds.size > 0 ? 'work' : null),
    // A hold taken and released through the real blocker leaves no live hold behind.
    smoke: () => {
      const taken = hold();
      const live = liveHolds();
      release(taken.id);
      return { holdAndRelease: live === 1 && liveHolds() === 0 };
    },
  };
}
