import { Suspense, useEffect, useMemo, useRef, useState } from 'react';

import type { CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import type { CreativeAssignmentClauseV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import { readCreativeAssignmentCompoundStepsV1 } from '@/lib/automation/agent/creativePartner/compoundSteps';
import { sayWishesByPlaceV1 } from '@/lib/automation/agent/creativePartner/clearWishes';
import { readTapWish, thingToFindV1, type TapWish } from '@/lib/automation/agent/creativePartner/tapWish';
import { sureToolIdForAsk } from '@/lib/command/recentToolWords';
import { normalizeEverydayCommandWordsV1, stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { useEditorStore } from '@/state/editorStore';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { askUnmetClauses } from './AskConversation';
import type { AskInputMeta, AskMessage } from './askPresentationTypes';
import { wordingsOfLatest } from './askRequestParts';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { hasFinderByName } from '@/lib/segmentation/finderByName';
import { clearAskMarkedArea, isEngineAskAreaRequest, setAskMarkedArea, type AskPendingAreaRequest } from './area/askAreaState';

const AskTapQuestion = retryableSurface(async () => ({ default: (await import('./AskTapQuestion')).AskTapQuestion }), 'Tap Question', 'inline');

const AskNamedArea = retryableSurface(async () => ({ default: (await import('./AskNamedArea')).AskNamedArea }), 'Find by Name', 'inline');

/** More questions than this after one message are a chore. */
const MOST = 2;

export interface AskTapWish extends TapWish { readonly wording: string }
export interface AskTap {
  /** What is asked now; null while the last answer joins the draft. */
  readonly wish: AskTapWish | null;
  /** The wordings of this message that a tap may still answer: "Not done yet" leaves them out. */
  readonly asked: readonly string[];
  /** The last tap brought nothing. */
  readonly missed: boolean;
  /** The place that was tapped (as large as the photo, 0 to 1): the wish joins the draft there. False where it could not be sent. */
  readonly answer: (place: Float32Array) => boolean;
  readonly skip: () => void;
}

interface Joining { readonly wording: string; readonly revision: number; readonly digest: string | undefined }
/** Ask draws a message anew whenever its draft changes, and the questions go on where they were. Only the newest message has any. */
let memory: { readonly key: string; readonly over: readonly string[]; readonly done: readonly string[]; readonly joining: Joining | null; readonly missed: boolean; readonly bare: boolean } | null = null;

const plain = (words: string): string => words.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const isSame = (a: string, b: string): boolean => plain(a).includes(plain(b)) || plain(b).includes(plain(a));

/** The same wish, also where Ask keeps it in other words than it was said in. */
const isSameWish = (a: string, b: string): boolean => { const one = readTapWish(a), other = readTapWish(b); return a === b || one !== null && one.thing === other?.thing && one.takesOut === other.takesOut; };

/** The wishes of the newest message that Ask left out only because it cannot tell where, in the order they were said. */
function wishesToTap(view: CreativeAssignmentViewV1, words: string, unmet: readonly CreativeAssignmentClauseV1[], bare: boolean): readonly AskTapWish[] {
  const graph = view.currentDraft?.graph, clauses = view.brief?.clauses ?? [];
  if (graph && (graph.operations.length > 7 || graph.regions.length > 2)) return [];
  // A thing can be taken out beside looks only: a crop or a turn moves the place it stood in.
  const takes = !graph || !graph.protection && graph.operations.every(({ kind }) => kind === 'mark-removal' || CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1.includes(kind));
  const read = (wording: string): readonly AskTapWish[] => { const wish = readTapWish(wording); return wish && (takes || !wish.takesOut) ? [{ ...wish, wording }] : []; };
  // The message as Ask read it, wish by wish.
  // "The person with the umbrella" is one thing to take out, not two wishes.
  const whole = readTapWish(words), steps = whole?.takesOut && / with /iu.test(whole.thing) ? [words] : sayWishesByPlaceV1(words) ?? readCreativeAssignmentCompoundStepsV1(words).steps, said = steps.flatMap(read), isOf = (one: AskTapWish) => said.findIndex(other => other.thing === one.thing && other.takesOut === one.takesOut);
  // Where nothing could be drafted, the first tap starts the draft, and the message is no longer Ask's brief after it.
  // A whole sentence that already names a dedicated editor tool (such as Hide Private Details) is never a tap-to-heal wish.
  if (bare) {
    const clean = stripConversationalEdgesV1(words);
    const sure = sureToolIdForAsk(normalizeEverydayCommandWordsV1(clean)) ?? sureToolIdForAsk(clean.toLowerCase());
    if (sure !== null && sure !== 'tool:heal') return [];
    return steps.length > 1 ? said : [];
  }
  // Ask may keep a wish in other words than it was said in: "remove the candle" for "take the candle away".
  const own = unmet.filter(({ support }) => support !== 'executable').flatMap(({ wording }) => read(wording)).filter(one => isOf(one) >= 0 || wordingsOfLatest([one.wording], words).length > 0);
  const lost = said.filter(one => one.takesOut && !own.some(({ thing }) => thing === one.thing) && !clauses.some(({ wording }) => isSame(wording, one.wording)));
  return [...own, ...lost].sort((a, b) => isOf(a) - isOf(b));
}

export interface AskTapBinding {
  readonly view: CreativeAssignmentViewV1;
  readonly messages: readonly AskMessage[];
  /** A draft is on the photo and unkept. */
  readonly ready: boolean;
  /** Nothing is on the photo, since the message came back without anything Ask could do by itself. */
  readonly bare: boolean;
  /** It is the message's own, and nothing about it failed. */
  readonly drafted: boolean;
  /** Nothing runs. */
  readonly settled: boolean;
  /** The person has marked a place already: that is where the wishes go. */
  readonly marked: boolean;
  readonly emit: (input: CreativeAssignmentInputV1, meta?: AskInputMeta) => boolean;
}

/** A wish that lacks only its place is never a question about the words. One question at a time stands under the draft: "Where is the marble? Tap it." The tapped place and the wish join the same draft. */
export function useAskTap({ view, messages, ready, bare, drafted, settled, marked, emit }: AskTapBinding): AskTap | null {
  const [, draw] = useState(0), unmet = useMemo(() => askUnmetClauses(view, messages), [view, messages]), message = [...messages].reverse().find(({ role }) => role === 'user');
  const key = message ? `${view.sessionId}:${message.id}` : '', mine = memory?.key === key ? memory : { key, over: [], done: [], joining: null, missed: false, bare: false };
  const set = (change: Partial<typeof mine>) => { memory = { ...(memory?.key === key ? memory : mine), ...change }; draw(count => count + 1); };
  const words = message?.text ?? '', { joining } = mine;
  useEffect(() => {
    if (!joining || !settled || view.viewRevision === joining.revision) return;
    clearAskMarkedArea(useEditorStore.getState().document);
    if (view.currentDraft?.graphDigest === joining.digest) { set({ joining: null, missed: true }); return; }
    set({ joining: null, missed: false, over: [...mine.over, joining.wording], done: [...mine.done, joining.wording] });
    const left = view.brief?.clauses.find(clause => clause.support !== 'executable' && isSameWish(clause.wording, joining.wording)), context = view.inputContext;
    if (left && context) emit({ type: 'withdraw-clause', clauseId: left.clauseId, context });
  });
  // The area is only lent for the one wish, also where the draft went away meanwhile.
  useEffect(() => () => { if (memory?.key === key && memory.joining) { memory = { ...memory, joining: null }; clearAskMarkedArea(useEditorStore.getState().document); } }, [key]);
  const wishes = useMemo(() => ((ready || bare) && settled && !joining && (bare || drafted || mine.over.length > 0) ? wishesToTap(view, words, unmet, bare || mine.bare) : []), [bare, drafted, joining, mine.bare, mine.over.length, ready, settled, unmet, view, words]);
  const open = wishes.filter(({ wording }) => !mine.over.includes(wording)).slice(0, MOST - mine.over.length), [wish] = open;
  // The rest of the message is not talked about while a tap joins the draft.
  const quiet = joining ? unmet.map(({ wording }) => wording) : mine.done;
  const asAsk = (said: readonly string[]) => unmet.flatMap(({ wording }) => said.some(one => isSameWish(one, wording)) ? [wording] : []);
  if (joining || !wish && ready && unmet.some(({ wording }) => quiet.some(said => isSameWish(said, wording)))) return { wish: null, asked: asAsk(quiet), missed: false, answer: () => false, skip: () => undefined };
  if (!wish || marked) return null;
  return {
    wish, asked: asAsk([...quiet, ...open.map(({ wording }) => wording)]), missed: mine.missed,
    answer: place => {
      const { document } = useEditorStore.getState(), context = view.inputContext;
      if (!document || !context && !bare) return false;
      setAskMarkedArea({ documentId: document.id, revision: document.revision, width: document.width, height: document.height }, place);
      set({ joining: { wording: wish.wording, revision: view.viewRevision, digest: view.currentDraft?.graphDigest }, missed: false, bare: bare || mine.bare });
      if (emit(context && view.actions.steer.enabled ? { type: 'steer', text: wish.say, context } : { type: 'submit', text: wish.say, context }, { via: 'picked', label: wish.wording, then: true })) return true;
      clearAskMarkedArea(document);
      set({ joining: null, missed: true });
      return false;
    },
    skip: () => { set({ over: [...mine.over, wish.wording], missed: false }); },
  };
}

/**
 * The seat of the search for a named thing while Ask waits for a click on it; empty where this app finds nothing by name.
 * `arm` is the button that starts that wait. Where the thing can be looked for, it is pressed once for the person.
 */
export function AskNamedAreaSeat({ pending, request, words, arm }: Readonly<{ pending: AskPendingAreaRequest | null; request: string; words: string; arm: (() => void) | null }>) {
  const { models } = getPlatformHost(), armed = useRef<string | null>(null), armRef = useRef(arm), ready = arm !== null && models !== null;
  armRef.current = arm;
  useEffect(() => { if (pending) armed.current = pending.key; }, [pending]);
  useEffect(() => {
    if (!ready || armed.current === request || !thingToFindV1(words)) return undefined;
    let over = false;
    void hasFinderByName().then(finds => { if (!finds || over) return; armed.current = request; armRef.current?.(); });
    return () => { over = true; };
  }, [ready, request, words]);
  return pending && !pending.pointTarget && !isEngineAskAreaRequest(pending.key) && models ? <Suspense fallback={null}><AskNamedArea key={pending.key} pending={pending} /></Suspense> : null;
}

/** The question's seat under the draft. */
export function AskTapSeat({ tap }: { readonly tap: AskTap | null }) {
  return tap?.wish ? <Suspense fallback={null}><AskTapQuestion key={tap.wish.wording} tap={tap} wish={tap.wish} /></Suspense> : null;
}
