// Hand-run subject-stage memory at full source size, whole-frame against a banded prototype (in no gate).
// Usage: npx vite-node scripts/bench/subjectTile/measure.ts [--width 4000 --height 3000] [--runs 3] [--band 64]
//   [--out .tmp/w-memsharespike]
// The subject stage works on two grids. The classical routes and the object model's assessment run on the working
// grid (`localMethodWorkingSource`, longest edge 768) and IS-Net on its fixed 1024x1024 input, so no plane there grows
// with the photo. Only the full-size planes do: the classical matte upsampled to the source (deriveClassicalSubject's
// `full`) and, on the object-model route, `keep`, `soft` and their minimum `alpha` (localObjectSubject.ts). The matte
// itself is the stage's output, so banding can only remove the two transient full-size planes (`keep`, `soft`).
// Each arm runs on a seeded synthetic scene (no photographs) after a full collection; arrayBuffers is read right
// after the arm with its garbage still uncollected (the arm's high-water mark), and the banded output is compared
// byte for byte with the whole-frame one. Numbers go to <out>/subjectTile.json.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { upsampleAlpha8Bilinear } from '@/lib/selection/subjectMattePreparation';

const MB = 1e6;
const repoRoot = resolve(import.meta.dirname, '../../..');

export interface SubjectTileArgs { readonly width: number; readonly height: number; readonly runs: number; readonly band: number; readonly out: string }

export function refuseHeldOutPath(path: string): string {
  if (/hold-?out|held-?out/i.test(path)) throw new Error(`Refusing a held-out path: ${path}`);
  return path;
}

export function parseSubjectTileArgs(argv: readonly string[]): SubjectTileArgs {
  const value = (name: string): string | undefined => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1] : undefined; };
  const int = (name: string, fallback: number, min: number, max: number): number => {
    const raw = value(name);
    const n = raw === undefined ? fallback : Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be an integer ${min}-${max}.`);
    return n;
  };
  return {
    width: int('--width', 4000, 64, 12000), height: int('--height', 3000, 64, 12000), runs: int('--runs', 3, 1, 20), band: int('--band', 64, 1, 4096),
    out: refuseHeldOutPath(resolve(repoRoot, value('--out') ?? '.tmp/w-memsharespike')),
  };
}

/** Bytes of the full-size planes each arm holds at once: whole-frame keep + soft + alpha, banded alpha + two band rows. */
export function fullSizePlaneBytes(width: number, height: number, band: number): { readonly wholeFrame: number; readonly banded: number; readonly saved: number } {
  const plane = width * height, rows = 2 * Math.min(band, height) * width;
  return { wholeFrame: 3 * plane, banded: plane + rows, saved: 3 * plane - (plane + rows) };
}

/**
 * The object-model route's full-size matte, `min(upsample(mask), upsample(probability))`, computed band by band
 * into one output plane. Each band upsamples only its own rows (bilinear rows are independent), so the result is
 * byte-identical to the whole-frame computation. Prototype only: product code never imports this file.
 */
export function bandedMinUpsample(mask: Uint8Array, mw: number, mh: number, probability: Uint8Array, pw: number, ph: number,
  width: number, height: number, band: number): Uint8Array {
  const out = new Uint8Array(width * height);
  const keep = new Uint8Array(band * width), soft = new Uint8Array(band * width);
  const columns = (sw: number) => {
    const left = new Uint32Array(width), right = new Uint32Array(width), weights = new Float64Array(width);
    for (let x = 0; x < width; x++) {
      const sx = Math.max(0, Math.min(sw - 1, ((x + 0.5) * sw) / width - 0.5));
      const x0 = Math.floor(sx);
      left[x] = x0; right[x] = Math.min(sw - 1, x0 + 1); weights[x] = sx - x0;
    }
    return { left, right, weights };
  };
  const rowsInto = (src: Uint8Array, sw: number, sh: number, cols: ReturnType<typeof columns>, into: Uint8Array, y0: number, y1: number) => {
    if (sw === width && sh === height) { into.set(src.subarray(y0 * width, y1 * width)); return; }
    for (let y = y0; y < y1; y++) {
      const sy = Math.max(0, Math.min(sh - 1, ((y + 0.5) * sh) / height - 0.5));
      const r0 = Math.floor(sy), r1 = Math.min(sh - 1, r0 + 1), fy = sy - r0;
      const row0 = r0 * sw, row1 = r1 * sw, dst = (y - y0) * width;
      for (let x = 0; x < width; x++) {
        const x0 = cols.left[x]!, x1 = cols.right[x]!, fx = cols.weights[x]!;
        const top = src[row0 + x0]! * (1 - fx) + src[row0 + x1]! * fx;
        const bot = src[row1 + x0]! * (1 - fx) + src[row1 + x1]! * fx;
        into[dst + x] = Math.round(top * (1 - fy) + bot * fy);
      }
    }
  };
  const maskCols = columns(mw), probCols = columns(pw);
  for (let y0 = 0; y0 < height; y0 += band) {
    const y1 = Math.min(height, y0 + band), n = (y1 - y0) * width;
    rowsInto(mask, mw, mh, maskCols, keep, y0, y1);
    rowsInto(probability, pw, ph, probCols, soft, y0, y1);
    const at = y0 * width;
    for (let i = 0; i < n; i++) out[at + i] = Math.min(keep[i]!, soft[i]!);
  }
  return out;
}

/** The whole-frame computation exactly as `resolveLocalObjectSubject` does it. */
export function wholeFrameMinUpsample(mask: Uint8Array, mw: number, mh: number, probability: Uint8Array, pw: number, ph: number, width: number, height: number): Uint8Array {
  const keep = upsampleAlpha8Bilinear(mask, mw, mh, width, height);
  const soft = upsampleAlpha8Bilinear(probability, pw, ph, width, height);
  const alpha = new Uint8Array(keep.length);
  for (let i = 0; i < alpha.length; i++) alpha[i] = Math.min(keep[i]!, soft[i]!);
  return alpha;
}

/** A soft disc (the model's probability) and a hard, slightly smaller disc (the consolidated mask), seeded noise on both. */
export function syntheticMattes(seed: number, mw: number, mh: number, pw: number, ph: number): { mask: Uint8Array; probability: Uint8Array } {
  let s = seed >>> 0 || 1;
  const rnd = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 2 ** 32;
  const disc = (w: number, h: number, soft: boolean) => {
    const out = new Uint8Array(w * h), r = Math.min(w, h) * 0.32;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const d = Math.hypot(x - w / 2, y - h * 0.52) / r;
      out[y * w + x] = soft ? Math.max(0, Math.min(255, Math.round(255 * (1.15 - d) * 4 + 20 * (rnd() - 0.5)))) : (d < 0.97 || rnd() < 0.002 ? 255 : 0);
    }
    return out;
  };
  return { mask: disc(mw, mh, false), probability: disc(pw, ph, true) };
}

/** `localMethodWorkingGeometry` (methodLocalSubject.ts, not exported): longest edge 768. */
export function workingGeometry(width: number, height: number, maxEdge = 768): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const round1 = (n: number) => Math.round(n * 10) / 10;

function median(values: readonly number[]): number { const s = [...values].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; }

async function arms(args: SubjectTileArgs): Promise<unknown> {
  const gc = (globalThis as { gc?: () => void }).gc;
  if (!gc) throw new Error('Run with --expose-gc (the bench re-spawns itself with it).');
  const { deriveClassicalSubject } = await import('@/lib/automation/generalImage/methodLocalSubject');
  const { width, height } = args;
  const working = workingGeometry(width, height);
  const { mask, probability } = syntheticMattes(11, working.width, working.height, 1024, 1024);
  // A plain-backdrop product scene so the classical route answers and upsamples its matte to full size.
  const rgba = new Uint8Array(width * height * 4).fill(255);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (Math.hypot(x - width / 2, y - height * 0.52) < Math.min(width, height) * 0.3) { const i = (y * width + x) * 4; rgba[i] = 160; rgba[i + 1] = 90; rgba[i + 2] = 40; }
  }
  const measure = <T>(run: () => T): { ms: number; arrayBuffersMb: number; value: T } => {
    gc(); const base = process.memoryUsage().arrayBuffers;
    const at = performance.now();
    const value = run();
    const ms = performance.now() - at;
    return { ms, arrayBuffersMb: round1((process.memoryUsage().arrayBuffers - base) / MB), value };
  };
  const rows: { arm: string; ms: number[]; arrayBuffersMb: number[]; sha: string }[] = [
    { arm: 'classical (deriveClassicalSubject, whole frame)', ms: [], arrayBuffersMb: [], sha: '' },
    { arm: 'object route full-size matte, whole frame', ms: [], arrayBuffersMb: [], sha: '' },
    { arm: `object route full-size matte, banded ${args.band} rows`, ms: [], arrayBuffersMb: [], sha: '' },
  ];
  let classicalRoute = '';
  for (let run = 0; run < args.runs; run++) {
    const classical = measure(() => deriveClassicalSubject({ width, height, rgba }));
    classicalRoute = `${classical.value.evidence.route}${classical.value.evidence.reason ? ' refused ' + classical.value.evidence.reason : ''}`;
    rows[0]!.ms.push(classical.ms); rows[0]!.arrayBuffersMb.push(classical.arrayBuffersMb); rows[0]!.sha = classical.value.workingAlpha ? sha(classical.value.workingAlpha) : 'none';
    const whole = measure(() => wholeFrameMinUpsample(mask, working.width, working.height, probability, 1024, 1024, width, height));
    rows[1]!.ms.push(whole.ms); rows[1]!.arrayBuffersMb.push(whole.arrayBuffersMb); rows[1]!.sha = sha(whole.value);
    const banded = measure(() => bandedMinUpsample(mask, working.width, working.height, probability, 1024, 1024, width, height, args.band));
    rows[2]!.ms.push(banded.ms); rows[2]!.arrayBuffersMb.push(banded.arrayBuffersMb); rows[2]!.sha = sha(banded.value);
  }
  const summary = rows.map(r => ({ arm: r.arm, medianMs: round1(median(r.ms)), msSpread: [round1(Math.min(...r.ms)), round1(Math.max(...r.ms))],
    medianArrayBuffersMb: median(r.arrayBuffersMb), arrayBuffersSpread: [Math.min(...r.arrayBuffersMb), Math.max(...r.arrayBuffersMb)], sha256: r.sha }));
  const planes = fullSizePlaneBytes(width, height, args.band);
  return { width, height, working, classicalRoute, band: args.band, runs: args.runs, summary,
    bandedByteIdentical: rows[1]!.sha === rows[2]!.sha,
    analyticMb: { wholeFrame: round1(planes.wholeFrame / MB), banded: round1(planes.banded / MB), saved: round1(planes.saved / MB) } };
}

async function main(): Promise<void> {
  const args = parseSubjectTileArgs(process.argv);
  if (process.argv.includes('--in-child')) { process.stdout.write(JSON.stringify(await arms(args)) + '\n'); return; }
  const run = spawnSync(process.execPath, [...process.execArgv, '--expose-gc', process.argv[1]!, fileURLToPath(import.meta.url), ...process.argv.slice(2), '--in-child'],
    { encoding: 'utf8', cwd: repoRoot, maxBuffer: 1 << 24 });
  if (run.status !== 0) throw new Error(run.stderr.slice(-2000));
  const result = JSON.parse(run.stdout.trim().split('\n').at(-1)!) as unknown;
  mkdirSync(args.out, { recursive: true });
  writeFileSync(join(args.out, 'subjectTile.json'), JSON.stringify(result, null, 2) + '\n');
  process.stderr.write(JSON.stringify(result, null, 1) + '\n');
}

if (!process.env.VITEST) await main();
