/** W0 algorithm experiment only. No GPU, production import, grant or live proof handle. */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';

const EDGE = Number(process.env.CP10_TILE_EDGE ?? '512');
assert([256, 512].includes(EDGE), 'Only the two declared W0 tile sizes are admitted');
const MAX_PIXELS = EDGE * EDGE;
const HALF_BOUND = 2 ** -11; // Current unit-range oracle's non-protected bound.
const sourceStamp = 'isolated-synthetic-source-v1';

function tileAt(width, height, index) {
  const columns = Math.ceil(width / EDGE);
  const x = (index % columns) * EDGE;
  const y = Math.floor(index / columns) * EDGE;
  return { index, x, y, width: Math.min(EDGE, width - x), height: Math.min(EDGE, height - y), glY: height - y - Math.min(EDGE, height - y) };
}
function buffers(storage) {
  const ArrayType = storage === 'rgba16f-float32' ? Float32Array : Uint8Array;
  return { frames: Array.from({ length: 4 }, () => new ArrayType(MAX_PIXELS * 4)), mask: new Uint8Array(MAX_PIXELS) };
}
function bytesOf(bundle) {
  return bundle.mask.byteLength + bundle.frames.reduce((sum, array) => sum + array.byteLength, 0);
}

/** Generates spatially asymmetric synthetic carriers, not actual GPU renderer evidence. */
function fill(bundle, rect, storage) {
  const scale = storage === 'rgba8' ? 255 : 1;
  const [reference, parent, revised, candidate] = bundle.frames;
  for (let y = 0; y < rect.height; y += 1) {
    for (let x = 0; x < rect.width; x += 1) {
      const absoluteX = rect.x + x, absoluteY = rect.y + y;
      const q = (absoluteX * 7 + absoluteY * 11) % 5 === 0 ? 0 : (absoluteX * 31 + absoluteY * 17) % 256;
      bundle.mask[y * rect.width + x] = q;
      // CPU array rows match native readPixels orientation; mask rows are top-left.
      const pixel = ((rect.height - 1 - y) * rect.width + x) * 4;
      for (let channel = 0; channel < 4; channel += 1) {
        const base = channel === 3 ? scale : storage === 'rgba8' ? 32 + ((absoluteX + 2 * absoluteY + channel) % 96) : (2 + ((absoluteX + 2 * absoluteY + channel) % 4)) / 16;
        const target = channel === 3 ? scale : base + (storage === 'rgba8' ? 64 : 0.25);
        reference[pixel + channel] = base;
        parent[pixel + channel] = base;
        revised[pixel + channel] = target;
        const result = base + (q / 255) * (target - base);
        candidate[pixel + channel] = storage === 'rgba8' ? Math.round(result) : result;
      }
    }
  }
  return { ...rect, sourceStamp, storage, frames: bundle.frames, mask: bundle.mask };
}

class ExhaustiveStream {
  constructor(width, height, storage, isCurrent = () => true) {
    this.width = width; this.height = height; this.storage = storage; this.isCurrent = isCurrent;
    this.expectedTiles = Math.ceil(width / EDGE) * Math.ceil(height / EDGE);
    this.next = 0; this.examinedChannels = 0; this.protectedChannels = 0;
    this.maxError = 0; this.reason = null; this.private = buffers(storage);
    this.hash1 = 0x811c9dc5; this.hash2 = 0x9e3779b9;
  }
  fail(reason) { this.reason ??= reason; return false; }
  consume(input, afterCopy) {
    if (this.reason || !this.isCurrent()) return this.fail('stale-or-failed');
    if (this.next >= this.expectedTiles) return this.fail('excess-tile');
    const expected = tileAt(this.width, this.height, this.next);
    if (input.sourceStamp !== sourceStamp || input.storage !== this.storage) return this.fail('binding');
    if (Object.keys(expected).some(key => input[key] !== expected[key])) return this.fail('coverage');
    const pixels = input.width * input.height;
    if (input.frames.length !== 4 || input.mask.length < pixels) return this.fail('carrier-size');
    const ArrayType = this.storage === 'rgba8' ? Uint8Array : Float32Array;
    for (let role = 0; role < 4; role += 1) {
      const source = input.frames[role];
      if (!(source instanceof ArrayType) || source.length < pixels * 4 || source.buffer instanceof SharedArrayBuffer) return this.fail('carrier-type');
      this.private.frames[role].set(source.subarray(0, pixels * 4));
    }
    this.private.mask.set(input.mask.subarray(0, pixels));
    afterCopy?.(); // Adversary hook: producer writes after its private copy was accepted.
    const divisor = this.storage === 'rgba8' ? 255 : 1;
    const bound = this.storage === 'rgba8' ? 1 / 255 : HALF_BOUND;
    const [reference, parent, revised, candidate] = this.private.frames;
    for (let y = 0; y < input.height; y += 1) {
      for (let x = 0; x < input.width; x += 1) {
        const q = this.private.mask[(input.height - 1 - y) * input.width + x] / 255;
        for (let channel = 0; channel < 4; channel += 1) {
          const i = (y * input.width + x) * 4 + channel;
          const r = reference[i] / divisor, p = parent[i] / divisor, t = revised[i] / divisor, c = candidate[i] / divisor;
          if (!Number.isFinite(r) || !Number.isFinite(p) || !Number.isFinite(t) || !Number.isFinite(c)
            || r < 0 || r > 1 || p < 0 || p > 1 || t < 0 || t > 1 || c < 0 || c > 1
            || (channel === 3 && (r !== 1 || p !== 1 || t !== 1 || c !== 1))) return this.fail('invalid-native-values');
          if (q === 0) {
            this.protectedChannels += 1;
            if (p !== r || c !== r) return this.fail('protected-mismatch');
          } else {
            const error = Math.abs(c - (r + q * (t - r)));
            this.maxError = Math.max(this.maxError, error);
            if (error > bound) return this.fail('fractional-mismatch');
          }
          this.examinedChannels += 1;
        }
      }
    }
    // A versioned tile-order checksum, deliberately NOT the existing full-frame digest.
    for (const data of [...this.private.frames.map(array => array.subarray(0, pixels * 4)), this.private.mask.subarray(0, pixels)]) {
      const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      for (let i = 0; i < bytes.length; i += 1) {
        this.hash1 = Math.imul(this.hash1 ^ bytes[i], 0x01000193);
        this.hash2 = Math.imul(this.hash2 ^ bytes[i], 0x85ebca6b);
      }
    }
    if (!this.isCurrent()) return this.fail('stale-after-consume');
    this.next += 1;
    return true;
  }
  finish() {
    return { accepted: this.reason === null && this.isCurrent() && this.next === this.expectedTiles && this.examinedChannels === this.width * this.height * 4,
      reason: this.reason, expectedTiles: this.expectedTiles, consumedTiles: this.next, examinedChannels: this.examinedChannels,
      protectedChannels: this.protectedChannels, maxError: this.maxError,
      correlationChecksum: [this.hash1 >>> 0, this.hash2 >>> 0] };
  }
}

const negatives = [];
function negative(name, fn) { assert.equal(fn(), false, name); negatives.push(name); }
const small = () => new ExhaustiveStream(513, 515, 'rgba16f-float32');
const inputBuffers = buffers('rgba16f-float32');
negative('missing-tile', () => { const s = small(); assert(s.consume(fill(inputBuffers, tileAt(513, 515, 0), s.storage))); return s.finish().accepted; });
negative('repeated-tile', () => { const s = small(); const input = fill(inputBuffers, tileAt(513, 515, 0), s.storage); assert(s.consume(input)); return s.consume(input); });
negative('reordered-tile', () => small().consume(fill(inputBuffers, tileAt(513, 515, 1), 'rgba16f-float32')));
negative('wrong-placement', () => { const s = small(); return s.consume({ ...fill(inputBuffers, tileAt(513, 515, 0), s.storage), x: 1 }); });
negative('incorrect-partial-edge', () => { const s = new ExhaustiveStream(13, 17, 'rgba16f-float32'); return s.consume({ ...fill(inputBuffers, tileAt(13, 17, 0), s.storage), height: 16 }); });
negative('wrong-gl-orientation', () => { const s = small(); return s.consume({ ...fill(inputBuffers, tileAt(513, 515, 0), s.storage), glY: 0 }); });
negative('source-drift', () => { let current = true; const s = new ExhaustiveStream(13, 17, 'rgba16f-float32', () => current); const input = fill(inputBuffers, tileAt(13, 17, 0), s.storage); return s.consume(input, () => { current = false; }); });
negative('wrong-storage', () => { const s = small(); return s.consume({ ...fill(inputBuffers, tileAt(513, 515, 0), s.storage), storage: 'rgba8' }); });
negative('nonfinite-native-value', () => { const s = small(); const input = fill(inputBuffers, tileAt(513, 515, 0), s.storage); input.frames[2][0] = NaN; return s.consume(input); });
negative('fractional-alpha', () => { const s = small(); const input = fill(inputBuffers, tileAt(513, 515, 0), s.storage); input.frames[1][3] = .5; return s.consume(input); });
negative('protected-pixel-changed', () => { const s = new ExhaustiveStream(13, 17, 'rgba16f-float32'); const input = fill(inputBuffers, tileAt(13, 17, 0), s.storage); input.frames[3][(17 - 1) * 13 * 4] += .000001; return s.consume(input); });
const alias = new ExhaustiveStream(13, 17, 'rgba16f-float32');
assert(alias.consume(fill(inputBuffers, tileAt(13, 17, 0), alias.storage), () => { inputBuffers.frames.forEach(array => array.fill(NaN)); inputBuffers.mask.fill(255); }));
assert(alias.finish().accepted, 'producer mutation after private copy must not alter consumed evidence');

const outputs = [];
for (const storage of ['rgba16f-float32', 'rgba8']) {
  for (const [width, height] of [[513, 515], [2000, 1500], [4000, 3000], [6000, 4000]]) {
    const producer = buffers(storage), stream = new ExhaustiveStream(width, height, storage);
    const started = performance.now();
    let largestConsumedStageMs = 0;
    for (let index = 0; index < stream.expectedTiles; index += 1) {
      const input = fill(producer, tileAt(width, height, index), storage);
      const stage = performance.now(); assert(stream.consume(input));
      largestConsumedStageMs = Math.max(largestConsumedStageMs, performance.now() - stage);
    }
    const result = stream.finish(); assert(result.accepted);
    outputs.push({ storage, width, height, ...result, functionalElapsedMs: performance.now() - started, largestConsumedStageMs,
      trackedWorkingArrayBytes: bytesOf(producer) + bytesOf(stream.private),
      caveat: 'Synthetic Node CPU experiment. Array bytes are instrumented ownership accounting, not RSS/VRAM. No GPU/native proof/publication qualification; functional elapsed is not application latency.' });
  }
}
const report = { sourceSha: '3e291cfe', tileEdge: EDGE, negatives, producerAliasAfterCopy: 'passed', outputs };
await writeFile(`/private/tmp/cp10-evidence/tile-feasibility-${EDGE}.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
