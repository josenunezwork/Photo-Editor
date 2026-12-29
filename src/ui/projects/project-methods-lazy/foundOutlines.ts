import { useEffect, useRef, useState } from 'react';
import type { CutoutPicture } from './showProductSession';
import type { OpenHeldPhoto } from './showProductReview';

/** A photo whose outline may be right already. */
export interface OutlineCandidate {
  readonly id: string;
  readonly title: string;
  /** Opens it until `signal` ends it. Null: only the person can show this one. */
  readonly open: (signal: AbortSignal) => Promise<OpenHeldPhoto | null>;
}
export interface FoundOutline extends CutoutPicture {
  readonly id: string;
  readonly title: string;
  /** It would look torn as it is, and the person has not said yes to it before: it stays out until they take it in. */
  readonly torn: boolean;
  /** Stores it as the person's own. False: they have shown another one since, which stays. */
  readonly keep: () => Promise<boolean>;
  readonly hasNewer: () => Promise<boolean>;
}
/** `ask`: no outline the look could use, or the person said it is wrong. `used`: the person took it, and the look has it. */
export type OutlineAnswer = FoundOutline | 'ask' | 'used';

/** Finds one photo's outline with the steps of Show the Product, and lets go of the photo. Nothing is stored. */
export async function findOutline({ id, title, open }: OutlineCandidate, signal: AbortSignal): Promise<OutlineAnswer> {
  const own = new AbortController(), stop = () => own.abort(signal.reason);
  signal.addEventListener('abort', stop, { once: true });
  try {
    const opened = await open(own.signal), mask = opened && (opened.shown ?? await opened.session.whole());
    const look = mask && await opened.session.look(mask);
    // The look would hold it even with the person's yes, so a yes is not asked for.
    if (!opened || !mask || !look || look.stop) return 'ask';
    const { photo: { width, height } } = opened.session, places = [...look.places, ...look.faults.map(({ seen }) => seen)];
    // Only these two go on: `opened` holds the whole photo, about 9 MB for each one that waits.
    const { shown, beside: { keep, hasNewer } } = opened;
    const picture = await opened.session.picture(mask, [...look.faults.map(({ place }) => place), ...look.places]);
    return picture ? { id, title, ...picture, torn: !shown && look.faults.length > 0, hasNewer, keep: () => keep({ width, height, alpha: mask, places }) } : 'ask';
  } finally {
    signal.removeEventListener('abort', stop);
    own.abort();
  }
}

/** Two pages of outlines wait at most: each holds its mask in memory. */
export const OUTLINES_PER_PAGE = 15;
const AHEAD = OUTLINES_PER_PAGE * 2;
interface Outlines {
  readonly key: string;
  readonly answers: ReadonlyMap<string, OutlineAnswer>;
  /** The ones whose mark the person changed: a torn one they took in, any other they pressed as wrong. */
  readonly turned: ReadonlySet<string>;
}
const nothingFound = (key: string): Outlines => ({ key, answers: new Map(), turned: new Set() });
/** The outlines found last, so that coming back to the page does not find them again, nor lose what was pressed. */
let last = nothingFound('');

/** Finds the candidates' outlines one after the other while `active`. `key` names what they were found for. */
export function useFoundOutlines(key: string, candidates: readonly OutlineCandidate[], active: boolean) {
  const [state, setState] = useState(() => last.key === key ? last : nothingFound(key));
  const { answers, turned } = state.key === key ? state : nothingFound(key);
  const change = (make: (before: Outlines) => Partial<Outlines>) => setState(before => {
    const own = before.key === key ? before : nothingFound(key);
    return { ...own, ...make(own) };
  });
  const settle = (ids: readonly string[], answer: (id: string) => OutlineAnswer) =>
    change(before => ({ answers: new Map([...before.answers, ...ids.map(id => [id, answer(id)] as const)]) }));
  const forget = (ids: readonly string[]) => change(before => ({
    answers: new Map([...before.answers].filter(([id]) => !ids.includes(id))), turned: new Set([...before.turned].filter(id => !ids.includes(id))),
  }));
  useEffect(() => { last = state; }, [state]);
  const found = candidates.flatMap(({ id }) => { const answer = answers.get(id); return typeof answer === 'object' ? [answer] : []; });
  const next = candidates.find(({ id }) => !answers.has(id)), nextId = next?.id, room = found.length < AHEAD;
  const now = useRef({ next, settle, found, forget });
  now.current = { next, settle, found, forget };
  // The person may have drawn one of these by hand while the page waited: theirs is looked at then, not the one found here.
  useEffect(() => {
    if (!active) return undefined;
    let over = false;
    void Promise.all(now.current.found.map(({ id, hasNewer }) => hasNewer().then(newer => newer ? [id] : [], () => []))).then(ids => {
      if (!over && ids.flat().length) now.current.forget(ids.flat());
    });
    return () => { over = true; };
  }, [active, key]);
  useEffect(() => {
    const { next: candidate } = now.current;
    if (!active || !room || !candidate) return undefined;
    const aborter = new AbortController(), { signal } = aborter;
    void findOutline(candidate, signal).catch((): OutlineAnswer => 'ask').then(answer => { if (!signal.aborted) now.current.settle([candidate.id], () => answer); });
    return () => aborter.abort();
  }, [active, room, key, nextId]);
  return {
    found,
    /** More may come. */
    finding: active && next !== undefined,
    asked: candidates.filter(({ id }) => answers.get(id) === 'ask').map(({ id }) => id),
    /** The person said these are wrong. */
    markWrong: (ids: readonly string[]) => settle(ids, () => 'ask'),
    /** The look has these: their pictures and outlines are let go of. */
    markUsed: (ids: readonly string[]) => settle(ids, () => 'used'),
    /** These are found again, from the outline the person showed where there is one. */
    forget,
    turned,
    /** The person pressed this one: its mark goes the other way. */
    turn: (id: string) => change(before => { const next = new Set(before.turned); if (!next.delete(id)) next.add(id); return { turned: next }; }),
  };
}
