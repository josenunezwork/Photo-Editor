/**
 * The scripted group run's report: five numbers, each from the source that cannot be the page's own word about itself
 * where that is possible.
 *
 * - Photos named on the card: the page record's names, matched to the seed's held photos by picture number.
 * - Sent before release and sent after Stop: the stand-in journal's `sent` entries (one per photo, at its first planner
 *   turn), placed against the page's press times. The journal and the page run on one machine and one wall clock.
 * - Engine results taken by bulk Keep: the photos whose project head moved across the Keep All press (page record).
 * - Spent: the page's own figure, the journal's reported sum for the tasks the set's ledger lists, and the ledger's
 *   settled figure, compared as the page formats money. An aborted (stopped) turn leaves an unconfirmed hold in the
 *   ledger and reports nothing in the journal, so unconfirmed money is shown apart and never compared as spent.
 *
 * Pure: run.ts gathers the inputs.
 */
import { formatGeneralImageMoney } from '@/lib/automation/generalImage/money';
import type { GeneralImageSpendLedgerSnapshot } from '@/lib/automation/generalImage/types';
import type { StandinJournalEntry } from './journal';

/** What the page helper's `record()` returns (pageRun.ts); the agent writes it to page.json. */
export interface StandinPageRecord {
  readonly version: 1;
  readonly origin: string;
  /** The page's engine state when the record was taken; `replay` for the stand-in. */
  readonly engineState: string;
  /** Whether the page showed the stand-in's own words (card line, spend line or chip tip) during the run. */
  readonly standInShown: boolean;
  readonly seed: Readonly<{
    mode: string;
    projectId: string;
    heldRefIds: readonly string[];
    readyRefIds: readonly string[];
    reason: string;
    /** Stand-in picture index (0-based) by ref id. */
    pictureIndex: Readonly<Record<string, number>>;
  }> | null;
  /** The held photo the single Ask fix was made on (the first held one). */
  readonly keptRefId: string | null;
  /** Wall-clock milliseconds of each press the report places journal entries against. */
  readonly marks: Readonly<{ approve?: number; release?: number; stop?: number; keepAll?: number }>;
  /** The names the card listed under Show Names, as shown. */
  readonly cardNames: readonly string[] | null;
  readonly keepAll: Readonly<{ offered: boolean; enabled: boolean; changedRefIds: readonly string[] }> | null;
  /** Money as the page wrote it: the card's spent line and the set's Reserved · Spent · Remaining line. */
  readonly spend: Readonly<{ card: string | null; setLine: string | null }>;
  /** Assignment ids the page asked the engine's ledger about, read from the page's own request log. */
  readonly assignmentIds: readonly string[];
  /** Page errors the driver recorded. */
  readonly errors: readonly string[];
}

export interface FlowNumber {
  readonly label: string;
  readonly value: number | null;
  readonly expected: number;
  readonly ok: boolean;
  readonly note: string;
}

export interface FlowSpend {
  readonly page: string | null;
  readonly journal: string;
  readonly ledger: string | null;
  readonly unconfirmed: string | null;
  readonly ok: boolean;
}

export interface FlowReport {
  readonly ok: boolean;
  readonly named: FlowNumber;
  readonly sentBeforeRelease: FlowNumber;
  readonly sentAfterStop: FlowNumber;
  readonly keptByBulkKeep: FlowNumber;
  readonly spend: FlowSpend;
  /** Further checks: each must hold for the run to pass. */
  readonly checks: readonly Readonly<{ name: string; ok: boolean; detail: string }>[];
  readonly maxInFlight: number;
  readonly sentTotal: number;
}

const STANDIN_NAME = /standin-(\d{2,})/i;

/** The picture index a shown name carries (`standin-07` is index 6), or null. */
export function pictureIndexOfName(name: string): number | null {
  const match = STANDIN_NAME.exec(name);
  return match ? Number(match[1]) - 1 : null;
}

/** The first dollar amount in a line of page text, as written (`$0.033`), or null. */
export function moneyIn(text: string | null, after?: RegExp): string | null {
  if (!text) return null;
  const from = after ? text.search(after) : 0;
  if (from < 0) return null;
  return /\$\d[\d,]*(?:\.\d+)?/.exec(text.slice(from))?.[0] ?? null;
}

/** The page's spent figure: the set's line (`Spent $x`) when present, else the card's (`$x spent`). */
export function pageSpent(spend: StandinPageRecord['spend']): string | null {
  return moneyIn(spend.setLine, /Spent\s/) ?? moneyIn(spend.card);
}

const sentIn = (entries: readonly StandinJournalEntry[], from: number, to: number) =>
  entries.filter(entry => entry.sent && entry.t >= from && entry.t < to);

function number(label: string, value: number | null, expected: number, note: string): FlowNumber {
  return { label, value, expected, ok: value === expected, note };
}

export function computeFlowReport(
  page: StandinPageRecord,
  journal: readonly StandinJournalEntry[],
  ledgers: readonly GeneralImageSpendLedgerSnapshot[],
): FlowReport {
  const checks: { name: string; ok: boolean; detail: string }[] = [];
  const check = (name: string, ok: boolean, detail: string) => { checks.push({ name, ok, detail }); };
  const { approve, release, stop, keepAll } = page.marks;
  const sent = journal.filter(entry => entry.sent);

  // 1. Names on the card: exactly the held photos other than the one fixed by hand.
  const held = page.seed?.heldRefIds ?? [];
  const indexOf = (refId: string) => page.seed?.pictureIndex[refId] ?? null;
  const expectedIndices = held.filter(refId => refId !== page.keptRefId).map(indexOf).filter((index): index is number => index !== null).sort((a, b) => a - b);
  const shownIndices = (page.cardNames ?? []).map(pictureIndexOfName);
  const recognised = shownIndices.every(index => index !== null);
  const shownSorted = (shownIndices.filter(index => index !== null) as number[]).sort((a, b) => a - b);
  const sameSet = recognised && shownSorted.length === expectedIndices.length && shownSorted.every((index, at) => index === expectedIndices[at]);
  const namedCount = page.cardNames === null ? null : page.cardNames.length;
  const named: FlowNumber = {
    ...number('photos named on the card', namedCount, expectedIndices.length,
      page.cardNames === null ? 'names were not read' : !recognised ? 'a name is not a stand-in picture name' : sameSet ? 'the other held photos, exactly' : 'not the other held photos'),
    ok: namedCount === expectedIndices.length && sameSet && expectedIndices.length > 0,
  };

  // 2 and 3. Sends placed against the presses.
  const beforeRelease = approve === undefined || release === undefined ? null : sentIn(journal, approve, release).length;
  const sentBeforeRelease = number('sent before release', beforeRelease, 1, release === undefined ? 'release was not pressed' : `${String(beforeRelease)} sent between approve and release`);
  const afterStop = stop === undefined ? null : sent.filter(entry => entry.t > stop).length;
  const inFlightAtStop = stop === undefined ? 0 : sent.filter(entry => entry.t <= stop && (approve === undefined || entry.t >= approve)).length;
  const sentAfterStop = number('sent after Stop', afterStop, 0, stop === undefined ? 'Stop was not pressed' : `${inFlightAtStop.toString()} group photos sent before Stop`);

  // 4. Bulk Keep never takes an engine result.
  const bulk = page.keepAll;
  const keptByBulkKeep = number('engine results taken by Keep All', bulk === null ? null : bulk.changedRefIds.length, 0,
    bulk === null ? 'Keep All was not tried' : !bulk.offered ? 'not offered' : !bulk.enabled ? 'offered but disabled' : `pressed at ${String(keepAll)}`);

  // 5. Money: the page, the journal and the ledger, as the page formats it.
  const taskIds = new Set(ledgers.flatMap(ledger => ledger.calls.map(call => call.taskId)));
  const journalMicros = taskIds.size > 0
    ? journal.filter(entry => taskIds.has(entry.taskId)).reduce((sum, entry) => sum + entry.reportedMicros, 0)
    : journal.filter(entry => approve !== undefined && entry.t >= approve).reduce((sum, entry) => sum + entry.reportedMicros, 0);
  const settled = ledgers.length > 0 ? ledgers.reduce((sum, ledger) => sum + ledger.settledMicros + (ledger.unmatchedMicros ?? 0), 0) : null;
  const unconfirmed = ledgers.length > 0 ? ledgers.reduce((sum, ledger) => sum + ledger.unconfirmedMicros + ledger.heldMicros, 0) : null;
  const shown = pageSpent(page.spend);
  const journalMoney = formatGeneralImageMoney(journalMicros);
  const ledgerMoney = settled === null ? null : formatGeneralImageMoney(settled);
  const spend: FlowSpend = {
    page: shown, journal: journalMoney, ledger: ledgerMoney,
    unconfirmed: unconfirmed === null ? null : formatGeneralImageMoney(unconfirmed),
    ok: shown !== null && shown === journalMoney && (ledgerMoney === null || ledgerMoney === journalMoney),
  };

  check('the page is the stand-in', page.engineState === 'replay', `engine state ${page.engineState}`);
  check('the stand-in said so on screen', page.standInShown, page.standInShown ? 'stand-in words seen' : 'no stand-in words seen');
  check('the page is on 127.0.0.1', /^http:\/\/127\.0\.0\.1:\d+$/.test(page.origin), page.origin);
  check('the seed was a real run', page.seed?.mode === 'real-run', `mode ${page.seed?.mode ?? 'none'}`);
  check('one photo sent before approval (the single Ask fix)', approve !== undefined && sent.filter(entry => entry.t < approve).length === 1,
    approve === undefined ? 'approve was not pressed' : `${sent.filter(entry => entry.t < approve).length.toString()} sent before approve`);
  const maxInFlight = journal.reduce((max, entry) => Math.max(max, entry.kind === 'aborted' ? 0 : entry.inFlight), 0);
  check('at most two answers outstanding at once', maxInFlight <= 2, `max ${maxInFlight.toString()}`);
  const picturesSent = sent.filter(entry => entry.pictureIndex !== null).map(entry => entry.pictureIndex!);
  check('no photo sent twice', new Set(picturesSent).size === picturesSent.length, `${picturesSent.length.toString()} decoded sends`);
  check('the set ledger was read', ledgers.length > 0, `${ledgers.length.toString()} assignment(s)`);
  check('no page errors', page.errors.length === 0, page.errors.slice(0, 3).join(' | ') || 'none');

  const ok = named.ok && sentBeforeRelease.ok && sentAfterStop.ok && keptByBulkKeep.ok && spend.ok && checks.every(item => item.ok);
  return { ok, named, sentBeforeRelease, sentAfterStop, keptByBulkKeep, spend, checks, maxInFlight, sentTotal: sent.length };
}

const mark = (ok: boolean) => (ok ? 'ok  ' : 'FAIL');

export function formatFlowReport(report: FlowReport): string {
  const row = (item: FlowNumber) => `${mark(item.ok)} ${item.label.padEnd(34)} ${String(item.value ?? '-').padStart(3)}   (expected ${item.expected.toString()})   ${item.note}`;
  const { spend } = report;
  return [
    row(report.named),
    row(report.sentBeforeRelease),
    row(report.sentAfterStop),
    row(report.keptByBulkKeep),
    `${mark(spend.ok)} ${'spent'.padEnd(34)} page ${spend.page ?? '-'} | engine journal ${spend.journal} | engine ledger ${spend.ledger ?? '-'}   (held, not spent: ${spend.unconfirmed ?? '-'})`,
    ...report.checks.map(item => `${mark(item.ok)} ${item.name}: ${item.detail}`),
    report.ok ? 'PASS' : 'FAIL',
  ].join('\n');
}
