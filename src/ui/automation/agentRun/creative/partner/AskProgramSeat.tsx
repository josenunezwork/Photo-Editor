import { Suspense } from 'react';

import { isUndressingWish } from '@/lib/automation/agent/creativePartner/regions/personRecolorWords';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';

const AskProgramDoor = retryableSurface(async () => ({ default: (await import('./AskProgramDoor')).AskProgramDoor }), 'Program', 'inline');

/** Known command first, then a program: `words` are a wish nothing here did or that is left to a tool by hand, else empty. Only behind the Mac app's program switch. */
export function AskProgramSeat({ words }: { readonly words: string }) {
  const on = useProgramBoxWindow(state => state.on);
  return on && words.trim() !== '' && !isUndressingWish(words) ? <Suspense fallback={null}><AskProgramDoor words={words} /></Suspense> : null;
}
