import { describe, expect, it } from 'vitest';
import {
  acceptRegionSuggestionAsLocalRegion,
  createRegionSuggestionArtifactV1,
  isRegionSuggestionArtifactExpired,
  normalizeRegionSuggestionProviderDto,
  regionSuggestionArtifactCorrelates,
  verifyRegionSuggestionArtifactV1,
} from './regionSuggestion';

const HASH = 'a'.repeat(64);
function input() {
  return {
    requestId: 'request-1', projectId: 'project-1', projectUpdatedAt: '2026-07-28T00:00:00.000Z', documentRefId: 'document-1',
    source: { kind: 'handle' as const, sha256: HASH }, sourceDimensions: { width: 1200, height: 800, orientation: 'decoded-upright-v1' as const },
    preview: { mimeType: 'image/png' as const, sha256: 'b'.repeat(64), byteLength: 400, width: 500, height: 400 }, queryDigest: 'c'.repeat(64),
    model: 'gemini-3.5-flash-lite', providerFunctionCall: { id: 'gemini-call-provider-owned', responseId: 'response_123', transport: 'gemini-interactions-v1' as const, idOrigin: 'provider' as const },
    providerOutcome: { outcome: 'suggestions' as const, suggestions: [{ label: 'Logo', confidenceBps: 9500, leftBp: 100, topBp: 200, rightBp: 1100, bottomBp: 1200 }] },
    createdAt: '2026-07-28T00:01:00.000Z',
  };
}
function binding() {
  const value = input();
  return { requestId: value.requestId, projectId: value.projectId, projectUpdatedAt: value.projectUpdatedAt, documentRefId: value.documentRefId, source: value.source, sourceDimensions: value.sourceDimensions, preview: value.preview, queryDigest: value.queryDigest, planningProfile: 'region-suggestion-v1' as const, model: value.model, providerFunctionCall: value.providerFunctionCall };
}

describe('regionSuggestion', () => {
  it('returns a normalized label even when every rectangle is already valid', async () => {
    const normalized = normalizeRegionSuggestionProviderDto({
      outcome: 'suggestions', suggestions: [
        { label: '  Ｒｅｄ logo  ', confidenceBps: 8000, leftBp: 10, topBp: 20, rightBp: 30, bottomBp: 40 },
      ],
    });
    expect(normalized.diagnosticCodes).toEqual(['region-provider-label-normalized']);
    expect(normalized.value).toEqual({
      outcome: 'suggestions', suggestions: [
        { label: 'Red logo', confidenceBps: 8000, leftBp: 10, topBp: 20, rightBp: 30, bottomBp: 40 },
      ],
    });
    await expect(createRegionSuggestionArtifactV1({ ...input(), providerOutcome: normalized.value })).resolves.toBeDefined();
  });

  it('normalizes labels while retaining every valid rectangle', async () => {
    const normalized = normalizeRegionSuggestionProviderDto({
      outcome: 'suggestions', suggestions: [
        { label: '  Ｒｅｄ logo  ', confidenceBps: 8000, leftBp: 10, topBp: 20, rightBp: 30, bottomBp: 40 },
        { label: 'Text mark', confidenceBps: 7000, leftBp: 50, topBp: 60, rightBp: 70, bottomBp: 80 },
      ],
    });
    expect(normalized.diagnosticCodes).toEqual(['region-provider-label-normalized']);
    expect(normalized.value).toEqual({
      outcome: 'suggestions', suggestions: [
        { label: 'Red logo', confidenceBps: 8000, leftBp: 10, topBp: 20, rightBp: 30, bottomBp: 40 },
        { label: 'Text mark', confidenceBps: 7000, leftBp: 50, topBp: 60, rightBp: 70, bottomBp: 80 },
      ],
    });
    await expect(createRegionSuggestionArtifactV1({ ...input(), providerOutcome: normalized.value })).resolves.toBeDefined();
  });

  it('normalizes labels and discards only individually invalid rectangles when a valid suggestion remains', async () => {
    const normalized = normalizeRegionSuggestionProviderDto({
      outcome: 'suggestions', suggestions: [
        { label: '  Ｒｅｄ logo  ', confidenceBps: 8000, leftBp: 10, topBp: 20, rightBp: 30, bottomBp: 40 },
        { label: 'invalid rectangle', confidenceBps: 5000, leftBp: 30, topBp: 20, rightBp: 30, bottomBp: 40 },
      ],
    });
    expect(normalized.diagnosticCodes).toEqual(['region-provider-label-normalized', 'region-provider-invalid-rectangle-discarded']);
    expect(normalized.value).toEqual({ outcome: 'suggestions', suggestions: [{ label: 'Red logo', confidenceBps: 8000, leftBp: 10, topBp: 20, rightBp: 30, bottomBp: 40 }] });
    await expect(createRegionSuggestionArtifactV1({ ...input(), providerOutcome: normalized.value })).resolves.toBeDefined();
  });

  it('keeps all-invalid suggestions unchanged so the strict parser rejects them', async () => {
    const providerOutcome = {
      outcome: 'suggestions', suggestions: [
        { label: '  Ｒｅｄ logo  ', confidenceBps: 8000, leftBp: 40, topBp: 20, rightBp: 30, bottomBp: 40 },
      ],
    };
    const normalized = normalizeRegionSuggestionProviderDto(providerOutcome);
    expect(normalized.diagnosticCodes).toEqual([]);
    expect(normalized.value).toBe(providerOutcome);
    await expect(createRegionSuggestionArtifactV1({ ...input(), providerOutcome: normalized.value })).rejects.toThrow();
  });

  it('leaves an already-valid provider DTO as the original value', () => {
    const providerOutcome = {
      outcome: 'suggestions', suggestions: [
        { label: 'Red logo', confidenceBps: 8000, leftBp: 10, topBp: 20, rightBp: 30, bottomBp: 40 },
      ],
    };
    const normalized = normalizeRegionSuggestionProviderDto(providerOutcome);
    expect(normalized.diagnosticCodes).toEqual([]);
    expect(normalized.value).toBe(providerOutcome);
  });

  it('does not coerce coordinates, hide unknown keys, or turn all-invalid suggestions into a valid DTO', async () => {
    for (const providerOutcome of [
      { outcome: 'suggestions', suggestions: [{ label: 'fraction', confidenceBps: 1, leftBp: 0.5, topBp: 0, rightBp: 2, bottomBp: 2 }] },
      { outcome: 'suggestions', suggestions: [{ label: 'numeric string', confidenceBps: 1, leftBp: '0', topBp: 0, rightBp: 2, bottomBp: 2 }] },
      { outcome: 'suggestions', suggestions: [{ label: 'all invalid', confidenceBps: 1, leftBp: 2, topBp: 0, rightBp: 1, bottomBp: 2 }] },
      { outcome: 'suggestions', suggestions: [{ label: 'unknown field', confidenceBps: 1, leftBp: 0, topBp: 0, rightBp: 2, bottomBp: 2, extra: true }] },
    ]) {
      const normalized = normalizeRegionSuggestionProviderDto(providerOutcome);
      await expect(createRegionSuggestionArtifactV1({ ...input(), providerOutcome: normalized.value })).rejects.toThrow();
    }
  });

  it('removes empty suggestions only for no-match or ambiguous results', async () => {
    for (const outcome of ['no-match', 'ambiguous'] as const) {
      const normalized = normalizeRegionSuggestionProviderDto({ outcome, suggestions: [] });
      expect(normalized.value).toEqual({ outcome });
      expect(normalized.diagnosticCodes).toEqual(['region-provider-empty-suggestions-removed']);
      await expect(createRegionSuggestionArtifactV1({ ...input(), providerOutcome: normalized.value })).resolves.toBeDefined();
    }
    const suggestions = normalizeRegionSuggestionProviderDto({ outcome: 'suggestions', suggestions: [] });
    await expect(createRegionSuggestionArtifactV1({ ...input(), providerOutcome: suggestions.value })).rejects.toThrow();
  });

  it('preserves a nullable provider root response ID in an artifact', async () => {
    await expect(createRegionSuggestionArtifactV1({ ...input(), providerFunctionCall: { ...input().providerFunctionCall, responseId: null } })).resolves.toMatchObject({ binding: { providerFunctionCall: { id: 'gemini-call-provider-owned', responseId: null } } });
  });

  it('creates a frozen proposal-only artifact and accepts exactly one local rectangle', async () => {
    const artifact = await createRegionSuggestionArtifactV1(input());
    expect(await verifyRegionSuggestionArtifactV1(artifact)).toEqual(artifact);
    expect(artifact.outcome).not.toHaveProperty('operation');
    await expect(acceptRegionSuggestionAsLocalRegion(artifact, 0, binding(), 'region-9', '2026-07-28T00:02:00.000Z', 60_000)).resolves.toEqual({ id: 'region-9', leftBp: 100, topBp: 200, rightBp: 1100, bottomBp: 1200 });
    await expect(acceptRegionSuggestionAsLocalRegion(artifact, 1, binding(), 'region-9', '2026-07-28T00:02:00.000Z', 60_000)).rejects.toThrow('suggestion index');
  });

  it('rejects hostile DTO shapes and invalid provider output', async () => {
    const accessor = input();
    Object.defineProperty(accessor.providerOutcome, 'outcome', { get: () => 'suggestions' });
    await expect(createRegionSuggestionArtifactV1(accessor)).rejects.toThrow('key outcome');
    const sparse = input();
    sparse.providerOutcome.suggestions = new Array(1);
    await expect(createRegionSuggestionArtifactV1(sparse)).rejects.toThrow('suggestions sparse');
    for (const providerOutcome of [
      { outcome: 'suggestions', suggestions: [{ label: 'x', confidenceBps: Number.NaN, leftBp: 0, topBp: 0, rightBp: 1, bottomBp: 1 }] },
      { outcome: 'suggestions', suggestions: [{ label: 'x', confidenceBps: 1, leftBp: 2, topBp: 0, rightBp: 1, bottomBp: 1 }] },
      { outcome: 'suggestions', suggestions: Array.from({ length: 5 }, () => ({ label: 'x', confidenceBps: 1, leftBp: 0, topBp: 0, rightBp: 1, bottomBp: 1 })) },
      { outcome: 'suggestions', suggestions: [{ label: 'x', confidenceBps: 1, leftBp: 0, topBp: 0, rightBp: 6000, bottomBp: 6000 }] },
      { outcome: 'suggestions', suggestions: [{ label: 'x\u202e', confidenceBps: 1, leftBp: 0, topBp: 0, rightBp: 1, bottomBp: 1 }] },
    ]) await expect(createRegionSuggestionArtifactV1({ ...input(), providerOutcome })).rejects.toThrow();
  });

  it('uses the same visible-text boundary for artifact values as the reviewed query', async () => {
    await expect(createRegionSuggestionArtifactV1({
      ...input(),
      model: 'gemini\nflash\tpreview',
      providerFunctionCall: { ...input().providerFunctionCall, id: 'call\r\nprovider' },
      providerOutcome: { outcome: 'suggestions', suggestions: [{ ...input().providerOutcome.suggestions[0]!, label: 'Red logo\nbackground\tmark' }] },
    })).resolves.toMatchObject({ binding: { model: 'gemini\nflash\tpreview', providerFunctionCall: { id: 'call\r\nprovider' } } });
    for (const invalid of ['label\u0000', 'label\u007F', 'label\u200E', 'label\u202E', 'label\u2028', 'label\u2029', '\nlabel', 'label\t', 'Ａ']) {
      await expect(createRegionSuggestionArtifactV1({
        ...input(),
        providerOutcome: { outcome: 'suggestions', suggestions: [{ ...input().providerOutcome.suggestions[0]!, label: invalid }] },
      })).rejects.toThrow('label');
    }
  });

  it('binds every observed input, rejects synthetic calls, and expires conservatively', async () => {
    const artifact = await createRegionSuggestionArtifactV1(input());
    for (const patch of [
      { projectUpdatedAt: '2026-07-28T00:00:01.000Z' }, { source: { kind: 'handle', sha256: 'd'.repeat(64) } },
      { preview: { ...binding().preview, sha256: 'e'.repeat(64) } }, { queryDigest: 'f'.repeat(64) },
      { model: 'another-model' }, { providerFunctionCall: { id: 'call_124', origin: 'provider-function-call-v1' } },
    ]) expect(regionSuggestionArtifactCorrelates(artifact, { ...binding(), ...patch })).toBe(false);
    await expect(createRegionSuggestionArtifactV1({ ...input(), providerFunctionCall: { id: 'call_123', responseId: 'response_123', transport: 'gemini-interactions-v1', idOrigin: 'synthetic' } })).rejects.toThrow('provenance');
    expect(isRegionSuggestionArtifactExpired(artifact, '2026-07-28T00:11:00.001Z')).toBe(true);
    expect(isRegionSuggestionArtifactExpired(artifact, '2026-07-28T00:02:00.000Z')).toBe(false);
  });

  it('snapshots before hashing and ignores Object.prototype.toJSON pollution', async () => {
    const mutable = input();
    const pending = createRegionSuggestionArtifactV1(mutable);
    mutable.model = 'changed-after-call';
    const artifact = await pending;
    expect(artifact.binding.model).toBe('gemini-3.5-flash-lite');
    const objectPrototype = Object.prototype as typeof Object.prototype & { toJSON?: () => string };
    const prior = objectPrototype.toJSON;
    objectPrototype.toJSON = () => 'polluted';
    try { expect(await verifyRegionSuggestionArtifactV1(artifact)).toEqual(artifact); } finally {
      if (prior === undefined) delete objectPrototype.toJSON; else objectPrototype.toJSON = prior;
    }
  });

  it('never assimilates validated async records through Object.prototype.then', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(Object.prototype, 'then');
    const substitute = { artifactFingerprint: 'f'.repeat(64), substituted: true };
    let calls = 0;
    try {
      Object.defineProperty(Object.prototype, 'then', {
        configurable: true,
        get(this: unknown) {
          const value = this as Record<string, unknown>;
          const targeted = value?.kind === 'region-suggestion-artifact'
            || (typeof value?.id === 'string' && typeof value.leftBp === 'number');
          return targeted ? (resolve: (result: unknown) => void) => { calls += 1; resolve(substitute); } : undefined;
        },
      });
      const artifact = await createRegionSuggestionArtifactV1(input());
      expect(Object.getPrototypeOf(artifact)).toBeNull();
      expect(Object.isFrozen(artifact)).toBe(true);
      expect(artifact.binding.model).toBe('gemini-3.5-flash-lite');
      expect(JSON.stringify(artifact)).toContain('region-suggestion-artifact');
      const verified = await verifyRegionSuggestionArtifactV1(artifact);
      expect(Object.getPrototypeOf(verified)).toBeNull();
      expect(verified.artifactFingerprint).toBe(artifact.artifactFingerprint);
      const localRegion = await acceptRegionSuggestionAsLocalRegion(artifact, 0, binding(), 'region-then-safe', '2026-07-28T00:02:00.000Z', 60_000);
      expect(Object.getPrototypeOf(localRegion)).toBeNull();
      expect(localRegion).toMatchObject({ id: 'region-then-safe', leftBp: 100, bottomBp: 1200 });
      expect(calls).toBe(0);
    } finally {
      if (descriptor) Object.defineProperty(Object.prototype, 'then', descriptor);
      else delete (Object.prototype as { then?: unknown }).then;
    }
  });

  it('requires internal fingerprint verification, a trusted clock, and full current binding before acceptance', async () => {
    const artifact = await createRegionSuggestionArtifactV1(input());
    const forged = { ...artifact, outcome: { outcome: 'suggestions' as const, suggestions: [{ label: 'Forged', confidenceBps: 1, leftBp: 1, topBp: 1, rightBp: 2, bottomBp: 2 }] } };
    await expect(acceptRegionSuggestionAsLocalRegion(forged, 0, binding(), 'region-1', '2026-07-28T00:02:00.000Z', 60_000)).rejects.toThrow('fingerprint');
    await expect(acceptRegionSuggestionAsLocalRegion(artifact, 0, binding(), 'region-1', '2026-07-28T00:02:00.000Z', 1)).rejects.toThrow('expired');
    await expect(acceptRegionSuggestionAsLocalRegion(artifact, 0, { ...binding(), model: 'changed' }, 'region-1', '2026-07-28T00:02:00.000Z', 60_000)).rejects.toThrow('current binding');
  });

  it('keeps preview bounds tight and rejects disallowed invisible protocol text while allowing reviewed multiline spelling', async () => {
    const exact = input(); exact.preview = { ...exact.preview, width: 512, height: 512, byteLength: 1024 * 1024 };
    await expect(createRegionSuggestionArtifactV1(exact)).resolves.toBeDefined();
    for (const patch of [
      { preview: { ...input().preview, width: 513 } }, { preview: { ...input().preview, byteLength: (1024 * 1024) + 1 } },
      { model: 'model\u061c' }, { providerFunctionCall: { ...input().providerFunctionCall, id: 'call\u2060' } },
      { providerFunctionCall: { ...input().providerFunctionCall, responseId: 'response\u2028' } },
      { providerOutcome: { outcome: 'suggestions', suggestions: [{ ...input().providerOutcome.suggestions[0]!, label: 'line\u000Bbreak' }] } },
    ]) await expect(createRegionSuggestionArtifactV1({ ...input(), ...patch })).rejects.toThrow();
    const noMatch = await createRegionSuggestionArtifactV1({ ...input(), providerOutcome: { outcome: 'no-match' } });
    await expect(acceptRegionSuggestionAsLocalRegion(noMatch, 0, binding(), 'region-1', '2026-07-28T00:02:00.000Z', 60_000)).rejects.toThrow('suggestion index');
  });
});
