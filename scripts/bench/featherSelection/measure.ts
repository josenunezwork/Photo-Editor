// Hand-run bench (not in any gate): exact featherSelection vs featherSelectionFast on a synthetic selection.
// Usage: npx vite-node scripts/bench/featherSelection/measure.ts [--mp 12,24] [--radii 5,10,25,50,100]
import { featherSelectionFast } from '@/lib/selection/featherSelectionFast';
import { createSelectionFromMask, featherSelection } from '@/model/Selection';

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && process.argv[at + 1] ? process.argv[at + 1]! : fallback;
}
const mps = arg('mp', '12,24').split(',').map(Number);
const radii = arg('radii', '5,7,10,25,50,100').split(',').map(Number);
if (![...mps, ...radii].every((n) => Number.isFinite(n) && n > 0)) throw new Error('--mp and --radii must be positive numbers.');

function timed<T>(fn: () => T): { ms: number; value: T } {
  const t0 = performance.now();
  const value = fn();
  return { ms: performance.now() - t0, value };
}

for (const mp of mps) {
  const width = Math.round(Math.sqrt(mp * 1e6 * 1.5));
  const height = Math.round((mp * 1e6) / width);
  const data = new Float32Array(width * height);
  // A large soft-edged ellipse covering most of the frame: the worst case for window size.
  const cx = width / 2;
  const cy = height / 2;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const d = ((x - cx) / (width * 0.45)) ** 2 + ((y - cy) / (height * 0.45)) ** 2;
      data[y * width + x] = d < 1 ? 1 : 0;
    }
  }
  const sel = createSelectionFromMask(width, height, data);
  for (const radius of radii) {
    const exact = timed(() => featherSelection(sel, radius, true));
    const fast = timed(() => featherSelectionFast(sel, radius, true));
    let maxErr = 0;
    let sum = 0;
    for (let i = 0; i < exact.value.data.length; i += 1) {
      const e = Math.abs(exact.value.data[i]! - fast.value.data[i]!) * 255;
      if (e > maxErr) maxErr = e;
      sum += e;
    }
    const rss = Math.round(process.memoryUsage().rss / 1e6);
    console.log(
      `${mp} MP (${width}x${height}) r${radius}: exact ${exact.ms.toFixed(0)} ms, fast ${fast.ms.toFixed(0)} ms, ` +
        `x${(exact.ms / fast.ms).toFixed(1)}, max err ${maxErr.toFixed(2)}/255, mean ${(sum / data.length).toFixed(3)}/255, rss ${rss} MB`,
    );
  }
}
