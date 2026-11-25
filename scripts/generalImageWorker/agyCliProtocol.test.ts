import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import type { GeneralImageRegionReference } from '@/lib/automation/generalImage/regionTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageModelContract } from './modelContract';
import { bindGeneralImagePythonToolContext, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from './pythonToolContext';
import {
  AGY_ACP_ID_INITIALIZE,
  AGY_ACP_ID_PROMPT,
  AGY_ACP_ID_SESSION_NEW,
  AGY_ACP_ID_SET_EFFORT,
  AGY_ACP_ID_SET_MODEL,
  admitAgyStream,
  agyCliModelUsage,
  countSupersededAgySessionImages,
  extractAgyJsonText,
  initialAgySessionPromptState,
  projectAgyRequest,
  projectAgySessionContinuation,
} from './agyCliProtocol';

const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL,
  taskId: 'task-1',
  intentEpoch: 0,
  role: 'planner',
  routingPolicyId: 'a'.repeat(64),
  routing: { route: 'routine', reason: 'routine' },
  maxModelCostMicros: 210_000,
  planAllowed: true,
  goal: 'Recolor the chair',
  assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }],
  journal: [],
  previews: [],
  feedback: '',
  shareEvidence: false,
  remainingInspections: 4,
  observations: [],
  userDirections: [],
  previousProgram: null,
  remainingExperiments: 8,
  imageServicesAllowed: false,
  maxImageCostMicros: 0,
  requirements: [{ id: 'req-1', text: 'Recolor the chair.', status: 'open' }],
  step: 1,
};

const answer = JSON.stringify({
  proposal: { kind: 'finish', outcome: 'partial', summary: 'Need more evidence.', unmet: ['chair detail'] },
});

function acpFrames(
  chunks: readonly string[] = [answer],
  usage: Record<string, number> | null = { inputTokens: 2000, outputTokens: 50, cachedReadTokens: 1000, cachedWriteTokens: 0, thoughtTokens: 12, totalTokens: 3050 },
  extra: readonly Record<string, unknown>[] = [],
): Record<string, unknown>[] {
  return [
    { jsonrpc: '2.0', id: AGY_ACP_ID_INITIALIZE, result: { protocolVersion: 1 } },
    { jsonrpc: '2.0', id: AGY_ACP_ID_SESSION_NEW, result: { sessionId: 'sess-1' } },
    { jsonrpc: '2.0', id: AGY_ACP_ID_SET_MODEL, result: {} },
    { jsonrpc: '2.0', id: AGY_ACP_ID_SET_EFFORT, result: { configOptions: [] } },
    ...extra,
    ...chunks.map(text => ({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { sessionId: 'sess-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } },
    })),
    {
      jsonrpc: '2.0',
      id: AGY_ACP_ID_PROMPT,
      result: { stopReason: 'end_turn', ...(usage === null ? {} : { usage }) },
    },
  ];
}

const admit = (frames: readonly Record<string, unknown>[]) =>
  admitAgyStream(Buffer.from(frames.map(frame => JSON.stringify(frame)).join('\n') + '\n'), request);

describe('Agy ACP protocol projection and admission', () => {
  it('embeds the exact shared schema, no-tool rules, and ordered inline base64 image blocks', () => {
    const previews = [
      { assetId: 'source', role: 'source' as const, width: 1, height: 1, dataUrl: 'data:image/png;base64,YWJj' },
      { assetId: 'cand-1', role: 'candidate' as const, width: 1, height: 1, dataUrl: 'data:image/jpeg;base64,ZGVm' },
    ];
    const sharedReq = { ...request, shareEvidence: true, previews };
    const projected = projectAgyRequest(sharedReq);
    expect(projected.schemaText).toBe(JSON.stringify(prepareGeneralImageModelContract(sharedReq).schema));
    expect(projected.systemAppend).toContain('Do NOT call any tool');
    expect(projected.imageCount).toBe(2);
    const images = projected.promptBlocks.filter(block => block.type === 'image');
    expect(images).toEqual([
      { type: 'image', mimeType: 'image/png', data: 'YWJj' },
      { type: 'image', mimeType: 'image/jpeg', data: 'ZGVm' },
    ]);
    expect(() => projectAgyRequest({ ...request, shareEvidence: true, previews: [{ ...previews[0]!, dataUrl: 'data:image/gif;base64,YWJj' }] })).toThrow();
    expect(projectAgyRequest({ ...request, shareEvidence: true, previews: Array.from({ length: 17 }, () => previews[0]!) }).imageCount).toBe(17);
    expect(() => projectAgyRequest({ ...request, shareEvidence: true, previews: Array.from({ length: 18 }, () => previews[0]!) })).toThrow(
      expect.objectContaining({ reason: 'invalid-proposal', detail: 'agy-cli:image-count-limit' }),
    );
  });

  it('orders stable metadata and source preview before turn metadata and appends schemaLead last for prompt-cache stability', () => {
    const sourcePreview = { assetId: 'source', role: 'source' as const, width: 1, height: 1, dataUrl: 'data:image/png;base64,YWJj' };
    const turn1 = projectAgyRequest({ ...request, shareEvidence: true, planAllowed: true, previews: [sourcePreview] });
    const turn2 = projectAgyRequest({
      ...request,
      shareEvidence: true,
      planAllowed: false,
      step: 2,
      feedback: 'Refine edges.',
      previews: [sourcePreview, { assetId: 'cand-1', role: 'candidate' as const, width: 1, height: 1, dataUrl: 'data:image/png;base64,ZGVm' }],
    });
    expect(turn1.schemaText).not.toBe(turn2.schemaText);
    // Leading blocks [0..2] (stable metadata, source preview metadata, source preview image) stay byte-identical even when the schema changes.
    expect(turn2.promptBlocks.slice(0, 3)).toEqual(turn1.promptBlocks.slice(0, 3));
    const lastBlock = turn1.promptBlocks.at(-1);
    expect(lastBlock?.type).toBe('text');
    expect((lastBlock as { text: string }).text).toContain(turn1.schemaText);
  });

  it('refuses oversized requests before spawn with request-too-large', () => {
    expect(() => projectAgyRequest({ ...request, feedback: 'f'.repeat(13 * 1024 * 1024) })).toThrow(
      expect.objectContaining({ reason: 'provider-refused', refusalCause: 'request-too-large' }),
    );
  });

  it('admits multi-chunk raw JSON and fenced JSON proposals with $0 subscription usage', () => {
    const split = [answer.slice(0, 20), answer.slice(20)];
    const rawResult = admit(acpFrames(split));
    expect(rawResult).toMatchObject({
      proposal: { kind: 'finish', outcome: 'partial' },
      error: null,
      diagnostic: { admission: 'accepted', messageChunks: 2, toolCalls: 0, permissionRequests: 0, thoughtTokens: 12 },
      usage: { inputTokens: 3000, outputTokens: 50, cachedInputTokens: 1000, cacheWriteTokens: 0, estimatedCostMicros: 0 },
    });

    const fenced = admit(acpFrames(['```json\n', answer, '\n```']));
    expect(fenced).toMatchObject({ proposal: { kind: 'finish' }, error: null, diagnostic: { admission: 'accepted' } });

    // Tolerant single-fenced-JSON parser accepts brief preamble/postamble while refusing multi-block or competing-object ambiguity.
    const withPreamble = admit(acpFrames(['Here is the JSON proposal:\n```json\n', answer, '\n```\n']));
    expect(withPreamble).toMatchObject({ proposal: { kind: 'finish' }, error: null, diagnostic: { admission: 'accepted' } });
    expect(extractAgyJsonText('Sure:\n```json\n{"ok":true}\n```\nDone.')).toBe('{"ok":true}');
    expect(extractAgyJsonText('```JSON\n{"ok":true}\n```')).toBe('{"ok":true}');
    expect(extractAgyJsonText('```json\n{"a":1}\n```\n```json\n{"b":2}\n```')).toBeNull();
    expect(extractAgyJsonText('{"a":1}\n```json\n{"b":2}\n```')).toBeNull();
    expect(extractAgyJsonText('```json\n{"a":1}')).toBeNull();
    expect(extractAgyJsonText('```python\n{"a":1}\n```')).toBeNull();
    expect(extractAgyJsonText('plain prose without json')).toBeNull();
  });

  it('records real additive and inclusive ACP token usage counts without refusing long subscription turns', () => {
    // Additive: fresh 2000 + cachedRead 1000 + output 50 === total 3050 -> inputTokens 3000.
    expect(agyCliModelUsage({ inputTokens: 2000, outputTokens: 50, cachedReadTokens: 1000, cachedWriteTokens: 0, totalTokens: 3050 })).toEqual({
      inputTokens: 3000, outputTokens: 50, cachedInputTokens: 1000, cacheWriteTokens: 0, estimatedCostMicros: 0,
    });
    // Inclusive: inputTokens 3000 already includes cachedRead 1000 because totalTokens === 3000 + 50.
    expect(agyCliModelUsage({ inputTokens: 3000, outputTokens: 50, cachedReadTokens: 1000, cachedWriteTokens: 0, totalTokens: 3050 })).toEqual({
      inputTokens: 3000, outputTokens: 50, cachedInputTokens: 1000, cacheWriteTokens: 0, estimatedCostMicros: 0,
    });
    // High-thinking and long Carbon repair turns record real outputTokens and large inputTokens instead of collapsing to null.
    expect(agyCliModelUsage({ inputTokens: 12_000, outputTokens: 10_500, thoughtTokens: 9_900, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 22_500 })).toEqual({
      inputTokens: 12_000, outputTokens: 10_500, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 0,
    });
    expect(agyCliModelUsage({ inputTokens: 64_001, outputTokens: 10 })).toEqual({
      inputTokens: 64_001, outputTokens: 10, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 0,
    });
    expect(agyCliModelUsage({ inputTokens: 100, outputTokens: 8193 })).toEqual({
      inputTokens: 100, outputTokens: 8193, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 0,
    });
    // Observed long Carbon repair turn sizes: >64k input and >8192 output (with and without thoughtTokens), plus >1M context.
    expect(agyCliModelUsage({ inputTokens: 52_000, cachedReadTokens: 48_000, cachedWriteTokens: 0, outputTokens: 18_400, thoughtTokens: 14_200, totalTokens: 118_400 })).toEqual({
      inputTokens: 100_000, outputTokens: 18_400, cachedInputTokens: 48_000, cacheWriteTokens: 0, estimatedCostMicros: 0,
    });
    expect(agyCliModelUsage({ inputTokens: 1_200_000, outputTokens: 72_000 })).toEqual({
      inputTokens: 1_200_000, outputTokens: 72_000, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 0,
    });
    // Malformed, negative, or non-integer usage still fails closed.
    expect(agyCliModelUsage({ inputTokens: -1, outputTokens: 10 })).toBeNull();
    expect(agyCliModelUsage({ inputTokens: 100, outputTokens: 1.5 })).toBeNull();
    expect(agyCliModelUsage({ inputTokens: 100 })).toBeNull();
  });

  it('admits long completed Carbon turns above the metered 64k/8k caps without usage-missing refusal', () => {
    const longInputTurn = admit(acpFrames([answer], {
      inputTokens: 42_000,
      cachedReadTokens: 36_500,
      cachedWriteTokens: 0,
      outputTokens: 16_250,
      thoughtTokens: 11_800,
      totalTokens: 94_750,
    }));
    expect(longInputTurn).toMatchObject({
      proposal: { kind: 'finish', outcome: 'partial' },
      error: null,
      diagnostic: { admission: 'accepted', thoughtTokens: 11_800 },
      usage: { inputTokens: 78_500, outputTokens: 16_250, cachedInputTokens: 36_500, cacheWriteTokens: 0, estimatedCostMicros: 0 },
    });

    const longVisibleOutputTurn = admit(acpFrames([answer], {
      inputTokens: 185_000,
      cachedReadTokens: 0,
      cachedWriteTokens: 0,
      outputTokens: 28_500,
      totalTokens: 213_500,
    }));
    expect(longVisibleOutputTurn).toMatchObject({
      proposal: { kind: 'finish', outcome: 'partial' },
      error: null,
      diagnostic: { admission: 'accepted' },
      usage: { inputTokens: 185_000, outputTokens: 28_500, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 0 },
    });
  });

  it('refuses any turn that attempted a tool call or triggered a permission request', () => {
    const withTool = admit(acpFrames([answer], null, [
      { jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-1', update: { sessionUpdate: 'tool_call', name: 'run_command' } } },
    ]));
    expect(withTool.diagnostic).toMatchObject({ admission: 'tool-refused', toolCalls: 1 });
    expect(withTool.proposal).toBeNull();

    const withPerm = admit(acpFrames([answer], null, [
      { jsonrpc: '2.0', id: 'p1', method: 'session/request_permission', params: { sessionId: 'sess-1', options: [{ optionId: 'deny', kind: 'reject_once' }] } },
    ]));
    expect(withPerm.diagnostic).toMatchObject({ admission: 'tool-refused', permissionRequests: 1 });
    expect(withPerm.proposal).toBeNull();
  });

  it('refuses invalid UTF-8, malformed streams, protocol errors, incomplete stops, bad JSON, missing usage, and invalid proposals', () => {
    expect(admitAgyStream(Uint8Array.of(255), request).diagnostic.admission).toBe('invalid-utf8');
    expect(admitAgyStream(Buffer.from('{bad'), request).diagnostic.admission).toBe('stream-invalid');
    expect(admit(acpFrames([answer]).slice(0, -1)).diagnostic.admission).toBe('stream-invalid');

    const withError = acpFrames([answer]);
    withError[2] = { jsonrpc: '2.0', id: AGY_ACP_ID_SET_MODEL, error: { code: -32602, message: 'unknown model' } };
    expect(admit(withError).diagnostic.admission).toBe('turn-failed');

    const maxTokens = acpFrames([answer]);
    (maxTokens.at(-1)!.result as Record<string, unknown>).stopReason = 'max_tokens';
    expect(admit(maxTokens)).toMatchObject({ diagnostic: { admission: 'output-incomplete' }, error: { reason: 'output-incomplete' } });

    expect(admit(acpFrames(['not json'])).diagnostic.admission).toBe('binding-refused');
    expect(admit(acpFrames([answer], null)).diagnostic.admission).toBe('usage-missing');

    const badProposal = JSON.stringify({ proposal: { kind: 'finish', outcome: 'partial', summary: '', unmet: [] } });
    expect(admit(acpFrames([badProposal]))).toMatchObject({
      diagnostic: { admission: 'proposal-refused' },
      error: { reason: 'invalid-proposal' },
    });
  });

  it('replays redacted real agy 1.5.13 ACP transcripts for accepted, high-thinking, tool-refused, and quota-exceeded turns', () => {
    const readFixture = (name: string) => readFileSync(new URL(`./__fixtures__/agy-cli/${name}.jsonl`, import.meta.url));

    const accepted = admitAgyStream(readFixture('accepted-text'), request);
    expect(accepted).toMatchObject({
      proposal: { kind: 'finish', outcome: 'partial', summary: 'Need more evidence.', unmet: ['chair detail'] },
      error: null,
      diagnostic: { admission: 'accepted', toolCalls: 0, permissionRequests: 0, thoughtTokens: 50 },
      usage: { inputTokens: 9749, outputTokens: 75, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 0 },
    });

    const highThinking = admitAgyStream(readFixture('high-thinking-accepted'), request);
    expect(highThinking).toMatchObject({
      proposal: { kind: 'finish', outcome: 'partial' },
      error: null,
      diagnostic: { admission: 'accepted', thoughtChunks: 1, thoughtTokens: 9900 },
      usage: { inputTokens: 17462, outputTokens: 10500, cachedInputTokens: 7713, cacheWriteTokens: 0, estimatedCostMicros: 0 },
    });

    const toolRefused = admitAgyStream(readFixture('tool-refused'), request, 64_000, 8192, {
      initializeId: 1,
      sessionNewId: 7,
      setModelId: 8,
      setEffortId: 9,
      promptId: 10,
    });
    expect(toolRefused).toMatchObject({
      proposal: null,
      diagnostic: { admission: 'tool-refused', toolCalls: 2 },
      error: { reason: 'provider-refused', detail: 'agy-cli:tool-refused' },
    });

    const quotaExceeded = admitAgyStream(readFixture('quota-exceeded'), request);
    expect(quotaExceeded).toMatchObject({
      proposal: null,
      diagnostic: { admission: 'turn-failed' },
      error: { reason: 'provider-refused', detail: 'agy-cli:turn-failed' },
    });

    const warmBindingRefused = admitAgyStream(readFixture('warm-binding-refused'), request, 1_048_576, 65_536, {
      initializeId: 1,
      sessionNewId: 2,
      setModelId: 3,
      setEffortId: null,
      promptId: 7,
    });
    expect(warmBindingRefused).toMatchObject({
      proposal: null,
      diagnostic: { admission: 'binding-refused', toolCalls: 0, permissionRequests: 0 },
      error: { reason: 'invalid-json', detail: 'agy-cli:binding-refused' },
      usage: { inputTokens: 47_447, outputTokens: 22, cachedInputTokens: 42_583, cacheWriteTokens: 0, estimatedCostMicros: 0 },
    });
  });

  it('pins byte-identical leading prefix across multi-turn planner and critic sequences of one task', () => {
    const sourcePreview = { assetId: 'source', role: 'source' as const, width: 100, height: 100, dataUrl: 'data:image/png;base64,c291cmNl' };
    const candidatePreview = { assetId: 'cand-1', role: 'candidate' as const, width: 100, height: 100, dataUrl: 'data:image/png;base64,Y2FuZDE=' };
    const regionOverlay = { assetId: 'reg-1-overlay', role: 'region' as const, width: 100, height: 100, dataUrl: 'data:image/png;base64,cmVnMQ==' };
    const toolkit = qualifiedGeneralImagePythonTools({ imageId: `sha256:${'e'.repeat(64)}`, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION });
    const region: GeneralImageRegionReference = {
      id: 'reg-1', taskId: 'task-1', intentEpoch: 0, sourceAssetId: 'source', sourceSha256: 'a'.repeat(64), maskSha256: 'b'.repeat(64),
      width: 100, height: 100, version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 0.4, parentIds: [],
      overlayPreviewId: 'reg-1-overlay', provenance: 'derived', modelId: 'derived', checkpointSha256: null, score: null, scoreKind: null,
    };

    const makePlanner = (overrides: Partial<GeneralImageModelRequest> & Record<string, unknown>): GeneralImageModelRequest => {
      const req = {
        ...request,
        assets: [{ id: 'source', name: 'source', role: 'source' as const, width: 100, height: 100 }],
        shareEvidence: true,
        previews: [sourcePreview],
        ...overrides,
      } as GeneralImageModelRequest;
      bindGeneralImagePythonToolContext(req, toolkit, () => true);
      return req;
    };

    const p1 = projectAgyRequest(makePlanner({
      step: 1, planAllowed: true, planRequired: true, remainingExperiments: 8, remainingModelCalls: 24,
      remainingTaskMs: 600_000, cycleEstimateMs: 120_000,
      requirements: [{ id: 'req-0', text: 'Recolor the chair.', status: 'open' }],
    }));
    const p2 = projectAgyRequest(makePlanner({
      step: 2, planAllowed: false, planRequired: false, remainingExperiments: 8, remainingModelCalls: 23,
      remainingTaskMs: 540_000, cycleEstimateMs: 120_000,
      journal: [{ sequence: 1, stage: 'plan', summary: 'Planned recolor.' }],
      requirements: [{ id: 'req-1', text: 'Recolor the chair body.', status: 'open' }, { id: 'req-2', text: 'Keep legs untouched.', status: 'open' }],
    }));
    const p3 = projectAgyRequest(makePlanner({
      step: 4, planAllowed: false, planRequired: false, remainingExperiments: 6, remainingModelCalls: 20,
      remainingTaskMs: 420_000, cycleEstimateMs: 120_000,
      regions: [region], previews: [sourcePreview, regionOverlay], feedback: 'SAM region created.',
      requirements: [{ id: 'req-1', text: 'Recolor the chair body.', status: 'open' }, { id: 'req-2', text: 'Keep legs untouched.', status: 'open' }],
    }));
    const p4 = projectAgyRequest(makePlanner({
      step: 6, routing: { route: 'repair', reason: 'candidate-revision' }, planAllowed: false, planRequired: false,
      remainingExperiments: 4, remainingModelCalls: 16, remainingTaskMs: 180_000, cycleEstimateMs: 120_000,
      regions: [region], previews: [sourcePreview, regionOverlay, { ...candidatePreview, assetId: 'previous-candidate' }],
      feedback: 'Pale rim remains along the left edge.',
      requirements: [{ id: 'req-1', text: 'Recolor the chair body.', status: 'met' }, { id: 'req-2', text: 'Keep legs untouched.', status: 'open' }],
    }));

    for (const turn of [p2, p3, p4]) {
      expect(turn.systemAppend).toBe(p1.systemAppend);
      expect(turn.stableMetadata).toBe(p1.stableMetadata);
      expect(turn.promptBlocks.slice(0, 3)).toEqual(p1.promptBlocks.slice(0, 3));
    }
    // No per-turn value (budgets, timings, step, ledger, or mutable requirement statuses) leaks into stableMetadata.
    for (const forbidden of ['remainingTaskMs', 'remainingModelCalls', 'remainingExperiments', '"step":', '"journal":', '"feedback":', '"requirements":']) {
      expect(p1.stableMetadata).not.toContain(forbidden);
    }

    // Critic Turn 1 (overview) -> Turn 2 (after inspect with 100% crops and a new viewSetDigest) keeps prefix byte-identical.
    const makeQuality = (digest: string, withCrop: boolean): GeneralImageQualityReviewContext => ({
      version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,
      taskId: 'task-1',
      intentEpoch: 0,
      reviewUnitId: 'cand-1',
      sourceSha256: 'a'.repeat(64),
      candidateSha256: 'c'.repeat(64),
      sourceWidth: 100,
      sourceHeight: 100,
      detailAvailability: 'available',
      viewSetDigest: digest,
      views: [
        { viewId: 'quality-view-0', previewIndex: 0, assetId: 'source', role: 'source', kind: 'individual-full', width: 100, height: 100, sourceRect: { x: 0, y: 0, width: 100, height: 100 }, scale: 'native', previewSha256: 'd'.repeat(64) },
        { viewId: 'quality-view-1', previewIndex: 1, assetId: 'cand-1', role: 'candidate', kind: 'individual-full', width: 100, height: 100, sourceRect: { x: 0, y: 0, width: 100, height: 100 }, scale: 'native', previewSha256: 'e'.repeat(64) },
        ...(withCrop ? [
          { viewId: 'quality-view-2', previewIndex: 2, assetId: 'source', role: 'source' as const, kind: 'native-detail' as const, width: 20, height: 20, sourceRect: { x: 10, y: 10, width: 20, height: 20 }, scale: 'native' as const, previewSha256: 'f'.repeat(64) },
          { viewId: 'quality-view-3', previewIndex: 3, assetId: 'cand-1', role: 'candidate' as const, kind: 'native-detail' as const, width: 20, height: 20, sourceRect: { x: 10, y: 10, width: 20, height: 20 }, scale: 'native' as const, previewSha256: '0'.repeat(64) },
        ] : []),
      ],
    });
    const cropSrc = { assetId: 'source', role: 'source' as const, width: 20, height: 20, crop: { x: 10, y: 10, width: 20, height: 20, sourceWidth: 100, sourceHeight: 100 }, dataUrl: 'data:image/png;base64,Y3JvcHM=' };
    const cropCand = { assetId: 'cand-1', role: 'candidate' as const, width: 20, height: 20, crop: { x: 10, y: 10, width: 20, height: 20, sourceWidth: 100, sourceHeight: 100 }, dataUrl: 'data:image/png;base64,Y3JvcGM=' };
    const cBase: GeneralImageModelRequest = {
      ...request,
      role: 'critic',
      routing: { route: 'critic', reason: 'critic' },
      planAllowed: false,
      assets: [{ id: 'source', name: 'source', role: 'source', width: 100, height: 100 }],
      shareEvidence: true,
      previews: [sourcePreview, candidatePreview],
      qualityEvidence: makeQuality('1'.repeat(64), false),
      remainingInspections: 2,
      step: 3,
    };
    const c1 = projectAgyRequest(cBase);
    const c2 = projectAgyRequest({
      ...cBase,
      step: 4,
      remainingInspections: 1,
      previews: [sourcePreview, candidatePreview, cropSrc, cropCand],
      qualityEvidence: makeQuality('2'.repeat(64), true),
    });
    expect(c2.systemAppend).toBe(c1.systemAppend);
    expect(c2.stableMetadata).toBe(c1.stableMetadata);
    expect(c2.stableMetadata).not.toContain('1'.repeat(64));
    expect(c2.stableMetadata).not.toContain('2'.repeat(64));
    // Leading blocks [0..4] (stableMetadata + source meta/image + candidate meta/image) stay byte-identical on Turn 2.
    expect(c2.promptBlocks.slice(0, 5)).toEqual(c1.promptBlocks.slice(0, 5));
    expect(c2.turnMetadata).toContain('2'.repeat(64));
  });

  it('omits unchanged stable metadata, previews, guidance, and schema in warm-session continuation deltas and re-emits when changed', () => {
    const sourcePreview = { assetId: 'source', role: 'source' as const, width: 100, height: 100, dataUrl: 'data:image/png;base64,c291cmNl' };
    const candPreview = { assetId: 'previous-candidate', role: 'candidate' as const, width: 100, height: 100, dataUrl: 'data:image/png;base64,Y2FuZDE=' };
    const toolkit = qualifiedGeneralImagePythonTools({ imageId: `sha256:${'e'.repeat(64)}`, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION });
    const req1 = {
      ...request,
      assets: [{ id: 'source', name: 'source', role: 'source' as const, width: 100, height: 100 }],
      shareEvidence: true,
      planAllowed: false,
      previews: [sourcePreview],
      step: 2,
    };
    bindGeneralImagePythonToolContext(req1, toolkit, () => true);
    const turn1 = projectAgyRequest(req1);
    const state1 = initialAgySessionPromptState(turn1);

    const req2 = {
      ...req1,
      step: 3,
      feedback: 'Continue from previous candidate.',
      previews: [sourcePreview, candPreview],
    };
    bindGeneralImagePythonToolContext(req2, toolkit, () => true);
    const turn2 = projectAgyRequest(req2);
    const cont2 = projectAgySessionContinuation(turn2, state1);

    expect(cont2.omittedImages).toBe(1);
    const cont2Images = cont2.promptBlocks.filter(b => b.type === 'image');
    expect(cont2Images).toEqual([{ type: 'image', mimeType: 'image/png', data: 'Y2FuZDE=' }]);
    const cont2Text = cont2.promptBlocks.filter((b): b is { type: 'text'; text: string } => b.type === 'text').map(b => b.text).join('\n');
    expect(cont2Text).toContain('Task-stable metadata');
    expect(cont2Text).not.toContain('defringe_subject_edges');
    expect(cont2Text).toContain('exact same JSON Schema from the previous turn');
    expect(cont2Text).toContain('Allowed proposal shapes:');
    expect(cont2Text).toContain('- experiment:');
    expect(cont2Text).toContain('- finish:');
    expect(cont2Text).toContain('Continue from previous candidate.');
    const fullBytes = turn2.promptBlocks.reduce((sum, b) => sum + (b.type === 'text' ? b.text.length : b.data.length), 0);
    const deltaBytes = cont2.promptBlocks.reduce((sum, b) => sum + (b.type === 'text' ? b.text.length : b.data.length), 0);
    expect(deltaBytes).toBeLessThan(fullBytes * 0.1);

    // When the schema changes (e.g. planAllowed flips), schemaLead is sent in full again.
    const req3 = { ...req2, step: 4, planAllowed: true };
    bindGeneralImagePythonToolContext(req3, toolkit, () => true);
    const turn3 = projectAgyRequest(req3);
    const cont3 = projectAgySessionContinuation(turn3, cont2.nextState);
    expect(cont3.omittedImages).toBe(2);
    expect(cont3.promptBlocks.filter(b => b.type === 'image')).toEqual([]);
    const lastBlock3 = cont3.promptBlocks.at(-1);
    expect(lastBlock3?.type).toBe('text');
    expect((lastBlock3 as { text: string }).text).toContain(turn3.schemaText);
  });

  it('counts superseded images across planner session turns by image content digest', () => {
    const src = { assetId: 'source', role: 'source' as const, width: 10, height: 10, dataUrl: 'data:image/png;base64,c291cmNl' };
    const cand1 = { assetId: 'previous-candidate', role: 'candidate' as const, width: 10, height: 10, dataUrl: 'data:image/png;base64,Y2FuZDE=' };
    const cand2 = { assetId: 'previous-candidate', role: 'candidate' as const, width: 10, height: 10, dataUrl: 'data:image/png;base64,Y2FuZDI=' };
    const cand3 = { assetId: 'previous-candidate', role: 'candidate' as const, width: 10, height: 10, dataUrl: 'data:image/png;base64,Y2FuZDM=' };

    const t1 = projectAgyRequest({ ...request, shareEvidence: true, planAllowed: false, previews: [src], step: 1 });
    const s1 = initialAgySessionPromptState(t1);

    // Adding cand1 supersedes nothing.
    const t2 = projectAgyRequest({ ...request, shareEvidence: true, planAllowed: false, previews: [src, cand1], step: 2 });
    expect(countSupersededAgySessionImages(t2, s1)).toBe(0);
    const s2 = projectAgySessionContinuation(t2, s1).nextState;

    // Replacing cand1 with cand2 leaves 1 superseded image (cand1).
    const t3 = projectAgyRequest({ ...request, shareEvidence: true, planAllowed: false, previews: [src, cand2], step: 3 });
    expect(countSupersededAgySessionImages(t3, s2)).toBe(1);
    const s3 = projectAgySessionContinuation(t3, s2).nextState;

    // Replacing cand2 with cand3 leaves 2 superseded images (cand1 and cand2) in the session.
    const t4 = projectAgyRequest({ ...request, shareEvidence: true, planAllowed: false, previews: [src, cand3], step: 4 });
    expect(countSupersededAgySessionImages(t4, s3)).toBe(2);
  });

  it('parses recorded live agy 1.5.13 gemini-4-carbon-low warm-session cachedReadTokens usage accurately across cold and cached turns', () => {
    // Recorded usage from live agy 1.5.13 (gemini-4-carbon-low) warm-session probe:
    // Turn 1 (cold session/new): inputTokens 20006, cachedReadTokens 0, outputTokens 9, totalTokens 20015
    // Turn 2 (same ACP session): inputTokens 5199, cachedReadTokens 20007, outputTokens 9, totalTokens 25215
    const coldTurn = admit(acpFrames([answer], {
      inputTokens: 20_006,
      outputTokens: 9,
      cachedReadTokens: 0,
      cachedWriteTokens: 0,
      thoughtTokens: 0,
      totalTokens: 20_015,
    }));
    expect(coldTurn).toMatchObject({
      proposal: { kind: 'finish', outcome: 'partial' },
      error: null,
      diagnostic: { admission: 'accepted' },
      usage: { inputTokens: 20_006, outputTokens: 9, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 0 },
    });

    // Turn 2 replays handshake frames (ids 1, 2, 3) with a new prompt id (7) on the same warm sessionId.
    const warmFrames = [
      { jsonrpc: '2.0', id: 1, result: { protocolVersion: 1 } },
      { jsonrpc: '2.0', id: 2, result: { sessionId: 'sess-warm-1' } },
      { jsonrpc: '2.0', id: 3, result: {} },
      {
        jsonrpc: '2.0',
        method: 'session/update',
        params: { sessionId: 'sess-warm-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: answer } } },
      },
      {
        jsonrpc: '2.0',
        id: 7,
        result: {
          stopReason: 'end_turn',
          usage: { inputTokens: 5199, outputTokens: 9, cachedReadTokens: 20_007, cachedWriteTokens: 0, thoughtTokens: 0, totalTokens: 25_215 },
        },
      },
    ];
    const warmTurn = admitAgyStream(
      Buffer.from(warmFrames.map(f => JSON.stringify(f)).join('\n') + '\n'),
      request,
      1_048_576,
      65_536,
      { initializeId: 1, sessionNewId: 2, setModelId: 3, setEffortId: null, promptId: 7 },
    );
    expect(warmTurn).toMatchObject({
      proposal: { kind: 'finish', outcome: 'partial' },
      error: null,
      diagnostic: { admission: 'accepted', toolCalls: 0, permissionRequests: 0 },
      usage: { inputTokens: 25_206, outputTokens: 9, cachedInputTokens: 20_007, cacheWriteTokens: 0, estimatedCostMicros: 0 },
    });
    expect(warmTurn.usage!.cachedInputTokens / warmTurn.usage!.inputTokens).toBeGreaterThan(0.79);

    // Reused-session transcripts still fail closed on any tool call attempt.
    const warmWithTool = admitAgyStream(
      Buffer.from([
        ...warmFrames.slice(0, 3),
        { jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-warm-1', update: { sessionUpdate: 'tool_call', name: 'read_file' } } },
        ...warmFrames.slice(3),
      ].map(f => JSON.stringify(f)).join('\n') + '\n'),
      request,
      1_048_576,
      65_536,
      { initializeId: 1, sessionNewId: 2, setModelId: 3, setEffortId: null, promptId: 7 },
    );
    expect(warmWithTool).toMatchObject({ proposal: null, diagnostic: { admission: 'tool-refused', toolCalls: 1 } });
  });
});
