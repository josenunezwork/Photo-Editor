// Hand-run bench (not in any gate): where selection-mask bytes live in a selection session, and what an 8-bit
// history snapshot would save. Spike for the w-selection8bit card; the numbers feed docs/adr/0258-draft-8-bit-selection-masks-in-undo-history.md.
// Usage: NODE_OPTIONS=--expose-gc npx vite-node scripts/bench/selectionMask/measure.ts [--mp 24] [--steps 10]
//
// The session mirrors editorStore.setSelectionDirect: every selection change makes a new Selection, and the history
// command keeps the before/after Documents (so their selections) reachable through its do/undo closures. Nothing is
// copied for history; each retained Float32 mask is a selection that some command still points at.
import { featherSelectionFast } from '@/lib/selection/featherSelectionFast';
import {
  growSelection,
  invertSelection,
  rasterizeEllipse,
  shrinkSelection,
  type Selection,
} from '@/model/Selection';

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && process.argv[at + 1] ? process.argv[at + 1]! : fallback;
}
const mp = Number(arg('mp', '24'));
const steps = Number(arg('steps', '10'));
if (!(mp > 0) || !Number.isInteger(steps) || steps < 4) throw new Error('--mp must be > 0 and --steps an integer >= 4.');

const MB = 1024 * 1024;
const gc = (globalThis as { gc?: () => void }).gc;
function heapArrayBuffers(): number {
  gc?.();
  return process.memoryUsage().arrayBuffers;
}
function timed<T>(fn: () => T): { ms: number; value: T } {
  const t0 = performance.now();
  const value = fn();
  return { ms: performance.now() - t0, value };
}

// ── The 8-bit codec under test (prototype; lives here until a phase-1 card adopts it) ──
const DECODE_LUT = (() => {
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i += 1) lut[i] = i / 255;
  return lut;
})();
function encodeMask8(data: Float32Array): Uint8Array {
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i += 1) {
    const v = data[i]!;
    out[i] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
  }
  return out;
}
function decodeMask8(data: Uint8Array): Float32Array {
  const out = new Float32Array(data.length);
  for (let i = 0; i < data.length; i += 1) out[i] = DECODE_LUT[data[i]!]!;
  return out;
}
function roundTripError(data: Float32Array): { max: number; mean: number; cycleStable: boolean } {
  const once = decodeMask8(encodeMask8(data));
  let max = 0;
  let sum = 0;
  for (let i = 0; i < data.length; i += 1) {
    const e = Math.abs(data[i]! - once[i]!) * 255;
    sum += e;
    if (e > max) max = e;
  }
  let cycled = once;
  for (let c = 0; c < 10; c += 1) cycled = decodeMask8(encodeMask8(cycled));
  let cycleStable = true;
  for (let i = 0; i < once.length && cycleStable; i += 1) cycleStable = once[i] === cycled[i];
  return { max, mean: sum / data.length, cycleStable };
}

const width = Math.round(Math.sqrt(mp * 1e6 * 1.5));
const height = Math.round((mp * 1e6) / width);
const maskMB = (width * height * 4) / MB;
console.log(`document ${width}x${height} (${((width * height) / 1e6).toFixed(1)} MP); one Float32 mask = ${maskMB.toFixed(1)} MB, Uint8 = ${(maskMB / 4).toFixed(1)} MB`);
if (!gc) console.log('note: run with NODE_OPTIONS=--expose-gc for retained figures after collection');

// ── 1. Session: select -> feather -> grow -> invert -> further edits, `steps` history commands in all ──
const base = heapArrayBuffers();
let peak = 0;
const sample = () => { peak = Math.max(peak, process.memoryUsage().arrayBuffers - base); };
const rect = { x: width * 0.1, y: height * 0.1, w: width * 0.8, h: height * 0.8 };
const ops: Array<[string, (s: Selection) => Selection]> = [
  ['feather 10', (s) => featherSelectionFast(s, 10, true)],
  ['grow 20', (s) => growSelection(s, 20)],
  ['invert', (s) => invertSelection(s, width, height)],
  ['shrink 5', (s) => shrinkSelection(s, 5, true)],
  ['invert', (s) => invertSelection(s, width, height)],
  ['feather 4', (s) => featherSelectionFast(s, 4, true)],
];
// Selections reachable from history (the before/after of each command); index 0 is "no selection".
const history: Array<Selection | null> = [null];
let live = timed(() => rasterizeEllipse(rect, { width, height, antialias: true })).value;
history.push(live);
sample();
const opMs: string[] = [];
for (let step = 1; step < steps; step += 1) {
  const [label, op] = ops[(step - 1) % ops.length]!;
  const r = timed(() => op(live));
  sample();
  live = r.value;
  history.push(live);
  opMs.push(`${label} ${r.ms.toFixed(0)} ms`);
}
const retainedFloat = heapArrayBuffers() - base;
const masks = history.filter((s): s is Selection => s !== null);
const distinct = new Set(masks.map((s) => s.data.buffer)).size;
console.log(`ops: ${opMs.join(', ')}`);
console.log(`retained after ${steps} commands: ${(retainedFloat / MB).toFixed(0)} MB in ${distinct} distinct Float32 masks`
  + ` (1 live + ${distinct - 1} reachable only from history); peak during session ${(peak / MB).toFixed(0)} MB`);

// ── 2. Same session if history-only masks were held as Uint8 (live stays Float32) ──
const encodeTimes: number[] = [];
const encoded: Uint8Array[] = [];
for (const s of masks) {
  if (s === live) continue;
  const r = timed(() => encodeMask8(s.data));
  encodeTimes.push(r.ms);
  encoded.push(r.value);
}
const keepLive = live;
history.length = 0;
masks.length = 0;
const retained8 = heapArrayBuffers() - base;
const savedMB = (retainedFloat - retained8) / MB;
console.log(`with Uint8 history snapshots: ${(retained8 / MB).toFixed(0)} MB retained, saves ${savedMB.toFixed(0)} MB`
  + ` (${(savedMB / Math.max(1, distinct - 1)).toFixed(0)} MB per history step); encode ${median(encodeTimes).toFixed(1)} ms median`);
const decode = timed(() => decodeMask8(encoded[encoded.length - 1]!));
console.log(`decode on undo: ${decode.ms.toFixed(1)} ms at ${mp} MP (budget < 30 ms); live mask ${keepLive.width}x${keepLive.height}`);

// ── 3. Round-trip fidelity (budget: max <= 1/255, mean <= 0.5/255, hard masks exact, cycles stable) ──
const hard = rasterizeEllipse(rect, { width, height, antialias: false });
const aa = rasterizeEllipse(rect, { width, height, antialias: true });
const cases: Array<[string, Selection]> = [
  ['hard ellipse', hard],
  ['antialiased ellipse', aa],
  ['feather r1', featherSelectionFast(aa, 1, true)],
  ['feather r10', featherSelectionFast(aa, 10, true)],
  ['feather r100', featherSelectionFast(aa, 100, true)],
];
for (const [name, s] of cases) {
  const e = roundTripError(s.data);
  console.log(`round-trip ${name}: max ${e.max.toFixed(3)}/255, mean ${e.mean.toFixed(3)}/255, 10 cycles stable ${e.cycleStable}`);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)]! : 0;
}

// ── 4. Store session (w-sel8-deep): `select A, paint x3, select B, paint x3, select C` on the active tab ──
// Run with --store (and --paint resource|document|both). Counts which Float32 masks history still keeps after the
// sequence and how many bytes the selections retain, then times Undo back through every step (decode latency).
if (process.argv.includes('--store')) await measureStoreSession();

async function measureStoreSession(): Promise<void> {
  const { useEditorStore } = await import('@/state/editorStore');
  const { createHistoryState } = await import('@/state/history');
  const { createDocument } = await import('@/model/Document');
  const { createRasterLayer } = await import('@/model/Layer');
  const paintKind = arg('paint', 'both');
  const store = () => useEditorStore.getState();
  const settle = async () => {
    for (let pass = 0; pass < 6; pass += 1) { gc?.(); await new Promise((resolve) => setTimeout(resolve, 1)); }
  };
  const runs: Array<{ retainedMB: number; float32Kept: number; billedMB: number; undoMs: number[] }> = [];
  for (let run = 0; run < 3; run += 1) {
    useEditorStore.setState({ document: null, history: createHistoryState() });
    await settle();
    const layer = createRasterLayer({ height, name: 'Base', width });
    useEditorStore.setState({
      document: createDocument({ activeLayerId: layer.id, height, layers: [layer], name: 'Bench', width }),
      activeLayerId: layer.id, selectedLayerIds: [layer.id], history: createHistoryState(120, 8 * 1024 * MB),
      historyThumbnailCaptureTarget: null, dirty: false,
    });
    await settle();
    const base = process.memoryUsage().arrayBuffers;
    let paints = 0;
    const paint = () => {
      paints += 1;
      const kind = paintKind === 'both' ? (paints % 2 ? 'resource' : 'document') : paintKind;
      if (kind === 'resource') store().commitCompletedResourceCommand('Brush', () => {}, () => {});
      else store().addGuide('vertical', paints * 10);
    };
    const masks: Array<WeakRef<ArrayBufferLike>> = [];
    const select = (label: string, at: number) => {
      store().setSelectionDirect(rasterizeEllipse(
        { x: width * at, y: height * at, w: width * 0.5, h: height * 0.5 }, { width, height, antialias: true }), label);
      masks.push(new WeakRef(store().document!.selection!.data.buffer));
    };
    select('Select A', 0.1); paint(); paint(); paint();
    select('Select B', 0.2); paint(); paint(); paint();
    select('Select C', 0.3);
    await settle();
    const retainedMB = (process.memoryUsage().arrayBuffers - base) / MB;
    const float32Kept = masks.slice(0, -1).filter((ref) => ref.deref() !== undefined).length;
    const billedMB = store().history.estimatedMemoryBytes / MB;
    const undoMs: number[] = [];
    while (store().history.undoStack.length > 0) {
      const t0 = performance.now();
      store().undo();
      void store().document?.selection?.data.length;
      undoMs.push(performance.now() - t0);
    }
    runs.push({ retainedMB, float32Kept, billedMB, undoMs });
  }
  const pick = (f: (r: typeof runs[number]) => number) => median(runs.map(f));
  console.log(`store session (paint=${paintKind}) at ${(width * height / 1e6).toFixed(1)} MP, median of ${runs.length}:`
    + ` retained selection bytes ${pick((r) => r.retainedMB).toFixed(0)} MB, history billed ${pick((r) => r.billedMB).toFixed(0)} MB,`
    + ` non-live Float32 masks kept ${pick((r) => r.float32Kept)} of 2`);
  console.log(`undo latency per step (median of runs; steps newest first): ${runs[0]!.undoMs.map((_, i) => pick((r) => r.undoMs[i]!).toFixed(1)).join(' / ')} ms`);
}
