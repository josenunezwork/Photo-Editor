/**
 * Timing bench for measureRemovalCollateralDraft on synthetic scenes (no photos): the 512x512 banded ground with a cup
 * cut by the zone (bands a quarter period out of phase, the slow case) and the 12 MP bound case. Median of 3 runs each.
 *
 *   npx vite-node scripts/bench/collateralDraft/measure.ts [--only banded|bound]
 */
import { measureRemovalCollateralDraft } from '../../generalImageWorker/removalCollateralDraft';

interface Scene { name: string; args: Parameters<typeof measureRemovalCollateralDraft> }

function bandedScene(shift: number): Scene {
  const W = 512, H = 512, P = W * H;
  const BAR = [232, 230, 226], RED = [200, 60, 60], PALE = [228, 226, 220], MUG = [240, 238, 232];
  const inZone = (x: number, y: number) => x >= 100 && x < 400 && y >= 180 && y < 340;
  const bar = (x: number, y: number) => x >= 150 && x < 330 && y >= 240 && y < 260;
  const inCup = (x: number, y: number) => Math.hypot(x - 430, y - 260) < 70;
  const bands = (s: number) => (y: number) => (Math.floor((y + s) / 32) % 2 ? RED : PALE);
  const src = new Uint8Array(P * 4), out = new Uint8Array(P * 4), zone = new Uint8Array(P * 4), core = new Uint8Array(P);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, at = i * 4, colour = bar(x, y) ? BAR : inCup(x, y) ? MUG : bands(0)(y);
    src.set([...colour, 255], at);
    out.set([...(inZone(x, y) ? bands(shift)(y) : colour), 255], at);
    if (inZone(x, y)) zone[at + 3] = 255;
    if (bar(x, y)) core[i] = 255;
  }
  return { name: `512x512 banded, ${shift} px out of phase`, args: [src, out, zone, zone, W, H, { core, protectedPixels: new Uint8Array(P) }] };
}

function boundScene(): Scene {
  const w = 4096, h = 3072, p = w * h, src = new Uint8Array(p * 4), out = new Uint8Array(p * 4), zone = new Uint8Array(p * 4), core = new Uint8Array(p);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const at = (y * w + x) * 4, z = x > 300 && x < 3800 && y > 400 && y < 2600;
    src.set([...(Math.floor(x / 12) % 2 ? [200, 60, 60] : [235, 215, 180]), 255], at);
    out.set([...(z ? (Math.floor((x + 6) / 12) % 2 ? [200, 60, 60] : [235, 215, 180]) : src.subarray(at, at + 3)), 255], at);
    if (z) zone[at + 3] = 255;
    if (z && y > 1400 && y < 1450 && x < 3000) core[y * w + x] = 255;
  }
  return { name: '12 MP bound (4096x3072 stripes)', args: [src, out, zone, zone, w, h, { core, protectedPixels: new Uint8Array(p) }] };
}

const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;
const scenes: (() => Scene)[] = [];
if (!only || only === 'banded') scenes.push(() => bandedScene(16), () => bandedScene(0));
if (!only || only === 'bound') scenes.push(boundScene);
for (const make of scenes) {
  const scene = make(), times: number[] = [];
  let erased = -1;
  for (let run = 0; run < 3; run++) {
    const started = performance.now();
    erased = measureRemovalCollateralDraft(...scene.args)?.erased ?? 0;
    times.push(performance.now() - started);
  }
  times.sort((a, b) => a - b);
  console.log(`${scene.name}: median ${Math.round(times[1]!)} ms (runs ${times.map(Math.round).join(', ')}), erased ${erased}`);
}
