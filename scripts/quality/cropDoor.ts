import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CLEAN_PLATE } from '@/lib/run/quality/choice';
import { qualityAfter, type CropsStopped } from '@/lib/run/quality/words';
import type { FinishedQuality, RunQuality } from './choose';
import type { AskToLeave, PaidRefusal } from './paidDoor';
import type { PeopleBeforeSending } from './peopleBeforeSending';

export interface CropLeaves {
  ask(worstCaseMicros: number, committedMicros: number): Promise<boolean>;
  ended(how: 'never-left' | 'answered' | 'unclear', reason?: string, price?: PriceTrouble): Promise<void>;
  unusable(): void;
  readonly why: PaidRefusal | undefined;
}

export interface CropDoor {
  readonly folder: string;
  photo(photo: { readonly name: string; readonly path: string; readonly sha256: string }): CropLeaves;
  readonly sent: ReadonlySet<string>;
  readonly unclear: ReadonlySet<string>;
  readonly unusable: ReadonlySet<string>;
  readonly unclearMicros: () => number;
  readonly kept: ReadonlyMap<string, PaidRefusal>;
  readonly stopped: () => boolean;
  readonly refusals: readonly string[];
}

export const PRICE = { unread: 'charge-unconfirmed', more: 'cost-more-than-held' } as const;
type PriceTrouble = typeof PRICE[keyof typeof PRICE];
const REFUSED = /^gemini-http-(401|402|403|429)/u;

export function openCropDoor(options: { readonly folder: string; readonly ask: AskToLeave; readonly answered: (sha256: string, root: string) => Promise<void> }): CropDoor {
  const sent = new Set<string>(), unclear = new Set<string>(), unusable = new Set<string>(), kept = new Map<string, PaidRefusal>(), refusals: string[] = [];
  let unclearMicros = 0, ended = false;
  return {
    folder: options.folder, sent, unclear, unusable, kept, refusals, unclearMicros: () => unclearMicros, stopped: () => ended,
    photo({ name, path, sha256 }) {
      let why: PaidRefusal | undefined, holdMicros = 0, takeBack = async (): Promise<void> => undefined;
      return {
        get why() { return why; },
        unusable() { unusable.add(name); },
        async ask(worstCaseMicros, committedMicros) {
          if (ended) return false;
          const may = await options.ask({ bytes: await readFile(path), sha256, worstCaseMicros, committedMicros: () => committedMicros });
          why = may.ok ? undefined : may.why;
          if (may.ok) { takeBack = may.takeBack; holdMicros = worstCaseMicros; return true; }
          if (!sent.has(name)) kept.set(name, may.why);
          return false;
        },
        async ended(how, reason, price) {
          for (const why of [reason, price]) if (why) refusals.push(why);
          ended ||= how === 'unclear' || price !== undefined || REFUSED.test(reason ?? '');
          if (how === 'never-left') return takeBack().catch(() => undefined);
          sent.add(name);
          if (how === 'answered' && reason !== undefined && !REFUSED.test(reason)) unusable.add(name); else unusable.delete(name);
          if (how === 'unclear') { unclear.add(name); unclearMicros += holdMicros; } else await options.answered(sha256, options.folder);
        },
      };
    },
  };
}

export type CropRecord = FinishedQuality & {
  readonly kept?: Readonly<Record<string, PaidRefusal>>; readonly unclear?: readonly string[]; readonly unclearMicros?: number; readonly refusals?: readonly string[];
  readonly unusable?: readonly string[]; readonly overLimit?: number; readonly notTried?: number; readonly stoppedBy?: CropsStopped;
};

type Spend = { readonly settledMicros: number; readonly stopped: boolean };
/** The record of a run that sent crops. `denied` photos found no room in the limit, or a stop: of the calls, or because of `endedBy`. */
export function cropRecord(record: RunQuality['record'], door: CropDoor, spend: Spend, denied: number, endedBy?: PaidRefusal): CropRecord {
  const stoppedBy: CropsStopped | undefined = door.refusals.includes(PRICE.more) ? 'cost-more' : door.sent.size && door.refusals.includes('missing-gemini-key') ? 'no-key'
    : denied && spend.stopped && !door.stopped() && !door.refusals.length ? 'earlier' : undefined;
  return { ...record, sent: [...door.sent], spentMicros: spend.settledMicros, kept: Object.fromEntries(door.kept), unclear: [...door.unclear], unclearMicros: door.unclearMicros(), refusals: [...new Set(door.refusals)],
    ...(door.unusable.size ? { unusable: [...door.unusable] } : {}), ...(stoppedBy ? { stoppedBy } : {}),
    ...(denied ? spend.stopped || door.stopped() || endedBy !== undefined && endedBy !== 'spend-cap' ? { notTried: denied } : { overLimit: denied } : {}) };
}

export function endedCropRecord(record: RunQuality['record'], door: CropDoor, spend: Spend, photos: { readonly all: readonly string[]; readonly done: readonly string[] }, endedBy?: PaidRefusal): CropRecord {
  return cropRecord(record, door, spend, photos.all.filter(name => !photos.done.includes(name) && !door.kept.has(name)).length, endedBy);
}

export function cropLines(record: CropRecord): string[] {
  const kept = Object.values(record.kept ?? {}), count = (...why: PaidRefusal[]) => kept.filter(item => why.includes(item)).length;
  const refused = record.refusals?.map(reason => REFUSED.exec(reason)?.[1]).find(Boolean);
  return qualityAfter({ crops: true, sent: record.sent?.length ?? 0, spentMicros: record.spentMicros ?? 0, limitMicros: record.limitMicros ?? 0, pictures: 0, unusable: record.unusable?.length ?? 0,
    ...(record.stoppedBy ? { cropsStopped: record.stoppedBy } : {}),
    ...(record.typedFlag ? { flag: record.typedFlag } : {}), ...(refused ? { refusedWith: Number(refused) } : {}), ...(record.refusals?.includes('missing-gemini-key') ? { notSetUp: true as const } : {}), ...(record.refusals?.includes(PRICE.unread) ? { costUnread: true as const } : {}),
    people: count('person-or-unsure', 'people-check-failed'), overLimit: (record.overLimit ?? 0) + count('spend-cap'),
    unanswered: (record.unclear?.length ?? 0) + count('no-clear-answer-before'), unansweredMicros: count('no-clear-answer-before') ? 0 : record.unclearMicros ?? 0,
    sentBefore: count('sent-before'), choiceChanged: count('choice-changed'), recordMissing: count('spending-record-missing'), recordUnreadable: count('spending-record-unreadable'),
    stopped: record.notTried ?? 0 });
}

export async function openRunCropDoor(sending: NonNullable<RunQuality['sending']>, folder: string, stand: { readonly people?: PeopleBeforeSending; readonly shared?: string | null; readonly sentPhotos?: string } = {}):
Promise<CropDoor & { close(): Promise<void> }> {
  const [{ askBeforeSending }, { openPeopleBeforeSending }, { sentPhotos }, { machineSpendDirectory, machineSpendLogPath }] = await Promise.all([
    import('./paidDoor'), import('./peopleBeforeSending'), import('./sentPhotos'), import('../spendTotal/read')]);
  const people = stand.people ?? openPeopleBeforeSending(), machine = machineSpendLogPath() === null ? null : machineSpendDirectory();
  const kept = stand.sentPhotos ?? (machine && join(machine, 'quality-sent')), photos = kept ? sentPhotos(kept, CLEAN_PLATE.sends) : null;
  const ask = askBeforeSending({ ...sending, use: CLEAN_PLATE, people, photos, record: { folder, tool: 'clean-plate', shared: stand.shared !== undefined ? stand.shared : machine } });
  return Object.assign(openCropDoor({ folder, ask, answered: async (sha256, root) => { await photos?.answered(sha256, root); } }), { close: () => people.close() });
}
