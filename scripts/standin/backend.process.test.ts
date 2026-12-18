import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_OPERATION_PREVIEW_EDGE } from '@/lib/automation/generalImage/operationRegistry';
import { encodeGeneralImagePixels, renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { REPLAY_ENGINE_ID } from '../generalImageWorker/replayService';
import { createStandinBackend, STANDIN_LABEL, StandinPortBusyError, startStandinEngine, type StandinEngine } from './backend';
import { createStandinJournal, readStandinJournal, standinMaxInFlight, standinReportedMicros, standinSentPhotos, taskIdsOf } from './journal';
import { loadStandinScenario, parseStandinScenario, standinBehaviourFor, type StandinScenario } from './scenario';

const ORIGIN = 'http://127.0.0.1:5199';
const engines: StandinEngine[] = [];
afterEach(async () => { await Promise.all(engines.splice(0).map(engine => engine.close())); });

function scenario(sends: unknown[], otherwise: unknown = 'fine'): StandinScenario {
  return parseStandinScenario({ name: 'test', about: 'Test script.', turnCostMicros: 11_000, imageCostMicros: 37_000, sends, otherwise });
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => (address && typeof address !== 'string' ? resolve(address.port) : reject(new Error('No port'))));
    });
  });
}

/** Starts on a free loopback port; a port taken between the pick and the bind is refused, so it retries with another. */
async function start(script: StandinScenario): Promise<StandinEngine> {
  for (let attempt = 0; ; attempt += 1) {
    const port = await freePort();
    if (port === 48732 || port === 5173) continue;
    try {
      const engine = await startStandinEngine({ scenario: script, origin: ORIGIN, port, journalPath: null });
      engines.push(engine);
      return engine;
    } catch (error) {
      if (!(error instanceof StandinPortBusyError) || attempt > 8) throw error;
    }
  }
}

function planTurn(taskId: string): GeneralImageModelRequest {
  const size = { width: 64, height: 64 };
  return {
    version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, role: 'planner', goal: 'Make it warmer.',
    // The shared allowance a set sends; the ledger counts model money per assignment only with it.
    assignmentId: `asg-${taskId}`, assignmentAllowanceMicros: 0, assignmentModelAllowanceMicros: 400_000, assignmentTotalAllowanceMicros: 400_000,
    routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' },
    shareEvidence: true, planAllowed: false, imageServicesAllowed: false, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
    previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
    requirements: [{ id: 'req-1', text: 'Make it warmer.', status: 'open' }],
    remainingInspections: 0, remainingExperiments: 8,
    assets: [{ id: 'source', role: 'source', name: 'Picture', ...size }],
    layerProgram: {
      mode: 'plan', refusedRungs: [],
      scene: {
        native: size, working: size, backdrop: 'plain', subject: { x: 16, y: 16, width: 32, height: 32 }, tilt: null, corners: [],
        logoReference: false, upscale: false, generativeEditAvailable: true,
        parts: [{ pick: 1, id: 'backdrop', kind: 'backdrop', label: 'Backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true }],
      },
    },
    previews: [renderGeneralImagePreviewFromBytes(size.width, size.height, new Uint8Array(size.width * size.height * 4).fill(200), 'source', 'source', GENERAL_IMAGE_OPERATION_PREVIEW_EDGE)],
  } as GeneralImageModelRequest;
}

async function post(engine: StandinEngine, path: string, body: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`http://127.0.0.1:${String(engine.port)}${path}`, {
    method: 'POST', body: JSON.stringify(body),
    headers: { Origin: ORIGIN, Authorization: `Bearer ${engine.service.token}`, 'Content-Type': 'application/json' },
  });
  return { status: response.status, body: await response.json() as Record<string, unknown> };
}

async function until(check: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('Timed out waiting.');
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

describe('stand-in scenarios', () => {
  it('loads every bundled scenario and picks behaviours by send order', () => {
    for (const name of ['default', 'refusal', 'first-fails', 'two-failures', 'question', 'slow']) expect(loadStandinScenario(name).name).toBe(name);
    const script = loadStandinScenario('default');
    expect([1, 2, 3, 4, 5].map(index => standinBehaviourFor(script, index).kind)).toEqual(['fine', 'fine', 'needs-look', 'slow', 'fine']);
  });

  it('mirrors the journal to its file line by line and refuses a file that already holds a run', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'standin-journal-')), 'run', 'journal.jsonl');
    const journal = createStandinJournal(path, () => 5);
    const entry = journal.record({ kind: 'turn', role: 'planner', mode: 'plan', taskId: 't', sendIndex: 1, sent: true, pictureIndex: null, inFlight: 1, behaviour: 'fine', reportedMicros: 11_000 });
    expect(entry).toMatchObject({ seq: 1, t: 5 });
    expect(readStandinJournal(path)).toEqual([entry]);
    expect(() => createStandinJournal(path)).toThrow(/already holds entries/);
  });

  it('refuses a malformed scenario and a held-out path', () => {
    expect(() => scenario(['sometimes'])).toThrow(/send 1/);
    expect(() => scenario([{ kind: 'slow', ms: -1 }])).toThrow(/send 1/);
    expect(() => parseStandinScenario({ name: 'x', about: 'y', turnCostMicros: 1, imageCostMicros: 1, sends: [], otherwise: 'fine', extra: 1 })).toThrow(/exactly/);
    expect(() => loadStandinScenario('/tmp/heldout/a.json')).toThrow(/held-out/);
  });
});

describe('stand-in behaviours through the real engine service', () => {
  it('reports itself as the replay engine', async () => {
    const engine = await start(scenario([]));
    const response = await fetch(`http://127.0.0.1:${String(engine.port)}/v1/status`, { headers: { Origin: ORIGIN, Authorization: `Bearer ${engine.service.token}` } });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ workerId: REPLAY_ENGINE_ID, providerReady: true });
  });

  it('answers a fine plan and the real ledger settles the reported cost', async () => {
    const engine = await start(scenario(['fine']));
    const reply = await post(engine, '/v1/turn', planTurn('task-fine'));
    expect(reply.status).toBe(200);
    expect(reply.body.proposal).toMatchObject({ kind: 'layer-program-plan', summary: STANDIN_LABEL });
    const entries = engine.journal.entries();
    expect(standinSentPhotos(entries).map(entry => entry.taskId)).toEqual(['task-fine']);
    const ledger = engine.service.spendLedgerSnapshot!('asg-task-fine');
    expect(ledger).toMatchObject({ settledMicros: 11_000, heldMicros: 0, unconfirmedMicros: 0 });
    expect(standinReportedMicros(entries, taskIdsOf(ledger))).toBe(ledger.settledMicros);
  });

  it('refuses with 422 model-turn-refused and the ledger settles the refused turn', async () => {
    const engine = await start(scenario(['refuse']));
    const reply = await post(engine, '/v1/turn', planTurn('task-refused'));
    expect(reply.status).toBe(422);
    expect(reply.body).toMatchObject({ code: 'model-turn-refused', reason: 'provider-refused' });
    expect(standinReportedMicros(engine.journal.entries())).toBe(11_000);
    expect(engine.service.spendLedgerSnapshot!('asg-task-refused')).toMatchObject({ settledMicros: 11_000, unconfirmedMicros: 0 });
  });

  it('fails with 502 worker-failed; nothing is reported, so the ledger holds the call as unconfirmed', async () => {
    const engine = await start(scenario(['fail']));
    const reply = await post(engine, '/v1/turn', planTurn('task-failed'));
    expect(reply.status).toBe(502);
    expect(reply.body).toEqual({ code: 'worker-failed' });
    expect(engine.journal.entries()).toMatchObject([{ sent: true, behaviour: 'fail', reportedMicros: 0 }]);
    expect(engine.service.spendLedgerSnapshot!('asg-task-failed')).toMatchObject({ settledMicros: 0, unconfirmedMicros: GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall });
  });

  it('asks a question once, then plans the same task', async () => {
    const engine = await start(scenario(['question']));
    const first = await post(engine, '/v1/turn', planTurn('task-question'));
    expect(first.status).toBe(200);
    expect(first.body.proposal).toMatchObject({ kind: 'question', options: ['Stronger', 'Lighter'] });
    const second = await post(engine, '/v1/turn', { ...planTurn('task-question'), intentEpoch: 1, step: 2 });
    expect(second.status).toBe(200);
    expect(second.body.proposal).toMatchObject({ kind: 'layer-program-plan' });
    expect(standinSentPhotos(engine.journal.entries())).toHaveLength(1);
  });

  it('waits on a slow answer, counts both in flight, and the wait ends when the task is cancelled', async () => {
    const engine = await start(scenario([{ kind: 'slow', ms: 60_000 }, { kind: 'slow', ms: 60_000 }]));
    const first = post(engine, '/v1/turn', planTurn('task-slow-1'));
    const second = post(engine, '/v1/turn', planTurn('task-slow-2'));
    await until(() => engine.inFlight() === 2);
    expect(standinMaxInFlight(engine.journal.entries())).toBe(2);
    const started = Date.now();
    expect((await post(engine, '/v1/cancel', { taskId: 'task-slow-1' })).status).toBe(200);
    expect((await post(engine, '/v1/cancel', { taskId: 'task-slow-2' })).status).toBe(200);
    const replies = await Promise.all([first, second]);
    expect(Date.now() - started).toBeLessThan(10_000);
    for (const reply of replies) expect(reply.status).not.toBe(200);
    expect(engine.journal.entries().filter(entry => entry.kind === 'aborted').map(entry => entry.taskId).sort()).toEqual(['task-slow-1', 'task-slow-2']);
    expect(engine.inFlight()).toBe(0);
    // Nothing was reported for the aborted turns; the ledger holds each as unconfirmed at its ceiling.
    expect(standinReportedMicros(engine.journal.entries())).toBe(0);
    expect(engine.service.spendLedgerSnapshot!('asg-task-slow-1')).toMatchObject({ settledMicros: 0, unconfirmedMicros: GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall });
  });
});

describe('stand-in answers the engine does not reach without a page', () => {
  const backend = (sends: unknown[]) => {
    const journal = createStandinJournal(null);
    return { journal, ...createStandinBackend({ scenario: scenario(sends), journal }) };
  };
  const signal = new AbortController().signal;
  const reviewTurn = (taskId: string, candidateLabels?: string[]) => ({
    ...planTurn(taskId), intentEpoch: 1,
    layerProgram: { mode: 'review', review: { allowedLayerIds: ['standin-warm'], ...(candidateLabels ? { candidateLabels } : {}) } },
  }) as unknown as GeneralImageModelRequest;

  it('passes a fine draft and finds a problem in a needs-look draft at review, critique and repair', async () => {
    const fine = backend(['fine']);
    await fine.backend.propose(planTurn('a'), signal);
    expect((await fine.backend.propose(reviewTurn('a'), signal)).proposal).toMatchObject({ kind: 'layer-program-review', findings: [] });

    const look = backend(['needs-look']);
    await look.backend.propose(planTurn('b'), signal);
    expect((await look.backend.propose(reviewTurn('b'), signal)).proposal).toMatchObject({ kind: 'layer-program-review', findings: [{ layerId: 'standin-warm', result: 'fail' }] });
    expect((await look.backend.propose({ ...planTurn('b'), role: 'critic', layerProgram: undefined } as GeneralImageModelRequest, signal)).proposal).toMatchObject({ kind: 'critique', verdict: 'revise' });
    const repair = { ...planTurn('b'), layerProgram: { mode: 'repair', repair: { targetLayerId: 'standin-warm' } } } as unknown as GeneralImageModelRequest;
    expect((await look.backend.propose(repair, signal)).proposal).toMatchObject({ kind: 'layer-program-cannot-meet', deliverBestDraft: true });
    expect((await look.backend.propose(reviewTurn('b', ['A', 'B']), signal)).proposal).toMatchObject({ kind: 'layer-program-rank', decision: { winner: 'A' } });
    expect(look.journal.entries().map(entry => entry.reportedMicros)).toEqual([11_000, 11_000, 11_000, 11_000, 11_000]);
  });

  it('tints an image edit and reports its charge, capped at the request ceiling', async () => {
    const { backend: scripted, journal } = backend(['fine']);
    const source = encodeGeneralImagePixels(2, 1, new Uint8Array([10, 20, 30, 255, 250, 20, 30, 255]))!;
    const request = { taskId: 'edit', source, mask: null, maxCostMicros: 30_000 } as unknown as GeneralImageServiceRequest;
    const result = await scripted.imageEdit(request, signal);
    expect(result).toMatchObject({ chargedMicros: 30_000, costStatus: 'reported', summary: STANDIN_LABEL });
    expect(journal.entries()).toMatchObject([{ kind: 'image-edit', reportedMicros: 30_000 }]);
  });

  it('refuses every sandbox program', async () => {
    const { runner } = backend([]);
    expect(await runner.available()).toBe(true);
    expect(await runner.experiment({} as never, signal)).toMatchObject({ kind: 'refused', diagnostic: { code: 'runtime-unavailable' } });
  });
});
