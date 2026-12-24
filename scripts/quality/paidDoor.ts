import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { isRecord } from '@/lib/guards';
import { QUALITY_CHOICE_ON, type QualityPlace, type QualityUse } from '@/lib/run/quality/choice';
import type { PaidOutlineLedger } from '../catalogue/paidOutlineSpend';
import type { GeminiOutlineBody } from '../generalImageWorker/geminiOutlineRequest';
import { countedMicros, readSpendRecords, spendRunKey } from '../spendTotal/read';
import { closeSharedHolds } from '../spendTotal/record';
import { maySend } from './maySend';
import { nothingLeft } from './neverSent';
import type { PeopleBeforeSending } from './peopleBeforeSending';
import type { SentPhotos } from './sentPhotos';

/**
 * The door every batch photo leaves by. `askBeforeSending` is the one list of questions: whole photos pass it here, crops in
 * `cropDoor.ts`. The sender of whole photos is private to this file, so a new route cannot send without going through it.
 */
export interface PaidReply { readonly httpStatus: number; readonly body: unknown }
export type PaidSender = (body: GeminiOutlineBody) => Promise<PaidReply>;

export interface PaidPhoto {
  /** The original's own bytes: the hash and the look for people are taken from them, not from a caller's word. */
  readonly bytes: Uint8Array; readonly sha256: string;
  readonly body: GeminiOutlineBody;
  /** What is held for the call. Google takes no output limit for this model, so it is a careful quote and not a ceiling. */
  readonly worstCaseMicros: number;
  readonly ledger: Pick<PaidOutlineLedger, 'committedMicros' | 'reserve'>;
}
export type PaidRefusal = 'spend-cap' | 'person-or-unsure' | 'people-check-failed' | 'choice-changed' | 'spending-record-missing' | 'spending-record-unreadable'
  | 'source-changed' | 'no-clear-answer-before' | 'sent-before';
/** `reply` is null when the call was started and no clear answer came back: it may have been paid for. An `httpStatus` of 0 never left. */
export type PaidAnswer = { readonly sent: true; readonly reply: PaidReply | null } | { readonly sent: false; readonly why: PaidRefusal };
export type PaidDoor = (photo: PaidPhoto) => Promise<PaidAnswer>;

/** Hold, then send: nothing may come between the two. */
export const holdThenSend = (send: PaidSender): PaidDoor => async ({ body, sha256, worstCaseMicros, ledger }) =>
  await ledger.reserve(sha256, worstCaseMicros) ? { sent: true, reply: await send(body).catch(() => null) } : { sent: false, why: 'spend-cap' };

export interface AskOptions {
  readonly directory: string | null; readonly place: QualityPlace; readonly use: QualityUse; readonly typedLimitMicros?: number;
  /** Nobody sits at this run: it sends only photos that never left before. */
  readonly unattended: boolean;
  readonly people: Pick<PeopleBeforeSending, 'look'>;
  /** Which photos left before; null keeps no such record, and then an unattended run sends nothing. */
  readonly photos: SentPhotos | null;
  /** The folder the spending record is kept for, its tool's name, and the shared record of all spending; null reads none. */
  readonly record: Readonly<{ folder: string; tool: 'paid-outline' | 'clean-plate'; shared: string | null }>;
}
export interface PaidDoorOptions extends Omit<AskOptions, 'record'> {
  readonly record: Omit<AskOptions['record'], 'tool'>;
  /** Tests stand in for the provider here. */
  readonly send?: PaidSender;
}

/** `ok` with the way to take the photo's mark back, for a call that did not leave after all. */
export type MayLeave = { readonly ok: true; readonly takeBack: () => Promise<void> } | { readonly ok: false; readonly why: PaidRefusal };
export type AskToLeave = (photo: { readonly bytes: Uint8Array; readonly sha256: string; readonly worstCaseMicros: number; readonly committedMicros: () => number }) => Promise<MayLeave>;

/** Every question before a photo, or a crop of it, may leave. It ends by marking the photo as leaving, so the caller sends next. */
export function askBeforeSending(options: AskOptions): AskToLeave {
  let recordChecked = false;
  const clear = new Set<string>();
  return async photo => {
    const no = (why: PaidRefusal): MayLeave => ({ ok: false, why });
    if (createHash('sha256').update(photo.bytes).digest('hex') !== photo.sha256) return no('source-changed');
    const refused = async (): Promise<PaidRefusal | null> => {
      const answer = await maySend(options);
      if (!answer.ok) return 'choice-changed';
      if (options.unattended && !options.photos) return 'spending-record-unreadable';
      const before = await options.photos?.readAny(photo.sha256);
      // Only a yes given after that call allows another one: it was given to the words that say it may cost twice.
      if (before?.state === 'unclear' && !(answer.by === 'saved' && Date.parse(answer.at!) > Date.parse(before.at))) return 'no-clear-answer-before';
      if (options.unattended && before) return 'sent-before';
      return photo.committedMicros() + photo.worstCaseMicros > answer.limitMicros ? 'spend-cap' : null;
    };
    if (!recordChecked) {
      const record = await checkRecord(options.record, photo.committedMicros());
      if (record) return no(record);
      recordChecked = true;
    }
    const early = await refused();
    if (early) return no(early);
    if (!clear.has(photo.sha256)) {
      const people = await options.people.look(photo.bytes);
      if (people !== 'clear') return no(people === 'check-failed' ? 'people-check-failed' : people);
      clear.add(photo.sha256);
      // Asked again: the look takes seconds, and the person may have said no meanwhile.
      const late = await refused();
      if (late) return no(late);
    }
    if (!options.photos) return { ok: true, takeBack: async () => undefined };
    try {
      const takeBack = await options.photos.leaving(photo.sha256, options.record.folder, options.unattended);
      return takeBack ? { ok: true, takeBack } : no('sent-before');
    } catch { return no('spending-record-unreadable'); }
  };
}

/**
 * Asks everything for one photo and sends it, one photo at a time: the whole of the limit that is left must cover the call,
 * and a call that turns out dearer than its hold is known before the next one starts.
 */
export function openPaidDoor(options: PaidDoorOptions): PaidDoor {
  const through = holdThenSend(options.send ?? sendViaAiKeys), ask = askBeforeSending({ ...options, record: { ...options.record, tool: 'paid-outline' } });
  let turn: Promise<unknown> = Promise.resolve();
  const one: PaidDoor = async photo => {
    const may = await ask({ ...photo, committedMicros: photo.ledger.committedMicros });
    if (!may.ok) return { sent: false, why: may.why };
    const answer = await through(photo);
    if (!answer.sent || answer.reply?.httpStatus === 0) await may.takeBack().catch(() => undefined);
    return answer;
  };
  return photo => { const next = turn.then(() => one(photo)); turn = next.catch(() => undefined); return next; };
}

/**
 * The shared record knows more spending of this folder than the folder's own record: that one was lost, or its folder made
 * again under the same name, and its limit cannot be kept. A run that was stopped between writing the two is not that: its
 * charge stands in the folder's record, and the hold it left open in the shared one is closed first.
 */
async function checkRecord({ folder, tool, shared }: AskOptions['record'], committedMicros: number): Promise<PaidRefusal | null> {
  if (shared === null) return null;
  try { await closeSharedHolds(join(shared, 'uncapped-spend.jsonl'), join(folder, 'spend-ledger.jsonl')); } catch { return 'spending-record-unreadable'; }
  const { calls, unreadable } = await readSpendRecords(shared, { receipts: false }), run = spendRunKey(folder);
  if (unreadable) return 'spending-record-unreadable';
  return calls.filter(call => call.tool === tool && call.run === run).reduce((sum, call) => sum + countedMicros(call), 0) <= committedMicros ? null : 'spending-record-missing';
}

/** Today's `--paid-outline --spend-cap`, for as long as the choice is switched off. */
export function doorBeforeTheChoice(): PaidDoor {
  if (QUALITY_CHOICE_ON) throw new Error('Paid sending goes through the quality choice.');
  return holdThenSend(sendViaAiKeys);
}

/**
 * Sends one body through the key wrapper, the only sanctioned way to reach a provider key. The key exists only inside
 * the wrapped child (`paidOutlineChild.ts`); this process never reads it.
 */
const sendViaAiKeys: PaidSender = async body => {
  const { buildAiKeysCommand, sanitizedOrchestratorEnv } = await import('../engine-eval/imggenCoreFlowPilot');
  const spec = buildAiKeysCommand('gemini', fileURLToPath(new URL('../catalogue/paidOutlineChild.ts', import.meta.url)));
  const child = promisify(execFile)(spec.executable, [...spec.args], { env: sanitizedOrchestratorEnv(process.env), timeout: 180_000, maxBuffer: 96 * 1024 * 1024 });
  // A wrapper that ends at once closes its input; the exit code below says what happened.
  child.child.stdin?.on('error', () => undefined);
  child.child.stdin?.end(JSON.stringify(body));
  const answer = await child.catch((error: unknown) => { if (nothingLeft(error)) return null; throw error; });
  if (answer === null) return { httpStatus: 0, body: null };
  const { stdout } = answer;
  const parsed: unknown = JSON.parse(stdout.trim().split('\n').at(-1)!);
  if (!isRecord(parsed) || typeof parsed.httpStatus !== 'number') throw new Error('Paid outline call returned no status.');
  return { httpStatus: parsed.httpStatus, body: parsed.body };
};

/** Whether the key wrapper is installed. Whether it holds a key is known only from the first call. */
export async function paidServiceReady(): Promise<boolean> {
  const [{ access }, { buildAiKeysCommand }] = await Promise.all([import('node:fs/promises'), import('../engine-eval/imggenCoreFlowPilot')]);
  return access(buildAiKeysCommand('gemini', '').executable).then(() => true, () => false);
}
