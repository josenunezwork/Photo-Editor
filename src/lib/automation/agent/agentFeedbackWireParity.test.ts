/**
 * ADR 0031/0033 — the turn request grew optional additive keys
 * (`outcomeFeedback`, `policyFeedback`, `baselineReadResults`, and
 * `observation.previewManifest`), and every exact-shape reader of the turn
 * request must ADMIT them.
 *
 * This repo has shipped the field-without-reader landmine three times (ADR
 * 0026 receipt counts, IMP18/IMP30 history fields, the receipt
 * `unservedClauses` remainder). In the exact shape of
 * `unservedClausesReceiptParity.test.ts`, these tests pin the property
 * behaviourally: a feedback-bearing request must round-trip through EVERY
 * reader — the canonical wire parser, the local companion transport, the
 * hosted proxy transport, the hosted turn core, and the provider turn
 * builder. Add a turn-request field without teaching a reader and this file
 * fails.
 */
import { describe, expect, it, vi } from 'vitest';

import {
  AGENT_RUN_PROFILE,
  AGENT_RUN_PROTOCOL_VERSION,
  fingerprintAgentResponseCorrelationV2,
  fingerprintAgentObservationV1,
  parseAgentOutcomeFeedbackV1,
  parseAgentPolicyFeedbackV1,
  parseAgentPreviewManifestV1,
  parseAgentTurnRequestV1,
  type AgentOutcomeFeedbackV1,
  type AgentPolicyFeedbackV1,
} from './agentRunProtocol';
import { requestAgentCompanionTurn } from '@/lib/automation/provider/agentCompanion';
import { requestHostedAgentTurn, type HostedAgentTransportConfig } from '@/lib/automation/provider/hostedAgentTransport';
import { runHostedAgentTurnV1 } from '@/lib/automation/provider/hostedAgentTurnCore';
import { runAgentProviderTurnV1 } from './agentProviderTurn';
import { GEMINI_AGENT_RUN_MODEL } from '@/lib/automation/provider/providerDefaults';

const hash = (character: string) => character.repeat(64);
const PREVIEW = {
  byteLength: 70,
  dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL5HgAAAABJRU5ErkJggg==',
  height: 1,
  sha256: hash('e'),
  width: 1,
};

const OUTCOME_FEEDBACK: AgentOutcomeFeedbackV1 = {
  verdict: 'fail',
  assertions: [{
    metric: 'luminance-p50', comparator: 'increase',
    targetLoBp: 200, targetHiBp: 800,
    beforeBp: 4200, afterBp: 4300, deltaBp: 100, pass: false,
  }],
  aggregateDistanceBp: 100,
  shortfall: [{
    metric: 'luminance-p50', comparator: 'increase',
    observedBp: 4300, targetLoBp: 200, targetHiBp: 800, shortfallBp: 100,
  }],
};

const POLICY_FEEDBACK: AgentPolicyFeedbackV1 = {
  tool: 'gimpshop.manage_effect',
  code: 'effect_goal_unproven',
  hint: 'policy-hint-goal-unproven',
};

const BASELINE_READ = {
  actionId: 'baseline-read-1',
  observationDigest: hash('b'),
  documentRevision: 3,
  result: {
    version: 'agent-image-inspection-v1', scope: 'document',
    sampleCount: 128, metrics: { contrast: { p01ToP99: 5000 } }, digest: hash('d'),
  },
};

function feedbackRequest(): Record<string, unknown> {
  return {
    allowRemoteContent: true,
    budget: { maxMutations: 4, maxTurns: 20, maxVisualObservations: 12 },
    goal: 'Brighten the midtones by a small amount',
    journal: [],
    observation: {
      commandCatalogGeneration: hash('c'),
      localBinding: null,
      observationDigest: hash('a'),
      summary: {
        activeLayer: null,
        document: null,
        selection: null,
        structure: { groupCount: 0, layerCount: 0, visibleLayerCount: 0 },
      },
    },
    runId: 'run-feedback-parity',
    turn: 2,
    version: AGENT_RUN_PROTOCOL_VERSION,
    outcomeFeedback: structuredClone(OUTCOME_FEEDBACK),
    policyFeedback: { ...POLICY_FEEDBACK },
    baselineReadResults: [structuredClone(BASELINE_READ)],
  };
}

async function finishEnvelope(request: Record<string, unknown>): Promise<Record<string, unknown>> {
  const proposal = { kind: 'finish', outcomeCode: 'completed' } as const;
  const { actionDigest } = await fingerprintAgentResponseCorrelationV2(proposal);
  return {
    actionDigest,
    actionId: 'action-parity',
    basedOnObservationDigest: (request.observation as Record<string, unknown>).observationDigest,
    model: GEMINI_AGENT_RUN_MODEL,
    profile: AGENT_RUN_PROFILE,
    proposal,
    runId: request.runId,
    turn: request.turn,
    version: AGENT_RUN_PROTOCOL_VERSION,
  };
}

describe('feedback-bearing turn requests round-trip every reader (ADR 0031)', () => {
  it('reader 1 — the canonical wire parser carries all three fields through a JSON round trip', () => {
    const parsed = parseAgentTurnRequestV1(feedbackRequest());
    expect(parsed).not.toBeNull();
    expect(parsed!.outcomeFeedback).toEqual(OUTCOME_FEEDBACK);
    expect(parsed!.policyFeedback).toEqual(POLICY_FEEDBACK);
    expect(parsed!.baselineReadResults).toEqual([BASELINE_READ]);
    expect(Object.isFrozen(parsed!.outcomeFeedback)).toBe(true);
    const reparsed = parseAgentTurnRequestV1(JSON.parse(JSON.stringify(parsed)));
    expect(reparsed).toEqual(parsed);
  });

  it('keeps a feedback-free request byte-identical — no undefined-valued own keys', () => {
    const { outcomeFeedback: _o, policyFeedback: _p, baselineReadResults: _b, ...bare } = feedbackRequest();
    const parsed = parseAgentTurnRequestV1(bare);
    expect(parsed).not.toBeNull();
    for (const key of ['outcomeFeedback', 'policyFeedback', 'baselineReadResults']) {
      expect(Object.prototype.hasOwnProperty.call(parsed!, key)).toBe(false);
    }
  });

  it('reader 2 — the local companion transport serializes the fields onto the wire', async () => {
    const request = feedbackRequest();
    const envelope = await finishEnvelope(request);
    const bodies: string[] = [];
    const fetcher: typeof fetch = async (_input, init) => {
      bodies.push(String(init?.body));
      return new Response(JSON.stringify({ proposal: envelope }), { headers: { 'Content-Type': 'application/json' } });
    };
    const documentRef = { querySelector: () => ({ getAttribute: () => 'nonce-local' }) } as unknown as Document;
    const locationRef = { origin: 'http://127.0.0.1:5173' } as Location;
    await expect(requestAgentCompanionTurn(request, { documentRef, fetcher, locationRef })).resolves.toMatchObject({ proposal: { kind: 'finish' } });
    const wire = JSON.parse(bodies[0]!) as Record<string, unknown>;
    expect(wire.outcomeFeedback).toEqual(OUTCOME_FEEDBACK);
    expect(wire.policyFeedback).toEqual(POLICY_FEEDBACK);
    expect(wire.baselineReadResults).toEqual([BASELINE_READ]);
  });

  it('reader 3 — the hosted proxy transport serializes the fields onto the wire', async () => {
    const request = feedbackRequest();
    const envelope = await finishEnvelope(request);
    const config: HostedAgentTransportConfig = {
      enabled: true,
      supabaseAnonKey: 'sb_publishable_0123456789abcdefghijkl',
      supabaseUrl: 'https://abcdefghijklmnopqrst.supabase.co',
    };
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ proposal: envelope }), { headers: { 'content-type': 'application/json' }, status: 200 }));
    await expect(requestHostedAgentTurn(request, { auth: { accessToken: 'session-jwt' }, config, fetcher: fetcher as unknown as typeof fetch })).resolves.toMatchObject({ proposal: { kind: 'finish' } });
    const [, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    const wire = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(wire.outcomeFeedback).toEqual(OUTCOME_FEEDBACK);
    expect(wire.policyFeedback).toEqual(POLICY_FEEDBACK);
    expect(wire.baselineReadResults).toEqual([BASELINE_READ]);
  });

  it('reader 4 — the hosted turn core accepts a feedback-bearing request', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      candidates: [{
        content: { parts: [{ functionCall: { args: { outcomeCode: 'completed' }, name: 'gimpshop_finish_agent_run' } }] },
        finishReason: 'STOP',
      }],
    }), { headers: { 'content-type': 'application/json' }, status: 200 }));
    const result = await runHostedAgentTurnV1({
      apiKey: 'test-key',
      fetcher: fetcher as unknown as typeof fetch,
      request: feedbackRequest(),
    });
    expect(result.ok).toBe(true);
    expect(fetcher).toHaveBeenCalled();
  });

  it('reader 5 — the provider turn builder accepts a feedback-bearing request', async () => {
    const request = feedbackRequest();
    const response = await runAgentProviderTurnV1({
      idFactory: () => 'action-parity',
      request,
      responder: async () => ({ output: [{ arguments: JSON.stringify({ outcomeCode: 'completed' }), call_id: 'provider-call', name: 'gimpshop_finish_agent_run', type: 'function_call' }] }),
      route: { model: 'gemini-3.5-flash-lite', profile: AGENT_RUN_PROFILE },
    });
    expect(response.proposal).toEqual({ kind: 'finish', outcomeCode: 'completed' });
  });
});

describe('the new fields fail closed (ADR 0031)', () => {
  it('rejects unknown keys anywhere in the feedback shapes', () => {
    expect(parseAgentOutcomeFeedbackV1({ ...OUTCOME_FEEDBACK, extra: 1 })).toBeNull();
    expect(parseAgentOutcomeFeedbackV1({ ...OUTCOME_FEEDBACK, assertions: [{ ...OUTCOME_FEEDBACK.assertions[0], extra: 1 }] })).toBeNull();
    expect(parseAgentPolicyFeedbackV1({ ...POLICY_FEEDBACK, extra: 1 })).toBeNull();
    const smuggled = { ...feedbackRequest(), smuggledKey: true };
    expect(parseAgentTurnRequestV1(smuggled)).toBeNull();
  });

  it('enforces bounds, dense arrays, and absent-when-empty', () => {
    expect(parseAgentOutcomeFeedbackV1({ ...OUTCOME_FEEDBACK, aggregateDistanceBp: 60_001 })).toBeNull();
    expect(parseAgentOutcomeFeedbackV1({ ...OUTCOME_FEEDBACK, aggregateDistanceBp: -1 })).toBeNull();
    expect(parseAgentOutcomeFeedbackV1({ ...OUTCOME_FEEDBACK, assertions: [] })).toBeNull();
    expect(parseAgentOutcomeFeedbackV1({ ...OUTCOME_FEEDBACK, shortfall: [] })).toBeNull();
    const sevenRows = Array.from({ length: 7 }, (_ignored, index) => ({
      ...OUTCOME_FEEDBACK.assertions[0]!,
      metric: (['luminance-p01', 'luminance-p50', 'luminance-p99', 'channel-mean-red', 'channel-mean-green', 'channel-mean-blue', 'contrast-p01-to-p99'] as const)[index]!,
    }));
    expect(parseAgentOutcomeFeedbackV1({ ...OUTCOME_FEEDBACK, assertions: sevenRows })).toBeNull();
    const sparse = structuredClone(OUTCOME_FEEDBACK.assertions) as unknown[];
    sparse.length = 2;
    expect(parseAgentOutcomeFeedbackV1({ ...OUTCOME_FEEDBACK, assertions: sparse })).toBeNull();
    const duplicated = [OUTCOME_FEEDBACK.assertions[0]!, { ...OUTCOME_FEEDBACK.assertions[0]! }];
    expect(parseAgentOutcomeFeedbackV1({ ...OUTCOME_FEEDBACK, assertions: duplicated })).toBeNull();
    expect(parseAgentOutcomeFeedbackV1({ ...OUTCOME_FEEDBACK, assertions: [{ ...OUTCOME_FEEDBACK.assertions[0]!, deltaBp: 10_001 }] })).toBeNull();
    expect(parseAgentOutcomeFeedbackV1({ ...OUTCOME_FEEDBACK, assertions: [{ ...OUTCOME_FEEDBACK.assertions[0]!, targetLoBp: 900 }] })).toBeNull();
    expect(parseAgentOutcomeFeedbackV1({ ...OUTCOME_FEEDBACK, assertions: [{ ...OUTCOME_FEEDBACK.assertions[0]!, beforeBp: 4200.5 }] })).toBeNull();
    expect(parseAgentOutcomeFeedbackV1({ ...OUTCOME_FEEDBACK, verdict: 'maybe' })).toBeNull();
    expect(parseAgentOutcomeFeedbackV1({ ...OUTCOME_FEEDBACK, assertions: [{ ...OUTCOME_FEEDBACK.assertions[0]!, metric: 'invented-metric' }] })).toBeNull();
    // Baseline reads: never an empty array on the wire.
    expect(parseAgentTurnRequestV1({ ...feedbackRequest(), baselineReadResults: [] })).toBeNull();
  });

  it('pins the policy hint 1:1 to its code and refuses non-rejection codes', () => {
    expect(parseAgentPolicyFeedbackV1(POLICY_FEEDBACK)).toEqual(POLICY_FEEDBACK);
    expect(parseAgentPolicyFeedbackV1({ ...POLICY_FEEDBACK, hint: 'policy-hint-stale-state' })).toBeNull();
    expect(parseAgentPolicyFeedbackV1({ ...POLICY_FEEDBACK, hint: 'a perfectly free teaching sentence' })).toBeNull();
    expect(parseAgentPolicyFeedbackV1({ ...POLICY_FEEDBACK, code: 'allowed_read', hint: 'policy-hint-goal-unproven' })).toBeNull();
    expect(parseAgentPolicyFeedbackV1({ ...POLICY_FEEDBACK, code: 'invented_code' })).toBeNull();
    expect(parseAgentPolicyFeedbackV1({ ...POLICY_FEEDBACK, tool: 'gimpshop.invented_tool' })).toBeNull();
  });
});

describe('observation summary coverageBps (ADR 0031)', () => {
  const withSelection = (selection: unknown) => {
    const request = feedbackRequest();
    (request.observation as { summary: Record<string, unknown> }).summary.selection = selection;
    return parseAgentTurnRequestV1(request);
  };

  it('admits the optional harness-computed coverage and keeps the plain shape byte-identical', () => {
    const parsed = withSelection({ x: 1, y: 2, width: 30, height: 40, feather: 0, coverageBps: 1234 });
    expect(parsed!.observation.summary.selection).toEqual({ x: 1, y: 2, width: 30, height: 40, feather: 0, coverageBps: 1234 });
    const bare = withSelection({ x: 1, y: 2, width: 30, height: 40, feather: 0 });
    expect(Object.prototype.hasOwnProperty.call(bare!.observation.summary.selection!, 'coverageBps')).toBe(false);
  });

  it('fails closed on out-of-domain coverage', () => {
    expect(withSelection({ x: 1, y: 2, width: 30, height: 40, feather: 0, coverageBps: 10_001 })).toBeNull();
    expect(withSelection({ x: 1, y: 2, width: 30, height: 40, feather: 0, coverageBps: 12.5 })).toBeNull();
    expect(withSelection({ x: 1, y: 2, width: 30, height: 40, feather: 0, coverageBps: -1 })).toBeNull();
  });
});

describe('checkpoint-diff CIEDE2000 pair (ADR 0031)', () => {
  const receipt = (metrics: Record<string, number>) => ({
    ...feedbackRequest(),
    checkpointDiffResults: [{
      actionId: 'diff-1',
      observationDigest: hash('a'),
      result: {
        version: 'checkpoint-diff-v1', algorithm: 'srgb8-rgba-absolute-v1', scope: 'document',
        samplerVersion: 'srgb8-rgba-absolute-v1', documentWidth: 64, documentHeight: 64,
        baselineRevision: 1, baselinePreviewDigest: hash('e'), revision: 2, previewDigest: hash('f'),
        metrics,
      },
    }],
  });
  const base = { 'changed-pixel-coverage': 250, 'mean-absolute-rgba-delta': 40, 'max-absolute-rgba-delta': 900 };

  it('parses receipts with and without the optional pair', () => {
    expect(parseAgentTurnRequestV1(receipt(base))).not.toBeNull();
    const parsed = parseAgentTurnRequestV1(receipt({ ...base, 'mean-delta-e': 120, 'p95-delta-e': 480 }));
    expect(parsed).not.toBeNull();
    expect(parsed!.checkpointDiffResults![0]!.result.metrics).toMatchObject({ 'mean-delta-e': 120, 'p95-delta-e': 480 });
  });

  it('refuses a half pair, out-of-domain values, and unknown metric keys', () => {
    expect(parseAgentTurnRequestV1(receipt({ ...base, 'mean-delta-e': 120 }))).toBeNull();
    expect(parseAgentTurnRequestV1(receipt({ ...base, 'p95-delta-e': 480 }))).toBeNull();
    expect(parseAgentTurnRequestV1(receipt({ ...base, 'mean-delta-e': 10_001, 'p95-delta-e': 480 }))).toBeNull();
    expect(parseAgentTurnRequestV1(receipt({ ...base, 'mean-delta-e': 120, 'p95-delta-e': 480, invented: 1 }))).toBeNull();
  });
});

describe('previewManifest (ADR 0033)', () => {
  const manifest = () => ({
    parts: [
      { role: 'before', width: 1024, height: 768 },
      { role: 'after', width: 1, height: 1 },
      { role: 'diff', width: 1024, height: 768 },
    ],
    document: { width: 4096, height: 3072 },
  });

  it('parses a labeled multi-part manifest and an optional crop with its rect', () => {
    expect(parseAgentPreviewManifestV1(manifest())).toEqual(manifest());
    const withCrop = {
      parts: [...manifest().parts, { role: 'crop', width: 1024, height: 1024 }],
      document: manifest().document,
      cropRect: { x: 100, y: 200, width: 1024, height: 1024 },
    };
    expect(parseAgentPreviewManifestV1(withCrop)).toEqual(withCrop);
  });

  it('fails closed on role, bound, and crop-pairing violations', () => {
    expect(parseAgentPreviewManifestV1({ ...manifest(), parts: [] })).toBeNull();
    expect(parseAgentPreviewManifestV1({ ...manifest(), parts: [{ role: 'collage', width: 10, height: 10 }] })).toBeNull();
    expect(parseAgentPreviewManifestV1({ ...manifest(), parts: [{ role: 'before', width: 1025, height: 10 }] })).toBeNull();
    const duplicate = { ...manifest(), parts: [manifest().parts[0], manifest().parts[0]] };
    expect(parseAgentPreviewManifestV1(duplicate)).toBeNull();
    // A crop part demands a rect, and a rect demands a crop part.
    expect(parseAgentPreviewManifestV1({ ...manifest(), parts: [{ role: 'crop', width: 512, height: 512 }] })).toBeNull();
    expect(parseAgentPreviewManifestV1({ ...manifest(), cropRect: { x: 0, y: 0, width: 10, height: 10 } })).toBeNull();
    // The rect must stay inside the stated document mapping.
    expect(parseAgentPreviewManifestV1({
      parts: [{ role: 'crop', width: 512, height: 512 }],
      document: { width: 400, height: 400 },
      cropRect: { x: 0, y: 0, width: 512, height: 512 },
    })).toBeNull();
    expect(parseAgentPreviewManifestV1({ ...manifest(), extra: true })).toBeNull();
  });

  it('rides the observation only under the preview consent gate', () => {
    const request = feedbackRequest();
    const observation = request.observation as Record<string, unknown>;
    observation.preview = PREVIEW;
    observation.previewManifest = {
      document: manifest().document,
      parts: [{ role: 'after', width: 1, height: 1 }],
    };
    // Without preview consent (allowPreview=false), a manifest is refused.
    expect(parseAgentTurnRequestV1(request)).toBeNull();
    // Under consent the manifest parses; its document mapping must match the
    // summary when one exists (none here — localBinding is null).
    const parsed = parseAgentTurnRequestV1(request, true);
    expect(parsed).not.toBeNull();
    expect(parsed!.observation.previewManifest).toEqual(observation.previewManifest);
  });
});

describe('previewParts and the visual-check rect (ADR 0033)', () => {
  const TINY_PNG_DATA_URL =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL5HgAAAABJRU5ErkJggg==';
  const part = (role: string) => ({
    role,
    dataUrl: TINY_PNG_DATA_URL,
    sha256: hash('e'),
    byteLength: 70,
    width: 1,
    height: 1,
  });
  const partManifest = () => ({
    parts: [
      { role: 'before', width: 1, height: 1 },
      { role: 'after', width: 1, height: 1 },
      { role: 'diff', width: 1, height: 1 },
    ],
    document: { width: 4096, height: 3072 },
  });
  const partsRequest = () => {
    const request = feedbackRequest();
    (request.observation as Record<string, unknown>).previewManifest = partManifest();
    (request.observation as Record<string, unknown>).preview = PREVIEW;
    request.previewParts = [part('before'), part('diff')];
    return request;
  };

  it('rides the request only under preview consent and only beside a manifest that states it', () => {
    const parsed = parseAgentTurnRequestV1(partsRequest(), true);
    expect(parsed).not.toBeNull();
    expect(parsed!.previewParts).toEqual([part('before'), part('diff')]);
    // JSON round trip through the same reader is byte-stable.
    expect(parseAgentTurnRequestV1(JSON.parse(JSON.stringify(parsed)), true)).toEqual(parsed);
    // Without the consent gate the parts are refused, not dropped.
    expect(parseAgentTurnRequestV1(partsRequest())).toBeNull();
    // Without a manifest there is no honest statement of what rides.
    const bare = feedbackRequest();
    bare.previewParts = [part('before')];
    expect(parseAgentTurnRequestV1(bare, true)).toBeNull();
  });

  it('fails closed on unstated roles, dimension mismatches, duplicates, and caps', () => {
    const unstated = partsRequest();
    unstated.previewParts = [part('crop')];
    expect(parseAgentTurnRequestV1(unstated, true)).toBeNull();
    const mismatched = partsRequest();
    mismatched.previewParts = [{ ...part('before'), width: 2 }];
    expect(parseAgentTurnRequestV1(mismatched, true)).toBeNull();
    const duplicated = partsRequest();
    duplicated.previewParts = [part('before'), part('before')];
    expect(parseAgentTurnRequestV1(duplicated, true)).toBeNull();
    const overCap = partsRequest();
    overCap.previewParts = [part('before'), part('before'), part('diff'), part('crop')];
    expect(parseAgentTurnRequestV1(overCap, true)).toBeNull();
    const empty = partsRequest();
    empty.previewParts = [];
    expect(parseAgentTurnRequestV1(empty, true)).toBeNull();
    const missingExtra = partsRequest();
    missingExtra.previewParts = [part('before')];
    expect(parseAgentTurnRequestV1(missingExtra, true)).toBeNull();
    const substitutedPrimary = partsRequest();
    substitutedPrimary.previewParts = [part('after'), part('diff')];
    expect(parseAgentTurnRequestV1(substitutedPrimary, true)).toBeNull();
    const duplicatePrimary = partsRequest();
    (duplicatePrimary.observation as Record<string, unknown>).previewManifest = {
      ...partManifest(),
      parts: [...partManifest().parts, { role: 'current', width: 1, height: 1 }],
    };
    expect(parseAgentTurnRequestV1(duplicatePrimary, true)).toBeNull();
  });

  it('binds each sent extra part metadata into the observation digest', async () => {
    const parsed = parseAgentTurnRequestV1(partsRequest(), true)!;
    const first = await fingerprintAgentObservationV1(parsed.observation, parsed.previewParts!);
    const substitutedDigest = await fingerprintAgentObservationV1(parsed.observation, [
      { ...parsed.previewParts![0]!, sha256: hash('f') },
      parsed.previewParts![1]!,
    ]);
    expect(substitutedDigest.observationDigest).not.toBe(first.observationDigest);
  });

  it('parses the optional visual-check close-up rect and refuses malformed rects', async () => {
    const { parseAgentProposalV1 } = await import('./agentRunProtocol');
    expect(parseAgentProposalV1({ kind: 'visual-check', reasonCode: 'verify-result' }))
      .toEqual({ kind: 'visual-check', reasonCode: 'verify-result' });
    expect(parseAgentProposalV1({
      kind: 'visual-check', reasonCode: 'verify-result',
      rect: { x: 10, y: 20, width: 300, height: 200 },
    })).toEqual({
      kind: 'visual-check', reasonCode: 'verify-result',
      rect: { x: 10, y: 20, width: 300, height: 200 },
    });
    expect(parseAgentProposalV1({ kind: 'visual-check', reasonCode: 'verify-result', rect: { x: -1, y: 0, width: 10, height: 10 } })).toBeNull();
    expect(parseAgentProposalV1({ kind: 'visual-check', reasonCode: 'verify-result', rect: { x: 0, y: 0, width: 0, height: 10 } })).toBeNull();
    expect(parseAgentProposalV1({ kind: 'visual-check', reasonCode: 'verify-result', rect: { x: 0.5, y: 0, width: 10, height: 10 } })).toBeNull();
    expect(parseAgentProposalV1({ kind: 'visual-check', reasonCode: 'verify-result', rect: { x: 0, y: 0, width: 10 } })).toBeNull();
    expect(parseAgentProposalV1({ kind: 'visual-check', reasonCode: 'verify-result', rect: { x: 0, y: 0, width: 10, height: 10, extra: 1 } })).toBeNull();
  });
});
