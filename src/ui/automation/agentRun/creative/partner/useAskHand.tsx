import { Suspense, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';

import type { CreativePartnerProviderV1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import { agentBrowserProviderTurnAvailable } from '@/lib/automation/provider/agentBrowserProviderTurn';
import { askKeyAction, askKeyEndsBefore } from '@/lib/shell/askKeys';
import { noteCanvasDraft, redoCanvasDraft, refreshCanvasDraftLabels, registerCanvasDraftUndo, undoCanvasDraft } from '@/lib/shell/canvasDraftUndo';
import { documentHistoryShortcut } from '@/lib/shell/shortcutBoundaries';
import { useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { askHandName, createAskHand, type AskHandHost, type AskHandMemory } from './askHandControl';
import { ASK_HAND_COPY as COPY } from './askHandCopy';
import { createAskNumbers } from './askNumbersControl';
import { ASK_NUMBERS_COPY } from './askNumbersCopy';
import type { AskMessage } from './askPresentationTypes';
import { nextAskMessageId, settleAskMessages } from './askSessionMessages';
import { askTurnKey } from './askTurnFate';
import { recordAskKeepCommand, rememberAskKeepReceipt } from './host/askDocumentConversations';

const AskHandTurn = retryableSurface(async () => ({ default: (await import('./AskHandTurn')).AskHandTurn }), 'Ask by hand', 'inline');
const AskHandOnPhoto = retryableSurface(async () => ({ default: (await import('./AskHandTurn')).AskHandOnPhoto }), 'Strokes on the photo', 'inline');
const AskNumbersTurn = retryableSurface(async () => ({ default: (await import('./AskNumbers')).AskNumbersTurn }), 'Numbered places', 'inline');
const AskNumbersOnPhoto = retryableSurface(async () => ({ default: (await import('./AskNumbers')).AskNumbersOnPhoto }), 'Numbers on the photo', 'inline');

/** The canvas has drawn the kept photo before Ask reads it again. */
const TAKE_UP_AFTER_MS = 250;
const UNDO_OWNER = 'ask-picture';
/** The steps in History that the hand made: their Keep, Undo and Redo are no news to the person, so Ask goes on by itself. */
const handSteps = new WeakSet<Command>();

/** The service that would do the wish: the one chosen in Ask when its key is here, else the one whose key is; undefined until that is known. */
function useHandProvider(session: CreativePartnerCanvasSessionV1 | null, writing: boolean): CreativePartnerProviderV1 | null | undefined {
  const [stored, setStored] = useState<readonly CreativePartnerProviderV1[] | null>(() => (agentBrowserProviderTurnAvailable() ? null : []));
  useEffect(() => {
    if (!agentBrowserProviderTurnAvailable()) return undefined;
    let here = true;
    void import('@/lib/automation/provider/creativePartnerBrowserTurn').then((door) => door.creativePartnerKeyedProvidersV1())
      .then((providers) => { if (here) setStored(providers); }).catch(() => { if (here) setStored((last) => last ?? []); });
    return () => { here = false; };
  }, [session, writing]);
  const chosen = session?.provider.getView().provider;
  return stored ? stored.find((one) => one === chosen) ?? stored[0] ?? null : undefined;
}

export interface AskHandBinding {
  readonly session: CreativePartnerCanvasSessionV1 | null;
  /** The photo's own record in Ask, where the hand's part waits while another photo is in front. */
  readonly photo: { hand?: AskHandMemory | null };
  /** One open photo is what Ask works on now. */
  readonly onePhoto: boolean;
  readonly messages: readonly AskMessage[];
  readonly setMessages: AskHandHost['settle'];
  readonly record: (words: string, id: string) => void;
  /** Whether the box holds words: a key that was added meanwhile is found then. */
  readonly writing: boolean;
  /** Ask's own view of the photo is behind the photo. */
  readonly changed: boolean;
  readonly takeUpPhoto: () => void;
  readonly host: Omit<AskHandHost, 'record' | 'settle' | 'onKept'>;
}

/** Ask works by hand (`draft-hand-ask`): the few things the host needs to seat it in the thread and over the photo. */
export function useAskHand({ session, photo, onePhoto, messages, setMessages, record, writing, changed, takeUpPhoto, host }: AskHandBinding) {
  const stored = useHandProvider(session, writing), provider = onePhoto ? stored ?? null : null, latest = [...messages].reverse().find((message) => message.role === 'user');
  const hostRef = useRef<AskHandHost>(null!);
  hostRef.current = {
    ...host, settle: setMessages,
    record: (words) => { const id = nextAskMessageId(messages); record(words, id); return id; },
    onKept: (command) => {
      handSteps.add(command);
      recordAskKeepCommand(command);
      rememberAskKeepReceipt(command, { restorable: null, requests: [], turns: messages.filter((message) => message.unkept).map(askTurnKey) });
      setMessages((current) => settleAskMessages(current, 'keep'));
    },
  };
  const [hand] = useState(() => createAskHand(() => hostRef.current)), view = useSyncExternalStore(hand.subscribe, hand.getView);
  // The free way comes first, with a key and without one: a person clicks the place that the app found (`askNumbersControl.ts`).
  const [numbers] = useState(() => createAskNumbers(() => ({ ...hostRef.current, 
    onStep: (command, turn) => {
      handSteps.add(command);
      recordAskKeepCommand(command);
      rememberAskKeepReceipt(command, { restorable: null, requests: [], turns: [askTurnKey({ id: turn.id, text: turn.words })] });
    },
   }))), found = useSyncExternalStore(numbers.subscribe, numbers.getView);
  useEffect(() => numbers.leave, [numbers, photo, onePhoto]);
  const numbered = (words: string): boolean => onePhoto && !view.rows && numbers.takes(words);
  useEffect(() => {
    if (photo.hand) void hand.enter(photo.hand);
    return () => { photo.hand = hand.leave(); };
  }, [hand, photo]);

  // Its own Keep, and that Keep's Undo and Redo, are no news: Ask reads the photo again and goes on.
  const history = useEditorStore((state) => state.history);
  useEffect(() => {
    if (!changed || ![history.undoStack.at(-1), history.redoStack.at(-1)].some((command) => command !== undefined && handSteps.has(command))) return undefined;
    const timer = window.setTimeout(takeUpPhoto, TAKE_UP_AFTER_MS);
    return () => window.clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `takeUpPhoto` reads live refs; the photo and its history decide when.
  }, [changed, history]);

  // The strokes are the newest thing on the photo: Undo takes them back, and not the edit they were made from.
  const onPhoto = view.rows !== null;
  useEffect(() => {
    const read = () => { const { rows, mark } = hand.getView(); return rows && mark ? { kind: UNDO_OWNER, label: askHandName(rows), mark } : null; };
    return registerCanvasDraftUndo({ read, stepBack: () => hand.undo() }, UNDO_OWNER);
  }, [hand]);
  useEffect(() => {
    const { rows, mark } = hand.getView();
    noteCanvasDraft(rows && mark ? { kind: UNDO_OWNER, label: askHandName(rows), mark } : null, UNDO_OWNER);
  }, [hand, onPhoto, view.mark]);
  useEffect(() => { refreshCanvasDraftLabels(); }, [view.rows, view.show]);

  // Before, held by its key, ends with that key or with the window's focus, wherever the focus went.
  const beforeByKey = useRef(false);
  useEffect(() => {
    if (!view.before || !beforeByKey.current) return undefined;
    const release = (event: Event): void => {
      if (event instanceof globalThis.KeyboardEvent && !askKeyEndsBefore(event.key)) return;
      beforeByKey.current = false;
      hand.before(false);
    };
    window.addEventListener('keyup', release, true);
    window.addEventListener('blur', release);
    return () => { window.removeEventListener('keyup', release, true); window.removeEventListener('blur', release); };
  }, [hand, view.before]);

  const mine = view.turn !== null && view.turn.id === latest?.id && view.turn.words === latest.text, working = mine && view.show === 'working', card = mine && view.show === 'card', away = mine && view.show === 'away';
  const underWay = view.show === 'working' || view.stage !== null;
  // Another turn took the thread while the hand was still running: stop it so no further request leaves.
  useEffect(() => {
    if (underWay && !mine) hand.stop();
  }, [hand, mine, underWay]);
  // Ask's review keys (askKeys.ts) while the strokes, or the card, are what is reviewed: from the column and from the bar.
  const onKeyDownCapture = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.defaultPrevented || (!onPhoto && !card && !away)) return;
    const { target, key, metaKey, ctrlKey, altKey } = event, empty = !(target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement && target.type === 'text') || target.value === '';
    if (!empty) return;
    const historyKey = documentHistoryShortcut(event.nativeEvent);
    if (historyKey === 'undo' && onPhoto) { undoCanvasDraft(); event.preventDefault(); event.stopPropagation(); return; }
    if (historyKey === 'redo' && (onPhoto || away) && redoCanvasDraft()) { event.preventDefault(); event.stopPropagation(); return; }
    if (!onPhoto && !card) return;
    const action = askKeyAction({ key, metaKey, ctrlKey, altKey, target, isComposing: event.nativeEvent.isComposing, keyCode: event.nativeEvent.keyCode }, event.currentTarget);
    if (action === 'keep' && onPhoto) { if (!event.repeat) void hand.keep(); }
    else if (action === 'before' && onPhoto) { if (!event.repeat) { beforeByKey.current = true; hand.before(true); } }
    // While something is under way, Escape stops: Ask's Stop when working, or `hand.stop()` while checking strokes.
    else if (working || (action !== 'discard' && action !== 'leave-field')) return;
    else if (card) hand.dismiss();
    else if (view.fillModel?.stage === 'downloading') { if (!event.repeat) hand.dismissFillModel(); }
    else if (view.stage !== null) { if (!event.repeat) hand.stop(); }
    else if (action === 'leave-field') document.querySelector<HTMLElement>('[data-ask-draft-bar="true"]')?.focus({ preventScroll: true });
    else if (!event.repeat) hand.discard();
    event.preventDefault();
    event.stopPropagation();
  };
  // The search asked for a settled draft first: once this photo's draft is kept or discarded, it goes on.
  const waitsOn = useRef<AskHandBinding['photo'] | null>(null), draftOpen = host.draftOpen(), asksForDraft = found.note === ASK_NUMBERS_COPY.draftFirst;
  useEffect(() => {
    if (!asksForDraft || !session) { waitsOn.current = null; return; }
    if (draftOpen) { waitsOn.current = photo; return; }
    const goesOn = waitsOn.current === photo && found.turn?.id === latest?.id && !changed;
    if (!changed) waitsOn.current = null;
    if (goesOn) numbers.retry();
  }, [asksForDraft, changed, draftOpen, found.turn, latest?.id, numbers, photo, session]);
  const pointing = !mine && found.turn !== null && found.turn.id === latest?.id && found.turn.words === latest.text, looking = pointing && found.show === 'looking';
  const reply: ReactNode = pointing && !looking ? <Suspense fallback={null}><AskNumbersTurn numbers={numbers} view={found} onModel={provider ? () => { numbers.close(); hand.start(found.turn!.words, provider); } : undefined} /></Suspense> : mine && !working && (view.show !== 'ended' && view.show !== 'away' || view.note !== null) ? <Suspense fallback={null}><AskHandTurn hand={hand} view={view} waits={host.draftOpen()} /></Suspense> : null;
  return {
    /** Whether a service key is loaded or strokes are active, so memoized routes recompute when keys arrive. */
    ready: provider !== null || onPhoto,
    /** Whether Send leads to the hand for these words. */
    takes: (words: string): boolean => numbered(words) || hand.takes(words, provider),
    /** Words about the strokes on the photo, or a new wish for the hand; false leaves them to the rest of Ask. */
    hears: (words: string): boolean => numbers.hears(words) || hand.hears(words, provider),
    start: (words: string): void => { if (numbered(words)) numbers.start(words); else if (provider) hand.start(words, provider); },
    /** The turn stands under the person's words, so Ask's own line, offers and refusals from before step aside. */
    turn: pointing ? { reply, strokes: found.show === 'open', undoes: true } : mine ? { reply, strokes: onPhoto, undoes: onPhoto || view.show === 'kept' } : null,
    /** Discard was a slip: Ask's own Bring Back, on the discarded turn. */
    discarded: mine && view.show === 'away' ? { onBringBack: () => { void hand.bringBack(); } } : null,
    running: working ? { id: view.turn!.id, text: view.turn!.words, line: COPY.working[view.stage ?? 'looking'], onStop: hand.stop }
      : looking ? { id: found.turn!.id, text: found.turn!.words, line: ASK_NUMBERS_COPY.fault[found.what].looking, onStop: numbers.close } : null,
    onPhoto: onPhoto ? <Suspense fallback={null}><AskHandOnPhoto hand={hand} view={view} /></Suspense>
      : found.show === 'open' ? <Suspense fallback={null}><AskNumbersOnPhoto numbers={numbers} view={found} /></Suspense> : null,
    onKeyDownCapture,
  };
}
