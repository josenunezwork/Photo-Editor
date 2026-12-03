import { expect, it } from 'vitest';
import { flattenProviderAlpha } from './providerAlpha';

it('preserves the opaque buffer byte for byte and leaves its carrier untouched', () => {
  const candidate = Uint8Array.from([1, 9, 35, 255, 72, 240, 193, 255]);
  const before = candidate.slice(), carrier = new Uint8Array(8).fill(7);
  expect(flattenProviderAlpha(candidate, carrier)).toBe(0);
  expect(candidate).toEqual(before);
  expect(carrier).toEqual(new Uint8Array(8).fill(7));
});

it('resolves zero, fractional and nearly opaque straight alpha without mutating the uploaded carrier', () => {
  const carrier = Uint8Array.from([200, 100, 50, 255, 200, 100, 50, 255, 200, 100, 50, 255]);
  const before = carrier.slice();
  const candidate = Uint8Array.from([255, 0, 255, 0, 100, 200, 150, 128, 100, 200, 150, 254]);
  expect(flattenProviderAlpha(candidate, carrier)).toBe(3);
  expect(candidate).toEqual(Uint8Array.from([200, 100, 50, 255, 150, 150, 100, 255, 100, 200, 150, 255]));
  expect(carrier).toEqual(before);
});

it('refuses mismatched carrier lengths before writing pixels', () => {
  const candidate = Uint8Array.from([1, 2, 3, 0]);
  expect(() => flattenProviderAlpha(candidate, new Uint8Array(8))).toThrow('dimensions');
  expect(candidate).toEqual(Uint8Array.from([1, 2, 3, 0]));
});
