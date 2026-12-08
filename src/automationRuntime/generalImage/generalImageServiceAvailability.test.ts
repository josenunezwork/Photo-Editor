import { describe, expect, it } from 'vitest';
import { generalImageServiceAvailability, generalImageServiceAvailabilityFeedback, type GeneralImageServiceAvailabilityInput } from './generalImageServiceAvailability';

const available: GeneralImageServiceAvailabilityInput = {
  runtimeReady: true, priceCeiling: 10, providerBlocked: false,
  assignmentAllowance: 30, assignmentReserved: 0, taskAllowance: 30,
  taskImageCeilings: 0, taskImageCalls: 0, callLimit: 4,
};

describe('generalImageServiceAvailability', () => {
  it('distinguishes original opt-out from exhausted continuation consent', () => {
    expect(generalImageServiceAvailability({ ...available, assignmentAllowance: 0, taskAllowance: 0 })).toBe('not-opted-in');
    expect(generalImageServiceAvailability({ ...available, assignmentReserved: 30, taskAllowance: 0 })).toBe('allowance-exhausted');
  });

  it('requires both assignment remainder and task ceiling room', () => {
    expect(generalImageServiceAvailability({ ...available, assignmentReserved: 21 })).toBe('allowance-exhausted');
    expect(generalImageServiceAvailability({ ...available, taskImageCeilings: 21 })).toBe('allowance-exhausted');
    expect(generalImageServiceAvailability({ ...available, assignmentReserved: 20, taskImageCeilings: 20 })).toBe('available');
  });

  it('admits a second paid call in a two-call turn only while the ceiling still covers its own hold', () => {
    const turn = { ...available, turnPaidImageCallLimit: 2 };
    // First call: nothing reserved yet.
    expect(generalImageServiceAvailability({ ...turn, turnPaidImageCalls: 0 })).toBe('available');
    // Second call after the first reserved its own hold of 10: room for another full hold remains.
    expect(generalImageServiceAvailability({ ...turn, turnPaidImageCalls: 1, taskImageCalls: 1, taskImageCeilings: 10, assignmentReserved: 10 })).toBe('available');
    // The same second call when the task ceiling cannot cover a second hold is refused before sending.
    expect(generalImageServiceAvailability({ ...turn, taskAllowance: 15, turnPaidImageCalls: 1, taskImageCalls: 1, taskImageCeilings: 10, assignmentReserved: 10 })).toBe('allowance-exhausted');
    expect(generalImageServiceAvailability({ ...turn, assignmentAllowance: 15, turnPaidImageCalls: 1, taskImageCalls: 1, taskImageCeilings: 10, assignmentReserved: 10 })).toBe('allowance-exhausted');
    // A third is never offered, and a one-call turn still stops at one.
    expect(generalImageServiceAvailability({ ...turn, turnPaidImageCalls: 2, taskImageCalls: 2 })).toBe('call-limit');
    expect(generalImageServiceAvailability({ ...turn, turnPaidImageCallLimit: 1, turnPaidImageCalls: 1, taskImageCalls: 1 })).toBe('call-limit');
  });

  it('distinguishes runtime, descriptor, provider block and call limit', () => {
    expect(generalImageServiceAvailability({ ...available, runtimeReady: false })).toBe('runtime-unavailable');
    for (const priceCeiling of [null, 0, -1, 1.5, Number.NaN]) {
      expect(generalImageServiceAvailability({ ...available, priceCeiling })).toBe('service-unavailable');
    }
    expect(generalImageServiceAvailability({ ...available, providerBlocked: true })).toBe('provider-blocked');
    expect(generalImageServiceAvailability({ ...available, taskImageCalls: 4 })).toBe('call-limit');
  });

  it('preserves the original capacity predicate across guard combinations', () => {
    for (const runtimeReady of [false, true]) for (const priceCeiling of [null, 0, 10, 1.5])
      for (const providerBlocked of [false, true]) for (const assignmentAllowance of [0, 10, 30])
        for (const assignmentReserved of [0, 10, 30]) for (const taskAllowance of [null, 0, 10, 30])
          for (const taskImageCeilings of [0, 10, 30]) for (const taskImageCalls of [0, 4]) {
            const input = { ...available, runtimeReady, priceCeiling, providerBlocked, assignmentAllowance, assignmentReserved, taskAllowance, taskImageCeilings, taskImageCalls };
            const ceiling = runtimeReady ? priceCeiling ?? 0 : 0;
            const original = !providerBlocked && Number.isSafeInteger(ceiling) && ceiling > 0 && taskAllowance !== null
              && taskImageCalls < input.callLimit && assignmentAllowance - assignmentReserved >= ceiling
              && taskAllowance - taskImageCeilings >= ceiling;
            expect(generalImageServiceAvailability(input) === 'available').toBe(original);
          }
  });

  it('explains exhausted consent without requesting renewed authority', () => {
    const feedback = generalImageServiceAvailabilityFeedback('allowance-exhausted');
    expect(feedback).toContain('remains enabled');
    expect(feedback).toContain('cannot cover another call');
    expect(feedback).toContain('Do not ask to enable it again');
    expect(feedback).toContain('admitted local repair');
    expect(feedback).toContain('honestly report unmet requirements');
  });

  it('names a tool preference only when the service is unavailable or a repair input is offered', () => {
    const preference = 'Prefer admitted local repair of an existing candidate where useful';
    expect(generalImageServiceAvailabilityFeedback('available')).not.toContain(preference);
    expect(generalImageServiceAvailabilityFeedback('available')).toBe('Image-service availability: available. The image service is enabled and the existing allowance can cover another call. Do not infer unsupported geometry from an unavailable service.');
    expect(generalImageServiceAvailabilityFeedback('available', true)).toContain(preference);
    for (const availability of ['not-opted-in', 'runtime-unavailable', 'service-unavailable', 'provider-blocked', 'call-limit', 'allowance-exhausted'] as const) {
      expect(generalImageServiceAvailabilityFeedback(availability)).toContain(preference);
    }
  });
});
