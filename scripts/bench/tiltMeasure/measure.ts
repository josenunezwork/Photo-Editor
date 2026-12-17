// Hand-run measurement of measureProductTilt (src/lib/marketplace/productTilt.ts); not in any gate.
// 1. Synthetic: rectangles, boxes with door lines and round/organic products on a white sweep, with a soft shadow,
//    sensor noise and a real JPEG round trip, rotated by planted angles. Reports recovered-angle error per angle,
//    over-0.7-degree hits on level images, the null rate on round products, and what the engine's
//    measurePerspectiveCorrection finds on the same images.
// 2. Development photos: the named mailbox and locker lists (tests/runner/smb-development-photo-files.ts) by exact path only,
//    at the source check's 320-px working size. Reports counts and a histogram only (no names, no images), and
//    ms per photo for measureCataloguePhoto and measureProductTilt.
// Usage: npx vite-node scripts/bench/tiltMeasure/measure.ts [--smb <smb root>]. Numbers go to .tmp/w-tiltfinding/.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import jpeg from 'jpeg-js';
import { measurePerspectiveCorrection } from '@/lib/automation/generalImage/perspectiveStraighten';
import { measureProductTilt } from '@/lib/marketplace/productTilt';
import { measureCataloguePhoto } from '@/ui/projects/catalogue-check-lazy/catalogueMeasurement';
import { readSmbLockerPhotoNames, smbMailboxPhotoNames } from '../../../tests/runner/smb-development-photo-files';

const repoRoot = resolve(import.meta.dirname, '../../..');
const outDir = resolve(repoRoot, '.tmp/w-tiltfinding');
const HELD_OUT = /hold[-_]?out|held[-_]?out/iu;
const ANALYSIS_EDGE = 320;

export type Shape = 'box' | 'doors' | 'round' | 'ellipse' | 'blob';
export interface Scene {
  readonly shape: Shape; readonly degrees: number; readonly seed: number;
  readonly width: number; readonly height: number; readonly jpegQuality: number | null;
}

function random(seed: number) {
  let state = (seed * 2654435761) >>> 0 || 1;
  return () => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) / 4294967296; };
}

/** RGBA of a product on a white sweep, the whole scene turned clockwise by `degrees` about the frame centre. */
export function renderScene({ shape, degrees, seed, width, height, jpegQuality }: Scene): { width: number; height: number; data: Uint8Array } {
  const rand = random(seed + 17);
  const base = Math.min(width, height);
  const pw = base * (0.45 + 0.25 * rand()) * (shape === 'round' ? 1 : 1 + 0.25 * rand());
  const ph = shape === 'round' ? pw : base * (0.45 + 0.3 * rand());
  const cx = width / 2 + (rand() - 0.5) * base * 0.12, cy = height / 2 + (rand() - 0.5) * base * 0.1;
  const tone = 50 + 120 * rand();
  const doors = 2 + Math.floor(rand() * 4);
  const lobes = 3 + Math.floor(rand() * 3), phase = rand() * 6.28;
  const angle = degrees * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  const inside = (x: number, y: number): number => {
    const dx = x - cx, dy = y - cy;
    if (shape === 'box' || shape === 'doors') {
      if (Math.abs(dx) > pw / 2 || Math.abs(dy) > ph / 2) return -1;
      if (shape === 'doors') {
        const col = (dx + pw / 2) / (pw / doors);
        if (Math.abs(col - Math.round(col)) * (pw / doors) < 0.8 && Math.abs(dy) < ph / 2 - 4) return tone * 0.5;
        if (Math.abs(dy - ph * 0.1) < 0.8) return tone * 0.6;
        const local = col - Math.floor(col);
        if (Math.abs(local - 0.8) * (pw / doors) < 2 && Math.abs(dy + ph * 0.15) < 5) return 230;
      }
      return tone + 10 * Math.sin((dx + dy) * 0.3);
    }
    let r = Math.hypot(dx / (pw / 2), dy / (ph / 2));
    if (shape === 'blob') r /= 1 + 0.12 * Math.sin(lobes * Math.atan2(dy, dx) + phase);
    return r <= 1 ? tone + 25 * (1 - r) : -1;
  };
  const backdrop = (x: number, y: number): number => {
    const sweep = 250 - 6 * (y / height);
    const sx = (x - cx) / (pw * 0.6), sy = (y - (cy + ph / 2 + base * 0.02)) / (base * 0.05);
    return sweep - 45 * Math.exp(-(sx * sx + sy * sy));
  };
  const data = new Uint8Array(width * height * 4);
  const noise = random(seed + 99);
  const S = 3;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let j = 0; j < S; j++) {
        for (let i = 0; i < S; i++) {
          const ox = x + (i + 0.5) / S - width / 2, oy = y + (j + 0.5) / S - height / 2;
          const sx = ox * cos + oy * sin + width / 2, sy = -ox * sin + oy * cos + height / 2;
          const value = inside(sx, sy);
          sum += value >= 0 ? value : backdrop(sx, sy);
        }
      }
      const gaussian = (noise() + noise() + noise() - 1.5) * 2;
      const v = Math.max(0, Math.min(255, Math.round(sum / (S * S) + 2.5 * gaussian)));
      const o = (y * width + x) * 4;
      data[o] = v; data[o + 1] = v; data[o + 2] = Math.min(255, v + 3); data[o + 3] = 255;
    }
  }
  if (jpegQuality === null) return { width, height, data };
  const encoded = jpeg.encode({ width, height, data }, jpegQuality);
  const decoded = jpeg.decode(encoded.data, { useTArray: true, formatAsRGBA: true });
  return { width, height, data: new Uint8Array(decoded.data) };
}

/** Area-average downsample to the check's working size, as the browser canvas does. */
function toWorkingSize(source: { width: number; height: number; data: Uint8Array }) {
  const scale = Math.min(1, ANALYSIS_EDGE / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * scale)), height = Math.max(1, Math.round(source.height * scale));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * source.height / height), y1 = Math.max(y0 + 1, Math.floor((y + 1) * source.height / height));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * source.width / width), x1 = Math.max(x0 + 1, Math.floor((x + 1) * source.width / width));
      const sum = [0, 0, 0, 0];
      for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) {
        const o = (sy * source.width + sx) * 4;
        for (let c = 0; c < 4; c++) sum[c]! += source.data[o + c]!;
      }
      const n = (y1 - y0) * (x1 - x0), o = (y * width + x) * 4;
      for (let c = 0; c < 4; c++) data[o + c] = Math.round(sum[c]! / n);
    }
  }
  return { width, height, data };
}

const SIZES: ReadonlyArray<readonly [number, number]> = [[320, 240], [320, 320], [240, 320]];
const PLANTED = [0.5, 1, 2, 3, 5];

function synthetic() {
  const rows: { planted: number; shape: Shape; found: number | null; perspective: number | null }[] = [];
  let seed = 1;
  const run = (shape: Shape, degrees: number) => {
    const [width, height] = SIZES[seed % SIZES.length]!;
    const pixels = renderScene({ shape, degrees, seed: seed++, width, height, jpegQuality: 70 + (seed % 3) * 10 });
    const tilt = measureProductTilt(pixels);
    const perspective = measurePerspectiveCorrection(pixels, { width, height });
    rows.push({ planted: degrees, shape, found: tilt?.degrees ?? null, perspective: perspective?.beforeDegrees ?? null });
  };
  for (const degrees of PLANTED) for (const sign of [1, -1]) for (const shape of ['box', 'doors'] as const) for (let k = 0; k < 4; k++) run(shape, sign * degrees);
  for (let k = 0; k < 40; k++) run(k % 2 ? 'doors' : 'box', 0);
  for (const shape of ['round', 'ellipse', 'blob'] as const) for (const degrees of [0, 1, 3, -2]) for (let k = 0; k < 4; k++) run(shape, degrees);
  for (let k = 0; k < 8; k++) run(k % 2 ? 'doors' : 'box', (k % 4 < 2 ? 1 : -1) * 12);

  const accuracy = PLANTED.map(degrees => {
    const cells = rows.filter(row => (row.shape === 'box' || row.shape === 'doors') && Math.abs(row.planted) === degrees);
    const errors = cells.map(row => row.found === null ? null : Math.abs(row.found - row.planted));
    const measured = errors.filter((e): e is number => e !== null);
    const perspective = cells.filter(row => row.perspective !== null);
    return {
      planted: degrees, images: cells.length, nulls: cells.length - measured.length,
      maxError: measured.length ? Math.max(...measured) : null,
      meanError: measured.length ? measured.reduce((a, b) => a + b, 0) / measured.length : null,
      perspectiveFound: perspective.length,
      perspectiveMaxError: perspective.length ? Math.max(...perspective.map(row => Math.abs(row.perspective! - Math.abs(row.planted)))) : null,
    };
  });
  const level = rows.filter(row => row.planted === 0 && (row.shape === 'box' || row.shape === 'doors'));
  const round = rows.filter(row => row.shape === 'round' || row.shape === 'ellipse' || row.shape === 'blob');
  const lean = rows.filter(row => Math.abs(row.planted) === 12);
  return {
    accuracy,
    level: { images: level.length, over07: level.filter(row => row.found !== null && Math.abs(row.found) > 0.7).length,
      nulls: level.filter(row => row.found === null).length, maxAbs: Math.max(...level.map(row => Math.abs(row.found ?? 0))),
      perspectiveFound: level.filter(row => row.perspective !== null).length },
    round: { images: round.length, nulls: round.filter(row => row.found === null).length },
    lean12: { images: lean.length, nulls: lean.filter(row => row.found === null).length },
  };
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)]! : null;
}

function defaultSmbRoot(): string {
  const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: repoRoot, encoding: 'utf8' }).trim();
  return join(dirname(common), 'tests/fixtures/photos/smb');
}

function refuseHeldOut(path: string): string {
  if (HELD_OUT.test(path)) throw new Error('Refusing a held-out path.');
  return path;
}

/** Exact named paths only; a name that is not present is counted as missing, never searched for. */
function photos(list: string, paths: readonly string[]) {
  const tilts: (number | null)[] = [];
  const catalogueMs: number[] = [], tiltMs: number[] = [];
  let busy = 0, missing = 0, undecodable = 0, over07NotBusy = 0;
  for (const path of paths) {
    if (!existsSync(refuseHeldOut(path))) { missing++; continue; }
    let decoded: { width: number; height: number; data: Uint8Array };
    try {
      decoded = jpeg.decode(readFileSync(path), { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 2048 });
    } catch { undecodable++; continue; }
    const pixels = toWorkingSize({ width: decoded.width, height: decoded.height, data: new Uint8Array(decoded.data) });
    let start = performance.now();
    const measurement = measureCataloguePhoto(pixels, decoded.width, decoded.height);
    catalogueMs.push(performance.now() - start);
    start = performance.now();
    const tilt = measureProductTilt(pixels);
    tiltMs.push(performance.now() - start);
    if (measurement.busy) busy++;
    else if (tilt && Math.abs(tilt.degrees) > 0.7) over07NotBusy++;
    tilts.push(tilt?.degrees ?? null);
  }
  const measured = tilts.filter((t): t is number => t !== null).map(Math.abs);
  const bins = [0, 0.3, 0.7, 1, 2, 3, 5, 8];
  const histogram = bins.map((low, i) => ({ from: low, to: bins[i + 1] ?? null,
    count: measured.filter(t => t >= low && (i + 1 >= bins.length || t < bins[i + 1]!)).length }));
  return {
    list, named: paths.length, read: tilts.length, missing, undecodable, busy,
    measured: measured.length, nulls: tilts.length - measured.length,
    over07: measured.filter(t => t > 0.7).length, over07NotBusy, histogramAbsDegrees: histogram,
    msPerPhoto: { catalogue: median(catalogueMs), tilt: median(tiltMs) },
  };
}

async function main() {
  const at = process.argv.indexOf('--smb');
  const smb = refuseHeldOut(at >= 0 ? resolve(process.argv[at + 1]!) : defaultSmbRoot());
  const lockerNames = await readSmbLockerPhotoNames(smb).catch(() => null);
  const lockerPaths = (lockerNames ?? []).map(name => {
    const primary = join(smb, 'lockers-1000', name);
    return existsSync(refuseHeldOut(primary)) ? primary : join(smb, 'lockers', name);
  });
  const result = {
    synthetic: synthetic(),
    photos: [
      photos('smbMailboxPhotoNames', smbMailboxPhotoNames.map(name => join(smb, 'mailboxes', name))),
      ...lockerNames ? [photos('readSmbLockerPhotoNames', lockerPaths)] : [],
    ],
  };
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, 'measure.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 2));
}

await main();
