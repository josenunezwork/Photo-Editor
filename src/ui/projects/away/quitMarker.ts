// Remembers which Look runs were working when the person quit the desktop app, so the next launch leaves them
// paused for the person instead of continuing them by itself. A quit the person confirms unloads the page, so
// `pagehide` fires; a crash or a forced kill does not, which is how the two stay apart. Only job ids are stored.
import { storeText } from '@/lib/platform/storedList';
import { getPlatformHost } from '@/lib/platform/host/platformHost';

export const QUIT_MARKER_KEY = 'gimpshop.runStoppedByQuit.v1';
const MAX_MARKED = 16;

export interface QuitMarkerEnvironment {
  readonly window: Pick<Window, 'addEventListener'>;
  readonly storage: () => Pick<Storage, 'getItem' | 'setItem'>;
  /**
   * Only a host that keeps runs going in the background (the desktop app) marks a quit; a closed browser tab keeps
   * today's behaviour.
   */
  readonly runsInBackground: () => boolean;
}

export interface QuitMarker {
  noteRunsWorking(jobIds: readonly string[]): void;
  runStoppedByQuit(jobId: string): boolean;
}

function readMarked(storage: Pick<Storage, 'getItem'>): string[] {
  const parsed: unknown = JSON.parse(storage.getItem(QUIT_MARKER_KEY) ?? '[]');
  return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
}

export function createQuitMarker(environment: QuitMarkerEnvironment): QuitMarker {
  let working: readonly string[] = [];
  let listening = false;
  const onPageHide = (): void => {
    if (working.length === 0) return;
    try {
      const storage = environment.storage();
      const marked = [...new Set([...working, ...readMarked(storage)])].slice(0, MAX_MARKED);
      storeText(QUIT_MARKER_KEY, JSON.stringify(marked), true, storage);
    } catch {
      // Without the marker the run continues by itself on the next launch, as before.
    }
  };
  return {
    noteRunsWorking(jobIds) {
      if (!environment.runsInBackground()) return;
      working = [...jobIds];
      if (!listening) {
        listening = true;
        environment.window.addEventListener('pagehide', onPageHide);
      }
      if (jobIds.length === 0) return;
      // A run named here works again (the person pressed Resume), so an earlier quit no longer holds it.
      try {
        const storage = environment.storage();
        const marked = readMarked(storage);
        const kept = marked.filter((id) => !jobIds.includes(id));
        if (kept.length !== marked.length) storeText(QUIT_MARKER_KEY, JSON.stringify(kept), true, storage);
      } catch {
        // Storage trouble only means an old mark may linger; it never stops this run.
      }
    },
    runStoppedByQuit(jobId) {
      try {
        return readMarked(environment.storage()).includes(jobId);
      } catch {
        return false;
      }
    },
  };
}

let pageMarker = null as QuitMarker | null;

function marker(): QuitMarker {
  pageMarker ??= createQuitMarker({
    window,
    storage: () => window.localStorage,
    runsInBackground: () => getPlatformHost().background !== null,
  });
  return pageMarker;
}

/** The Look runs working in this page right now; called each time that set changes. */
export function noteRunsWorking(jobIds: readonly string[]): void {
  marker().noteRunsWorking(jobIds);
}

/** Whether this run was working when the person last quit the app; `false` on any storage trouble. */
export function runStoppedByQuit(jobId: string): boolean {
  return marker().runStoppedByQuit(jobId);
}
