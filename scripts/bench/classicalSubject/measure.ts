// Hand-run CPU bench for `deriveClassicalSubject` on seeded synthetic scenes (no photographs; in no gate).
// Usage: npx vite-node scripts/bench/classicalSubject/measure.ts [--width 4000 --height 3000] [--runs 5]
//   [--kinds studio,alpha,busy,glass] [--out .tmp/a-classicalfast]
// Each kind gets a fresh source buffer per run (the working-grid memo is keyed on the buffer, as for a new photo).
// Prints, per kind, the route, the median and spread in ms, and a sha256 over every returned plane, so the same
// command run on two trees is an A/B of both time and bytes. Numbers go to <out>/classicalSubject-<w>x<h>.json.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { deriveClassicalSubject } from '@/lib/automation/generalImage/methodLocalSubject';

const repoRoot = resolve(import.meta.dirname, '../../..');
export const CLASSICAL_BENCH_KINDS = ['studio', 'alpha', 'busy', 'glass'] as const;
export type ClassicalBenchKind = (typeof CLASSICAL_BENCH_KINDS)[number];

export function refuseHeldOutPath(path: string): string {
  if (/hold-?out|held-?out/i.test(path)) throw new Error(`Refusing a held-out path: ${path}`);
  return path;
}

export interface ClassicalBenchArgs { readonly width: number; readonly height: number; readonly runs: number; readonly kinds: readonly ClassicalBenchKind[]; readonly out: string }

export function parseClassicalBenchArgs(argv: readonly string[]): ClassicalBenchArgs {
  const value = (name: string): string | undefined => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1] : undefined; };
  const int = (name: string, fallback: number, min: number, max: number): number => {
    const raw = value(name), n = raw === undefined ? fallback : Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be an integer ${min}-${max}.`);
    return n;
  };
  const kinds = (value('--kinds') ?? CLASSICAL_BENCH_KINDS.join(',')).split(',');
  for (const kind of kinds) if (!(CLASSICAL_BENCH_KINDS as readonly string[]).includes(kind)) throw new Error(`Unknown kind ${kind}.`);
  return {
    width: int('--width', 4000, 64, 12000), height: int('--height', 3000, 64, 12000), runs: int('--runs', 5, 1, 50),
    kinds: kinds as ClassicalBenchKind[], out: refuseHeldOutPath(resolve(repoRoot, value('--out') ?? '.tmp/a-classicalfast')),
  };
}

function rng(seed: number) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }

/** A seeded synthetic scene of the given kind: a product on a studio sweep, its vendor cut-out, clutter, or a glass bottle. */
export function classicalBenchScene(kind: ClassicalBenchKind, w: number, h: number): { width: number; height: number; rgba: Uint8Array } {
  const r = rng(kind.length * 977 + w), rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, n = (r() * 6) | 0;
    if (kind === 'busy') { rgba[i] = (r() * 255) | 0; rgba[i + 1] = (r() * 255) | 0; rgba[i + 2] = (r() * 255) | 0; rgba[i + 3] = 255; continue; }
    if (kind === 'glass') {
      // A tall faint-rimmed bottle with a label, on a sweep (subjectCutoutQuality.test.ts's bottle, resized).
      const u = x / w * 192, v = y / h * 256, half = v < 78 ? 18 : Math.min(43, 18 + Math.floor((v - 78) / 2));
      const on = v >= 25 && v < 220 && u >= 96 - half && u < 96 + half, rim = u < 99 - half || u > 92 + half || v < 28 || v > 216;
      const g = 234 + Math.round(12 * v / 256) + (Math.floor(u) + 2 * Math.floor(v)) % 3 - 1 - (on ? (rim ? 12 : 4) : 0);
      if (on && v >= 155 && v < 188 && u >= 67 && u < 125) { rgba[i] = 193; rgba[i + 1] = 132; rgba[i + 2] = 104; } else { rgba[i] = g; rgba[i + 1] = g; rgba[i + 2] = g; }
      rgba[i + 3] = 255; continue;
    }
    const inside = Math.hypot((x - w / 2) / (w * 0.22), (y - h * 0.5) / (h * 0.3)) < 1;
    if (inside) { rgba[i] = 150 + n; rgba[i + 1] = 80 + n; rgba[i + 2] = 40 + n; } else { const g = 245 - Math.round((y / h) * 12) + n; rgba[i] = g; rgba[i + 1] = g; rgba[i + 2] = g; }
    rgba[i + 3] = kind === 'alpha' && !inside ? 0 : 255;
  }
  if (kind === 'busy') {
    for (let k = 0; k < 40; k++) {
      const x0 = (r() * w) | 0, y0 = (r() * h) | 0, ww = (r() * w * 0.3) | 0, hh = (r() * h * 0.3) | 0, c = [(r() * 255) | 0, (r() * 255) | 0, (r() * 255) | 0, 255];
      for (let y = y0; y < Math.min(h, y0 + hh); y++) for (let x = x0; x < Math.min(w, x0 + ww); x++) rgba.set(c, (y * w + x) * 4);
    }
  }
  return { width: w, height: h, rgba };
}

const median = (values: readonly number[]) => { const s = [...values].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
const round1 = (n: number) => Math.round(n * 10) / 10;

export function runClassicalBench(args: ClassicalBenchArgs) {
  return args.kinds.map(kind => {
    const scene = classicalBenchScene(kind, args.width, args.height), ms: number[] = [];
    let digest = '', route = '';
    deriveClassicalSubject({ ...scene, rgba: scene.rgba.slice() }); // warm-up
    for (let run = 0; run < args.runs; run++) {
      const source = { ...scene, rgba: scene.rgba.slice() };
      const at = performance.now();
      const result = deriveClassicalSubject(source);
      ms.push(performance.now() - at);
      const hash = createHash('sha256');
      for (const plane of [result.evidence.alpha, result.workingAlpha, result.working.data]) hash.update(plane ?? new Uint8Array(0));
      const { alpha: _alpha, ...evidence } = result.evidence;
      hash.update(JSON.stringify([evidence, result.hasAlpha, result.busy, result.quietBusy ?? false, result.working.width, result.working.height]));
      digest = hash.digest('hex');
      route = `${result.evidence.route}${result.evidence.reason ? ` refused ${result.evidence.reason}` : ''}`;
    }
    return { kind, route, medianMs: round1(median(ms)), msSpread: [round1(Math.min(...ms)), round1(Math.max(...ms))], sha256: digest };
  });
}

function main(): void {
  const args = parseClassicalBenchArgs(process.argv);
  const result = { width: args.width, height: args.height, runs: args.runs, kinds: runClassicalBench(args) };
  mkdirSync(args.out, { recursive: true });
  writeFileSync(join(args.out, `classicalSubject-${args.width}x${args.height}.json`), JSON.stringify(result, null, 2) + '\n');
  process.stdout.write(JSON.stringify(result) + '\n');
}

if (!process.env.VITEST) main();
