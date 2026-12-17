import { describe, expect, it } from 'vitest';
import { MAX_IMAGE_DATA_DIMENSION } from '@/lib/dimensions';
import { generalImageByteLength } from './pixels';
import { GENERAL_IMAGE_LIMITS } from './types';
import {
  MAX_MULTI_CANDIDATE_MASKED_WHOLE_PHOTO_REQUEST_PIXELS,
  MAX_MULTI_CANDIDATE_WHOLE_PHOTO_REQUEST_PIXELS,
  MAX_SCALED_WHOLE_PHOTO_REQUEST_PIXELS,
  buildWholePhotoChangePlan,
  createWholePhotoStripCompositor,
  createWholePhotoStripDownsampler,
  renderScaledPreviewWithPlan,
  compositeWholePhotoFullBuffer,
  downsampleWholePhotoRgba,
  planWholePhotoScale,
} from './wholePhotoScale';
import { wholePhotoScaleWorkerScope, type WorkerPortScope } from './wholePhotoScaleWorkerClient';

function createDirectWorkerChannel() {
  let workerHandler: ((event: { readonly data: unknown }) => void) | null = null;
  const responses: unknown[] = [];
  const scope: WorkerPortScope = {
    get onmessage() {
      return workerHandler;
    },
    set onmessage(handler) {
      workerHandler = handler;
    },
    postMessage(message) {
      responses.push(message);
    },
  };
  wholePhotoScaleWorkerScope(scope);
  return {
    send(message: unknown) {
      responses.length = 0;
      workerHandler?.({ data: message });
      return responses[0];
    },
  };
}

describe('wholePhotoScale planning and outbound pixel guards', () => {
  it('admits large editor documents while strictly bounding outbound pixels within protocol and variant limits', () => {
    const dimensions: readonly (readonly [number, number])[] = [
      [4000, 3000], // 12 MP
      [6000, 4000], // 24 MP
      [8000, 6000], // 48 MP
      [8495, 5663], // 48.1 MP
      [12000, 2000], // 24 MP wide
      [2000, 12000], // 24 MP tall
      [16384, 16384], // max project dimension
      [MAX_IMAGE_DATA_DIMENSION, MAX_IMAGE_DATA_DIMENSION], // max raster dimension
    ];
    const providers = [
      undefined,
      { provider: 'openai' as const, candidateCount: 1 as const },
      { provider: 'openai' as const, candidateCount: 3 as const },
      { provider: 'gemini' as const, executionRevision: 'gemini-image-jpeg-v4', candidateCount: 1 as const },
      { provider: 'gemini' as const, executionRevision: 'gemini-image-jpeg-2k-v3', candidateCount: 1 as const },
      { provider: 'gemini' as const, executionRevision: 'gemini-image-jpeg-full-frame-v4', candidateCount: 1 as const },
      { provider: 'gemini' as const, executionRevision: 'gemini-image-jpeg-full-frame-v4', candidateCount: 3 as const },
      { provider: 'python' as const, candidateCount: 1 as const },
    ];

    for (const [w, h] of dimensions) {
      for (const providerTarget of providers) {
        for (const hasSelectionMask of [false, true]) {
          const plan = planWholePhotoScale(w, h, { providerTarget, hasSelectionMask });
          expect(plan).not.toBeNull();
          const sentPixels = plan!.requestWidth * plan!.requestHeight;
          expect(sentPixels).toBeGreaterThan(0);
          expect(sentPixels).toBeLessThanOrEqual(GENERAL_IMAGE_LIMITS.maxPixels);
          expect(generalImageByteLength(plan!.requestWidth, plan!.requestHeight)).toBe(sentPixels * 4);
          expect(plan!.downscaled).toBe(true);

          if (providerTarget?.candidateCount === 3) {
            const cap = hasSelectionMask
              ? MAX_MULTI_CANDIDATE_MASKED_WHOLE_PHOTO_REQUEST_PIXELS
              : MAX_MULTI_CANDIDATE_WHOLE_PHOTO_REQUEST_PIXELS;
            expect(sentPixels).toBeLessThanOrEqual(cap);
            const totalTaskPixels = sentPixels * (3 + 1 + (hasSelectionMask ? 1 : 0));
            expect(totalTaskPixels).toBeLessThanOrEqual(GENERAL_IMAGE_LIMITS.maxTotalPixels);
          } else {
            expect(sentPixels).toBeLessThanOrEqual(MAX_SCALED_WHOLE_PHOTO_REQUEST_PIXELS);
            expect(sentPixels * 3).toBeLessThanOrEqual(GENERAL_IMAGE_LIMITS.maxTotalPixels);
          }
        }
      }
    }
  });

  it('keeps existing <= 4 MP 1-candidate photos at 1:1 while rejecting invalid dimensions', () => {
    const exact = planWholePhotoScale(2048, 1536, { providerTarget: { provider: 'openai', candidateCount: 1 } });
    expect(exact).not.toBeNull();
    expect(exact!.downscaled).toBe(false);
    expect(exact!.requestWidth).toBe(2048);
    expect(exact!.requestHeight).toBe(1536);

    // Requesting 3 candidates on a 3.1 MP photo scales down so 4x pixels fit maxTotalPixels.
    const threeOptions = planWholePhotoScale(2048, 1536, { providerTarget: { provider: 'openai', candidateCount: 3 } });
    expect(threeOptions).not.toBeNull();
    expect(threeOptions!.downscaled).toBe(true);
    expect(threeOptions!.requestWidth * threeOptions!.requestHeight * 4).toBeLessThanOrEqual(GENERAL_IMAGE_LIMITS.maxTotalPixels);

    expect(planWholePhotoScale(0, 1000)).toBeNull();
    expect(planWholePhotoScale(-10, 1000)).toBeNull();
    expect(planWholePhotoScale(Number.NaN, 1000)).toBeNull();
    expect(planWholePhotoScale(MAX_IMAGE_DATA_DIMENSION + 1, 1000)).toBeNull();
  });

  it('keeps the OpenAI working size (it sets the output size and price) and sizes unmasked Gemini full-frame uploads to the canvas the worker sends', () => {
    // 24.16 MP 3:2 photo geometry (`6016 x 4016`). The OpenAI request size becomes the provider's output `size` and its
    // cost bound, so a smaller request would spend differently and return less detail; it keeps the prior budget.
    const openaiPlan = planWholePhotoScale(6016, 4016, {
      providerTarget: { provider: 'openai', model: 'gpt-image-2.5-sunburst', executionRevision: 'openai-image-png-v4', candidateCount: 1 },
      hasSelectionMask: false,
    });
    expect(openaiPlan).not.toBeNull();
    expect(openaiPlan!.requestWidth * openaiPlan!.requestHeight).toBeGreaterThan(2_000_000);
    expect(openaiPlan!.requestWidth * openaiPlan!.requestHeight).toBeLessThanOrEqual(MAX_SCALED_WHOLE_PHOTO_REQUEST_PIXELS);

    // Unmasked Gemini 1K full-frame maps directly onto the 3:2 1K canvas (`1264 x 848`) without sending 2.8 MP first:
    const geminiUnmasked = planWholePhotoScale(6016, 4016, {
      providerTarget: { provider: 'gemini', model: 'gemini-nano-banana-2.1', executionRevision: 'gemini-image-jpeg-full-frame-v4', candidateCount: 1 },
      hasSelectionMask: false,
    });
    expect(geminiUnmasked).not.toBeNull();
    expect(geminiUnmasked!.requestWidth).toBe(1264);
    expect(geminiUnmasked!.requestHeight).toBe(848);

    // Masked Gemini full-frame retains the higher working budget so small-mask focus magnification stays sharp:
    const geminiMasked = planWholePhotoScale(6016, 4016, {
      providerTarget: { provider: 'gemini', model: 'gemini-nano-banana-2.1', executionRevision: 'gemini-image-jpeg-full-frame-v4', candidateCount: 1 },
      hasSelectionMask: true,
    });
    expect(geminiMasked).not.toBeNull();
    expect(geminiMasked!.requestWidth * geminiMasked!.requestHeight).toBeGreaterThan(2_000_000);
  });
});

describe('wholePhotoScale full-resolution composition and detail preservation', () => {
  it('restores exact original pixels (maxDelta === 0) outside changed regions and suppresses subtle carrier jitter', () => {
    const docW = 960;
    const docH = 720;
    const reqW = 240;
    const reqH = 180;

    // Build a high-frequency full-resolution image with 1-pixel micro-detail.
    const originalFull = new Uint8Array(docW * docH * 4);
    for (let y = 0; y < docH; y += 1) {
      for (let x = 0; x < docW; x += 1) {
        const idx = (y * docW + x) * 4;
        const fine = ((x + y) & 1) === 0 ? 28 : -28;
        originalFull[idx] = Math.min(255, Math.max(0, 110 + ((x * 3) % 70) + fine));
        originalFull[idx + 1] = Math.min(255, Math.max(0, 125 + ((y * 5) % 60) + fine));
        originalFull[idx + 2] = Math.min(255, Math.max(0, 140 + (((x + y) * 2) % 50) - fine));
        originalFull[idx + 3] = 255;
      }
    }

    const workingSource = downsampleWholePhotoRgba(originalFull, docW, docH, reqW, reqH);
    const workingCandidate = workingSource.slice();

    // Add +-2/255 deterministic carrier noise everywhere, plus a real warm lantern edit inside [60..100, 45..85].
    for (let wy = 0; wy < reqH; wy += 1) {
      for (let wx = 0; wx < reqW; wx += 1) {
        const idx = (wy * reqW + wx) * 4;
        if (wx >= 60 && wx < 100 && wy >= 45 && wy < 85) {
          workingCandidate[idx] = 235;
          workingCandidate[idx + 1] = 155;
          workingCandidate[idx + 2] = 45;
          workingCandidate[idx + 3] = 255;
        } else {
          const jitter = ((wx * 17 + wy * 31) % 5) - 2; // -2..+2
          workingCandidate[idx] = Math.min(255, Math.max(0, workingSource[idx]! + jitter));
          workingCandidate[idx + 1] = Math.min(255, Math.max(0, workingSource[idx + 1]! - jitter));
        }
      }
    }

    const composited = compositeWholePhotoFullBuffer(
      originalFull,
      workingSource,
      workingCandidate,
      docW,
      docH,
      reqW,
      reqH,
    );
    expect(composited).not.toBeNull();
    expect(composited!.outsideFeatherMaxDelta).toBe(0);
    expect(composited!.form).toBe('overlay');
    expect(composited!.bounds.width).toBeLessThan(docW);
    expect(composited!.bounds.height).toBeLessThan(docH);

    // Reconstruct the full composited document from the sparse overlay patch.
    const merged = originalFull.slice();
    const { bounds, rgba } = composited!;
    for (let ly = 0; ly < bounds.height; ly += 1) {
      for (let lx = 0; lx < bounds.width; lx += 1) {
        const sIdx = (ly * bounds.width + lx) * 4;
        if (rgba[sIdx + 3] === 0) continue;
        const dIdx = ((bounds.y + ly) * docW + (bounds.x + lx)) * 4;
        merged[dIdx] = rgba[sIdx]!;
        merged[dIdx + 1] = rgba[sIdx + 1]!;
        merged[dIdx + 2] = rgba[sIdx + 2]!;
        merged[dIdx + 3] = 255;
      }
    }

    // Every pixel well outside the [240..400, 180..340] edited document box must be byte-for-byte identical (delta === 0).
    let maxOutsideBoxDelta = 0;
    for (let y = 0; y < docH; y += 1) {
      for (let x = 0; x < docW; x += 1) {
        if (x >= 200 && x <= 440 && y >= 140 && y <= 380) continue;
        const idx = (y * docW + x) * 4;
        for (let c = 0; c < 4; c += 1) {
          maxOutsideBoxDelta = Math.max(maxOutsideBoxDelta, Math.abs(merged[idx + c]! - originalFull[idx + c]!));
        }
      }
    }
    expect(maxOutsideBoxDelta).toBe(0);

    // Inside the edited core (doc coords 320, 260), the warm lantern colour is applied cleanly without checkerboard ghosting.
    const coreA = (260 * docW + 320) * 4;
    const coreB = (260 * docW + 321) * 4;
    expect(merged[coreA]).toBeGreaterThan(225);
    expect(merged[coreA + 1]).toBeGreaterThan(145);
    expect(merged[coreA + 2]).toBeLessThan(60);
    // Neighboring 1-pixel checkerboard difference was 56 in original; inside newly painted solid region it is suppressed (< 4).
    expect(Math.abs(merged[coreA]! - merged[coreB]!)).toBeLessThan(4);
  });

  it('retains full-resolution micro-detail when an edit recolours existing scene structure', () => {
    const docW = 480;
    const docH = 360;
    const reqW = 120;
    const reqH = 90;

    // Photo with both macro structure (visible at 120x90) and 1-pixel subpixel texture (invisible at 120x90).
    const originalFull = new Uint8Array(docW * docH * 4);
    for (let y = 0; y < docH; y += 1) {
      for (let x = 0; x < docW; x += 1) {
        const macro = Math.round(35 * Math.sin(x / 10) * Math.cos(y / 10));
        const micro = ((x ^ y) & 1) === 0 ? 22 : -22;
        const base = Math.min(240, Math.max(20, 128 + macro + micro));
        const idx = (y * docW + x) * 4;
        originalFull[idx] = base;
        originalFull[idx + 1] = base;
        originalFull[idx + 2] = base;
        originalFull[idx + 3] = 255;
      }
    }

    const workingSource = downsampleWholePhotoRgba(originalFull, docW, docH, reqW, reqH);
    // Candidate warms colour across the whole image while keeping working-grid structure correlated.
    const workingCandidate = workingSource.slice();
    for (let i = 0; i < workingCandidate.length; i += 4) {
      workingCandidate[i] = Math.min(255, workingSource[i]! + 28);
      workingCandidate[i + 2] = Math.max(0, workingSource[i + 2]! - 24);
    }

    const composited = compositeWholePhotoFullBuffer(
      originalFull,
      workingSource,
      workingCandidate,
      docW,
      docH,
      reqW,
      reqH,
    );
    expect(composited).not.toBeNull();

    // Adjacent pixels at (240, 180) and (241, 180) share the same macro wave but opposite 1-pixel micro-detail (+22 vs -22).
    const p0 = (180 * docW + 240) * 4;
    const p1 = (180 * docW + 241) * 4;
    const origContrast = Math.abs(originalFull[p0]! - originalFull[p1]!);
    const outContrast = Math.abs(composited!.rgba[p0]! - composited!.rgba[p1]!);
    expect(outContrast).toBeGreaterThan(origContrast * 0.65);
    expect(composited!.rgba[p0]!).toBeGreaterThan(composited!.rgba[p0 + 2]! + 35);
  });

  it('handles odd prime dimensions, corner/edge edits, and matches inline worker output byte-for-byte', () => {
    const docW = 503;
    const docH = 349;
    const reqW = 127;
    const reqH = 89;

    const originalFull = new Uint8Array(docW * docH * 4);
    for (let i = 0; i < originalFull.length; i += 4) {
      const px = i >> 2;
      originalFull[i] = (px * 13) & 255;
      originalFull[i + 1] = (px * 29 + 50) & 255;
      originalFull[i + 2] = (px * 7 + 120) & 255;
      originalFull[i + 3] = 255;
    }

    const directDownsampled = downsampleWholePhotoRgba(originalFull, docW, docH, reqW, reqH);
    const channel = createDirectWorkerChannel();
    expect(channel.send({
      kind: 'initDownsample',
      srcWidth: docW,
      srcHeight: docH,
      targets: [{ width: reqW, height: reqH }],
    })).toEqual({ kind: 'downsampleReady' });

    for (let y = 0; y < docH; y += 64) {
      const stripH = Math.min(64, docH - y);
      const strip = originalFull.slice(y * docW * 4, (y + stripH) * docW * 4);
      expect(channel.send({
        kind: 'pushDownsampleStrip',
        stripY: y,
        stripHeight: stripH,
        buffer: strip.buffer,
      })).toEqual({ kind: 'downsampleStripAck' });
    }
    const downDone = channel.send({ kind: 'finishDownsample' }) as { kind: string; buffers: ArrayBuffer[] };
    expect(downDone.kind).toBe('downsampleDone');
    expect(new Uint8Array(downDone.buffers[0]!)).toEqual(directDownsampled);

    // Edit top-left corner [0..20, 0..18] and bottom-right corner [105..127, 70..89] simultaneously.
    const candidate = directDownsampled.slice();
    for (let wy = 0; wy < reqH; wy += 1) {
      for (let wx = 0; wx < reqW; wx += 1) {
        if ((wx < 20 && wy < 18) || (wx >= 105 && wy >= 70)) {
          const idx = (wy * reqW + wx) * 4;
          candidate[idx] = 20;
          candidate[idx + 1] = 210;
          candidate[idx + 2] = 95;
          candidate[idx + 3] = 255;
        }
      }
    }

    const directComposite = compositeWholePhotoFullBuffer(
      originalFull,
      directDownsampled,
      candidate,
      docW,
      docH,
      reqW,
      reqH,
    );
    expect(directComposite).not.toBeNull();
    expect(directComposite!.outsideFeatherMaxDelta).toBe(0);
    expect(directComposite!.bounds).toEqual({ x: 0, y: 0, width: docW, height: docH });

    const ready = channel.send({
      kind: 'initComposite',
      documentWidth: docW,
      documentHeight: docH,
      requestWidth: reqW,
      requestHeight: reqH,
      sourceBuffer: directDownsampled.slice().buffer,
      candidateBuffer: candidate.slice().buffer,
    }) as { kind: string; bounds: { x: number; y: number; width: number; height: number } };
    expect(ready.kind).toBe('compositeReady');

    for (let ly = 0; ly < ready.bounds.height; ly += 80) {
      const stripH = Math.min(80, ready.bounds.height - ly);
      const strip = originalFull.slice(ly * docW * 4, (ly + stripH) * docW * 4);
      const ack = channel.send({
        kind: 'pushCompositeStrip',
        localStripY: ly,
        stripHeight: stripH,
        buffer: strip.buffer,
      }) as { kind: string; outsideFeatherMaxDelta: number };
      expect(ack.kind).toBe('compositeStripAck');
      expect(ack.outsideFeatherMaxDelta).toBe(0);
    }

    const compDone = channel.send({ kind: 'finishComposite' }) as {
      kind: string;
      buffer: ArrayBuffer;
      form: string;
      outsideFeatherMaxDelta: number;
      changedPixels: number;
    };
    expect(compDone.kind).toBe('compositeDone');
    expect(compDone.form).toBe(directComposite!.form);
    expect(compDone.outsideFeatherMaxDelta).toBe(0);
    expect(compDone.changedPixels).toBe(directComposite!.changedPixels);
    expect(new Uint8Array(compDone.buffer)).toEqual(directComposite!.rgba);

    // Unchanged center pixel remains untouched (alpha = 0 in sparse overlay).
    const midIdx = (Math.floor(docH / 2) * docW + Math.floor(docW / 2)) * 4;
    expect(directComposite!.rgba[midIdx + 3]).toBe(0);

    // Identical candidate produces activeDocumentBounds === null.
    const unchangedPlan = buildWholePhotoChangePlan(directDownsampled, directDownsampled, reqW, reqH, docW, docH);
    expect(unchangedPlan.activeDocumentBounds).toBeNull();
  });
});

it('leaves protected source detail visible through the screen preview instead of covering it with a scaled photo', () => {
  const width = 100, height = 100;
  const source = new Uint8Array(width * height * 4); source.fill(128);
  for (let i = 3; i < source.length; i += 4) source[i] = 255;
  const candidate = source.slice();
  for (let y = 40; y < 60; y++) for (let x = 40; x < 60; x++) candidate[(y * width + x) * 4] = 240;
  const result = renderScaledPreviewWithPlan(source, width, height, source, candidate, width, height, true)!;
  expect(result.previewRgba[3]).toBe(0);
  expect(result.previewRgba[(50 * width + 50) * 4 + 3]).toBe(255);
  expect(renderScaledPreviewWithPlan(source, width, height, source, source, width, height, true)!.previewRgba.every(value => value === 0)).toBe(true);
});


it('retains native colour edges under a smooth light transfer in both compositors', () => {
  const docW = 128, docH = 96, reqW = 32, reqH = 24;
  const native = new Uint8Array(docW * docH * 4);
  for (let y = 0; y < docH; y++) for (let x = 0; x < docW; x++) {
    native.set(x & 1 ? [150, 105, 80, 255] : [70, 115, 180, 255], (y * docW + x) * 4);
  }
  const source = downsampleWholePhotoRgba(native, docW, docH, reqW, reqH), candidate = source.slice();
  for (let at = 0; at < candidate.length; at += 4) for (let c = 0; c < 3; c++) candidate[at + c] += 20;
  const plan = buildWholePhotoChangePlan(source, candidate, reqW, reqH, docW, docH);
  const result = createWholePhotoStripCompositor(plan, source, candidate, { x: 0, y: 0, width: docW, height: docH }).compositeStrip(native, 0, docH).compositedStripRgba;
  for (let y = 0; y < docH; y++) for (let x = 1; x < docW; x += 2) {
    const at = (y * docW + x) * 4;
    expect(result[at]! - result[at - 4]!).toBeGreaterThan(50);
    expect(result[at - 2]! - result[at + 2]!).toBeGreaterThan(70);
  }
  const channel = createDirectWorkerChannel();
  const ready = channel.send({ kind: 'initComposite', documentWidth: docW, documentHeight: docH, requestWidth: reqW, requestHeight: reqH, sourceBuffer: source.buffer, candidateBuffer: candidate.buffer, forceFullDocument: true });
  expect(ready).toMatchObject({ kind: 'compositeReady' });
  channel.send({ kind: 'pushCompositeStrip', localStripY: 0, stripHeight: docH, buffer: native.buffer });
  const done = channel.send({ kind: 'finishComposite' }) as { buffer: ArrayBuffer };
  expect(new Uint8Array(done.buffer)).toEqual(result);
});

it('matches full-frame downsampling byte-for-byte across opaque, mixed-alpha, and dy-band strip partitions', () => {
  const srcW = 149, srcH = 113, dstW = 59, dstH = 43;
  const rgba = new Uint8Array(srcW * srcH * 4);
  for (let y = 0; y < srcH; y += 1) {
    for (let x = 0; x < srcW; x += 1) {
      const i = (y * srcW + x) * 4;
      rgba[i] = (x * 19 + y * 7) & 255;
      rgba[i + 1] = (x * 11 + y * 23) & 255;
      rgba[i + 2] = (x * 5 + y * 37) & 255;
      // Top rows fully opaque (lazy accA stays null), middle rows mixed alpha (triggers accA copy), bottom rows opaque + transparent.
      rgba[i + 3] = y < 40 ? 255 : y < 75 ? ((x + y) % 5 === 0 ? 96 : 255) : y < 95 ? 255 : 0;
    }
  }
  const full = downsampleWholePhotoRgba(rgba, srcW, srcH, dstW, dstH);

  // Stitch 8 non-overlapping dy bands fed in 19-row strips and assert bit-identical output.
  const bands = 8;
  const stitched = new Uint8Array(dstW * dstH * 4);
  for (let b = 0; b < bands; b += 1) {
    const dy0 = Math.floor((b * dstH) / bands);
    const dy1 = Math.floor(((b + 1) * dstH) / bands);
    const ds = createWholePhotoStripDownsampler(srcW, srcH, dstW, dstH, dy0, dy1);
    for (let y = 0; y < srcH; y += 19) {
      const sh = Math.min(19, srcH - y);
      ds.pushStrip(rgba.subarray(y * srcW * 4, (y + sh) * srcW * 4), y, sh);
    }
    stitched.set(ds.finish(), dy0 * dstW * 4);
  }
  expect(stitched).toEqual(full);
});
