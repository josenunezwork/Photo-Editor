// Hand-run plane audit for one Method photo (not in any gate). It makes one synthetic JPEG under .tmp/ (no photos),
// then runs the Method worker's per-photo path in this process: prepareCatalogueMethod (decode, then runLocalMethod)
// and encodeLocalMethodOutputs. Every typed array or ArrayBuffer of at least width x height bytes is recorded with its
// allocating stack and live range; process.memoryUsage() is read at each allocation and at each stage label
// (measureLocalMethodRaster's performance.measure, plus the script's own prepare/encode marks). The sampling heap
// profiler covers the JS heap only: it never sees ArrayBuffer backing stores, so planes come from wrapped constructors.
// A first, uninstrumented run of the same photo checks that the wrapping leaves the output bytes unchanged.
// Usage: npx vite-node scripts/bench/planes/measure.ts [--width 4000 --height 3000] [--target 2000] [--gc]
//   --gc forces a full collection at each stage boundary, so live ranges follow reachability instead of GC timing.
import { mkdir, writeFile } from 'node:fs/promises';
import { Session } from 'node:inspector/promises';
import { resolve, relative } from 'node:path';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import jpeg from 'jpeg-js';
import { encodeLocalMethodOutputs } from '@/lib/automation/generalImage/methodOutputs';
import { localMethodFixture } from '@/test/localMethodFixture';
import { prepareCatalogueMethod } from '../../catalogue/localMethod';

const MB = 1e6;
const repoRoot = resolve(import.meta.dirname, '../../..');
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && process.argv[at + 1] ? process.argv[at + 1]! : fallback;
}
const width = Number(arg('width', '4000')), height = Number(arg('height', '3000')), target = Number(arg('target', '2000'));
const forceGc = process.argv.includes('--gc');
const outDir = resolve(repoRoot, arg('out', '.tmp/bench/planes'));
if (/holdout|heldout/i.test(outDir)) throw new Error('Refusing a held-out path.');
if (![width, height, target].every(n => Number.isInteger(n) && n >= 64 && n <= 20000)) throw new Error('--width, --height and --target must be integers 64–20000.');
const planeBytes = width * height;

/** A product on white: a shaded box with texture, a lighter lid and a soft floor shadow, so every stage has work. */
function syntheticJpeg(): Uint8Array {
  const data = new Uint8Array(planeBytes * 4);
  const left = Math.round(width * 0.3), right = Math.round(width * 0.7), top = Math.round(height * 0.18), bottom = Math.round(height * 0.82);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    let r = 255, g = 255, b = 255;
    if (x >= left && x < right && y >= top && y < bottom) {
      const shade = 0.6 + 0.4 * (x - left) / (right - left), lid = y < top + (bottom - top) * 0.15 ? 40 : 0;
      const grain = ((x * 7919 + y * 104729) % 23) - 11;
      r = 150 * shade + lid + grain; g = 90 * shade + lid + grain; b = 60 * shade + lid + grain;
    } else if (y >= bottom && y < bottom + height * 0.03 && x > left - width * 0.02 && x < right + width * 0.02) {
      const fall = (y - bottom) / (height * 0.03); r = g = b = 200 + 55 * fall;
    }
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
  }
  return jpeg.encode({ width, height, data }, 92).data;
}

// --- allocation tracking --------------------------------------------------------------------------------------
interface Alloc { id: number; bytes: number; kind: string; site: string; frames: string[]; t: number; freedT: number | null }
interface Reading { t: number; rss: number; heapUsed: number; arrayBuffers: number; trackedLive: number }
interface Boundary { label: string; start: number; end: number }
const allocs: Alloc[] = [];
const readings: Reading[] = [];
const boundaries: Boundary[] = [];
let tracking = false, trackedLive = 0;
const registry = new FinalizationRegistry<Alloc>(record => { record.freedT = performance.now(); trackedLive -= record.bytes; });
const ownFile = import.meta.filename;

function read(): void {
  const usage = process.memoryUsage();
  readings.push({ t: performance.now(), rss: usage.rss, heapUsed: usage.heapUsed, arrayBuffers: usage.arrayBuffers, trackedLive });
}
function frames(): string[] {
  const stack = new Error().stack?.split('\n').slice(1) ?? [];
  return stack.map(line => line.trim().replace(/^at /, '')).filter(line => !line.includes(ownFile) && !line.includes('node:internal')
    && !line.startsWith('new Proxy') && !line.startsWith('Proxy.')).slice(0, 8)
    .map(line => line.replace(`file://${repoRoot}/`, '').replace(`${repoRoot}/`, ''));
}
function record(value: unknown, kind: string): void {
  if (!tracking) return;
  const buffer = value instanceof ArrayBuffer ? value : ArrayBuffer.isView(value) ? value.buffer : null;
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < planeBytes) return;
  const stack = frames();
  const entry: Alloc = { id: allocs.length, bytes: buffer.byteLength, kind, site: stack[0] ?? '(unknown)', frames: stack, t: performance.now(), freedT: null };
  allocs.push(entry); trackedLive += entry.bytes;
  registry.register(buffer, entry);
  read();
}
const VIEW_NAMES = ['Uint8Array', 'Uint8ClampedArray', 'Int8Array', 'Uint16Array', 'Int16Array', 'Uint32Array', 'Int32Array',
  'Float32Array', 'Float64Array', 'ArrayBuffer'] as const;
const natives = new Map<string, unknown>();
function instrument(): void {
  const globals = globalThis as unknown as Record<string, new (...args: unknown[]) => unknown>;
  for (const name of VIEW_NAMES) {
    const Native = globals[name]!;
    natives.set(name, Native);
    const proxy: typeof Native = new Proxy(Native, {
      construct(targetCtor, args, newTarget) {
        const made = Reflect.construct(targetCtor, args, newTarget === proxy ? targetCtor : newTarget) as object;
        // A view over an existing buffer allocates nothing.
        const first = args[0];
        if (!(first instanceof ArrayBuffer) && !(typeof SharedArrayBuffer !== 'undefined' && first instanceof SharedArrayBuffer)) record(made, `new ${name}`);
        return made;
      },
    });
    globals[name] = proxy;
  }
  // Copies through species or static helpers bypass the constructors above.
  const TypedArray = Object.getPrototypeOf(Uint8Array.prototype) as Record<string, (...args: unknown[]) => unknown>;
  for (const method of ['slice', 'map', 'filter'] as const) {
    const original = TypedArray[method]!;
    TypedArray[method] = function (this: unknown, ...args: unknown[]) { const made = original.apply(this, args); record(made, `.${method}`); return made; };
  }
  const bufferProto = ArrayBuffer.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
  const bufferSlice = bufferProto.slice!;
  bufferProto.slice = function (this: unknown, ...args: unknown[]) { const made = bufferSlice.apply(this, args); record(made, 'ArrayBuffer.slice'); return made; };
}

setFlagsFromString('--expose-gc');
const fullGc = runInNewContext('gc') as () => void;
const gc = forceGc ? fullGc : null;
const nativeMeasure = performance.measure.bind(performance);
function boundary(label: string, start: number): void {
  if (!tracking) return;
  read();
  boundaries.push({ label, start, end: performance.now() });
  if (gc) gc();
}
performance.measure = ((name: string, options?: PerformanceMeasureOptions) => {
  const start = typeof options?.start === 'number' ? options.start : performance.now();
  boundary(name, start);
  return nativeMeasure(name, options);
}) as typeof performance.measure;

// --- the per-photo path (methodWorker.executeMethodWorkInner without logo or caption retries) ---------------------
const fixture = await localMethodFixture();
const method: typeof fixture = { ...fixture, artifact: { ...fixture.artifact, targetProfile: { ...fixture.artifact.targetProfile, width: target, height: target } } };
async function runPhoto(bytes: Uint8Array) {
  const prepareStart = performance.now();
  const result = await prepareCatalogueMethod({ bytes, method, parameters: {} });
  boundary('script:prepare-tail', prepareStart);
  const candidate = result.status === 'checks-passed' ? result.candidate : 'draft' in result ? result.draft : undefined;
  const encodeStart = performance.now();
  const outputs = candidate && 'methodDigest' in result.receipt ? await encodeLocalMethodOutputs(candidate, method, result.receipt) : [];
  boundary('script:encode', encodeStart);
  return { status: result.status, failures: result.receipt.failures, outputs: outputs.map(o => ({ name: o.name, sha256: o.sha256, bytes: o.bytes.byteLength })) };
}

await mkdir(outDir, { recursive: true });
const photo = syntheticJpeg();
const photoPath = resolve(outDir, `synthetic-${width}x${height}.jpg`);
await writeFile(photoPath, photo);
await writeFile(resolve(outDir, `synthetic-${target}.look.json`), JSON.stringify(method));
const plain = await runPhoto(photo);
// Start the measured run from a clean heap so the base excludes the first run's garbage.
fullGc(); await new Promise(done => setTimeout(done, 50)); fullGc();

instrument();
const session = new Session();
session.connect();
await session.post('HeapProfiler.startSampling', { samplingInterval: 64 * 1024, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
const startT = performance.now();
tracking = true; read();
const measured = await runPhoto(photo);
tracking = false;
const endT = performance.now();
const { profile } = await session.post('HeapProfiler.stopSampling');
session.disconnect();
// Let pending finalizers report (anything still alive is the photo result kept by `measured`).
await new Promise(done => setTimeout(done, 50));
fullGc();
await new Promise(done => setTimeout(done, 50));
const identical = JSON.stringify(plain) === JSON.stringify(measured);

// --- stages: the gap before each label is its own stage --------------------------------------------------------
interface Stage { name: string; from: number; to: number }
const stages: Stage[] = [];
let cursor = startT, previous = 'start';
for (const b of boundaries) {
  const begin = Math.max(cursor, Math.min(b.start, b.end));
  if (begin > cursor) stages.push({ name: `(${previous} -> ${b.label})`, from: cursor, to: begin });
  stages.push({ name: b.label, from: begin, to: b.end });
  cursor = b.end; previous = b.label;
}
stages.push({ name: '(after encode)', from: cursor, to: Number.POSITIVE_INFINITY });
const stageAt = (t: number) => Math.max(0, stages.findIndex(s => t >= s.from && t <= s.to));
const stageRows = stages.map((stage, index) => {
  const inside = readings.filter(r => r.t >= stage.from && r.t <= stage.to);
  const peak = (key: keyof Reading) => inside.length ? Math.max(...inside.map(r => r[key])) / MB : null;
  return { index, stage: stage.name, ms: Number.isFinite(stage.to) ? Math.round(stage.to - stage.from) : null,
    peakArrayBuffersMB: peak('arrayBuffers'), peakTrackedLiveMB: peak('trackedLive'), peakHeapUsedMB: peak('heapUsed'), peakRssMB: peak('rss'),
    planesAllocated: allocs.filter(a => stageAt(a.t) === index).length };
});
const lastStage = stages.length - 1;
const planes = allocs.map(a => {
  const first = stageAt(a.t), freed = a.freedT === null ? null : stageAt(a.freedT);
  const lastLive = freed === null ? lastStage : Math.max(first, freed);
  return { ...a, planes: +(a.bytes / planeBytes).toFixed(2), firstStage: stages[first]!.name, freedStage: freed === null ? 'never (kept by the result)' : stages[freed]!.name,
    liveStages: lastLive - first + 1, score: a.bytes * (lastLive - first + 1) };
});
// Rank by allocating site: one site usually allocates one plane per call.
const bySite = new Map<string, { site: string; caller: string; count: number; bytes: number; score: number; kinds: Set<string>; firstStage: string; freedStage: string }>();
for (const p of planes) {
  const row = bySite.get(p.site) ?? { site: p.site, caller: p.frames[1] ?? '', count: 0, bytes: 0, score: 0, kinds: new Set(), firstStage: p.firstStage, freedStage: p.freedStage };
  row.count++; row.bytes += p.bytes; row.score += p.score; row.kinds.add(p.kind); bySite.set(p.site, row);
}
const ranked = [...bySite.values()].sort((a, b) => b.score - a.score);

// Heap side: sampled JS-heap bytes per allocating function (planes are not in here).
interface ProfileNode { callFrame: { functionName: string; url: string; lineNumber: number }; selfSize: number; children: ProfileNode[] }
const heapBySite = new Map<string, number>();
(function walk(node: ProfileNode) {
  if (node.selfSize) {
    const { functionName, url, lineNumber } = node.callFrame;
    const key = `${functionName || '(anonymous)'} ${url ? relative(repoRoot, url.replace(/^file:\/\//, '')) : ''}:${lineNumber + 1}`;
    heapBySite.set(key, (heapBySite.get(key) ?? 0) + node.selfSize);
  }
  node.children.forEach(walk);
})(profile.head as ProfileNode);
const heapTop = [...heapBySite].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([site, bytes]) => ({ site, sampledMB: +(bytes / MB).toFixed(1) }));

const peakArrayBuffers = Math.max(...readings.map(r => r.arrayBuffers)) / MB;
const baseArrayBuffers = readings[0]!.arrayBuffers / MB;
const peakTracked = Math.max(...readings.map(r => r.trackedLive)) / MB;
const atPeak = readings.reduce((a, b) => b.arrayBuffers > a.arrayBuffers ? b : a);
// The planes held at the arrayBuffers peak (an upper bound: a collected buffer counts until its finalizer runs).
const liveAtPeak = planes.filter(p => p.t <= atPeak.t && (p.freedT === null || p.freedT > atPeak.t))
  .map(p => ({ site: p.site, caller: p.frames[1] ?? '', kind: p.kind, MB: p.bytes / MB })).sort((a, b) => b.MB - a.MB);
const summary = {
  width, height, target, forceGc, planeMB: planeBytes / MB, outputsIdenticalToUninstrumentedRun: identical, status: measured.status, failures: measured.failures,
  outputs: measured.outputs, wallMs: Math.round(endT - startT), maxRssMB: process.resourceUsage().maxRSS / 1024,
  arrayBuffers: { baseMB: baseArrayBuffers, peakMB: peakArrayBuffers, peakAboveBaseMB: peakArrayBuffers - baseArrayBuffers,
    trackedLiveAtPeakMB: atPeak.trackedLive / MB, untrackedAtPeakMB: (atPeak.arrayBuffers - atPeak.trackedLive) / MB - baseArrayBuffers, peakTrackedLiveMB: peakTracked,
    peakStage: stages[stageAt(atPeak.t)]!.name },
  heapUsedPeakMB: Math.max(...readings.map(r => r.heapUsed)) / MB,
  trackedAllocations: planes.length, trackedAllocatedMB: planes.reduce((s, p) => s + p.bytes, 0) / MB,
};
const file = resolve(outDir, `measure-${width}x${height}-${forceGc ? 'gc' : 'natural'}-${Date.now()}.json`);
await writeFile(file, JSON.stringify({ summary, liveAtPeak, stages: stageRows,
  ranked: ranked.map(r => ({ ...r, kinds: [...r.kinds], MB: r.bytes / MB, scorePlaneStages: +(r.score / planeBytes).toFixed(1) })),
  planes: planes.map(({ t: _t, freedT: _f, ...p }) => p), heapTop }, null, 2));

const f1 = (n: number | null) => n === null ? '-' : n.toFixed(1);
console.log(`photo ${width}x${height} (${(planeBytes / MB).toFixed(1)} MP, plane ${f1(planeBytes / MB)} MB) -> ${target}x${target}; status ${measured.status}; `
  + `outputs identical to uninstrumented run: ${identical}; gc at boundaries: ${forceGc}`);
console.log(`arrayBuffers peak ${f1(peakArrayBuffers)} MB (base ${f1(baseArrayBuffers)}) in ${summary.arrayBuffers.peakStage}; tracked live at that moment ${f1(summary.arrayBuffers.trackedLiveAtPeakMB)} MB, `
  + `untracked ${f1(summary.arrayBuffers.untrackedAtPeakMB)} MB; heapUsed peak ${f1(summary.heapUsedPeakMB)} MB; maxRSS ${f1(summary.maxRssMB)} MB`);
console.log('\nstage | ms | peak arrayBuffers MB | peak tracked live MB | peak heapUsed MB | planes allocated');
for (const s of stageRows) console.log(`${s.stage} | ${s.ms ?? '-'} | ${f1(s.peakArrayBuffersMB)} | ${f1(s.peakTrackedLiveMB)} | ${f1(s.peakHeapUsedMB)} | ${s.planesAllocated}`);
console.log('\nrank | site | caller | count | MB | plane-stages | kinds | first stage -> freed');
ranked.slice(0, 20).forEach((r, i) => console.log(`${i + 1} | ${r.site} | ${r.caller} | ${r.count} | ${f1(r.bytes / MB)} | ${(r.score / planeBytes).toFixed(1)} | ${[...r.kinds].join(',')} | ${r.firstStage} -> ${r.freedStage}`));
console.log(`\nlive at the arrayBuffers peak (upper bound, ${f1(liveAtPeak.reduce((n, p) => n + p.MB, 0))} MB):`);
for (const p of liveAtPeak) console.log(`  ${f1(p.MB)} MB ${p.kind} ${p.site} <- ${p.caller}`);
console.log(`\nwrote ${relative(repoRoot, file)}`);
// The digest check is the instrumentation's own guard: a changed output means the numbers are not the worker's.
if (!identical) { console.error('Instrumented output differs from the uninstrumented run; the numbers do not describe the worker.'); process.exitCode = 1; }
