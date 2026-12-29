import { useEffect, useRef, useState } from 'react';
import type { ShownOutline } from '@/lib/library/shownOutlineStore';
import type { CutoutPicture, ShowProductSession } from './showProductSession';

/** A photo whose outline may be right already. */
export interface OutlineCandidate {
  readonly id: string;
  readonly title: string;
  /** Opens it until `signal` ends it. Null: only the person can show this one. `keep` stores the outline as the person's own. */
  readonly open: (signal: AbortSignal) => Promise<{ readonly session: ShowProductSession; readonly shown: Uint8Array | null; readonly keep: (outline: ShownOutline) => Promise<void> } | null>;
}
export interface FoundOutline extends CutoutPicture {
  readonly id: string;
  readonly title: string;
  /** It would look torn as it is, so it starts out marked wrong. */
  readonly torn: boolean;
  readonly keep: () => Promise<void>;
}
/** `ask`: no outline the look could use, or the person said it is wrong. */
export type OutlineAnswer = FoundOutline | 'ask';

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
    const picture = await opened.session.picture(mask, [...look.faults.map(({ place }) => place), ...look.places]);
    return picture ? { id, title, ...picture, torn: look.faults.length > 0, keep: () => opened.keep({ width, height, alpha: mask, places }) } : 'ask';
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
  /** The ones the person pressed, whose mark is the other way round. */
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
  useEffect(() => { last = state; }, [state]);
  const found = candidates.flatMap(({ id }) => { const answer = answers.get(id); return answer && answer !== 'ask' ? [answer] : []; });
  const next = candidates.find(({ id }) => !answers.has(id)), nextId = next?.id, room = found.length < AHEAD;
  const now = useRef({ next, settle });
  now.current = { next, settle };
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
    turned,
    /** The person pressed this one: its mark goes the other way. */
    turn: (id: string) => change(before => { const next = new Set(before.turned); if (!next.delete(id)) next.add(id); return { turned: next }; }),
  };
}
