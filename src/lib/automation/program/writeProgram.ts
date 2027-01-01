/**
 * A wish becomes a program: a model writes it, the program box runs it, and what went wrong goes back at most twice; where the
 * gear says so, what came out goes back, too, before it counts (writerGears.ts). The app and the runner that measures models
 * both call `writeProgram`; they differ only in who is asked.
 *
 * In the app that is the model the person has connected (docs/adr/2198-a-model-the-person-has-connected-may-write-a-program-for-a.md). This is the third caller of the desktop
 * turn's grant (desktopCliProviderTurn.ts): it is minted only in the person's click on the window that shows what is sent, for
 * one wish, one photo and one model, and each turn is spent before it leaves.
 */
import { ProgramBoxError, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import {
  consumeDesktopCliProviderGrantV1, DESKTOP_CLI_PROVIDER_GRANT_V1, DESKTOP_CLI_PROVIDER_MAX_PROMPT_LENGTH_V1, DESKTOP_CLI_PROVIDER_TIMEOUT_MS_V1,
  desktopCliProviderSourcesV1, mintDesktopCliProviderGrantV1, settlingDesktopCliAiV1, type DesktopCliSourceV1,
} from '@/lib/automation/provider/desktopCliProviderTurn';
import { isByKey, KEY_WRITER, KEY_WRITER_ONCE, keyInsteadOfCommand, type KeyPurse } from '@/lib/automation/askWay/askByKey';
import { KEY_TROUBLE_COPY, wayOf, wishPrice, type KeyTrouble } from '@/lib/automation/askWay/askWay';
import type { SignIn } from '@/lib/automation/askWay/signIn';
import { KEY_GOES_ON, usedUpWords } from '@/lib/automation/askWay/usedUp';
import { OWN_NOTES_WOULD_GO } from '@/lib/automation/provider/whatCommandsAdd';
import { getPlatformHost, type PlatformAccountsSection, type PlatformAiSection, type PlatformAskWaySection } from '@/lib/platform/host/platformHost';

import { isLookWorth } from './lookWorth';
import type { Look } from './programLook';
import { doneIn, happenedIn, keptIn, largeIn, pageAndTask, picturesFor, programIn, PROGRAMS_AFTER_A_LOOK, PROGRAMS_FOR_A_WISH, promptFor, turnsFor, WRITER_SYSTEM, type EarlierTry, type ProgramTask, type SeenPicture } from './programTask';
import { signForPerson, signsOf } from '@/lib/automation/programBox/seenWords';
import { gearOf, type WriterGear } from './writerGears';

/** `paidBy`: for the person's own claude command, what its sign-in is paid by; absent where nobody knows. */
export interface ProgramWriter extends DesktopCliSourceV1 { readonly paidBy?: SignIn }
/** The stronger model behind a writer. Only where the app knows that a Claude plan pays: with an account that is billed by use, or one it cannot tell, no dearer model is asked than with a key. */
export const nextOf = ({ id, paidBy }: Pick<ProgramWriter, 'id' | 'paidBy'>): WriterGear['next'] => (paidBy === 'plan' ? gearOf(id).next : undefined);
/** Asked anew each time: the person may have signed in with another account since. An older shell, or an older command, does not say. */
export async function paidByNow(accounts: PlatformAccountsSection | null): Promise<SignIn | undefined> {
  const reply = await accounts?.list({ signIns: true }).catch(() => null);
  return reply?.ok ? reply.value.clis.find(({ id }) => id === 'claude')?.paidBy : undefined;
}
/** Who can write: with a way chosen, that one and nobody else; before that, any command of the person's own. Nobody: what was chosen is not there. */
export async function programWriters(ai: PlatformAiSection | null, askWay: PlatformAskWaySection | null = getPlatformHost().askWay, accounts: PlatformAccountsSection | null = getPlatformHost().accounts): Promise<readonly ProgramWriter[]> {
  const state = await askWay?.state({}).catch(() => null);
  if (state?.ok && wayOf(state.value.chosen) === 'key') return state.value.hasKey ? [KEY_WRITER] : [];
  const own = await notSignedOut(await desktopCliProviderSourcesV1(ai), accounts), isHere = own.some(({ id }) => id === 'claude'), paidBy = isHere ? await paidByNow(accounts) : undefined;
  const claude = own.filter(({ id }) => id === 'claude').map((one): ProgramWriter => (paidBy ? { ...one, paidBy } : one));
  // The first one writes. Power says "Claude plan" to whoever has not chosen, so where Claude is there it is that one.
  return state?.ok && state.value.chosen === 'plan' ? claude : [...claude, ...own.filter(({ id }) => id !== 'claude')];
}
/** Without the commands that say themselves that nobody is signed in: a wish given to one of those only fails. One that cannot say stays. */
async function notSignedOut(own: readonly DesktopCliSourceV1[], accounts: PlatformAccountsSection | null): Promise<readonly DesktopCliSourceV1[]> {
  if (!accounts || own.every(({ kind }) => kind !== 'cli')) return own;
  const outIn = async (ask: 'list' | 'refresh'): Promise<ReadonlySet<string>> => { const reply = await accounts[ask]({ signIns: true }).catch(() => null); return new Set(reply?.ok ? reply.value.clis.flatMap(({ id, signedIn }) => (signedIn === 'no' ? [id] : [])) : []); };
  const hasOut = (out: ReadonlySet<string>): boolean => own.some(({ id }) => out.has(id));
  // The list may be from before they signed in.
  const known = await outIn('list'), out = hasOut(known) ? await outIn('refresh') : known;
  return hasOut(out) ? own.filter(({ id }) => !out.has(id)) : own;
}
/** What a press with this writer costs with the key; null on a plan or a model of this Mac. */
export const priceOfPress = (writer: DesktopCliSourceV1, look: WriterGear['look'], hasEyes: boolean): ReturnType<typeof wishPrice> | null => (isByKey(writer) ? wishPrice(turnsFor(look), hasEyes) : null);

export type WriterTrouble = 'consent' | 'too-long' | 'timeout' | 'offline' | 'cancelled' | 'no-program' | 'not-kept' | 'changed' | 'plan-used-up' | 'failed';
export class WriterError extends Error {
  constructor(readonly code: WriterTrouble, /** For the person, where the code alone does not say it. */ readonly says?: string, /** With `plan-used-up`: when it starts again. */ readonly until?: number) { super(`program-writer:${code}`); this.name = 'WriterError'; }
}

const newId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');

/** `large`: the next model, for what the first one did not get right in two programs, or could not settle after somebody doubted it. */
export type Who = 'small' | 'large';
/** Sends one text with its pictures to a model, and gives back what it says. Throws a `WriterError`. */
export type AskWriter = (prompt: string, pictures: readonly SeenPicture[], signal: AbortSignal, who?: Who) => Promise<string>;
/** Programs the first model writes before the next one is asked. */
export const BY_THE_SMALL = 2;

export interface WriterConsent { readonly grant: object | null; readonly runId: string; readonly documentId: string; readonly writer: ProgramWriter; /** With the key: whose money it is, and how much of it there is. All presses of one wish share it. */ readonly allowance: WishAllowance }
/** The most one wish may cost with a key, and what of it is gone. The shell holds the same sum by the name of the wish. */
export interface WishAllowance { readonly wish: string; readonly mostUsd: number; spentUsd: number }
/** Call it in the click itself: without one the grant is null and nothing is sent. */
export function consentToWrite(writer: ProgramWriter, documentId: string, look: WriterGear['look'] = gearOf(writer.id).look, hasEyes = false, /** Of an earlier press of the same wish. */ allowance: WishAllowance | null = null): WriterConsent {
  const runId = newId();
  return { runId, documentId, writer, allowance: allowance ?? { wish: runId, mostUsd: priceOfPress(writer, look, hasEyes)?.mostUsd ?? 0, spentUsd: 0 }, grant: mintDesktopCliProviderGrantV1({ descriptor: { version: DESKTOP_CLI_PROVIDER_GRANT_V1, runId, documentId, sourceId: writer.id, billing: writer.billing, maxTurns: turnsFor(look) } }) };
}

export const purseOf = ({ allowance: { mostUsd, wish }, writer }: WriterConsent, onSpent: KeyPurse['onSpent']): KeyPurse => ({ wish, mostUsd, once: writer === KEY_WRITER_ONCE, onSpent });

/** What the bridge to the person's own model is given, besides the text and the pictures. */
export function howToAsk(writerId: string, prompt: string, who: Who = 'small'): { readonly model?: string; readonly effort?: 'low' | 'medium' | 'high'; readonly system?: string; readonly prompt: string } {
  const { effort, model: first, next } = gearOf(writerId), model = who === 'large' ? next?.model ?? first : first, how = { ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
  if (writerId !== 'claude' && !isByKey({ id: writerId })) return { ...how, prompt };
  const { page, task } = pageAndTask(prompt);
  return { ...how, system: [WRITER_SYSTEM, page].filter(Boolean).join('\n\n'), prompt: task };
}

/** A command that says nothing of the network is given this long while the Mac itself has none. */
const OFFLINE_MS = 12_000;

/** `onPiece` hears the answer while it is written, where the person's model gives it in pieces. */
export const askConnected = (own: PlatformAiSection | null, consent: WriterConsent, onPiece?: (piece: string) => void, onSpent: KeyPurse['onSpent'] = () => undefined): AskWriter => async (prompt, pictures, signal, who) => {
  const { documentId, grant, runId, writer } = consent, { askWay } = getPlatformHost();
  let why: KeyTrouble | null = null;
  const ai = !isByKey(writer) ? own : askWay && keyInsteadOfCommand(askWay, purseOf(consent, onSpent), gearOf(writer.id).model!, (one) => { why = one; });
  if (!ai) throw new WriterError('failed');
  if (prompt.length > DESKTOP_CLI_PROVIDER_MAX_PROMPT_LENGTH_V1) throw new WriterError('too-long');
  if (signal.aborted) throw new WriterError('cancelled');
  if (!consumeDesktopCliProviderGrantV1(grant, { runId, documentId, source: writer }).ok) throw new WriterError('consent');
  const settling = settlingDesktopCliAiV1(ai), turn = newId(), cancel = (): void => { void settling.cancel({ runId: turn }).catch(() => undefined); };
  let isAway = false;
  const away = writer.kind === 'local' ? undefined : setTimeout(() => { if (isOffTheNet && navigator.onLine === false) { isAway = true; cancel(); } }, OFFLINE_MS), isOffTheNet = navigator.onLine === false;
  signal.addEventListener('abort', cancel, { once: true });
  const deafen = onPiece && ai.onWrote?.((piece) => { if (piece.runId === turn && !signal.aborted) onPiece(piece.text); });
  try {
    const reply = await settling.run({ runId: turn, id: writer.id, timeoutMs: DESKTOP_CLI_PROVIDER_TIMEOUT_MS_V1, ...howToAsk(writer.id, prompt, nextOf(writer) ? who : 'small'), ...(onPiece ? { pieces: true as const } : {}), ...(pictures.length > 0 ? { images: pictures.map(({ jpeg }) => jpeg) } : {}) });
    if (signal.aborted) throw new WriterError('cancelled');
    if (isAway && !reply.ok) throw new WriterError('offline');
    if (!reply.ok) {
      const trouble = why as KeyTrouble | null, code = trouble ?? reply.code;
      throw new WriterError(code === 'timeout' || code === 'cancelled' || code === 'offline' || code === 'plan-used-up' ? code : 'failed', trouble ? KEY_TROUBLE_COPY[trouble] : reply.code === 'own-notes' ? OWN_NOTES_WOULD_GO : reply.until ? `${usedUpWords(reply.until)} ${KEY_GOES_ON}` : undefined, reply.until);
    }
    return reply.value.text;
  } finally { clearTimeout(away); signal.removeEventListener('abort', cancel); deafen?.(); }
};

export interface WishJob {
  readonly ask: AskWriter;
  readonly page: string;
  readonly task: ProgramTask;
  /** The files as given, small. None when there is none or the person keeps them back: then no picture of a result goes, either. */
  readonly pictures: readonly SeenPicture[];
  readonly run: (program: string) => Promise<ProgramBoxOutcome>;
  /** What a program made, as its writer sees it. Where nobody looks, our own code still does: a sign that something went wrong goes back once. */
  readonly lookAt: (outcome: ProgramBoxOutcome, number: number) => Promise<Look>;
  /** Some of many files made from one, large, by their numbers on the sheets it was shown. */
  readonly lookLarge?: (outcome: ProgramBoxOutcome, numbers: readonly number[]) => Promise<Look>;
  /** The number of the program a mend starts from, when somebody knows of a better one than the last; null for the last. */
  readonly startFrom?: () => number | null;
  readonly look: WriterGear['look'];
  readonly onStep: (step: 'writing' | 'mending' | 'running' | 'looking') => void;
  readonly signal: AbortSignal;
}
export interface WrittenProgram { readonly program: string; readonly outcome: ProgramBoxOutcome; /** What our own code still finds odd about it, for the person. Not what its writer was asked about and stands by: most signs mean what was wanted. */ readonly doubts: readonly string[] }

/** Text without a program: nothing of it runs, and its writer is told so. */
const NO_PROGRAM = 'Nothing ran: your answer held no whole ```js block. Answer with the program alone; to refuse or ask, let the program say it with `answer`.';
/** The same for a writer of front 4, whose programs have no `answer`. */
const NO_PROGRAM_4 = NO_PROGRAM.replace('with `answer`', 'with `refuse` or `ask`'), UNANSWERED = 'It ended without `answer`, so nothing it made is kept.', UNANSWERED_4 = 'No line of it changed anything, and it said nothing, so there is no result.';

const NOT_KEPT_IN_WORDS = 'The AI saw this result and did not say whether it is right.';
const NO_ANSWER = 'The app asked the AI once more about this result, and no answer came.';
const NOT_COMPARED = 'The result could not be compared with what you gave, so nobody has looked for mistakes in it.';

/** The program that counts, with what it gave. Throws the last program's `ProgramBoxError` when none came to an answer, or a `WriterError`. */
export async function writeProgram({ ask, look, lookAt, lookLarge, onStep, page, pictures, run, signal, startFrom, task }: WishJob): Promise<WrittenProgram> {
  const is4 = task.inLines === true && task.front === 4, doubtsIn = (signs: readonly string[]): string[] => signs.map(signForPerson), earlier: EarlierTry[] = [], answered = new Map<number, WrittenProgram>();
  /** A finished result is never lost because its writer is silent, or the box does not open again: it goes to the person, with what is open about it. */
  const asItIs = (error: unknown): WrittenProgram => { const last = [...answered.values()].at(-1); if (!last || signal.aborted) throw error; return { ...last, doubts: [...unsettled, NO_ANSWER] }; };
  let isLookedAt = look === 'always', unsettled: readonly string[] = [], failure: ProgramBoxError | WriterError = new WriterError('no-program');
  for (let left = PROGRAMS_FOR_A_WISH; ;) {
    const isCheck = answered.size > 0;
    onStep(answered.has(earlier.length) ? 'looking' : earlier.length > 0 ? 'mending' : 'writing');
    let text: string;
    const asked = (who: Who): Promise<string> => ask(promptFor(page, task, earlier, left, [...answered.keys()], startFrom?.() ?? null), picturesFor(pictures, earlier), signal, who);
    try {
      // The person's plan may not have the next model: then the first writes once more.
      text = !isCheck && earlier.length >= BY_THE_SMALL ? await asked('large').catch((error: unknown) => { if (error instanceof WriterError && (error.code === 'failed' || error.code === 'plan-used-up') && !signal.aborted) return asked('small'); throw error; }) : await asked('small');
    } catch (error) { return asItIs(error); }
    const kept = isCheck ? keptIn(text) : null;
    // A number nobody gave means the last one that came to an answer.
    if (kept !== null) return answered.get(kept) ?? [...answered.values()].at(-1)!;
    if (left === 0) return { ...[...answered.values()].at(-1)!, doubts: [NOT_KEPT_IN_WORDS] };
    left -= 1;
    // A second look costs one of its programs, so nobody is asked more often than was said.
    const large = isCheck && lookLarge ? largeIn(text) : null, seenLast = earlier.at(-1);
    if (large && seenLast) {
      const close = await lookLarge!([...answered.values()].at(-1)!.outcome, large).catch(() => null);
      if (signal.aborted) throw new WriterError('cancelled');
      earlier[earlier.length - 1] = { ...seenLast, happened: `${seenLast.happened}\nYou asked to see ${large.join(', ')} large: ${close?.pictures.length ? 'they stand after the sheets, whole.' : 'they cannot be shown.'} Decide now.`, pictures: [...seenLast.pictures, ...(pictures.length > 0 ? close?.pictures ?? [] : [])] };
      continue;
    }
    const before = earlier.at(-1), done = before?.isUnsaid ? doneIn(text) : null, number = earlier.length + 1;
    // It runs once more, with its sentence: what the photo tools made is remembered, and nobody has to write it twice.
    const program = done === null ? programIn(text) : `${before!.program}\n${is4 ? `say(${JSON.stringify(done)});` : `answer({say: ${JSON.stringify(done)}, did: 'done'});`}`;
    let happened = is4 ? NO_PROGRAM_4 : NO_PROGRAM, seen: readonly SeenPicture[] = [], isUnsaid = false;
    if (program !== '') {
      onStep('running');
      try {
        // A box that broke down says nothing of the program: it runs once more before its writer is asked for another.
        const outcome = await run(program).catch((error: unknown) => { if (error instanceof ProgramBoxError && error.code === 'crashed' && !signal.aborted) return run(program); throw error; });
        if (outcome.answer) {
          isLookedAt = look === 'always' || (look === 'worth' && isLookWorth(program, outcome));
          if (!isLookedAt) {
            const seenByUs = await lookAt(outcome, number).catch(() => null), signs = signsOf(seenByUs?.words ?? '');
            if (signal.aborted) throw new WriterError('cancelled');
            // The one mend after a sign is the last: it counts when it comes to an answer, and what is odd about it is the person's to see.
            if (!seenByUs || signs.length === 0 || answered.size > 0) return { program, outcome, doubts: seenByUs ? doubtsIn(signs) : [NOT_COMPARED] };
            answered.set(number, { program, outcome, doubts: [] });
            unsettled = doubtsIn(signs);
            left = 1;
            earlier.push({ program, happened: seenByUs.words, pictures: pictures.length > 0 ? seenByUs.pictures : [] });
            continue;
          }
          if (answered.size === 0) left = PROGRAMS_AFTER_A_LOOK;
          answered.set(number, { program, outcome, doubts: [] });
        } else {
          failure = new WriterError('not-kept');
          // More than were given: some of them are only for its own look, and only it can say which.
          isUnsaid = outcome.results.length > 0 && outcome.results.length <= Math.max(1, task.pictures);
        }
        ({ pictures: seen, words: happened } = await lookAt(outcome, number)); if (is4) happened = happened.replace(UNANSWERED, UNANSWERED_4);
      } catch (error) {
        if (!(error instanceof ProgramBoxError) || signal.aborted || ['cancelled', 'busy', 'unavailable'].includes(error.code)) return asItIs(error);
        failure = error;
        happened = happenedIn(error, error.printed); seen = error.pictures ?? [];
      }
    } else if (!isCheck) failure = new WriterError('no-program');
    earlier.push({ program, happened, pictures: pictures.length > 0 ? seen : [], ...(isUnsaid ? { isUnsaid } : {}) });
    if (left > 0 || (answered.size > 1 && answered.has(number))) continue;
    // The mend after a sign failed: the result it was about is still there for the person, who sees it before anything is kept.
    if (!isLookedAt && answered.size > 0) return { ...[...answered.values()].at(-1)!, doubts: unsettled };
    // Its writer looked at every result, would keep none, and made no better one.
    throw answered.size === 0 ? failure : new WriterError('not-kept');
  }
}
