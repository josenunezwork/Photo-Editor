import { asksBesidesHand, asksHandAgain, readHandWork } from '@/lib/automation/agent/creativePartner/hand/handWords';
import type { HandStage } from '@/lib/automation/agent/creativePartner/hand/handWish';
import { creativeAssignmentFollowUpV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import type { CreativePartnerProviderV1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import { isAskKeepConfirmation } from '@/lib/automation/agent/creativePartner/steeringPhrases';
import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import type { HandRect } from '@/lib/hand/shape';
import type { Command } from '@/state/history';
import type { AskHandSession, AskHandStrokes } from '@/ui/canvas/agent/askHandSession';
import { ASK_HAND_COPY as COPY, type AskHandEnding } from './askHandCopy';
import type { AskMessage } from './askPresentationTypes';

/** One line on the card: what was done, how strong it shows (0 to 100), and whether it shows at all. */
export interface AskHandRow { readonly say: string; readonly strokes: readonly number[]; readonly amount: number; readonly on: boolean; readonly places: readonly HandRect[] }

interface AskHandTurnWords { readonly id: string; readonly words: string }

export interface AskHandView {
  /** The turn of the thread that the hand answers; null while it has nothing to say. */
  readonly turn: AskHandTurnWords | null;
  /** The card waits for Send; the wish is being worked on; the draft's lines; or how the turn ended. */
  readonly show: 'card' | 'working' | 'strokes' | 'kept' | 'ended';
  readonly stage: HandStage | null;
  /** The strokes on the photo, also while a change of them is being worked on. */
  readonly rows: readonly AskHandRow[] | null;
  /** The strokes before the last change can come back. */
  readonly earlier: boolean;
  /** The card asks for the same wish once more. */
  readonly again: boolean;
  /** The photo is shown without them for a moment. */
  readonly before: boolean;
  /** The line whose place is lit on the photo. */
  readonly lit: number | null;
  readonly provider: CreativePartnerProviderV1 | null;
  /** One plain sentence about what came of the turn, where that is not plain to see. */
  readonly note: string | null;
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
  /** The person marked a place, and the device lights or fills a marked place itself. */
  readonly placeMarked: () => boolean;
  /** A draft of Ask's own waits for Keep. */
  readonly draftOpen: () => boolean;
  /** The strokes are in History as one step. */
  readonly onKept: (command: Command) => void;
}

const NOTHING: AskHandView = { turn: null, show: 'ended', stage: null, rows: null, earlier: false, again: false, before: false, lit: null, provider: null, note: null, kept: null };
const TAKES_BACK = /^(?:(?:discard|scrap|forget|cancel|ditch|remove)(?: (?:it|that|this|them|all|everything|(?:the|these|those) strokes?))?|never ?mind)$/u;
/** Words that only ask for less or more of what is there move the sliders; nothing needs to be sent for them. */
const LESS_OR_MORE: Readonly<Partial<Record<string, number>>> = { less: 0.7, 'much-less': 0.45, half: 0.5, more: 1.4, 'much-more': 2, double: 2 };

export const askHandName = (rows: readonly Pick<AskHandRow, 'say'>[]): string =>
  (rows.length === 0 ? COPY.name : rows.length === 1 ? rows[0]!.say : COPY.more(rows[0]!.say, rows.length - 1));
const showing = (rows: readonly AskHandRow[]): readonly AskHandRow[] => rows.filter((row) => row.on && row.amount > 0);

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
  let view = NOTHING, session: AskHandSession | null = null, keeping = false;
  /** The turns whose strokes are on the photo. */
  let turns: readonly AskHandTurnWords[] = [];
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
    const said = COPY.ended(why, provider), itself = why === 'lost' || why === 'stale-request' || why === 'stale-context' || why === 'unfit' || why === 'not-kept';
    if (rows) {
      set({ show: 'strokes', stage: null, again: false, note: itself ? said : `${said} ${COPY.still}` });
      if (!turns.includes(turn)) patch([turn], { reply: said, replyDrafted: false });
      return;
    }
    session?.close();
    session = null;
    const note = itself ? said : `${said} ${COPY.untouched}`;
    set({ show: 'ended', stage: null, again: false, note, before: false, lit: null });
    patch([turn], { reply: note, replyDrafted: false, unkept: false });
  };

  const strokesArrived = ({ rows, shares, places, earlier }: AskHandStrokes): void => {
    const { turn } = view;
    if (!turn) return;
    const shown = rows.map(({ say, strokes }): AskHandRow => {
      const share = Math.max(...strokes.map((n) => shares[n] ?? 1));
      return { say, strokes, amount: share > 0 ? Math.round(share * 100) : 100, on: share > 0, places: strokes.flatMap((n) => places[n] ?? []) };
    });
    if (!turns.includes(turn)) turns = [...turns, turn];
    set({ show: 'strokes', rows: shown, earlier, again: false, note: null, lit: null, before: false });
    patch([turn], { reply: `${askHandName(shown)}.`, replyDrafted: true, unkept: true });
  };

  const lost = (): void => {
    session = null;
    const wasThere = view.rows !== null, gone = turns;
    turns = [];
    if (!view.turn || view.show === 'kept') return;
    if (wasThere) { patch(gone, { unkept: false }); set({ rows: null, earlier: false }); }
    if (wasThere || view.show === 'working') end(wasThere ? 'lost' : 'stale-request');
    // A card that waits for Send shows the photo as it is now; the press reads it anew.
  };

  /** The person's words in the thread, and the box free for the next ones. */
  const newTurn = (words: string): AskHandTurnWords => {
    const host = hostNow(), { turn, show, provider } = view;
    if (turn && provider && show === 'card' && !view.again) patch([turn], { reply: COPY.ended('not-sent', provider), replyDrafted: false });
    if (view.before) void session?.before(false);
    session?.stop();
    host.say(null);
    host.clearBox();
    return { id: host.record(words), words };
  };
  const ask = (words: string, provider: CreativePartnerProviderV1): void => {
    set({ turn: newTurn(words), show: 'card', stage: null, again: false, note: null, before: false, lit: null, provider, kept: null });
    // The card is read for a moment: what the press needs loads meanwhile.
    void load().catch(() => undefined);
  };

  const show = (rows: readonly AskHandRow[]): void => {
    // The person has taken over: nothing changes the strokes under their hand any more.
    session?.stop();
    set({ rows, stage: null, ...(view.before ? { before: false } : {}) });
    void session?.strengths(sharesOf(rows));
  };
  /** Less or more of what is there, in the person's words; false when more than the sliders have is asked for. */
  const nudge = (words: string, rows: readonly AskHandRow[]): boolean => {
    const said = creativeAssignmentFollowUpV1(words), factor = said && LESS_OR_MORE[said.kind];
    if (!factor || (factor > 1 && !showing(rows).some((row) => row.amount < 100))) return false;
    const by = said.small ? Math.sqrt(factor) : factor, turn = newTurn(words);
    turns = [...turns, turn];
    set({ turn, show: 'strokes', stage: null, again: false, note: null, lit: null });
    show(rows.map((row) => ({ ...row, amount: Math.min(100, Math.max(1, Math.round(row.amount * by))) })));
    patch([turn], { reply: `${askHandName(rows)}.`, replyDrafted: true, unkept: true });
    return true;
  };

  const control = {
    getView: now,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },

    /** Whether the hand answers these words, for the button and the line that say where they go. */
    takes(words: string, provider: CreativePartnerProviderV1 | null): boolean {
      if (view.rows) return true;
      const work = provider ? readHandWork(words) : null, host = hostNow();
      return work !== null && (work.first && !host.placeMarked() || !host.deviceServes(words));
    },
    /** Words typed while strokes are on the photo are about them: keep, discard, less, again, or a change. */
    hears(words: string): boolean {
      const { rows, provider } = view, host = hostNow();
      if (!rows || !provider) return false;
      if (isAskKeepConfirmation(words)) { host.clearBox(); void control.keep(); return true; }
      if (creativeAssignmentFollowUpV1(words)?.kind === 'undo') { host.clearBox(); control.undo(); return true; }
      if (TAKES_BACK.test(stripConversationalEdgesV1(words))) { host.clearBox(); control.discard(); return true; }
      if (asksHandAgain(words)) { host.clearBox(); control.again(); return true; }
      if (asksBesidesHand(words) && host.deviceServes(words)) { host.say(COPY.strokesFirst); return true; }
      if (!nudge(words, rows)) ask(words, provider);
      return true;
    },
    start(words: string, provider: CreativePartnerProviderV1): void {
      if (hostNow().draftOpen()) { hostNow().say(COPY.draftFirst); return; }
      ask(words, provider);
    },
    /** The picture for the card, made on this device. */
    picture: async (signal: AbortSignal): Promise<string | null> =>
      (session ? session.picture(signal) : load().then((module) => module.askHandPicture(signal))).catch(() => null),
    /** The press. Nothing has left this device before it. */
    async send(): Promise<void> {
      const { turn, provider, again } = view;
      if (!turn || !provider || view.show !== 'card') return;
      set({ show: 'working', stage: 'looking', note: null });
      const module = await load().catch(() => null);
      // Stop, or other words, while the code was loading.
      if (now().turn !== turn || now().show !== 'working') return;
      if (!module) { end('not-loaded'); return; }
      session ??= module.openAskHand(provider, { name: askHandName, strokeName: (_, index) => COPY.strokeName(index), presentation: COPY.canvas }, {
        onStage: (stage) => set({ stage }),
        onStrokes: strokesArrived,
        // Other words may stand in the thread by now; how the press before them ended is no answer to those.
        onEnded: (why) => { if (view.show === 'working') end(why); },
        onLost: lost,
      });
      if (!session) { end('not-shown'); return; }
      await session.run(again ? null : turn.words);
    },
    /** Closes the card unsent. */
    dismiss(): void {
      if (view.show !== 'card') return;
      if (view.again) set({ show: 'strokes', again: false }); else end('not-sent');
    },
    stop(): void {
      if (view.show !== 'working') return;
      // Nothing is loaded or under way yet: the press is taken back here.
      if (session) session.stop(); else end('cancelled');
    },
    setAmount(row: number, amount: number): void {
      if (view.rows) show(view.rows.map((one, i) => (i === row ? { ...one, amount: Math.min(100, Math.max(0, Math.round(amount))) } : one)));
    },
    setOn(row: number, on: boolean): void { if (view.rows) show(view.rows.map((one, i) => (i === row ? { ...one, on } : one))); },
    /** The same wish once more, from these strokes: a card again, because it is another press. */
    again(): void {
      if (!view.rows || !view.turn || view.show !== 'strokes') return;
      session?.stop();
      set({ show: 'card', stage: null, again: true, note: null, lit: null });
    },
    /** Back to the strokes before the last change; the first ones go altogether. */
    undo(): void {
      if (view.earlier && view.show === 'strokes') void session?.undo(); else if (view.rows) control.discard();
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
      const name = askHandName(showing(now().rows ?? rows));
      session = null;
      hostNow().onKept(command);
      turns = [];
      set({ show: 'kept', stage: null, rows: null, earlier: false, again: false, before: false, lit: null, note: null, kept: { command, name } });
    },
    discard(): void {
      if (!view.rows) return;
      session?.close();
      session = null;
      patch(turns, { unkept: false, discarded: true });
      turns = [];
      set({ ...NOTHING, turn: view.turn, provider: view.provider });
    },
    /** Ask closed, or the page goes: nothing of the draft stays on the photo. */
    close(): void { session?.close(); session = null; turns = []; view = NOTHING; },
  };
  return control;
}
export type AskHandControl = ReturnType<typeof createAskHand>;
