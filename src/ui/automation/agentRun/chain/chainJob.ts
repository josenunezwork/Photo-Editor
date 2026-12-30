/** One job in steps, from the card to Keep: what leaves the Mac and when, what is stored, and what the card shows. The document is not touched here. */
import { create } from 'zustand';

import { CHAIN_LIMITS, runChain, type ChainEnd } from '@/lib/automation/askChain/conductor';
import { looksAs } from '@/lib/automation/askChain/layers';
import { remembered } from '@/lib/automation/askChain/memory';
import { flat, printOf, scaled } from '@/lib/automation/askChain/picture';
import type { ChainPorts, Picture, Pixels, State } from '@/lib/automation/askChain/types';
import type { AskLiveEvent } from '@/lib/automation/askLive/askLiveEvents';
import { isRecord } from '@/lib/guards';
import type { Document } from '@/model/Document';
import { createId } from '@/model/Layer';
import type { Command } from '@/state/history';

import { CHAIN_COPY as COPY, stepWords } from './chainCopy';
import { liveEnd, liveOf } from './chainLive';
import { forgetJob, rememberAnswers, saveJob, type ChainRecord } from './chainMemory';

export interface OpenPhoto { readonly document: Document; readonly pixels: Pixels }
/** What the app lends a job. Nothing of it is asked before Send, and only `ports` leads out of the Mac. */
export interface ChainTools {
  readonly readOpenPhoto: (documentId: string, signal: AbortSignal) => Promise<OpenPhoto | null>;
  readonly readDocument: (document: Document, signal: AbortSignal) => Promise<Pixels | null>;
  readonly appPorts: (canPaint: boolean) => ChainPorts;
}

export interface ChainStep { readonly number: number; readonly words: string; /** Small, when the step changed the picture. */ readonly picture: Pixels | null }
export interface ChainView {
  readonly show: 'card' | 'working' | 'ended' | 'kept';
  /** It was sent before a reload: the card offers to go on. */
  readonly isUnderWay: boolean;
  readonly steps: readonly ChainStep[];
  /** All that happened since Send, for whoever shows Ask at work. */
  readonly live: readonly AskLiveEvent[];
  /** Of the whole job. */
  readonly usd: number;
  readonly began: number;
  readonly photo: OpenPhoto | null;
  readonly end: ChainEnd | null;
  readonly trouble: string | null;
  readonly kept: Command | null;
}

const THUMB = 96;
const small = (picture: Picture): Pixels => scaled(flat(picture), THUMB);
/** A part that does not listen to Stop does not hold it up. */
const orStopped = <T>(work: Promise<T>, signal: AbortSignal): Promise<T> => Promise.race([work, new Promise<never>((_, reject) => {
  const stop = (): void => { reject(signal.reason as Error); };
  if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
})]);

export type ChainJob = ReturnType<typeof createChainJob>;
export interface ChainJobStart { readonly document: Document; readonly words: string; readonly canPaint: boolean; readonly stored?: ChainRecord }

/** `onGone`: the job is dropped, and nothing of it is left. */
export function createChainJob({ canPaint, document: { height, id: documentId, name, width }, stored, words }: ChainJobStart, tools: () => Promise<ChainTools>, onGone: () => void) {
  let record: ChainRecord = stored ?? { id: createId('ask-steps'), photo: { name, width, height }, print: null, words, wish: words, isSent: false, spent: { usd: 0, paints: 0 }, at: Date.now() };
  let answers = rememberAnswers(record.id), stop = new AbortController(), round = { usd: 0, paints: 0 }, isOver = false;
  const useView = create<ChainView>(() => ({ show: 'card', isUnderWay: record.isSent, steps: [], live: [], usd: 0, began: 0, photo: null, end: null, trouble: null, kept: null }));
  const set = useView.setState, view = useView.getState;
  if (!stored) void saveJob(record);

  /** The app's ports with every answer remembered, every cent counted in `sum`, also of what comes after Stop, and Stop heard at once. */
  function counted(ports: ChainPorts, sum: typeof round): ChainPorts {
    const count = (usd: number): void => { sum.usd += usd; if (sum === round && !isOver) set({ usd: record.spent.usd + sum.usd }); };
    const ask = remembered(ports.ask, answers), { paint } = ports;
    return {
      ask: async (one, given) => { const answer = await ask(one, given); count(answer.usd); return answer; },
      cutout: (photo, given) => orStopped(ports.cutout(photo, given), given),
      fill: (photo, roles, given) => orStopped(ports.fill(photo, roles, given), given),
      ...(ports.program ? { program: (one, given) => orStopped(ports.program!(one, given), given) } : {}),
      ...(paint ? { paint: async (one, given) => {
        sum.paints += 1;
        try { const made = await orStopped(paint(one, given), given); count(made.usd); return made; } catch (error) { if (isRecord(error) && typeof error.usd === 'number') count(error.usd); throw error; }
      } } : {}),
    };
  }

  /** From the start of this round: what was answered before comes from memory, so it goes on where it was. */
  async function run(photo: OpenPhoto): Promise<void> {
    const mine = stop = new AbortController(), { signal } = mine, { spent, wish } = record, saved: State[] = [];
    round = { usd: 0, paints: 0 };
    set({ show: 'working', photo, steps: [], live: [{ kind: 'started', who: COPY.live.who }], usd: spent.usd, began: Date.now(), end: null, trouble: null, isUnderWay: false });
    let end: ChainEnd;
    try {
      const { appPorts } = await tools();
      end = await runChain({ wish, pictures: [{ name: 'photo', pixels: photo.pixels }], texts: new Map() }, counted(appPorts(canPaint), round), {
        note: () => Promise.resolve(),
        save: (state) => { saved.push(state); return Promise.resolve(); },
      }, {
        signal, limits: { ...CHAIN_LIMITS, usd: CHAIN_LIMITS.usd - spent.usd, paints: CHAIN_LIMITS.paints - spent.paints },
        onEvent: (event) => {
          if (mine !== stop || signal.aborted) return;
          set({ live: [...view().live, ...liveOf(event, photo.pixels)] });
          if (event.kind !== 'made') return;
          const { state } = event, said = stepWords(state), picture = state.shows === null ? undefined : state.pictures.get(state.shows);
          if (said) set({ steps: [...view().steps, { number: state.number, words: said, picture: picture ? small(picture) : null }] });
        },
      });
    } catch {
      const last = saved.filter(({ shows }) => shows !== null).at(-1);
      end = { did: signal.aborted ? 'stopped' : 'paused', say: COPY.broke, picture: last?.pictures.get(last.shows!) ?? null, wrong: ['Nobody has looked at it yet.'], states: [], usd: round.usd, refusals: {} };
    }
    if (isOver || mine !== stop) return;
    // The states hold every picture in full size; what is shown and kept is only the last.
    set({ show: 'ended', end: { ...end, states: [] }, live: [...view().live, liveEnd(end)] });
    if (!end.picture && (end.did === 'stop' || end.did === 'limit')) void forgetJob(record.id);
  }

  return {
    words, canPaint, useView,

    /** The person's press: only from here on anything leaves the Mac. */
    async send(): Promise<void> {
      if (view().show !== 'card' || isOver) return;
      const mine = stop = new AbortController(), wasSent = record.isSent;
      set({ show: 'working', steps: [], began: Date.now(), trouble: null });
      const photo = await tools().then(({ readOpenPhoto }) => readOpenPhoto(documentId, mine.signal)).catch(() => null);
      if (isOver) return;
      if (mine.signal.aborted || !photo) { set({ show: 'card', trouble: mine.signal.aborted ? null : COPY.unread }); return; }
      const print = printOf(photo.pixels.data);
      if (record.isSent && record.print !== print) {
        // The answers were about other pixels, so all would be asked and paid anew: that needs a press that knows it.
        void forgetJob(record.id);
        record = { ...record, id: createId('ask-steps'), print: null, wish: words, isSent: false, spent: { usd: 0, paints: 0 }, at: Date.now() };
        answers = rememberAnswers(record.id);
        void saveJob(record);
        set({ show: 'card', isUnderWay: false, trouble: COPY.otherPhoto });
        return;
      }
      record = { ...record, print, isSent: true, at: Date.now() };
      await saveJob(record);
      if (isOver) return;
      if (mine.signal.aborted) {
        record = { ...record, isSent: wasSent };
        void saveJob(record);
        set({ show: 'card' });
        return;
      }
      await run(photo);
    },

    stop: (): void => { stop.abort(); },
    /** After Stop, or when no answer came. */
    async goOn(): Promise<void> {
      const { end, photo, show } = view();
      if (show === 'ended' && photo && (end?.did === 'stopped' || end?.did === 'paused')) await run(photo);
    },
    /** The answer goes into the sentence; what the job may cost in all stays the same. */
    async answer(said: string): Promise<void> {
      const { end, photo, show } = view(), plain = said.trim();
      if (show !== 'ended' || !photo || end?.did !== 'ask' || !plain) return;
      const { spent } = record;
      record = { ...record, wish: `${record.wish}\n(You asked: ${end.say} The person answered: ${plain})`, spent: { usd: spent.usd + round.usd, paints: spent.paints + round.paints }, at: Date.now() };
      set({ show: 'working', steps: [], end: null });
      await saveJob(record);
      if (!isOver) await run(photo);
    },
    /** Whether the canvas shows what was judged; null when nobody can say. */
    async isAsJudged(document: Document, signal: AbortSignal): Promise<boolean | null> {
      const picture = view().end?.picture, shown = picture ? await tools().then(({ readDocument }) => readDocument(document, signal)).catch(() => null) : null;
      return picture && shown ? looksAs(picture, shown).ok : null;
    },
    noteKept(command: Command | null): void {
      isOver = true;
      void forgetJob(record.id);
      set({ show: 'kept', kept: command, end: null, photo: null, steps: [] });
    },
    drop(): void {
      isOver = true;
      stop.abort();
      void forgetJob(record.id);
      onGone();
    },
    /** Its photo was closed: nothing goes on, and what is stored waits until the photo is opened again. */
    leave(): void { isOver = true; stop.abort(); onGone(); },
    isFor: (id: string): boolean => record.id === id,
  };
}
