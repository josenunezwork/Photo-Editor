// The check of a question of the Python desk before it may go to Claude, in a thread of its own (scripts/deskHost/questionWorker.ts): main's own loop is the
// one that draws menus and answers the window. One question at a time. Nothing goes where the thread breaks or takes too long: it is ended, and the next
// question gets a fresh one.

import type { Worker } from 'node:worker_threads';

import type { ReadyQuestion } from '../../scripts/deskHost/deskQuestion';
import type { Checked, ToCheck } from '../../scripts/deskHost/questionWorker';
import { NoDeskAnswer } from '../../scripts/deskHost/whoAnswers';

/** A large view takes up to a second and a question of many pictures some seconds; a file that was made to take long took 2.5 s on an idle Mac. */
export const CHECK_MS = 30_000;
const COPY = {
  late: 'The pictures for Claude could not be checked in time, so this question was not sent.',
  broken: 'What should go to Claude could not be checked, so this question was not sent.',
  refused: 'Something in it was not on the list that you saw before Send, so this question was not sent.',
} as const;

export interface QuestionCheck { readonly ready: (one: ToCheck, signal: AbortSignal) => Promise<ReadyQuestion>; readonly close: () => void }

export function openQuestionCheck(open: () => Worker, mostMs = CHECK_MS): QuestionCheck {
  let worker: Worker | null = null, last: Promise<unknown> = Promise.resolve(), isClosed = false;
  const end = (): void => { const old = worker; worker = null; void old?.terminate(); };
  const check = (one: ToCheck, signal: AbortSignal): Promise<ReadyQuestion> => new Promise((done, fail) => {
    if (signal.aborted || isClosed) { fail(signal.aborted ? signal.reason as Error : new NoDeskAnswer(COPY.broken)); return; }
    let now: Worker;
    try { now = worker ??= open(); } catch { fail(new NoDeskAnswer(COPY.broken)); return; }
    // Only these listeners: without its own ones a thread hears nothing more.
    const leave = (): void => { clearTimeout(timer); signal.removeEventListener('abort', stop); now.off('error', broke).off('exit', broke).off('message', hear); };
    const giveUp = (why: Error): void => { leave(); now.on('error', () => undefined); if (worker === now) end(); fail(why); };
    const stop = (): void => { giveUp(signal.reason as Error); }, broke = (): void => { giveUp(new NoDeskAnswer(COPY.broken)); }, timer = setTimeout(() => { giveUp(new NoDeskAnswer(COPY.late)); }, mostMs);
    const hear = (said: Checked): void => { if ('broken' in said) { broke(); return; } leave(); if ('ready' in said) done(said.ready); else fail(new NoDeskAnswer(COPY.refused)); };
    signal.addEventListener('abort', stop, { once: true });
    now.on('error', broke).on('exit', broke).on('message', hear);
    now.postMessage(one);
  });
  return {
    ready: (one, signal) => { const mine = last.then(() => check(one, signal)); last = mine.catch(() => undefined); return mine; },
    close: () => { isClosed = true; end(); },
  };
}
