/** Full-chain qualification is explicit: dry-run spends nothing; mock uses OCI but no provider; live requires a disclosed allowance. */
import { homedir } from 'node:os';
import assert from 'node:assert/strict';
import { isRecord } from '@/lib/guards';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { GeneralImageDockerRunner } from './dockerRunner';
import { createGeneralImageProviderBackend } from './provider';
import { createGeneralImageLauncherBackend, generalImageLauncherBackendConfiguration, generalImagePlannerUsesCli } from './launcherBackend';
import { createGeneralImageWorkerService } from './service';
import { GENERAL_IMAGE_COMPOUND_QUALIFICATION_FIXTURE, GENERAL_IMAGE_QUALIFICATION_FIXTURES, generalImageQualificationFixtureDigest, type GeneralImageCompoundQualificationFixture, type GeneralImageQualificationFixture } from './qualification/fixtures';
import { GENERAL_IMAGE_QUALIFICATION_MODEL_IDS, qualificationCritiqueProposal, createQualificationCanvasStub, endlessProgram, expectedCompoundFixtureProgram, expectedFixtureProgram, fixtureReceipt, observationProgram, qualificationFixtureAssets, qualificationPixelsDigest, qualificationProviderResponse, syntaxFailureProgram } from './qualification/harness';
import { LIVE_CALL_RESERVE_MICROS, LIVE_MAX_INPUT_TOKENS, LIVE_MAX_OUTPUT_TOKENS, createLiveCallReservation } from './qualification/liveBudget';

type Mode = 'dry-run' | 'mock' | 'live';
interface Options { readonly mode: Mode; readonly dockerSocket: string; readonly liveAllowed: boolean; readonly maxCostMicros: number; readonly maxCalls: number }
interface Usage { readonly inputTokens: number | null; readonly outputTokens: number | null; readonly totalTokens: number | null }
interface TaskReceipt { readonly fixtureId: string; readonly phase: string; readonly modelCalls: number; readonly experiments: number; readonly inspections: number; readonly publication: string; readonly fixtureHashes: unknown; readonly oracle: unknown; readonly roles: readonly string[]; readonly sawDiagnostic: boolean; readonly sawObservation: boolean; readonly sawCrop: boolean; readonly taskReceipts?: readonly Readonly<{ taskId: string; step: number; historyEntryId: string; layerId: string; publication: string }>[] }

const ORIGIN = 'http://127.0.0.1:5173';
const DEFAULT_SOCKET = `${homedir()}/.colima/gimpshop-image-agent/docker.sock`;
const STEER_DIRECTION = 'Use a cooler blue for the marked recolour while preserving every protected pixel.';
const exec = promisify(execFile);

function argument(name: string): string | null { const at = process.argv.indexOf(name); return at < 0 ? null : process.argv[at + 1] ?? null; }
function integer(name: string, fallback: number): number { const value = argument(name); if (value === null) return fallback; const parsed = Number(value); if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error(`Invalid ${name}.`); return parsed; }
function options(): Options {
  const mode = argument('--mode') ?? 'dry-run';
  if (mode !== 'dry-run' && mode !== 'mock' && mode !== 'live') throw new Error('Use --mode dry-run, mock, or live.');
  return Object.freeze({ mode, dockerSocket: argument('--docker-socket') ?? DEFAULT_SOCKET, liveAllowed: process.argv.includes('--allow-live'), maxCostMicros: integer('--max-cost-micros', 0), maxCalls: integer('--max-calls', 6) });
}
function outputProposal(proposal: GeneralImageProposal): Response { return new Response(JSON.stringify({ status: 'completed', output: [{ content: [{ type: 'output_text', text: JSON.stringify({ proposal }) }] }] }), { status: 200, headers: { 'Content-Type': 'application/json' } }); }
function mockModelTransport(delegate: typeof fetch): typeof fetch {
  return async (url, init) => {
    if (String(url) === 'https://api.openai.com/v1/models') return new Response(JSON.stringify({ data: GENERAL_IMAGE_QUALIFICATION_MODEL_IDS.map(id => ({ id })) }));
    if (String(url) === 'https://api.openai.com/v1/responses/input_tokens') return new Response(JSON.stringify({ input_tokens: 100 }));
    const response = await delegate(url, init);
    const payload: unknown = await response.clone().json();
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return response;
    const body = JSON.parse(String(init?.body)) as { model: string };
    return new Response(JSON.stringify({ ...payload, model: body.model, service_tier: 'default', usage: { input_tokens: 100, output_tokens: 50, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 } } }), { status: response.status, headers: { 'Content-Type': 'application/json' } });
  };
}
function requestMetadata(init: RequestInit | undefined): Record<string, unknown> {
  const body = JSON.parse(String(init?.body ?? '{}')) as { input?: Array<{ content?: Array<{ type?: string; text?: string }> }> };
  const text = body.input?.[0]?.content?.find(part => part.type === 'input_text')?.text;
  return text ? JSON.parse(text) as Record<string, unknown> : {};
}
function hasCropMetadata(init: RequestInit | undefined): boolean {
  const body = JSON.parse(String(init?.body ?? '{}')) as { input?: Array<{ content?: Array<{ type?: string; text?: string }> }> };
  return body.input?.[0]?.content?.some(part => {
    if (part.type !== 'input_text' || typeof part.text !== 'string') return false;
    try { const value = JSON.parse(part.text) as Record<string, unknown>; return value.crop !== null && typeof value.crop === 'object'; } catch { return false; }
  }) ?? false;
}
function usage(value: unknown): Usage {
  const record = value !== null && typeof value === 'object' ? value as Record<string, unknown> : {};
  const raw = record.usage !== null && typeof record.usage === 'object' ? record.usage as Record<string, unknown> : {};
  const number = (name: string) => typeof raw[name] === 'number' && Number.isFinite(raw[name]) ? raw[name] : null;
  return Object.freeze({ inputTokens: number('input_tokens'), outputTokens: number('output_tokens'), totalTokens: number('total_tokens') });
}
function estimateMicros(observed: readonly Usage[]): number {
  return observed.reduce((total, item) => total + Math.ceil((item.inputTokens ?? LIVE_MAX_INPUT_TOKENS) * 2.5 + (item.outputTokens ?? LIVE_MAX_OUTPUT_TOKENS) * 5), 0);
}
function withNodeOrigin<T>(run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers); headers.set('Origin', ORIGIN);
    return original(input, { ...init, headers });
  }) as typeof fetch;
  return run().finally(() => { globalThis.fetch = original; });
}
function pythonCandidate(fixture: GeneralImageQualificationFixture): GeneralImageProposal { return { kind: 'experiment', program: expectedFixtureProgram(fixture), explanation: 'Run the fixed fixture method through the isolated worker.' }; }
function revisedPythonCandidate(fixture: GeneralImageQualificationFixture): GeneralImageProposal {
  const pixels = new Uint8Array(fixture.expected.rgba);
  const pixel = fixture.artifactPixels.find(item => {
    const offset = item * 4;
    return [0, 1, 2, 3].some(channel => pixels[offset + channel] !== fixture.source.rgba[offset + channel]);
  });
  if (pixel === undefined) throw new Error(`Fixture ${fixture.id} has no editable changed pixel for the revision proof.`);
  const offset = pixel * 4;
  const channel = [0, 1, 2, 3].find(item => pixels[offset + item] !== fixture.source.rgba[offset + item]);
  if (channel === undefined) throw new Error(`Fixture ${fixture.id} has no editable changed channel for the revision proof.`);
  const expected = pixels[offset + channel]!;
  const source = fixture.source.rgba[offset + channel]!;
  const revised = [expected === 255 ? expected - 1 : expected + 1, expected === 0 ? expected + 1 : expected - 1]
    .find(value => value !== source);
  if (revised === undefined) throw new Error(`Fixture ${fixture.id} has no distinct editable revision value.`);
  pixels[offset + channel] = revised;
  const required = fixture.reference === null ? 'images["mask"]' : 'images["reference"]';
  return {
    kind: 'experiment',
    program: [
      'def edit(images, context):',
      `    _admitted = ${required}.shape`,
      `    out = np.array(${JSON.stringify(Array.from(pixels))}, dtype=np.uint8).reshape((${fixture.expected.height}, ${fixture.expected.width}, 4))`,
      `    return {"pixels": out, "summary": "Revision candidate for ${fixture.id}", "measurements": {"fixture pixels": ${fixture.expected.width * fixture.expected.height}}}`,
    ].join('\n'),
    explanation: 'Provide a distinct mask-safe revision before the frozen exact candidate.',
  };
}
async function docker(socket: string, args: readonly string[]): Promise<string> { return (await exec('docker', ['--host', `unix://${socket}`, ...args], { timeout: 10_000, maxBuffer: 1024 * 1024, env: { PATH: process.env.PATH, DOCKER_CONFIG: '/dev/null' } })).stdout.trim(); }
async function workerContainers(socket: string, all = false): Promise<readonly string[]> { return (await docker(socket, ['ps', ...(all ? ['--all'] : []), '--quiet', '--no-trunc', '--filter', 'label=gimpshop.general-image-worker=1'])).split(/\s+/).filter(Boolean); }
async function waitForWorkerContainer(socket: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) { if ((await workerContainers(socket)).length > 0) return; await new Promise(resolve => setTimeout(resolve, 20)); }
  throw new Error('The Stop probe did not reach a labeled OCI container.');
}

async function waitForWorkerRemoval(socket: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) { if ((await workerContainers(socket, true)).length === 0) return; await new Promise(resolve => setTimeout(resolve, 20)); }
  throw new Error('Stopped OCI work did not leave an empty worker namespace.');
}

async function waitForHeld(controller: ReturnType<typeof createGeneralImageTaskController>): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const view = controller.getSnapshot();
    if (view.phase === 'held' && view.holdPoint === 'before-critic') return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error('The compound qualification did not hold before critic review.');
}

function mockFetcher(fixture: GeneralImageQualificationFixture, roles: string[], observations: { diagnostic: boolean; report: boolean; crop: boolean }): typeof fetch {
  let planner = 0; let critic = 0;
  return (async (_input, init) => {
    const metadata = requestMetadata(init); const role = String(metadata.role); roles.push(role);
    const reported = Array.isArray(metadata.observations) ? metadata.observations : [];
    observations.diagnostic ||= reported.some(item => item !== null && typeof item === 'object' && 'diagnostic' in item);
    observations.report ||= reported.some(item => item !== null && typeof item === 'object' && 'report' in item);
    observations.crop ||= hasCropMetadata(init);
    if (role === 'critic') {
      assert.deepEqual(metadata.observations, [], 'The critic must not receive planner reports or diagnostics.');
      assert.deepEqual(metadata.journal, [], 'The critic must not receive the author journal.');
      if (critic++ === 0) return new Response(JSON.stringify({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (critic === 2) return outputProposal(qualificationCritiqueProposal(requirementEntries(metadata), { kind: 'critique', verdict: 'revise', summary: 'Request one deterministic revision.', issues: ['Use the frozen target bytes.'], metRequirementIds: [], unmetRequirementIds: requirementEntries(metadata).map(requirement => requirement.id) }));
      return outputProposal(qualificationCritiqueProposal(requirementEntries(metadata), { kind: 'critique', verdict: 'accept', summary: 'The candidate is mechanically admitted.', issues: [], metRequirementIds: requirementEntries(metadata).map(requirement => requirement.id), unmetRequirementIds: [] }));
    }
    const stage = planner++;
    if (stage === 0) return outputProposal({ kind: 'experiment', program: syntaxFailureProgram(), explanation: 'Deliberately exercise normalized compile diagnostics.' });
    if (stage === 1) { assert.equal(observations.diagnostic, true, 'The repair planner must receive the normalized diagnostic.'); return outputProposal({ kind: 'experiment', program: observationProgram(), explanation: 'Return an observation without candidate pixels.' }); }
    if (stage === 2) { assert.equal(observations.report, true, 'The repair planner must receive the observation report.'); return outputProposal({ kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: Math.min(4, fixture.source.width), height: Math.min(4, fixture.source.height) } }] }); }
    if (stage === 3) { assert.equal(observations.crop, true, 'The inspected crop must be attached to the next planner request.'); return outputProposal(revisedPythonCandidate(fixture)); }
    return outputProposal(pythonCandidate(fixture));
  }) as typeof fetch;
}

function requirementEntries(metadata: Record<string, unknown>): readonly Readonly<{ id: string; text: string; status?: unknown }>[] {
  const requirements = metadata.requirements;
  assert.ok(Array.isArray(requirements), 'The assignment ledger must be sent with every model turn.');
  assert.ok(requirements.every(entry => isRecord(entry) && typeof entry.id === 'string' && typeof entry.text === 'string'), 'The assignment ledger entries must carry typed ids and text.');
  return requirements as readonly Readonly<{ id: string; text: string; status?: unknown }>[];
}

function compoundMockFetcher(fixture: GeneralImageCompoundQualificationFixture, roles: string[]): typeof fetch {
  let planner = 0;
  let critic = 0;
  const firstProgram = expectedCompoundFixtureProgram(fixture, 1);
  const secondProgram = expectedCompoundFixtureProgram(fixture, 2);
  const criticLedger = [
    { id: 'req-1', text: 'Place the supplied artwork exactly in the marked area.' },
    { id: 'req-2', text: 'Recolour the marked artwork band while preserving its mask.' },
  ];
  return (async (_input, init) => {
    const metadata = requestMetadata(init);
    const role = String(metadata.role);
    roles.push(role);
    const requirements = requirementEntries(metadata);
    if (role === 'critic') {
      assert.equal(metadata.previousProgram, null, 'The critic must not receive the planner program.');
      assert.deepEqual(metadata.observations, [], 'The critic must not receive planner reports or diagnostics.');
      assert.deepEqual(metadata.journal, [], 'The critic must not receive the author journal.');
      assert.deepEqual(requirements, criticLedger, 'Each critic must receive both requirement ids and texts without statuses.');
      const step = Number(metadata.step);
      if (critic++ === 0) {
        assert.equal(step, 1);
        return outputProposal(qualificationCritiqueProposal(requirements, { kind: 'critique', verdict: 'accept', summary: 'The opaque artwork satisfies the placement requirement.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] }));
      }
      assert.equal(step, 2);
      assert.ok(Array.isArray(metadata.userDirections) && metadata.userDirections.includes(STEER_DIRECTION), 'The resumed critic must receive the direct mid-task direction.');
      return outputProposal(qualificationCritiqueProposal(requirements, { kind: 'critique', verdict: 'accept', summary: 'The artwork remains placed and its marked band is recoloured.', issues: [], metRequirementIds: ['req-1', 'req-2'], unmetRequirementIds: [] }));
    }
    const stage = planner++;
    if (stage === 0) {
      assert.equal(metadata.step, 1);
      assert.equal(requirements.length, 1, 'The first plan receives only the bounded default requirement.');
      return outputProposal({ kind: 'plan', requirements: ['Place the supplied artwork exactly in the marked area.', 'Recolour the marked artwork band while preserving its mask.'], summary: 'Split the two visual requirements into two reviewable edits.' });
    }
    if (stage === 1) {
      assert.equal(metadata.step, 1);
      assert.deepEqual(requirements.map(entry => entry.status), ['open', 'open']);
      return outputProposal({ kind: 'experiment', program: firstProgram, explanation: 'Place the opaque frozen artwork.', requirementIds: ['req-1'] });
    }
    assert.equal(metadata.step, 2);
    assert.equal(metadata.previousProgram, firstProgram, 'The continuation planner must retain the admitted prior program.');
    assert.ok(Array.isArray(metadata.userDirections) && metadata.userDirections.includes('Continue with the masked recolour.'), 'The continuation planner must retain the user direction.');
    assert.equal(requirements.find(entry => entry.id === 'req-1')?.status, 'kept', 'The kept first requirement must remain visible to the continuation planner.');
    return outputProposal({ kind: 'experiment', program: secondProgram, explanation: 'Apply the alpha-changing masked recolour.', requirementIds: ['req-2'] });
  }) as typeof fetch;
}

async function runFixture(fixture: GeneralImageQualificationFixture, runner: GeneralImageDockerRunner, backendFetcher: typeof fetch): Promise<TaskReceipt> {
  const backend = createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: 'qualification-mock-key' }, fetcher: mockModelTransport(backendFetcher), workerId: 'qualification-worker' });
  const service = createGeneralImageWorkerService({ backend, runner, origin: ORIGIN, token: 'a'.repeat(64), workerId: 'qualification-worker' });
  await service.listen();
  let controller: ReturnType<typeof createGeneralImageTaskController> | null = null;
  try {
    const canvas = createQualificationCanvasStub(qualificationFixtureAssets(fixture).find(asset => asset.role === 'source')!); const activeController = createGeneralImageTaskController(createGeneralImageWorkerClient(service.pairUri), canvas.port, { createTaskId: () => `qualification-${fixture.id}` }); controller = activeController;
    await withNodeOrigin(async () => activeController.start({ goal: `Mechanical ${fixture.family} qualification.`, assets: qualificationFixtureAssets(fixture), binding: { documentId: 'qualification-document', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 5_000_000 }));
    const view = activeController.getSnapshot(); assert.equal(view.phase, 'ready');
    const publication = await activeController.keep(); assert.equal(publication.status, 'published');
    const pixels = canvas.publications[0]?.pixels; assert.ok(pixels); const bytes = decodeGeneralImagePixels(pixels); assert.ok(bytes);
    const receipt = fixtureReceipt(fixture, { width: pixels.width, height: pixels.height, rgba: bytes }); assert.equal(receipt.oracle.passed, true);
    return Object.freeze({ fixtureId: fixture.id, phase: view.phase, modelCalls: view.modelCalls, experiments: view.experiments, inspections: view.inspections, publication: publication.status, fixtureHashes: { source: receipt.sourceDigest, reference: receipt.referenceDigest, mask: receipt.maskDigest, candidate: receipt.oracle.candidateDigest }, oracle: receipt.oracle, roles: [], sawDiagnostic: false, sawObservation: false, sawCrop: false });
  } finally { controller?.dispose(); await service.close(); }
}

async function runCompound(fixture: GeneralImageCompoundQualificationFixture, runner: GeneralImageDockerRunner, socket: string): Promise<TaskReceipt> {
  const roles: string[] = [];
  const backend = createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: 'qualification-mock-key' }, fetcher: mockModelTransport(compoundMockFetcher(fixture, roles)), workerId: 'qualification-compound' });
  const service = createGeneralImageWorkerService({ backend, runner, origin: ORIGIN, token: 'e'.repeat(64), workerId: 'qualification-compound' });
  await service.listen();
  const source = qualificationFixtureAssets(fixture.stepOne).find(asset => asset.role === 'source')!;
  const canvas = createQualificationCanvasStub(source);
  const controller = createGeneralImageTaskController(createGeneralImageWorkerClient(service.pairUri), canvas.port, { createTaskId: (() => { let number = 0; return () => `qualification-compound-${++number}`; })() });
  try {
    await withNodeOrigin(async () => controller.start({
      goal: 'Place the supplied artwork exactly, then recolour its marked band.', assets: qualificationFixtureAssets(fixture.stepOne),
      binding: { documentId: 'qualification-document', revision: 1, generation: 1 }, sourceKey: 'qualification-source-1', sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 5_000_000,
    }));
    assert.equal(controller.getSnapshot().phase, 'ready');
    const firstPublication = await controller.keep();
    assert.equal(firstPublication.status, 'published');
    assert.equal(firstPublication.form, 'overlay');
    controller.setPace('each-candidate');
    const continuation = withNodeOrigin(() => controller.continueAssignment('Continue with the masked recolour.'));
    await waitForHeld(controller);
    assert.equal(controller.getSnapshot().holdPoint, 'before-critic');
    assert.deepEqual(await workerContainers(socket, true), [], 'A browser-only hold must not retain a labeled worker container.');
    assert.equal(controller.steer(STEER_DIRECTION), 'queued');
    await controller.resume();
    await continuation;
    assert.equal(controller.getSnapshot().phase, 'ready');
    const secondPublication = await controller.keep();
    assert.equal(secondPublication.status, 'published');
    assert.equal(secondPublication.form, 'replacement');
    assert.equal(canvas.publications.length, 2);
    const first = canvas.publications[0]!;
    const second = canvas.publications[1]!;
    const firstBytes = decodeGeneralImagePixels(first.pixels); const secondBytes = decodeGeneralImagePixels(second.pixels);
    assert.ok(firstBytes); assert.ok(secondBytes);
    assert.equal(canvas.captures.length, 1, 'Continuation must capture exactly one committed source.');
    const captured = canvas.captures[0]!;
    const capturedBytes = decodeGeneralImagePixels(captured);
    assert.ok(capturedBytes);
    assert.deepEqual(capturedBytes, firstBytes, 'The second runner input must equal the actual first committed composite.');
    assert.equal(qualificationPixelsDigest({ width: captured.width, height: captured.height, rgba: capturedBytes }), qualificationPixelsDigest(fixture.stepOne.expected), 'The second runner input must be the first committed composite.');
    const firstReceipt = fixtureReceipt(fixture.stepOne, { width: first.pixels.width, height: first.pixels.height, rgba: firstBytes });
    const secondReceipt = fixtureReceipt(fixture.stepTwo, { width: second.pixels.width, height: second.pixels.height, rgba: secondBytes });
    assert.equal(firstReceipt.oracle.passed, true, 'The first compound step must exactly match its opaque-overlay oracle.');
    assert.equal(secondReceipt.oracle.passed, true, 'The second compound step must exactly match its masked replacement oracle.');
    const view = controller.getSnapshot();
    assert.equal(view.steps.length, 2);
    assert.deepEqual(view.requirements.map(requirement => requirement.status), ['kept', 'kept']);
    assert.equal(new Set(view.steps.map(step => step.taskId)).size, 2);
    assert.equal(new Set(view.steps.map(step => step.historyEntryId)).size, 2);
    assert.equal(new Set(view.steps.map(step => step.layerId)).size, 2);
    const taskReceipts = Object.freeze(view.steps.map(step => Object.freeze({ taskId: step.taskId, step: step.step, historyEntryId: step.historyEntryId, layerId: step.layerId, publication: step.step === 1 ? firstPublication.status : secondPublication.status })));
    return Object.freeze({ fixtureId: fixture.id, phase: view.phase, modelCalls: roles.length, experiments: 2, inspections: 0, publication: secondPublication.status, fixtureHashes: { compound: fixture.digest, stepOne: firstReceipt.oracle.candidateDigest, stepTwo: secondReceipt.oracle.candidateDigest }, oracle: { stepOne: firstReceipt.oracle, stepTwo: secondReceipt.oracle }, roles: Object.freeze(roles), sawDiagnostic: false, sawObservation: false, sawCrop: false, taskReceipts });
  } finally { controller.dispose(); await service.close(); }
}

async function explicitKeepAndStop(fixture: GeneralImageQualificationFixture, runner: GeneralImageDockerRunner, socket: string): Promise<Readonly<{ explicitKeep: string; stop: string }>> {
  const humanBackend = createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: 'qualification-mock-key' }, fetcher: mockModelTransport((async () => outputProposal(pythonCandidate(fixture))) as typeof fetch), workerId: 'qualification-human' });
  const humanService = createGeneralImageWorkerService({ backend: humanBackend, runner, origin: ORIGIN, token: 'c'.repeat(64), workerId: 'qualification-human' });
  await humanService.listen();
  let explicitKeep = 'not-run';
  try {
    const canvas = createQualificationCanvasStub(qualificationFixtureAssets(fixture).find(asset => asset.role === 'source')!); const controller = createGeneralImageTaskController(createGeneralImageWorkerClient(humanService.pairUri), canvas.port, { createTaskId: () => 'qualification-explicit-keep' });
    await withNodeOrigin(async () => controller.start({ goal: 'Keep requires a human action when previews are withheld.', assets: qualificationFixtureAssets(fixture), binding: { documentId: 'qualification-document', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 5_000_000 }));
    assert.equal(controller.getSnapshot().phase, 'ready'); assert.equal((await controller.keep()).status, 'invalid');
    explicitKeep = (await controller.keep('human')).status; assert.equal(explicitKeep, 'published'); controller.dispose();
  } finally { await humanService.close(); }
  const stopBackend = createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: 'qualification-mock-key' }, fetcher: mockModelTransport((async () => outputProposal({ kind: 'experiment', program: endlessProgram(), explanation: 'Exercise Stop against an active OCI program.' })) as typeof fetch), workerId: 'qualification-stop' });
  const stopService = createGeneralImageWorkerService({ backend: stopBackend, runner, origin: ORIGIN, token: 'd'.repeat(64), workerId: 'qualification-stop' });
  await stopService.listen();
  try {
    const controller = createGeneralImageTaskController(createGeneralImageWorkerClient(stopService.pairUri), createQualificationCanvasStub().port, { createTaskId: () => 'qualification-stop' });
    const start = withNodeOrigin(async () => controller.start({ goal: 'Stop must revoke an active program.', assets: qualificationFixtureAssets(fixture), binding: { documentId: 'qualification-document', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 5_000_000 }));
    await waitForWorkerContainer(socket); controller.stop(); await start;
    assert.equal(controller.getSnapshot().phase, 'stopped'); await waitForWorkerRemoval(socket); assert.deepEqual(await workerContainers(socket, true), []); controller.dispose(); return Object.freeze({ explicitKeep, stop: 'stopped' });
  } finally { await stopService.close(); assert.deepEqual(await workerContainers(socket, true), []); }
}

async function runMock(input: Options): Promise<void> {
  const runner = new GeneralImageDockerRunner({ dockerSocket: input.dockerSocket });
  if (!await runner.available()) throw new Error('Mock qualification requires the configured Linux Docker socket and the fixed OCI image.');
  const imageDigest = await docker(input.dockerSocket, ['image', 'inspect', '--format', '{{.Id}}', 'gimpshop/general-image-worker:1']);
  const started = Date.now(); const receipts: TaskReceipt[] = [];
  try {
    for (const fixture of GENERAL_IMAGE_QUALIFICATION_FIXTURES) {
      const roles: string[] = []; const observations = { diagnostic: false, report: false, crop: false };
      const receipt = await runFixture(fixture, runner, mockFetcher(fixture, roles, observations));
      assert.equal(observations.diagnostic, true); assert.equal(observations.report, true); assert.equal(observations.crop, true);
      receipts.push({ ...receipt, roles, sawDiagnostic: observations.diagnostic, sawObservation: observations.report, sawCrop: observations.crop });
      await runner.drain();
      assert.deepEqual(await workerContainers(input.dockerSocket, true), []);
    }
    receipts.push(await runCompound(GENERAL_IMAGE_COMPOUND_QUALIFICATION_FIXTURE, runner, input.dockerSocket));
    await runner.drain();
    assert.deepEqual(await workerContainers(input.dockerSocket, true), []);
    const explicit = await explicitKeepAndStop(GENERAL_IMAGE_QUALIFICATION_FIXTURES[0], runner, input.dockerSocket);
    receipts.push({ fixtureId: 'mechanical-control-actions', phase: explicit.stop, modelCalls: 0, experiments: 0, inspections: 0, publication: explicit.explicitKeep, fixtureHashes: null, oracle: null, roles: [], sawDiagnostic: false, sawObservation: false, sawCrop: false });
  } finally { await runner.drain(); }
  process.stdout.write(JSON.stringify({ mode: 'mock', fixtureManifest: generalImageQualificationFixtureDigest(), imageDigest, elapsedMs: Date.now() - started, receipts, cleanup: 'runner-drained-and-empty-namespace', nativePublication: 'Canvas stub proves controller publication admission only; browser/GPU/history proof is separate.' }) + '\n');
}

async function runLive(input: Options): Promise<void> {
  if (!input.liveAllowed) throw new Error('Live qualification requires --allow-live; dry-run and mock never spend provider allowance.');
  // The worker launcher's own flags choose who answers: --planner-provider openai (metered, default) or a signed-in CLI.
  const planner = generalImageLauncherBackendConfiguration(process.argv), cliPlanner = generalImagePlannerUsesCli(planner.plannerProvider);
  if (planner.plannerProvider === 'gemini' || planner.imageCost !== null) throw new Error('Live qualification supports --planner-provider openai, codex-cli or claude-cli, without an image service.');
  if (!cliPlanner && !process.env.OPENAI_API_KEY) throw new Error('Live qualification requires OPENAI_API_KEY; no key value is read or logged.');
  if (input.maxCalls < 1 || input.maxCostMicros < LIVE_CALL_RESERVE_MICROS) throw new Error(`Live qualification requires --max-calls >= 1 and --max-cost-micros >= ${LIVE_CALL_RESERVE_MICROS} for one conservative full-context reserve.`);
  const observed: Usage[] = []; const responses: Array<ReturnType<typeof qualificationProviderResponse>> = []; const reservation = createLiveCallReservation(input.maxCostMicros, input.maxCalls);
  const fetcher: typeof fetch = async (url, init) => {
    if (String(url) !== 'https://api.openai.com/v1/responses') return await fetch(url, init);
    if (!reservation.reserve()) throw new Error('The explicit live allowance or call cap cannot reserve another provider dispatch.');
    const response = await fetch(url, init); const clone = response.clone();
    try { const payload: unknown = await clone.json(); responses.push(qualificationProviderResponse(response.status, payload)); observed.push(usage(payload)); } catch { responses.push(qualificationProviderResponse(response.status, null)); observed.push({ inputTokens: null, outputTokens: null, totalTokens: null }); }
    return response;
  };
  // The live arm intentionally does not synthesize candidate quality: it reports any oracle failure as a failed criterion.
  const fixture = GENERAL_IMAGE_QUALIFICATION_FIXTURES.find(item => item.id === 'exact-placement-development')!;
  const first = fixture.artifactPixels[0]!; const last = fixture.artifactPixels.at(-1)!;
  const placementGoal = `Place the supplied artwork in the marked ${first % fixture.source.width},${Math.floor(first / fixture.source.width)} to ${last % fixture.source.width},${Math.floor(last / fixture.source.width)} target area and preserve every other pixel.`;
  const runner = new GeneralImageDockerRunner({ dockerSocket: input.dockerSocket });
  if (!await runner.available()) throw new Error('Live qualification requires the configured Linux Docker socket and fixed OCI image.');
  try {
    // A CLI planner reads no key and makes no metered request, so the fetch reservation above never fires for it.
    const backend = cliPlanner ? createGeneralImageLauncherBackend(planner, {}, 'qualification-live') : createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: process.env.OPENAI_API_KEY }, fetcher, workerId: 'qualification-live' });
    const service = createGeneralImageWorkerService({ backend, runner, origin: ORIGIN, token: 'b'.repeat(64), workerId: 'qualification-live' }); await service.listen();
    try {
        const canvas = createQualificationCanvasStub(); const controller = createGeneralImageTaskController(createGeneralImageWorkerClient(service.pairUri), canvas.port, { createTaskId: () => 'qualification-live-development' });
      await withNodeOrigin(async () => controller.start({ goal: placementGoal, assets: qualificationFixtureAssets(fixture), binding: { documentId: 'qualification-document', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: input.maxCostMicros }));
      const view = controller.getSnapshot(); const candidate = view.candidates.at(-1); const bytes = candidate === undefined ? null : decodeGeneralImagePixels(candidate.pixels);
      const oracle = bytes === null ? null : fixtureReceipt(fixture, { width: candidate!.pixels.width, height: candidate!.pixels.height, rgba: bytes }).oracle;
      process.stdout.write(JSON.stringify({ mode: 'live', plannerProvider: planner.plannerProvider, fixtureId: fixture.id, phase: view.phase, terminalReason: view.terminalReason ?? null, summary: view.summary.slice(0, 400), candidates: view.candidates.map(item => ({ id: item.id, review: item.review, hardChecks: item.hardChecks, reviewSummary: item.reviewSummary.slice(0, 240) })), modelCalls: view.modelCalls, providerCalls: reservation.calls, responses, observedUsage: observed, conservativeReserveMicros: LIVE_CALL_RESERVE_MICROS, reservedMicros: reservation.reservedMicros, costEstimateMicros: estimateMicros(observed), allowanceMicros: input.maxCostMicros, imageEdits: 'disabled', oracle, result: oracle?.passed === true ? 'criteria-met' : 'criteria-unmet', nativePublication: 'Not attempted; browser/GPU publication remains a separate proof.' }) + '\n');
      controller.dispose();
    } finally { await service.close(); }
  } finally { await runner.drain(); }
}

const selected = options();
if (selected.mode === 'dry-run') {
  process.stdout.write(JSON.stringify({ mode: 'dry-run', fixtureManifest: generalImageQualificationFixtureDigest(), fixtureIds: GENERAL_IMAGE_QUALIFICATION_FIXTURES.map(fixture => fixture.id), compoundFixture: { id: GENERAL_IMAGE_COMPOUND_QUALIFICATION_FIXTURE.id, digest: GENERAL_IMAGE_COMPOUND_QUALIFICATION_FIXTURE.digest }, dockerSocket: selected.dockerSocket, provider: { calls: 0, imageEdits: 'disabled' }, live: { requires: ['--mode live', '--allow-live', '--max-calls', `--max-cost-micros >= ${LIVE_CALL_RESERVE_MICROS}`, 'OPENAI_API_KEY'], conservativePerCallReserveMicros: LIVE_CALL_RESERVE_MICROS, maximumInputTokens: LIVE_MAX_INPUT_TOKENS, maximumOutputTokens: LIVE_MAX_OUTPUT_TOKENS }, nativePublication: 'Browser/GPU/history publication is a separate qualification.' }) + '\n');
} else if (selected.mode === 'mock') await runMock(selected);
else await runLive(selected);
