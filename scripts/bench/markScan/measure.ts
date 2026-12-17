// Hand-run timing for the margin-mark scan (not in any gate). It builds one synthetic photo in memory (no photo files):
// a dark product on a white sweep with a soft floor shadow and a thin-stroke caption on the left margin, then times
// `downscaleForBrandMarkLearning` and `proposeDetachedMarginMarks` separately and prints the median of N runs each.
// Each run nudges one corner pixel by a level so the studio-sweep fit memory never answers from an earlier run: a batch
// meets every photo once, so the cold cost is the one a 300-photo run pays. `--plain` drops the caption (the common
// photo: no mark, the scan rejects early).
// Usage: npx vite-node scripts/bench/markScan/measure.ts [--width 4000 --height 3000] [--runs 3] [--plain]
import { downscaleForBrandMarkLearning, proposeDetachedMarginMarks, type BrandMarkRaster } from '@/lib/marketplace/brandMarks';

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && process.argv[at + 1] ? process.argv[at + 1]! : fallback;
}
const plain = process.argv.includes('--plain');
const width = Number(arg('width', '4000')), height = Number(arg('height', '3000')), runs = Number(arg('runs', '3'));
if (![width, height].every(v => Number.isInteger(v) && v >= 64 && v <= 20000)) throw new Error('--width and --height must be integers 64–20000.');
if (!Number.isInteger(runs) || runs < 1 || runs > 50) throw new Error('--runs must be an integer 1–50.');

function rect(img: BrandMarkRaster, x0: number, y0: number, w: number, h: number, rgb: readonly [number, number, number]) {
  for (let y = Math.max(0, y0); y < Math.min(img.height, y0 + h); y++) {
    for (let x = Math.max(0, x0); x < Math.min(img.width, x0 + w); x++) {
      const p = (y * img.width + x) * 4;
      img.rgba[p] = rgb[0]; img.rgba[p + 1] = rgb[1]; img.rgba[p + 2] = rgb[2]; img.rgba[p + 3] = 255;
    }
  }
}

/** Product on white with a floor shadow and a thin-stroke caption, at the requested size. */
function syntheticPhoto(): BrandMarkRaster {
  const img: BrandMarkRaster = { width, height, rgba: new Uint8Array(width * height * 4).fill(255) };
  const u = Math.min(width, height) / 600;
  rect(img, Math.round(width * 0.53), Math.round(height * 0.12), Math.round(width * 0.37), Math.round(height * 0.76), [68, 76, 88]);
  rect(img, Math.round(width * 0.52), Math.round(height * 0.88), Math.round(width * 0.4), Math.round(12 * u), [232, 232, 232]);
  const gw = Math.round(10 * u), gh = Math.round(18 * u), step = Math.round(15 * u), s = Math.max(1, Math.round(2 * u));
  const lines: ReadonlyArray<readonly [number, number, number]> = plain ? [] : [[36, 160, 8], [42, 192, 6], [54, 224, 3]];
  for (const [x0, y0, count] of lines) {
    for (let i = 0; i < count; i++) {
      const gx = Math.round(x0 * u) + i * step, gy = Math.round(y0 * u);
      rect(img, gx, gy, s, gh, [95, 95, 95]);
      if (i % 3 === 0) { rect(img, gx, gy, gw, s, [95, 95, 95]); rect(img, gx, gy + (gh >> 1), gw - s, s, [95, 95, 95]); rect(img, gx, gy + gh - s, gw, s, [95, 95, 95]); }
      else if (i % 3 === 1) { rect(img, gx + gw - s, gy, s, gh, [95, 95, 95]); rect(img, gx, gy + (gh >> 1), gw, s, [95, 95, 95]); }
      else { rect(img, gx, gy + gh - s, gw, s, [95, 95, 95]); rect(img, gx + (gw >> 1), gy - 2 * s, s, s, [95, 95, 95]); }
    }
  }
  return img;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[s.length >> 1]!;
}

const photo = syntheticPhoto();
const downscaleMs: number[] = [];
const scanMs: number[] = [];
let found = false;
for (let r = 0; r < runs; r++) {
  photo.rgba[0] = 255 - (r % 2);
  photo.rgba[1] = 255 - (r >> 1);
  let t = performance.now();
  const small = downscaleForBrandMarkLearning(photo);
  downscaleMs.push(performance.now() - t);
  if (small.width < 1) throw new Error('empty downscale');
  t = performance.now();
  found = proposeDetachedMarginMarks(photo).found;
  scanMs.push(performance.now() - t);
}
console.log(JSON.stringify({
  width, height, runs, plain,
  downscaleMedianMs: Math.round(median(downscaleMs) * 10) / 10,
  scanMedianMs: Math.round(median(scanMs) * 10) / 10,
  scanFound: found,
  downscaleMs: downscaleMs.map(v => Math.round(v)),
  scanMs: scanMs.map(v => Math.round(v)),
}));
