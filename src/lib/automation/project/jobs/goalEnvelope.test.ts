import { describe, expect, it } from 'vitest';
import { fingerprintAdaptiveGoalEnvelopeV1, parseAdaptiveGoalEnvelopeV1 } from './goalEnvelope';
const d = 'a'.repeat(64);
const envelope = { version: 'adaptive-goal-envelope-v1', profileId: 'project-l', goalDigest: d, operations: [{ operation: 'set-layer-opacity', parameterBounds: [{ key: 'opacityBps', min: 0, max: 10000, unit: 'basis-points' }] }], requiredPostconditions: [{ metric: 'opacity-basis-points', comparator: 'gte', value: 1, tolerance: 0 }], measurement: { scope: 'active-layer', metrics: ['opacity-basis-points'], maxSamples: 1 }, maxTargets: 1000, maxMutationsPerTarget: 16 } as const;
describe('adaptive goal envelope V1 boundary', () => {
  it('accepts a closed operation and returns an immutable detached DTO', () => { const input = structuredClone(envelope) as unknown as { operations: Array<{ parameterBounds: Array<{ max: number }> }> }; const parsed = parseAdaptiveGoalEnvelopeV1(input)!; input.operations[0].parameterBounds[0].max = 1; expect(parsed.operations[0].parameterBounds[0].max).toBe(10000); expect(Object.isFrozen(parsed.operations[0].parameterBounds)).toBe(true); });
  it('accepts the closed effect operation schema', () => expect(parseAdaptiveGoalEnvelopeV1({ ...envelope, operations: [{ operation: 'set-effect-enabled', parameterBounds: [{ key: 'enabledBps', min: 0, max: 10000, unit: 'boolean' }, { key: 'effectIndex', min: 2, max: 2, unit: 'index' }] }], requiredPostconditions: [{ metric: 'contrast', comparator: 'gte', value: 1, tolerance: 0 }], measurement: { ...envelope.measurement, metrics: ['contrast'] } })?.operations[0].operation).toBe('set-effect-enabled'));
  it('uses descriptor snapshots instead of proxy getter reads', () => { const hostile = new Proxy(envelope, { get: () => { throw new Error('no getter reads'); } }); expect(parseAdaptiveGoalEnvelopeV1(hostile)?.profileId).toBe('project-l'); });
  it('reconstructs a frozen multi-item DTO without invoking poisoned numeric Array prototype setters', () => {
    const input = structuredClone({
      ...envelope,
      operations: [
        envelope.operations[0],
        { operation: 'set-effect-enabled', parameterBounds: [{ key: 'enabledBps', min: 0, max: 10000, unit: 'boolean' }, { key: 'effectIndex', min: 2, max: 2, unit: 'index' }] },
      ],
      requiredPostconditions: [envelope.requiredPostconditions[0], { metric: 'contrast', comparator: 'gte', value: 1, tolerance: 0 }],
      measurement: { ...envelope.measurement, metrics: ['opacity-basis-points', 'contrast'] },
    });
    const originalZero = Object.getOwnPropertyDescriptor(Array.prototype, '0');
    const originalOne = Object.getOwnPropertyDescriptor(Array.prototype, '1');
    let setterCalls = 0;
    let parsed: ReturnType<typeof parseAdaptiveGoalEnvelopeV1> = null;
    try {
      Object.defineProperty(Array.prototype, '0', { configurable: true, set: () => { setterCalls += 1; } });
      Object.defineProperty(Array.prototype, '1', { configurable: true, set: () => { setterCalls += 1; } });
      parsed = parseAdaptiveGoalEnvelopeV1(input);
    } finally {
      if (originalZero) Object.defineProperty(Array.prototype, '0', originalZero);
      else delete (Array.prototype as unknown as Record<string, unknown>)['0'];
      if (originalOne) Object.defineProperty(Array.prototype, '1', originalOne);
      else delete (Array.prototype as unknown as Record<string, unknown>)['1'];
    }
    expect(setterCalls).toBe(0);
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.profileId).toBe('project-l');
    expect(parsed.operations).toHaveLength(2);
    expect(parsed.requiredPostconditions).toHaveLength(2);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.operations)).toBe(true);
  });
  it.each([
    ['raw goal', { ...envelope, rawGoal: 'no' }], ['unknown parameter', { ...envelope, operations: [{ ...envelope.operations[0], parameterBounds: [{ key: 'opacity', min: 0, max: 1, unit: 'basis-points' }] }] }],
    ['wrong unit', { ...envelope, operations: [{ ...envelope.operations[0], parameterBounds: [{ key: 'opacityBps', min: 0, max: 1, unit: 'boolean' }] }] }], ['min max', { ...envelope, operations: [{ ...envelope.operations[0], parameterBounds: [{ key: 'opacityBps', min: 2, max: 1, unit: 'basis-points' }] }] }],
    ['nan', { ...envelope, requiredPostconditions: [{ ...envelope.requiredPostconditions[0], value: Number.NaN }] }], ['infinity', { ...envelope, requiredPostconditions: [{ ...envelope.requiredPostconditions[0], tolerance: Infinity }] }],
    ['duplicate operation', { ...envelope, operations: [envelope.operations[0], envelope.operations[0]] }], ['duplicate metric', { ...envelope, measurement: { ...envelope.measurement, metrics: ['opacity-basis-points', 'opacity-basis-points'] } }],
    // eslint-disable-next-line no-sparse-arrays -- the hole is the fixture: this row proves the parser rejects a sparse operations array, and writing `undefined` would make it dense and test something else.
    ['unmeasured metric', { ...envelope, requiredPostconditions: [{ metric: 'contrast', comparator: 'gte', value: 1, tolerance: 0 }] }], ['sparse', { ...envelope, operations: [, envelope.operations[0]] }],
    ['custom array', { ...envelope, operations: Object.assign([envelope.operations[0]], { hidden: true }) }], ['nested accessor', { ...envelope, measurement: Object.defineProperty({}, 'scope', { enumerable: true, get: () => 'document' }) }],
    ['nested prototype', { ...envelope, measurement: Object.assign(Object.create({ scope: 'document' }), { metrics: ['contrast'], maxSamples: 1 }) }], ['effect index range', { ...envelope, operations: [{ operation: 'set-effect-enabled', parameterBounds: [{ key: 'enabledBps', min: 0, max: 10000, unit: 'boolean' }, { key: 'effectIndex', min: 256, max: 256, unit: 'index' }] }] }],
  ])('rejects %s', (_name, value) => expect(parseAdaptiveGoalEnvelopeV1(value)).toBeNull());
  it('has deterministic fingerprints that change with the envelope', async () => {
    const fingerprint = await fingerprintAdaptiveGoalEnvelopeV1(envelope);
    expect(await fingerprintAdaptiveGoalEnvelopeV1(structuredClone(envelope))).toBe(fingerprint);
    expect(await fingerprintAdaptiveGoalEnvelopeV1({ ...envelope, goalDigest: 'b'.repeat(64) })).not.toBe(fingerprint);
  });
});
