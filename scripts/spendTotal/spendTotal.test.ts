import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as jpeg from 'jpeg-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PROJECT_CAPABILITY_AUTHORING } from '@/lib/automation/generalImage/capabilityAuthoringProtocol';
import { PROJECT_METHOD_AUTHORING } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import { openCleanPlateLedger } from '../catalogue/generatedCleanPlateSpend';
import { openPaidOutlineLedger } from '../catalogue/paidOutlineSpend';
import type { SingleCallPayload } from '../engine-eval/imggenCoreFlowPilot';
import { appendBatchLedger } from '../generalImageWorker/geminiBatchImageService';
import { createInMemoryImageReservationLedger, openImageReservationLedger } from '../generalImageWorker/imageReservationLedger';
import { CapabilityAuthoringBeforePaidDispatch } from '../generalImageWorker/capabilityAuthoringProvider';
import { createCapabilityAuthoringRoute } from '../generalImageWorker/capabilityAuthoringRoute';
import { createMethodAuthoringRoute } from '../generalImageWorker/methodAuthoringRoute';
import { renderSpendTotal } from './cli';
import { machineSpendLogPath, readSpendRecords, rollingDayMicros, wouldExceedCombinedDailyLimit, type SpendLogEntry } from './read';
import { createGeneralImageWorkerService, type GeneralImageWorkerServiceOptions } from '../generalImageWorker/service';
import { recordSpend, spendLedgerMirror } from './record';

let state: string, log: string;
beforeEach(async () => { state = await mkdtemp(join(tmpdir(), 'spend-total-')); log = join(state, 'uncapped-spend.jsonl'); });
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); await rm(state, { recursive: true, force: true }); });

const entries = async (path = log) => (await readFile(path, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line) as SpendLogEntry);
const byTool = async () => Object.fromEntries((await readSpendRecords(state)).calls.map(call => [call.tool, call]));
const signal = () => new AbortController().signal;
const acquire = async () => () => undefined;
const payload = { provider: 'gemini', imageSize: '1K', model: 'stub-model' } as unknown as SingleCallPayload;

function methodRequest() {
  const samples = [1, 2, 3].map(index => ({ id: `sample-${String(index)}`, role: 'sample' as const, width: 2, height: 2,
    dataUrl: `data:image/jpeg;base64,${Buffer.from(jpeg.encode({ width: 2, height: 2, data: Buffer.alloc(16, index * 80) }, 85).data).toString('base64')}` }));
  return { version: PROJECT_METHOD_AUTHORING.version, runId: randomUUID(), samples, request: 'Centre the products', recipient: 'openai', capMicros: 2_000_000, confirmed: true };
}

it('records every uncapped path before its call and settles it after, without using the daily cap', async () => {
  const ledger = await openImageReservationLedger(join(state, 'image-reservations.json'));
  try {
    const held: string[] = [];
    const duringCall = async () => { held.push((await entries()).at(-1)!.event); };

    const method = createMethodAuthoringRoute({ recipient: 'openai', model: 'stub-model', reserveMicros: 500_000,
      dispatch: async (_admission, _images, _signal, onPaidDispatch) => { await onPaidDispatch?.(); await duringCall(); return { method: {}, actualMicros: 120_000 }; } },
    join(state, 'method-authoring'), log);
    // Each refused proposal is a billed call; the run may try four times.
    expect(await method.run(methodRequest(), signal(), acquire, () => undefined)).toMatchObject({ status: 'proposal-rejected', spend: { actualMicros: 480_000 } });

    const plates = await openCleanPlateLedger(join(state, 'plates.jsonl'), 3_000_000, log);
    await plates.generate('v2-catalogue-mask-0001', 70_000, payload, async () => { await duringCall(); return { ok: false, chargedMicros: 50_000, costStatus: 'actual' }; });
    await plates.close();

    const outline = await openPaidOutlineLedger(join(state, 'outline.jsonl'), 1_000_000, log);
    expect(await outline.reserve('photo-digest', 60_000)).toBe(true);
    await duringCall();
    await outline.settle('photo-digest', 41_000, 'actual');
    await outline.close();

    await appendBatchLedger(state, { event: 'reserved', id: 'v2-catalogue-mask-0002', micros: 70_000, round: 1 }, log);
    await duringCall();
    await appendBatchLedger(state, { event: 'settled', id: 'v2-catalogue-mask-0002', micros: 30_000, status: 'actual', round: 1 }, log);

    expect(held).toEqual(Array(7).fill('reserved'));
    const records = await readSpendRecords(state);
    expect(records.calls.every(call => !call.capped && call.chargedMicros !== null)).toBe(true);
    // 4 x 120,000 + 50,000 + 41,000 + 30,000. The Method receipts are read too and must not count twice.
    expect(rollingDayMicros(records.calls)).toBe(601_000);
    // The engine can still take its whole $5 day.
    expect(await ledger.ensureAssignment('photo', 5_000_000)).toBe(true);
    expect(await ledger.reserve({ reservationId: 'r1', assignmentId: 'photo', taskId: 't', reservedMicros: 5_000_000 })).toBe(true);
    expect((await entries())[0]).toEqual({ v: 1, event: 'reserved', at: expect.any(String), tool: 'method-authoring', run: expect.stringMatching(/^[a-f0-9]{12}$/u),
      call: expect.stringMatching(/^[a-f0-9]{24}$/u), micros: 500_000, reservedMicros: 500_000, capped: false, model: 'stub-model', wouldExceedDailyLimit: false });
    expect(await readFile(log, 'utf8')).not.toMatch(/photo-digest|v2-catalogue|spend-total-/u);
  } finally { await ledger.close(); }
});

it('keeps a capability call of unknown cost at its full hold, and one that was never sent at zero', async () => {
  const turn = { version: PROJECT_CAPABILITY_AUTHORING.version, runId: randomUUID(), taskDigest: 'a'.repeat(64), recipient: 'openai',
    capMicros: PROJECT_CAPABILITY_AUTHORING.capMicros, maxAttempts: 4, attempt: 1, shareThumbnails: false, confirmed: true,
    languageVersion: 'capability-js-v1', stdRevision: 'capability-std-v2', languageReference: 'Language: capability-js-v1',
    task: { kind: 'verdict', sentence: 'Hold sheets of numbers.', outputKind: 'verdict', useSetSummary: false },
    samples: [true, false].map((pass, index) => ({ photoId: `sample-${String(index)}`, width: 1000, height: 1000,
      expected: { kind: 'verdict', pass, allowedReasonCodes: pass ? [] : [3] } })), previousAttempt: null };
  const lost = createCapabilityAuthoringRoute({ recipient: 'openai', model: 'stub-model', reserveMicros: 350_000,
    dispatch: async (_turn, _signal, onPaidDispatch) => { await onPaidDispatch?.(); throw new Error('Connection lost.'); } }, join(state, 'capability-authoring'), log);
  expect(await lost.runTurn(turn, signal(), acquire)).toMatchObject({ status: 'provider-failed', spend: { unsettledMicros: 350_000 } });
  expect((await byTool())['capability-authoring']).toMatchObject({ reservedMicros: 350_000, chargedMicros: null });
  const unsent = createCapabilityAuthoringRoute({ recipient: 'openai', model: 'stub-model', reserveMicros: 350_000,
    dispatch: async () => { throw new CapabilityAuthoringBeforePaidDispatch('Too large.'); } }, join(state, 'capability-authoring'), log);
  await unsent.runTurn({ ...turn, runId: randomUUID() }, signal(), acquire);
  expect((await entries()).at(-1)).toMatchObject({ event: 'released', micros: 0 });
  expect(rollingDayMicros((await readSpendRecords(state)).calls)).toBe(350_000);
});

it('says when one combined limit would refuse a call, and still lets the call happen', async () => {
  await recordSpend(log, { event: 'settled', tool: 'paid-outline', run: 'r', call: 'before', micros: 4_990_000, reservedMicros: 4_990_000 });
  expect(await wouldExceedCombinedDailyLimit(10_000, state)).toBe(false);
  expect(await wouldExceedCombinedDailyLimit(10_001, state)).toBe(true);
  const plates = await openCleanPlateLedger(join(state, 'plates.jsonl'), 3_000_000, log);
  const send = vi.fn(async () => ({ ok: false, chargedMicros: 50_000, costStatus: 'actual' as const }));
  expect(await plates.generate('v2-catalogue-mask-0001', 70_000, payload, send)).toMatchObject({ micros: 50_000 });
  await plates.close();
  expect(send).toHaveBeenCalledTimes(1);
  expect((await entries()).find(entry => entry.event === 'reserved')).toMatchObject({ wouldExceedDailyLimit: true });
});

it('neither blocks nor loses a charge when the shared record cannot be written', async () => {
  await mkdir(log);
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const plates = await openCleanPlateLedger(join(state, 'plates.jsonl'), 3_000_000, log);
  const send = vi.fn(async () => ({ ok: false, chargedMicros: 50_000, costStatus: 'actual' as const }));
  expect(await plates.generate('v2-catalogue-mask-0001', 70_000, payload, send)).toMatchObject({ micros: 50_000 });
  await plates.close();
  expect(send).toHaveBeenCalledTimes(1);
  expect(stderr.mock.calls.flat().join('')).toContain('SPEND RECORDING FAILED');
  const records = await readSpendRecords(state);
  expect(records).toMatchObject({ recordingFailures: 2, calls: [{ tool: 'clean-plate', chargedMicros: 50_000 }] });
  expect(renderSpendTotal(records)).toContain('Recording failed for 2 line(s)');
});

it('lets every hooked call through once when the record, its fallback and stderr all fail', async () => {
  await mkdir(log); await mkdir(join(state, 'uncapped-spend.failed.jsonl'));
  vi.spyOn(process.stderr, 'write').mockImplementation(() => { throw new Error('stderr is closed'); });
  const reply = { ok: false, chargedMicros: 50_000, costStatus: 'actual' as const };
  const plates = await openCleanPlateLedger(join(state, 'plates.jsonl'), 3_000_000, log);
  const send = vi.fn(async () => reply);
  expect(await plates.generate('v2-catalogue-mask-0001', 70_000, payload, send)).toMatchObject({ micros: 50_000, status: 'actual' });
  expect(send).toHaveBeenCalledTimes(1);
  await plates.close();
  const outline = await openPaidOutlineLedger(join(state, 'outline.jsonl'), 100_000, log);
  expect(await outline.reserve('a', 60_000)).toBe(true);
  expect(await outline.reserve('b', 60_000)).toBe(false);
  await outline.settle('a', 41_000, 'actual');
  await outline.close();
  await appendBatchLedger(state, { event: 'reserved', id: 'v2-catalogue-mask-0002', micros: 70_000, round: 1 }, log);
  const dispatch = vi.fn(async (_a: unknown, _i: unknown, _s: unknown, onPaidDispatch?: () => Promise<void>) => { await onPaidDispatch?.(); return { method: {}, actualMicros: null }; });
  const method = createMethodAuthoringRoute({ recipient: 'openai', model: 'stub-model', reserveMicros: 500_000, dispatch }, join(state, 'method-authoring'), log);
  expect(await method.run(methodRequest(), signal(), acquire, () => undefined)).toMatchObject({ status: 'provider-failed' });
  expect(dispatch).toHaveBeenCalledTimes(1);
  const memory = createInMemoryImageReservationLedger(spendLedgerMirror(log, 'live-task'));
  await memory.ensureAssignment('photo', 1_000_000);
  expect(await memory.reserve({ reservationId: 'r1', assignmentId: 'photo', taskId: 't', reservedMicros: 150_000 })).toBe(true);
  expect(await memory.settle('r1', { chargedMicros: 39_000, costStatus: 'actual', estimated: false })).toMatchObject({ status: 'settled' });
});

it('counts both charges when a deleted output folder is used again', async () => {
  for (const [second, micros] of [[0, 30_000], [10, 20_000]] as const) {
    const at = (offset: number) => new Date(Date.now() - 60_000 + (second + offset) * 1_000).toISOString();
    await recordSpend(log, { event: 'reserved', tool: 'clean-plate-batch', run: 'r', call: 'same', micros: 70_000, reservedMicros: 70_000, at: at(0) });
    await recordSpend(log, { event: 'settled', tool: 'clean-plate-batch', run: 'r', call: 'same', micros, reservedMicros: micros, at: at(1) });
  }
  const { calls } = await readSpendRecords(state);
  expect(rollingDayMicros(calls)).toBe(50_000);
  expect(calls.map(call => call.reservedMicros)).toEqual([70_000, 70_000]);
});

it('survives a line cut short by a crash and many writers at once', async () => {
  await writeFile(log, '{"v":1,"event":"reserved","at":"20');
  await Promise.all(Array.from({ length: 30 }, (_, index) =>
    recordSpend(log, { event: 'settled', tool: 'paid-outline', run: 'r', call: `c${String(index)}`, micros: 1_000, reservedMicros: 1_000 })));
  const records = await readSpendRecords(state);
  expect(rollingDayMicros(records.calls)).toBe(30_000);
  expect(records.problems).toEqual(['1 damaged line(s) in the record of uncapped spending were skipped.']);
});

it('opens older spend files and does not count a call twice', async () => {
  const at = '2026-12-01T12:00:00.000Z';
  const folder = join(state, 'release');
  await mkdir(join(folder, 'outline'), { recursive: true });
  const jsonl = (rows: readonly unknown[]) => rows.map(row => JSON.stringify(row)).join('\n') + '\n';
  await writeFile(join(folder, 'spend-ledger.jsonl'), jsonl([
    { event: 'reserved', id: 'v2-catalogue-mask-0001', micros: 70_000, spendCapMicros: 100_000, timestamp: at },
    { event: 'settled', id: 'v2-catalogue-mask-0001', micros: 50_000, spendCapMicros: 100_000, timestamp: at, status: 'actual' }]));
  await writeFile(join(folder, 'outline', 'spend-ledger.jsonl'), jsonl([{ event: 'reserved', id: 'x', micros: 60_000, capMicros: 100_000, at }]));
  await writeFile(join(folder, 'batch-ledger.jsonl'), jsonl([
    { event: 'reserved', id: 'v2-catalogue-mask-0002', micros: 70_000, round: 1, timestamp: at }, { event: 'job', jobName: 'batches/a', round: 1, timestamp: at },
    { event: 'settled', id: 'v2-catalogue-mask-0002', micros: 30_000, round: 1, timestamp: at }]));
  const old = await readSpendRecords(state, { toolFiles: [folder] });
  expect(old.problems).toEqual([]);
  expect(Object.fromEntries(old.calls.map(call => [call.tool, call.chargedMicros]))).toEqual({ 'clean-plate': 50_000, 'paid-outline': null, 'clean-plate-batch': 30_000 });

  const fresh = join(state, 'fresh.jsonl');
  const outline = await openPaidOutlineLedger(fresh, 1_000_000, log);
  await outline.reserve('y', 60_000);
  await outline.settle('y', 41_000, 'actual');
  await outline.close();
  expect(rollingDayMicros((await readSpendRecords(state, { toolFiles: [fresh] })).calls)).toBe(41_000);
  // A crash after the charge but before it was shared: the tool's own file closes the hold.
  await writeFile(log, (await entries()).slice(0, 1).map(entry => JSON.stringify(entry)).join('\n'));
  expect(rollingDayMicros((await readSpendRecords(state)).calls)).toBe(60_000);
  expect(rollingDayMicros((await readSpendRecords(state, { toolFiles: [fresh] })).calls)).toBe(41_000);
});

it('counts two runs that charge for the same photo at the same instant as two charges', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
  try {
    for (const name of ['one', 'two']) {
      await mkdir(join(state, name));
      const outline = await openPaidOutlineLedger(join(state, name, 'spend-ledger.jsonl'), 1_000_000, log);
      await outline.reserve('same-photo', 60_000);
      await outline.settle('same-photo', 41_000, 'actual');
      await outline.close();
    }
    expect(rollingDayMicros((await readSpendRecords(state, { toolFiles: [join(state, 'one'), join(state, 'two')] })).calls)).toBe(82_000);
  } finally { vi.useRealTimers(); }
});

it('reads a live worker ledger without touching its holds', async () => {
  const path = join(state, 'image-reservations.json');
  const ledger = await openImageReservationLedger(path);
  try {
    await ledger.ensureAssignment('photo', 1_000_000);
    await ledger.reserve({ reservationId: 'r1', assignmentId: 'photo', taskId: 't', reservedMicros: 150_000 });
    const before = await readFile(path, 'utf8');
    expect((await readSpendRecords(state)).calls).toMatchObject([{ tool: 'engine-images', capped: true, reservedMicros: 150_000, chargedMicros: null }]);
    expect(await readFile(path, 'utf8')).toBe(before);
    expect(ledger.get('r1')?.status).toBe('held');
  } finally { await ledger.close(); }
});

it('shares an in-memory engine ledger only when asked, and never from a test run', async () => {
  const run = async (ledger: ReturnType<typeof createInMemoryImageReservationLedger>) => {
    await ledger.ensureAssignment('photo', 1_000_000);
    await ledger.reserve({ reservationId: 'r1', assignmentId: 'photo', taskId: 't', reservedMicros: 150_000 });
    await ledger.admitForDispatch('r1');
    await ledger.settle('r1', { chargedMicros: 39_000, costStatus: 'actual', estimated: false });
  };
  await run(createInMemoryImageReservationLedger());
  expect(await readdir(state)).toEqual([]);
  expect(machineSpendLogPath()).toBeNull();
  await run(createInMemoryImageReservationLedger(spendLedgerMirror(log, 'live-task')));
  expect((await entries()).map(entry => [entry.tool, entry.event, entry.micros])).toEqual([['live-task', 'reserved', 150_000], ['live-task', 'settled', 39_000]]);
});

it('leaves the real total alone when a stand-in engine names no shared record', async () => {
  vi.stubEnv('HOME', state);
  vi.stubEnv('VITEST', '');
  // Outside a test runner the machine's record is live, so only the option keeps this engine's pretend charges out of it.
  expect(machineSpendLogPath()?.startsWith(state)).toBe(true);
  const port = await new Promise<number>(resolve => { const probe = createServer().listen(0, '127.0.0.1', () => { const { port: free } = probe.address() as AddressInfo; probe.close(() => resolve(free)); }); });
  const origin = 'http://127.0.0.1:53000', token = 'a'.repeat(64);
  const service = createGeneralImageWorkerService({ origin, token, port, methodAuthoringDirectory: join(state, 'method-authoring'),
    methodAuthor: { recipient: 'openai', model: 'stub-model', reserveMicros: 500_000, dispatch: async () => ({ method: {}, actualMicros: 120_000 }) },
    backend: {} as GeneralImageWorkerServiceOptions['backend'], runner: { close: async () => undefined } as unknown as GeneralImageWorkerServiceOptions['runner'] });
  await service.listen();
  try {
    const response = await fetch(`http://127.0.0.1:${String(port)}/v1/${PROJECT_METHOD_AUTHORING.path}`, { method: 'POST',
      headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(methodRequest()) });
    expect(await response.text()).toContain('proposal-rejected');
  } finally { await service.close(); }
  expect(await readdir(state)).toEqual(['method-authoring']);
});
