import { describe, expect, it, vi } from 'vitest';
import type { CreativeCandidateRecordV1, CreativeCorrectionCompileContextV1 } from './creativeSessionTypes';
import { borrowCreativeReferenceTemperatureV1 } from './referenceBorrow';

function fixture(): CreativeCorrectionCompileContextV1 {
  const source = { documentId: 'photo', revision: 2, generation: 1, resourceGeneration: 1, snapshotId: 'snapshot' };
  const ownership = {
    semanticEditId: 'temperature', referenceCandidateId: 'original', operation: 'color-temperature' as const,
    baseLayerId: 'base', baseEffectId: 'base-effect', correctionLayerId: 'correction',
    correctionEffectId: 'correction-effect', regionAcceptanceId: 'region', nodeFingerprint: 'node', status: 'candidate' as const,
  };
  const region = {
    acceptanceId: 'region', referenceCandidateId: 'original', source, width: 2, height: 2,
    maskDigest: 'mask', sourceGridMapping: 'identity-v1' as const,
  };
  return {
    source, region, ownership,
    parent: {
      identity: { sessionId: 'session', candidateId: 'latest', parentCandidateId: 'original', referenceCandidateId: 'original', source, intentRevision: 1, sequence: 1 },
      intent: { kind: 'correction', target: 'region', temperaturePermille: 100, tint: 0, preservation: 'keep-complement', semanticEditId: 'temperature', regionAcceptanceId: 'region', parentCandidateId: 'original', referenceCandidateId: 'original' },
      recipeDigest: 'recipe', ownership, region,
    },
  };
}

function previous(context: CreativeCorrectionCompileContextV1): CreativeCandidateRecordV1 {
  return { ...context.parent, identity: { ...context.parent.identity, candidateId: 'earlier' } };
}

describe('same-document temperature borrowing', () => {
  it('borrows the exact selected scalar while retaining current parent, region and frozen reference', () => {
    const context = fixture();
    const selected = previous(context);
    const read = vi.fn(() => -120);
    const result = borrowCreativeReferenceTemperatureV1('earlier', [selected], context, read);
    expect(read).toHaveBeenCalledWith(selected);
    expect(result).toEqual({ code: 'compiled', request: {
      kind: 'correction', target: 'region', temperaturePermille: -120, tint: 0,
      preservation: 'keep-complement', semanticEditId: 'temperature', regionAcceptanceId: 'region',
      parentCandidateId: 'latest', referenceCandidateId: 'original',
    } });
    expect(context.parent.intent.kind === 'correction' && context.parent.intent.temperaturePermille).toBe(100);
  });

  it('refuses missing or ambiguous candidate IDs before reading any value', () => {
    const context = fixture();
    const selected = previous(context);
    const read = vi.fn(() => 100);
    for (const candidates of [[], [selected, selected]]) {
      expect(borrowCreativeReferenceTemperatureV1('earlier', candidates, context, read)).toEqual({ code: 'refused', reason: 'stale-reference' });
    }
    expect(read).not.toHaveBeenCalled();
  });

  it.each(['documentId', 'revision', 'generation', 'resourceGeneration', 'snapshotId'] as const)('refuses changed source %s', (key) => {
    const context = fixture();
    const selected = previous(context);
    const stale = { ...selected, identity: { ...selected.identity, source: { ...selected.identity.source, [key]: typeof selected.identity.source[key] === 'number' ? 999 : 'other' } } };
    expect(borrowCreativeReferenceTemperatureV1('earlier', [stale], context, () => 100)).toEqual({ code: 'refused', reason: 'stale-reference' });
  });

  it('refuses another session, preservation reference, region or semantic edit', () => {
    const context = fixture();
    const selected = previous(context);
    for (const identity of [{ ...selected.identity, sessionId: 'other' }, { ...selected.identity, referenceCandidateId: 'other' }]) {
      expect(borrowCreativeReferenceTemperatureV1('earlier', [{ ...selected, identity }], context, () => 100).code).toBe('refused');
    }
    expect(borrowCreativeReferenceTemperatureV1('earlier', [selected], { ...context, region: { ...context.region, acceptanceId: 'other' } }, () => 100)).toEqual({ code: 'refused', reason: 'stale-region' });
    expect(borrowCreativeReferenceTemperatureV1('earlier', [{ ...selected, ownership: { ...selected.ownership, semanticEditId: 'other' } }], context, () => 100)).toEqual({ code: 'refused', reason: 'ownership-changed' });
  });

  it.each([null, NaN, Infinity, 1001, -1001, 1.5])('refuses unsupported scalar %s', (value) => {
    const context = fixture();
    expect(borrowCreativeReferenceTemperatureV1('earlier', [previous(context)], context, () => value)).toEqual({ code: 'refused', reason: 'unsupported-intent' });
  });
});
