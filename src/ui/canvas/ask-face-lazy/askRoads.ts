import type { AskRoad } from '@/lib/automation/askFace/askFace';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { programRoad } from './programRoad';

/** Off, and no window turns it on: whoever builds the Python desk sets it to “true” by hand. Before it may go on, the desk needs the cut-out and fill models that the window has fetched. */
const DESK_KEY = 'gimpshop:askAtPythonDesk';
function isAtDesk(): boolean {
  try { return localStorage.getItem(DESK_KEY) === 'true' && getPlatformHost().desk !== null; } catch { return false; }
}
/** Loaded with the first look at what would be sent, which comes before every press. Which Macs stay on today's road all the same, and until when, stands in `deskOrToday.ts`: a Mac with less than 16 GB, and one where the desk is not ready. */
function roadAtDesk(actions: CanvasActions): AskRoad {
  let road: AskRoad | null = null;
  return {
    async sends(...asked) {
      if (!road) {
        const { deskOrToday } = await import('./deskOrToday');
        road ??= deskOrToday(async () => {
          const { desk } = getPlatformHost(), [{ deskRoad }, { deskHandOver }] = await Promise.all([import('./deskRoad'), import('./deskHandOver')]);
          return deskRoad(desk && deskHandOver(actions, desk));
        }, () => programRoad(actions));
      }
      return road.sends(...asked);
    },
    begin(wish, send) { if (!road) throw new Error('Nothing was looked at before this press.'); return road.begin(wish, send); },
  };
}

/** The one place where a road is plugged into the face: `make` gives the road for this window. */
export const askRoads: { make: (actions: CanvasActions) => AskRoad } = { make: (actions) => (isAtDesk() ? roadAtDesk(actions) : programRoad(actions)) };
