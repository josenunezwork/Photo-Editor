import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GREY_GAMMA_22, SPACES, buildGreyIccProfile, buildIccProfile, linearToSrgb, srgbToSpace } from '../bench/compat/colour';
import { COLOUR_WASM_URL, loadColourWasm } from './colourWasm';
import { COLOUR_WASM_SHA256 } from './decode';

const to8 = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255);

afterEach(() => { vi.restoreAllMocks(); });

describe('colour WASM loader', () => {
  it('loads the committed binary under its pinned sha256, once per process', () => {
    expect(createHash('sha256').update(readFileSync(COLOUR_WASM_URL)).digest('hex')).toBe(COLOUR_WASM_SHA256);
    const wasm = loadColourWasm(COLOUR_WASM_SHA256);
    expect(wasm).not.toBeNull();
    expect(loadColourWasm(COLOUR_WASM_SHA256)).toBe(wasm);
  });

  it('refuses a binary whose sha256 does not match, and a missing one, with one stderr line each', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(loadColourWasm('0'.repeat(64))).toBeNull();
    expect(loadColourWasm('0'.repeat(64))).toBeNull();
    expect(loadColourWasm(COLOUR_WASM_SHA256, new URL('./missing-colour.wasm', COLOUR_WASM_URL))).toBeNull();
    expect(error).toHaveBeenCalledTimes(2);
    expect(String(error.mock.calls[0]![0])).toMatch(/does not match the pinned 0{64}/);
  });
});

describe('colour WASM operations', () => {
  const wasm = loadColourWasm(COLOUR_WASM_SHA256)!;

  it('converts a matrix profile to sRGB in place and leaves straight alpha untouched', () => {
    const colours = [[0.8, 0.2, 0.1], [0.1, 0.7, 0.3], [0.5, 0.5, 0.5], [1, 1, 1]] as const;
    const alphas = [255, 128, 1, 0];
    const rgba = new Uint8Array(colours.flatMap((c, i) => [...srgbToSpace(c, SPACES['adobe-rgb-1998']).map(to8), alphas[i]!]));
    expect(wasm.transformRgba8(buildIccProfile(SPACES['adobe-rgb-1998']), rgba)).toBe(true);
    colours.forEach((c, i) => {
      for (let ch = 0; ch < 3; ch += 1) expect(Math.abs(rgba[i * 4 + ch]! - to8(c[ch]!))).toBeLessThanOrEqual(2);
      expect(rgba[i * 4 + 3]).toBe(alphas[i]);
    });
  });

  it('converts grey pixels through a grey profile to equal sRGB channels', () => {
    const greys = [0, 40, 128, 200, 255];
    const rgba = new Uint8Array(greys.flatMap(g => [g, g, g, 255]));
    expect(wasm.transformRgba8(buildGreyIccProfile(GREY_GAMMA_22, 'Grey 2.2'), rgba)).toBe(true);
    greys.forEach((g, i) => {
      const want = to8(linearToSrgb((g / 255) ** GREY_GAMMA_22));
      expect(Math.abs(rgba[i * 4]! - want)).toBeLessThanOrEqual(1);
      expect([rgba[i * 4 + 1], rgba[i * 4 + 2]]).toEqual([rgba[i * 4], rgba[i * 4]]);
    });
  });

  it('crosses its 65,536-pixel chunk boundary without a seam', () => {
    const pixels = 65_536 * 2 + 17;
    const rgba = new Uint8Array(pixels * 4).fill(180);
    expect(wasm.transformRgba8(buildIccProfile(SPACES['display-p3']), rgba)).toBe(true);
    const first = Array.from(rgba.subarray(0, 4));
    for (const at of [65_535, 65_536, 131_072, pixels - 1]) expect(Array.from(rgba.subarray(at * 4, at * 4 + 4))).toEqual(first);
  });

  it('refuses what it cannot convert and leaves the pixels unchanged', () => {
    const rgba = new Uint8Array([10, 20, 30, 255]);
    expect(wasm.transformRgba8(new Uint8Array(200), rgba)).toBe(false);
    expect(Array.from(rgba)).toEqual([10, 20, 30, 255]);
    expect(wasm.decodeWebp(new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3]))).toBeNull();
    // A CMYK decode needs a CMYK profile.
    expect(wasm.decodeCmykJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), buildIccProfile(SPACES.srgb))).toBeNull();
  });
});
