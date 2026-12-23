/**
 * A Look with a taught step, from the runner's own receipt to "Keep N": the runner makes the receipt, the recorder
 * writes the row, and the read answers. A hand-written row would hide a digest the recorder never writes.
 */
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { CAPABILITY_RUNTIME_DIGEST, type CapabilitySandboxSession } from '@/lib/automation/generalImage/capability/capabilityProof';
import type { CapabilityValidatedResult } from '@/lib/automation/generalImage/capability/capabilityProtocol';
import { runLocalMethod, type LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { digestGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { buildMethodCapabilityBinding } from '@/lib/automation/generalImage/methodRecipeProtocol';
import type { GeneralImageMethodCapabilityBinding } from '@/lib/automation/generalImage/methodRecipeTypes';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { createProjectRecordDb, type ProjectRecordDb } from '@/lib/automation/project/record/projectRecordDb';
import { TAUGHT_STEP_TOKEN, type NewRecordEvent } from '@/lib/automation/project/record/recordEvents';
import { EVENT_EXAMPLES, H, PROJECT } from '@/lib/automation/project/record/recordTestFixtures';
import { catchUpLookRun, lookRunFactsFromScope, type LookRunItemLike, type LookRunSource } from '@/lib/automation/project/record/recorder';
import type { ResultEvidenceV1 } from '@/lib/automation/project/record/resultEvidence';
import { readKeepJoin } from './keepJoin';

const EDGE = 80;
const PHOTOS = 24;
const BADGE = { x: 70, y: 70, size: 6 };

async function photo(badge: boolean): Promise<LocalMethodSource> {
  const rgba = new Uint8Array(EDGE * EDGE * 4).fill(255);
  const box = (x0: number, y0: number, size: number, rgb: readonly number[]) => {
    for (let y = y0; y < y0 + size; y++) for (let x = x0; x < x0 + size; x++) rgba.set([...rgb, 255], (y * EDGE + x) * 4);
  };
  box(20, 20, 40, [80, 100, 120]);
  if (badge) box(BADGE.x, BADGE.y, BADGE.size, [30, 30, 30]);
  return { width: EDGE, height: EDGE, rgba, identity: 'photo', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb', originalByteDigest: await sha256Bytes(rgba) };
}

type Step = 'removes-a-mark' | 'removes-nothing' | 'passes-a-check' | 'measures';
const badgeMask = (() => {
  const mask = new Uint8Array(EDGE * EDGE);
  for (let y = BADGE.y; y < BADGE.y + BADGE.size; y++) mask.fill(255, y * EDGE + BADGE.x, y * EDGE + BADGE.x + BADGE.size);
  return mask;
})();
const answers: Readonly<Record<Step, CapabilityValidatedResult>> = {
  'removes-a-mark': { kind: 'exclusion-mask', mask: badgeMask, nonZeroPixels: BADGE.size ** 2, changedFraction: BADGE.size ** 2 / EDGE ** 2 },
  'removes-nothing': { kind: 'exclusion-mask', mask: new Uint8Array(EDGE * EDGE), nonZeroPixels: 0, changedFraction: 0 },
  'passes-a-check': { kind: 'verdict', pass: true, reasonCode: 0, reasonText: '' },
  measures: { kind: 'measurement', values: new Float64Array([1]) },
};

async function bindingOf(step: Step): Promise<GeneralImageMethodCapabilityBinding> {
  const mask = step === 'removes-a-mark' || step === 'removes-nothing';
  return buildMethodCapabilityBinding({
    capabilityId: 'cap-1', name: 'Taught', sentence: 'Taught from examples.', runtime: 'capability-js-v1', stdRevision: 'capability-std-v2',
    runtimeDigest: CAPABILITY_RUNTIME_DIGEST, stage: mask ? 'pre-subject' : 'pre-check', inputKind: 'photo-rgba8',
    outputKind: mask ? 'exclusion-mask' : step === 'measures' ? 'measurement' : 'verdict',
    ...(mask ? { regionBound: { scope: 'corners' as const, maxChangedFraction: 0.1 } } : {}),
    ...(step === 'measures' ? { measurementSpec: { count: 1, min: 0, max: 2 } } : {}),
    limits: { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 },
    source: 'function run(photo, std, summary) { return std.u8(1); }', proofDigest: '1'.repeat(64),
  });
}

interface MadeRun { readonly versionJson: string; readonly contentDigest: string; readonly receiptJson: string }
async function made(step: Step): Promise<MadeRun> {
  const base = await sampleTestVersion();
  if (base.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
  const binding = await bindingOf(step);
  const definition = { ...base.definition, artifact: { ...base.definition.artifact, capabilities: [binding] } };
  const session: CapabilitySandboxSession = {
    reduceSet: () => Promise.reject(new Error('unused')),
    executePhoto: () => Promise.resolve({ result: answers[step], elapsedMs: 1, usedBytes: 1, fuelRemaining: 1 }),
    close: () => undefined,
  };
  const result = await runLocalMethod(definition, await photo(step === 'removes-a-mark'), {}, undefined, { openCapabilitySandbox: () => session });
  if (result.status !== 'checks-passed') throw new Error(`The runner held the photo: ${result.receipt.failures.join()}`);
  const version = { ...base, definition, contentDigest: await digestGeneralImageMethodDefinition(definition) };
  return { versionJson: JSON.stringify(version), contentDigest: binding.contentDigest, receiptJson: JSON.stringify(result.receipt) };
}

const runs = {} as Record<Step, MadeRun>;
beforeAll(async () => { for (const step of Object.keys(answers) as Step[]) runs[step] = await made(step); });

let db: ProjectRecordDb;
let counter = 0;
async function newJobs(): Promise<AutomationJobsDatabase> {
  const database = new AutomationJobsDatabase({ databaseName: `taught-${(counter += 1).toString()}`, indexedDb: new IDBFactory() });
  await database.list();
  return database;
}
beforeEach(async () => {
  db = createProjectRecordDb(await newJobs(), { now: Date.now, keyRange: IDBKeyRange });
});

const itemsOf = (run: MadeRun): LookRunItemLike[] => Array.from({ length: PHOTOS }, (_, ordinal) =>
  ({ ordinal, documentRefId: `ref-${ordinal.toString()}`, methodResult: { executionJson: run.receiptJson } }));
const scopeOf = (run: MadeRun) => ({
  versionJson: run.versionJson, proofJson: JSON.stringify({ invocationDigest: H('4'), catalogDigest: H('a') }),
  targets: Array.from({ length: PHOTOS }, (_, i) => ({ headTileDocumentId: `tile-${i.toString()}`, revisionAtAdd: 1, versionCount: 0,
    sourceJson: JSON.stringify({ revision: 'snapshot:1', originalByteDigest: H('2'), pixelDigest: H('1'), width: EDGE, height: EDGE, decoder: 'library-snapshot-composite-v1' }) })),
});
async function record(run: MadeRun, jobId = 'job-1'): Promise<void> {
  const facts = lookRunFactsFromScope(scopeOf(run), H('9'));
  const items = itemsOf(run);
  const source: LookRunSource = { readRun: async () => facts, listItems: async () => items, readItem: async (_job, ordinal) => items[ordinal] ?? null,
    replacementEpochOf: () => 0, resultIsCurrent: () => true };
  expect(await catchUpLookRun(db, source, PROJECT, jobId)).toEqual({ wrote: PHOTOS, skipped: 0, failed: 0 });
}
type Looked = Extract<NewRecordEvent, { type: 'result-looked' }>;
async function look(run: MadeRun, ordinals: readonly number[], jobId = 'job-1', more: Partial<Looked> = {}): Promise<void> {
  const { outputPixelDigest } = JSON.parse(run.receiptJson) as { outputPixelDigest: string };
  for (const ordinal of ordinals) {
    const { v: _v, seq: _seq, at: _at, installId: _install, ...event } = EVENT_EXAMPLES['result-looked'];
    expect(await db.appendEvent({ ...event, refId: `ref-${ordinal.toString()}`, jobId, resultId: `method:${jobId}:${ordinal.toString()}`, outputDigest: outputPixelDigest, ...more } as NewRecordEvent)).toMatchObject({ ok: true });
  }
}
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);
const read = (run: MadeRun, jobId = 'job-1') => readKeepJoin(db, PROJECT, jobId, async () => itemsOf(run), async () => run.versionJson);
const keepN = async (run: MadeRun, jobId = 'job-1') => {
  const answer = await read(run, jobId);
  return answer.status === 'ready' ? answer.join.size : answer.status;
};
/** The rows a run from before step digests left behind: every step that ran, checks included, with a null digest. */
async function recordAsBefore(run: MadeRun, jobId: string): Promise<readonly ResultEvidenceV1[]> {
  const scratch = createProjectRecordDb(await newJobs(), { now: Date.now, keyRange: IDBKeyRange });
  const now = db;
  db = scratch;
  await record(run, jobId);
  db = now;
  const old = (await scratch.readResultEvidenceOfJob(jobId)).rows.map((row): ResultEvidenceV1 =>
    ({ ...row, resultClass: 'computed-with-taught-step', actedSteps: [{ stepId: 'cap-1', stepDigest: null }] }));
  // Its full-size row, as the page's full-size pass wrote it, names another picture than the stored item.
  const rows = [...old, ...old.slice(0, 5).map((row): ResultEvidenceV1 => ({ ...row, stage: 'full-size', outputDigest: H('f'), verifiers: [] }))];
  for (const row of rows) expect(await db.writeResultEvidence(row)).toMatchObject({ ok: true });
  return (await db.readResultEvidenceOfJob(jobId)).rows;
}

describe('Keep N after a run whose Look has a taught step', () => {
  it('takes every result at once when the step only checked or measured, or its mask removed nothing', async () => {
    for (const step of ['passes-a-check', 'measures', 'removes-nothing'] as const) {
      await record(runs[step], step);
      expect(await keepN(runs[step], step), step).toBe(PHOTOS);
      expect((await db.readResultEvidenceOfJob(step)).rows[0], step).toMatchObject({ resultClass: 'computed', actedSteps: [] });
    }
  });

  it('takes the results the step changed after 20 clean spot checks, and none before', async () => {
    const run = runs['removes-a-mark'];
    await record(run);
    expect(await keepN(run)).toBe(0);
    await look(run, range(0, 19));
    expect(await keepN(run)).toBe(0);
    expect(await read(run)).toMatchObject({ checksLeft: new Map(range(0, PHOTOS).map(ordinal => [ordinal, 1])) });
    await look(run, [19]);
    expect(await keepN(run)).toBe(PHOTOS);
    expect((await db.readResultEvidenceOfJob('job-1')).rows[0]).toMatchObject({
      resultClass: 'computed-with-taught-step', actedSteps: [{ stepId: 'cap-1', stepDigest: run.contentDigest }] });
  });

  it('counts the spot checks planned for the step, and 20 results rather than 20 pictures', async () => {
    const run = runs['removes-a-mark'];
    await record(run);
    await look(run, range(0, 10), 'job-1', { sampled: false, shownReasons: [TAUGHT_STEP_TOKEN] });
    await look(run, range(10, 19));
    await look(run, range(0, 10), 'job-1', { outputDigest: H('e') });
    expect(await keepN(run)).toBe(0);
    await look(run, [19], 'job-1', { sampled: false, shownReasons: [] });
    expect(await keepN(run)).toBe(0);
    await look(run, [19], 'job-1', { sampled: false, shownReasons: [TAUGHT_STEP_TOKEN] });
    expect(await keepN(run)).toBe(PHOTOS);
  });

  it('takes none while a result looked at as fine stands set aside, or a look cannot be read', async () => {
    const run = runs['removes-a-mark'];
    await record(run);
    await look(run, range(0, 21));
    const { v: _v, seq: _seq, at: _at, installId: _install, ...aside } = EVENT_EXAMPLES['result-set-aside'];
    const about = { refId: 'ref-3', jobId: 'job-1', resultId: 'method:job-1:3' };
    await db.appendEvent({ ...aside, ...about });
    const turnedDown = await read(run);
    expect(turnedDown).toMatchObject({ join: new Set(), openEach: new Set(range(0, PHOTOS)) });
    expect(turnedDown).not.toHaveProperty('checksLeft');
    await db.appendEvent({ ...about, projectId: PROJECT.projectId, projectCreatedAt: PROJECT.projectCreatedAt, actor: 'person', type: 'result-put-back' });
    expect(await keepN(run)).toBe(PHOTOS);
    const partial = { ...db, readEventsOfType: async (...args: Parameters<ProjectRecordDb['readEventsOfType']>) => ({ ...await db.readEventsOfType(...args), unreadable: 1 }) };
    const unsure = await readKeepJoin(partial, PROJECT, 'job-1', async () => itemsOf(run));
    expect(unsure).toMatchObject({ status: 'ready', join: new Set() });
    expect(unsure).not.toHaveProperty('checksLeft');
  });
});

describe('a run finished before step digests were recorded', () => {
  it('takes its digests from its own saved plan as it is read, and leaves every stored row as it was', async () => {
    const checked = runs['passes-a-check'], empty = runs['removes-nothing'], acted = runs['removes-a-mark'];
    await recordAsBefore(checked, 'checked');
    await recordAsBefore(empty, 'empty');
    const stored = await recordAsBefore(acted, 'acted');
    expect(await keepN(checked, 'checked')).toBe(PHOTOS);
    expect(await keepN(empty, 'empty')).toBe(PHOTOS);
    expect(await keepN(acted, 'acted')).toBe(0);
    await look(acted, range(0, 20), 'acted');
    expect(await keepN(acted, 'acted')).toBe(PHOTOS);
    expect((await db.readResultEvidenceOfJob('acted')).rows).toEqual(stored);
    // Only the asked run is filled in: its looks give a newer run of the same Look nothing.
    await record(acted, 'newer');
    expect(await keepN(acted, 'newer')).toBe(0);
  });

  it('opens each when the plan, or the receipt behind a mask, cannot say what the step did', async () => {
    const acted = runs['removes-a-mark'], empty = runs['removes-nothing'];
    await recordAsBefore(acted, 'acted');
    await look(acted, range(0, 20), 'acted');
    const without = await readKeepJoin(db, PROJECT, 'acted', async () => itemsOf(acted), async () => { throw new Error('gone'); });
    expect(without).toMatchObject({ join: new Set(), openEach: new Set(range(0, PHOTOS)) });
    await recordAsBefore(empty, 'empty');
    expect(await readKeepJoin(db, PROJECT, 'empty', async () => [], async () => empty.versionJson)).toMatchObject({ join: new Set() });
  });
});
