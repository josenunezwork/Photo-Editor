import { describe, expect, it } from 'vitest';
import {
  currentGeneralImageProviderState,
  formatGeneralImageProviderStateHeader,
  generalImageProviderStateKindForCause,
  GENERAL_IMAGE_RATE_LIMITED_STATE_MS,
  parseGeneralImageProviderStateHeader,
} from './providerState';

describe('provider state header', () => {
  it('round-trips every kind with and without an end time', () => {
    for (const state of [
      { kind: 'quota', since: 1_765_000_000_000 },
      { kind: 'rate-limited', since: 0 },
      { kind: 'signed-out', since: 12 },
      { kind: 'halted', since: 1_000, until: 61_000 },
    ] as const) {
      const header = formatGeneralImageProviderStateHeader(state);
      expect(parseGeneralImageProviderStateHeader(header)).toEqual(state);
    }
    expect(formatGeneralImageProviderStateHeader({ kind: 'halted', since: 1_000, until: 61_000 })).toBe('halted;since=1000;until=61000');
  });

  it.each([
    null, '', 'quota', 'quota;since=', 'unknown;since=1', 'Quota;since=1', 'quota;since=-1', 'quota;since=1.5', 'quota;since=01',
    'quota;since=1e3', 'quota;since=99999999999999999', 'halted;since=10;until=10', 'halted;since=10;until=9', 'quota;since=1;until=2;x=3',
    'quota;since=1;extra', 'quota; since=1', ' quota;since=1', 'quota;until=2;since=1', `quota;since=${'1'.repeat(200)}`,
  ])('gives undefined for %j', value => {
    expect(parseGeneralImageProviderStateHeader(value)).toBeUndefined();
  });

  it('refuses to format an invalid state', () => {
    expect(() => formatGeneralImageProviderStateHeader({ kind: 'halted', since: 5, until: 5 })).toThrow();
    expect(() => formatGeneralImageProviderStateHeader({ kind: 'quota', since: -1 })).toThrow();
    expect(() => formatGeneralImageProviderStateHeader({ kind: 'nope' as 'quota', since: 1 })).toThrow();
  });

  it('maps only provider causes to a kind', () => {
    expect(generalImageProviderStateKindForCause('provider-quota')).toBe('quota');
    expect(generalImageProviderStateKindForCause('provider-rate-limited')).toBe('rate-limited');
    expect(generalImageProviderStateKindForCause('provider-auth')).toBe('signed-out');
    for (const cause of ['turn-deadline', 'provider-unavailable', 'allowance-exhausted', null, undefined] as const) {
      expect(generalImageProviderStateKindForCause(cause)).toBeNull();
    }
  });

  it('lets a rate limit lapse and keeps quota', () => {
    expect(currentGeneralImageProviderState({ kind: 'rate-limited', since: 0 }, GENERAL_IMAGE_RATE_LIMITED_STATE_MS - 1)?.kind).toBe('rate-limited');
    expect(currentGeneralImageProviderState({ kind: 'rate-limited', since: 0 }, GENERAL_IMAGE_RATE_LIMITED_STATE_MS)).toBeNull();
    expect(currentGeneralImageProviderState({ kind: 'quota', since: 0 }, 10 * GENERAL_IMAGE_RATE_LIMITED_STATE_MS)?.kind).toBe('quota');
  });
});
