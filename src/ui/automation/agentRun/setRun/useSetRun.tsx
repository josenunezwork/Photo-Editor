import { Suspense, useEffect, useState, useSyncExternalStore } from 'react';

import type { LibraryDocumentRef } from '@/lib/library/types';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import type { AskSetReplyHandler } from '@/ui/automation/agentRun/creative/partner/askSetReplies';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';

const SetRunCard = retryableSurface(async () => ({ default: (await import('./SetRunCard')).SetRunCard }), 'One look', 'inline');

type Parts = typeof import('./setRunHears');
interface Targets { readonly project: { readonly id: string; readonly name: string; readonly documents: readonly LibraryDocumentRef[] } | null; readonly photos: readonly { readonly id: string }[] }
const LOOK_AGAIN_MS = 10_000;
const never = (): (() => void) => () => undefined, nothing = (): null => null;

/** Hears a sentence that asks for one look over a set. The one part of it that Ask always loads: with the switch off it takes no sentence, shows nothing and loads nothing. */
export function useSetRun(targets: () => Targets) {
  const isOn = useProgramBoxWindow(({ on }) => on), [parts, setParts] = useState<Parts | null>(null), store = parts?.useSetRunDesk;
  useEffect(() => {
    if (!isOn) return undefined;
    let here = true;
    void import('./setRunHears').then((loaded) => { if (here) setParts(loaded); }).catch(() => undefined);
    return () => { here = false; };
  }, [isOn]);
  const desk = useSyncExternalStore(store?.subscribe ?? never, store?.getState ?? nothing), canAsk = desk?.canAsk === true, job = desk?.job ?? null;
  // The engine may start after Ask did.
  useEffect(() => {
    if (!parts || canAsk) return undefined;
    void parts.lookWhatIsHere();
    const timer = window.setInterval(() => void parts.lookWhatIsHere(), LOOK_AGAIN_MS);
    return () => window.clearInterval(timer);
  }, [canAsk, parts]);
  return {
    hears: (words: string, hasOtherDrafts: boolean, record: () => AskSetReplyHandler): boolean => parts?.hearsSetRun(words, targets(), hasOtherDrafts, record) ?? false,
    turn: job && targets().project?.id === job.projectId ? { reply: <Suspense fallback={null}><SetRunCard job={job} /></Suspense>, strokes: true, undoes: true } : null,
  };
}
