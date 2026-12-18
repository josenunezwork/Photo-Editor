// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { GeneralImageSpendLedgerSnapshot } from '@/lib/automation/generalImage/types';
import type { StandinJournalEntry } from './journal';
import { computeFlowReport, formatFlowReport, moneyIn, pageSpent, pictureIndexOfName, type StandinPageRecord } from './report';

const HELD = ['h0', 'h1', 'h2', 'h3', 'h4', 'h5'];
const READY = ['r0', 'r1', 'r2'];
/** Ready pictures are drawn first (indices 0-2), held ones after (3-8), as the seed draws them. */
const INDEX: Record<string, number> = Object.fromEntries([...READY, ...HELD].map((refId, index) => [refId, index]));
const nameOf = (refId: string) => `standin-${String(INDEX[refId]! + 1).padStart(2, '0')}`;
const T = { fix: 1_000, approve: 10_000, first: 10_200, release: 20_000, second: 20_100, third: 20_150, stop: 40_000, keepAll: 50_000 };

let seq = 0;
function entry(t: number, taskId: string, over: Partial<StandinJournalEntry> = {}): StandinJournalEntry {
  seq += 1;
  return { seq, t, kind: 'turn', role: 'planner', mode: 'plan', taskId, sendIndex: 0, sent: false, pictureIndex: null, inFlight: 1, behaviour: 'fine', reportedMicros: 11_000, ...over };
}
const send = (t: number, taskId: string, picture: number, over: Partial<StandinJournalEntry> = {}) => entry(t, taskId, { sent: true, pictureIndex: picture, ...over });

/** The default scenario as it should go: the Ask fix, the first alone, two more after release, Stop, nothing after. */
function goodJournal(): StandinJournalEntry[] {
  seq = 0;
  return [
    send(T.fix, 'fix', INDEX.h0!), entry(T.fix + 50, 'fix', { mode: 'review' }),
    send(T.first, 'g1', INDEX.h1!), entry(T.first + 50, 'g1', { mode: 'review' }),
    send(T.second, 'g2', INDEX.h2!, { inFlight: 1 }), send(T.third, 'g3', INDEX.h3!, { inFlight: 2, behaviour: 'slow' }),
    entry(T.second + 60, 'g2', { mode: 'review', inFlight: 2 }),
    entry(T.stop + 5, 'g3', { kind: 'aborted', sent: false, reportedMicros: -11_000, inFlight: 1 }),
  ];
}

function ledger(taskIds: string[], settledMicros: number, unconfirmedMicros = 0): GeneralImageSpendLedgerSnapshot {
  return {
    assignmentId: 'asg', allowanceMicros: 400_000, settledMicros, heldMicros: 0, unconfirmedMicros, remainingMicros: 400_000 - settledMicros,
    calls: taskIds.map(taskId => ({ taskId }) as unknown as GeneralImageSpendLedgerSnapshot['calls'][number]),
  };
}

function goodPage(over: Partial<StandinPageRecord> = {}): StandinPageRecord {
  return {
    version: 1, origin: 'http://127.0.0.1:5173', engineState: 'replay', standInShown: true,
    seed: { mode: 'real-run', projectId: 'p', heldRefIds: HELD, readyRefIds: READY, reason: 'source-enlargement-required', pictureIndex: INDEX },
    keptRefId: 'h0',
    marks: { approve: T.approve, release: T.release, stop: T.stop, keepAll: T.keepAll },
    cardNames: HELD.slice(1).map(nameOf).reverse(),
    keepAll: { offered: true, enabled: false, changedRefIds: [] },
    spend: { card: null, setLine: 'Reserved $0.021 · Spent $0.044 · Remaining $0.335' },
    assignmentIds: ['asg'], errors: [],
    ...over,
  };
}

describe('the scripted run report', () => {
  it('passes the default run: 5 named, 1 before release, 0 after Stop, 0 taken by Keep All, money equal', () => {
    // g1: 2 turns, g2: 2 turns = 4 x $0.011; g3 sent then aborted nets 0. The fix is another assignment.
    const report = computeFlowReport(goodPage(), goodJournal(), [ledger(['g1', 'g2', 'g3'], 44_000, 21_000)]);
    expect(report.named).toMatchObject({ value: 5, expected: 5, ok: true });
    expect(report.sentBeforeRelease).toMatchObject({ value: 1, ok: true });
    expect(report.sentAfterStop).toMatchObject({ value: 0, ok: true });
    expect(report.keptByBulkKeep).toMatchObject({ value: 0, ok: true, note: 'offered but disabled' });
    expect(report.spend).toEqual({ page: '$0.044', journal: '$0.044', ledger: '$0.044', unconfirmed: '$0.021', ok: true });
    expect(report.maxInFlight).toBe(2);
    expect(report.ok).toBe(true);
    expect(formatFlowReport(report)).toMatch(/PASS$/);
  });

  it('counts a photo sent after Stop, and one sent before release beyond the first', () => {
    const journal = [...goodJournal(), send(T.stop + 100, 'g4', INDEX.h4!), send(T.release - 10, 'g0', INDEX.h5!)];
    const report = computeFlowReport(goodPage(), journal, [ledger(['g1', 'g2', 'g3'], 44_000)]);
    expect(report.sentAfterStop).toMatchObject({ value: 1, ok: false });
    expect(report.sentBeforeRelease).toMatchObject({ value: 2, ok: false });
    expect(report.ok).toBe(false);
  });

  it('fails when no photo went out between approval and release', () => {
    const journal = goodJournal().filter(line => line.taskId !== 'g1');
    const report = computeFlowReport(goodPage(), journal, [ledger(['g2', 'g3'], 33_000)]);
    expect(report.sentBeforeRelease).toMatchObject({ value: 0, ok: false });
    expect(report.ok).toBe(false);
  });

  it('fails when the card names the kept photo or a finished one, or misses one', () => {
    const withKept = goodPage({ cardNames: [nameOf('h0'), ...HELD.slice(2).map(nameOf)] });
    expect(computeFlowReport(withKept, goodJournal(), [ledger([], 0)]).named).toMatchObject({ value: 5, ok: false });
    const withReady = goodPage({ cardNames: [...HELD.slice(1, 5).map(nameOf), nameOf('r0')] });
    expect(computeFlowReport(withReady, goodJournal(), [ledger([], 0)]).named.ok).toBe(false);
    const short = goodPage({ cardNames: HELD.slice(1, 5).map(nameOf) });
    expect(computeFlowReport(short, goodJournal(), [ledger([], 0)]).named).toMatchObject({ value: 4, ok: false });
    const unread = goodPage({ cardNames: null });
    expect(computeFlowReport(unread, goodJournal(), [ledger([], 0)]).named).toMatchObject({ value: null, ok: false, note: 'names were not read' });
  });

  it('counts engine results that bulk Keep took, and passes Keep All that was not offered', () => {
    const took = computeFlowReport(goodPage({ keepAll: { offered: true, enabled: true, changedRefIds: ['h1', 'h2'] } }), goodJournal(), [ledger(['g1', 'g2', 'g3'], 44_000)]);
    expect(took.keptByBulkKeep).toMatchObject({ value: 2, ok: false });
    const absent = computeFlowReport(goodPage({ keepAll: { offered: false, enabled: false, changedRefIds: [] } }), goodJournal(), [ledger(['g1', 'g2', 'g3'], 44_000)]);
    expect(absent.keptByBulkKeep).toMatchObject({ value: 0, ok: true, note: 'not offered' });
    expect(computeFlowReport(goodPage({ keepAll: null }), goodJournal(), []).keptByBulkKeep).toMatchObject({ value: null, ok: false });
  });

  it('fails when the page, the journal and the ledger disagree on money, and never counts a hold as spent', () => {
    const pageHigh = goodPage({ spend: { card: null, setLine: 'Reserved $0.00 · Spent $0.055 · Remaining $0.345' } });
    expect(computeFlowReport(pageHigh, goodJournal(), [ledger(['g1', 'g2', 'g3'], 44_000)]).spend.ok).toBe(false);
    const ledgerHigh = computeFlowReport(goodPage(), goodJournal(), [ledger(['g1', 'g2', 'g3'], 55_000)]);
    expect(ledgerHigh.spend).toMatchObject({ page: '$0.044', journal: '$0.044', ledger: '$0.055', ok: false });
    // The card's figure is used when the set line is absent.
    const card = goodPage({ spend: { card: '$0.044 spent', setLine: null } });
    expect(computeFlowReport(card, goodJournal(), [ledger(['g1', 'g2', 'g3'], 44_000, 21_000)]).spend).toMatchObject({ page: '$0.044', ok: true });
    expect(computeFlowReport(goodPage({ spend: { card: null, setLine: null } }), goodJournal(), [ledger(['g1', 'g2', 'g3'], 44_000)]).spend.ok).toBe(false);
  });

  it('fails a run that was not the stand-in, not seeded for real, not on 127.0.0.1, or that had page errors', () => {
    const base = [ledger(['g1', 'g2', 'g3'], 44_000)];
    for (const over of [{ engineState: 'connected' }, { standInShown: false }, { origin: 'http://localhost:5173' }, { errors: ['error: boom'] }] as Partial<StandinPageRecord>[]) {
      expect(computeFlowReport(goodPage(over), goodJournal(), base).ok).toBe(false);
    }
    expect(computeFlowReport(goodPage(), goodJournal(), []).ok).toBe(false);
  });

  it('fails when more than two answers were outstanding at once', () => {
    const journal = [...goodJournal(), entry(T.second + 70, 'g2', { mode: 'review', inFlight: 3 })];
    const report = computeFlowReport(goodPage(), journal, [ledger(['g1', 'g2', 'g3'], 55_000)]);
    expect(report.maxInFlight).toBe(3);
    expect(report.checks.find(item => item.name.startsWith('at most two'))?.ok).toBe(false);
  });

  it('reads names and money as the page writes them', () => {
    expect(pictureIndexOfName('standin-07.jpg')).toBe(6);
    expect(pictureIndexOfName('Standin-12')).toBe(11);
    expect(pictureIndexOfName('photo.jpg')).toBeNull();
    expect(moneyIn('Reserved $0.02 · Spent $1,204.50 · Remaining $3.00', /Spent\s/)).toBe('$1,204.50');
    expect(moneyIn('nothing here')).toBeNull();
    expect(pageSpent({ card: '$0.011 spent', setLine: 'Reserved $0.02 · Spent $0.033 · Remaining $0.30' })).toBe('$0.033');
    expect(pageSpent({ card: null, setLine: 'Stand-in engine, nothing is charged · Reserved $0.00 · Spent $0.055 · Remaining $0.345' })).toBe('$0.055');
  });
});
