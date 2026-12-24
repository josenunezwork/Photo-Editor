import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CLEAN_PLATE } from '@/lib/run/quality/choice';
import { qualityAfter } from '@/lib/run/quality/words';
import type { FinishedQuality, RunQuality } from './choose';
import type { AskToLeave, PaidRefusal } from './paidDoor';
import type { PeopleBeforeSending } from './peopleBeforeSending';

/**
 * The same door for the crops of `catalogue:fix`. Their spending record holds and sends in one step (`generate` in
 * `catalogue/generatedCleanPlateSpend.ts`), so it is handed this and asks it right before the hold.
 */
export interface CropLeaves {
  /** Asks everything about the whole photo the crop is from, and marks it as leaving. */
  ask(worstCaseMicros: number, committedMicros: number): Promise<boolean>;
  /** What came of the call: nothing left the computer, an answer came back, or neither is known. */
  ended(how: 'never-left' | 'answered' | 'unclear', reason?: string): Promise<void>;
  /** Why the last `ask` was refused. */
  readonly why: PaidRefusal | undefined;
}

export interface CropDoor {
  readonly folder: string;
  photo(photo: { readonly name: string; readonly path: string; readonly sha256: string }): CropLeaves;
  /** What the run says and reports: photos a crop of which left, and why others stayed. */
  readonly sent: ReadonlySet<string>;
  readonly unclear: ReadonlySet<string>;
  /** What the calls without a clear answer may have cost. */
  readonly unclearMicros: () => number;
  readonly kept: ReadonlyMap<string, PaidRefusal>;
  /** Nothing more leaves in this run. */
  readonly stopped: () => boolean;
  /** Why a call was refused, such as `gemini-http-403` or `missing-gemini-key`, or `charge-unconfirmed`. */
  readonly refusals: readonly string[];
}

/** After these nothing more leaves in this run, as with whole photos: a refused account, a busy service, a cost nobody can read. */
const ENDS_SENDING = /^(?:gemini-http-(?:401|402|403|429)|charge-unconfirmed)/u;

export function openCropDoor(options: { readonly folder: string; readonly ask: AskToLeave; readonly answered: (sha256: string, root: string) => Promise<void> }): CropDoor {
  const sent = new Set<string>(), unclear = new Set<string>(), kept = new Map<string, PaidRefusal>(), refusals: string[] = [];
  let unclearMicros = 0, ended = false;
  return {
    folder: options.folder, sent, unclear, kept, refusals, unclearMicros: () => unclearMicros, stopped: () => ended,
    photo({ name, path, sha256 }) {
      let why: PaidRefusal | undefined, holdMicros = 0, takeBack = async (): Promise<void> => undefined;
      return {
        get why() { return why; },
        async ask(worstCaseMicros, committedMicros) {
          if (ended) return false;
          const may = await options.ask({ bytes: await readFile(path), sha256, worstCaseMicros, committedMicros: () => committedMicros });
          why = may.ok ? undefined : may.why;
          if (may.ok) { takeBack = may.takeBack; holdMicros = worstCaseMicros; return true; }
          // A photo whose first crop left is a sent one, also when its second try was not allowed.
          if (!sent.has(name)) kept.set(name, may.why);
          return false;
        },
        async ended(how, reason) {
          if (reason) refusals.push(reason);
          ended ||= how === 'unclear' || ENDS_SENDING.test(reason ?? '');
          if (how === 'never-left') return takeBack().catch(() => undefined);
          sent.add(name);
          if (how === 'unclear') { unclear.add(name); unclearMicros += holdMicros; } else await options.answered(sha256, options.folder);
        },
      };
    },
  };
}

export type CropRecord = FinishedQuality & {
  readonly kept?: Readonly<Record<string, PaidRefusal>>; readonly unclear?: readonly string[]; readonly unclearMicros?: number; readonly refusals?: readonly string[];
  readonly overLimit?: number; readonly notTried?: number;
};

/** The record of a run that sent crops. `denied` photos passed every question and found no room in the limit, or a stop. */
export function cropRecord(record: RunQuality['record'], door: CropDoor, spend: { readonly settledMicros: number; readonly stopped: boolean }, denied: number): CropRecord {
  return { ...record, sent: [...door.sent], spentMicros: spend.settledMicros, kept: Object.fromEntries(door.kept), unclear: [...door.unclear], unclearMicros: door.unclearMicros(), refusals: [...new Set(door.refusals)],
    ...(denied ? spend.stopped || door.stopped() ? { notTried: denied } : { overLimit: denied } : {}) };
}

/** The lines after a run that was allowed to send crops. */
export function cropLines(record: CropRecord): string[] {
  const kept = Object.values(record.kept ?? {}), count = (...why: PaidRefusal[]) => kept.filter(item => why.includes(item)).length;
  const refused = record.refusals?.map(reason => /^gemini-http-(401|402|403|429)/u.exec(reason)?.[1]).find(Boolean);
  return qualityAfter({ crops: true, sent: record.sent?.length ?? 0, spentMicros: record.spentMicros ?? 0, limitMicros: record.limitMicros ?? 0, pictures: 0, unusable: 0,
    ...(record.typedFlag ? { flag: record.typedFlag } : {}), ...(refused ? { refusedWith: Number(refused) } : {}), ...(record.refusals?.includes('missing-gemini-key') ? { notSetUp: true as const } : {}), ...(record.refusals?.includes('charge-unconfirmed') ? { costUnread: true as const } : {}),
    people: count('person-or-unsure', 'people-check-failed'), overLimit: (record.overLimit ?? 0) + count('spend-cap'),
    unanswered: (record.unclear?.length ?? 0) + count('no-clear-answer-before'), unansweredMicros: count('no-clear-answer-before') ? 0 : record.unclearMicros ?? 0,
    sentBefore: count('sent-before'), choiceChanged: count('choice-changed'), recordMissing: count('spending-record-missing'), recordUnreadable: count('spending-record-unreadable'),
    stopped: record.notTried ?? 0 });
}

/** The door for one run over a folder, with this computer's people check and records. `folder` holds its spending record. */
export async function openRunCropDoor(sending: NonNullable<RunQuality['sending']>, folder: string, stand: { readonly people?: PeopleBeforeSending; readonly shared?: string | null; readonly sentPhotos?: string } = {}):
Promise<CropDoor & { close(): Promise<void> }> {
  const [{ askBeforeSending }, { openPeopleBeforeSending }, { sentPhotos }, { machineSpendDirectory, machineSpendLogPath }] = await Promise.all([
    import('./paidDoor'), import('./peopleBeforeSending'), import('./sentPhotos'), import('../spendTotal/read')]);
  const people = stand.people ?? openPeopleBeforeSending(), machine = machineSpendLogPath() === null ? null : machineSpendDirectory();
  const kept = stand.sentPhotos ?? (machine && join(machine, 'quality-sent')), photos = kept ? sentPhotos(kept, CLEAN_PLATE.sends) : null;
  const ask = askBeforeSending({ ...sending, use: CLEAN_PLATE, people, photos, record: { folder, tool: 'clean-plate', shared: stand.shared !== undefined ? stand.shared : machine } });
  return Object.assign(openCropDoor({ folder, ask, answered: async (sha256, root) => { await photos?.answered(sha256, root); } }), { close: () => people.close() });
}
