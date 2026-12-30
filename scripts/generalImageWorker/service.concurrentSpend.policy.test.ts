import { createServer } from 'node:net';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageModelRoutingPolicy } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY as policy, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createAgyAcpWarmRunner, verifyAgyExecutable, type AgyProcessResult } from './agyCliProcess';
import { createAgyCliGeneralImageProviderBackend, createAgyCliRoutingPolicy } from './agyCliProvider';
import { runClaudeCliProcess, verifyClaudeExecutable } from './claudeCliProcess';
import { createClaudeCliGeneralImageProviderBackend, createClaudeCliRoutingPolicy } from './claudeCliProvider';
import { codexAppServerAuthFile } from './codexAppServerProcess';
import { verifyCodexExecutable } from './codexCliProcess';
import { createCodexCliGeneralImageProviderBackend, createCodexCliRoutingPolicy } from './codexCliProvider';
import { generalImageModelInputParts, prepareGeneralImageModelContract } from './modelContract';
import { createInMemoryImageReservationLedger } from './imageReservationLedger';
import { modelAllowanceRefusal } from './modelAllowanceRefusal';
import { createGeneralImageWorkerService, type GeneralImageWorkerBackend, type GeneralImageWorkerService } from './service';

vi.mock('./codexAppServerProcess', async importOriginal => ({ ...await importOriginal<typeof import('./codexAppServerProcess')>(), codexAppServerAuthFile: vi.fn() }));
vi.mock('./agyCliProcess', async importOriginal => ({ ...await importOriginal<typeof import('./agyCliProcess')>(), verifyAgyExecutable: vi.fn(), createAgyAcpWarmRunner: vi.fn() }));
vi.mock('./claudeCliProcess', async importOriginal => ({ ...await importOriginal<typeof import('./claudeCliProcess')>(), verifyClaudeExecutable: vi.fn(), runClaudeCliProcess: vi.fn() }));
vi.mock('./codexCliProcess', async importOriginal => ({ ...await importOriginal<typeof import('./codexCliProcess')>(), verifyCodexExecutable: vi.fn() }));

const origin = 'http://127.0.0.1:38481';
const token = 'a'.repeat(64);
const payload: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'planner',
  routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' },
  maxModelCostMicros: 500_000, planAllowed: true, goal: 'Restore color',
  assets: [{ id: 'source', name: 'Photo', role: 'source', width: 1, height: 1 }],
  journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true,
  remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [],
  imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Restore color', status: 'open' }], step: 1,
};

let service: GeneralImageWorkerService | undefined;
let ledgerDirectory: string | undefined;
afterEach(async () => {
  await service?.close();
  service = undefined;
  if (ledgerDirectory) await rm(ledgerDirectory, { recursive: true, force: true });
  ledgerDirectory = undefined;
});

async function fixture(
  modelRouting: GeneralImageModelRoutingPolicy, propose: GeneralImageWorkerBackend['propose'], reservationLedgerPath?: string,
) {
  const port = await new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => address && typeof address !== 'string' ? resolve(address.port) : reject(Error('Port unavailable')));
    });
  });
  const backend: GeneralImageWorkerBackend = {
    status: async () => ({
      version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready', provider: modelRouting.plannerProvider,
      model: modelRouting.routine.model, providerReady: true, modelRouting, imageService: null,
    }),
    propose,
    imageEdit: async () => { throw Error('Image dispatch was unexpected'); },
  };
  const runner = { available: async () => true, experiment: async () => { throw Error('Sandbox dispatch was unexpected'); }, cancel: async () => {} };
  service = createGeneralImageWorkerService({ backend, runner, port, origin, token, reservationLedgerPath });
  await service.listen();
  return {
    service,
    base: `http://127.0.0.1:${port}/v1`,
    call: (body: unknown) => fetch(`http://127.0.0.1:${port}/v1/turn`, {
      method: 'POST',
      headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  };
}

it('durably counts ordinary planner and critic calls against the rolling cap', async () => {
  ledgerDirectory = await mkdtemp(join(tmpdir(), 'gimpshop-ordinary-spend-'));
  const ledgerPath = join(ledgerDirectory, 'ledger.json');
  const ceiling = 2_000_000;
  const routing = { ...policy, routine: { ...policy.routine, maxCostMicrosPerCall: ceiling }, critic: { ...policy.critic, maxCostMicrosPerCall: ceiling } };
  const propose = vi.fn<GeneralImageWorkerBackend['propose']>(async request => {
    const answer = generalImageTestTurn(request, request.role === 'planner'
      ? { kind: 'question', question: 'Which color?', options: [] }
      : { kind: 'critique', verdict: 'accept', issues: [], summary: 'Looks good.' });
    return { ...answer, receipt: { ...answer.receipt, reservedMicros: ceiling, usage: { ...answer.receipt.usage!, estimatedCostMicros: ceiling } } };
  });
  const ordinary = { ...payload, maxModelCostMicros: 2 * ceiling };
  const first = await fixture(routing, propose, ledgerPath);
  expect((await first.call(ordinary)).status).toBe(200);
  expect((await first.call({
    ...ordinary, role: 'critic', routing: { route: 'critic', reason: 'critic' }, planAllowed: false,
    requirements: [{ id: 'req-1', text: 'Restore color' }],
  })).status).toBe(200);
  const disk = JSON.parse(await readFile(ledgerPath, 'utf8'));
  expect(disk.records).toEqual(Array.from({ length: 2 }, () =>
    expect.objectContaining({ taskId: ordinary.taskId, chargedMicros: ceiling, status: 'settled' })));
  await first.service.close();
  const reopened = await fixture(routing, propose, ledgerPath);
  expect((await reopened.call({ ...ordinary, taskId: 'fresh' })).status).toBe(409);
  expect(propose).toHaveBeenCalledTimes(2);
});

it('reads and changes worker caps only through the authenticated connection', async () => {
  ledgerDirectory = await mkdtemp(join(tmpdir(), 'gimpshop-worker-caps-'));
  const ledgerPath = join(ledgerDirectory, 'ledger.json');
  const propose = vi.fn<GeneralImageWorkerBackend['propose']>();
  const first = await fixture(policy, propose, ledgerPath);
  const call = (base: string, proof?: string, body?: unknown, requestOrigin = origin) => fetch(`${base}/spend/caps`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Origin: requestOrigin, ...(proof ? { Authorization: `Bearer ${proof}` } : {}), 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const changed = { sessionMicros: 6_000_000, dailyMicros: 7_000_000 };
  expect((await call(first.base, undefined, changed)).status).toBe(403);
  expect((await call(first.base, token, changed, 'http://127.0.0.1:38480')).status).toBe(403);
  const initial = await call(first.base, token);
  expect(initial.status).toBe(200);
  expect(await initial.json()).toEqual({ sessionMicros: 5_000_000, dailyMicros: 5_000_000 });
  expect((await call(first.base, token, { ...changed, sessionMicros: -1 })).status).toBe(400);
  const asked = await call(first.base, token, changed);
  expect(asked.status).toBe(409);
  const { confirmation, ...question } = await asked.json() as { confirmation: string };
  const from = { sessionMicros: 5_000_000, dailyMicros: 5_000_000 };
  expect(question).toEqual({ code: 'confirmation-required', from, to: changed });
  expect(await (await call(first.base, token)).json()).toEqual(from);
  expect((await call(first.base, token, { ...changed, confirmation: true })).status).toBe(400);
  expect((await call(first.base, undefined, { ...changed, confirmation })).status).toBe(403);
  const confirmed = await call(first.base, token, { ...changed, confirmation });
  expect(confirmed.status).toBe(200);
  expect(await confirmed.json()).toEqual(changed);
  const reused = await call(first.base, token, { ...changed, confirmation });
  expect(reused.status).toBe(409);
  expect(await reused.json()).toEqual({ code: 'confirmation-refused' });
  const lowered = { ...changed, sessionMicros: 1_000_000 };
  expect((await call(first.base, token, lowered)).status).toBe(200);
  await first.service.close();
  const reopened = await fixture(policy, propose, ledgerPath);
  expect(await (await call(reopened.base, token)).json()).toEqual(lowered);
  expect(propose).not.toHaveBeenCalled();
});

it.each(['planner', 'critic'] as const)('omits original names from the outbound %s payload', role => {
  const originalName = 'Private client invoice.tiff';
  const prepared = prepareGeneralImageModelContract({
    ...payload, assets: [{ ...payload.assets[0]!, name: originalName }], role,
    routing: role === 'planner' ? payload.routing : { route: 'critic', reason: 'critic' },
  });
  expect(JSON.stringify(generalImageModelInputParts(prepared))).not.toContain(originalName);
});

describe('shared assignment model spend', () => {
 it('checks the rolling spend cap across fresh assignments and worker restarts', async () => {
  ledgerDirectory = await mkdtemp(join(tmpdir(), 'gimpshop-cross-assignment-spend-'));
  const ledgerPath = join(ledgerDirectory, 'ledger.json');
  const ceiling = 3_000_000;
  const routing = { ...policy, routine: { ...policy.routine, maxCostMicrosPerCall: ceiling } };
  const charges: string[] = [];
  const propose: GeneralImageWorkerBackend['propose'] = async request => {
   charges.push(request.taskId);
   const answer = generalImageTestTurn(request, { kind: 'question', question: 'Which color?', options: [] });
   return { ...answer, receipt: { ...answer.receipt, reservedMicros: ceiling, usage: { ...answer.receipt.usage!, estimatedCostMicros: ceiling } } };
  };
  const assignment = (taskId: string) => ({
   ...payload, taskId, assignmentId: taskId, maxModelCostMicros: ceiling,
   assignmentAllowanceMicros: 0, assignmentModelAllowanceMicros: ceiling, assignmentTotalAllowanceMicros: ceiling,
  });
  const first = await fixture(routing, propose, ledgerPath);
  expect((await first.call(assignment('first'))).status).toBe(200);
  expect(first.service.spendLedgerSnapshot!('first').settledMicros).toBe(ceiling);
  await first.service.close();

  const reopened = await fixture(routing, propose, ledgerPath);
  expect((await reopened.call(assignment('second'))).status).toBe(409);
  expect(reopened.service.spendLedgerSnapshot!('second').calls).toHaveLength(0);
  expect(charges).toEqual(['first']);
 });

 it('releases a Codex setup refusal before dispatch so a sibling can use the same allowance', async () => {
  const routing = createCodexCliRoutingPolicy();
  const cap = routing.routine.maxCostMicrosPerCall;
  const codex = createCodexCliGeneralImageProviderBackend({ executablePath: '/fixture/codex', workerId: 'fixture' });
  vi.mocked(verifyCodexExecutable).mockResolvedValue({ path: '/fixture/codex', requestedPath: '/fixture/codex', identity: 'fixture' });
  vi.mocked(codexAppServerAuthFile).mockRejectedValueOnce(new Error('App server setup failed.'));
  try {
   const { call, service: worker } = await fixture(routing, async (request, signal, deadline) => {
    if (request.taskId === 'first') return codex.propose(request, signal, deadline);
    const answer = generalImageTestTurn(request, { kind: 'question', question: 'Which color?', options: [] });
    return { ...answer, receipt: { ...answer.receipt, model: routing.routine.model, reservedMicros: cap } };
   });
   const shared = {
    ...payload, routingPolicyId: routing.policyId, assignmentId: 'shared-setup', maxModelCostMicros: cap,
    assignmentModelAllowanceMicros: cap, assignmentTotalAllowanceMicros: cap, assignmentAllowanceMicros: 0,
   };
   const first = await call({ ...shared, taskId: 'first' });
   expect(first.status).toBe(422);
   expect(await first.json()).toMatchObject({ reason: 'provider-refused', receipt: null });
   expect(codexAppServerAuthFile).toHaveBeenCalledOnce();
   const settled = worker.spendLedgerSnapshot!('shared-setup');
   expect(settled.blocked).not.toBe(true);
   expect(settled).toMatchObject({
    heldMicros: 0, unconfirmedMicros: 0, settledMicros: 0,
    calls: [expect.objectContaining({ taskId: 'first', status: 'released' })],
   });
   expect((await call({ ...shared, taskId: 'second' })).status).toBe(200);
  } finally {
   await codex.close?.();
  }
 });

 async function photoThenSibling(provider: 'agy-cli' | 'claude-cli', end: 'not-installed' | 'refused-before-prompt' | 'no-process' | 'refused-after-prompt' | 'timed-out' | 'no-usage' | 'unknown-answer' | 'unknown-answer-with-usage') {
  const executable = { path: '/fixture/cli', requestedPath: '/fixture/cli', identity: 'fixture' };
  const receipt = { pid: 7, exitCode: null, seconds: 1, stdoutBytes: 0, stderrBytes: 0, signalFailures: 0, groupAbsent: true, workspaceRemoved: true, retainedWorkspace: null, permissionDenials: 0 } as const;
  const failure = end === 'no-process' ? 'spawn-error' as const : end === 'timed-out' ? 'deadline' as const : 'protocol-error' as const;
  const result: AgyProcessResult = {
   stdout: new Uint8Array(), receipt: { ...receipt, pid: end === 'no-process' ? null : 7, failure },
   ...(end === 'refused-before-prompt' ? { notSignedIn: true as const, promptNeverSent: true as const } : {}),
   ...(end === 'refused-after-prompt' ? { usageLimited: true as const, ownPromptRefused: true as const, ownPromptError: '{"message":"rate limit"}' } : {}),
  };
  const verify = end === 'not-installed' ? Promise.reject(Object.assign(new Error('missing'), { code: 'ENOENT' })) : Promise.resolve(executable);
  verify.catch(() => undefined);
  vi.mocked(verifyAgyExecutable).mockReturnValue(verify);
  vi.mocked(verifyClaudeExecutable).mockReturnValue(verify);
  vi.mocked(createAgyAcpWarmRunner).mockReturnValue({ runTurn: async () => result, close: async () => undefined });
  vi.mocked(runClaudeCliProcess).mockResolvedValue({ stdout: new Uint8Array(), receipt: { ...receipt, pid: end === 'no-process' ? null : 7, failure: failure === 'protocol-error' ? 'stdin-error' : failure } });
  const routing = provider === 'agy-cli' ? createAgyCliRoutingPolicy() : createClaudeCliRoutingPolicy();
  const unknownAnswer = end === 'unknown-answer' || end === 'unknown-answer-with-usage';
  if (unknownAnswer) {
   const answer = end === 'unknown-answer' ? 'Here is your answer'
    : JSON.stringify({ type: 'result', subtype: 'success', modelUsage: { [routing.routine.model]: { inputTokens: 10, outputTokens: 5 } } });
   vi.mocked(runClaudeCliProcess).mockResolvedValue({ stdout: Buffer.from(answer), receipt: { ...receipt, exitCode: 0, failure: null } });
  }
  vi.mocked(runClaudeCliProcess).mockClear();
  const cli = provider === 'agy-cli'
   ? createAgyCliGeneralImageProviderBackend({ executablePath: '/fixture/cli', workerId: 'fixture' })
   : createClaudeCliGeneralImageProviderBackend(unknownAnswer
    ? { executablePath: process.execPath, workerId: 'fixture', signature: { signedByAnthropic: async () => true, versionLine: async () => '9.0.0 (Claude Code)' } }
    : { executablePath: '/fixture/cli', workerId: 'fixture', signature: null });
  const cap = routing.routine.maxCostMicrosPerCall;
  const { call, service: worker } = await fixture(routing, async (request, signal, deadline) => {
   if (request.taskId === 'first') return cli.propose(request, signal, deadline);
   const answer = generalImageTestTurn(request, { kind: 'question', question: 'Which color?', options: [] });
   return { ...answer, receipt: { ...answer.receipt, model: routing.routine.model, reservedMicros: cap } };
  });
  const shared = { ...payload, routingPolicyId: routing.policyId, assignmentId: 'photos', maxModelCostMicros: 4 * cap,
   assignmentModelAllowanceMicros: 4 * cap, assignmentTotalAllowanceMicros: 4 * cap, assignmentAllowanceMicros: 0 };
  const first = await call({ ...shared, taskId: 'first' });
  expect(first.status).toBe(422);
  await first.json();
  const second = await call({ ...shared, taskId: 'second' });
  expect(runClaudeCliProcess).toHaveBeenCalledTimes(provider === 'claude-cli' && end !== 'not-installed' ? 1 : 0);
  return { status: second.status, body: await second.json(), spend: worker.spendLedgerSnapshot!('photos') };
 }

 it.each([
  ['agy-cli', 'not-installed'], ['agy-cli', 'no-process'], ['agy-cli', 'refused-before-prompt'],
  ['claude-cli', 'not-installed'], ['claude-cli', 'no-process'],
 ] as const)('%s: a refusal proven to come before anything was sent (%s) leaves the allowance open for the next photo', async (provider, end) => {
  const { status, spend } = await photoThenSibling(provider, end);
  expect(status).toBe(200);
  expect(spend.blocked).not.toBe(true);
  expect(spend).toMatchObject({ heldMicros: 0, unconfirmedMicros: 0 });
  expect(spend.calls).toContainEqual(expect.objectContaining({ taskId: 'first', status: 'released' }));
 });

 it.each([
  ['agy-cli', 'timed-out'], ['agy-cli', 'refused-after-prompt'], ['claude-cli', 'timed-out'], ['claude-cli', 'no-usage'],
  ['claude-cli', 'unknown-answer'],
 ] as const)('%s: a call that may have been sent (%s) stays uncertain, and the next photo is told that and not that the money ran out', async (provider, end) => {
  const { status, body, spend } = await photoThenSibling(provider, end);
  expect(status).toBe(409);
  expect(body).toEqual({ code: 'model-allowance-unconfirmed' });
  expect(spend).toMatchObject({ blocked: true, unconfirmedMicros: 1000, remainingMicros: 3000 });
 });

 it('books an answer in an unknown form at the usage it reports, never as unsent', async () => {
  const { status, spend } = await photoThenSibling('claude-cli', 'unknown-answer-with-usage');
  expect(status).toBe(200);
  expect(spend.calls).toContainEqual(expect.objectContaining({ taskId: 'first', status: 'settled', costStatus: 'reported' }));
 });

 it.each(['cleared', 'settled late'] as const)('still names the unclear answer, not the money, once the charge that stopped the allowance is %s', async end => {
  const ledger = createInMemoryImageReservationLedger();
  await ledger.checkOrCreateAssignment('photos', 0, { modelMicros: 4000, totalMicros: 4000 });
  await ledger.reserveAssignmentCall('model', { reservationId: 'lost', assignmentId: 'photos', taskId: 'first', reservedMicros: 1000 }, new AbortController().signal);
  await ledger.markUnconfirmed('lost');
  if (end === 'cleared') await ledger.clearUnconfirmed('photos', 'lost');
  else await ledger.settle('lost', { chargedMicros: 400, costStatus: 'actual', estimated: false });
  const record = ledger.assignmentSnapshot('photos');
  expect(record).toMatchObject({ blocked: true, unconfirmedMicros: 0 });
  expect(modelAllowanceRefusal(record)).toEqual({ code: 'model-allowance-unconfirmed' });
  await ledger.close();
 });

 it.each(['overage', 'unconfirmed'] as const)('waits for settlement and blocks siblings after %s', async failure => {
  const ceiling = 200_000;
  const cap = 500_000;
  const sharedPolicy = { ...policy, routine: { ...policy.routine, maxCostMicrosPerCall: ceiling } };

  const gates = Array.from({ length: 4 }, () => {
    let release!: () => void;
    const promise = new Promise<void>(resolve => { release = resolve; });
    return { promise, release };
  });
  let dispatched = 0;
  const propose: GeneralImageWorkerBackend['propose'] = async request => {
   const ordinal = dispatched++;
   expect(request).not.toHaveProperty('assignmentModelAllowanceMicros');
   expect(request).not.toHaveProperty('assignmentTotalAllowanceMicros');
   await gates[ordinal]!.promise;
   if (failure === 'unconfirmed' && ordinal === 2) throw new Error('transport lost');
   const result = generalImageTestTurn(request, { kind: 'question', question: 'Which color?', options: [] });
   return { ...result, receipt: { ...result.receipt, reservedMicros: ceiling, usage: { ...result.receipt.usage!, estimatedCostMicros: ordinal === 2 ? 220_000 : 150_000 } } };
  };
  const { call, service: worker } = await fixture(sharedPolicy, propose);
  const requests = gates.map((_, ordinal) => call({
   ...payload, taskId: 'parallel-' + ordinal, assignmentId: 'shared-photos', maxModelCostMicros: cap,
   assignmentModelAllowanceMicros: cap, assignmentTotalAllowanceMicros: cap,
   assignmentAllowanceMicros: 0, maxImageCostMicros: 0, imageServicesAllowed: false, imageService: undefined,
  }));
  const snapshot = () => worker.spendLedgerSnapshot!('shared-photos');
  try {
   await vi.waitFor(() => expect(dispatched).toBe(2));
   expect(snapshot()).toMatchObject({ allowanceMicros: cap, heldMicros: 400_000, settledMicros: 0 });
   gates[0]!.release();
   await vi.waitFor(() => expect(snapshot().settledMicros).toBe(150_000));
   expect(dispatched).toBe(2);
   gates[1]!.release();
   await vi.waitFor(() => expect(dispatched).toBe(3));
   expect(snapshot()).toMatchObject({ heldMicros: 200_000, settledMicros: 300_000, remainingMicros: 0 });
   gates[2]!.release();
   const responses = await Promise.all(requests);
   expect(responses.map(response => response.status).sort()).toEqual([200, 200, 409, 502]);
   expect(await responses.find(response => response.status === 409)!.json())
    .toEqual({ code: failure === 'overage' ? 'model-budget-exhausted' : 'model-allowance-unconfirmed' });
   expect(dispatched).toBe(3);
   expect(snapshot()).toMatchObject(failure === 'overage'
    ? { blocked: true, heldMicros: 0, settledMicros: 520_000 }
    : { blocked: true, heldMicros: 0, settledMicros: 300_000, unconfirmedMicros: 200_000 });
  } finally {
   for (const gate of gates) gate.release();
   await Promise.allSettled(requests);
  }
 });
});
