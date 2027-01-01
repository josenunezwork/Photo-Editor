import { create } from 'zustand';

import type { AskBegun } from '@/lib/automation/askFace/askFace';
import { getPlatformHost } from '@/lib/platform/host/platformHost';

export interface AskAdded { readonly file: File; readonly back: () => void }
/** Layer ▸ Ask About Files…, and Ask's door to it: `on` only in the Mac app, by its setting (NewAskPreference.tsx) or `--program-box`; without it there is neither. */
export const useProgramBoxWindow = create<{ readonly on: boolean; /** The card about it was not read yet. */ readonly isNew: boolean; /** The set on a project's grid that is not closed yet: it outlives turning this off once it was sent. */ readonly set: { readonly isSent: () => boolean; readonly close: () => void } | null; readonly asked: boolean; readonly open: boolean; /** There is work in the bar, or a result that waits for Keep: another wish does not take its place. */ readonly isAlive: boolean; /** The older window: saved buttons, a program written by hand, and the choice between several models. */ readonly older: boolean; /** What the person asked for in Ask. */ readonly wish: string; /** A part of it the panel could have done on this Mac. */ readonly isPartlyHere: boolean; /** Photos of a project, as files: the bar lies on its page. */ readonly files: readonly File[] | null; /** An image from the Ask panel's box that goes with the open photo; `back` puts it there again. */ readonly added: AskAdded | null; /** Begun by a press in the Ask panel's box; the bar takes it once. */ readonly begun: AskBegun | null; /** These words were given to the Ask panel's own way by a press, until its box is empty again. */ readonly wantsEarlier: boolean; /** Words of a bar that is gone, which the Ask panel's box had no room for. */ readonly unsaid: string; /** The last such wish whose result was kept, and in which photo. */ readonly kept: { readonly wish: string; readonly documentId: string } | null }>(() => ({ on: false, isNew: false, set: null, asked: false, open: false, isAlive: false, older: false, wish: '', isPartlyHere: false, files: null, added: null, begun: null, wantsEarlier: false, unsaid: '', kept: null }));
/** Asks the Mac app once whether it is on. */
export function askProgramBoxSwitch(): void {
  void getPlatformHost().programBox?.status({}).then((reply) => { if (reply.ok && reply.value.on) useProgramBoxWindow.setState({ on: true, isNew: !reply.value.isKnown }); });
}
const openWith = (wish: string, files: readonly File[] | null = null, begun: AskBegun | null = null, added: AskAdded | null = null, isPartlyHere = false): void => useProgramBoxWindow.setState(({ isAlive, open }) => (open && isAlive ? {} : { asked: true, open: true, older: false, wish, isPartlyHere, files, added, begun, isAlive: begun !== null, unsaid: '' }));
export const openProgramBoxWindow = (): void => openWith(useProgramBoxWindow.getState().unsaid);
/** Opens the same window with the person's words in it. It sends nothing: `begun` was sent by the press already. */
export const openProgramForWish = openWith;
