import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { encodeRgba8Png, encodeRgba8PngFastBytes, type Rgba8Pixels } from '@/lib/export/pngWriter';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { createLiveTaskPngWriter, keepGroundingEvidence, LIVE_TASK_DEFERRED_PNG_BYTES, type LiveTaskPngEncoders } from './liveTask';

/** Photo-like synthetic RGBA: gradients plus a little deterministic noise, so the encoders do realistic work. */
function syntheticRgba(width: number, height: number, seed: number): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  let state = seed >>> 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    state = (state * 1664525 + 1013904223) >>> 0;
    const noise = state >>> 29, i = (y * width + x) * 4;
    rgba[i] = (x * 255 / width + noise) & 255; rgba[i + 1] = (y * 255 / height + noise) & 255; rgba[i + 2] = ((x + y) * 128 / width) & 255; rgba[i + 3] = 255;
  }
  return rgba;
}

/** A soft elliptical SAM mask (1 byte per pixel), as the segmentation reply carries it. */
function syntheticAlpha(width: number, height: number, shift: number): Uint8Array {
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const dx = (x - width * (0.4 + shift)) / (width * 0.2), dy = (y - height / 2) / (height * 0.15);
    alpha[y * width + x] = Math.max(0, Math.min(255, Math.round((1.2 - Math.hypot(dx, dy)) * 255)));
  }
  return alpha;
}

/** Main's SAM evidence RGBA, kept verbatim from liveTask.ts at 7d92265c0f. */
function mainMaskRgba(alpha: Uint8Array): Uint8Array {
  const rgba = new Uint8Array(alpha.length * 4);
  for (let i = 0; i < alpha.length; i++) { const value = alpha[i]!; rgba.set([value, value, value, 255], i * 4); }
  return rgba;
}

interface Stub { readonly width: number; readonly height: number; readonly samReplies: string[]; readonly candidates: { id: string; pixels: NonNullable<ReturnType<typeof encodeGeneralImagePixels>> }[]; readonly selected: string; readonly mainFiles: Map<string, Rgba8Pixels> }

/** The stub task: two segment queries (two masks, one mask) and two candidates, the second delivered. */
function stubTask(width: number, height: number): Stub {
  const mainFiles = new Map<string, Rgba8Pixels>();
  const replies = [[syntheticAlpha(width, height, 0), syntheticAlpha(width, height, 0.15)], [syntheticAlpha(width, height, 0.3)]];
  const samReplies = replies.map((masks, index) => {
    masks.forEach((alpha, maskIndex) => mainFiles.set(`sam-${String(index)}-${String(maskIndex)}.png`, { width, height, data: mainMaskRgba(alpha) }));
    return JSON.stringify({ masks: masks.map((alpha, maskIndex) => ({ alpha8Base64: Buffer.from(alpha).toString('base64'), width, height, score: 0.9 - maskIndex / 10, label: 'mark' })) });
  });
  const candidates = ['candidate-1', 'candidate-2'].map((id, index) => {
    const rgba = syntheticRgba(width, height, index + 1);
    mainFiles.set(`${id}.png`, { width, height, data: rgba });
    return { id, pixels: encodeGeneralImagePixels(width, height, rgba)! };
  });
  mainFiles.set('result.png', { width, height, data: syntheticRgba(width, height, 2) });
  return { width, height, samReplies, candidates, selected: 'candidate-2', mainFiles };
}

/** What runLiveTask does with a writer: evidence during the task, candidates and result queued, flush after wallMs. */
async function runStub(stub: Stub, out: string, encoders?: LiveTaskPngEncoders, deferredBytes?: number, onWall?: () => void) {
  const writer = createLiveTaskPngWriter(out, () => 0, { ...(encoders ? { encoders } : {}), ...(deferredBytes !== undefined ? { deferredBytes } : {}) });
  const diagnostics = { evidence: [] as unknown[], images: 0 };
  const inTaskStart = performance.now();
  for (const reply of stub.samReplies) await keepGroundingEvidence(out, 'sam/scene-query', JSON.stringify({ kind: 'segment-text', text: 'mark' }), reply, diagnostics, writer);
  for (const candidate of stub.candidates) writer.later(`${candidate.id}.png`, candidate.pixels.width, candidate.pixels.height, () => decodeGeneralImagePixels(candidate.pixels));
  const delivered = stub.candidates.find(candidate => candidate.id === stub.selected)!;
  const bytes = decodeGeneralImagePixels(delivered.pixels);
  if (bytes) writer.later('result.png', delivered.pixels.width, delivered.pixels.height, () => bytes);
  const inTaskMs = performance.now() - inTaskStart;
  onWall?.();
  await writer.flush();
  return { writer, diagnostics, inTaskMs };
}

async function expectSamePixels(out: string, stub: Stub): Promise<Record<string, number>> {
  const counts: Record<string, number> = { sam: 0, candidate: 0, result: 0 };
  expect((await readdir(out)).sort()).toEqual([...stub.mainFiles.keys()].sort());
  for (const [file, main] of stub.mainFiles) {
    const written = await decodePngPixels(new Uint8Array(await readFile(join(out, file))));
    const reference = await decodePngPixels(encodeRgba8Png(main));
    expect({ file, width: written.width, height: written.height }).toEqual({ file, width: reference.width, height: reference.height });
    expect(Buffer.compare(Buffer.from(written.data), Buffer.from(reference.data)), file).toBe(0);
    counts[file.startsWith('sam-') ? 'sam' : file === 'result.png' ? 'result' : 'candidate']!++;
  }
  return counts;
}

describe('live-task receipt PNGs are written after wallMs (es-livepng)', () => {
  it('writes every PNG main wrote, under the same names, decoding to the same RGBA', async () => {
    const stub = stubTask(96, 64), out = await mkdtemp(join(tmpdir(), 'live-png-'));
    const { diagnostics } = await runStub(stub, out);
    const counts = await expectSamePixels(out, stub);
    console.log(`[es-livepng] PNGs compared to main: ${JSON.stringify(counts)}`);
    expect(counts).toEqual({ sam: 3, candidate: 2, result: 1 });
    // The evidence entries name the same files main named.
    expect(diagnostics.evidence.flatMap(entry => (entry as { masks: { file: string }[] }).masks.map(mask => mask.file))).toEqual(['sam-0-0.png', 'sam-0-1.png', 'sam-1-0.png']);
  });

  it('never calls the default encoder before wallMs, and writes nothing in-task under the cap', async () => {
    const stub = stubTask(64, 48), out = await mkdtemp(join(tmpdir(), 'live-png-'));
    let wall = false;
    const encode = vi.fn((pixels: Rgba8Pixels) => { expect(wall, 'default-level encode before wallMs').toBe(true); return encodeRgba8Png(pixels); });
    const fastEncode = vi.fn(encodeRgba8PngFastBytes);
    const { writer } = await runStub(stub, out, { encode, fastEncode }, undefined, () => { wall = true; });
    console.log(`[es-livepng] encoder spy: default ${String(encode.mock.calls.length)} after wall, fast ${String(fastEncode.mock.calls.length)} in task`);
    expect(encode).toHaveBeenCalledTimes(6);
    expect(fastEncode).not.toHaveBeenCalled();
    expect(writer.events.map(event => [event.kind, event.phase, event.files])).toEqual([['png-write', 'after-wall', 6]]);
    expect(writer.peakHeldBytes()).toBe(3 * 64 * 48);
    expect(LIVE_TASK_DEFERRED_PNG_BYTES).toBe(64 * 1024 * 1024);
  });

  it('past the byte cap writes a mask in-task with the fast encoder, timed, with the same pixels', async () => {
    const stub = stubTask(64, 48), out = await mkdtemp(join(tmpdir(), 'live-png-'));
    let wall = false;
    const encode = vi.fn((pixels: Rgba8Pixels) => { expect(wall).toBe(true); return encodeRgba8Png(pixels); });
    const fastEncode = vi.fn(encodeRgba8PngFastBytes);
    const { writer } = await runStub(stub, out, { encode, fastEncode }, 2 * 64 * 48, () => { wall = true; });
    expect(fastEncode).toHaveBeenCalledTimes(1);
    expect(encode).toHaveBeenCalledTimes(5);
    expect(writer.peakHeldBytes()).toBeLessThanOrEqual(2 * 64 * 48);
    expect(writer.events.map(event => [event.phase, event.files])).toEqual([['in-task', 1], ['after-wall', 5]]);
    await expectSamePixels(out, stub);
  });

  it('reports in-task PNG seconds, main vs branch, for 1024 px and 2000 px sources', async () => {
    for (const size of [1024, 2000]) {
      const stub = stubTask(size, Math.round(size * 0.75)), out = await mkdtemp(join(tmpdir(), 'live-png-'));
      // Main: every file encoded at the default level inside the task.
      const mainStart = performance.now();
      for (const pixels of stub.mainFiles.values()) encodeRgba8Png(pixels);
      const mainMs = performance.now() - mainStart;
      const { inTaskMs, writer } = await runStub(stub, out);
      const after = writer.events.find(event => event.phase === 'after-wall')!;
      console.log(`[es-livepng] ${String(size)} px: main in-task PNG ${(mainMs / 1000).toFixed(2)} s, branch in-task ${(inTaskMs / 1000).toFixed(3)} s (evidence parse + queue), peak held ${String(writer.peakHeldBytes())} B, ${String(after.files)} files after wall`);
      expect(inTaskMs).toBeLessThan(mainMs);
    }
  }, 120_000);
});
