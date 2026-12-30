import type { WalkReading } from '../page/walkProbe';
import type { WalkStep } from './steps';

export const FAULT_KINDS = ['stopped', 'crashed', 'undo', 'saved', 'empty', 'error', 'ignored', 'failure', 'slow'] as const;
export type FaultKind = (typeof FAULT_KINDS)[number];

export const FAULT_WORDS: Readonly<Record<FaultKind, string>> = {
  stopped: 'A “stopped working” panel',
  crashed: 'The page or the browser went away',
  undo: 'Undo and Redo did not give the same picture back',
  saved: 'The saved photo came back different',
  empty: 'The photo was suddenly empty',
  error: 'An error in the page',
  ignored: 'Something asked for did not happen, and nothing said why',
  failure: 'A failure notice the step does not explain',
  slow: 'The page did not answer for more than two seconds',
};

export const ANSWER_WITHIN_MS = 2000;

export interface Fault {
  readonly kind: FaultKind;
  readonly message: string;
  readonly place: string;
}

export function plainMessage(message: string): string {
  return message.replace(/[“"'][^”"']{1,80}[”"']/gu, '“…”').replace(/\b[0-9a-f]{8}-[0-9a-f-]{20,}\b/giu, '…').replace(/\d+(?:[.,]\d+)*/gu, 'N').replace(/\s+/gu, ' ').trim().slice(0, 200);
}

export const signatureOf = (fault: Fault): string => `${fault.kind === 'stopped' ? 'error' : fault.kind} | ${plainMessage(fault.message)} | ${fault.place}`;

export function placeInStack(stack: string | null): string {
  for (const line of (stack ?? '').split('\n')) {
    const found = /at (?:async )?(?:([\w$.<>]+) )?\(?https?:\/\/[^/]+\/(src\/[^?:)]+)/u.exec(line);
    if (found) return `${found[2]!}${found[1] ? ` ${found[1].replace(/^(?:Object|Module)\./u, '')}` : ''}`;
  }
  return '';
}

const OF_THE_GUARD = /native picker|cannot answer a native|clipboard|offline|network|could not (?:be )?(?:download|load(?:ed)? the model)/iu;

export function faultsBetween(before: WalkReading, after: WalkReading, step: WalkStep, lastConsole: string | null): Fault[] {
  const errors = after.errors.slice(before.errors.length <= after.errors.length ? before.errors.length : 0)
    .filter((error) => !OF_THE_GUARD.test(error.message) && !/ResizeObserver loop/u.test(error.message));
  if (after.stopped !== null && before.stopped === null) {
    const cause = errors.at(-1);
    return [{ kind: 'stopped', message: cause?.message ?? lastConsole ?? after.stopped, place: placeInStack(cause?.stack ?? lastConsole) }];
  }
  const faults: Fault[] = errors.map((error) => ({ kind: 'error', message: error.message, place: placeInStack(error.stack) }));
  const known = new Set(before.failures);
  for (const words of after.failures) if (!known.has(words) && !OF_THE_GUARD.test(words)) faults.push({ kind: 'failure', message: words, place: '' });
  if (after.stoodStillMs > ANSWER_WITHIN_MS) {
    faults.push({ kind: 'slow', message: `The page stood still for ${(after.stoodStillMs / 1000).toFixed(1)} s`, place: 'on' in step && step.on && step.do === 'command' ? step.on : step.do });
  }
  return faults;
}
