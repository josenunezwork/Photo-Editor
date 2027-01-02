/** The look at what would leave this Mac, made while the words still stand in the Ask panel's box: the box says it, and a press there begins with exactly that look. */
import type { AskBegun, AskFaceEvent, AskSends } from '@/lib/automation/askFace/askFace';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { ASK_FACE_COPY as COPY } from './askFaceCopy';
import { giveBackUnsaid } from './askPanelBox';
import { askRoads } from './askRoads';

const TAKEN_WITHIN_MS = 15_000;
export interface AskAhead { readonly sends: AskSends; readonly files: readonly File[] | null; /** Who gets what, in the words of the bar. */ readonly says: string; /** In the press itself. */ readonly begin: (words: string) => AskBegun }

/** Sends nothing. Null when nobody is there to ask. */
export async function lookAhead(actions: CanvasActions, files: readonly File[] | null, signal: AbortSignal, added: File | null = null): Promise<AskAhead | null> {
  const road = askRoads.make(actions), sends = await road.sends(files, signal, added);
  // Why not, the bar says: the box opens it then.
  return sends && !('cannot' in sends) && !signal.aborted ? { sends, files, says: sends.line?.(true) ?? COPY.line(sends), begin: (words) => {
    const said: AskFaceEvent[] = [];
    let hear: ((event: AskFaceEvent) => void) | null = null;
    const run = road.begin({ words, files, pictures: sends.pictures.length > 0, ...(added ? { added } : {}) }, (event) => { if (hear) hear(event); else said.push(event); });
    // Its photo or page may be gone before the bar stands there: then nobody would see it, or could stop it.
    const alone = setTimeout(() => { run.leave(); if (useProgramBoxWindow.getState().begun === begun) { giveBackUnsaid(words); useProgramBoxWindow.setState({ begun: null, open: false, isAlive: false }); } }, TAKEN_WITHIN_MS);
    const begun: AskBegun = { words, files, run, ...(sends.pays === undefined ? {} : { pays: sends.pays }), hears: (send) => { clearTimeout(alone); hear = send; for (const event of said.splice(0)) send(event); } };
    return begun;
  } } : null;
}
