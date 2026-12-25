/**
 * The one opening a person is waiting for: what it waits for now, and the way out of it. `OpeningWaitCard` shows it.
 *
 * An opening passes through several modules (the browser's question, the file, the decoder, the tab). Each calls
 * `beginOpening`; calls made while one is running join it, so one Cancel ends the whole of it. Cancel only stops the
 * waiting: whoever holds a handle must check `signal`, or use `race`, before it publishes anything.
 */
export type OpeningStep =
  /** The browser is asking the person for permission. Shown almost at once, since nothing goes on without an answer. */
  | 'asking-read' | 'asking-write'
  | 'reading'
  | 'opening'
  /** Another tab, or work here, holds what this needs. */
  | 'queued';

export type OpeningProblem = 'refused' | 'missing' | 'unreadable';
export type OpeningAnswer = 'again' | 'kept' | 'choose' | 'cancel';

export interface OpeningWaitView {
  readonly name: string;
  readonly step: OpeningStep;
  readonly problem: { readonly kind: OpeningProblem; readonly hasKeptCopy: boolean } | null;
  readonly answer: (answer: OpeningAnswer) => void;
}

export interface OpeningWait {
  readonly signal: AbortSignal;
  step(step: OpeningStep): void;
  /** Settles as `work` does, or rejects with `OpeningCancelled` the moment the person cancels. */
  race<T>(work: Promise<T>): Promise<T>;
  /** Shows what went wrong with the ways on, and waits for the person's choice. */
  ask(kind: OpeningProblem, hasKeptCopy: boolean): Promise<OpeningAnswer>;
  /** Past the point of no return: the card goes and Cancel can no longer reach this opening. Lasts until `end`. */
  keep(): void;
  end(): void;
}

export class OpeningCancelled extends Error {
  constructor() {
    super('The person cancelled this opening.');
    this.name = 'AbortError';
  }
}

/** The browser usually answers a permission it already gave without a question; a shorter delay would flash the card. */
export const ASKING_SHOWN_AFTER_MS = 300;
export const OPENING_SHOWN_AFTER_MS = 3000;

interface Opening {
  name: string;
  step: OpeningStep;
  due: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  problem: { kind: OpeningProblem; hasKeptCopy: boolean; settle: (answer: OpeningAnswer) => void } | null;
  readonly controller: AbortController;
  readonly holders: Set<object>;
  readonly kept: Set<object>;
}

let current: Opening | null = null;
let view: OpeningWaitView | null = null;
const listeners = new Set<() => void>();

const isAsking = (step: OpeningStep): boolean => step === 'asking-read' || step === 'asking-write';

function publish(): void {
  const opening = current;
  const shown = opening !== null && opening.kept.size === 0 && (opening.due || opening.problem !== null);
  if (!shown && view === null) return;
  view = shown ? {
    name: opening.name,
    step: opening.step,
    problem: opening.problem && { kind: opening.problem.kind, hasKeptCopy: opening.problem.hasKeptCopy },
    answer: (answer) => {
      const { problem } = opening;
      opening.problem = null;
      problem?.settle(answer);
      if (answer === 'cancel') cancel(opening);
      else if (current === opening) { arm(opening); publish(); }
    },
  } : null;
  for (const listener of [...listeners]) listener();
}

function arm(opening: Opening): void {
  clearTimeout(opening.timer);
  opening.due = false;
  opening.timer = setTimeout(() => {
    opening.due = true;
    if (current === opening) publish();
  }, isAsking(opening.step) ? ASKING_SHOWN_AFTER_MS : OPENING_SHOWN_AFTER_MS);
}

function cancel(opening: Opening): void {
  if (opening.kept.size > 0) return;
  clearTimeout(opening.timer);
  if (current === opening) current = null;
  opening.controller.abort(new OpeningCancelled());
  publish();
}

export function beginOpening(name: string, step: OpeningStep = 'opening'): OpeningWait {
  const joined = current;
  const opening = joined ?? {
    name, step, due: false, timer: undefined, problem: null, controller: new AbortController(), holders: new Set<object>(), kept: new Set<object>(),
  };
  const holder = {};
  const before = opening.step;
  opening.holders.add(holder);
  const { signal } = opening.controller;

  const setStep = (next: OpeningStep): void => {
    if (current !== opening || opening.step === next) return;
    const wasAsking = isAsking(opening.step);
    opening.step = next;
    // The question's delay and the work's delay are counted apart, so an answered question never leaves the card up.
    if (wasAsking !== isAsking(next)) arm(opening);
    publish();
  };

  if (joined) setStep(step);
  else {
    current = opening;
    arm(opening);
  }

  return {
    signal,
    step: setStep,
    race<T>(work: Promise<T>): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        const stop = () => { reject(new OpeningCancelled()); };
        if (signal.aborted) { work.catch(() => undefined); stop(); return; }
        signal.addEventListener('abort', stop, { once: true });
        work.then(resolve, reject).finally(() => { signal.removeEventListener('abort', stop); });
      });
    },
    ask(kind, hasKeptCopy) {
      if (current !== opening) return Promise.resolve('cancel');
      return new Promise<OpeningAnswer>((settle) => {
        opening.problem = { kind, hasKeptCopy, settle };
        publish();
      });
    },
    keep() {
      if (signal.aborted) return;
      opening.kept.add(holder);
      publish();
    },
    end() {
      if (!opening.holders.delete(holder)) return;
      opening.kept.delete(holder);
      if (opening.holders.size === 0) {
        clearTimeout(opening.timer);
        if (current === opening) current = null;
      } else setStep(before);
      publish();
    },
  };
}

export function getOpeningWait(): OpeningWaitView | null {
  return view;
}

export function subscribeOpeningWait(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
