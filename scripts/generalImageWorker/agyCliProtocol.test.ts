import { Buffer } from 'node:buffer';
import { readFileSync, appendFileSync } from 'node:fs';
import { describe, expect, it, afterEach, vi, beforeEach } from 'vitest';
import {
  GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,
  type GeneralImageQualityReviewContext,
  type GeneralImageQualityView,
} from '@/lib/automation/generalImage/qualityEvidenceTypes';
import type { GeneralImageRegionReference } from '@/lib/automation/generalImage/regionTypes';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageModelRequest,
  type GeneralImageAsset,
} from '@/lib/automation/generalImage/types';
import { prepareGeneralImageModelContract, generalImageModelInputParts } from './modelContract';
import { bindGeneralImagePythonToolContext, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from './pythonToolContext';
import {
  AGY_ACP_ID_INITIALIZE,
  AGY_ACP_ID_PROMPT,
  AGY_ACP_ID_SESSION_NEW,
  AGY_ACP_ID_SET_EFFORT,
  AGY_ACP_ID_SET_MODEL,
  admitAgyStream,
  agyCliModelUsage,
  agyResetWaitMs,
  extractAgyJsonText,
  projectAgyRequest,
} from './agyCliProtocol';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import {
  admitClaudeStream,
  CLAUDE_CLI_DEFAULT_MODEL,
  claudeCliModelUsage,
  diagnoseClaudeFailureStream,
  projectClaudeRequest,
} from './claudeCliProtocol';
import { createHash } from 'node:crypto';
import { chmod, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  claudeCliArguments,
  runClaudeCliProcess,
  verifyClaudeExecutable,
  type ClaudeProcessInput,
  type VerifiedClaudeExecutable,
} from './claudeCliProcess';
import { answeredModelName, createAnsweredModelGuard, isAnsweredAsModel, recordableModelName } from './answeredModel';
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
import { PROJECT_METHOD_AUTHORING } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import { createGeneralImageProviderBackend } from './provider';
import { createGeminiGeneralImageProviderBackend } from './geminiProvider';
import { createRoutingPolicy } from './providerRouting';
import { createGeminiRoutingPolicy } from './geminiProviderRouting';
import { digestImageVariantSelectionRequest } from './imageVariantSelectionModelContract';
import { createOpenAIMethodAuthor } from './methodAuthoringProvider';
import { createOpenAICapabilityAuthor } from './capabilityAuthoringProvider';
import { createMethodAuthoringRun } from './methodAuthoring';
import { createGeminiFullFrameImageService, GEMINI_IMAGE_MIN_RESERVATION_MICROS } from './geminiImageService';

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

  it('reads how long a used-up quota lasts only from a complete "Resets in" duration', () => {
    expect(agyResetWaitMs('error: Individual quota reached for this model family. Resets in 4h27m19s')).toBe(16_039_000);
    expect(agyResetWaitMs('Resets in 9m1s. Resets in 45s.')).toBe(45_000);
    // A cut line ("4h27m19s" without its end) must not become an earlier time.
    for (const text of ['Resets in 4h27m', 'Resets in 4h27m1', 'Resets in 3 days', 'Resets in ', 'resets at 4h27m19s', '']) expect(agyResetWaitMs(text), text).toBeNull();

    const notice = admit(acpFrames(['\u26A0 Individual quota reached. Resets in 44h9m1s.'], null));
    expect(notice).toMatchObject({ error: { refusalCause: 'provider-quota' }, resetWaitMs: 158_941_000 });
    const failed = acpFrames([]);
    failed[failed.length - 1] = { jsonrpc: '2.0', id: AGY_ACP_ID_PROMPT, error: { code: -32000, message: 'RESOURCE_EXHAUSTED: Individual quota reached. Resets in 4h27m19s' } };
    expect(admit(failed)).toMatchObject({ error: { refusalCause: 'provider-quota' }, resetWaitMs: 16_039_000 });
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

describe('claudeCliProtocol', () => {
// The captured CLI streams were recorded on this model; the default has since moved on.
const MODEL = 'claude-opus-5-5';
const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner', routingPolicyId: 'a'.repeat(64), routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 210_000, planAllowed: true,
  goal: 'Recolor the chair', assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', shareEvidence: false, remainingInspections: 4, observations: [], userDirections: [], previousProgram: null, remainingExperiments: 8, imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Recolor the chair.', status: 'open' }], step: 1,
};
const proposal = { proposal: { kind: 'finish', outcome: 'partial', summary: 'Need more evidence.', unmet: ['chair detail'] } };
function frames(): Record<string, unknown>[] {
  return [
    { type: 'system', subtype: 'init' },
    { type: 'assistant', message: { role: 'assistant', model: MODEL, content: [{ type: 'thinking', thinking: '' }, { type: 'tool_use', name: 'StructuredOutput', id: 'fixture-id', input: proposal }] }, wire_tool_inputs: { 'fixture-id': proposal } },
    { type: 'user', tool_use_result: 'Structured output provided successfully', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'fixture-id', content: 'Structured output provided successfully' }] } },
    { type: 'result', subtype: 'success', is_error: false, num_turns: 2, stop_reason: 'tool_use', terminal_reason: 'completed', permission_denials: [], subagent_stats: { spawned: 0 }, modelUsage: { [MODEL]: { inputTokens: 20, outputTokens: 10, cacheReadInputTokens: 300, cacheCreationInputTokens: 40, costUSD: 0.02 } }, total_cost_usd: 0.02, structured_output: proposal },
  ];
}
const admit = (value: Record<string, unknown>[], model = MODEL) => admitClaudeStream(Buffer.from(value.map(v => JSON.stringify(v)).join('\n')), request, model);
/** Prepends k - 1 attempts the CLI answered with a validation error; num_turns follows the pinned CLI's k + 1. */
function retried(k: number, failedInput: Record<string, unknown> = { __unparsedToolInput: '{"proposal": {' }): Record<string, unknown>[] {
  const f = frames(), failed: Record<string, unknown>[] = [];
  for (let index = 0; index < k - 1; index += 1) {
    const id = `failed-id-${index}`;
    failed.push({ type: 'assistant', message: { role: 'assistant', model: MODEL, content: [{ type: 'tool_use', name: 'StructuredOutput', id, input: failedInput }] } },
      { type: 'user', tool_use_result: 'InputValidationError: JSON parse failed (14 bytes)', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: '<tool_use_error>InputValidationError: StructuredOutput was called with input that could not be parsed as JSON.</tool_use_error>' }] } });
  }
  f.splice(1, 0, ...failed); f[f.length - 1].num_turns = k + 1;
  return f;
}
/** Captured stream-json stdout of the pinned CLI 2.1.314 (expert-critic turns); no credentials or image bytes. */
const captured = (name: string) => readFileSync(new URL(`./__fixtures__/claude-cli/${name}.jsonl`, import.meta.url), 'utf8').split('\n').filter(line => line.trim()).map(line => JSON.parse(line) as Record<string, unknown>);
const content = (frame: Record<string, unknown>) => (frame.message as { content: Record<string, unknown>[] }).content;
const isFailure = (frame: Record<string, unknown>) => frame.type === 'user' && content(frame)[0]?.is_error === true;
const isAcknowledgement = (frame: Record<string, unknown>) => frame.type === 'user' && content(frame)[0]?.content === 'Structured output provided successfully';
const toolFrames = (f: Record<string, unknown>[]) => f.filter(frame => frame.type === 'assistant' && content(frame).some(block => block.type === 'tool_use'));
const png = 'data:image/png;base64,' + Buffer.from(encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array(4) })).toString('base64');

describe('closed Claude CLI proposal admission', () => {
  it('delivers a validated proposal bound to the exact serializer echo and terminal', () => {
    const result = admit(frames());
    expect(result.proposal).toEqual(proposal.proposal); expect(result.error).toBeNull();
    expect(result.diagnostic).toMatchObject({ admission: 'accepted', modelMatched: true, reportedCostUsd: 0.02, refusalCounters: { wireEchoAccepted: 1 } });
    expect(JSON.stringify(result.diagnostic)).not.toContain('fixture-id');
    expect(JSON.stringify(result.diagnostic)).not.toContain('chair detail');
    expect(Object.isFrozen(result.diagnostic.refusalCounters)).toBe(true);
  });
  it('binds the configured route model, not a fixed one', () => {
    expect(admit(frames(), 'claude-fixture-other').diagnostic.admission).toBe('model-mismatch');
    // Usage names the configured model but the answering frame came from another: each binding refuses on its own.
    const f = frames(); f[3].modelUsage = { 'claude-fixture-other': { inputTokens: 1, outputTokens: 1 } };
    expect(admit(f, 'claude-fixture-other').diagnostic.admission).toBe('model-mismatch');
    (f[1].message as { model: string }).model = 'claude-fixture-other';
    expect(admit(f, 'claude-fixture-other').diagnostic.admission).toBe('accepted');
  });
  it('accepts the previous absent-echo shape without widening tools', () => { const f = frames(); delete f[1].wire_tool_inputs; expect(admit(f).error).toBeNull(); });
  it.each([
    ['extra wire ID', (f: Record<string, unknown>[]) => { f[1].wire_tool_inputs = { 'fixture-id': proposal, extra: proposal }; }],
    ['different wire input', (f: Record<string, unknown>[]) => { f[1].wire_tool_inputs = { 'fixture-id': { proposal: {} } }; }],
    ['synthetic acknowledgement', (f: Record<string, unknown>[]) => { f[2].isSynthetic = true; }],
    ['extra terminal', (f: Record<string, unknown>[]) => { f.push({ ...f[3] }); }],
    ['wrong terminal model', (f: Record<string, unknown>[]) => { f[3].modelUsage = { other: {} }; }],
    ['auxiliary model', (f: Record<string, unknown>[]) => { f[3].modelUsage = { [MODEL]: {}, 'claude-haiku': {} }; }],
    ['mismatched terminal proposal', (f: Record<string, unknown>[]) => { f[3].structured_output = { proposal: { ...proposal.proposal, summary: 'Different.' } }; }],
    ['wrong turn count', (f: Record<string, unknown>[]) => { f[3].num_turns = 3; }],
    ['terminal error', (f: Record<string, unknown>[]) => { f[3].is_error = true; }],
    ['a second tool call', (f: Record<string, unknown>[]) => { (f[1].message as { content: unknown[] }).content.push({ type: 'tool_use', name: 'Bash', id: 'x', input: {} }); }],
  ])('refuses %s', (_name, mutate) => { const f = frames(); mutate(f); expect(admit(f).proposal).toBeNull(); expect(admit(f).error).not.toBeNull(); });
  it.each([2, 3])('admits %i StructuredOutput attempts and binds only the last attempt', k => {
    const result = admit(retried(k));
    expect(result.proposal).toEqual(proposal.proposal);
    expect(result.diagnostic).toMatchObject({ admission: 'accepted', modelTurns: k + 1, structuredOutputAttempts: k, failedStructuredOutputAttempts: k - 1 });
    // A schema-valid earlier answer that the CLI refused still cannot bind: the terminal must repeat the last attempt.
    const earlier = { proposal: { ...proposal.proposal, summary: 'Earlier attempt.' } }, f = retried(k, earlier);
    expect(admit(f).diagnostic.admission).toBe('accepted');
    f[f.length - 1].structured_output = earlier;
    expect(admit(f).diagnostic.admission).toBe('binding-refused');
  });
  it.each([
    ['a fourth attempt', () => retried(4)],
    ['a turn count that misses the retries', () => { const f = retried(2); f[f.length - 1].num_turns = 2; return f; }],
    ['a validation error for another tool ID', () => { const f = retried(2); content(f[2])[0].tool_use_id = 'other-id'; return f; }],
    ['an unanswered attempt before the next', () => { const f = retried(2); f.splice(2, 1); f[f.length - 1].num_turns = 2; return f; }],
    ['a non-validation tool error', () => { const f = retried(2); content(f[2])[0].content = '<tool_use_error>Permission denied</tool_use_error>'; return f; }],
    ['a validation error without the error flag', () => { const f = retried(2); delete content(f[2])[0].is_error; return f; }],
    ['a validation error answering a non-serializer tool', () => { const f = retried(2); content(f[1])[0].name = 'Bash'; return f; }],
    ['a failed attempt after the acknowledgement', () => { const f = retried(1), extra = retried(2); f.splice(3, 0, extra[1], extra[2]); f[f.length - 1].num_turns = 3; return f; }],
    ['a final attempt answered by a validation error', () => { const f = retried(2); f.splice(4, 1, { ...f[2], message: { role: 'user', content: [{ ...content(f[2])[0], tool_use_id: 'fixture-id' }] } }); return f; }],
  ])('refuses %s', (_name, build) => { const result = admit(build()); expect(result.proposal).toBeNull(); expect(result.error).not.toBeNull(); });
  it.each([
    ['a fourth attempt', () => retried(4)],
    ['an attempt while another is open', () => { const f = retried(2); f.splice(2, 1); return f; }],
    ['an attempt after the acknowledgement', () => { const f = retried(1), extra = retried(2); f.splice(3, 0, extra[1]); return f; }],
  ])('counts %s as a refused serializer call', (_name, build) => { expect(admit(build()).diagnostic.refusalCounters?.serializerCallRejected).toBe(1); });
  it('rejects invalid UTF-8 before stream parsing', () => { expect(admitClaudeStream(Uint8Array.from([255]), request, MODEL).diagnostic.admission).toBe('invalid-utf8'); });
  it('retains only finite subtype and malformed counters for refused system frames', () => {
    const f = frames(); f.splice(1, 0, { type: 'system', subtype: 'fixture-private-category' });
    const result = admit(f);
    expect(result.diagnostic).toMatchObject({ admission: 'stream-invalid', malformedEvents: 1, systemEventCounters: { unknownStringSubtype: 1 } });
    expect(JSON.stringify(result.diagnostic)).not.toContain('fixture-private-category'); expect(Object.isFrozen(result.diagnostic.systemEventCounters)).toBe(true);
  });
  it('refuses a schema-valid envelope containing an invalid model proposal with the shared validator reason', () => {
    const f = frames(), invalid = { proposal: { kind: 'finish', outcome: 'partial', summary: '', unmet: [] } };
    f[1] = { type: 'assistant', message: { role: 'assistant', model: MODEL, content: [{ type: 'tool_use', name: 'StructuredOutput', id: 'fixture-id', input: invalid }] }, wire_tool_inputs: { 'fixture-id': invalid } };
    f[3].structured_output = invalid;
    const result = admit(f);
    expect(result.diagnostic.admission).toBe('proposal-refused'); expect(result.error?.reason).toBe('invalid-proposal'); expect(result.terminal).not.toBeNull();
  });
});

describe('subscription usage', () => {
  it('bounds usage per attempt when a turn needed retries, and reports the per-attempt average', () => {
    const terminal = { modelUsage: { [MODEL]: { inputTokens: 30, outputTokens: 12_000, cacheReadInputTokens: 90_000, cacheCreationInputTokens: 0 } } };
    expect(claudeCliModelUsage(terminal, MODEL, 64_000, 8192)).toBeNull();
    expect(claudeCliModelUsage(terminal, MODEL, 64_000, 8192, 3)).toEqual({ inputTokens: 30_010, outputTokens: 4000, cachedInputTokens: 30_000, cacheWriteTokens: 0, estimatedCostMicros: 0 });
    expect(claudeCliModelUsage(terminal, MODEL, 64_000, 8192, 2)).toEqual({ inputTokens: 45_015, outputTokens: 6000, cachedInputTokens: 45_000, cacheWriteTokens: 0, estimatedCostMicros: 0 });
    expect(claudeCliModelUsage({ modelUsage: { [MODEL]: { inputTokens: 30, outputTokens: 30_000 } } }, MODEL, 64_000, 8192, 3)).toBeNull();
    expect(claudeCliModelUsage(terminal, MODEL, 64_000, 8192, 4)).toBeNull();
  });
  it('counts cache reads and writes as input and settles at zero', () => {
    expect(claudeCliModelUsage(frames()[3], MODEL, 64_000, 8192)).toEqual({ inputTokens: 360, outputTokens: 10, cachedInputTokens: 300, cacheWriteTokens: 40, estimatedCostMicros: 0 });
  });
  it.each([
    ['another model', { modelUsage: { other: { inputTokens: 1, outputTokens: 1 } } }],
    ['an auxiliary model', { modelUsage: { [MODEL]: { inputTokens: 1, outputTokens: 1 }, 'claude-haiku': { inputTokens: 1, outputTokens: 1 } } }],
    ['missing output', { modelUsage: { [MODEL]: { inputTokens: 1 } } }],
    ['fractional tokens', { modelUsage: { [MODEL]: { inputTokens: 1.5, outputTokens: 1 } } }],
    ['input over the policy limit', { modelUsage: { [MODEL]: { inputTokens: 60_000, outputTokens: 1, cacheReadInputTokens: 4001 } } }],
    ['output over the policy limit', { modelUsage: { [MODEL]: { inputTokens: 1, outputTokens: 8193 } } }],
  ])('refuses %s', (_name, terminal) => { expect(claudeCliModelUsage(terminal, MODEL, 64_000, 8192)).toBeNull(); });
});

describe('shared-contract projection', () => {
  it('sends the shared instructions, the full shared schema and the cache-ordered parts', () => {
    const contract = prepareGeneralImageModelContract(request), projected = projectClaudeRequest(request);
    expect(projected.system.startsWith(contract.instructions)).toBe(true);
    expect(projected.schemaText).toBe(JSON.stringify(contract.schema));
    expect(projected.schemaText).toContain('"maxItems"');
    const frame = JSON.parse(projected.input);
    expect(frame).toMatchObject({ type: 'user', parent_tool_use_id: null, message: { role: 'user' } });
    expect(frame.message.content).toEqual(generalImageModelInputParts(contract).map(part => ({ type: 'text', text: 'text' in part ? part.text : '' })));
  });
  it('carries prior open findings into the critic projection through the shared contract', () => {
    const full = { x: 0, y: 0, width: 100, height: 100 };
    const views: readonly GeneralImageQualityView[] = (['source', 'candidate'] as const).map((role, previewIndex) => ({ viewId: `quality-view-${previewIndex}`, previewIndex, assetId: role, role, kind: 'individual-full', width: 100, height: 100, sourceRect: full, scale: 'native', previewSha256: 'd'.repeat(64) }));
    const qualityEvidence: GeneralImageQualityReviewContext = { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, taskId: 'task-1', intentEpoch: 0, reviewUnitId: 'candidate', sourceSha256: 'a'.repeat(64), candidateSha256: 'b'.repeat(64), sourceWidth: 100, sourceHeight: 100, detailAvailability: 'available', viewSetDigest: 'c'.repeat(64), views };
    const critic = { ...request, role: 'critic', routing: { route: 'critic', reason: 'critic' }, planAllowed: false, shareEvidence: true, assets: [{ id: 'source', name: 'Source', role: 'source', width: 100, height: 100 }],
      previews: views.map(view => ({ assetId: view.assetId, role: view.role, width: 100, height: 100, dataUrl: png })), qualityEvidence } as unknown as GeneralImageModelRequest;
    const withPrior = { ...critic, priorOpenFindings: [{ bbox: { x: 0.2, y: 0.2, width: 0.1, height: 0.1 }, severity: 'minor', category: 'matte-edge' }] } as GeneralImageModelRequest;
    const text = (value: GeneralImageModelRequest) => JSON.parse(projectClaudeRequest(value).input).message.content.map((part: { text?: string }) => part.text ?? '').join('\n') as string;
    expect(text(withPrior)).not.toBe(text(critic));
    expect(text(withPrior)).toContain('matte-edge');
    expect(projectClaudeRequest(withPrior).imageCount).toBe(2);
  });
  it('withholds preview payloads unless sharing is enabled and inlines them as base64 image blocks when shared', () => {
    const preview = { assetId: 'source', role: 'source' as const, width: 1, height: 1, dataUrl: png };
    const withheld = projectClaudeRequest({ ...request, previews: [preview] });
    expect(withheld.input).not.toContain('"type":"image"'); expect(withheld.imageCount).toBe(0);
    const shared = projectClaudeRequest({ ...request, shareEvidence: true, previews: [preview] });
    expect(shared.imageCount).toBe(1);
    const image = JSON.parse(shared.input).message.content.find((part: { type: string }) => part.type === 'image');
    expect(image).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: png.slice('data:image/png;base64,'.length) } });
  });
});

describe('nonzero CLI stream telemetry', () => {
  it('retains only fixed terminal classes and finite numeric usage without prose, identities or cause inference', () => {
    const terminal = { type: 'result', subtype: 'error_during_execution', is_error: true, num_turns: 1, model: MODEL,
      modelUsage: { [MODEL]: { inputTokens: 12, outputTokens: 3, cacheReadInputTokens: -1, cacheCreationInputTokens: 2.5 } },
      usage: { input_tokens: 12, output_tokens: 3, cache_read_input_tokens: 4 }, total_cost_usd: 0.002,
      errors: ['private failure prose'], session_id: 'private-session-id', error: { type: 'private-api-type', code: 'private-code' }, result: 'private result prose' };
    const result = diagnoseClaudeFailureStream(Buffer.from(JSON.stringify(terminal)), MODEL);
    expect(result).toEqual({ version: 1, category: 'single-terminal', terminalSubtype: 'error_during_execution', isError: true, modelTurns: 1,
      terminalModel: 'requested', usageModel: 'requested-only', aggregateUsage: { inputTokens: 12, outputTokens: 3, cacheReadInputTokens: 4, cacheCreationInputTokens: null },
      reportedCostUsd: 0.002, inputTokens: 12, outputTokens: 3, cacheReadInputTokens: null, cacheCreationInputTokens: null });
    expect(JSON.stringify(result)).not.toContain('private'); expect(Object.isFrozen(result)).toBe(true); expect(Object.isFrozen(result.aggregateUsage)).toBe(true);
  });
  it('labels a CLI sign-in failure with a closed cause and still keeps none of its text', () => {
    // Shape reported by CLI 2.1.321 when its OAuth session has expired.
    const terminal = { type: 'result', subtype: 'success', is_error: true, terminal_reason: 'api_error', num_turns: 1, total_cost_usd: 0, modelUsage: {}, usage: { input_tokens: 0, output_tokens: 0 }, result: 'Failed to authenticate: OAuth session expired and could not be refreshed' };
    const result = diagnoseClaudeFailureStream(Buffer.from(JSON.stringify(terminal)), MODEL);
    expect(result.cliCause).toBe('not-signed-in');
    expect(JSON.stringify(result)).not.toContain('OAuth');
    expect(diagnoseClaudeFailureStream(Buffer.from(JSON.stringify({ ...terminal, result: 'Overloaded' })), MODEL).cliCause).toBeUndefined();
    expect(diagnoseClaudeFailureStream(Buffer.from(JSON.stringify({ ...terminal, terminal_reason: 'completed' })), MODEL).cliCause).toBeUndefined();
  });
  it('uses bounded structural categories for malformed, missing and ambiguous terminal data', () => {
    expect(diagnoseClaudeFailureStream(Uint8Array.from([255]), MODEL).category).toBe('invalid-utf8');
    expect(diagnoseClaudeFailureStream(Buffer.from('private non-json failure'), MODEL).category).toBe('missing-terminal');
    const terminal = JSON.stringify({ type: 'result', subtype: 'error_max_turns', is_error: true });
    expect(diagnoseClaudeFailureStream(Buffer.from(terminal + '\n' + terminal), MODEL)).toMatchObject({ category: 'multiple-terminals', terminalSubtype: null, reportedCostUsd: null });
    expect(diagnoseClaudeFailureStream(new Uint8Array(1_048_577), MODEL).category).toBe('stream-refused');
  });
});

describe('captured CLI 2.1.314 streams', () => {
  const reached = (f: Record<string, unknown>[]) => { const result = admit(f); return result.diagnostic.admission === 'accepted' || result.diagnostic.admission === 'proposal-refused' && result.error?.reason === 'invalid-proposal' && !result.error.detail?.startsWith('claude-cli:'); };
  it.each([['truck-critic', 1], ...[0, 1, 2, 3, 4].map(index => [`retry-s04-${index}`, 2] as const), ['retry-s04-5', 3]] as const)('passes %s (%i attempts) through stream admission to the shared proposal validator', (name, attempts) => {
    const f = captured(name), result = admit(f);
    expect(reached(f)).toBe(true); expect(result.terminal).not.toBeNull();
    expect(result.diagnostic).toMatchObject({ modelTurns: attempts + 1, structuredOutputAttempts: attempts, failedStructuredOutputAttempts: attempts - 1, malformedEvents: 0 });
    const { version, wireEchoAccepted, ...refusals } = result.diagnostic.refusalCounters!;
    expect([version, wireEchoAccepted]).toEqual([1, 1]); expect(Object.values(refusals).every(value => value === 0)).toBe(true);
  });
  it('refuses the retries=1 capture that ended error_max_structured_output_retries', () => {
    const result = admit(captured('raw-s04-0'));
    expect(result.proposal).toBeNull(); expect(result.diagnostic).toMatchObject({ admission: 'stream-invalid', terminalSuccess: false, structuredOutputAttempts: 1, failedStructuredOutputAttempts: 1 });
  });
  it.each([
    ['a fourth attempt', (f: Record<string, unknown>[]) => { const at = f.findIndex(isFailure); f.splice(at + 1, 0, toolFrames(f)[0], f[at]); f[f.length - 1].num_turns = 5; }],
    ['a turn count of attempts', (f: Record<string, unknown>[]) => { f[f.length - 1].num_turns = 3; }],
    ['a validation error for another tool ID', (f: Record<string, unknown>[]) => { content(f[f.findIndex(isFailure)])[0].tool_use_id = 'toolu_other'; }],
    ['a non-serializer failed attempt', (f: Record<string, unknown>[]) => { content(toolFrames(f)[0]).find(block => block.type === 'tool_use')!.name = 'Read'; }],
    ['a failed attempt after the acknowledgement', (f: Record<string, unknown>[]) => { const at = f.findIndex(isAcknowledgement); f.splice(at + 1, 0, toolFrames(f)[0], f[f.findIndex(isFailure)]); }],
    ['a text frame after the acknowledgement', (f: Record<string, unknown>[]) => { f.splice(f.findIndex(isAcknowledgement) + 1, 0, { type: 'assistant', message: { role: 'assistant', model: MODEL, content: [{ type: 'text', text: 'Done.' }] } }); }],
    ['a terminal bound to an earlier attempt', (f: Record<string, unknown>[]) => { f[f.length - 1].structured_output = content(toolFrames(f)[0]).find(block => block.type === 'tool_use')!.input; }],
  ])('refuses the three-attempt capture with %s', (_name, mutate) => {
    const f = captured('retry-s04-5'); expect(reached(f)).toBe(true);
    mutate(f); const result = admit(f);
    expect(result.proposal).toBeNull(); expect(result.diagnostic.admission).not.toBe('proposal-refused'); expect(result.diagnostic.admission).not.toBe('accepted');
  });
});

describe('a used-up Claude plan', () => {
  // The recorded limit events are all warnings, and every one also carries overageStatus "rejected".
  const recorded = ['truck-critic', ...[0, 1, 2, 3, 4, 5].map(index => `retry-s04-${index}`)].flatMap(name => captured(name).filter(frame => frame.type === 'rate_limit_event'));
  const info = recorded[0].rate_limit_info as Record<string, unknown>;
  const named = { resetsAtMs: 1_794_366_000_000 };
  // No refused turn is captured: the refused record follows the CLI's own description of it, and the terminal is the
  // recorded sign-in failure's envelope with the CLI's limit sentence.
  const refused = (over: Record<string, unknown> = {}) => ({ type: 'rate_limit_event', rate_limit_info: { ...info, status: 'rejected', ...over } });
  const errored = (result: string) => ({ type: 'result', subtype: 'success', is_error: true, terminal_reason: 'api_error', num_turns: 1, total_cost_usd: 0, modelUsage: {}, result });
  const classed = { type: 'assistant', error: 'rate_limit', api_error: 'usage_limit_reached', api_error_params: { rate_limit_info: { ...info, status: 'rejected' } }, message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'Reworded.' }] } };
  const other = errored('API Error: 529 Overloaded');
  const sentence = errored('You\u2019ve hit your limit \u00B7 resets 3pm (America/Chicago) \u00B7 /login to switch accounts');
  const fiveHour = refused({ rateLimitType: 'five_hour', resetsAt: 1_793_924_400 });
  // Every recorded limit event comes after the answer of the request it is about.
  const answered = { type: 'assistant', message: { role: 'assistant', model: MODEL, content: [{ type: 'text', text: 'Here is the plan.' }] } };
  const outOfTries = { type: 'result', subtype: 'error_max_structured_output_retries', is_error: true, num_turns: 2, total_cost_usd: 0, modelUsage: {} };

  it.each<[string, Record<string, unknown>[], { resetsAtMs: number | null } | undefined]>([
    ['the seven recorded warnings beside another failure', [...recorded, other], undefined],
    ['a refused event', [recorded[0], refused(), other], named],
    ['a refused event after nine others', [...recorded, recorded[0], recorded[0], refused(), other], named],
    ['a refused event with no result after it', [refused()], named],
    ['a refused event that extra usage paid for', [refused({ isUsingOverage: true }), other], undefined],
    ['the CLI\u2019s limit sentence, without the time of a warning', [recorded[0], sentence], { resetsAtMs: null }],
    ['the CLI\u2019s own error class, whatever its sentence says', [classed, errored('Reworded.')], named],
    ['a refused event before an answer, then another failure', [refused(), answered, outOfTries], undefined],
    ['a refused event after an answer, then another failure', [answered, refused(), outOfTries], undefined],
    ['a refused event with only the CLI\u2019s own words after it', [refused(), { type: 'assistant', message: { ...answered.message, model: '<synthetic>' } }, other], named],
    ['the CLI\u2019s own error class before an answer, then another failure', [classed, answered, other], undefined],
    ['a refused event after an answer, then the CLI\u2019s limit sentence', [answered, refused(), sentence], named],
    ['the CLI\u2019s own error class after an answer', [answered, refused(), classed, errored('Reworded.')], named],
    ['a refused window, then a warning about another window', [fiveHour, recorded[0], sentence], { resetsAtMs: 1_793_924_400_000 }],
    ['a refused window that a later event allows again', [refused(), recorded[0], other], undefined],
    ['two refused windows, back when the later one is', [refused(), fiveHour, other], named],
    ['two refused windows, one of them without a time', [refused(), refused({ rateLimitType: 'five_hour', resetsAt: undefined }), other], { resetsAtMs: null }],
    ['a server throttle', [errored('Server is temporarily limiting requests (not your usage limit)')], undefined],
    ['words that only mention a limit', [errored('The label says: you\u2019ve hit your limit')], undefined],
  ])('reads %s the same way at exit 1 and at exit 0', (_name, frames, expected) => {
    expect(recorded.map(frame => (frame.rate_limit_info as Record<string, unknown>).status)).toEqual(Array(7).fill('allowed_warning'));
    const failure = diagnoseClaudeFailureStream(Buffer.from(frames.map(frame => JSON.stringify(frame)).join('\n')), MODEL);
    expect(failure.usageLimit).toEqual(expected); expect(failure.cliCause).toBeUndefined();
    const admission = admit(frames);
    expect(admission.usageLimit).toEqual(expected); expect(admission.proposal).toBeNull();
    expect(admission.error?.refusalCause ?? null).toBe(expected ? 'provider-quota' : null);
  });
  it('still delivers an answered turn, whatever its limit events say', () => {
    expect(admit([refused(), ...frames()])).toMatchObject({ error: null, diagnostic: { admission: 'accepted' } });
  });
});

/**
 * CLI 2.1.340 shapes, synthesised from live captures (identifiers, timestamps and reply text replaced): a leading
 * system/ui_invalidate frame, a system/post_turn_summary frame, and a schema-retry answer without the <tool_use_error> wrapper.
 */
const uiInvalidate = { type: 'system', subtype: 'ui_invalidate', event: 'ui.render', session_id: 'fixture-session', uuid: 'fixture-uuid-0', written_at: '2026-01-01T00:00:00.000Z' };
const postTurnSummary = { type: 'system', subtype: 'post_turn_summary', session_id: 'fixture-session', uuid: 'fixture-uuid-1', written_at: '2026-01-01T00:00:01.000Z' };
const schemaRetry = (id: string) => ({ type: 'user', tool_use_result: 'Error: Output does not match required schema: /proposal: must have required property \'kind\'', tool_result_meta: [{ id, permission_decision: { decision: 'accept', source: 'config' } }],
  message: { role: 'user', content: [{ type: 'tool_result', content: 'Output does not match required schema: /proposal: must have required property \'kind\'', is_error: true, tool_use_id: id }] } });
function cli340(k = 1): Record<string, unknown>[] {
  const f = retried(k);
  for (let index = 0; index < k - 1; index += 1) f[2 + index * 2] = schemaRetry(`failed-id-${index}`);
  f.unshift(uiInvalidate);
  return f;
}

describe('CLI 2.1.340 streams', () => {
  it.each([1, 2, 3])('admits a %i-attempt stream with ui_invalidate, schema retries and post_turn_summary', k => {
    const f = cli340(k); f.splice(f.length - 1, 0, postTurnSummary);
    const result = admit(f);
    expect(result.diagnostic).toMatchObject({ admission: 'accepted', malformedEvents: 0, structuredOutputAttempts: k, failedStructuredOutputAttempts: k - 1, systemEventCounters: { unknownStringSubtype: 2 } });
    expect(result.proposal).toEqual(proposal.proposal);
    expect(JSON.stringify(result.diagnostic)).not.toMatch(/ui_invalidate|post_turn_summary|fixture-session/);
  });
  it('ignores a non-content system frame after the terminal', () => {
    const f = cli340(); f.push(postTurnSummary);
    expect(admit(f).diagnostic).toMatchObject({ admission: 'accepted', postTerminalMessages: 0 });
  });
  it.each([
    ['a system frame carrying a message', () => { const f = cli340(); f.splice(1, 0, { ...postTurnSummary, message: { role: 'assistant', content: [] } }); return f; }],
    ['a system frame carrying a result', () => { const f = cli340(); f.push({ ...postTurnSummary, result: 'text', structured_output: proposal }); return f; }],
    ['a system frame naming a tool', () => { const f = cli340(); f.splice(1, 0, { ...uiInvalidate, tool_use_id: 'x' }); return f; }],
    ['a task system subtype', () => { const f = cli340(); f.splice(1, 0, { ...uiInvalidate, subtype: 'task_started' }); return f; }],
    ['a fallback system subtype', () => { const f = cli340(); f.splice(1, 0, { ...uiInvalidate, subtype: 'model_fallback' }); return f; }],
    ['a non-identifier system subtype', () => { const f = cli340(); f.splice(1, 0, { ...uiInvalidate, subtype: 'Fixture Private Category' }); return f; }],
    ['a system frame without a subtype', () => { const f = cli340(); const { subtype: _subtype, ...rest } = uiInvalidate; f.splice(1, 0, rest); return f; }],
    ['a schema retry answering the final attempt', () => { const f = cli340(2); f.splice(5, 1, schemaRetry('fixture-id')); return f; }],
    ['a schema retry for another tool ID', () => { const f = cli340(2); f[3] = schemaRetry('other-id'); return f; }],
    ['a schema retry without the error flag', () => { const f = cli340(2); delete content(f[3])[0].is_error; return f; }],
    ['a schema retry with other result text', () => { const f = cli340(2); f[3].tool_use_result = 'Error: Permission denied'; return f; }],
    ['a schema retry for a non-serializer tool', () => { const f = cli340(2); content(f[2])[0].name = 'Bash'; return f; }],
  ])('refuses %s', (_name, build) => { const result = admit(build()); expect(result.proposal).toBeNull(); expect(result.error).not.toBeNull(); });
});

describe('oversized requests', () => {
  it('refuse before any process starts and name a request too large to send', () => {
    expect(() => projectClaudeRequest({ ...request, feedback: 'f'.repeat(13 * 1024 * 1024) })).toThrow(expect.objectContaining({ reason: 'provider-refused', refusalCause: 'request-too-large' }));
  });
});

describe('Claude CLI default model', () => {
  it('is the newest Claude model', () => { expect(CLAUDE_CLI_DEFAULT_MODEL).toBe('claude-fable-5-2'); });
});
});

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
  it('uses closed arguments, a private directory and a key-free environment, then removes ownership', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'dummy-test-value'); vi.stubEnv('ANTHROPIC_API_KEY', 'dummy-test-value'); vi.stubEnv('NODE_OPTIONS', '--inspect=0'); vi.stubEnv('OPENAI_API_KEY', 'dummy-test-value');
    const executable = await fixture("const fs=require('node:fs');let input='';process.stdin.on('data',x=>input+=x);process.stdin.on('end',()=>console.log(JSON.stringify({args:process.argv.slice(2),mode:fs.statSync(process.cwd()).mode&511,cwd:process.cwd(),input,keys:['GEMINI_API_KEY','ANTHROPIC_API_KEY','OPENAI_API_KEY','NODE_OPTIONS'].filter(k=>process.env[k]),fast:process.env.CLAUDE_CODE_DISABLE_FAST_MODE,maxOutput:process.env.CLAUDE_CODE_MAX_OUTPUT_TOKENS,structuredRetries:process.env.MAX_STRUCTURED_OUTPUT_RETRIES}))); ");
    const result = await invoke(executable, new AbortController(), 6000, () => Promise.reject(new Error('fixture-observer')));
    expect(result.receipt, `failure=${result.receipt.failure} exit=${result.receipt.exitCode} stdoutBytes=${result.stdout.byteLength}`).toMatchObject({ failure: null, exitCode: 0, groupAbsent: true, workspaceRemoved: true, retainedWorkspace: null });
    const value = JSON.parse(Buffer.from(result.stdout).toString());
    expect(value.mode).toBe(0o700); expect(value.keys).toEqual([]); expect(value.fast).toBe('1'); expect(value.input).toBe('fixture-only\n');
    expect(value.maxOutput).toBe('8192'); expect(value.structuredRetries).toBe('3');
    expect(value.args.slice(value.args.indexOf('--max-turns'), value.args.indexOf('--max-turns') + 2)).toEqual(['--max-turns', '3']);
    expect(value.args).toEqual(claudeCliArguments({ ...turn, system: 'fixture', schemaText: '{}' }));
    expect(value.args.slice(value.args.indexOf('--model'), value.args.indexOf('--model') + 2)).toEqual(['--model', 'claude-opus-5-5']);
    expect(value.args.slice(value.args.indexOf('--effort'), value.args.indexOf('--effort') + 2)).toEqual(['--effort', 'low']);
    expect(value.args.slice(value.args.indexOf('--tools'), value.args.indexOf('--tools') + 2)).toEqual(['--tools', '']);
    expect(value.args).toContain('--strict-mcp-config'); expect(value.args).toContain('--safe-mode'); expect(value.args).not.toContain('--bare');
    await expect(stat(value.cwd)).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('rejects a non-profile executable before any dispatch', async () => {
    const executable = await fixture('process.exit(0)');
    await expect(verifyClaudeExecutable(executable.path, new AbortController().signal, performance.now() + 1000)).rejects.toThrow('approved profile');
    expect(owned).toHaveLength(0);
  });
  it('admits only the exact pinned size and digest', async () => {
    const executable = await fixture('process.exit(0)'), bytes = await readFile(executable.path);
    const profile = { version: 'fixture', bytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') };
    await expect(verifyClaudeExecutable(executable.path, new AbortController().signal, performance.now() + 1000, profile)).resolves.toMatchObject({ path: executable.path });
    await expect(verifyClaudeExecutable(executable.path, new AbortController().signal, performance.now() + 1000, { ...profile, sha256: '0'.repeat(64) })).rejects.toThrow('approved profile');
    // A refusal names what it found, so the build can be approved at launch instead of in source.
    const wrongDigest = await verifyClaudeExecutable(executable.path, new AbortController().signal, performance.now() + 1000, { ...profile, sha256: '0'.repeat(64) }).catch((error: unknown) => error);
    expect(wrongDigest).toMatchObject({ name: 'PlannerExecutableProfileError', observedBytes: profile.bytes, observedSha256: profile.sha256 });
    expect((wrongDigest as Error).message).toContain(`--planner-executable-profile`);
    const wrongSize = await verifyClaudeExecutable(executable.path, new AbortController().signal, performance.now() + 1000, { ...profile, bytes: profile.bytes + 1 }).catch((error: unknown) => error);
    expect(wrongSize).toMatchObject({ name: 'PlannerExecutableProfileError', observedBytes: profile.bytes, observedSha256: null });
  });
  it('refuses an unreviewed model, effort or oversized argument vector before spawning', () => {
    expect(() => claudeCliArguments({ ...turn, model: 'gpt-5', system: 's', schemaText: '{}' })).toThrow();
    expect(() => claudeCliArguments({ ...turn, effort: 'max' as never, system: 's', schemaText: '{}' })).toThrow();
    expect(() => claudeCliArguments({ ...turn, system: 'x'.repeat(262_145), schemaText: '{}' })).toThrow();
    expect(claudeCliArguments({ ...turn, effort: 'medium', system: 's', schemaText: '{}' })).toContain('medium');
  });
  it('lets durable admission refuse immediately before spawn and still removes the private workspace', async () => {
    const executable = await fixture('process.exit(0)'); const onStart = vi.fn();
    const result = await runClaudeCliProcess({ ...turn, executable, input: 'fixture', system: 'fixture', schemaText: '{}', deadline: performance.now() + 6000, onStart, beforeDispatch: () => { throw new Error('fixture-admission'); } }, new AbortController().signal);
    expect(onStart).not.toHaveBeenCalled(); expect(result.receipt).toMatchObject({ failure: 'spawn-error', pid: null, groupAbsent: true, workspaceRemoved: true });
  });
  it('refuses pathname replacement between admission and spawn', async () => {
    const executable = await fixture('process.exit(0)');
    await writeFile(executable.path, (await readFile(executable.path, 'utf8')) + '\n// changed');
    const result = await invoke(executable);
    expect(result.receipt).toMatchObject({ failure: 'spawn-error', pid: null, groupAbsent: true, workspaceRemoved: true });
  });
  it('collects immediate Stop, isolates a throwing start observer and returns no bytes', async () => {
    const executable = await fixture('setInterval(()=>{},1000)'); const controller = new AbortController();
    const result = await invoke(executable, controller, 6000, () => { controller.abort(); throw new Error('fixture-observer'); });
    expect(result.receipt).toMatchObject({ failure: 'aborted', groupAbsent: true, workspaceRemoved: true }); expect(result.stdout.byteLength).toBe(0);
  });
  it('retains a signal failure count without contradicting later proven collection', async () => {
    const executable = await fixture('setInterval(()=>{},1000)'); const controller = new AbortController();
    const kill = process.kill.bind(process); let failed = false;
    vi.spyOn(process, 'kill').mockImplementation((pid, signal) => { if (signal === 'SIGTERM' && !failed) { failed = true; throw Object.assign(new Error('fixture-signal'), { code: 'EPERM' }); } return kill(pid, signal); });
    const result = await invoke(executable, controller, 6000, () => controller.abort());
    expect(failed).toBe(true); expect(result.receipt).toMatchObject({ failure: 'aborted', signalFailures: 1, groupAbsent: true, workspaceRemoved: true }); expect(result.stdout.byteLength).toBe(0);
  });
  it.each([['stdout', 1_048_577], ['stderr', 65_537]] as const)('collects %s overflow without returning partial data', async (channel, length) => {
    const executable = await fixture(`process.${channel}.write(Buffer.alloc(${length},120));setInterval(()=>{},1000)`);
    const result = await invoke(executable);
    expect(result.receipt).toMatchObject({ failure: 'output-limit', groupAbsent: true, workspaceRemoved: true }); expect(result.stdout.byteLength).toBe(0);
  });
});

it('opts into nonzero terminal diagnostics while preserving discarded stdout and legacy result shapes', async () => {
  const terminal = { type: 'result', subtype: 'error_max_turns', is_error: true, num_turns: 1, errors: ['private failure prose'], total_cost_usd: 0.004 };
  for (const captureFailureDiagnostic of [undefined, true]) {
    const executable = await fixture(`process.stdout.end(${JSON.stringify(JSON.stringify(terminal))});process.exitCode=1;`);
    const result = await runClaudeCliProcess({ ...turn, executable, input: 'fixture-only\n', system: 'fixture', schemaText: '{}', deadline: performance.now() + 6000,
      ...(captureFailureDiagnostic === undefined ? {} : { captureFailureDiagnostic }), onStart: pid => { owned.push(pid); } }, new AbortController().signal);
    expect(result.receipt).toMatchObject({ failure: null, exitCode: 1, groupAbsent: true, workspaceRemoved: true });
    expect(result.stdout.byteLength).toBe(0);
    if (captureFailureDiagnostic === undefined) expect(Object.keys(result).sort()).toEqual(['receipt', 'stdout']);
    else { expect(result.failureDiagnostic).toMatchObject({ category: 'single-terminal', terminalSubtype: 'error_max_turns', isError: true, modelTurns: 1, reportedCostUsd: 0.004 }); expect(JSON.stringify(result)).not.toContain('private'); }
  }
  const executable = await fixture("process.stdout.end('legacy-success');");
  const success = await runClaudeCliProcess({ ...turn, executable, input: 'fixture-only\n', system: 'fixture', schemaText: '{}', deadline: performance.now() + 6000,
    captureFailureDiagnostic: true, onStart: pid => { owned.push(pid); } }, new AbortController().signal);
  expect(Buffer.from(success.stdout).toString()).toBe('legacy-success');
  expect(Object.keys(success).sort()).toEqual(['receipt', 'stdout']);
});

describe('a CLI older than the options this worker passes', () => {
  const left = (body: string) => fixture(body).then(executable => runClaudeCliProcess({ ...turn, executable, input: 'x'.repeat(2_000_000), system: 'fixture', schemaText: '{}', deadline: performance.now() + 6000,
    captureFailureDiagnostic: true, onStart: pid => { owned.push(pid); } }, new AbortController().signal));
  // Wording from the option parser the CLI ships with; no old CLI's exit is captured.
  const says = (line: string, then: string) => `process.stderr.write(${JSON.stringify(line + '\n(private words)\n')}, () => { ${then} });`;
  it.each([
    ['leaves at once', 'process.exit(1)', [null, 'stdin-error']],
    // Its large request then fails to write before the process is gone, which used to hide the reason.
    ['stops reading first', "require('node:fs').closeSync(0); setInterval(() => {}, 1000)", ['stdin-error']],
  ])('is named by a fixed label when it %s, and its words stay in the process', async (_name, then, failures) => {
    const result = await left(says("error: unknown option '--safe-mode'", then));
    expect(failures).toContain(result.receipt.failure);
    expect(result.failureDiagnostic?.cliCause).toBe('too-old');
    expect(JSON.stringify(result)).not.toMatch(/private|safe-mode/u);
  });
  it.each([
    ['an option this worker never passed', says("error: unknown option '--other'", 'process.exit(1)')],
    ['a turn that had already answered something', `process.stdout.write('{}\\n'); ${says("error: unknown option '--safe-mode'", 'process.exit(1)')}`],
  ])('is not named for %s', async (_name, body) => {
    const result = await left(body);
    expect(result.receipt.exitCode).toBe(1); expect(result.failureDiagnostic?.cliCause).toBeUndefined();
  });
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
  it.each([
    ['gemini-4-carbon', 'gemini-3.8-flash'], ['gemini-4-carbon', 'gemini-5-carbon'], ['gemini-4-carbon', 'gemini-4-argon'], ['gemini-4-pro', 'gemini-4-flash'],
    ['gemini-nano-banana-3', 'gemini-nano-banana-3.1'], ['gemini-nano-banana-3', 'gemini-nano-banana-4'], ['gemini-nano-banana-3', 'gemini-3.1-flash-lite-image'],
    ['gpt-6.2-sol', 'gpt-6.2-terra'], ['gpt-6.2-sol', 'gpt-6.3-sol'], ['gpt-6.2-sol', 'gpt-6.1-sol-2026-11-17'], ['gpt-6.2', 'gpt-6.2-sol'],
  ])('counts a different model or number as another model (%s answered as %s)', (model, answered) => {
    expect(isAnsweredAsModel(model, answered)).toBe(false);
  });
  it.each([undefined, null, 42, {}, ['gpt-6.2-sol']])('never counts a non-string name (%j) as ours', answered => {
    expect(isAnsweredAsModel('gpt-6.2-sol', answered)).toBe(false);
  });
  it('never matches an empty requested model', () => {
    expect(isAnsweredAsModel('', '')).toBe(false);
    expect(isAnsweredAsModel('', '-001')).toBe(false);
  });
});

describe('the answered-model guard', () => {
  it('remembers only another model, with the name the provider sent', () => {
    const guard = createAnsweredModelGuard();
    for (const answered of [undefined, 7, 'gpt-6.2-sol', 'models/gpt-6.2-sol-2026-11-17', 'gpt-6.2-sol-001']) expect(guard.record('gpt-6.2-sol', answered)).toBe(false);
    expect(guard.replaced('gpt-6.2-sol')).toBe(false);
    expect(guard.record('gpt-6.2-sol', 'gpt-6.2-sol-preview')).toBe(true);
    expect(guard.record('gpt-6.2-sol', 'gpt-6.3-sol')).toBe(true);
    expect(guard.replaced('gpt-6.2-sol')).toBe(true);
    expect(guard.answeredAs('gpt-6.2-sol')).toBe('gpt-6.2-sol-preview');
    expect(guard.replaced('gpt-6.1-sol')).toBe(false);
    expect(guard.record('gpt-6.1-sol', 'x'.repeat(500))).toBe(true);
    expect(guard.answeredAs('gpt-6.1-sol')).toHaveLength(128);
  });
  it('stores a recordable name as a plain model id that never turns another model into ours', () => {
    expect(recordableModelName('models/gemini-4-carbon-001')).toBe('gemini-4-carbon-001');
    expect(recordableModelName('gpt-6.2-sol-2026-11-17')).toBe('gpt-6.2-sol-2026-11-17');
    expect(recordableModelName('models/models/gpt-6.2-sol')).toBe('models_gpt-6.2-sol');
    expect(recordableModelName('gpt-6.2-sol ')).toBe('gpt-6.2-sol_');
    expect(recordableModelName('publishers/x/models/y')).toBe('publishers_x_models_y');
    expect(recordableModelName('x'.repeat(101))).toBe('x'.repeat(100));
    for (const value of ['', 'models/', undefined, 3]) expect(recordableModelName(value)).toBeNull();
  });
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

describe('holds kept in full after another model answers', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-01T18:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); });

  it('keeps the OpenAI planner refusal exactly as before: no settled receipt, so the reservation stands', async () => {
    const { backend } = openAIBackend('gpt-6.2-sol-preview', finish);
    await expect(backend.propose(modelRequest(openAIPolicy.policyId, 'planner', 'routine'), fresh())).rejects.toMatchObject({ reason: 'provider-refused', receipt: null, refusalCause: 'model-replaced' });
  });
  it.each(['routine', 'critic', 'repair'] as const)('keeps the Gemini %s hold at the full routing ceiling with no usage', async route => {
    const { backend } = geminiBackend('gemini-4-carbon-preview', finish);
    await expect(backend.propose(modelRequest(geminiPolicy.policyId, route === 'critic' ? 'critic' : 'planner', route), fresh())).rejects.toMatchObject({ refusalCause: 'model-replaced', receipt: { reservedMicros: geminiPolicy[route].maxCostMicrosPerCall, usage: null } });
  });
  it('keeps the collection repair holds at the full routing ceiling with no usage', async () => {
    for (const [make, policy, answered] of [[openAIBackend, openAIPolicy, 'gpt-6.3-sol'], [geminiBackend, geminiPolicy, 'gemini-5-carbon']] as const) {
      const { backend } = make(answered, adjust);
      await expect(backend.proposeCollectionRepair!(repairRequest(policy), fresh(), Date.now() + 240_000)).rejects.toMatchObject({ refusalCause: 'model-replaced', receipt: { reservedMicros: policy.routine.maxCostMicrosPerCall, usage: null } });
    }
  });
  it('charges a method author call its whole reservation and records the name the provider sent', async () => {
    const r = recorder(openAIRoute, () => openAIReply('gpt-6.2-sol-mini', { schema: 'general-image-method-v6' }));
    const author = createOpenAIMethodAuthor({ key: 'test', fetcher: r.fetcher });
    const run = createMethodAuthoringRun(authoringInput(), { persist: async () => undefined });
    await expect(run.call(author, authoringSamples, fresh())).rejects.toThrow();
    expect(run.ledger().calls).toEqual([expect.objectContaining({ status: 'uncertain', model: 'gpt-6.2-sol-mini', reservedMicros: PROJECT_METHOD_AUTHORING.reserveMicros, chargedMicros: PROJECT_METHOD_AUTHORING.reserveMicros })]);
    const sent = r.sent();
    const next = createMethodAuthoringRun(authoringInput(), { persist: async () => undefined });
    await expect(next.call(author, authoringSamples, fresh())).rejects.toThrow(REPLACED);
    expect(next.ledger().calls).toEqual([expect.objectContaining({ status: 'actual', chargedMicros: 0 })]);
    expect(r.sent()).toBe(sent);
  });
});
});
