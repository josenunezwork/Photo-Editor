/**
 * The lab's only source of "randomness" (DT8).
 *
 * A flaky quality gate is worse than no quality gate, because it teaches people
 * to ignore a red build. So the design-eval lab has exactly one rule about
 * non-determinism: there isn't any. No `Math.random`, no `Date.now`, no network,
 * no iteration over a `Set` whose insertion order came from a hash. Where the
 * lab genuinely needs an arbitrary-looking order — shuffling a blind review
 * sheet so a reviewer cannot infer provenance from position — it uses this
 * generator with a seed the caller states.
 *
 * The generator is `mulberry32`, the same one `src/lib/pixelOps/stipple.ts` already uses
 * for its seeded dithering. It is duplicated here rather than imported because
 * stipple's copy is a private module function, and exporting it would widen a
 * paint module's surface for a reason that has nothing to do with painting.
 *
 * Pure: no capability, no I/O, no clock.
 */

export const DESIGN_LAB_SEED_V1 = 'design-lab-seed-v1' as const;

export interface LabRandomV1 {
  /** Uniform in [0, 1). */
  readonly next: () => number;
  /** Uniform integer in [0, bound); throws for a bound that is not a positive integer. */
  readonly nextInt: (bound: number) => number;
  /** Fisher–Yates over a copy. The input is never mutated. */
  readonly shuffle: <T>(values: readonly T[]) => readonly T[];
}

/**
 * FNV-1a over UTF-16 code units, so a human-readable seed phrase ("dt8-blind-
 * review-2026-08") becomes a 32-bit state. Stated rather than hashed with
 * SHA-256 because the value never needs to be unguessable — it needs to be
 * reproducible from a string that appears in a committed file and in a printed
 * scorecard header.
 */
export function labSeedFromStringV1(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * A stable 64-hex identity for a corpus fixture.
 *
 * Every V2 specification names five digests, and the parser holds them to
 * `/^[a-f0-9]{64}$/`. A corpus of thirty-two hand-authored cases needs a hundred
 * and sixty of them, and typing `'a'.repeat(64)` in a hundred and sixty places
 * would make half the corpus share an identity — which the compiler would not
 * mind and `measureDesignDistanceV2` would not notice, but which would make the
 * blinded-review export unable to tell two sheets apart.
 *
 * This is NOT SHA-256 and is not called a hash anywhere it is used: it is a
 * label expanded into the shape the grammar demands. Nothing verifies a corpus
 * digest against content, so a collision would cost nothing but a confusing
 * fixture, and the seeded generator makes one vanishingly unlikely regardless.
 */
export function labDigestV1(label: string): string {
  const random = createLabRandomV1(`design-lab-digest:${label}`);
  let out = '';
  for (let index = 0; index < 64; index += 1) out += random.nextInt(16).toString(16);
  return out;
}

export function createLabRandomV1(seed: number | string): LabRandomV1 {
  const initial = typeof seed === 'string' ? labSeedFromStringV1(seed) : seed;
  if (!Number.isSafeInteger(initial)) throw new TypeError('Lab seed must be a safe integer or a string.');
  let state = initial >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const nextInt = (bound: number): number => {
    if (!Number.isSafeInteger(bound) || bound < 1) throw new TypeError('Lab bound must be a positive integer.');
    return Math.floor(next() * bound) % bound;
  };
  return Object.freeze({
    next,
    nextInt,
    shuffle: <T,>(values: readonly T[]): readonly T[] => {
      const output = [...values];
      for (let index = output.length - 1; index > 0; index -= 1) {
        const swap = nextInt(index + 1);
        const held = output[index]!;
        output[index] = output[swap]!;
        output[swap] = held;
      }
      return Object.freeze(output);
    },
  });
}
