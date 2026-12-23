import { Buffer } from 'node:buffer';
import { appendFileSync } from 'node:fs';
import { describe, expect, it, afterEach, vi, beforeEach } from 'vitest';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageModelRequest,
  type GeneralImageAsset,
} from '@/lib/automation/generalImage/types';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { chmod, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runClaudeCliProcess, type ClaudeProcessInput, type VerifiedClaudeExecutable } from './claudeCliProcess';
import { answeredModelName, isAnsweredAsModel } from './answeredModel';
import * as jpeg from 'jpeg-js';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type {
  GeneralImageCollectionSampleModelRequest,
} from '@/lib/automation/generalImage/collection/collectionSampleSelectionTypes';
import type {
  GeneralImageCollectionRepairModelRequest,
} from '@/lib/automation/generalImage/collection/collectionRepairTypes';
import { GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA } from '@/lib/automation/generalImage/imageVariantTypes';
import {
  PROJECT_CAPABILITY_AUTHORING,
  type ProjectCapabilityAuthoringTurnRequest,
} from '@/lib/automation/generalImage/capabilityAuthoringProtocol';
import { createGeneralImageProviderBackend } from './provider';
import { createGeminiGeneralImageProviderBackend } from './geminiProvider';
import { createRoutingPolicy } from './providerRouting';
import { createGeminiRoutingPolicy } from './geminiProviderRouting';
import { digestImageVariantSelectionRequest } from './imageVariantSelectionModelContract';
import { createOpenAIMethodAuthor } from './methodAuthoringProvider';
import { createOpenAICapabilityAuthor } from './capabilityAuthoringProvider';
import { createGeminiFullFrameImageService, GEMINI_IMAGE_MIN_RESERVATION_MICROS } from './geminiImageService';

describe('claudeCliProcess', () => {
const turn = { model: 'claude-opus-5-5', effort: 'low', maxOutputTokens: 8192, maxBudgetUsd: 2 } as const satisfies Partial<ClaudeProcessInput>;

const roots: string[] = [], owned: number[] = [];
const record = (value: unknown) => { const path = process.env.GIA_CLI_FIXTURE_RECEIPT; if (path) appendFileSync(path, JSON.stringify(value) + '\n', { mode: 0o600 }); };
async function fixture(body: string): Promise<VerifiedClaudeExecutable> {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'gia-cli-fixture-')); roots.push(root);
  const path = join(root, 'fake-cli');
  await writeFile(path, '#!' + process.execPath + '\n' + body); await chmod(path, 0o700);
  const value = await stat(path);
  return { path, requestedPath: path, identity: [value.dev, value.ino, value.size, value.mtimeMs, value.ctimeMs, value.mode].join(':') };
}
const absent = (pid: number) => { try { process.kill(-pid, 0); return false; } catch (error) { return (error as NodeJS.ErrnoException).code === 'ESRCH'; } };
afterEach(async () => {
  vi.unstubAllEnvs(); vi.restoreAllMocks();
  for (const pid of owned.splice(0)) { const gone = absent(pid); record({ event: 'collected', pid, groupAbsent: gone }); expect(gone).toBe(true); }
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
const invoke = (executable: VerifiedClaudeExecutable, controller = new AbortController(), duration = 6000, observer?: (pid: number) => unknown) => runClaudeCliProcess({ ...turn, executable, input: 'fixture-only\n', system: 'fixture', schemaText: '{}', deadline: performance.now() + duration, onStart: pid => { owned.push(pid); record({ event: 'spawned', pid, path: executable.path }); return observer?.(pid); } }, controller.signal);

describe('owned Claude CLI process transport with local fake executables', () => {
  it('escalates a TERM-resistant process within the shared deadline', async () => {
    const executable = await fixture("process.on('SIGTERM',()=>{});setInterval(()=>{},1000)");
    const result = await invoke(executable, new AbortController(), 5500);
    expect(result.receipt).toMatchObject({ failure: 'deadline', groupAbsent: true, workspaceRemoved: true }); expect(result.receipt.seconds).toBeLessThan(5.5); expect(result.stdout.byteLength).toBe(0);
  }, 9000);
});
});

describe('answeredModel', () => {
const models = ['gemini-4-carbon', 'gemini-nano-banana-3', 'gpt-6.2-sol'];
const ours = (m: string) => [m, `models/${m}`, `${m}-2026-11-17`, `${m}-20261117`, `${m}-001`, `${m}-999`, `models/${m}-2026-11-17`, `models/${m}-001`, `${m}-2024-02-29`];
const others = (m: string) => [
  `${m}-preview`, `${m}-latest`, `${m}-lite`, `${m}-flash`, `${m}-pro`, `${m}-mini`, `${m}-exp`, `${m}2`, `${m}x`, `${m}-`,
  `${m}-01`, `${m}-0011`, `${m}-1`, `${m}-2026-11`, `${m}-2026-1-17`, `${m}-202611170`, `${m}-2026-13-01`, `${m}-2026-02-30`, `${m}-20261340`, `${m}-2025-02-29`,
  `${m}-2026-11-17-preview`, `${m}-001-preview`, `${m}-2026-11-17-001`, `${m}-preview-2026-11-17`, `${m}-latest-001`,
  `models/models/${m}`, `model/${m}`, `publishers/google/models/${m}`, `models/`, m.toUpperCase(), ` ${m}`, `${m} `, `${m}\n`, m.slice(0, -1), '',
];

describe('the shared reply model-name rule', () => {
  for (const m of models) {
    it.each(ours(m))(`counts %s as ${m}`, answered => {
      expect(isAnsweredAsModel(m, answered)).toBe(true);
      expect(answeredModelName(m, answered)).toBe(answered.replace(/^models\//, ''));
    });
    it.each(others(m))(`counts %j as another model than ${m}`, answered => {
      expect(isAnsweredAsModel(m, answered)).toBe(false);
      expect(answeredModelName(m, answered)).toBeNull();
    });
  }
});
});

describe('answeredModel.callers', () => {
/**
 * Every place that compares the model a provider's reply names, under one rule, with fake providers only. A dated or
 * versioned form of our own model settles exactly as the exact name does; anything else keeps its whole hold and is the
 * last call to that model in this worker run, Stop or not.
 */

const SOL = 'gpt-6.2-sol', CARBON = 'gemini-4-carbon', BANANA = 'gemini-nano-banana-3';
const openAIPolicy = createRoutingPolicy(SOL, SOL);
const geminiPolicy = createGeminiRoutingPolicy();
const REPLACED = 'The provider answered with a different model from the one the engine has a price for, so the engine stopped calling it.';

const openAICatalog = () => Response.json({ data: ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.1-sol', SOL].map(id => ({ id })) });
const geminiCatalog = () => Response.json({ models: ['gemini-3.8-flash', 'gemini-4-argon', CARBON].map(id => ({ name: `models/${id}`, inputTokenLimit: 1_048_576, outputTokenLimit: 32_768, supportedGenerationMethods: ['generateContent', 'countTokens'] })) });

const finish = { proposal: { kind: 'finish', outcome: 'partial', summary: 'Need more evidence.', unmet: ['chair detail'] } };
const modelRequest = (policyId: string, role: 'planner' | 'critic', route: 'routine' | 'repair' | 'critic'): GeneralImageModelRequest => ({
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role, routingPolicyId: policyId,
  routing: route === 'repair' ? { route, reason: 'candidate-revision' } : { route, reason: 'routine' } as GeneralImageModelRequest['routing'],
  maxModelCostMicros: 5_000_000, planAllowed: route !== 'repair', goal: 'Recolor the chair', assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }], journal: [], previews: [],
  feedback: route === 'repair' ? 'Clean the rim.' : '', shareEvidence: false, remainingInspections: 4, observations: [], userDirections: [], previousProgram: null, remainingExperiments: 8,
  imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Recolor the chair.', status: 'open' }], step: route === 'repair' ? 2 : 1,
}) as GeneralImageModelRequest;
const sheet = { dataUrl: 'data:image/png;base64,' + Buffer.from(encodeRgba8Png({ width: 1152, height: 320, data: new Uint8Array(1152 * 320 * 4) })).toString('base64'), width: 1152, height: 320, cells: [0, 1].map(index => ({ index, x: index * 384, y: 0, width: 384, height: 320 })) };
const sampleRequest = (policy: { policyId: string; routine: { model: string; maxCostMicrosPerCall: number } }): GeneralImageCollectionSampleModelRequest => ({ selectionId: 'selection-1', routingPolicyId: policy.policyId, model: policy.routine.model, modelCeilingMicros: policy.routine.maxCostMicrosPerCall, sampleContext: { kind: 'collection-sample' }, goal: 'Recolor chair', visualRequirements: [], method: { name: 'Recolor', purpose: 'Change paint', appliesWhen: 'Visible chair', excludes: '', parameters: [] }, sheet });
const preview = { assetId: 'source', role: 'source' as const, dataUrl: 'data:image/png;base64,AAAA', width: 1, height: 1 };
const repairRequest = (policy: { policyId: string; routine: { model: string; maxCostMicrosPerCall: number } }): GeneralImageCollectionRepairModelRequest => ({ taskId: 'task', intentEpoch: 0, routingPolicyId: policy.policyId, model: policy.routine.model, modelCeilingMicros: policy.routine.maxCostMicrosPerCall, goal: 'Brighten', visualRequirements: [{ id: 'r1', text: 'Brighten' }], method: { name: 'Light', purpose: 'Brighten', appliesWhen: 'Dark', excludes: '' }, parameters: [{ name: 'amount', min: 0, max: 1, current: 0.2 }], negative: { verdict: 'reject', summary: 'Dark', issues: [] }, previews: { source: preview, rejectedResult: { ...preview, role: 'candidate' } } });
const chosen = { kind: 'chosen', chosenIndex: 1, reason: 'Visible detail' };
const adjust = { kind: 'adjust', changes: [{ name: 'amount', value: 0.5 }], reason: null };
const coverage = () => ({ individualFullView: true, nativeDetail: false, wholeNativeView: false, nativeDetailRects: [], sheetTriage: false, detailUnavailable: false });
const unsignedSelection = {
  version: GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, taskId: 'task-1', intentEpoch: 0, batchId: 'batch-1', selectionId: 'sel-1', routingPolicyId: openAIPolicy.policyId,
  goal: 'replace the old logo', userDirections: [], requirements: [{ id: 'req-1', text: 'Replace the old logo.' }],
  source: { assetId: 'source', role: 'source' as const, dataUrl: 'data:image/png;base64,AAAA', width: 1, height: 1 },
  candidates: ['alpha', 'beta'].map(alias => ({ alias, preview: { assetId: alias, role: 'candidate' as const, dataUrl: 'data:image/png;base64,AAAA', width: 1, height: 1 }, coverage: coverage(), detailAvailability: 'available' as const })),
  maxModelCostMicros: openAIPolicy['expert-critic'].maxCostMicrosPerCall,
};
const selection = { ...unsignedSelection, requestDigest: digestImageVariantSelectionRequest(unsignedSelection) };

const digest = 'a'.repeat(64);
const authoringSamples = [1, 2, 3].map(n => ({ id: `sample-${n}`, role: 'sample' as const, width: 1, height: 1, dataUrl: `data:image/png;base64,${Buffer.from(encodeRgba8Png({ width: 1, height: 1, data: Uint8Array.from([n, 0, 0, 255]) })).toString('base64')}` }));
const authoringCatalog = { revision: 'project-method-local-v1', helpers: [{ op: 'measure-source' as const, revision: 'measure-v1', digest }], checks: [{ metric: 'output-size' as const, revision: 'size-v1', digest }], requiredChecks: ['output-size' as const], recipeSteps: [{ type: 'fit-to-window' as const }], limits: { steps: 8, pixels: 100000000, bytes: 400000000, memoryBytes: 4000000000, checks: 8, milliseconds: 120000 } };
const authoringInput = () => ({ runId: 'author-1', request: 'Preserve products and inspect output size', references: 'Preserve original tone; no reference image', samples: authoringSamples, catalog: authoringCatalog, recipient: 'openai' as const, capMicros: 2000000, expiresAt: Date.now() + 1200000 });
const capabilityTurn = (): ProjectCapabilityAuthoringTurnRequest => ({
  version: PROJECT_CAPABILITY_AUTHORING.version, runId: '00000000-0000-4000-8000-000000000001', taskDigest: 'c'.repeat(64), attempt: 1, maxAttempts: 4, recipient: 'openai', capMicros: PROJECT_CAPABILITY_AUTHORING.capMicros, confirmed: true, shareThumbnails: false,
  languageVersion: 'capability-js-v1', stdRevision: 'capability-std-v2', languageReference: 'Language: capability-js-v1',
  task: { kind: 'verdict', sentence: 'Hold sheets of numbers and loose mounting kits.', outputKind: 'verdict', useSetSummary: false },
  samples: [{ photoId: 'sample-1', width: 1000, height: 1000, expected: { kind: 'verdict', pass: true, allowedReasonCodes: [] } }, { photoId: 'sample-2', width: 1000, height: 1000, expected: { kind: 'verdict', pass: false, allowedReasonCodes: [3] } }],
  previousAttempt: null,
}) as ProjectCapabilityAuthoringTurnRequest;

function imageSource(width: number, height: number): GeneralImageAsset {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) rgba.set([(i / 4) % 251, 90, 140, 255], i);
  return { ...encodeGeneralImagePixels(width, height, rgba)!, id: 'source', name: 'Source', role: 'source' } as GeneralImageAsset;
}
const photo = imageSource(1500, 1000);
const replyJpeg = jpeg.encode({ width: 1248, height: 832, data: new Uint8Array(1248 * 832 * 4).fill(128) }, 90).data.toString('base64');
const imageUsage = { total_tokens: 2861, total_input_tokens: 1524, initial_input_tokens: 1524, total_cached_tokens: 0, input_tokens_by_modality: [{ modality: 'text', tokens: 404 }, { modality: 'image', tokens: 1120 }], total_output_tokens: 1120, output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }], total_tool_use_tokens: 0, total_thought_tokens: 217 };

/** One call site: a fresh worker-run instance whose fake provider answers as `answered`; `onReply` runs as each paid reply arrives. */
interface Caller { readonly label: string; readonly model: string; readonly family: 'openai' | 'gemini' | 'gemini-image'; readonly author?: true; setup(answered: string, onReply?: () => void): Promise<{ call(signal?: AbortSignal): Promise<unknown>; sent(): number }> }
const isPaid = (url: string, init?: RequestInit) => init?.method === 'POST' && !url.endsWith('/input_tokens') && !url.endsWith(':countTokens');
/** The reply body calls `onReply` as its last byte is read: Stop lands after the reply arrived, before it is checked. */
async function arriving(reply: Response, onReply?: () => void): Promise<Response> {
  if (!onReply) return reply;
  const bytes = new Uint8Array(await reply.arrayBuffer());
  let delivered = false;
  const body = new ReadableStream<Uint8Array>({ pull(controller) { if (!delivered) { delivered = true; controller.enqueue(bytes); return; } onReply(); controller.close(); } });
  return new Response(body, { status: reply.status, headers: reply.headers });
}
function recorder(route: (url: string, init: RequestInit | undefined) => Response | null, paid: () => Response, onReply?: () => void) {
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    const routed = route(String(url), init);
    if (routed) return routed;
    if (isPaid(String(url), init)) return arriving(paid(), onReply);
    return Response.json({}, { status: 500 });
  });
  // Everything sent to a provider except reading its catalog: token counts and paid calls.
  return { fetcher, sent: () => fetcher.mock.calls.filter(([url, init]) => init?.method === 'POST' && !String(url).includes('pageSize') && !String(url).endsWith('/v1/models')).length };
}
const openAIRoute = (url: string) => url.endsWith('/v1/models') ? openAICatalog() : url.endsWith('/input_tokens') ? Response.json({ input_tokens: 100 }) : null;
const geminiRoute = (url: string) => url.includes('?pageSize=') ? geminiCatalog() : url.endsWith(':countTokens') ? Response.json({ totalTokens: 100 }) : null;
const openAIReply = (model: string, output: unknown) => Response.json({ model, status: 'completed', service_tier: 'default', usage: { input_tokens: 100, output_tokens: 10 }, output_text: JSON.stringify(output) });
const geminiReply = (modelVersion: string, output: unknown) => Response.json({ modelVersion, candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: JSON.stringify(output) }] } }], usageMetadata: { serviceTier: 'standard', promptTokenCount: 100, candidatesTokenCount: 10, thoughtsTokenCount: 20, totalTokenCount: 130 } });
const fresh = () => new AbortController().signal;

const openAIBackend = (answered: string, output: unknown, onReply?: () => void) => {
  const r = recorder(openAIRoute, () => openAIReply(answered, output), onReply);
  return { backend: createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: 'test' }, workerId: 'worker', fetcher: r.fetcher, imageService: null }), sent: r.sent };
};
const geminiBackend = (answered: string, output: unknown, onReply?: () => void) => {
  const r = recorder(geminiRoute, () => geminiReply(answered, output), onReply);
  return { backend: createGeminiGeneralImageProviderBackend({ environment: { GEMINI_API_KEY: 'test' }, workerId: 'worker', fetcher: r.fetcher }), sent: r.sent };
};

const CALLERS: readonly Caller[] = [
  ...([['planner', 'planner', 'routine'], ['critic', 'critic', 'critic'], ['repair turn', 'planner', 'repair']] as const).flatMap(([label, role, route]): Caller[] => [
    { label: `OpenAI ${label}`, model: SOL, family: 'openai', async setup(answered, onReply) { const { backend, sent } = openAIBackend(answered, finish, onReply); return { call: (signal = fresh()) => backend.propose(modelRequest(openAIPolicy.policyId, role, route), signal), sent }; } },
    { label: `Gemini ${label}`, model: CARBON, family: 'gemini', async setup(answered, onReply) { const { backend, sent } = geminiBackend(answered, finish, onReply); return { call: (signal = fresh()) => backend.propose(modelRequest(geminiPolicy.policyId, role, route), signal), sent }; } },
  ]),
  { label: 'OpenAI sample choice', model: SOL, family: 'openai', async setup(answered, onReply) { const { backend, sent } = openAIBackend(answered, chosen, onReply); await backend.status(fresh()); return { call: (signal = fresh()) => backend.selectRepresentative!(sampleRequest(openAIPolicy), signal), sent }; } },
  { label: 'Gemini sample choice', model: CARBON, family: 'gemini', async setup(answered, onReply) { const { backend, sent } = geminiBackend(answered, chosen, onReply); await backend.status(fresh()); return { call: (signal = fresh()) => backend.selectRepresentative!(sampleRequest(geminiPolicy), signal), sent }; } },
  { label: 'OpenAI collection repair', model: SOL, family: 'openai', async setup(answered, onReply) { const { backend, sent } = openAIBackend(answered, adjust, onReply); return { call: (signal = fresh()) => backend.proposeCollectionRepair!(repairRequest(openAIPolicy), signal, Date.now() + 240_000), sent }; } },
  { label: 'Gemini collection repair', model: CARBON, family: 'gemini', async setup(answered, onReply) { const { backend, sent } = geminiBackend(answered, adjust, onReply); return { call: (signal = fresh()) => backend.proposeCollectionRepair!(repairRequest(geminiPolicy), signal, Date.now() + 240_000), sent }; } },
  {
    label: 'OpenAI variant selector', model: SOL, family: 'openai', async setup(answered, onReply) {
      const r = recorder(openAIRoute, () => Response.json({ id: 'resp-1', model: answered, status: 'completed', service_tier: 'default', error: null, incomplete_details: null, tools: [], usage: { input_tokens: 100, output_tokens: 10, total_tokens: 110 }, output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: JSON.stringify({ selectedAlias: 'alpha', explanation: 'Clearer.' }) }] }] }), onReply);
      const backend = createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: 'test' }, workerId: 'worker', fetcher: r.fetcher, imageService: null });
      return { call: (signal = fresh()) => backend.selectImageVariant!(selection, signal, Date.now() + 240_000), sent: r.sent };
    },
  },
  {
    label: 'OpenAI method author', model: SOL, family: 'openai', author: true, async setup(answered, onReply) {
      const r = recorder(openAIRoute, () => openAIReply(answered, { schema: 'general-image-method-v6' }), onReply);
      const author = createOpenAIMethodAuthor({ key: 'test', fetcher: r.fetcher });
      return { call: (signal = fresh()) => author.dispatch(authoringInput(), authoringSamples, signal), sent: r.sent };
    },
  },
  {
    label: 'OpenAI capability author', model: SOL, family: 'openai', author: true, async setup(answered, onReply) {
      const r = recorder(openAIRoute, () => openAIReply(answered, { source: 'function run() {}', setReducerSource: null }), onReply);
      const author = createOpenAICapabilityAuthor({ key: 'test', fetcher: r.fetcher });
      return { call: (signal = fresh()) => author.dispatch(capabilityTurn(), signal), sent: r.sent };
    },
  },
  {
    label: 'Gemini image', model: BANANA, family: 'gemini-image', async setup(answered, onReply) {
      const r = recorder(
        (url, init) => init?.method === 'POST' ? null : Response.json({ models: [BANANA, 'gemini-nano-banana-2.1'].map(name => ({ name: `models/${name}` })) }),
        () => Response.json({ status: 'completed', model: answered, usage: imageUsage, steps: [{ type: 'thought' }, { type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: replyJpeg }] }] }),
        onReply,
      );
      const adapter = createGeminiFullFrameImageService({ apiKey: 'k', maxCostMicrosPerCall: GEMINI_IMAGE_MIN_RESERVATION_MICROS, fetcher: r.fetcher, imageSize: '1K' });
      const imageService = await adapter.status(fresh());
      return { call: (signal = fresh()) => adapter.imageEdit({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'image-1', intentEpoch: 0, prompt: 'Recolor the whole photo warmer.', source: photo, mask: null, maxCostMicros: GEMINI_IMAGE_MIN_RESERVATION_MICROS, imageService }, signal), sent: r.sent };
    },
  },
];

const accepted = (m: string) => [`models/${m}`, `${m}-2026-11-17`, `${m}-20261117`, `${m}-001`, `models/${m}-20261117`];
const refused = (caller: Caller) => {
  const m = caller.model;
  const family = caller.family === 'openai' ? ['gpt-6.2-terra', 'gpt-6.3-sol', 'gpt-6.1-sol-2026-11-17'] : caller.family === 'gemini' ? ['gemini-3.8-flash', 'gemini-5-carbon', 'gemini-4-argon'] : ['gemini-nano-banana-4', 'gemini-nano-banana-3.1', 'gemini-3.1-flash-lite-image'];
  return [...family, `${m}-preview`, `${m}-latest`, `${m}-lite`, `${m}-flash`, `${m}-2026-11-17-preview`, `${m}-0011`, `${m}-2026-02-30`, `${m}x`, `models/models/${m}`];
};
/** The settled shape of one call: a result, or the closed error with its receipt. Money and dispatch are compared in full. */
async function outcome(promise: Promise<unknown>): Promise<Record<string, unknown>> {
  try {
    const value = await promise as Record<string, unknown>;
    const { measurements: _m, rgbaBase64: _p, outputs: _o, assets: _a, ...rest } = value;
    return { ok: true, ...rest };
  } catch (error) {
    const e = error as Record<string, unknown>;
    return { ok: false, name: e.name, message: e.message, reason: e.reason, refusalCause: e.refusalCause, kind: e.kind, dispatch: e.dispatch, receipt: e.receipt, capExceeded: e.capExceeded };
  }
}
const withoutModel = (value: Record<string, unknown>) => { const { model: _model, ...rest } = value; return rest; };

describe('one reply model-name rule at every call site', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-01T18:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); });

  for (const caller of CALLERS) {
    describe(caller.label, () => {
      it(`settles a reply that names ${caller.model} exactly, and calls again`, async () => {
        const site = await caller.setup(caller.model);
        const first = await outcome(site.call());
        expect(first.refusalCause ?? null).toBeNull();
        expect(first.reason).not.toBe('model-replaced');
        const sent = site.sent();
        await site.call().catch(() => undefined);
        expect(site.sent()).toBe(sent * 2);
      });

      it.each(accepted(caller.model))(`treats %s as ${caller.model}: the same settlement, the same price, and later calls go on`, async answered => {
        const exact = await outcome((await caller.setup(caller.model)).call());
        const site = await caller.setup(answered);
        const first = await outcome(site.call());
        if (caller.author) {
          // The author records the name the provider sent, without "models/"; everything else, money included, is unchanged.
          expect(first.model).toBe(answered.replace(/^models\//, ''));
          expect(withoutModel(first)).toEqual(withoutModel(exact));
        } else expect(first).toEqual(exact);
        const sent = site.sent();
        await site.call().catch(() => undefined);
        expect(site.sent()).toBe(sent * 2);
      });

      it.each(refused(caller))(`treats %s as another model: the whole hold is kept and ${caller.model} is not called again`, async answered => {
        const site = await caller.setup(answered);
        const first = await outcome(site.call());
        const sent = site.sent();
        expect(sent).toBeGreaterThan(0);
        if (caller.author) {
          // The paid call stays at its full reservation (no settled amount) and records the provider's own name.
          expect(first).toMatchObject({ ok: true, actualMicros: null });
          expect(first.model).toBe(answered.replace(/^models\//, '').replace(/[^A-Za-z0-9._-]/g, '_'));
          expect(first.model).not.toBe(caller.model);
        } else if (caller.family === 'gemini-image') {
          expect(first).toMatchObject({ ok: false, kind: 'model-unavailable', reason: 'model-replaced', dispatch: 'sent', receipt: { costStatus: 'upper-bound' } });
        } else {
          expect(first).toMatchObject({ ok: false, reason: 'provider-refused', refusalCause: 'model-replaced' });
        }
        for (let again = 0; again < 2; again++) {
          const next = await outcome(site.call());
          if (caller.author) expect(next).toMatchObject({ ok: false, message: REPLACED });
          else if (caller.family === 'gemini-image') expect(next).toMatchObject({ ok: false, kind: 'model-unavailable', reason: 'model-replaced', dispatch: 'notSent' });
          else expect(next).toMatchObject({ ok: false, reason: 'provider-refused', refusalCause: 'model-replaced', receipt: null });
        }
        expect(site.sent()).toBe(sent);
      });

      it('remembers another model when Stop is pressed as its reply arrives', async () => {
        const controller = new AbortController();
        const site = await caller.setup(refused(caller)[0]!, () => { controller.abort(); });
        await site.call(controller.signal).catch(() => undefined);
        const sent = site.sent();
        expect(sent).toBeGreaterThan(0);
        await expect(site.call()).rejects.toBeDefined();
        expect(site.sent()).toBe(sent);
      });
    });
  }
});
});
