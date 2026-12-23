import { describe, expect, it, vi } from 'vitest';
import type { RecordEventType, RecordEventV1 } from '@/lib/automation/project/record/recordEvents';
import { EVENT_EXAMPLES, H, PROJECT, testEvidence, testVerifier } from '@/lib/automation/project/record/recordTestFixtures';
import type { RecordRead } from '@/lib/automation/project/record/projectRecordDb';
import type { ResultEvidenceV1 } from '@/lib/automation/project/record/resultEvidence';
import {
  KEEP_JOIN_MAX_JOBS, askTileMayJoinKeepAll, countSpotChecks, engineWrittenOrdinals, joinable, keepJoinOf, keepJoinOrdinals, readKeepJoin, setAsideResultIds,
  type KeepJoinRead,
} from './keepJoin';

const STEP = `step-1:${H('7')}`;
const sampleLooksByStep = (...args: Parameters<typeof countSpotChecks>) => countSpotChecks(...args).byStep;
const row = (ordinal: number, overrides: Partial<ResultEvidenceV1> = {}, jobId = 'job-1'): ResultEvidenceV1 =>
  testEvidence({ resultId: `method:${jobId}:${ordinal.toString()}`, jobId, ordinal, outputDigest: H('d'), ...overrides });
const taught = (ordinal: number, stepDigest: string | null = H('7'), jobId = 'job-1', overrides: Partial<ResultEvidenceV1> = {}) =>
  row(ordinal, { resultClass: 'computed-with-taught-step', actedSteps: [{ stepId: 'step-1', stepDigest }], ...overrides }, jobId);
const generated = (ordinal: number) => row(ordinal, { resultClass: 'generated', madeBy: 'engine', basis: null, basisDigest: null, intentDigest: null });

let seq = 0;
type Looked = Extract<RecordEventV1, { type: 'result-looked' }>;
const look = (resultId: string, overrides: Partial<Looked> = {}): Looked =>
  ({ ...EVENT_EXAMPLES['result-looked'], seq: ++seq, resultId, outputDigest: H('d'), ...overrides });
/** `count` clean counted looks at distinct results of `jobId`, each a taught row the looks resolve to. */
const cleanLooks = (count: number, jobId = 'job-0') => ({
  rows: Array.from({ length: count }, (_, i) => taught(i, H('7'), jobId)),
  looks: Array.from({ length: count }, (_, i) => look(`method:${jobId}:${i.toString()}`)),
});
const noLooks = new Map<string, { looked: number; changed: number }>();
const none = new Set<string>();
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

describe('keepJoinOf and joinable: the bar', () => {
  it('lets none of 12 image-engine results join Keep N', () => {
    const evidence = range(12).map(generated);
    const answer = keepJoinOf('job-1', evidence, noLooks, none);
    expect(answer.join.size).toBe(0);
    expect(answer.openEach.size).toBe(12);
    expect(joinable(range(12), { status: 'ready', ...answer })).toEqual([]);
  });
});

describe('keepJoinOf: classes and spot checks, all through mayJoinSetKeep', () => {
  const joins = (target: ResultEvidenceV1, looks: ReturnType<typeof sampleLooksByStep>) => keepJoinOf('job-1', [target], looks, none).join.has(0);
  const counted = (count: number, extra: readonly Looked[] = []) => {
    const { rows, looks } = cleanLooks(count);
    return sampleLooksByStep(rows, [...looks, ...extra]);
  };
  it('lets a computed result join', () => {
    expect(joins(row(0), noLooks)).toBe(true);
  });
  it('needs 20 clean counted looks of the part before its result joins', () => {
    expect(joins(taught(0), counted(19))).toBe(false);
    expect(joins(taught(0), counted(20))).toBe(true);
    expect(keepJoinOf('job-1', [taught(0)], counted(19), none).openEach.has(0)).toBe(true);
  });
  it('a change keeps it out, a taste change does not', () => {
    const changed = (why: 'mistake' | 'taste' | null) => {
      const { rows, looks } = cleanLooks(20);
      looks[3] = { ...looks[3]!, verdict: 'changed', changedWhy: why };
      return sampleLooksByStep(rows, looks);
    };
    expect(joins(taught(0), changed('mistake'))).toBe(false);
    expect(joins(taught(0), changed(null))).toBe(false);
    expect(joins(taught(0), changed('taste'))).toBe(true);
  });
  it('never lets a part with no digest join', () => {
    expect(joins(taught(0, null), new Map([['step-1:null', { looked: 100, changed: 0 }]]))).toBe(false);
  });
});

describe('sampleLooksByStep', () => {
  it('counts only sampled looks shown long enough, and only the newest at each picture', () => {
    const { rows, looks } = cleanLooks(20);
    expect(sampleLooksByStep(rows, looks).get(STEP)).toEqual({ looked: 20, changed: 0 });
    const short = looks.map((l, i) => (i === 0 ? { ...l, shownMs: 1_999 } : l));
    expect(sampleLooksByStep(rows, short).get(STEP)).toEqual({ looked: 19, changed: 0 });
    const unsampled = looks.map((l, i) => (i === 0 ? { ...l, sampled: false } : l));
    expect(sampleLooksByStep(rows, unsampled).get(STEP)).toEqual({ looked: 19, changed: 0 });
    // A newer look at the same picture, not sampled, takes the place of the sampled one.
    expect(sampleLooksByStep(rows, [...looks, look('method:job-0:0', { sampled: false })]).get(STEP)).toEqual({ looked: 19, changed: 0 });
    // A newer look at the same picture that changed it replaces the clean one.
    expect(sampleLooksByStep(rows, [...looks, look('method:job-0:0', { verdict: 'changed', changedWhy: 'mistake' })]).get(STEP))
      .toEqual({ looked: 20, changed: 1 });
  });
  it('counts nothing for a look at a result with no evidence row', () => {
    expect(sampleLooksByStep([], [look('method:job-0:0')]).size).toBe(0);
  });
});

describe('setAsideResultIds', () => {
  const aside = (resultId: string): RecordEventV1 => ({ ...EVENT_EXAMPLES['result-set-aside'], seq: ++seq, resultId });
  const back = (resultId: string): RecordEventV1 => ({ ...EVENT_EXAMPLES['result-put-back'], seq: ++seq, resultId });
  it('keeps a set-aside result out until it is put back', () => {
    const first = aside('method:job-1:0');
    expect(keepJoinOf('job-1', [row(0)], noLooks, setAsideResultIds([first])).join.has(0)).toBe(false);
    expect(keepJoinOf('job-1', [row(0)], noLooks, setAsideResultIds([first])).held.has(0)).toBe(true);
    const restored = back('method:job-1:0');
    // Given out of order: the record's order decides.
    expect(keepJoinOf('job-1', [row(0)], noLooks, setAsideResultIds([restored, first])).join.has(0)).toBe(true);
  });
});

describe('keepJoinOf: one row per ordinal', () => {
  it('uses the full-size row over the draft row of the same ordinal', () => {
    const draft = taught(0, null, 'job-1', { stage: 'draft' });
    const full = row(0, { stage: 'full-size' });
    expect(keepJoinOf('job-1', [full, draft], noLooks, none).join.has(0)).toBe(true);
    expect(keepJoinOf('job-1', [draft, full], noLooks, none).join.has(0)).toBe(true);
    expect(keepJoinOf('job-1', [draft], noLooks, none).join.has(0)).toBe(false);
  });
  it('ignores rows of another run', () => {
    expect(keepJoinOf('job-1', [row(0, {}, 'job-2')], noLooks, none)).toEqual({ join: new Set(), openEach: new Set(), held: new Set() });
  });
});

type Db = Parameters<typeof readKeepJoin>[0];
const read = <T>(rows: readonly T[], more: Partial<RecordRead<T>> = {}): RecordRead<T> => ({ rows, unreadable: 0, truncated: false, ...more });
function fakeDb(evidence: Readonly<Record<string, readonly ResultEvidenceV1[]>>, events: Partial<Record<RecordEventType, readonly RecordEventV1[]>> = {}) {
  const readResultEvidenceOfJob = vi.fn(async (jobId: string) => read(evidence[jobId] ?? []));
  const readEventsOfType = vi.fn(async (_project: unknown, type: RecordEventType) => read(events[type] ?? []));
  return { readResultEvidenceOfJob, readEventsOfType } satisfies Db;
}

describe('readKeepJoin', () => {
  it('answers no-record for no rows, a throwing reader, a truncated read or an unreadable row', async () => {
    expect(await readKeepJoin(fakeDb({}), PROJECT, 'job-1')).toEqual({ status: 'no-record' });
    const throwing = { readResultEvidenceOfJob: async () => { throw new Error('closed'); }, readEventsOfType: async () => read([]) } satisfies Db;
    expect(await readKeepJoin(throwing, PROJECT, 'job-1')).toEqual({ status: 'no-record' });
    const truncated = { ...fakeDb({}), readResultEvidenceOfJob: async () => read([row(0)], { truncated: true }) } satisfies Db;
    expect(await readKeepJoin(truncated, PROJECT, 'job-1')).toEqual({ status: 'no-record' });
    const unreadable = { ...fakeDb({}), readResultEvidenceOfJob: async () => read([row(0)], { unreadable: 1 }) } satisfies Db;
    expect(await readKeepJoin(unreadable, PROJECT, 'job-1')).toEqual({ status: 'no-record' });
    const eventsThrow = { ...fakeDb({ 'job-1': [row(0)] }), readEventsOfType: async () => { throw new Error('closed'); } } satisfies Db;
    expect(await readKeepJoin(eventsThrow, PROJECT, 'job-1')).toEqual({ status: 'no-record' });
  });
  it('leaves out rows of another project', async () => {
    const other = row(0, { projectId: 'project-2' });
    expect(await readKeepJoin(fakeDb({ 'job-1': [other] }), PROJECT, 'job-1')).toEqual({ status: 'no-record' });
  });
  it('counts looks from an earlier run of the same part', async () => {
    const { rows, looks } = cleanLooks(20, 'job-0');
    const db = fakeDb({ 'job-0': rows, 'job-1': [taught(0)] }, { 'result-looked': looks });
    const answer = await readKeepJoin(db, PROJECT, 'job-1');
    expect(answer.status === 'ready' && answer.join.has(0)).toBe(true);
    expect(db.readResultEvidenceOfJob).toHaveBeenCalledWith('job-0');
  });
  it('reads the asked run and the newest 15 others: a 17th run is not read', async () => {
    const looks = range(17).map(i => look(`method:old-${i.toString()}:0`));
    const db = fakeDb({ 'job-1': [row(0)] }, { 'result-looked': looks });
    await readKeepJoin(db, PROJECT, 'job-1');
    expect(db.readResultEvidenceOfJob).toHaveBeenCalledTimes(KEEP_JOIN_MAX_JOBS);
    expect(db.readResultEvidenceOfJob).not.toHaveBeenCalledWith('old-0');
    expect(db.readResultEvidenceOfJob).not.toHaveBeenCalledWith('old-1');
    expect(db.readResultEvidenceOfJob).toHaveBeenCalledWith('old-16');
  });
  it('a run that cannot be read adds no looks and does not stop the answer', async () => {
    const { looks } = cleanLooks(20, 'job-0');
    const db = { ...fakeDb({ 'job-1': [taught(0)] }, { 'result-looked': looks }),
      readResultEvidenceOfJob: vi.fn(async (jobId: string) => { if (jobId === 'job-0') throw new Error('gone'); return read([taught(0)]); }) } satisfies Db;
    expect(await readKeepJoin(db, PROJECT, 'job-1')).toEqual({ status: 'ready', join: new Set(), openEach: new Set([0]), held: new Set(), checksLeft: new Map([[0, new Map([[STEP, 20]])]]), counted: new Set() });
  });
  it('reads every page of a long event list', async () => {
    const { rows, looks } = cleanLooks(20, 'job-0');
    const db = { ...fakeDb({ 'job-0': rows, 'job-1': [taught(0)] }),
      readEventsOfType: vi.fn(async (_p: unknown, type: RecordEventType, options?: { afterSeq?: number }) => {
        if (type !== 'result-looked') return read([]);
        const after = looks.filter(l => l.seq > (options?.afterSeq ?? 0));
        return read(after.slice(0, 10), { truncated: after.length > 10 });
      }) } satisfies Db;
    const answer = await readKeepJoin(db, PROJECT, 'job-1');
    expect(answer.status === 'ready' && answer.join.has(0)).toBe(true);
  });
  it('puts an ordinal with no row whose stored receipt names an engine-written part in openEach', async () => {
    const items = async () => [
      { ordinal: 0, methodResult: { executionJson: JSON.stringify({ checks: [], failures: [] }) } },
      { ordinal: 1, methodResult: { executionJson: JSON.stringify({ checks: [], failures: [], appliedCapabilities: [{ capabilityId: 'cap-1' }] }) } },
      { ordinal: 2, methodResult: { executionJson: '{not json' } },
    ];
    expect(await readKeepJoin(fakeDb({}), PROJECT, 'job-1', items)).toEqual({ status: 'no-record', openEach: new Set([1]) });
    expect(await readKeepJoin(fakeDb({ 'job-1': [row(0)] }), PROJECT, 'job-1', items))
      .toEqual({ status: 'ready', join: new Set([0]), openEach: new Set([1]), held: new Set() });
    const failing = async () => { throw new Error('closed'); };
    expect(await readKeepJoin(fakeDb({}), PROJECT, 'job-1', failing)).toEqual({ status: 'no-record' });
  });
});

describe('a result a person made again: Keep Own Size', () => {
  // As catch-up writes it: the draft row of the failed check, with no picture and the enlargement guard failed. Rows
  // are written once, so it stays after Keep Own Size makes a passing draft at full size (which writes no row).
  const failedCheck = (ordinal: number) => row(ordinal, { outputDigest: null,
    verifiers: [testVerifier({ id: 'enlargement', role: 'guard', status: 'fail', value: 2.4, unit: 'ratio', limit: { min: null, max: 1.5 }, reason: 'source-enlargement-required' })] });
  const item = (ordinal: number, receipt: object) => ({ ordinal, methodResult: { executionJson: JSON.stringify(receipt) } });
  const ownSize = (ordinal: number, extra: object = {}) => item(ordinal, { checks: [], failures: [], outputPixelDigest: H('f'), ...extra });
  const page = { id: PROJECT.projectId, createdAt: PROJECT.projectCreatedAt };

  it('lets the own-size draft join every bulk keep, as the ready draft beside it does', async () => {
    const db = fakeDb({ 'job-1': [row(0), failedCheck(1), failedCheck(2)] });
    const items = async () => [item(0, { checks: [], failures: [], outputPixelDigest: H('d') }), ownSize(1), ownSize(2)];
    expect(await keepJoinOrdinals(page, 'job-1', [0, 1, 2], { record: () => db, listItems: items })).toEqual([0, 1, 2]);
    expect(await readKeepJoin(db, PROJECT, 'job-1', items)).toEqual({ status: 'ready', join: new Set([0, 1, 2]), openEach: new Set(), held: new Set() });
  });
  it('still holds one the item says is failed, keeps a set-aside one out, and opens an engine-written one each', async () => {
    const setAside = { ...EVENT_EXAMPLES['result-set-aside'], seq: ++seq, resultId: 'method:job-1:2' } as RecordEventV1;
    const db = fakeDb({ 'job-1': [failedCheck(0), failedCheck(1), failedCheck(2)] }, { 'result-set-aside': [setAside] });
    const items = async () => [ownSize(0, { failures: ['tone-clipping'] }), ownSize(1, { appliedCapabilities: [{ capabilityId: 'cap-1' }] }), ownSize(2)];
    expect(await readKeepJoin(db, PROJECT, 'job-1', items)).toEqual({ status: 'ready', join: new Set(), openEach: new Set([1]), held: new Set([0, 2]) });
  });
  it('without the stored items the record decides, as before', async () => {
    const db = fakeDb({ 'job-1': [failedCheck(1)] });
    expect(await readKeepJoin(db, PROJECT, 'job-1')).toEqual({ status: 'ready', join: new Set(), openEach: new Set(), held: new Set([1]) });
  });
});

describe('keepJoinOrdinals', () => {
  const page = { id: PROJECT.projectId, createdAt: PROJECT.projectCreatedAt };
  it('gives any bulk keep, of any run, only what may join: an engine-written part nobody looked at stays out', async () => {
    // A computed result, a taught part with no counted looks, and an engine-made result: only the first may join.
    const db = fakeDb({ 'job-7': [row(0, {}, 'job-7'), taught(1, H('7'), 'job-7'), { ...generated(2), resultId: 'method:job-7:2', jobId: 'job-7' }] });
    const sources = { record: () => db, listItems: async () => [] };
    expect(await keepJoinOrdinals(page, 'job-7', [0, 1, 2, 3], sources)).toEqual([0]);
  });
  it('leaves out what the stored items name when the record cannot answer', async () => {
    const items = async () => [{ ordinal: 1, methodResult: { executionJson: JSON.stringify({ appliedCapabilities: [{ capabilityId: 'cap-1' }] }) } }];
    expect(await keepJoinOrdinals(page, 'job-1', [0, 1, 2], { record: () => fakeDb({}), listItems: items })).toEqual([0, 2]);
  });
  it('a record that fails to load keeps as before', async () => {
    const broken = { record: () => { throw new Error('closed'); }, listItems: async () => [] };
    expect(await keepJoinOrdinals(page, 'job-1', [0, 1, 2], broken)).toEqual([0, 1, 2]);
  });
});

describe('engineWrittenOrdinals', () => {
  it('reads appliedCapabilities from each receipt and skips the rest', () => {
    expect(engineWrittenOrdinals([
      { ordinal: 3, methodResult: { executionJson: JSON.stringify({ appliedCapabilities: [{ capabilityId: 'c' }] }) } },
      { ordinal: 4, methodResult: { executionJson: JSON.stringify({ appliedCapabilities: [] }) } },
      { ordinal: 5 },
      { ordinal: 6, methodResult: { executionJson: 'null' } },
    ])).toEqual(new Set([3]));
  });
});

describe('joinable', () => {
  const ordinals = [0, 1, 2, 3];
  it('keeps every ordinal when the record has no answer', () => {
    expect(joinable(ordinals, { status: 'no-record' })).toEqual(ordinals);
    expect(joinable(ordinals, { status: 'loading' })).toEqual([]);
  });
  it('leaves out what the stored items put in openEach when the record has no answer', () => {
    expect(joinable(ordinals, { status: 'no-record', openEach: new Set([2]) })).toEqual([0, 1, 3]);
  });
  it('keeps ordinals with no row when nothing waits to be opened, but not held ones', () => {
    const answer: KeepJoinRead = { status: 'ready', join: new Set([0]), openEach: new Set(), held: new Set([1]) };
    expect(joinable(ordinals, answer)).toEqual([0, 2, 3]);
  });
  it('drops ordinals with no row when some wait to be opened', () => {
    const answer: KeepJoinRead = { status: 'ready', join: new Set([0]), openEach: new Set([1]), held: new Set() };
    expect(joinable(ordinals, answer)).toEqual([0]);
  });
});

describe('askTileMayJoinKeepAll', () => {
  it('is false only for an engine result', () => {
    expect(askTileMayJoinKeepAll({ engineDraft: true })).toBe(false);
    expect(askTileMayJoinKeepAll({ engineDraft: false })).toBe(true);
    expect(askTileMayJoinKeepAll({})).toBe(true);
  });
});
