// The Python desk's questions to Claude. The desk host has no key and no way out, so it asks main (scripts/deskHost/hostWire.ts), and main asks for it by the
// same code as every other wish: the `ai` section for the person's own `claude` command, `askWayByKey.ts` for their key, each in an instance of its own that
// tells the window nothing. Who is asked, and what it may cost, is decided in scripts/deskHost/whoAnswers.ts. No question leaves that did not come back from
// the check of what the person read before Send (deskQuestionCheck.ts). The key never crosses to the host: an answer, or a sentence, does.

import { randomBytes } from 'node:crypto';

import { inPlaces, Lanes, type KeyContent } from '../../scripts/claudeKey/claudeByKey';
import type { AskedFor } from '../../scripts/deskHost/deskQuestion';
import type { ModelAnswer, SentQuestion } from '../../scripts/deskHost/hostWire';
import { answerByKey, answerBySignIn, checkSignIn, countQuestion, isAsSaid, NoDeskAnswer, openWish, type WishSoFar } from '../../scripts/deskHost/whoAnswers';
import type { DeskJob, DeskWishJob, DesktopAccountCli, DesktopAiRunRequest, DesktopAskWayAnswer, DesktopAskWayRequest } from '../../src/lib/platform/host/desktopBridgeContract';
import { AskedBefore, hadTooManyMarks, takesMarks } from './askedBefore';
import { claudeKeeps } from './claudeAlone';
import type { QuestionCheck } from './deskQuestionCheck';
import type { DesktopSection } from './ipcRouter';
import { claudeMessage, claudePicture, MAX_IN_FLIGHT, type AiDeps } from './sections/ai';

const ANSWER_MS = 240_000;
/** The `claude` command of a job is gone well within a second after Stop, whether it heeds the first signal or not. */
export const DESK_GRACE_MS = 400;

export interface DeskModelsDeps {
  /** `mayStart`: awaited with the number of a run right before its `claude` starts (sections/ai.ts). `said`: what that one reads, and what it keeps of it. */
  readonly ai: (mayStart: (runId: string) => Promise<void>, said: Pick<AiDeps, 'claudeEnv' | 'claudeFailed' | 'claudeInput'>) => Pick<DesktopSection, 'handlers' | 'stop'>;
  readonly askWay: Pick<DesktopSection, 'handlers' | 'stop'>;
  /** What the sign-in of `claude` is paid by, looked up anew. */
  readonly signIn: () => Promise<DesktopAccountCli>;
  readonly check: QuestionCheck;
  /** Folders whose names may not go. */
  readonly places: AskedFor['places'];
  /** Where a job has what was handed in. */
  readonly handedOf: (id: string) => string;
}
export interface DeskModels {
  readonly ask: (job: DeskJob | undefined, question: SentQuestion, signal: AbortSignal) => Promise<ModelAnswer>;
  /** Ends the questions of that job, and lets no more of them out. */
  readonly halt: (id: string) => void;
  /** That job is over. */
  readonly forget: (id: string) => void;
  /** Settles when none of its `claude` is left. */
  readonly stop: () => Promise<void>;
}

export function openDeskModels({ ai: openAi, askWay, check, handedOf, places, signIn }: DeskModelsDeps): DeskModels {
  const wishes = new Map<string, WishSoFar>(), halts = new Map<string, AbortController>(), haltOf = (id: string): AbortController => { const one = halts.get(id) ?? new AbortController(); halts.set(id, one); return one; };
  const running = new Set<Promise<unknown>>();
  /** The app quits: no question goes out any more, also none that waits for its turn or is between two starts. */
  const leaving = new AbortController();
  let reading: Promise<DesktopAccountCli> | null = null;
  const signInNow = (): Promise<DesktopAccountCli> => (reading ??= signIn().finally(() => { reading = null; }));
  /** A Mac at its limit may take too long to say it once. */
  const signInFor = async (job: DeskWishJob): Promise<DesktopAccountCli> => { const account = await signInNow(); return isAsSaid(job, account) ? account : signInNow(); };
  /** Runs it under an id of its own, and ends it with the signal. */
  const ending = async <T>(cancel: (runId: string) => unknown, signal: AbortSignal, run: (runId: string) => unknown): Promise<T> => {
    signal.throwIfAborted();
    const runId = randomBytes(16).toString('hex'), stop = (): void => { void cancel(runId); };
    signal.addEventListener('abort', stop, { once: true });
    try { return await run(runId) as T; } finally { signal.removeEventListener('abort', stop); }
  };
  /** That section refuses a third at once, and this one is the desk's alone. Two tries side by side ask four: the others wait, and their time begins when they go. */
  const lanes = new Lanes(MAX_IN_FLIGHT);
  /** The numbers of every `claude` of a job: one that has answered may still be on its way out when a Stop comes. What pays, as it was when it was last looked at and right. */
  const started = new Map<string, string[]>(), lastAccount = new Map<string, DesktopAccountCli>();
  /** Until a question came back for too many marks: from then on ours stays away. */
  let isMarking = true;
  interface Run { readonly look: () => Promise<void>; readonly page: string; readonly before: AskedBefore; /** With a mark of ours. */ isMarked: boolean; hadTooMany: boolean }
  /** Of every run until it has ended: the look at what pays, and the question's page and wish. One that nobody knows does not start. */
  const runs = new Map<string, Run>(), known = (runId: string) => { const one = runs.get(runId); if (!one) throw new Error('Nobody looked at what pays for this.'); return one; };
  const ai = openAi((runId) => known(runId).look(), {
    // Pictures where the words name them, as with a key.
    claudeInput: (prompt, images, runId, version) => {
      const run = known(runId), plain = inPlaces(prompt, images.map((one): KeyContent => claudePicture(one))), content = isMarking && takesMarks(version) ? run.before.laid(run.page, plain) : plain;
      run.isMarked = content !== plain;
      return claudeMessage(content);
    },
    claudeFailed: (runId, stdout) => { const run = known(runId); run.hadTooMany = run.isMarked && hadTooManyMarks(stdout); },
    claudeEnv: (runId) => claudeKeeps(known(runId).page),
  });
  /** What the questions of a wish began with. */
  const begun = new Map<string, AskedBefore>(), beforeOf = (id: string): AskedBefore => { const one = begun.get(id) ?? new AskedBefore(); begun.set(id, one); return one; };
  /** What pays is looked at again right before `claude` starts: that can be minutes after it was asked, and its list of commands alone can take seconds. */
  const byCommand = async (job: DeskWishJob, so: WishSoFar, request: Omit<DesktopAiRunRequest, 'runId' | 'id' | 'timeoutMs'>, signal: AbortSignal): Promise<{ readonly text: string }> => {
    await lanes.enter(signal);
    // The section knows only errors of the bridge, and the person is to read this one.
    let refusal: unknown = null;
    const look = async (): Promise<void> => {
      try { const account = await signInFor(job); checkSignIn(job, so, account); signal.throwIfAborted(); lastAccount.set(job.id, account); } catch (error) { refusal = error; throw error; }
      so.sent += 1;
    };
    /** Null where it came back, not worked on, for too many marks. */
    const once = (): Promise<{ readonly text: string } | null> => ending((runId) => ai.handlers['ai.cancel']!({ runId }), signal, async (runId) => {
      const run: Run = { look, page: request.system ?? '', before: beforeOf(job.id), isMarked: false, hadTooMany: false };
      started.set(job.id, [...started.get(job.id) ?? [], runId]);
      runs.set(runId, run);
      try { return await ai.handlers['ai.run']!({ ...request, runId, id: 'claude', timeoutMs: ANSWER_MS }); } catch (error) { if (run.hadTooMany) return null; throw refusal ?? error; } finally { runs.delete(runId); }
    });
    try {
      const answer = await once();
      if (answer) return answer;
      // Without our mark it cannot come back for that again. What pays is looked at again before it goes, as before every start.
      isMarking = false;
      const second = await once();
      if (!second) throw new Error('Nothing of ours was marked.');
      return second;
    } finally { lanes.leave(); }
  };
  /** With a key the questions of one wish go one after the other: what is set aside for the next goes by what the earlier ones really came to, and so the most that a wish may cost is that. */
  const inTurn = new Map<string, Lanes>(), turnOf = (id: string): Lanes => { const one = inTurn.get(id) ?? new Lanes(1); inTurn.set(id, one); return one; };
  const byKey = async (request: Omit<DesktopAskWayRequest, 'runId' | 'timeoutMs'>, signal: AbortSignal): Promise<DesktopAskWayAnswer> => {
    const turn = turnOf(request.wish);
    await turn.enter(signal);
    try { return await ending((runId) => askWay.handlers['askWay.cancel']!({ runId }), signal, (runId) => askWay.handlers['askWay.ask']!({ ...request, runId, timeoutMs: ANSWER_MS })); } finally { turn.leave(); }
  };

  const askFor = async (job: DeskWishJob, question: SentQuestion, signal: AbortSignal): Promise<ModelAnswer> => {
    const { id, mostUsd, photos, texts = [], way, wish } = job, so = wishes.get(id) ?? openWish();
    wishes.set(id, so);
    let paidBy: DesktopAccountCli['paidBy'];
    if (way === 'plan') {
      // Before the first question it is looked at here as well, for it tells who is asked. Before every one it is looked at right before the command starts.
      const account = lastAccount.get(id) ?? await signInFor(job);
      checkSignIn(job, so, account);
      countQuestion(so);
      ({ paidBy } = account);
    }
    const { page, pictures, words } = await check.ready({ question, asked: { wish, photos, places }, texts, handed: handedOf(id) }, signal), shown = pictures.length ? { images: pictures } : {};
    if (way === 'key') return answerByKey(question, (asked) => byKey({ ...asked, wish: id, mostUsd, system: page, prompt: words, ...shown }, signal));
    return answerBySignIn({ to: question.to, ...(question.step ? { step: question.step } : {}), paidBy }, async (asked, stop) => (await byCommand(job, so, { ...asked, system: page, prompt: words, ...shown }, stop)).text, signal);
  };
  return {
    ask: async (job, question, signal) => {
      if (job?.is !== 'wish') throw new NoDeskAnswer('Only a wish asks Claude, so nothing was sent.');
      const stop = AbortSignal.any([signal, haltOf(job.id).signal, leaving.signal]), asking = askFor(job, question, stop);
      running.add(asking);
      try { const answer = await asking; stop.throwIfAborted(); return answer; } finally { running.delete(asking); }
    },
    halt: (id) => { haltOf(id).abort(new Error('The job was stopped.')); for (const runId of started.get(id) ?? []) void ai.handlers['ai.cancel']!({ runId }); },
    forget: (id) => { wishes.delete(id); halts.delete(id); inTurn.delete(id); begun.delete(id); started.delete(id); lastAccount.delete(id); },
    stop: async () => { leaving.abort(new Error('The app quits.')); check.close(); const left = ai.stop?.(); void askWay.stop?.(); await Promise.allSettled([left, ...running]); },
  };
}
