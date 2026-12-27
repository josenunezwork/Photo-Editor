/**
 * WASM-SIMD path for the hot loops of `textureFill.ts` (`native/fill-wasm`).
 *
 * The TypeScript there is the reference and the fallback; this gives the same bytes, faster. The host loads the module
 * and hands it to `fillTexture`; where it is missing (no SIMD, no file, no memory) the fill runs without it. Every call
 * gets an instance of its own, because linear memory cannot shrink and each level needs far more than the one before.
 */
import { settleByteHealMembrane } from '@/tools/paint/healMembraneMultigrid';

export interface LevelArrays {
  readonly width: number;
  readonly height: number;
  readonly state: Uint8Array;
  readonly px: Float32Array;
  readonly weight: Float32Array;
  readonly light: Float32Array | null;
  readonly allowed: Uint8Array;
  readonly targets: Int32Array;
  readonly source: Int32Array;
  readonly cost: Float32Array;
  readonly shift: Float32Array;
  readonly uses: Uint16Array;
  readonly usesWidth: number;
}

export interface PeelArrays {
  readonly depth: Uint16Array;
  readonly sources: Int32Array;
  readonly stride: number;
  readonly thorough: boolean;
}

export interface FinishArrays {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
  /** Role per pixel, plus `MARK_TARGET` where the patch reaches the hole and `MARK_CLEAN` where all of it is known. */
  readonly state: Uint8Array;
  readonly coarseWidth: number;
  readonly coarseHeight: number;
  readonly coarseAllowed: Uint8Array;
  readonly coarseSource: Int32Array;
  readonly shift: Float32Array;
  readonly light: Float32Array | null;
}

export const MARK_TARGET = 4;
export const MARK_CLEAN = 8;

/** Each call updates the arrays it is given, or changes nothing and says so (false or null) when it could not run. */
export interface TextureFillNative {
  /** Search and vote, one round per radius. */
  refine(level: LevelArrays, radii: readonly number[], rand: { state: number }, onRound: (round: number) => void): boolean;
  peel(level: LevelArrays, peel: PeelArrays, rand: { state: number }): boolean;
  /** Returns the offset of every pixel whose patch reaches the hole. */
  finish(arrays: FinishArrays, rand: { state: number }): Int32Array | null;
  /** `solveByteHealMembrane`. */
  solveMembrane(membrane: Float64Array, mask: Uint8Array, width: number, height: number, source?: Float32Array): boolean;
}

interface FillExports {
  readonly memory: WebAssembly.Memory;
  alloc(length: number): number;
  refine(args: number): void;
  peel(args: number): void;
  finish(args: number): void;
  solve_membrane(membrane: number, mask: number, width: number, height: number, source: number): void;
}

type Plain = Float64Array | Float32Array | Int32Array | Uint32Array | Uint16Array | Uint8Array | Uint8ClampedArray;

const bytesOf = (array: Plain): Uint8Array => new Uint8Array(array.buffer, array.byteOffset, array.byteLength);

/** One call: arrays copied in, and the ones it changed copied back out. */
class Run {
  readonly wasm: FillExports;
  constructor(module: WebAssembly.Module, onRound: (round: number) => void) {
    this.wasm = new WebAssembly.Instance(module, { host: { exp: Math.exp, round: onRound } }).exports as unknown as FillExports;
  }
  room(length: number): number {
    const at = this.wasm.alloc(length);
    if (at === 0) throw new Error('fill.wasm: out of memory');
    return at;
  }
  put(array: Plain | null): number {
    if (!array) return 0;
    const at = this.room(array.byteLength);
    new Uint8Array(this.wasm.memory.buffer, at, array.byteLength).set(bytesOf(array));
    return at;
  }
  take(at: number, into: Plain): void {
    bytesOf(into).set(new Uint8Array(this.wasm.memory.buffer, at, into.byteLength));
  }
  call(name: 'refine' | 'peel' | 'finish', args: number[]): Uint32Array {
    const block = Uint32Array.from(args);
    const at = this.put(block);
    this.wasm[name](at);
    this.take(at, block);
    return block;
  }
}

export function textureFillNative(module: WebAssembly.Module): TextureFillNative {
  /** A trap or a failed allocation comes before anything is copied back, so the caller's arrays are as they were. */
  const attempt = <T>(work: (run: Run) => T, instead: T, onRound: (round: number) => void = () => undefined): T => {
    try { return work(new Run(module, onRound)); } catch { return instead; }
  };
  const level = (name: 'refine' | 'peel', a: LevelArrays, peel: PeelArrays | null, radii: readonly number[], rand: { state: number }, onRound?: (round: number) => void): boolean =>
    attempt((run) => {
      const px = run.put(a.px), source = run.put(a.source), cost = run.put(a.cost), shift = run.put(a.shift), uses = run.put(a.uses);
      const block = run.call(name, [
        a.width, a.height, px, run.put(a.weight), run.put(a.light), run.put(a.allowed), run.put(a.targets), a.targets.length,
        source, cost, shift, uses, a.usesWidth, rand.state >>> 0,
        run.put(a.state), run.put(peel?.depth ?? null), run.put(peel?.sources ?? null), peel?.sources.length ?? 0, peel?.stride ?? 0,
        peel?.thorough ? 1 : 0, run.put(Int32Array.from(radii)), radii.length,
      ]);
      run.take(px, a.px); run.take(source, a.source); run.take(shift, a.shift); run.take(cost, a.cost); run.take(uses, a.uses);
      rand.state = block[13]!;
      return true;
    }, false, onRound);
  return {
    refine: (a, radii, rand, onRound) => level('refine', a, null, radii, rand, onRound),
    peel: (a, peel, rand) => level('peel', a, peel, [], rand),
    finish: (a, rand) => attempt<Int32Array | null>((run) => {
      const data = run.put(a.data), size = a.width * a.height;
      const offset = run.room(size * 4);
      new Uint8Array(run.wasm.memory.buffer, offset, size * 4).fill(0);
      const block = run.call('finish', [
        a.width, a.height, data, offset, run.put(a.state), a.coarseWidth, a.coarseHeight,
        run.put(a.coarseAllowed), run.put(a.coarseSource), run.put(a.shift), run.put(a.light), rand.state >>> 0,
      ]);
      const result = new Int32Array(size);
      run.take(offset, result);
      rand.state = block[11]!;
      return result;
    }, null),
    solveMembrane: (membrane, mask, width, height, source) => attempt((run) => {
      const at = run.put(membrane);
      run.wasm.solve_membrane(at, run.put(mask), width, height, run.put(source ?? null));
      run.take(at, membrane);
      settleByteHealMembrane(membrane, mask, width, height, source);
      return true;
    }, false),
  };
}

/** Smallest module using a v128 instruction (the wasm-feature-detect SIMD probe). */
const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
]);

/** The native loops, or null where they cannot run. `bytes` stands in for the download outside a browser. */
export async function loadTextureFillWasm(bytes?: BufferSource): Promise<TextureFillNative | null> {
  try {
    if (typeof WebAssembly !== 'object' || !WebAssembly.validate(SIMD_PROBE)) return null;
    if (bytes) return textureFillNative(await WebAssembly.compile(bytes));
    const response = await fetch(new URL('../../../native/fill-wasm/fill.wasm', import.meta.url));
    if (!response.ok) return null;
    return textureFillNative(await WebAssembly.compile(await response.arrayBuffer()));
  } catch {
    return null;
  }
}
