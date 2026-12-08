import { describe, expect, it } from 'vitest';

import { healRegion } from './heal';
import { solveHealMembraneMultigrid } from './healMembraneMultigrid';

function random(seed: number) {
  let state = seed >>> 0;
  return () => (state = (state * 1664525 + 1013904223) >>> 0) / 4294967296;
}

/** Noisy photo-like texture over a slow tilt, opaque. */
function texture(side: number, seed: number, base: number, tilt: number): Uint8ClampedArray {
  const next = random(seed);
  const data = new Uint8ClampedArray(side * side * 4);
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const i = (y * side + x) * 4;
    for (let c = 0; c < 3; c++) data[i + c] = base + (tilt * x) / side + Math.sin(y / 9) * 14 + (next() - 0.5) * 34 + c * 6;
    data[i + 3] = 255;
  }
  return data;
}

/** The brush's own patch shape: a disc inside a square with an unpainted border. */
function patch(radius: number, seed: number, clip = false) {
  const border = Math.max(2, Math.min(12, Math.ceil(radius * 0.25)));
  const side = 2 * (radius + border) + 1;
  const mask = new Uint8Array(side * side);
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const inside = Math.hypot(x + 0.5 - side / 2, y + 0.5 - side / 2) < radius;
    // A selection edge and a one-pixel sliver cut the disc into shapes the half-size grids see badly.
    if (inside && !(clip && (x % 23 === 0 || y > side * 0.7))) mask[y * side + x] = 1;
  }
  return { side, mask, source: texture(side, seed, 60, 40), destination: texture(side, seed + 99, 120, -50) };
}

function difference(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  let max = 0;
  let differing = 0;
  for (let i = 0; i < a.length; i++) {
    const delta = Math.abs(a[i]! - b[i]!);
    if (delta) differing++;
    max = Math.max(max, delta);
  }
  return { max, share: differing / a.length };
}

describe('multigrid healing membrane', () => {
  it.each([
    [8, false], [24, false], [48, false], [96, false], [48, true], [96, true],
  ] as const)('matches the plain solve within one level at radius %i (clipped: %s)', (radius, clip) => {
    const { side, mask, source, destination } = patch(radius, radius + (clip ? 7 : 0), clip);
    const plain = healRegion(source, destination, mask, side, side, { linearLight: true });
    const fast = healRegion(source, destination, mask, side, side, { linearLight: true, multigrid: true });
    const { max, share } = difference(fast, plain);
    expect(max).toBeLessThanOrEqual(1);
    // The plain solve stops at its sweep cap on the widest patch, so a few percent of bytes round the other way.
    expect(share).toBeLessThan(0.05);
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) expect(fast.subarray(i * 4, i * 4 + 4)).toEqual(source.subarray(i * 4, i * 4 + 4));
    }
  });

  it('settles a wide patch in a handful of cycles', () => {
    const { side, mask } = patch(96, 3);
    const next = random(11);
    const membrane = new Float32Array(side * side * 3);
    for (let i = 0; i < mask.length; i++) for (let c = 0; c < 3; c++) membrane[i * 3 + c] = mask[i] ? 0.1 : 0.1 + (next() - 0.5) * 0.4;
    const stats = { cycles: 0 };
    solveHealMembraneMultigrid(membrane, mask, side, side, stats);
    // The plain solve needs its full 240 full-size sweeps here; a cycle costs about eight.
    expect(stats.cycles).toBeGreaterThan(0);
    expect(stats.cycles).toBeLessThanOrEqual(10);
  });

  it('never writes the boundary and reproduces a constant boundary exactly', () => {
    const side = 41;
    const mask = new Uint8Array(side * side).fill(1);
    const membrane = new Float32Array(side * side * 3).fill(0.25);
    // Masked pixels on the outer edge are boundary too; give one a value of its own.
    membrane[0] = 0.75;
    solveHealMembraneMultigrid(membrane, mask, side, side);
    expect(membrane[0]).toBe(0.75);
    for (let y = 1; y < side - 1; y++) for (let x = 1; x < side - 1; x++) {
      expect(membrane[(y * side + x) * 3 + 1]).toBeCloseTo(0.25, 6);
    }
  });

  it('leaves the membrane alone when nothing is covered', () => {
    const membrane = new Float32Array(5 * 5 * 3).fill(0.5);
    const stats = { cycles: -1 };
    solveHealMembraneMultigrid(membrane, new Uint8Array(25), 5, 5, stats);
    expect(stats.cycles).toBe(0);
    expect([...membrane].every((value) => value === 0.5)).toBe(true);
  });
});
