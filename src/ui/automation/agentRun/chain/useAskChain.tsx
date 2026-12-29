import { Suspense, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';

import { useEditorStore } from '@/state/editorStore';
import type { AskMessage } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';
import { hasAskReferenceFor } from '@/ui/automation/agentRun/creative/partner/askReferenceAttachmentState';
import { staysOnDevice, type EngineHandOff, type HandOffPlace } from '@/ui/automation/agentRun/creative/partner/host/engineHandOff';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';

import { isChainOn } from './chainSwitch';

const ChainCard = retryableSurface(async () => ({ default: (await import('./ChainCard')).ChainCard }), 'Ask in steps', 'inline');

type Desk = typeof import('./chainDesk');
const LOOK_AGAIN_MS = 10_000;
const never = (): (() => void) => () => undefined, nothing = (): null => null;

/**
 * Seats a job in steps under the person's words. The one part of it that Ask always loads: with the switch off it takes
 * no wish, shows nothing and loads nothing. `record` puts words into the thread that a reload took out of it.
 */
export function useAskChain({ documentId, messages, photoUrl, record }: {
  readonly documentId: string | null; readonly messages: readonly AskMessage[]; readonly photoUrl: string | null; readonly record: (words: string) => void;
}) {
  const [desk, setDesk] = useState<Desk | null>(null), store = desk?.useChainDesk;
  useEffect(() => {
    if (!isChainOn()) return undefined;
    let here = true;
    void import('./chainDesk').then((loaded) => { if (here) setDesk(loaded); }).catch(() => undefined);
    return () => { here = false; };
  }, []);
  const state = useSyncExternalStore(store?.subscribe ?? never, store?.getState ?? nothing), canAsk = state?.canAsk === true, job = documentId === null ? null : state?.jobs[documentId] ?? null;
  // The engine may start after Ask did.
  useEffect(() => {
    if (!desk || canAsk) return undefined;
    void desk.lookWhatIsHere();
    const timer = window.setInterval(() => void desk.lookWhatIsHere(), LOOK_AGAIN_MS);
    return () => window.clearInterval(timer);
  }, [canAsk, desk]);
  useEffect(() => {
    const { document } = useEditorStore.getState();
    if (desk && canAsk && document && document.id === documentId) void desk.offerToGoOn(document);
  }, [canAsk, desk, documentId]);

  // The job belongs to one turn: the words it was opened for, or, after a reload, the same words said again.
  const latest = messages.filter(({ role }) => role === 'user').at(-1), [turn, setTurn] = useState<{ readonly job: typeof job; readonly id: string } | null>(null), recorded = useRef<typeof job>(null);
  const hasTurn = job !== null && turn?.job === job, isMine = hasTurn && turn.id === latest?.id;
  useEffect(() => {
    if (!job || hasTurn) return;
    if (latest?.text.toLowerCase().includes(job.words.trim().toLowerCase())) setTurn({ job, id: latest.id });
    else if (recorded.current !== job) { recorded.current = job; record(job.words); }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `record` is new at each render and reads live state; the job and the thread decide when.
  }, [hasTurn, job, latest]);
  // Another turn took the thread: nothing more is asked or sent for this one, and it does not come back unasked.
  const isPassed = hasTurn && latest !== undefined && !isMine;
  useEffect(() => { if (isPassed) job.drop(); }, [isPassed, job]);

  const reply: ReactNode = isMine ? <Suspense fallback={null}><ChainCard key={turn.id} job={job} photoUrl={photoUrl} /></Suspense> : null;
  return {
    /** Whether this wish goes the way of steps. A marked place or an added picture is part of the wish, and a job in steps would not see it. */
    takes: (handOff: EngineHandOff, { areaMarked, boxWords, documentId: on }: HandOffPlace): boolean => desk !== null && on !== null && on === documentId && !areaMarked
      && handOff.sink !== 'continue' && !handOff.restored && !staysOnDevice(handOff) && !hasAskReferenceFor(on, handOff.goal, boxWords) && desk.takesWish(handOff.goal),
    /** Opens the card; it sends nothing. */
    open: (words: string): void => { const { document } = useEditorStore.getState(); if (document) desk?.openJob(document, words); },
    turn: reply ? { reply, strokes: true, undoes: true } : null,
  };
}
