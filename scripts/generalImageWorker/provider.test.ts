import { WorkerComputePool, withWorkerComputePool } from './computePool';
import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';

import { describe, expect, it, vi } from 'vitest';

import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_REGION_MAX_TEXT_CHARACTERS } from '@/lib/automation/generalImage/regionProtocol';
import { SAM31_MAX_PROMPTS, SAM31_MAX_TEXT_CHARACTERS } from '@/lib/segmentation/sam31Protocol';
import { GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA } from '@/lib/automation/generalImage/imageVariantTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';

import { digestImageVariantSelectionRequest } from './imageVariantSelectionModelContract';
import { cropAndRestore, createGeneralImageProviderBackend, generalImagePromptCacheField, generalImagePromptCacheKey, GENERAL_IMAGE_PROMPT_CACHE_KEY_ENABLED } from './provider';
import { createRoutingPolicy } from './providerRouting';
import { GENERAL_IMAGE_TURN_GUIDANCE_HEADER, prepareGeneralImageModelContract } from './modelContract';
// Pixel transport tests supply a synthetic input bound; provider.spending.test.ts covers the real pricing refusal.
vi.mock('./imagePrices', async original => ({ ...await original<typeof import('./imagePrices')>(), openAIImageInputTokenBound: () => 100 }));
const policy = createRoutingPolicy('gpt-6-luna', 'gpt-6.1-sol');

const source = { id: 'source', name: 'source', role: 'source' as const, width: 1, height: 1, rgbaBase64: Buffer.from([10, 20, 30, 255]).toString('base64') };
const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 5_000_000, planAllowed: true, goal: 'replace the old logo',
  assets: [{ id: source.id, name: source.name, role: source.role, width: 1, height: 1 }], journal: [], previews: [],
  feedback: '', shareEvidence: false, remainingInspections: 4, observations: [], userDirections: [], previousProgram: null, remainingExperiments: 8, imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Replace the old logo.', status: 'open' }], step: 1,
};
const signal = new AbortController().signal;

/** Routine runs on the configured model and every other route on the newest Sol, so canned answers name whichever model was asked. */
async function answeredByRequestedModel(response: Response, url: string | URL | Request, init?: RequestInit): Promise<Response> {
  if (!String(url).endsWith('/v1/responses') || typeof init?.body !== 'string' || !response.headers.get('Content-Type')?.includes('application/json')) return response;
  const value = JSON.parse(await response.clone().text()) as unknown;
  if (typeof value !== 'object' || value === null || typeof (value as { model?: unknown }).model !== 'string') return response;
  const model = (JSON.parse(init.body) as { model: string }).model;
  return new Response(JSON.stringify({ ...value, model }), { status: response.status, headers: response.headers });
}

function provider(fetcher: typeof fetch, imageService = false) {
  return createGeneralImageProviderBackend({
    environment: { OPENAI_API_KEY: 'test-key' }, fetcher: async (url, init) => {
      if (String(url).endsWith('/v1/models')) return new Response(JSON.stringify({ data: [{ id: 'gpt-6-luna' }, { id: 'gpt-6.1-terra' }, { id: 'gpt-6.1-sol' }] }));
      if (String(url).endsWith('/input_tokens')) return new Response(JSON.stringify({ input_tokens: 100 }));
      return answeredByRequestedModel(await fetcher(url, init), url, init);
    }, workerId: 'worker-1', model: 'gpt-6-luna',
    imageService: imageService ? { maxCostMicrosPerCall: 250_000, model: 'gpt-image-2.5-sunburst' } : null,
  });
}

function proposalResponse(value: unknown, requirementIds = ['req-1']): Response {
  if (typeof value === 'object' && value !== null && 'kind' in value && value.kind === 'critique' && !('sourceComparison' in value)) {
    value = { ...value, sourceComparison: { revision: 'source-comparison-v2', reviewScope: 'individual-item', edgeEvidence: 'sufficient', requirements: requirementIds.map(requirementId => ({ requirementId, sourceObservation: 'Original detail is visible.', candidateObservation: 'Current detail is visible.', result: 'met' })), preservation: { sourceLandmarks: ['Original structure'], candidateDifferences: ['Structure remains visible'], result: 'preserved' } } };
  }
  return new Response(JSON.stringify({ model: 'gpt-6-luna', status: 'completed', output_text: JSON.stringify({ proposal: value }) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

type SchemaNode = { $ref?: string; $defs?: Record<string, SchemaNode>; maxItems?: number; additionalProperties: boolean; required: string[]; properties?: Record<string, SchemaNode>; anyOf?: SchemaNode[]; items?: SchemaNode; enum?: readonly string[] };
function outbound(fetcher: ReturnType<typeof vi.fn<typeof fetch>>) {
  return JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body)) as { instructions: string; store: boolean; max_output_tokens: number; text: { format: { strict: boolean; schema: SchemaNode & { properties: { proposal: SchemaNode & { anyOf: SchemaNode[] } } } } }; input: Array<{ content: Array<{ image_url?: string; text?: string; type: string }> }> };
}

/** Everything the request metadata tells the model: the task-stable first part merged with the per-turn part after the previews. */
function metadata(fetcher: ReturnType<typeof vi.fn<typeof fetch>>): Record<string, unknown> {
  const content = outbound(fetcher).input[0]?.content ?? [];
  const turn = content[content.map(part => part.type).lastIndexOf('input_image') + 1 || 1]?.text;
  return { ...JSON.parse(content[0]?.text ?? '{}') as Record<string, unknown>, ...JSON.parse(turn ?? '{}') as Record<string, unknown> };
}

/** Everything the request tells the model as guidance: the role-static instructions plus the per-turn guidance part, when present. */
function told(fetcher: ReturnType<typeof vi.fn<typeof fetch>>): string {
  const body = outbound(fetcher), last = body.input[0]?.content.at(-1)?.text;
  return last?.startsWith(GENERAL_IMAGE_TURN_GUIDANCE_HEADER) ? `${body.instructions} ${last}` : body.instructions;
}

function outputPng(width: number, height: number, firstPixel: readonly number[], sourceWidth = 1, sourceHeight = 1): Uint8Array {
  const pixels = new Uint8Array(width * height * 4);
  for (let offset = 0; offset < pixels.length; offset += 4) pixels.set([1, 2, 3, 255], offset);
  const x = Math.floor((width - sourceWidth) / 2), y = Math.floor((height - sourceHeight) / 2);
  for (let dy = 0; dy < Math.min(sourceHeight, 32); dy += 1) {
    for (let dx = 0; dx < Math.min(sourceWidth, 32); dx += 1) pixels.set(firstPixel, ((y + dy) * width + x + dx) * 4);
  }
  return encodeRgba8Png({ width, height, data: pixels });
}

describe('general image provider backend', () => {
  it('maps the shared contract to the existing Responses wire content without drift', async () => {
    const preview = { assetId: 'source', role: 'source' as const, dataUrl: 'data:image/png;base64,cHJldmlldw==', width: 1, height: 1 };
    const sharedRequest = { ...request, shareEvidence: true, previews: [preview] };
    const contract = prepareGeneralImageModelContract(sharedRequest);
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'finish', outcome: 'partial', summary: 'Need a reference.', unmet: [] }));
    await provider(fetcher).propose(sharedRequest, signal);
    const body = outbound(fetcher);
    expect(body.instructions).toBe(contract.instructions);
    expect(body.text.format.schema).toEqual(contract.schema);
    // Cache-prefix order: task-stable metadata, previews, per-turn metadata, then the per-turn guidance last.
    expect(contract.turnGuidance.startsWith(GENERAL_IMAGE_TURN_GUIDANCE_HEADER)).toBe(true);
    expect(body.input[0]?.content).toEqual([
      { type: 'input_text', text: contract.metadata },
      { type: 'input_text', text: contract.previews[0]?.metadata },
      { type: 'input_image', image_url: preview.dataUrl, detail: 'high' },
      { type: 'input_text', text: contract.turnMetadata },
      { type: 'input_text', text: contract.turnGuidance },
    ]);
  });

  it('releases preview compute before a model response is available', async () => {
    const pool = new WorkerComputePool({ slots: 1 });
    let entered!: () => void;
    let respond!: () => void;
    const dispatched = new Promise<void>(resolve => { entered = resolve; });
    const pending = new Promise<void>(resolve => { respond = resolve; });
    const fetcher = vi.fn<typeof fetch>(async () => {
      entered();
      await pending;
      return proposalResponse({ kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] });
    });
    const turn = withWorkerComputePool(pool, () => provider(fetcher).propose(request, signal));
    try {
      await Promise.race([dispatched, turn]);
      expect(pool.status()).toMatchObject({ inUse: 0, queued: 0 });
      await expect(pool.run('docker', AbortSignal.timeout(1000), () => 'ran')).resolves.toBe('ran');
    } finally {
      respond();
      await expect(turn).resolves.toMatchObject({ proposal: { kind: 'finish' } });
      pool.close();
    }
  });

  it('does not send pixels when preview sharing is omitted', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'finish', outcome: 'partial', summary: 'Need a reference.', unmet: ['replacement asset'] }));
    const result = await provider(fetcher).propose(request, signal);
    expect(result.proposal.kind).toBe('finish');
    const init = fetcher.mock.calls[0]?.[1];
    expect(JSON.stringify(init?.body)).not.toContain(source.rgbaBase64);
    expect(JSON.stringify(init?.body)).not.toContain('input_image');
  });

  it('bounds the model turn response fetch by the task deadline instead of a fixed 90s cap', async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
    try {
      const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }));
      const deadlineAt = Date.now() + 240_000;
      await provider(fetcher).propose(request, signal, deadlineAt);
      const timeouts = timeoutSpy.mock.calls.map(([ms]) => ms);
      expect(timeouts.some(ms => ms > 180_000 && ms <= 240_000)).toBe(true);
      timeoutSpy.mockClear();
      const coverage = () => ({ individualFullView: true, nativeDetail: false, wholeNativeView: false, nativeDetailRects: [], sheetTriage: false, detailUnavailable: false });
      const unsigned = {
        version: GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, taskId: 'task-1', intentEpoch: 0, batchId: 'batch-1', selectionId: 'sel-1', routingPolicyId: policy.policyId,
        goal: 'replace the old logo', userDirections: [], requirements: [{ id: 'req-1', text: 'Replace the old logo.' }],
        source: { assetId: 'source', role: 'source' as const, dataUrl: 'data:image/png;base64,AAAA', width: 1, height: 1 },
        candidates: ['alpha', 'beta'].map(alias => ({ alias, preview: { assetId: alias, role: 'candidate' as const, dataUrl: 'data:image/png;base64,AAAA', width: 1, height: 1 }, coverage: coverage(), detailAvailability: 'available' as const })),
        maxModelCostMicros: policy['expert-critic'].maxCostMicrosPerCall,
      };
      const selectorFetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ id: 'resp-1', model: policy['expert-critic'].model, status: 'completed', service_tier: 'default', error: null, incomplete_details: null, tools: [], usage: { input_tokens: 100, output_tokens: 10, total_tokens: 110 }, output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: JSON.stringify({ selectedAlias: 'alpha', explanation: 'Clearer.' }) }] }] }), { status: 200 }));
      await expect(provider(selectorFetcher).selectImageVariant!({ ...unsigned, requestDigest: digestImageVariantSelectionRequest(unsigned) }, signal, Date.now() + 240_000)).resolves.toMatchObject({ choice: { selectedAlias: 'alpha' } });
      expect(timeoutSpy.mock.calls.some(([ms]) => ms > 180_000 && ms <= 240_000)).toBe(true);
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  it('normalizes the strict nullable target-region sentinel before proposal parsing', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'experiment', program: 'def edit(images, context): return {}', explanation: 'Measure the source.', targetRegionId: null, requirementIds: null }));
    await expect(provider(fetcher).propose(request, signal)).resolves.toMatchObject({ proposal: { kind: 'experiment' } });
  });

  it.each([
    { adjustment: 'brightness-contrast', values: { brightness: -1, contrast: 1 } },
    { adjustment: 'gaussian-blur', values: { stdDevX: 0, stdDevY: 300 } },
    { adjustment: 'hue-saturation', values: { hue: [-1, -1, -1, -1, -1, -1, -1], saturation: [0, 0, 0, 0, 0, 0, 0], lightness: [1, 1, 1, 1, 1, 1, 1], overlap: 1 } },
  ])('accepts the canonical native $adjustment envelope', async ({ adjustment, values }) => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'compose', plan: { kind: 'masked-adjustment', regionId: 'region_1', adjustment, values, name: 'Local adjustment' }, explanation: 'Apply locally.', requirementIds: null }));
    await expect(provider(fetcher).propose(request, signal)).resolves.toMatchObject({ proposal: { kind: 'compose', plan: { adjustment, values } } });
  });

  it('does not send previews or program reports when visual evidence sharing is disabled, but retains normalized diagnostics', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'finish', outcome: 'partial', summary: 'Need a reference.', unmet: [] }));
    const preview = 'data:image/png;base64,' + Buffer.from('private-preview').toString('base64');
    await provider(fetcher).propose({ ...request, previousProgram: 'prior-code-only', previews: [{ assetId: source.id, role: 'source', dataUrl: preview, width: 1, height: 1 }], observations: [{ sequence: 1, report: { summary: 'private report', measurements: { changed: 1 } } }, { sequence: 2, diagnostic: { stage: 'execute', code: 'program-error', exceptionClass: 'ValueError', programLine: 4 } }] }, signal);
    const body = outbound(fetcher);
    expect(JSON.stringify(body)).not.toContain(preview);
    expect(JSON.stringify(body)).not.toContain('private report');
    expect(JSON.stringify(body)).toContain('program-error');
    expect(JSON.stringify(body)).toContain('prior-code-only');
    expect(fetcher.mock.calls[0]?.[0]).toBe('https://api.openai.com/v1/responses');
    expect(fetcher.mock.calls[0]?.[1]?.redirect).toBe('error');
  });

  it('defensively removes planner evidence from a critic request', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'critique', verdict: 'accept', summary: 'The candidate meets the goal.', issues: [] }));
    await provider(fetcher).propose({ ...request, role: 'critic', routing: { route: 'critic', reason: 'critic' }, planAllowed: false, previousProgram: 'critic-withheld-code', feedback: 'author feedback secret', browserMeasurement: { changedPixels: 4, totalPixels: 10, meanAbsoluteDelta: 12, maxOutsideMaskDelta: 0, opaquePixels: 4 }, shareEvidence: true, journal: [{ sequence: 1, stage: 'experiment', summary: 'author program secret' }], observations: [{ sequence: 1, report: { summary: 'author report secret', measurements: { changed: 1 } } }] }, signal);
    const body = JSON.stringify(outbound(fetcher));
    expect(body).not.toContain('author program secret');
    expect(body).not.toContain('author report secret');
    expect(body).not.toContain('critic-withheld-code');
    expect(body).not.toContain('author feedback secret');
    expect(metadata(fetcher).requirements).toEqual([{ id: 'req-1', text: 'Replace the old logo.' }]);
    expect(metadata(fetcher).browserMeasurement).toEqual({ changedPixels: 4, totalPixels: 10, meanAbsoluteDelta: 12, maxOutsideMaskDelta: 0, opaquePixels: 4 });
    expect(metadata(fetcher)).toMatchObject({ journal: [], observations: [], previousProgram: null });
    expect(metadata(fetcher)).not.toHaveProperty('experimentContract');
    expect(body).not.toContain('"status"');
  });

  it('shares browser region measurements with the critic only when evidence sharing is enabled', async () => {
    const evidence = { regionId: 'region-1', sourceSha256: 'a'.repeat(64), candidateSha256: 'b'.repeat(64), maskSha256: 'c'.repeat(64), protectionMaskSha256: null, insidePixels: 1, changedInsidePixels: 1, maxOutsideRegionDelta: 0, meanInsideLumaDelta: 10 };
    const reply = () => proposalResponse({ kind: 'critique', verdict: 'revise', summary: 'Review the result.', issues: [] });
    const shared = vi.fn<typeof fetch>(async () => reply());
    await provider(shared).propose({ ...request, role: 'critic', routing: { route: 'critic', reason: 'critic' }, planAllowed: false, shareEvidence: true, browserRegionMeasurement: evidence }, signal);
    expect(metadata(shared).browserRegionMeasurement).toEqual(evidence);
    const withheld = vi.fn<typeof fetch>(async () => reply());
    await provider(withheld).propose({ ...request, role: 'critic', routing: { route: 'critic', reason: 'critic' }, planAllowed: false, shareEvidence: false, browserRegionMeasurement: evidence }, signal);
    expect(metadata(withheld).browserRegionMeasurement).toBeNull();
    const planner = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }));
    await provider(planner).propose({ ...request, shareEvidence: true, browserRegionMeasurement: evidence }, signal);
    expect(metadata(planner)).not.toHaveProperty('browserRegionMeasurement');
  });

  it('shares only checked composition evidence with the critic and keeps visual review independent', async () => {
    const evidence = { kind: 'text-behind-subject' as const, sourceSha256: 'a'.repeat(64), candidateSha256: 'b'.repeat(64), editable: true as const, stagedId: 'private-stage', authorPlan: 'private-author-plan' };
    const reply = () => proposalResponse({ kind: 'critique', verdict: 'accept', summary: 'The lettering is visible.', issues: [] });
    const shared = vi.fn<typeof fetch>(async () => reply());
    await provider(shared).propose({ ...request, role: 'critic', routing: { route: 'critic', reason: 'critic' }, planAllowed: false, shareEvidence: true, browserCompositionEvidence: evidence }, signal);
    expect(metadata(shared).browserCompositionEvidence).toEqual({ kind: evidence.kind, sourceSha256: evidence.sourceSha256, candidateSha256: evidence.candidateSha256, editable: true });
    const body = JSON.stringify(outbound(shared));
    expect(body).not.toContain('private-stage');
    expect(body).not.toContain('private-author-plan');
    expect(told(shared)).toContain('independent host witness that the current native composition is editable');
    expect(told(shared)).toContain('does not establish text visibility, legibility, occlusion, or visual quality');
    const withheld = vi.fn<typeof fetch>(async () => reply());
    await provider(withheld).propose({ ...request, role: 'critic', routing: { route: 'critic', reason: 'critic' }, planAllowed: false, shareEvidence: false, browserCompositionEvidence: evidence }, signal);
    expect(metadata(withheld).browserCompositionEvidence).toBeNull();
    const planner = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }));
    await provider(planner).propose({ ...request, shareEvidence: true, browserCompositionEvidence: evidence }, signal);
    expect(metadata(planner)).not.toHaveProperty('browserCompositionEvidence');
  });

  it('guides appearance preservation separately for planner and independent critic while allowing one-off edits', async () => {
    const planner = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'experiment', program: 'def edit(images, context): return {}', explanation: 'Recolor locally.', targetRegionId: null, requirementIds: null }));
    await expect(provider(planner).propose({ ...request, planAllowed: false, remainingMethodCreations: 0 }, signal)).resolves.toMatchObject({ proposal: { kind: 'experiment' } });
    const guidance = told(planner);
    expect(guidance).toContain('local procedural fallback');
    expect(guidance).toContain('preserve object identity, topology, geometry, lettering, and parts unless the user explicitly requests their change');
    expect(guidance).toContain('whole-object mask limits spatial support; it does not authorize redesign inside that support');
    expect(guidance).toContain('Prefer an applicable existing masked hue-saturation or brightness-contrast adjustment, then bounded local Python where needed, and synthesis where necessary');
    expect(guidance).toContain('explicitly preserve relevant internal landmarks and structure');
    expect(guidance).toContain('Never silently rewrite saved method prompts or programs');
    const critic = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'critique', verdict: 'revise', summary: 'Identity changed.', issues: [] }));
    await provider(critic).propose({ ...request, role: 'critic', routing: { route: 'critic', reason: 'critic' }, planAllowed: false }, signal);
    expect(told(critic)).toContain('a procedural oval with sprayed texture is not a convincing real lemon');
    expect(told(critic)).toContain('independently compare identity, topology, geometry, lettering, and parts inside the edited region against the source');
    expect(told(critic)).toContain('Exact protection outside a mask does not establish preservation inside it');
    expect(told(critic)).not.toContain('Prefer an applicable existing masked');
    expect(JSON.stringify(outbound(critic).text.format.schema)).not.toContain('masked-adjustment');
  });

  it('guides defect coverage and constituent repair without widening mask authority', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'finish', outcome: 'partial', summary: 'Coverage remains uncertain.', unmet: [] }));
    await provider(fetcher).propose(request, signal);
    const guidance = told(fetcher);
    expect(guidance).toContain('Semantic-class membership does not establish edit support');
    expect(guidance).toContain('sky mask can exclude a contrail');
    expect(guidance).toContain('When a new or refined region has uncertain paint, trim, glass, or boundary coverage, inspect its admitted overlay alongside the source at matching coordinates');
    expect(guidance).toContain('multipart object mask can omit legs, dark recesses, or disconnected parts');
    expect(guidance).toContain('Use existing source and support views to check requested parts, unwanted marks and replacement context');
    expect(guidance).toContain('If evidence is unavailable or the needed repair reaches protected pixels, state the limitation without widening authority');
    expect(guidance).toContain('protected-foreground region may be inverted using region derivation');
    expect(guidance).toContain('segment those constituents with targeted prompts and union their handles');
    expect(guidance).toContain('subtract separately segmented protected structure');
    expect(guidance).toContain('change to constituent decomposition and union/subtraction');
    expect(guidance).toContain('Never blanket fill holes or dilate across protected boundaries');
    expect(guidance).toContain('intersected with the immutable original allowed area');
    expect(guidance).toContain('do not imply an unperformed inspection');
  });

  it('asks the independent critic to check omissions beyond protected-pixel measurements', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'critique', verdict: 'revise', summary: 'A target part remains unchanged.', issues: [] }));
    await provider(fetcher).propose({ ...request, role: 'critic', routing: { route: 'critic', reason: 'critic' }, planAllowed: false }, signal);
    const guidance = told(fetcher);
    expect(guidance).toContain('Exact outside-mask preservation also does not establish mask completeness');
    expect(guidance).toContain('every requested defect and every constituent part against the source');
    expect(guidance).toContain('dark recesses, disconnected parts, residual marks, unchanged islands');
    expect(guidance).toContain('defects touching the image edge');
    expect(guidance).toContain('sky mask may exclude a contrail');
    expect(guidance).toContain('chair mask may omit legs or dark openings');
    expect(guidance).toContain('Check hair and wall boundaries');
    expect(guidance).toContain('matched source and candidate detail crops');
    expect(guidance).toContain('relevant unmet requirement');
    expect(guidance).not.toContain('segment those constituents with targeted prompts');
    expect(JSON.stringify(outbound(fetcher).text.format.schema)).not.toContain('regionIds');
  });

  it('describes the limits of the critic brightness aggregate', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'critique', verdict: 'revise', summary: 'Review the result.', issues: [] }));
    await provider(fetcher).propose({ ...request, role: 'critic', routing: { route: 'critic', reason: 'critic' }, planAllowed: false }, signal);
    const guidance = told(fetcher);
    expect(guidance).toContain('alpha-weighted encoded-sRGB on a black reference');
    expect(guidance).toContain('does not establish visible change on every background or prove the mask identifies the intended object');
  });

  it('guides object-excluding blur in linear light while retaining source alpha and protected bytes', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }));
    await provider(fetcher).propose(request, signal);
    const guidance = told(fetcher);
    expect(guidance).toContain('Convert source sRGB to linear RGB');
    expect(guidance).toContain('effective mask times source alpha');
    expect(guidance).toContain('divide by the blurred weight');
    expect(guidance).toContain('Restore original source alpha and every original byte outside effective support');
  });

  it('describes the injected target mask and the exact sandbox context', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }));
    await provider(fetcher).propose(request, signal);
    expect(metadata(fetcher).experimentContract).toEqual({ context: { sourceAssetId: 'source' }, targetRegionMaskAssetId: 'mask', targetRegionMaskChannel: 3 });
    const guidance = told(fetcher);
    expect(guidance).toContain('images["mask"][..., 3] / 255.0');
    expect(guidance).toContain('context is a dictionary');
    expect(guidance).toContain('context["parameters"]');
    expect(guidance).toContain('context["referenceBindings"]');
    expect(guidance).toContain('images[context["sourceAssetId"]]');
    expect(guidance).not.toMatch(/context\.(?:parameters|referenceBindings|sourceAssetId)/);
    expect(guidance).toContain('first derive the inverse of the subject region');
    expect(guidance).toContain('Pillow GaussianBlur does not support F-mode float images');
  });

  it('advertises only admitted crop IDs, including retained region overlays without thumbnails', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }));
    await provider(fetcher).propose({ ...request, shareEvidence: true,
      assets: [...request.assets, { ...request.assets[0]!, id: 'private-mask', role: 'mask' }],
      previews: [{ assetId: 'previous-candidate', role: 'candidate', dataUrl: 'data:image/png;base64,AAAA', width: 1, height: 1 }],
      regions: [{ id: 'older-region', taskId: request.taskId, intentEpoch: 0, sourceAssetId: 'source', sourceSha256: 'a'.repeat(64), maskSha256: 'b'.repeat(64), width: 1, height: 1, provenance: 'derived', modelId: 'derived', checkpointSha256: null, version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, parentIds: ['parent-region'], overlayPreviewId: 'old-overlay', score: null, scoreKind: null }],
    }, signal);
    const ids = ['source', 'previous-candidate', 'old-overlay'];
    expect(metadata(fetcher).inspectionAssetIds).toEqual(ids);
    expect(told(fetcher)).toContain('inspect its admitted overlay alongside the source at matching coordinates');
    expect(told(fetcher)).toContain('Avoid repeating substantially identical unchanged-source crops unless answering a new measurement question');
    const inspect = outbound(fetcher).text.format.schema.properties.proposal.anyOf.find(choice => choice.properties?.kind?.enum?.includes('inspect'));
    // The admitted set changes per turn, so text.format names only the id grammar (cache-stable); metadata lists it and admission refuses others.
    const viewChoices = inspect?.properties?.views?.items?.anyOf as Array<{ properties?: Record<string, unknown> }> | undefined;
    expect(viewChoices).toHaveLength(2);
    for (const viewChoice of viewChoices ?? []) {
      expect(viewChoice.properties?.assetId).toEqual({ type: 'string', pattern: '^[A-Za-z0-9_-]{1,80}$' });
    }
  });

  it.each([{ shareEvidence: false, remainingInspections: 4 }, { shareEvidence: true, remainingInspections: 0 }])('removes inspection when unavailable: %j', async limits => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }));
    await provider(fetcher).propose({ ...request, ...limits }, signal);
    expect(metadata(fetcher).inspectionAssetIds).toEqual([]);
    expect(outbound(fetcher).text.format.schema.properties.proposal.anyOf.some(choice => choice.properties?.kind?.enum?.includes('inspect'))).toBe(false);
  });

  it('advertises the accepted crop bounds and gives repair-capable guidance', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }));
    await provider(fetcher).propose({ ...request, shareEvidence: true }, signal);
    const body = outbound(fetcher);
    const inspect = body.text.format.schema.properties.proposal.anyOf.find(choice => choice.properties?.kind?.enum?.includes('inspect'));
    const viewChoices = inspect?.properties?.views?.items?.anyOf as Array<{ properties?: { rect?: { properties?: Record<string, unknown> }; zoom?: Record<string, unknown> } }> | undefined;
    const rect = viewChoices?.[0]?.properties?.rect;
    expect(rect?.properties?.x).toEqual({ type: 'integer', minimum: 0 });
    expect(rect?.properties?.y).toEqual({ type: 'integer', minimum: 0 });
    expect(rect?.properties?.width).toEqual({ type: 'integer', minimum: 1, maximum: 512 });
    expect(rect?.properties?.height).toEqual({ type: 'integer', minimum: 1, maximum: 512 });
    expect(viewChoices?.[1]?.properties?.zoom).toMatchObject({ type: 'integer', enum: [1, 2] });
    expect(body.instructions).toContain('at most two crops, each 1 to 512 pixels on each edge');
    expect(body.instructions).toContain('using source-pixel coordinates and staying wholly inside');
    expect(body.instructions).toContain('When a preview already provides the whole image, inspect a specific detail');
  });

  it('rejects oversized crops while admitting a crop at the 512-pixel limit', async () => {
    const crop = (width: number) => ({ kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width, height: 512 } }] });
    await expect(provider(vi.fn<typeof fetch>(async () => proposalResponse(crop(513)))).propose({ ...request, shareEvidence: true }, signal)).rejects.toMatchObject({ reason: 'invalid-proposal' });
    await expect(provider(vi.fn<typeof fetch>(async () => proposalResponse(crop(512)))).propose({ ...request, shareEvidence: true }, signal)).resolves.toMatchObject({ proposal: { kind: 'inspect' } });
  });

  it('discloses remaining region capacity and removes unavailable region proposals', async () => {
    const finish = () => proposalResponse({ kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] });
    const exhausted = vi.fn<typeof fetch>(async () => finish());
    await provider(exhausted).propose({ ...request, remainingRegionOperations: 0 }, signal);
    expect(metadata(exhausted).remainingRegionOperations).toBe(0);
    expect(outbound(exhausted).text.format.schema.$defs).toBeUndefined();
    expect(outbound(exhausted).text.format.schema.properties.proposal.anyOf.some(choice => choice.properties?.kind?.enum?.includes('region'))).toBe(false);
    expect(told(exhausted)).toContain('when it is zero do not request a region operation');
    expect(told(exhausted)).toContain('finish partially if no available approach can meet the goal');
    const available = vi.fn<typeof fetch>(async () => finish());
    await provider(available).propose({ ...request, remainingRegionOperations: 1 }, signal);
    expect(metadata(available).remainingRegionOperations).toBe(1);
    expect(outbound(available).text.format.schema.properties.proposal.anyOf.some(choice => choice.properties?.kind?.enum?.includes('region'))).toBe(true);
    const legacy = vi.fn<typeof fetch>(async () => finish());
    await provider(legacy).propose(request, signal);
    expect(metadata(legacy)).not.toHaveProperty('remainingRegionOperations');
    expect(outbound(legacy).text.format.schema.properties.proposal.anyOf.some(choice => choice.properties?.kind?.enum?.includes('region'))).toBe(true);
  });

  it('discloses method creation capacity and removes creation at exhaustion', async () => {
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => new Response(JSON.stringify({ model: JSON.parse(String(init?.body)).model, status: 'completed', output_text: JSON.stringify({ proposal: { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] } }) })));
    await provider(fetcher).propose({ ...request, routing: { route: 'repair', reason: 'method-development' }, remainingMethodCreations: 0 }, signal);
    expect(metadata(fetcher).remainingMethodCreations).toBe(0);
    expect(JSON.stringify(outbound(fetcher).text.format.schema)).not.toContain('method-create');
    // A one-off task with no creation left, no catalog and no method obligation gets no method-authoring text.
    expect(told(fetcher)).not.toContain('When it is zero do not create another version');
    const obligated = vi.fn<typeof fetch>(async (_url, init) => new Response(JSON.stringify({ model: JSON.parse(String(init?.body)).model, status: 'completed', output_text: JSON.stringify({ proposal: { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] } }) })));
    await provider(obligated).propose({ ...request, routing: { route: 'repair', reason: 'method-development' }, remainingMethodCreations: 0, requirements: [...request.requirements, { id: 'proof-1', text: 'Reuse a method.', proof: { kind: 'method-reused', visualRequirementIds: ['req-1'] } }] }, signal);
    expect(told(obligated)).toContain('When it is zero do not create another version');
  });

  it('does not send region capacity to the critic', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'critique', verdict: 'accept', summary: 'Checked.', issues: [] }));
    await provider(fetcher).propose({ ...request, role: 'critic', routing: { route: 'critic', reason: 'critic' }, planAllowed: false, remainingRegionOperations: 0, remainingMethodCreations: 0 }, signal);
    expect(metadata(fetcher)).not.toHaveProperty('remainingRegionOperations');
    expect(outbound(fetcher).text.format.schema.$defs).toBeUndefined();
    expect(metadata(fetcher)).not.toHaveProperty('remainingMethodCreations');
  });

  it('rejects region proposals after region attempts are exhausted', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam', prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null } }, explanation: 'Segment.', requirementIds: null }));
    await expect(provider(fetcher).propose({ ...request, remainingRegionOperations: 0 }, signal)).rejects.toMatchObject({ reason: 'invalid-proposal' });
  });

  it('rejects a crop ID outside its advertised inspection grammar', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'inspect', views: [{ assetId: 'unadmitted', rect: { x: 0, y: 0, width: 1, height: 1 } }] }));
    await expect(provider(fetcher).propose({ ...request, shareEvidence: true }, signal)).rejects.toMatchObject({ reason: 'invalid-proposal' });
  });

  it('retains the complete planner program independently of evidence sharing', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'finish', outcome: 'partial', summary: 'Need a reference.', unmet: [] }));
    const previousProgram = 'x'.repeat(32_768);
    await provider(fetcher).propose({ ...request, previousProgram }, signal);
    expect(JSON.stringify(outbound(fetcher))).toContain(previousProgram);
  });

  it('sends only explicitly admitted preview pixels to the model provider', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'question', question: 'Which logo should be retained?', options: ['New logo', 'Old logo'] }));
    const preview = 'data:image/png;base64,' + Buffer.from('preview-only').toString('base64');
    await provider(fetcher).propose({ ...request, shareEvidence: true, previews: [{ assetId: source.id, role: 'source', dataUrl: preview, width: 1, height: 1, crop: { x: 3, y: 4, width: 1, height: 1, sourceWidth: 10, sourceHeight: 10 } }] }, signal);
    const body = outbound(fetcher);
    const content = body.input[0]?.content ?? [];
    expect(content.filter(part => part.type === 'input_image')).toEqual([{ type: 'input_image', image_url: preview, detail: 'high' }]);
    expect(content.find(part => part.type === 'input_text' && part.text?.includes('"crop"'))?.text).toContain('"sourceWidth":10');
    expect(body.store).toBe(false);
    expect(body.max_output_tokens).toBe(8192);
  });

  it('uses a strict root envelope with closed planner proposals and nullable attribution arrays', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'question', question: 'Which color?', options: [] }));
    await provider(fetcher).propose({ ...request, shareEvidence: true }, signal);
    const schema = outbound(fetcher).text.format.schema;
    expect(outbound(fetcher).text.format.strict).toBe(true);
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required).toEqual(['proposal']);
    expect(schema.properties.proposal.anyOf).toHaveLength(12);
    for (const choice of schema.properties.proposal.anyOf) {
      expect(choice.additionalProperties).toBe(false);
      expect(choice.required.length).toBeGreaterThan(0);
    }
    const plan = schema.properties.proposal.anyOf.find(choice => choice.required.includes('requirements'));
    const experiment = schema.properties.proposal.anyOf.find(choice => choice.required.includes('program'));
    const compose = schema.properties.proposal.anyOf.find(choice => choice.properties?.plan?.anyOf);
    expect(plan?.required).toEqual(['kind', 'requirements', 'methodRequirements', 'summary', 'initialAction']);
    expect(experiment?.required).toContain('requirementIds');
    expect(experiment?.required).toContain('targetRegionId');
    const composition = compose?.properties?.plan?.anyOf;
    expect(composition).toBeDefined();
    expect(composition!.every(choice => choice.additionalProperties === false && (choice.properties?.values === undefined || choice.properties.values.additionalProperties === false))).toBe(true);
    expect(told(fetcher)).toContain('current source already includes every kept step');
    expect(told(fetcher)).toContain('exemplarBox null');
    expect(told(fetcher)).toContain('Coordinates are source pixels, rotation is degrees, and scale is a multiplier');
    expect(JSON.stringify(schema)).toContain('[master, red, yellow, green, cyan, blue, magenta]');
    expect(JSON.stringify(schema)).toContain('Gaussian standard deviation in source pixels');
    const region = schema.properties.proposal.anyOf.find(choice => choice.properties?.operation?.anyOf);
    const segment = region?.properties?.operation?.anyOf?.[0];
    const geometric = segment?.properties?.prompt?.anyOf?.[0];
    expect(geometric?.$ref).toBe('#/$defs/geometricRegionPrompt');
    const prompt = schema.$defs?.geometricRegionPrompt;
    expect(prompt?.anyOf).toBeUndefined();
    expect(prompt?.properties?.foreground?.maxItems).toBe(SAM31_MAX_PROMPTS);
    expect(prompt?.properties?.background?.maxItems).toBe(SAM31_MAX_PROMPTS);
    expect(JSON.stringify(prompt)).toContain(`combined at most ${SAM31_MAX_PROMPTS}`);
    // Two shapes, not a branch per point count: the labelled one for a segment box, the unlabelled one for refine and fallback.
    expect((JSON.stringify(schema).match(/"foreground":/g) ?? [])).toHaveLength(2);
    expect(region?.properties?.operation?.anyOf?.[1]?.properties?.prompt?.$ref).toBe('#/$defs/geometricUnlabelledRegionPrompt');
    expect(schema.$defs?.geometricUnlabelledRegionPrompt?.properties?.label).toEqual({ type: 'null' });
    expect(JSON.stringify(schema)).toContain('"$ref":"#/$defs/geometricRegionPrompt"');
    expect(told(fetcher)).toContain('foreground and background together may contain at most 16 points');
    const textPrompt = segment?.properties?.prompt?.anyOf?.[1];
    expect(textPrompt?.properties?.exemplarBox).toEqual({ type: 'null' });
    expect(textPrompt?.properties?.text).toEqual({ type: 'string', minLength: 1, maxLength: GENERAL_IMAGE_REGION_MAX_TEXT_CHARACTERS });
    expect(GENERAL_IMAGE_REGION_MAX_TEXT_CHARACTERS).toBe(SAM31_MAX_TEXT_CHARACTERS);
    expect(told(fetcher)).toContain('concise visual noun phrase such as truck or car body');
    expect(told(fetcher)).toContain('not an include/exclude instruction paragraph');
    expect(told(fetcher)).toContain('existing protected mask for spatial constraints');
    expect(told(fetcher)).toContain('Attribute mutating proposals only to known visual requirement IDs, never host method-proof IDs');
    expect(told(fetcher)).toContain('bounded shared attempt feedback only as factual context');
    expect(told(fetcher)).toContain('do not resubmit a no-change or repeated candidate');
    expect(told(fetcher)).toContain('Raw historical verdicts and attempted requirement claims do not by themselves prove current satisfaction');
    expect(told(fetcher)).toContain('rejected output may reflect a hard check or another rejection');
    expect(told(fetcher)).toContain('never call every rejected state a model rejection');
    expect(told(fetcher)).toContain('distinct revised or rejected output to choose a different method, or request inspection or deterministic measurement');
    expect(told(fetcher)).toContain('pending or unreviewed candidate is unknown, not failed');
    expect(told(fetcher)).toContain('does not authorize more experiments, acceptance, automatic termination, or publication');
    expect(told(fetcher)).toContain('newest task intent and takes priority over earlier plans, programs, and candidate assumptions');
    expect(told(fetcher)).toContain('feedback identifies “previous-candidate” as an accepted working result');
    expect(told(fetcher)).toContain('preserve every requirement verified on that accepted working reference');
    expect(told(fetcher)).toContain('original source as the protected-pixel proof basis');
    expect(told(fetcher)).toContain('latest unaccepted or stale candidate, whose edits are unverified');
    expect(told(fetcher)).toContain('use an inspect request or deterministic measurement to resolve uncertainty before repair');
    expect(told(fetcher)).toContain('previousProgram field is debugging context that may not belong to the working result and does not establish chronology');
    expect(told(fetcher)).toContain('not an instruction to replay blindly');
    expect(told(fetcher)).toContain('An image-service output contains no generated Python program');
  });

  it('advertises method creation only on the expert authoring route', async () => {
    const routineFetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }));
    await provider(routineFetcher).propose(request, signal);
    expect(JSON.stringify(outbound(routineFetcher).text.format.schema)).not.toContain('method-create');
    const expertFetcher = vi.fn<typeof fetch>(async (_url, init) => new Response(JSON.stringify({ model: JSON.parse(String(init?.body)).model, status: 'completed', output_text: JSON.stringify({ proposal: { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] } }) })));
    await provider(expertFetcher).propose({ ...request, routing: { route: 'repair', reason: 'method-development' } }, signal);
    const expertSchema = JSON.stringify(outbound(expertFetcher).text.format.schema);
    expect(expertSchema).toContain('method-create');
    expect(expertSchema).toContain('method-region');
  });

  it('keeps method catalog and loaded source out of the independent critic payload', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'critique', verdict: 'uncertain', uncertainReason: 'ambiguous-result', summary: 'Cannot distinguish the edge.', issues: [] }));
    const metadataOnly = { methodId: 'method1', version: 1, contentDigest: 'a'.repeat(64), name: 'private-method-name', purpose: 'private-method-purpose', appliesWhen: 'matching', excludes: '', parameters: [], referenceSlots: [], artifactKind: 'python' as const };
    const result = await provider(fetcher).propose({ ...request, role: 'critic', routing: { route: 'critic', reason: 'critic' }, planAllowed: false, methods: [metadataOnly] }, signal);
    expect(result.proposal).toMatchObject({ kind: 'critique', verdict: 'uncertain', uncertainReason: 'insufficient-evidence' });
    expect(JSON.stringify(metadata(fetcher))).not.toContain('private-method');
  });

  it('offers generative method artifacts only when an image service is admitted', async () => {
    const respond = vi.fn<typeof fetch>(async (_url, init) => new Response(JSON.stringify({ model: JSON.parse(String(init?.body)).model, status: 'completed', output_text: JSON.stringify({ proposal: { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] } }) })));
    await provider(respond).propose({ ...request, routing: { route: 'repair', reason: 'method-development' }, imageServicesAllowed: false }, signal);
    expect(JSON.stringify(outbound(respond).text.format.schema)).not.toContain('general-image-method-v2');
    const admitted = vi.fn<typeof fetch>(async (_url, init) => new Response(JSON.stringify({ model: JSON.parse(String(init?.body)).model, status: 'completed', output_text: JSON.stringify({ proposal: { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] } }) })));
    await provider(admitted).propose({ ...request, routing: { route: 'repair', reason: 'method-development' }, imageServicesAllowed: true }, signal);
    const schema = JSON.stringify(outbound(admitted).text.format.schema);
    expect(schema).toContain('general-image-method-v2');
    expect(schema).toContain('promptParts');
    expect(schema).toContain('region-required');
  });

  it('accepts a planned text region with only an advertised geometric fallback', async () => {
    const fallback = { modelId: 'sam2', prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null } };
    const proposal = { kind: 'plan', requirements: ['Recolor subject'], methodRequirements: [], summary: 'Find and recolor.', initialAction: { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3', prompt: { kind: 'text', text: 'truck', exemplarBox: null } }, explanation: 'Find subject.', zeroMatchFallback: fallback } };
    const capabilities = [{ modelId: 'sam2', checkpointSha256: 'a'.repeat(64), scoreModes: [{ promptKind: 'geometric' as const, scoreKind: 'predicted-iou' as const }] }];
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse(proposal));
    await expect(provider(fetcher).propose({ ...request, planRequired: true, shareEvidence: true, regionCapabilities: capabilities, remainingModelCalls: 2 }, signal)).resolves.toMatchObject({ proposal: { initialAction: { zeroMatchFallback: fallback } } });
    expect(metadata(fetcher).remainingModelCalls).toBe(2);
    const rejected = vi.fn<typeof fetch>(async () => proposalResponse(proposal));
    await expect(provider(rejected).propose({ ...request, planRequired: true, shareEvidence: true, regionCapabilities: [] }, signal)).rejects.toMatchObject({ reason: 'invalid-proposal' });
  });

  it('requires a visual and host-obligation plan before candidate work when requested', async () => {
    const proposal = { kind: 'plan', requirements: ['The truck is blue', 'The background stays unchanged'], methodRequirements: [{ kind: 'method-tested', visualRequirementIndexes: [0] }], summary: 'Recolor with a reusable technique.' };
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse(proposal));
    const result = await provider(fetcher).propose({ ...request, planRequired: true, goal: 'Make the truck blue and test a reusable method.' }, signal);
    expect(result.proposal).toMatchObject(proposal);
    const body = outbound(fetcher);
    const choices = body.text.format.schema.properties.proposal.anyOf;
    expect(choices).toHaveLength(3);
    expect(choices.map(choice => choice.properties?.kind?.enum?.[0])).toEqual(['plan', 'question', 'finish']);
    expect(choices[2]?.properties?.outcome?.enum).toEqual(['unsupported']);
    expect(choices[0]?.required).toContain('methodRequirements');
    expect(metadata(fetcher)).toMatchObject({ planRequired: true, goal: 'Make the truck blue and test a reusable method.' });
  });

  it('rejects unplanned candidate proposals even if the provider violates its schema', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'experiment', program: 'def edit(images, context): return {}', explanation: 'Edit.', targetRegionId: null, requirementIds: null }));
    await expect(provider(fetcher).propose({ ...request, planRequired: true }, signal)).rejects.toMatchObject({ reason: 'invalid-proposal' });
  });

  it('sends critics the full goal and visual-only requirements without host proof', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'critique', verdict: 'accept', summary: 'Blue recolor visible.', issues: [] }, ['visual']));
    await provider(fetcher).propose({ ...request, role: 'critic', routing: { route: 'critic', reason: 'critic' }, goal: 'Make the truck blue and test a reusable method.', planAllowed: false, requirements: [{ id: 'visual', text: 'Truck is blue', proof: { kind: 'visual' } }, { id: 'host', text: 'Test a method', proof: { kind: 'method-tested', visualRequirementIds: ['visual'] } }] }, signal);
    expect(metadata(fetcher).goal).toBe('Make the truck blue and test a reusable method.');
    expect(metadata(fetcher).requirements).toEqual([{ id: 'visual', text: 'Truck is blue' }]);
    expect(JSON.stringify(metadata(fetcher))).not.toContain('method-tested');
    expect(told(fetcher)).toContain('Never require code, execution history, trial records, or method proof from pixels');
    expect(told(fetcher)).toContain('Check omitted visual intent and regressions');
  });

  it('omits plan proposals after the task admits a plan', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }));
    await provider(fetcher).propose({ ...request, planAllowed: false, shareEvidence: true }, signal);
    expect(metadata(fetcher).planAllowed).toBe(false);
    expect(outbound(fetcher).text.format.schema.properties.proposal.anyOf).toHaveLength(11);
    expect(outbound(fetcher).text.format.schema.properties.proposal.anyOf.some(choice => choice.required.includes('requirements'))).toBe(false);
  });

  it('uses a critic-only schema that keeps attribution nullable and excludes plans', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'critique', verdict: 'accept', summary: 'The candidate meets the goal.', issues: [], metRequirementIds: null, unmetRequirementIds: null }));
    await provider(fetcher).propose({ ...request, role: 'critic', routing: { route: 'critic', reason: 'critic' }, planAllowed: false, shareEvidence: true }, signal);
    const choices = outbound(fetcher).text.format.schema.properties.proposal.anyOf;
    expect(choices).toHaveLength(2);
    expect(choices.some(choice => choice.required.includes('requirements'))).toBe(false);
    expect(choices.find(choice => choice.required.includes('metRequirementIds'))?.required).toEqual(['sourceComparison', 'kind', 'verdict', 'uncertainReason', 'summary', 'issues', 'metRequirementIds', 'unmetRequirementIds']);
    expect(told(fetcher)).toContain('it may be partial progress');
    expect(told(fetcher)).toContain('every met and unmet requirement ID, including any regression');
    expect(told(fetcher)).toContain('Never call the whole assignment complete until every requirement is met');
  });

  it('carries the planner ledger status and task step in provider metadata', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'plan', requirements: ['Place the new logo.', 'Repair the corner.'], summary: 'Split the work into two requirements.' }));
    await provider(fetcher).propose({ ...request, step: 2, requirements: [{ id: 'req-1', text: 'Place the new logo.', status: 'kept' }, { id: 'req-2', text: 'Repair the corner.', status: 'open' }] }, signal);
    expect(metadata(fetcher)).toMatchObject({
      step: 2,
      requirements: [{ id: 'req-1', text: 'Place the new logo.', status: 'kept' }, { id: 'req-2', text: 'Repair the corner.', status: 'open' }],
    });
    expect(metadata(fetcher)).not.toHaveProperty('browserMeasurement');
  });

  it('normalizes null attribution arrays without treating them as satisfaction', async () => {
    const plannerFetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'experiment', program: 'result = {}', explanation: 'Measure the first requirement.', requirementIds: null }));
    await expect(provider(plannerFetcher).propose(request, signal)).resolves.toMatchObject({ proposal: { kind: 'experiment', requirementIds: [] } });
    const criticFetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'critique', verdict: 'accept', summary: 'Candidate is visible.', issues: [], metRequirementIds: null, unmetRequirementIds: null, sourceComparison: { revision: 'source-comparison-v2', reviewScope: 'individual-item', edgeEvidence: 'sufficient', requirements: [{ requirementId: 'req-1', sourceObservation: 'Source is visible.', candidateObservation: 'Evidence does not establish the requested outcome.', result: 'unclear' }], preservation: { sourceLandmarks: ['Source structure'], candidateDifferences: ['No established structural change'], result: 'preserved' } } }));
    await expect(provider(criticFetcher).propose({ ...request, role: 'critic', routing: { route: 'critic', reason: 'critic' } }, signal)).resolves.toMatchObject({ proposal: { kind: 'critique', verdict: 'uncertain', uncertainReason: 'insufficient-evidence', metRequirementIds: [], unmetRequirementIds: [] } });
  });

  it('rejects malformed model output before it can become a proposal', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'experiment', program: 'x', explanation: 4 }));
    await expect(provider(fetcher).propose(request, signal)).rejects.toMatchObject({ name: 'GeneralImageModelTurnError', reason: 'invalid-proposal' });
  });

  it('classifies malformed JSON, incomplete output, refusals, and role mismatches without provider text', async () => {
    const malformed = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ model: 'gpt-6-luna', status: 'completed', output_text: '{' }), { status: 200 }));
    await expect(provider(malformed).propose(request, signal)).rejects.toMatchObject({ name: 'GeneralImageModelTurnError', reason: 'invalid-json' });
    const incomplete = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ model: 'gpt-6-luna', status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }), { status: 200 }));
    await expect(provider(incomplete).propose(request, signal)).rejects.toMatchObject({ name: 'GeneralImageModelTurnError', reason: 'output-incomplete' });
    const refusal = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ output: [{ content: [{ type: 'refusal', refusal: 'private details' }] }] }), { status: 200 }));
    await expect(provider(refusal).propose(request, signal)).rejects.toMatchObject({ name: 'GeneralImageModelTurnError', reason: 'provider-refused' });
    const wrongRole = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'experiment', program: 'result = {}', explanation: 'Measure the source.' }));
    await expect(provider(wrongRole).propose({ ...request, role: 'critic', routing: { route: 'critic', reason: 'critic' } }, signal)).rejects.toMatchObject({ name: 'GeneralImageModelTurnError', reason: 'wrong-role' });
  });

  it('resends once after a 429 and never after another failure', async () => {
    const finish = { kind: 'finish', outcome: 'complete', summary: 'Done.', unmet: [] };
    const limited = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('{}', { status: 429, headers: { 'retry-after': '0' } })).mockResolvedValueOnce(proposalResponse(finish));
    await expect(provider(limited).propose({ ...request, planAllowed: false, planRequired: false }, signal)).resolves.toMatchObject({ proposal: { kind: 'finish' } });
    expect(limited).toHaveBeenCalledTimes(2);
    const twice = vi.fn<typeof fetch>(async () => new Response('{}', { status: 429, headers: { 'retry-after': '0' } }));
    await expect(provider(twice).propose(request, signal)).rejects.toMatchObject({ reason: 'provider-refused' });
    expect(twice).toHaveBeenCalledTimes(2);
    const serverError = vi.fn<typeof fetch>(async () => new Response('{}', { status: 503 }));
    await expect(provider(serverError).propose(request, signal)).rejects.toMatchObject({ reason: 'provider-refused' });
    expect(serverError).toHaveBeenCalledTimes(1);
    // Too little of the call's time left for the stated wait: no resend.
    const late = vi.fn<typeof fetch>(async () => new Response('{}', { status: 429, headers: { 'retry-after': '5' } }));
    await expect(provider(late).propose(request, signal, Date.now() + 30_000)).rejects.toMatchObject({ reason: 'provider-refused' });
    expect(late).toHaveBeenCalledTimes(1);
  });

  it.each(['failed', 'cancelled', 'queued', 'in_progress'])('rejects non-completed Responses status %s even when it carries text', async status => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ status, output_text: JSON.stringify({ proposal: { kind: 'finish', outcome: 'complete', summary: 'must not be accepted', unmet: [] } }) }), { status: 200 }));
    await expect(provider(fetcher).propose(request, signal)).rejects.toMatchObject({ name: 'GeneralImageModelTurnError', reason: 'provider-refused' });
  });

  it('rejects an unsupported runtime role without sending a provider request', async () => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(provider(fetcher).propose({ ...request, role: 'unsupported' as GeneralImageModelRequest['role'] }, signal)).rejects.toMatchObject({ name: 'GeneralImageModelTurnError', reason: 'wrong-role' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('passes cancellation through to the outbound model request', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetcher = vi.fn<typeof fetch>(async (_input, init) => {
      expect(init?.signal).toBe(controller.signal);
      throw new DOMException('The operation was aborted.', 'AbortError');
    });
    await expect(provider(fetcher).propose(request, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('settles at the request quote as an upper-bound receipt without usage and sends only source plus mask', async () => {
    const resultPng = outputPng(1024, 1024, [20, 30, 40, 255]);
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: [{ b64_json: Buffer.from(resultPng).toString('base64') }] }), { status: 200 }));
    const serviceRequest: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: 'Replace the old logo.', source, mask: { ...source, id: 'mask', role: 'mask' }, maxCostMicros: 250_000 };
    const result = await provider(fetcher, true).imageEdit(serviceRequest, signal);
    expect(result).toMatchObject({ chargedMicros: 56_230, reservedMicros: 250_000, costStatus: 'upper-bound', pixels: { width: 1, height: 1 }, measurements: { detailRestorationVersion: 3, detailSourceFraction: 0, detailCandidateFraction: 1 } });
    const form = fetcher.mock.calls[0]?.[1]?.body;
    expect(form).toBeInstanceOf(FormData);
    expect(fetcher.mock.calls[0]?.[1]?.redirect).toBe('error');
    const entries = Array.from((form as FormData).entries()).map(([key]) => key);
    expect(entries).toEqual(expect.arrayContaining(['model', 'prompt', 'image[]', 'mask']));
    expect(entries).not.toContain('reference');
  });

  it('keeps the image service output in same-dimension straight RGBA form', async () => {
    const resultPng = outputPng(1024, 1024, [200, 100, 37, 255]);
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: [{ b64_json: Buffer.from(resultPng).toString('base64') }] }), { status: 200 }));
    const serviceRequest: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: 'Repair a small mark.', source, mask: null, maxCostMicros: 250_000 };
    const edited = await provider(fetcher, true).imageEdit(serviceRequest, signal);
    expect(decodeGeneralImagePixels(edited.pixels)).toEqual(Uint8Array.from([200, 100, 37, 255]));
  });

  it('rejects an image service result that changes source dimensions', async () => {
    const resultPng = outputPng(32, 16, [20, 30, 40, 255]);
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: [{ b64_json: Buffer.from(resultPng).toString('base64') }] }), { status: 200 }));
    const serviceRequest: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: 'Repair a small mark.', source, mask: null, maxCostMicros: 250_000 };
    await expect(provider(fetcher, true).imageEdit(serviceRequest, signal)).rejects.toThrow('same-dimension PNG');
  });

  it('refuses an image edit when the remaining allowance cannot reserve the computed bound', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const serviceRequest: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: 'Replace the old logo.', source, mask: null, maxCostMicros: 211_519 };
    await expect(provider(fetcher, true).imageEdit(serviceRequest, signal)).rejects.toMatchObject({ kind: 'billing', dispatch: 'notSent' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('refuses an image service geometry outside the supported output range before billing', async () => {
    const tallPixels = new Uint8Array(3000 * 4);
    const tallSource = { id: 'source', name: 'source', role: 'source' as const, width: 1, height: 3000, rgbaBase64: Buffer.from(tallPixels).toString('base64') };
    const fetcher = vi.fn<typeof fetch>();
    const serviceRequest: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: 'Repair a tall mark.', source: tallSource, mask: null, maxCostMicros: 250_000 };
    await expect(provider(fetcher, true).imageEdit(serviceRequest, signal)).rejects.toThrow('cannot admit these source dimensions');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects a provider PNG before decompression when its header dimensions differ from the admitted source', async () => {
    const enormousHeader = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 64, 0, 0, 0, 64, 0, 8, 6, 0, 0, 0, 0, 0, 0, 0]);
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: [{ b64_json: Buffer.from(enormousHeader).toString('base64') }] }), { status: 200 }));
    const serviceRequest: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: 'Repair a small mark.', source, mask: null, maxCostMicros: 250_000 };
    await expect(provider(fetcher, true).imageEdit(serviceRequest, signal)).rejects.toThrow('same-dimension PNG');
  });

  it('pads non-grid source dimensions, then crops the provider output to the original frame', async () => {
    const pixels = new Uint8Array(17 * 19 * 4);
    pixels.fill(7);
    const nonGridSource = { id: 'source', name: 'source', role: 'source' as const, width: 17, height: 19, rgbaBase64: Buffer.from(pixels).toString('base64') };
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: [{ b64_json: Buffer.from(outputPng(1024, 1024, [90, 80, 70, 255], 17, 19)).toString('base64') }] }), { status: 200 }));
    const serviceRequest: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: 'Repair a small mark.', source: nonGridSource, mask: null, maxCostMicros: 250_000 };
    const edited = await provider(fetcher, true).imageEdit(serviceRequest, signal);
    expect(edited.pixels).toMatchObject({ width: 17, height: 19 });
    expect(decodeGeneralImagePixels(edited.pixels)?.subarray(0, 4)).toEqual(Uint8Array.from([90, 80, 70, 7]));
    const form = fetcher.mock.calls[0]?.[1]?.body as FormData;
    expect(form.get('size')).toBe('1024x1024');
    const uploaded = await (form.get('image[]') as File).arrayBuffer();
    await expect(decodePngPixels(new Uint8Array(uploaded))).resolves.toMatchObject({ width: 1024, height: 1024 });
  });

  it('pads the previously rejected 912 × 608 carrier to a documented minimum without resampling', async () => {
    const inputWidth = 900, inputHeight = 600;
    const input = new Uint8Array(inputWidth * inputHeight * 4).fill(17);
    input.set([11, 22, 33, 44], 0);
    input.set([99, 88, 77, 66], input.length - 4);
    const photo = { id: 'source', name: 'source', role: 'source' as const, width: inputWidth, height: inputHeight, rgbaBase64: Buffer.from(input).toString('base64') };
    const response = outputPng(1024, 1024, [90, 80, 70, 60], inputWidth, inputHeight);
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: [{ b64_json: Buffer.from(response).toString('base64') }] }), { status: 200 }));
    const edited = await provider(fetcher, true).imageEdit({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: 'Replace the old logo.', source: photo, mask: null, maxCostMicros: 250_000 }, signal);
    const form = fetcher.mock.calls[0]?.[1]?.body as FormData;
    expect(form.get('size')).toBe('1024x1024');
    expect(form.get('prompt')).toContain('Do not zoom, crop, rotate, or reframe');
    const image = await decodePngPixels(new Uint8Array(await (form.get('image[]') as File).arrayBuffer()));
    const offset = (212 * 1024 + 62) * 4;
    expect(Array.from(image.data.slice(offset, offset + 4))).toEqual([11, 22, 33, 44]);
    const lastOffset = ((212 + inputHeight - 1) * 1024 + 62 + inputWidth - 1) * 4;
    expect(Array.from(image.data.slice(lastOffset, lastOffset + 4))).toEqual([99, 88, 77, 66]);
    expect(Array.from(image.data.slice(0, 4))).toEqual([11, 22, 33, 44]);
    expect(Array.from(decodeGeneralImagePixels(edited.pixels)!.slice(0, 4))).toEqual([30, 36, 42, 44]);
    expect(edited.measurements.detailRestorationVersion).toBe(3);
    expect(edited.measurements.detailSourceFraction).toBeGreaterThan(0);
    expect(edited.measurements.detailCandidateFraction).toBeGreaterThan(0);
    expect((await provider(vi.fn<typeof fetch>(), true).status(signal)).imageService?.executionRevision).toBe('openai-image-png-v5');
  });

  it('defaults the image service to the newest GPT Image model when none is configured', async () => {
    const backend = createGeneralImageProviderBackend({
      environment: { OPENAI_API_KEY: 'test-key' }, workerId: 'worker-1', imageService: { maxCostMicrosPerCall: 250_000 },
      fetcher: async url => String(url).endsWith('/v1/models') ? new Response(JSON.stringify({ data: [{ id: 'gpt-6.2-sol' }] })) : new Response(null, { status: 500 }),
    });
    expect((await backend.status(signal)).imageService?.model).toBe('gpt-image-2.6-sunburst');
  });

  it('admits a portrait on an unscaled documented carrier', async () => {
    const width = 700, height = 1000;
    const photo = { id: 'source', name: 'portrait', role: 'source' as const, width, height, rgbaBase64: Buffer.from(new Uint8Array(width * height * 4).fill(81)).toString('base64') };
    const response = outputPng(1024, 1024, [22, 33, 44, 55], width, height);
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: [{ b64_json: Buffer.from(response).toString('base64') }] }), { status: 200 }));
    const result = await provider(fetcher, true).imageEdit({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: 'Change the coat.', source: photo, mask: null, maxCostMicros: 250_000 }, signal);
    expect((fetcher.mock.calls[0]?.[1]?.body as FormData).get('size')).toBe('1024x1024');
    expect(Array.from(decodeGeneralImagePixels(result.pixels)!.slice(0, 4))).toEqual([68, 71, 73, 81]);
  });

  it('pads an unusually wide but admissible source when no standard canvas fits', async () => {
    const width = 1537, height = 1;
    const photo = { id: 'source', name: 'wide', role: 'source' as const, width, height, rgbaBase64: Buffer.from(new Uint8Array(width * height * 4).fill(13)).toString('base64') };
    const response = outputPng(1552, 1024, [22, 33, 44, 55], width, height);
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: [{ b64_json: Buffer.from(response).toString('base64') }] }), { status: 200 }));
    const result = await provider(fetcher, true).imageEdit({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: 'Improve contrast.', source: photo, mask: null, maxCostMicros: 250_000 }, signal);
    expect((fetcher.mock.calls[0]?.[1]?.body as FormData).get('size')).toBe('1552x1024');
    expect(Array.from(decodeGeneralImagePixels(result.pixels)!.slice(0, 4))).toEqual([15, 17, 20, 13]);
  });

  it('inverts local mask direction and restores every protected local pixel exactly', async () => {
    const original = Uint8Array.from([10, 20, 30, 40, 50, 60, 70, 80]);
    const maskedSource = { id: 'source', name: 'source', role: 'source' as const, width: 2, height: 1, rgbaBase64: Buffer.from(original).toString('base64') };
    const mask = { id: 'mask', name: 'mask', role: 'mask' as const, width: 2, height: 1, rgbaBase64: Buffer.from([0, 0, 0, 255, 0, 0, 0, 0]).toString('base64') };
    const output = outputPng(1024, 1024, [90, 80, 70, 60], 2, 1);
    const outputBytes = await decodePngPixels(output);
    outputBytes.data.set([9, 8, 7, 6], (511 * 1024 + 512) * 4);
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: [{ b64_json: Buffer.from(encodeRgba8Png(outputBytes)).toString('base64') }] }), { status: 200 }));
    const serviceRequest: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: 'Repair a small mark.', source: maskedSource, mask, maxCostMicros: 250_000 };
    const edited = await provider(fetcher, true).imageEdit(serviceRequest, signal);
    expect(decodeGeneralImagePixels(edited.pixels)).toEqual(Uint8Array.from([16, 24, 33, 40, 50, 60, 70, 80]));
    const form = fetcher.mock.calls[0]?.[1]?.body as FormData;
    const uploadedMask = await (form.get('mask') as File).arrayBuffer();
    const decodedMask = await decodePngPixels(new Uint8Array(uploadedMask));
    const maskOffset = (511 * 1024 + 511) * 4;
    expect(decodedMask.data[3]).toBe(255);
    expect(decodedMask.data[maskOffset + 3]).toBe(0);
    expect(decodedMask.data[maskOffset + 7]).toBe(255);
  });

  it('uses a high-quality PNG focus-window crop for small masked regions and restores strictly inside the mask', async () => {
    const w = 1000, h = 1000;
    const photoBytes = new Uint8Array(w * h * 4);
    const maskBytes = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      photoBytes.set([80 + (x % 40), 90 + (y % 40), 110, x === 660 ? 180 : 255], o);
      if (x >= 620 && x < 730 && y >= 120 && y < 230) maskBytes[o + 3] = 255;
    }
    const photo = { id: 'source', name: 'locker', role: 'source' as const, width: w, height: h, rgbaBase64: Buffer.from(photoBytes).toString('base64') };
    const badgeMask = { id: 'mask', name: 'badge', role: 'mask' as const, width: w, height: h, rgbaBase64: Buffer.from(maskBytes).toString('base64') };
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const form = init?.body as FormData;
      const target = (form.getAll('image[]')[0] as File);
      const mask = (form.get('mask') as File);
      const reply = await decodePngPixels(new Uint8Array(await target.arrayBuffer()));
      const guide = await decodePngPixels(new Uint8Array(await mask.arrayBuffer()));
      for (let i = 0; i < reply.data.length; i += 4) {
        reply.data[i + 3] = 255;
        if (guide.data[i + 3] === 0) reply.data.set([150, 160, 170], i);
      }
      const replyPng = encodeRgba8Png(reply);
      return Response.json({ data: [{ b64_json: Buffer.from(replyPng).toString('base64') }] });
    });
    const edited = await provider(fetcher, true).imageEdit({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-focus', intentEpoch: 0, prompt: 'Remove the badge.',
      source: photo, mask: badgeMask, maxCostMicros: 250_000,
    }, signal);
    const form = fetcher.mock.calls[0]?.[1]?.body as FormData;
    expect(form.get('quality')).toBe('high');
    expect(form.get('size')).toBe('1024x1024');
    expect(form.get('output_format')).toBe('png');
    expect(form.get('background')).toBe('opaque');
    expect(String(form.get('prompt'))).toContain('magnified crop of a larger photo');
    expect(edited.measurements.frameMappingVersion).toBe(2);
    expect(edited.measurements.sourceToCarrierScaleX).toBeGreaterThan(3.5);
    const out = decodeGeneralImagePixels(edited.pixels)!;
    // Pixels outside the mask stay verbatim source; inside center moves to [150, 160, 170]; alpha preserved everywhere.
    for (let y = 0; y < h; y += 7) for (let x = 0; x < w; x += 7) {
      const o = (y * w + x) * 4;
      expect(out[o + 3]).toBe(photoBytes[o + 3]);
      if (maskBytes[o + 3] === 0) expect(Array.from(out.subarray(o, o + 4))).toEqual(Array.from(photoBytes.subarray(o, o + 4)));
    }
    const center = (175 * w + 675) * 4;
    // Screened-Poisson seam blending attenuates the 50-level removal boundary jump by ~1 sRGB at the 55 px center.
    expect(edited.measurements.seamBlendDrivenSamples).toBeGreaterThan(0);
    for (const [channel, target] of [150, 160, 170].entries()) {
      expect(Math.abs(out[center + channel]! - target)).toBeLessThanOrEqual(2);
    }
  }, 15000);

  it('refuses approvedReference fail-closed on OpenAI image edit before sending any bytes', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const refAsset = { id: 'ref-1', name: 'Ref', role: 'reference' as const, width: 1, height: 1, rgbaBase64: source.rgbaBase64 };
    await expect(provider(fetcher, true).imageEdit({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: 'Edit.',
      source, mask: null, maxCostMicros: 250_000,
      approvedReference: { asset: refAsset, purpose: 'Match finish.', disclosed: true },
    }, signal)).rejects.toMatchObject({ kind: 'input', dispatch: 'notSent' });
    await expect(provider(fetcher, true).imageEdit({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: 'Edit.',
      source, mask: null, maxCostMicros: 250_000,
      approvedReferences: [{ asset: refAsset, purpose: 'Match finish.', disclosed: true }],
    }, signal)).rejects.toMatchObject({ kind: 'input', dispatch: 'notSent' });
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('closed representative selection', () => {
  function selectionRequest() {
    const width = 1152, height = 320;
    return { selectionId: 'selection-1', routingPolicyId: policy.policyId, model: policy.routine.model, modelCeilingMicros: policy.routine.maxCostMicrosPerCall, goal: 'Recolor truck', visualRequirements: [], method: { name: 'Recolor', purpose: 'Paint change', appliesWhen: 'Truck visible', excludes: '', parameters: [] }, sheet: { dataUrl: `data:image/png;base64,${Buffer.from(encodeRgba8Png({ width, height, data: new Uint8Array(width * height * 4) })).toString('base64')}`, width, height, cells: [0, 1].map(index => ({ index, x: index * 384, y: 0, width: 384, height: 320 })) } };
  }
  const payload = (decision: unknown) => ({ model: policy.routine.model, status: 'completed', service_tier: 'default', usage: { input_tokens: 100, output_tokens: 20 }, output_text: JSON.stringify(decision) });

  it('uses one dedicated schema and returns the full fixed routine reservation without planner proposals', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(payload({ kind: 'chosen', chosenIndex: 1, reason: 'Clear view', groups: [], hints: [] }))));
    const backend = provider(fetcher);
    const result = await backend.selectRepresentative!(selectionRequest(), signal);
    expect(result.decision?.chosenIndex).toBe(1);
    expect(result.receipt).toMatchObject({ taskId: 'selection-1', intentEpoch: 0, route: 'routine', reservedMicros: policy.routine.maxCostMicrosPerCall });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
    expect(body.text.format.name).toBe('general_image_cohort_selection');
    expect(body.input[0].content.filter((part: { type: string }) => part.type === 'input_image')).toHaveLength(1);
    expect(body.tools).toBeUndefined();
    expect(fetcher.mock.calls[0]?.[1]?.redirect).toBe('error');
  });

  it('permits conclusive schema fallback only with settled usage and never retries', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(payload({ kind: 'chosen', chosenIndex: 12, reason: 'Invalid index' }))));
    const backend = provider(fetcher);
    expect((await backend.selectRepresentative!(selectionRequest(), signal)).decision).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
    const invalid = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ ...payload({}), usage: null })));
    await expect(provider(invalid).selectRepresentative!(selectionRequest(), signal)).rejects.toThrow();
    expect(invalid).toHaveBeenCalledTimes(1);
  });

  it('blocks tool-bearing output despite the output_text shortcut and valid settled accounting', async () => {
    for (const decision of [{ kind: 'chosen', chosenIndex: 1, reason: 'Clear view' }, { invalid: true }]) {
      const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ ...payload(decision), output: [{ type: 'function_call', id: 'call-1', call_id: 'call-1', name: 'execute', arguments: '{}' }] })));
      await expect(provider(fetcher).selectRepresentative!(selectionRequest(), signal)).rejects.toMatchObject({ reason: 'provider-refused', receipt: { reservedMicros: policy.routine.maxCostMicrosPerCall } });
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });

  it('accepts bounded assistant text alongside separate inert reasoning', async () => {
    const decision = { kind: 'chosen', chosenIndex: 1, reason: 'Clear view' };
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ ...payload(decision), output: [{ type: 'reasoning', id: 'reason-1', summary: [{ type: 'summary_text', text: 'Compare visible views' }] }, { type: 'message', id: 'message-1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: JSON.stringify(decision), annotations: [] }] }] })));
    expect((await provider(fetcher).selectRepresentative!(selectionRequest(), signal)).decision?.chosenIndex).toBe(1);
  });

  it('refuses changed policy and cancellation before generation', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const backend = provider(fetcher);
    await expect(backend.selectRepresentative!({ ...selectionRequest(), modelCeilingMicros: 1 }, signal)).rejects.toThrow();
    const controller = new AbortController(); controller.abort();
    await expect(backend.selectRepresentative!(selectionRequest(), controller.signal)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('prompt cache key', () => {
  it('names one key per task, role and route and stays off the wire until a runner probe enables it', async () => {
    const key = generalImagePromptCacheKey('critic', 'expert-critic', 'task-1');
    expect(key).toBe(`gi-critic-expert-critic-${createHash('sha256').update('task-1').digest('hex').slice(0, 16)}`);
    expect(generalImagePromptCacheKey('critic', 'expert-critic', 'task-2')).not.toBe(key);
    expect(generalImagePromptCacheField('critic', 'expert-critic', 'task-1', true)).toEqual({ prompt_cache_key: key });
    expect(GENERAL_IMAGE_PROMPT_CACHE_KEY_ENABLED).toBe(false);
    const bodies: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async () => proposalResponse({ kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }));
    const backend = createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: 'test-key' }, workerId: 'worker-1', model: 'gpt-6-luna', imageService: null, fetcher: async (url, init) => {
      if (String(url).endsWith('/v1/models')) return new Response(JSON.stringify({ data: [{ id: 'gpt-6-luna' }, { id: 'gpt-6.1-terra' }, { id: 'gpt-6.1-sol' }] }));
      bodies.push(String(init?.body));
      if (String(url).endsWith('/input_tokens')) return new Response(JSON.stringify({ input_tokens: 100 }));
      return fetcher(url, init);
    } });
    await backend.propose(request, signal);
    expect(bodies).toHaveLength(2);
    for (const body of bodies) expect(JSON.parse(body)).not.toHaveProperty('prompt_cache_key');
  });
});


it('requests three native image edits in one provider call and returns all three bounded outputs', async () => {
  const images = [20, 50, 80].map(red => ({ b64_json: Buffer.from(outputPng(1024, 1024, [red, 30, 40, 255])).toString('base64') }));
  const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: images }), { status: 200 }));
  const serviceRequest: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: 'Warm the photo.', source, mask: null, maxCostMicros: 250_000 };
  const results = await provider(fetcher, true).imageEditMany!(serviceRequest, 3, signal);
  expect(fetcher).toHaveBeenCalledOnce();
  expect((fetcher.mock.calls[0]![1]!.body as FormData).get('n')).toBe('3');
  expect(results).toHaveLength(3);
  expect(new Set(results.map(result => result.pixels.rgbaBase64)).size).toBe(3);
  expect(results.every(result => result.chargedMicros > 0 && result.chargedMicros < 250_000 && result.reservedMicros === 250_000 && result.costStatus === 'upper-bound')).toBe(true);
});


describe('provider source frame', () => {
  const w = 128, h = 96, geometry = { width: 144, height: 112, x: 8, y: 8 };
  function opaque(width: number, height: number): Uint8Array {
    const bytes = new Uint8Array(width * height * 4);
    for (let at = 0; at < bytes.length; at += 4) bytes.set([30, 80, 45, 255], at);
    return bytes;
  }
  it('crops transport padding exactly, even when the padding is transparent', () => {
    const source = opaque(w, h), candidate = new Uint8Array(geometry.width * geometry.height * 4);
    for (let y = 0; y < h; y++) candidate.set(source.subarray(y * w * 4, (y + 1) * w * 4), ((y + 8) * geometry.width + 8) * 4);
    expect(cropAndRestore(candidate, source, null, w, h, geometry)).toEqual(source);
  });
  it('refuses transparent missing coverage instead of concealing it by restoring source alpha', () => {
    const source = opaque(w, h), candidate = opaque(geometry.width, geometry.height);
    candidate[((8 * geometry.width) + 8) * 4 + 3] = 0;
    expect(() => cropAndRestore(candidate, source, null, w, h, geometry)).toThrow('transparent gaps');
  });
  it('refuses opaque letterbox bars inserted inside the source frame', () => {
    const source = opaque(w, h), candidate = opaque(geometry.width, geometry.height);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (y < 4 || y >= h - 4) candidate.set([0, 0, 0, 255], ((y + 8) * geometry.width + x + 8) * 4);
    }
    expect(() => cropAndRestore(candidate, source, null, w, h, geometry)).toThrow('letterboxing');
  });
  it('allows a plain replacement backdrop surrounding an object silhouette', () => {
    const source = opaque(w, h), candidate = new Uint8Array(geometry.width * geometry.height * 4);
    for (let at = 3; at < candidate.length; at += 4) candidate[at] = 255;
    for (let y = 20; y < 76; y++) for (let x = 48; x < 80; x++) candidate.set([30, 80, 45, 255], ((y + 8) * geometry.width + x + 8) * 4);
    expect(() => cropAndRestore(candidate, source, null, w, h, geometry)).not.toThrow();
  });
  it('refuses a baked opaque checkerboard on each of the four source edges', () => {
    const source = opaque(w, h);
    for (const edge of ['top', 'bottom', 'left', 'right']) {
      const candidate = opaque(geometry.width, geometry.height);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (!(edge === 'top' && y < 8 || edge === 'bottom' && y >= h - 8 || edge === 'left' && x < 8 || edge === 'right' && x >= w - 8)) continue;
        const gray = ((x >> 3) + (y >> 3)) & 1 ? 192 : 224;
        candidate.set([gray, gray, gray, 255], ((y + 8) * geometry.width + x + 8) * 4);
      }
      expect(() => cropAndRestore(candidate, source, null, w, h, geometry)).toThrow('checkerboard border');
    }
  });
  it('allows unchanged neutral two-tone source borders (e.g. metal seams/vents) without false checkerboard rejection', () => {
    const source = opaque(w, h);
    const candidate = opaque(geometry.width, geometry.height);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (y >= 8) continue;
      const gray = ((x >> 3) + (y >> 3)) & 1 ? 192 : 224;
      source.set([gray, gray, gray, 255], (y * w + x) * 4);
      candidate.set([gray, gray, gray, 255], ((y + 8) * geometry.width + x + 8) * 4);
    }
    expect(() => cropAndRestore(candidate, source, null, w, h, geometry)).not.toThrow();
  });
});
