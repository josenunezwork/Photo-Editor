import { asksBesidesHand, asksHandAgain, readHandRepair, readHandWork } from '@/lib/automation/agent/creativePartner/hand/handWords';
import type { HandStage } from '@/lib/automation/agent/creativePartner/hand/handWish';
import { creativeAssignmentFollowUpV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import type { CreativePartnerProviderV1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import { isAskKeepConfirmation } from '@/lib/automation/agent/creativePartner/steeringPhrases';
import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import type { HandRect } from '@/lib/hand/shape';
import { fillModelYes } from '@/lib/segmentation/fillModelChoice';
import { takeBackCanvasDraft, type CanvasDraftRestore } from '@/lib/shell/canvasDraftUndo';
import type { Command } from '@/state/history';
import type { AskHandParked, AskHandSession, AskHandStrokes } from '@/ui/canvas/agent/askHandSession';
import { ASK_ENGINE_TURN_COPY } from './askEngineTurnCopy';
import { ASK_HAND_COPY as COPY, type AskHandEnding } from './askHandCopy';
import type { AskMessage } from './askPresentationTypes';

/** One line on the card: what was done, how strong it shows (0 to 100), and whether it shows at all. A `whole` one has no strength in between. */
export interface AskHandRow { readonly say: string; readonly strokes: readonly number[]; readonly whole: boolean; readonly amount: number; readonly on: boolean; readonly places: readonly HandRect[] }

interface AskHandTurnWords { readonly id: string; readonly words: string }

/** State of the one-time fill-model download offer under Ask's strokes, or null when not needed or dismissed. */
export type AskHandFillModel =
  | { readonly stage: 'ask' | 'failed' | 'offline' }
  | { readonly stage: 'downloading'; readonly progress: { readonly loaded: number; readonly total: number } | null };

export interface AskHandView {
  /** The turn of the thread that the hand answers; null while it has nothing to say. */
  readonly turn: AskHandTurnWords | null;
  /** The card waits for Send; the wish is being worked on; the draft's lines; the draft is discarded and can come back; or how the turn ended. */
  readonly show: 'card' | 'working' | 'strokes' | 'away' | 'kept' | 'ended';
  /** What the card's press asks for, in the person's words. */
  readonly asks: string;
  readonly stage: HandStage | null;
  /** The strokes on the photo, also while a change of them is being worked on. */
  readonly rows: readonly AskHandRow[] | null;
  /** Identity of the stroke state on the photo, for canvas Undo and Redo. */
  readonly mark: object | null;
  /** The strokes before the last change can come back. */
  readonly earlier: boolean;
  /** The card asks for the same wish once more. */
  readonly again: boolean;
  /** Light was evened out, which can leave a trace. */
  readonly evened: boolean;
  /** A large heal ran without the on-device fill model; shows the app's own download question. */
  readonly fillModel: AskHandFillModel | null;
  /** The photo is shown without them for a moment. */
  readonly before: boolean;
  /** The line whose place is lit on the photo. */
  readonly lit: number | null;
  readonly provider: CreativePartnerProviderV1 | null;
  /** One plain sentence about what came of the turn, where that is not plain to see; `retry`: the same press can be tried again; `engine`: strokes are not the way, and the image engine may be. */
  readonly note: Readonly<{ line: string; retry: boolean; engine?: boolean }> | null;
  readonly kept: Readonly<{ command: Command; name: string }> | null;
}

/** What the hand borrows from Ask. */
export interface AskHandHost {
  /** Writes the person's words into the thread and answers with the turn's id. */
  readonly record: (words: string) => string;
  readonly settle: (change: (messages: readonly AskMessage[]) => readonly AskMessage[]) => void;
  readonly clearBox: () => void;
  /** A line above the thread; null takes it away. */
  readonly say: (line: string | null) => void;
  /** Whether an edit that Ask already has on this device serves the words. */
  readonly deviceServes: (words: string) => boolean;
  /** Whether these words would open the paid image engine now. */
  readonly wouldPay: (words: string) => boolean;
  /** The person marked a place, and the device lights or fills a marked place itself. */
  readonly placeMarked: () => boolean;
  /** A draft of Ask's own waits for Keep: nothing is sent before that is decided. */
  readonly draftOpen: () => boolean;
  /** Opens the image engine's own card with the words of the turn. It asks before anything is sent. */
  readonly openEngine: (words: string) => void;
  /** The strokes are in History as one step. */
  readonly onKept: (command: Command) => void;
}

/** What the hand remembers of a photo while another one is in front: in memory only, with that photo's thread. */
export interface AskHandMemory { readonly view: AskHandView; readonly turns: readonly AskHandTurnWords[]; readonly changed: AskHandTurnWords | null; readonly wish: string; readonly parked: AskHandParked | null }

const NOTHING: AskHandView = { turn: null, show: 'ended', asks: '', stage: null, rows: null, mark: null, earlier: false, again: false, evened: false, fillModel: null, before: false, lit: null, provider: null, note: null, kept: null };
const TAKES_BACK = /^(?:(?:discard|scrap|forget|cancel|ditch|remove)(?: (?:it|that|this|them|all|everything|(?:the|these|those) strokes?))?|never ?mind)$/u;
/** Words that only ask for less or more of what is there move the sliders; nothing needs to be sent for them. */
const LESS_OR_MORE: Readonly<Partial<Record<string, number>>> = { less: 0.7, 'much-less': 0.45, half: 0.5, more: 1.4, 'much-more': 2, double: 2 };

const named = (rows: readonly Pick<AskHandRow, 'say'>[]): string => (rows.length === 0 ? COPY.name : rows.length === 1 ? rows[0]!.say : COPY.more(rows[0]!.say, rows.length - 1));
const showing = (rows: readonly AskHandRow[]): readonly AskHandRow[] => rows.filter((row) => row.on && row.amount > 0);
/** Named after what shows, because only that is kept; with every line switched off, after all of them. */
export const askHandName = (rows: readonly AskHandRow[]): string => named(showing(rows).length ? showing(rows) : rows);

/** The strokes' shares as the canvas takes them, one for each stroke. */
const sharesOf = (rows: readonly AskHandRow[]): readonly number[] => {
  const shares: number[] = [];
  for (const row of rows) for (const n of row.strokes) shares[n] = row.on ? row.amount / 100 : 0;
  return Array.from({ length: shares.length }, (_, n) => shares[n] ?? 0);
};

/**
 * Ask's side of a wish done by hand: the card, the press of Send, the lines and what the person does with them. It holds
 * no pixels and sends nothing itself: the session behind it loads with the first card.
 */
export function createAskHand(hostNow: () => AskHandHost) {
  let view = NOTHING, session: AskHandSession | null = null, parked: AskHandParked | null = null, keeping = false, fillModelSettled = false;
  /* `fillModelSettled`: the download is here or was turned down, so this visit does not ask again. */
  /** The active async Send load press; cleared by stop, newTurn, discard, leave, lost, enter and undo. */
  let loading: object | null = null, entering = 0;
  /** The turns whose strokes are on the photo, or were until Discard; the one among them that made the last change; and what all of them asked for. */
  let turns: readonly AskHandTurnWords[] = [], changed: AskHandTurnWords | null = null, wish = '';
  /** Ends the waiting for the Undo of a change that took the strokes off the photo. */
  let forget = (): void => undefined;
  const listeners = new Set<() => void>();
  const now = (): AskHandView => view;
  const set = (next: Partial<AskHandView>): void => { view = { ...view, ...next }; for (const listener of [...listeners]) listener(); };
  const load = () => import('@/ui/canvas/agent/askHandSession');
  /** By its words too: the thread may be another photo's by now, and ids start anew in each. */
  const patch = (of: readonly AskHandTurnWords[], change: Partial<AskMessage>): void => hostNow().settle((messages) =>
    messages.map((message) => (of.some((turn) => turn.id === message.id && turn.words === message.text) ? { ...message, ...change } : message)));

  /** The turn came to nothing new. Strokes from before stay; without any, the photo is as it was. */
  const end = (why: AskHandEnding): void => {
    const { turn, provider, rows } = view;
    if (!turn || !provider) return;
    const said = COPY.ended(why, provider), itself = why === 'lost' || why === 'off' || why === 'stale-request' || why === 'stale-context' || why === 'not-kept';
    if (rows) {
      const nothingNew = !turns.includes(turn);
      set({ show: 'strokes', stage: null, again: false, note: { line: itself ? said : `${said} ${COPY.still}`, retry: nothingNew && why !== 'unfit' } });
      if (nothingNew) patch([turn], { reply: said, replyDrafted: false });
      return;
    }
    session?.close();
    session = null;
    const line = itself ? said : `${said} ${COPY.untouched}`;
    // Strokes that are gone with the photo they were made on: the next press asks for all that they were.
    set({ show: 'ended', stage: null, again: false, note: { line, retry: why !== 'unfit', engine: why === 'unfit' }, before: false, lit: null, ...(why === 'lost' || why === 'off' ? { asks: wish } : {}) });
    patch([turn], { reply: line, replyDrafted: false, unkept: false });
  };

  const strokesArrived = ({ rows, shares, places, mark, earlier, origin, wish: asked, evened, fillModelMissing }: AskHandStrokes): void => {
    const { turn, show } = view;
    if (!turn) return;
    wish = asked;
    const fillModel: AskHandFillModel | null = fillModelMissing && !fillModelSettled ? { stage: 'ask' } : null;
    const shown = rows.map(({ say, strokes, whole }): AskHandRow => {
      const share = Math.max(...strokes.map((n) => shares[n] ?? 1));
      return { say, strokes, whole, amount: share > 0 ? Math.round(share * 100) : 100, on: share > 0, places: strokes.flatMap((n) => places[n] ?? []) };
    });
    if (origin === 'back') {
      // A change that had words of its own and was taken back: those words are not what is on the photo.
      const took = changed;
      changed = null;
      if (took) {
        turns = turns.filter((one) => one !== took);
        patch([took], { reply: COPY.takenBack, replyDrafted: false, unkept: false });
      }
      set({ show: 'strokes', stage: null, rows: shown, mark, earlier, again: false, evened, fillModel, note: took ? { line: COPY.takenBack, retry: false } : null, lit: null, before: false });
      return;
    }
    if (origin === 'redo') {
      set({ show: 'strokes', stage: null, rows: shown, mark, earlier, again: false, evened, fillModel, note: null, lit: null, before: false });
      if (show === 'away') { patch([...turns, turn], { discarded: false }); patch(turns, { unkept: true }); }
      return;
    }
    if (view.again || origin === 'filled') changed = null; else if (view.rows && !turns.includes(turn)) changed = turn;
    set({ show: 'strokes', rows: shown, mark, earlier, again: false, evened, fillModel, note: null, lit: null, before: false });
    turns = turns.includes(turn) ? turns : [...turns, turn];
    patch([turn], { reply: `${askHandName(shown)}.`, replyDrafted: true, unkept: true });
  };

  const replaced = (): void => {
    loading = null;
    const { rows, turn, provider } = view;
    if (!rows || !turn) return;
    patch([...turns, turn], { unkept: false, discarded: true });
    changed = null;
    set({ ...NOTHING, turn, provider, show: 'away', note: { line: COPY.replaced, retry: false } });
  };

  const lost = (waiting?: AskHandParked): void => {
    loading = null;
    entering += 1;
    session = null;
    const wasThere = view.rows !== null, gone = turns, memory: AskHandMemory = { view: { ...view, before: false, lit: null }, turns, changed, wish, parked: waiting ?? null };
    turns = [];
    changed = null;
    if (!view.turn || view.show === 'kept') return;
    if (view.show === 'away') set({ show: 'ended', note: null });
    if (wasThere) { patch(gone, { unkept: false }); set({ rows: null, mark: null, earlier: false, fillModel: null }); }
    if (wasThere || view.show === 'working') end(wasThere ? waiting ? 'off' : 'lost' : 'stale-request');
    // A card that waits for Send shows the photo as it is now; the press reads it anew.
    if (!wasThere || !waiting) return;
    const { turn, rows } = view;
    void load().then((module) => {
      if (view.turn !== turn || view.rows !== rows) return;
      forget();
      forget = module.whenPhotoIsBack(waiting.photo, () => {
        if (view.turn !== turn || view.rows || view.show === 'working') return;
        patch(gone, { unkept: true });
        if (gone.includes(turn!)) patch([turn!], { reply: `${askHandName(memory.view.rows!)}.`, replyDrafted: true });
        void control.enter(memory, 'cancelled');
      });
    }).catch(() => undefined);
  };

  const open = (from: Awaited<ReturnType<typeof load>>): AskHandSession | null =>
    from.openAskHand({ name: named, presentation: COPY.canvas }, {
      onStage: (stage) => set({ stage }),
      onStrokes: strokesArrived,
      // Other words may stand in the thread by now; how the press before them ended is no answer to those.
      onEnded: (why) => { if (view.show === 'working') end(why); },
      onReplaced: replaced,
      onLost: lost,
      onParked: (waiting) => { session = null; parked = waiting.on || waiting.earlier ? waiting : null; },
    }, parked);

  /** The person's words in the thread, and the box free for the next ones. */
  const newTurn = (words: string): AskHandTurnWords => {
    loading = null;
    entering += 1;
    const host = hostNow(), { turn, show, provider } = view;
    if (turn && provider && show === 'card' && !view.again) patch([turn], { reply: COPY.ended('not-sent', provider), replyDrafted: false });
    if (view.before) void session?.before(false);
    // Discarded strokes stay discarded once something else is asked for.
    if (show === 'away') { turns = []; parked = null; }
    forget();
    session?.forgetUndone();
    session?.stop();
    session?.cancelFillModel();
    host.say(null);
    host.clearBox();
    return { id: host.record(words), words };
  };
  const ask = (words: string, provider: CreativePartnerProviderV1): void => {
    set({ turn: newTurn(words), show: 'card', asks: words, stage: null, again: false, fillModel: null, note: null, before: false, lit: null, provider, kept: null });
    // The card is read for a moment: what the press needs loads meanwhile.
    void load().catch(() => undefined);
  };

  const show = (rows: readonly AskHandRow[]): void => {
    // The person has taken over: nothing changes the strokes under their hand any more.
    session?.stop();
    set({ rows, stage: null, note: null, ...(view.before ? { before: false } : {}) });
    void session?.strengths(sharesOf(rows));
  };
  /** Less or more of what is there, in the person's words; false when the sliders do not have that. */
  const nudge = (words: string, rows: readonly AskHandRow[]): boolean => {
    const said = creativeAssignmentFollowUpV1(words), factor = said && LESS_OR_MORE[said.kind];
    if (!factor || showing(rows).some((row) => row.whole) || (factor > 1 && !showing(rows).some((row) => row.amount < 100))) return false;
    const by = said.small ? Math.sqrt(factor) : factor, turn = newTurn(words);
    turns = [...turns, turn];
    changed = turn;
    const mark = session?.mark() ?? {};
    set({ turn, show: 'strokes', mark, stage: null, earlier: true, again: false, note: null, lit: null });
    show(rows.map((row) => ({ ...row, amount: Math.min(100, Math.max(1, Math.round(row.amount * by))) })));
    patch([turn], { reply: factor > 1 ? COPY.turnedUp : COPY.turnedDown, replyDrafted: true, unkept: true });
    return true;
  };

  const restoreFor = (from: AskHandSession, token: object, wasChanged: AskHandTurnWords | null): CanvasDraftRestore => ({
    canRestore: () => (session === from ? from.canRedo(token) : 'never'),
    restore: () => {
      if (session !== from || !from.redo(token)) return false;
      if (wasChanged) {
        changed = wasChanged;
        if (!turns.includes(wasChanged)) turns = [...turns, wasChanged];
        if (view.rows) patch([wasChanged], { reply: `${askHandName(view.rows)}.`, replyDrafted: true, unkept: true });
      }
      return true;
    },
  });

  const discardNow = (remember: boolean): CanvasDraftRestore | undefined => {
    loading = null;
    const { rows, turn, provider } = view;
    if (!rows || !turn) return undefined;
    const from = session;
    const token = from?.discard(remember) ?? null;
    if (!from && parked) parked = { photo: parked.photo, on: null, earlier: parked.on };
    patch([...turns, turn], { unkept: false, discarded: true });
    changed = null;
    set({ ...NOTHING, turn, provider, show: 'away' });
    return remember && from && token ? restoreFor(from, token, null) : undefined;
  };

  const control = {
    getView: now,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },

    /** Whether the hand answers these words, for the button and the line that say where they go. */
    takes(words: string, provider: CreativePartnerProviderV1 | null): boolean {
      if (view.rows) return true;
      const work = provider ? readHandWork(words) : null, host = hostNow();
      return work !== null && (work.first && !host.placeMarked() || !host.deviceServes(words))
        || provider !== null && readHandRepair(words) && host.wouldPay(words);
    },
    /** Words typed while strokes are on the photo are about them: keep, discard, less, again, or a change. */
    hears(words: string, currentProvider?: CreativePartnerProviderV1 | null): boolean {
      const { rows } = view, provider = currentProvider ?? view.provider, host = hostNow();
      if (!rows || !provider) {
        if (view.show === 'working' || view.stage !== null) control.stop();
        return false;
      }
      if (isAskKeepConfirmation(words)) { host.clearBox(); void control.keep(); return true; }
      if (creativeAssignmentFollowUpV1(words)?.kind === 'undo') { host.clearBox(); takeBackCanvasDraft(() => control.undo(), 'ask-picture'); return true; }
      if (TAKES_BACK.test(stripConversationalEdgesV1(words))) { host.clearBox(); control.discard(); return true; }
      if (asksHandAgain(words)) { host.clearBox(); control.again(); return true; }
      if (asksBesidesHand(words) && host.deviceServes(words)) { set({ note: { line: COPY.strokesFirst, retry: false } }); return true; }
      if (!nudge(words, rows)) ask(words, provider);
      return true;
    },
    start: ask,
    /** The picture for the card, made on this device. */
    picture: async (signal: AbortSignal): Promise<string | null> =>
      (session ? session.picture(signal) : load().then((module) => module.askHandPicture(signal))).catch(() => null),
    /** The press. Nothing has left this device before it. */
    async send(): Promise<void> {
      const { turn, provider, again, asks } = view;
      if (!turn || !provider || view.show !== 'card' || hostNow().draftOpen()) return;
      const press = {};
      loading = press;
      set({ show: 'working', stage: 'looking', note: null });
      const module = await load().catch(() => null);
      // Stop, or other words, while the code was loading.
      if (loading !== press) return;
      loading = null;
      if (now().turn !== turn || now().show !== 'working') return;
      if (!module) { end('not-loaded'); return; }
      session ??= open(module);
      if (!session) { end('not-shown'); return; }
      await session.run(again ? null : asks, provider);
    },
    /** Closes the card unsent. */
    dismiss(): void {
      if (view.show !== 'card') return;
      if (view.again) set({ show: 'strokes', again: false }); else end('not-sent');
    },
    stop(): void {
      if (view.show !== 'working' && view.stage === null) return;
      if (loading) { loading = null; end('cancelled'); return; }
      if (view.show === 'strokes') set({ stage: null });
      if (!session?.stop() && view.show === 'working') end('cancelled');
    },
    setAmount(row: number, amount: number): void {
      if (view.rows) show(view.rows.map((one, i) => (i === row ? { ...one, amount: Math.min(100, Math.max(0, Math.round(amount))) } : one)));
    },
    setOn(row: number, on: boolean): void { if (view.rows) show(view.rows.map((one, i) => (i === row ? { ...one, on } : one))); },
    /** Downloads the one-time fill model after the person's click and replays the current strokes locally. */
    async downloadFillModel(): Promise<void> {
      const from = session;
      if (!view.rows || !from || !view.fillModel || view.fillModel.stage === 'downloading') return;
      fillModelYes.remember();
      set({ fillModel: { stage: 'downloading', progress: null } });
      const outcome = await from.downloadFillModel((progress) => {
        if (session === from && now().fillModel?.stage === 'downloading') set({ fillModel: { stage: 'downloading', progress } });
      }).catch(() => 'failed' as const);
      if (outcome === 'done') fillModelSettled = true;
      // Only a download that came through counts as a yes for later ones.
      else if (outcome !== 'cancelled' && !fillModelSettled) fillModelYes.withdraw();
      if (session === from && now().fillModel?.stage === 'downloading') set({ fillModel: outcome === 'offline' || outcome === 'failed' ? { stage: outcome } : null });
    },
    /** Not Now or Cancel on the fill-model download question: withdraws yes, stops any download, leaves strokes as they are. */
    dismissFillModel(): void {
      if (!view.fillModel) return;
      fillModelYes.withdraw();
      fillModelSettled = true;
      session?.cancelFillModel();
      set({ fillModel: null });
    },
    /** The same wish once more, from these strokes: a card again, because it is another press. */
    again(): void {
      if (!view.rows || !view.turn || view.show !== 'strokes') return;
      session?.stop();
      session?.cancelFillModel();
      set({ show: 'card', asks: wish, stage: null, again: true, fillModel: null, note: null, lit: null });
    },
    /** The press that brought nothing, once more: its card again. */
    retry(): void { if (view.note?.retry) set({ show: 'card', note: null, lit: null }); },
    /** Strokes are not the way: the words of this turn go on to the image engine, and the turn is its own from now on. */
    toEngine(): void {
      const { turn, asks, note } = view;
      if (!turn || !note?.engine) return;
      patch([turn], { reply: ASK_ENGINE_TURN_COPY.line.engine, engine: { on: 'engine', routed: true } });
      set(NOTHING);
      hostNow().openEngine(asks);
    },
    /** Back to the strokes before the last change; the first ones go altogether. Returns how Redo brings them back. */
    undo(): CanvasDraftRestore | undefined {
      const { rows, turn, provider, show: current, again } = view;
      if (!rows) return undefined;
      loading = null;
      if (current === 'card' && turn && provider && !again) patch([turn], { reply: COPY.ended('not-sent', provider), replyDrafted: false });
      else if (current === 'working') {
        session?.stop();
        if (turn && provider && !turns.includes(turn)) patch([turn], { reply: COPY.ended('cancelled', provider), replyDrafted: false });
      }
      if (view.earlier && session) {
        const from = session, wasChanged = changed;
        const token = from.undo();
        if (token) return restoreFor(from, token, wasChanged);
      }
      return discardNow(true);
    },
    light(row: number | null): void { if (view.lit !== row) set({ lit: row }); },
    before(on: boolean): void { if (view.rows && view.before !== on) { set({ before: on }); void session?.before(on); } },
    async keep(): Promise<void> {
      const { rows } = view, from = session;
      if (!rows || !from || keeping || view.before || !showing(rows).length) return;
      keeping = true;
      const command = await from.keep().catch(() => null);
      keeping = false;
      if (session !== from) return;
      if (!command) { end('not-kept'); return; }
      const name = askHandName(rows), all = `${named(rows)}.`, of = turns;
      session = null;
      // The thread, too, tells only what was kept.
      hostNow().settle((messages) => messages.map((message) => (message.reply === all && of.some((turn) => turn.id === message.id) ? { ...message, reply: `${name}.` } : message)));
      hostNow().onKept(command);
      turns = [];
      set({ show: 'kept', stage: null, rows: null, mark: null, earlier: false, again: false, fillModel: null, before: false, lit: null, note: null, kept: { command, name } });
    },
    discard(): void { discardNow(false); },
    /** Discard was a slip: the same strokes again, for as long as nothing else was asked for. */
    async bringBack(): Promise<void> {
      if (view.show !== 'away') return;
      if (session) { session.bringBack(); return; }
      if (!parked?.earlier) return;
      const waiting = parked, turn = view.turn, entry = ++entering;
      const module = await load().catch(() => null);
      if (entering !== entry || view.show !== 'away' || view.turn !== turn || parked !== waiting) return;
      session = module && open(module);
      parked = null;
      if (session) session.bringBack(); else lost();
    },
    /** Another photo comes to the front, or Ask goes: nothing of the draft stays on the canvas. The answer brings it back. */
    leave(): AskHandMemory | null {
      loading = null;
      entering += 1;
      session?.cancelFillModel();
      session?.park();
      const fillModel = view.fillModel?.stage === 'downloading' ? { stage: 'ask' as const } : view.fillModel;
      const memory = view.turn && { view: { ...view, fillModel, before: false, lit: null }, turns, changed, wish, parked };
      forget();
      session = null; parked = null; turns = []; changed = null; view = NOTHING;
      return memory;
    },
    /** This photo is in front again, or is again what it was. Its strokes come back as they were; a wish that was being worked on has stopped. */
    async enter(memory: AskHandMemory, stopped: AskHandEnding = 'left'): Promise<void> {
      loading = null;
      const entry = ++entering;
      forget();
      ({ turns, changed, wish, parked } = memory);
      const working = memory.view.show === 'working', { rows } = memory.view;
      set({ ...memory.view, stage: null });
      if (working) end(stopped);
      if (!parked) { if (rows) lost(); return; }
      const module = await load().catch(() => null);
      if (entering !== entry || !parked) return;
      const hasStrokes = parked.on !== null;
      session = module && open(module);
      parked = null;
      if (!session) { if (hasStrokes) lost(); return; }
      if (hasStrokes) await session.back();
    },
  };
  return control;
}
export type AskHandControl = ReturnType<typeof createAskHand>;
