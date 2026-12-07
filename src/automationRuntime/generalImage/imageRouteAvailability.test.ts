import { expect, it } from 'vitest';
import { readImageRouteAvailable, readImageRouteBlocker, regionalImageCallCeilingMicros, type ImageRouteAvailabilityInput } from './imageRouteAvailability';

const gemini = { provider: 'gemini', model: 'gemini-image', executionRevision: 'gemini-image-jpeg-full-frame-auto-v4', maxCostMicrosPerCall: 1_500_000 };
const ready: ImageRouteAvailabilityInput = { imageService: gemini, serviceAvailability: 'available', imageServicesAllowed: true, remainingHeadroomMicros: 150_000 };

it('needs only the regional per-call ceiling, never the full-photo headroom', () => {
  expect(regionalImageCallCeilingMicros(gemini)).toBe(150_000);
  expect(regionalImageCallCeilingMicros({ ...gemini, executionRevision: 'gemini-image-jpeg-full-frame-2k-v4' })).toBe(200_000);
  expect(regionalImageCallCeilingMicros({ ...gemini, maxCostMicrosPerCall: 90_000 })).toBe(90_000);
  expect(readImageRouteAvailable(ready)).toBe(true);
  expect(readImageRouteBlocker({ ...ready, remainingHeadroomMicros: 149_999 })).toBe('no-headroom');
});

it.each([
  [{ imageServicesAllowed: false }, 'consent-off'],
  [{ serviceAvailability: 'not-opted-in' }, 'consent-off'],
  [{ imageService: null }, 'service-unavailable'],
  [{ serviceAvailability: 'runtime-unavailable' }, 'service-unavailable'],
  [{ serviceAvailability: 'provider-blocked' }, 'provider-error'],
  [{ serviceAvailability: 'allowance-exhausted' }, 'no-headroom'],
  [{ serviceAvailability: 'call-limit' }, 'no-headroom'],
] as const)('refuses %o as %s', (change, blocker) => {
  const input = { ...ready, ...change } as ImageRouteAvailabilityInput;
  expect(readImageRouteBlocker(input)).toBe(blocker);
  expect(readImageRouteAvailable(input)).toBe(false);
});
