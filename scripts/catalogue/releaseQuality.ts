import { join } from 'node:path';
import { reasonCodeOf } from '@/lib/run/contract/outcomes';
import { PAID_CUTOUT, type QualityStanding } from '@/lib/run/quality/choice';
import { QUALITY_PROGRESS, qualityAfter, type NotOffered } from '@/lib/run/quality/words';
import { folderPlace, readQualityStanding } from '../quality/choiceStore';
import { choosePorts, chooseQuality, type ChoosePorts, type FinishedQuality, type RunQuality } from '../quality/choose';
import type { PaidDoorOptions } from '../quality/paidDoor';
import type { PeopleBeforeSending } from '../quality/peopleBeforeSending';
import type { MethodRunRow } from './methodRun';
import type { PaidOutlineOutcome, PaidOutlinePhoto, PaidOutlineSummary } from './paidOutline';

type Asked = Readonly<{ input: string; recursive?: boolean; paidOutlineCapMicros?: number; qualityFlag?: 'ask' | 'mac' }>;

/** The quality choice for one catalogue release (`quality/choose.ts`). */
export const chooseReleaseQuality = ({ input, recursive, paidOutlineCapMicros, qualityFlag }: Asked, world?: ChoosePorts): Promise<RunQuality> =>
  chooseQuality({ input, use: PAID_CUTOUT, ...(recursive ? { recursive } : {}), ...(qualityFlag ? { qualityFlag } : {}),
    ...(paidOutlineCapMicros === undefined ? {} : { typed: { flag: '--paid-outline', limitMicros: paidOutlineCapMicros } }) }, world);

/** What a dry run says: the saved answer, and that a run a person starts may send although this plan sends nothing. */
export async function plannedReleaseQuality(options: Asked, directory: string | null = choosePorts.directory): Promise<{ readonly saved: QualityStanding['standing']; readonly limitMicros?: number; readonly mayBeSent: boolean }> {
  const saved = await readQualityStanding(directory, await folderPlace(options.input), PAID_CUTOUT);
  const mayBeSent = !options.recursive && options.qualityFlag !== 'mac' && (saved.standing === 'best' || options.paidOutlineCapMicros !== undefined && saved.standing === 'none');
  return { saved: saved.standing, ...(saved.standing === 'best' ? { limitMicros: saved.limitMicros } : {}), mayBeSent };
}

interface FinishedRow { readonly source: string; readonly status: string; readonly draft?: { readonly stage: string }; readonly prepareReasons: readonly string[]; readonly methodReasons: readonly string[] }
/**
 * Photos of a release that nothing new is sent for. `finished`: this computer made a picture; one Prepare could not cut out
 * does not count, unless a person accepted it (`accepted`). `people`: a stage named a person, an animal or a lived-in scene,
 * or could not check for people.
 */
export function photosThatStay(rows: readonly FinishedRow[], accepted: Iterable<string> = []): { readonly finished: ReadonlySet<string>; readonly people: ReadonlySet<string> } {
  const cutOut = (row: FinishedRow) => row.draft && (row.draft.stage !== 'prepare' || !row.prepareReasons.some(reason => reasonCodeOf(reason) === 'outline-uncertain' || reasonCodeOf(reason) === 'not-cut-out'));
  const seen = (reason: string) => /person|people|animal|lifestyle/iu.test(reason) || ['person-in-photo', 'scene-photo'].includes(reasonCodeOf(reason) ?? '');
  return { finished: new Set([...rows.filter(row => row.status === 'released' || cutOut(row)).map(row => row.source), ...accepted]),
    people: new Set(rows.filter(row => [...row.prepareReasons, ...row.methodReasons].some(seen)).map(row => row.source)) };
}

const said = (photo: PaidOutlinePhoto) => photo.status === 'admitted' ? QUALITY_PROGRESS.picture : photo.status === 'outcome-unknown' && !photo.earlier ? QUALITY_PROGRESS.unanswered
  : photo.left ? QUALITY_PROGRESS.unusable : QUALITY_PROGRESS.stayed;

/** The release's paid cut-outs, or with no cap only the answers already paid for. */
export async function runReleaseOutlines(options: {
  readonly input: string; readonly out: string; readonly rows: readonly MethodRunRow[]; readonly capMicros?: number; readonly maxPhotos?: number;
  /** The choice was read for this run, also when nothing may be sent: its own lines say what happens. */
  readonly chosen?: boolean; readonly quality?: RunQuality['sending']; readonly stay?: ReturnType<typeof photosThatStay>;
}, stand: { readonly people?: PeopleBeforeSending; readonly send?: PaidDoorOptions['send']; readonly shared?: string | null; readonly sentPhotos?: string } = {}): Promise<PaidOutlineOutcome> {
  const { chosen, quality, stay, ...rest } = options;
  const [{ runPaidOutline }, { NANO_BANANA_3_OUTLINE_PRICING }, { doorBeforeTheChoice, openPaidDoor }, { openPeopleBeforeSending }, { sentPhotos }, { machineSpendDirectory, machineSpendLogPath }] = await Promise.all([
    import('./paidOutline'), import('./paidOutlineSpend'), import('../quality/paidDoor'), import('../quality/peopleBeforeSending'), import('../quality/sentPhotos'), import('../spendTotal/read')]);
  const common = { ...rest, pricing: NANO_BANANA_3_OUTLINE_PRICING };
  const log = (line: string) => console.error(line);
  if (options.capMicros === undefined) return runPaidOutline({ ...common, ...(chosen ? {} : { log }) });
  if (!quality) return runPaidOutline({ ...common, log, door: doorBeforeTheChoice() });
  const people = stand.people ?? openPeopleBeforeSending(), machine = machineSpendLogPath() === null ? null : machineSpendDirectory();
  const kept = stand.sentPhotos ?? (machine && join(machine, 'quality-sent')), photos = kept ? sentPhotos(kept, PAID_CUTOUT.sends) : null;
  try {
    return await runPaidOutline({ ...common, concurrency: 1, ...stay, ...(photos ? { photos } : {}), done: photo => log(said(photo)(photo.source)),
      door: openPaidDoor({ ...quality, use: PAID_CUTOUT, people, photos, record: { folder: join(options.out, 'outline'), shared: stand.shared !== undefined ? stand.shared : machine },
        ...(stand.send ? { send: stand.send } : {}) }) });
  } finally { await people.close(); }
}

type LineRow = FinishedRow & { readonly paidOutline?: true };

/** Held photos that were never offered to Google, by why. The rest are in the outline's own list. */
function notOffered(paid: PaidOutlineSummary, rows: readonly LineRow[]): Partial<Record<NotOffered, readonly string[]>> {
  const offered = new Set(paid.photos.map(photo => photo.source)), { finished, people } = photosThatStay(rows);
  const left: Record<NotOffered, string[]> = { 'has-picture': [], person: [], 'other-reason': [] };
  for (const { source, status } of rows) {
    if (status !== 'released' && !offered.has(source)) left[people.has(source) ? 'person' : finished.has(source) ? 'has-picture' : 'other-reason'].push(source);
  }
  return left;
}

/** The lines after a run that was allowed to send. */
export function releaseQualityLines(paid: PaidOutlineSummary, rows: readonly LineRow[], record?: FinishedQuality): string[] {
  const because = (...reasons: string[]) => paid.photos.filter(photo => photo.reason !== undefined && reasons.includes(photo.reason) && !photo.earlier).length;
  const unanswered = paid.photos.filter(photo => photo.status === 'outcome-unknown').length;
  const refused = paid.photos.map(photo => /^provider-http-(401|402|403|429)$/u.exec(photo.reason ?? '')?.[1]).find(Boolean);
  return qualityAfter({ sent: paid.sent, spentMicros: paid.spend.ledgerMicros, limitMicros: paid.spend.capMicros, pictures: rows.filter(row => row.paidOutline).length,
    ...(record?.typedFlag ? { flag: record.typedFlag } : {}),
    unusable: paid.photos.filter(photo => photo.left && (photo.status === 'refused' || photo.status === 'failed') && !(refused && photo.reason === `provider-http-${refused}`)).length,
    ...(because('missing-key') ? { notSetUp: true as const } : {}), ...(paid.photos.some(photo => photo.costUnread) ? { costUnread: true as const } : {}), ...(refused ? { refusedWith: Number(refused) } : {}),
    people: because('person-or-unsure', 'people-check-failed'), overLimit: because('spend-cap'), unanswered, unansweredMicros: unanswered * paid.spend.reservePerPhotoMicros,
    sentBefore: because('sent-before'), choiceChanged: because('choice-changed'), recordMissing: because('spending-record-missing'), recordUnreadable: because('spending-record-unreadable'),
    stopped: paid.photos.filter(photo => photo.status === 'not-sent' && photo.reason !== 'spend-cap' && photo.reason !== 'photo-limit').length, notOffered: notOffered(paid, rows) });
}
