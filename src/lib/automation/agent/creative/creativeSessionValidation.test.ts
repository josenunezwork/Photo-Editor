import { describe, expect, it } from 'vitest';
import { creativeSourceStampsMatchV1, parseCreativeIntentV1, parseCreativeSourceStampV1 } from './creativeSessionValidation';
import { correctionIntentFixture, sourceFixture } from './creativeSessionTestFixtures';

describe('creative inert input validation', () => {
  it('admits absolute integer values, including non-UI steps, without mapping them', () => {
    for (const temperaturePermille of [-1000, -17, 0, 80, 1000]) expect(parseCreativeIntentV1({ ...correctionIntentFixture(), temperaturePermille })).toEqual({ ...correctionIntentFixture(), temperaturePermille });
  });
  it.each([NaN, Infinity, -Infinity, -1001, 1001, 0.5, '80'])('refuses invalid numeric correction %s', (temperaturePermille) => {
    expect(parseCreativeIntentV1({ ...correctionIntentFixture(), temperaturePermille })).toBeNull();
  });
  it('rejects extra authority, unsupported targets, tint, prototype fields and accessors', () => {
    for (const input of [{ ...correctionIntentFixture(), execute: true }, { ...correctionIntentFixture(), target: 'complement' }, { ...correctionIntentFixture(), tint: 1 }, Object.create(correctionIntentFixture())]) expect(parseCreativeIntentV1(input)).toBeNull();
    let called = false;
    const input = { ...correctionIntentFixture() };
    Object.defineProperty(input, 'temperaturePermille', { enumerable: true, get() { called = true; return 80; } });
    expect(parseCreativeIntentV1(input)).toBeNull(); expect(called).toBe(false);
  });
  it('detaches parsed records and fences ABA and resource changes separately', () => {
    const input = correctionIntentFixture(), parsed = parseCreativeIntentV1(input);
    expect(parsed).not.toBe(input); expect(Object.isFrozen(parsed)).toBe(true);
    const source = sourceFixture();
    expect(parseCreativeSourceStampV1({ ...source, grant: true })).toBeNull();
    expect(creativeSourceStampsMatchV1(source, { ...source, generation: 2 })).toBe(false);
    expect(creativeSourceStampsMatchV1(source, { ...source, resourceGeneration: 2 })).toBe(false);
    expect(creativeSourceStampsMatchV1(source, { ...source, snapshotId: 'snapshot-2' })).toBe(false);
  });
});
