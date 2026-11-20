import { describe, expect, it } from 'vitest';
import {
  capabilityAuthoringRecipientDisplayName,
  isProjectCapabilityAuthoringRunId,
  parseProjectCapabilityAuthoringReceipt,
  parseProjectCapabilityAuthoringSpend,
  parseProjectCapabilityAuthoringStatus,
  parseProjectCapabilityAuthoringTurnRequest,
  parseProjectCapabilityAuthoringTurnResult,
  PROJECT_CAPABILITY_AUTHORING,
  type ProjectCapabilityAuthoringTurnRequest,
} from './capabilityAuthoringProtocol';

const RUN_ID = '11111111-2222-3333-4444-555555555555';
const TASK_DIGEST = 'a'.repeat(64);
const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function validRequest(overrides: Partial<ProjectCapabilityAuthoringTurnRequest> = {}): ProjectCapabilityAuthoringTurnRequest {
  return {
    version: PROJECT_CAPABILITY_AUTHORING.version,
    runId: RUN_ID,
    taskDigest: TASK_DIGEST,
    attempt: 1,
    maxAttempts: 4,
    recipient: 'openai',
    capMicros: PROJECT_CAPABILITY_AUTHORING.capMicros,
    confirmed: true,
    shareThumbnails: false,
    languageVersion: 'capability-js-v1',
    stdRevision: 'capability-std-v2',
    languageReference: 'Language: capability-js-v1',
    task: {
      kind: 'verdict',
      sentence: 'Hold sheets of numbers and loose mounting kits.',
      outputKind: 'verdict',
      useSetSummary: false,
    },
    samples: [
      {
        photoId: 'sample-1',
        width: 1000,
        height: 1000,
        expected: { kind: 'verdict', pass: true, allowedReasonCodes: [] },
      },
      {
        photoId: 'sample-2',
        width: 800,
        height: 800,
        expected: { kind: 'verdict', pass: false, allowedReasonCodes: [3] },
      },
    ],
    previousAttempt: null,
    ...overrides,
  };
}

describe('capabilityAuthoringProtocol', () => {
  it('accepts a valid confirmed turn request without thumbnails and supports all engine recipients', () => {
    for (const recipient of ['openai', 'gemini', 'codex-cli', 'claude-cli', 'agy-cli'] as const) {
      const parsed = parseProjectCapabilityAuthoringTurnRequest(validRequest({ recipient }));
      expect(parsed?.recipient).toBe(recipient);
      expect(parsed?.shareThumbnails).toBe(false);
      expect(parsed?.sampleThumbnails).toBeUndefined();
    }
    expect(capabilityAuthoringRecipientDisplayName('codex-cli')).toBe('OpenAI via Codex');
    expect(capabilityAuthoringRecipientDisplayName('agy-cli')).toBe('Google via Antigravity');
    expect(capabilityAuthoringRecipientDisplayName('openai')).toBe('OpenAI');
  });

  it('rejects unconfirmed requests, unknown keys, and any heldOut fields anywhere in the payload', () => {
    expect(parseProjectCapabilityAuthoringTurnRequest({ ...validRequest(), confirmed: false })).toBeNull();
    expect(parseProjectCapabilityAuthoringTurnRequest({ ...validRequest(), extra: 1 })).toBeNull();
    expect(parseProjectCapabilityAuthoringTurnRequest({ ...validRequest(), heldOut: [] })).toBeNull();
    expect(parseProjectCapabilityAuthoringTurnRequest({
      ...validRequest(),
      samples: [
        { ...validRequest().samples[0]!, heldOutDigest: 'b'.repeat(64) },
      ],
    })).toBeNull();
    expect(parseProjectCapabilityAuthoringTurnRequest({
      ...validRequest(),
      task: { ...validRequest().task, held_out_count: 3 },
    })).toBeNull();
  });

  it('enforces opt-in sample thumbnails and rejects thumbnails when shareThumbnails is false or >256 px', () => {
    const thumbs = [
      { photoId: 'sample-1', width: 256, height: 256, dataUrl: TINY_PNG },
      { photoId: 'sample-2', width: 200, height: 256, dataUrl: TINY_PNG },
    ];
    // Forbidden when shareThumbnails === false
    expect(parseProjectCapabilityAuthoringTurnRequest({
      ...validRequest({ shareThumbnails: false }),
      sampleThumbnails: thumbs,
    })).toBeNull();

    // Required when shareThumbnails === true
    expect(parseProjectCapabilityAuthoringTurnRequest(validRequest({ shareThumbnails: true }))).toBeNull();

    // Valid when shareThumbnails === true and <= 256 px matching samples
    const parsed = parseProjectCapabilityAuthoringTurnRequest(validRequest({
      shareThumbnails: true,
      sampleThumbnails: thumbs,
    }));
    expect(parsed?.sampleThumbnails).toHaveLength(2);

    // Rejects > 256 px edge
    expect(parseProjectCapabilityAuthoringTurnRequest(validRequest({
      shareThumbnails: true,
      sampleThumbnails: [
        { photoId: 'sample-1', width: 257, height: 256, dataUrl: TINY_PNG },
        { photoId: 'sample-2', width: 200, height: 256, dataUrl: TINY_PNG },
      ],
    }))).toBeNull();

    // Rejects photoId mismatch
    expect(parseProjectCapabilityAuthoringTurnRequest(validRequest({
      shareThumbnails: true,
      sampleThumbnails: [
        { photoId: 'held-out-1', width: 64, height: 64, dataUrl: TINY_PNG },
        { photoId: 'sample-2', width: 64, height: 64, dataUrl: TINY_PNG },
      ],
    }))).toBeNull();
  });

  it('rejects >4 attempts, capMicros above limit, and credentials', () => {
    expect(parseProjectCapabilityAuthoringTurnRequest(validRequest({ maxAttempts: 5 }))).toBeNull();
    expect(parseProjectCapabilityAuthoringTurnRequest(validRequest({ attempt: 5 }))).toBeNull();
    expect(parseProjectCapabilityAuthoringTurnRequest(validRequest({
      capMicros: PROJECT_CAPABILITY_AUTHORING.capMicros + 1,
    }))).toBeNull();
    expect(parseProjectCapabilityAuthoringTurnRequest(validRequest({
      task: {
        ...validRequest().task,
        sentence: 'Use sk-1234567890abcdefghij1234567890 to filter photos',
      },
    }))).toBeNull();
  });

  it('accepts valid sample feedback on attempt > 1 and rejects feedback on attempt 1', () => {
    const feedback = {
      attempt: 1,
      outcome: 'score-failed' as const,
      sampleScores: [
        {
          photoId: 'sample-1',
          passed: true,
          score: { kind: 'verdict' as const, passed: true, actualPass: true, expectedPass: true, reasonCode: 0, failureReason: null },
          fuelUsed: 1200,
          usedBytes: 64,
        },
        {
          photoId: 'sample-2',
          passed: false,
          score: { kind: 'verdict' as const, passed: false, actualPass: true, expectedPass: false, reasonCode: 0, failureReason: 'expected-fail' },
          fuelUsed: 1200,
          usedBytes: 64,
        },
      ],
    };
    expect(parseProjectCapabilityAuthoringTurnRequest(validRequest({ attempt: 1, previousAttempt: feedback }))).toBeNull();
    const turn2 = parseProjectCapabilityAuthoringTurnRequest(validRequest({ attempt: 2, previousAttempt: feedback }));
    expect(turn2?.attempt).toBe(2);
    expect(turn2?.previousAttempt?.outcome).toBe('score-failed');
  });

  it('parses status, spend, receipt, and turn results strictly', () => {
    expect(isProjectCapabilityAuthoringRunId(RUN_ID)).toBe(true);
    expect(isProjectCapabilityAuthoringRunId('not-a-uuid')).toBe(false);

    expect(parseProjectCapabilityAuthoringStatus({
      version: PROJECT_CAPABILITY_AUTHORING.version,
      ready: true,
      recipient: 'agy-cli',
      model: 'gemini-4-neon-low',
    })).toEqual({
      version: PROJECT_CAPABILITY_AUTHORING.version,
      ready: true,
      recipient: 'agy-cli',
      model: 'gemini-4-neon-low',
    });
    // ready: true MUST name its actual recipient
    expect(parseProjectCapabilityAuthoringStatus({
      version: PROJECT_CAPABILITY_AUTHORING.version,
      ready: true,
    })).toBeNull();

    const spend = { calls: 2, actualMicros: 180_000, unsettledMicros: 0 };
    expect(parseProjectCapabilityAuthoringSpend(spend)).toEqual(spend);
    expect(parseProjectCapabilityAuthoringReceipt({ active: false, spend })).toEqual({ active: false, spend });
    expect(parseProjectCapabilityAuthoringTurnResult({
      status: 'proposed',
      source: 'function run(photo, std, summary) { const o = std.u8(2); o[0] = 1; o[1] = 0; return o; }',
      model: 'gpt-6.2-sol',
      spend,
    })?.status).toBe('proposed');
    expect(parseProjectCapabilityAuthoringTurnResult({
      status: 'cap-exceeded',
      spend,
    })).toEqual({ status: 'cap-exceeded', spend });
    expect(parseProjectCapabilityAuthoringTurnResult({
      status: 'cap-exceeded',
      source: 'leaked',
      spend,
    })).toBeNull();
  });
});
