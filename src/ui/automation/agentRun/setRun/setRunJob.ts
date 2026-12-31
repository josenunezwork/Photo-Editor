/**
 * One look for a set, from the card to Keep. Nothing leaves the Mac before Send. One window makes a project's set at a time, held by a
 * lock, and every answer is on the device before it is used: so neither a second window nor a stop pays for a question twice.
 */
import { create } from 'zustand';

import { keyOf } from '@/lib/automation/askChain/memory';
import type { ModelAnswer, ModelAsk } from '@/lib/automation/askChain/types';
import { runSet, SetError, type SetEnd } from '@/lib/automation/askSet/runSet';
import type { KeptCut } from '@/lib/automation/askSet/keptCuts';
import type { SetStep } from '@/lib/automation/askSet/setPorts';
import { PhotoGone, Unanswered, type SetEvent } from '@/lib/automation/askSet/types';
import { isRecord } from '@/lib/guards';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';
import { OBJECT_MODEL_NOT_ALLOWED } from '@/lib/segmentation/objectModelChoice';
import type { ProgramBoxPort } from '@/lib/automation/programBox/programBoxRun';

import { mostCentsFor, SET_RUN_COPY as COPY } from './setRunCopy';
import { setPhotos } from './setRunPhotos';
import { findSet, forgetSet, saveSet, setRunStore, type SetRow } from './setRunStore';

/** So many were made in one go; nothing but the time grows with more. */
export const MOST_PHOTOS = 300;

export interface SetTools {
  readonly boxes: readonly ProgramBoxPort[];
  readonly page: string;
  /** The one way out of the Mac. */
  readonly ask: (ask: ModelAsk, signal: AbortSignal) => Promise<Pick<ModelAnswer, 'text' | 'usd'>>;
  /** Questions the engine takes at a time. */
  readonly asks: number;
}
export interface SetPhoto { readonly name: string; readonly ref: LibraryDocumentRef }
export interface SetRunView {
  readonly show: 'card' | 'working' | 'stopped' | 'ended';
  readonly isUnderWay: boolean;
  /** The words of another set of this project that is not kept yet: Send discards it, and the card says so before. */
  readonly replaces: string | null;
  readonly step: string;
  readonly done: number;
  /** Names of the photos that are made. */
  readonly made: ReadonlySet<string>;
  readonly usd: number;
  readonly trouble: string | null;
  /** All that it may cost is spent before there was anything to show: going on would ask nothing. */
  readonly isAtLimit: boolean;
  readonly end: SetEnd | null;
}
/** `look`: every product cut out and set on one ground (askSet/runSet.ts). `once`: any other work on the photos, worked out once for all (askSet/onceForAll.ts). */
export type SetWork = 'look' | 'once';
export interface SetRunStart { readonly work: SetWork; readonly projectId: string; readonly photos: readonly SetPhoto[]; readonly leftOut: number; readonly words: string }
export type SetRunJob = ReturnType<typeof createSetRun>;

/** Asked at once near the limit, and what one answer at a desk may cost: the strongest model took up to 31 cents for one. */
const FEW_DESKS = 2, A_DESK_CENTS = 35;
const lockName = (projectId: string): string => `${scopedResourceName(PROCESS_RESOURCE_NAMES.askSetJob)}:${projectId}`;
/** The person's words of a set that was begun; empty when nobody can read them. */
const sentenceOf = ({ words }: SetRow): string => { try { const [said] = JSON.parse(words) as unknown[]; return typeof said === 'string' ? said : ''; } catch { return ''; } };
const isNoRoom = (error: unknown): boolean => isRecord(error) && error.name === 'QuotaExceededError';
/** The run and the engine say what is wrong in plain words; a fault of the code or of the browser says it in its own. */
const isForAPerson = (error: unknown): error is Error => error instanceof Error && error.message !== '' && ![TypeError, RangeError, ReferenceError, DOMException].some((kind) => error instanceof kind);
const orStopped = <T>(work: Promise<T>, signal: AbortSignal): Promise<T> => new Promise((resolve, reject) => {
  const stop = (): void => { reject(signal.reason as Error); };
  if (signal.aborted) { stop(); return; }
  signal.addEventListener('abort', stop, { once: true });
  work.then(resolve, reject).finally(() => { signal.removeEventListener('abort', stop); });
});

export function createSetRun(start: SetRunStart, tools: () => Promise<SetTools>) {
  const { photos, projectId, words, work } = start, store = setRunStore(projectId), refs = new Map(photos.map(({ name, ref }) => [name, ref])), files = setPhotos(refs, store);
  const useView = create<SetRunView>(() => ({ show: 'card', isUnderWay: false, replaces: null, step: '', done: 0, made: new Set(), usd: 0, trouble: null, isAtLimit: false, end: null })), set = useView.setState, view = useView.getState;
  /** The same words for the same photos in the same versions. */
  const what = JSON.stringify([words, photos.map(({ name, ref: { id, revisionAtAdd, source } }) => [name, id, source.kind === 'snapshot' ? source.tileDocumentId : null, revisionAtAdd ?? null])]);
  const cuts = new Map<string, KeptCut>(), held = new Map<string, string>(), pending = new Map<string, Promise<string>>(), ms: Partial<Record<SetStep, number>> = {}, gone = new AbortController();
  let stop = new AbortController(), last: Promise<unknown> = Promise.resolve(), isDropped = false, hasNoModel = false, /** Why Claude answers nothing more for now, in the engine's words. */ noAnswers: string | null = null, going = 0;
  const free: (() => void)[] = [];
  void findSet(projectId).then((row) => { if (row?.words === what) set({ isUnderWay: true, usd: Math.max(view().usd, row.usd) }); else if (row && row.usd > 0 && sentenceOf(row) !== words) set({ replaces: sentenceOf(row) }); }).catch(() => undefined);

  /** Kept with the set: a window that was closed in the middle goes on with what was paid, and with the limit on it. */
  const remember = (): Promise<void> => saveSet({ id: projectId, words: what, at: Date.now(), usd: view().usd }).catch(() => undefined);
  const paid = (usd: number): void => { set({ usd: view().usd + usd }); if (!isDropped) void remember(); };

  const withinPrice = (): void => { if (view().usd * 100 > mostCentsFor(photos.length, work) - 5) throw new SetError('limit', COPY.tooMuch); };
  /** Answers of desks that are on their way. One can cost far more than a look. */
  const atDesks = new Set<Promise<unknown>>();
  async function send(ask: ModelAsk, key: string, tool: SetTools): Promise<string> {
    if (ask.for !== 'desk') return sendNow(ask, key, tool);
    // Near the most a set may cost no more than two are asked at once: what they come to is known only afterwards.
    while (atDesks.size >= FEW_DESKS && view().usd * 100 + A_DESK_CENTS * (atDesks.size + 1) > mostCentsFor(photos.length, work)) await Promise.race(atDesks);
    const mine = sendNow(ask, key, tool), over = mine.catch(() => undefined).finally(() => { atDesks.delete(over); });
    atDesks.add(over);
    return mine;
  }
  async function sendNow(ask: ModelAsk, key: string, tool: SetTools): Promise<string> {
    if (going >= tool.asks) await new Promise<void>((next) => { free.push(next); }); else going += 1;
    try {
      gone.signal.throwIfAborted();
      // Many looks wait here at once: what those before them cost counts for them too.
      withinPrice();
      const { text, usd } = await tool.ask(ask, gone.signal);
      held.set(key, text);
      paid(usd);
      await store.putAnswer(key, text).catch(() => undefined);
      return text;
    } catch (error) { if (isRecord(error) && typeof error.usd === 'number') paid(error.usd); throw error; } finally { const next = free.shift(); if (next) next(); else going -= 1; }
  }
  /** What is asked already is heard to its end, also after Stop: it is paid, so its answer is kept for going on. */
  async function asked(ask: ModelAsk, signal: AbortSignal, tool: SetTools): Promise<string> {
    const key = await keyOf(ask), before = held.get(key) ?? await store.answer(key).catch(() => null);
    signal.throwIfAborted();
    if (before !== null) return before;
    withinPrice();
    let mine = pending.get(key);
    if (!mine) { mine = send(ask, key, tool).finally(() => { pending.delete(key); }); pending.set(key, mine); mine.catch(() => undefined); }
    return orStopped(mine, signal);
  }
  /** A photo that cannot be read costs itself alone. */
  const orGone = <T>(read: (name: string) => Promise<T>) => (name: string): Promise<T> => read(name).catch((cause: unknown) => { throw new PhotoGone(name, { cause }); });
  const timed = async <T>(step: SetStep, work: () => Promise<T>): Promise<T> => { const from = performance.now(); try { return await work(); } finally { ms[step] = (ms[step] ?? 0) + performance.now() - from; } };
  function heard(event: SetEvent): void {
    if (event.kind === 'cut') set({ step: work === 'once' ? COPY.once.reads(event.done, event.of) : COPY.steps.cut(event.done, event.of) });
    else if (event.kind === 'sorted') set({ step: work === 'once' ? COPY.once.writes : COPY.steps.sorted(event.fit) });
    else if (event.kind === 'made') set({ step: event.done === event.of ? COPY.steps.look : COPY.steps.made(event.done, event.of), done: event.done, made: new Set([...view().made, event.name]) });
    else if (event.kind === 'again') set({ step: COPY.steps.again });
  }

  async function run(signal: AbortSignal): Promise<void> {
    const row = await findSet(projectId).catch(() => null);
    // Another set of this project: the card has said that it goes. Where only a photo has changed, what is known of the others still holds.
    if (row && sentenceOf(row) !== words) await forgetSet(projectId).catch(() => undefined);
    if (row?.words === what) set({ usd: Math.max(view().usd, row.usd) });
    await remember();
    const [tool, { setPorts }, { setCutters }, { samCutFinder }] = await Promise.all([tools(), import('@/lib/automation/askSet/setPorts'), import('./setCutters'), import('@/lib/automation/cutTool/samCutFinder')]), { atOnce, close, know, mark } = await setCutters(await samCutFinder()), ports = setPorts({
      ...files, wish: words, print: async (name) => `${await files.print(name)}${mark}`, cuts, know, atOnce: { ...atOnce, asks: tool.asks }, boxes: tool.boxes, timed, ask: ({ page, pictures, words: said }, given) => asked({ for: 'steer', model: 'small', page, pictures, words: said }, given, tool),
      // Without the model no photo can be cut out: that is no fault of the photos, and nothing is asked for them.
      cutFailed: (_name, error) => { if (error instanceof Error && error.message === OBJECT_MODEL_NOT_ALLOWED) { hasNoModel = true; stop.abort(error); } },
      // Only a help: without room for it the photo is cut out again after a stop.
      keptCuts: { get: (key) => store.cut(key).catch(() => null), put: (key, one) => store.putCut(key, one).catch(() => undefined) },
      record: {
        get: async (key) => { const one = await store.run(key).catch(() => null); return one?.made && !(await store.picture(one.made.kept).catch(() => null)) ? null : one; },
        put: (key, one) => store.putRun(key, one),
      },
    });
    const job = { words, files: photos.map(({ name }) => name), lists: [] }, tellOf = (event: SetEvent): void => { if (!signal.aborted) heard(event); };
    const making = work === 'look' ? runSet(job, tool.page, ports, signal, tellOf) : (async () => {
      const [{ onceForAll }, { onceHands }] = await Promise.all([import('@/lib/automation/askSet/onceForAll'), import('./onceHands')]);
      return onceForAll(job, await onceHands({ words, projectId, signal, page: tool.page, asks: tool.asks, boxes: tool.boxes, store, ports, files: { ...files, load: orGone(files.load), print: orGone(files.print) }, ask: async (one, given) => ({ text: await asked(one, given, tool).catch((error: unknown) => {
        // One question without an answer: whoever asked there knows what to do. No answer to any question, as with a used-up plan: the set waits for the person, and what is done stays.
        if (error instanceof Unanswered) throw error.cause;
        if (!given.aborted && error instanceof Error && !(error instanceof SetError)) { noAnswers = isForAPerson(error) ? error.message : COPY.broke; stop.abort(error); }
        throw error;
      }), usd: 0, ms: 0 }) }), signal, tellOf);
    })();
    const end = await orStopped(making, signal).finally(close);
    set({ show: 'ended', end, step: '' });
  }

  return {
    ...start, useView, files,
    /** Milliseconds by step so far. */
    times: (): Readonly<Partial<Record<SetStep, number>>> => ({ ...ms }),
    /** The person's press, for Send and for going on: only from here on anything leaves the Mac. */
    async send(/** Fetches what this Mac lacks for it; in words why it cannot. */ getReady?: (onStep: (words: string) => void, signal: AbortSignal) => Promise<string | null>): Promise<void> {
      if (isDropped || (view().show !== 'card' && view().show !== 'stopped')) return;
      const { signal } = stop = new AbortController(), was = view().show;
      hasNoModel = false;
      noAnswers = null;
      set({ show: 'working', step: (work === 'once' ? COPY.once.start : COPY.steps.start), done: 0, made: new Set(), trouble: null, isAtLimit: false });
      try {
        const lacking = await getReady?.((step) => { if (!signal.aborted) set({ step }); }, signal).catch(() => (signal.aborted ? '' : COPY.broke)) ?? null;
        if (isDropped) return;
        if (lacking !== null) { set({ show: was, step: '', trouble: lacking || null }); return; }
        set({ step: (work === 'once' ? COPY.once.start : COPY.steps.start) });
        // Until the questions of the run before are answered, this very window holds the lock.
        await last;
        await (last = navigator.locks.request(lockName(projectId), { ifAvailable: true }, async (lock) => {
          if (!lock) { set({ show: was, step: '', trouble: COPY.elsewhere, isUnderWay: true }); return; }
          try { await run(signal); } catch (error) {
            const trouble = hasNoModel ? COPY.noModel : noAnswers !== null ? noAnswers : signal.aborted ? null : isNoRoom(error) ? COPY.noRoom : isForAPerson(error) ? error.message : COPY.broke;
            set({ show: 'stopped', step: '', trouble, isAtLimit: error instanceof SetError && error.code === 'limit' });
          }
          // Whoever makes this set next finds these answers.
          await Promise.allSettled([...pending.values()]);
        }).catch(() => { if (view().show === 'working') set({ show: 'stopped', step: '', trouble: COPY.broke }); }));
      } catch { if (view().show === 'working') set({ show: 'stopped', step: '', trouble: COPY.broke }); }
    },
    /** A word for the person on the card. */
    say: (words: string): void => { set({ trouble: words }); },
    stop: (): void => { stop.abort(new DOMException('Stopped.', 'AbortError')); },
    /** Nothing of it is left. Before Send there is nothing of its own to forget. */
    drop(): void {
      if (isDropped) return;
      isDropped = true;
      const { show } = view();
      stop.abort(new DOMException('Stopped.', 'AbortError'));
      gone.abort(new DOMException('Stopped.', 'AbortError'));
      if (show !== 'card') void navigator.locks.request(lockName(projectId), () => forgetSet(projectId)).catch(() => undefined);
    },
  };
}
