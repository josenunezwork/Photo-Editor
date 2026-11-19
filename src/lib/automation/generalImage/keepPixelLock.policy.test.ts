import { describe, expect, it } from 'vitest';
import {
  compositeWithInwardMaskLock,
  alignCandidateToSourceOutsideMask,
  enforceServiceCandidatePixelLock,
  PIXEL_LOCK_INWARD_FEATHER_PX,
} from './pixelLock';
import { encodeGeneralImagePixels } from './pixels';
import { PIXEL_LOCK_COPY } from './pixelLockCopy';
import {
  compositeLockedRegionFullBuffer,
  compositeLockedRegionStripsAsync,
  compositeWholePhotoFullBuffer,
  downsampleWholePhotoRgba,
  resamplePermissionMaskAlpha8,
  verifyKeepCommittedPixels,
} from './wholePhotoScale';

function buildMultiPaneScene(width: number, height: number): {
  rgba: Uint8Array;
  maskAlpha8: Uint8Array;
  maskRgba: Uint8Array;
} {
  const count = width * height;
  const rgba = new Uint8Array(count * 4);
  const maskAlpha8 = new Uint8Array(count);
  const maskRgba = new Uint8Array(count * 4);

  // Fill realistic steel frame / wall exterior with fine gradient & texture.
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const grain = ((x * 17 + y * 31) % 15) - 7;
      rgba[idx] = Math.min(255, Math.max(0, 82 + ((x * 29) >> 8) + grain));
      rgba[idx + 1] = Math.min(255, Math.max(0, 80 + ((y * 23) >> 8) - grain));
      rgba[idx + 2] = Math.min(255, Math.max(0, 76 + (((x + y) * 13) >> 9) + grain));
      rgba[idx + 3] = 255;
    }
  }

  // Carve a 12x4 bank of pane rectangles (matching recorded locker-bank geometry ratios).
  const cols = 12;
  const rows = 4;
  const startX = Math.round(width * 0.08);
  const startY = Math.round(height * 0.14);
  const pitchX = Math.round(width * 0.07);
  const pitchY = Math.round(height * 0.19);
  const paneW = Math.round(width * 0.048);
  const paneH = Math.round(height * 0.13);

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const x0 = startX + c * pitchX;
      const y0 = startY + r * pitchY;
      const x1 = Math.min(width - 2, x0 + paneW);
      const y1 = Math.min(height - 2, y0 + paneH);
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const p = y * width + x;
          maskAlpha8[p] = 255;
          const off = p * 4;
          maskRgba[off] = 255;
          maskRgba[off + 1] = 255;
          maskRgba[off + 2] = 255;
          maskRgba[off + 3] = 255;
          rgba[off] = 44;
          rgba[off + 1] = 52;
          rgba[off + 2] = 60;
          rgba[off + 3] = 255;
        }
      }
    }
  }

  return { rgba, maskAlpha8, maskRgba };
}

/** Independent byte-by-byte outside-mask counter; never delegates to the compositor under test. */
function independentOutsideCount(
  original: Uint8Array,
  committed: Uint8Array,
  form: 'overlay' | 'replacement',
  bounds: { x: number; y: number; width: number; height: number },
  docWidth: number,
  docHeight: number,
  docMaskAlpha8: Uint8Array,
): { outsideChangedPixels: number; outsideMaxDelta: number; insideChangedPixels: number } {
  let outsideChangedPixels = 0;
  let outsideMaxDelta = 0;
  let insideChangedPixels = 0;

  for (let y = 0; y < docHeight; y += 1) {
    for (let x = 0; x < docWidth; x += 1) {
      const docIdx = y * docWidth + x;
      const origOff = docIdx * 4;
      const insideBounds = x >= bounds.x && x < bounds.x + bounds.width && y >= bounds.y && y < bounds.y + bounds.height;
      let outR = original[origOff]!;
      let outG = original[origOff + 1]!;
      let outB = original[origOff + 2]!;
      let outA = original[origOff + 3]!;
      if (insideBounds) {
        const localOff = ((y - bounds.y) * bounds.width + (x - bounds.x)) * 4;
        if (form === 'replacement') {
          outR = committed[localOff]!;
          outG = committed[localOff + 1]!;
          outB = committed[localOff + 2]!;
          outA = committed[localOff + 3]!;
        } else {
          const ovA = committed[localOff + 3]!;
          if (ovA === 255) {
            outR = committed[localOff]!;
            outG = committed[localOff + 1]!;
            outB = committed[localOff + 2]!;
            outA = 255;
          } else if (ovA > 0) {
            const a = ovA / 255;
            outR = Math.round(committed[localOff]! * a + outR * (1 - a));
            outG = Math.round(committed[localOff + 1]! * a + outG * (1 - a));
            outB = Math.round(committed[localOff + 2]! * a + outB * (1 - a));
            outA = Math.min(255, Math.round(ovA + outA * (1 - a)));
          }
        }
      }
      const d = Math.max(
        Math.abs(outR - original[origOff]!),
        Math.abs(outG - original[origOff + 1]!),
        Math.abs(outB - original[origOff + 2]!),
        Math.abs(outA - original[origOff + 3]!),
      );
      if (docMaskAlpha8[docIdx]! === 0) {
        if (d > 0) {
          outsideChangedPixels += 1;
          if (d > outsideMaxDelta) outsideMaxDelta = d;
        }
      } else if (d > 0) {
        insideChangedPixels += 1;
      }
    }
  }
  return { outsideChangedPixels, outsideMaxDelta, insideChangedPixels };
}

describe('Keep full-resolution pixel lock (guard on what Keep writes)', () => {
  it('replays recorded 1380x698 -> 1376x695 -> 1380x698 sizes with 0 pixels changed outside the approved mask', () => {
    const docW = 1380;
    const docH = 698;
    const reqW = 1376;
    const reqH = 695;
    const scene = buildMultiPaneScene(docW, docH);

    // Working-resolution source & approved region mask (1376x695).
    const workingSource = downsampleWholePhotoRgba(scene.rgba, docW, docH, reqW, reqH);
    const workingMask = resamplePermissionMaskAlpha8(scene.maskAlpha8, docW, docH, reqW, reqH);

    // Simulate a worker-locked candidate at 1376x695: strong edit inside panes, 0 changes outside.
    const rawWorking = new Uint8Array(workingSource);
    for (let i = 0; i < reqW * reqH; i += 1) {
      const off = i * 4;
      if (workingMask[i]! > 0) {
        rawWorking[off] = 155;
        rawWorking[off + 1] = 128;
        rawWorking[off + 2] = 96;
      }
    }
    const workerLocked = compositeWithInwardMaskLock(workingSource, rawWorking, workingMask, reqW, reqH);
    expect(workerLocked.outsideAreaChangedPixels).toBe(0);

    // Demonstrate the old difference-derived whole-photo compositor leaks outside the original 1380x698 mask.
    const legacy = compositeWholePhotoFullBuffer(scene.rgba, workingSource, workerLocked.pixels, docW, docH, reqW, reqH)!;
    expect(legacy).not.toBeNull();
    const legacyCount = independentOutsideCount(scene.rgba, legacy.rgba, legacy.form, legacy.bounds, docW, docH, scene.maskAlpha8);
    expect(legacyCount.outsideChangedPixels).toBeGreaterThan(0);

    // Carrying the approved 1380x698 permission mask to Keep reduces outside changes to strictly 0.
    const locked = compositeLockedRegionFullBuffer(
      scene.rgba,
      workingSource,
      workerLocked.pixels,
      scene.maskAlpha8,
      docW,
      docH,
      reqW,
      reqH,
    );
    expect(locked).not.toBeNull();
    const independent = independentOutsideCount(
      scene.rgba,
      locked!.rgba,
      locked!.form,
      locked!.bounds,
      docW,
      docH,
      scene.maskAlpha8,
    );
    expect(independent.outsideChangedPixels).toBe(0);
    expect(independent.outsideMaxDelta).toBe(0);
    expect(independent.insideChangedPixels).toBeGreaterThan(1000);

    // The independent commit verifier also passes on the exact pixels Keep will commit.
    const verified = verifyKeepCommittedPixels({
      originalRgba: scene.rgba,
      committedRgba: locked!.rgba,
      form: locked!.form,
      bounds: locked!.bounds,
      documentWidth: docW,
      documentHeight: docH,
      documentPermissionMaskAlpha8: scene.maskAlpha8,
    });
    expect(verified).toEqual({ ok: true, outsideChangedPixels: 0, outsideMaxDelta: 0 });
  });

  it('keeps 0 outside changes on a 12 MP (4000x3000) document with a 1K (1200x900) candidate in streaming strips', async () => {
    const docW = 4000;
    const docH = 3000;
    const reqW = 1200;
    const reqH = 900;

    // 1K working source & mask (2x2 interior rectangles inside the 1K grid).
    const workingSource = new Uint8Array(reqW * reqH * 4);
    const workingMask = new Uint8Array(reqW * reqH);
    const workingCandidate = new Uint8Array(reqW * reqH * 4);
    for (let y = 0; y < reqH; y += 1) {
      for (let x = 0; x < reqW; x += 1) {
        const i = y * reqW + x;
        const off = i * 4;
        const r = 70 + (x % 40);
        const g = 80 + (y % 40);
        const b = 90;
        workingSource[off] = r;
        workingSource[off + 1] = g;
        workingSource[off + 2] = b;
        workingSource[off + 3] = 255;
        workingCandidate[off] = r;
        workingCandidate[off + 1] = g;
        workingCandidate[off + 2] = b;
        workingCandidate[off + 3] = 255;
        const inRect = (x >= 300 && x < 420 && y >= 240 && y < 360) || (x >= 600 && x < 720 && y >= 480 && y < 600);
        if (inRect) {
          workingMask[i] = 255;
          workingCandidate[off] = 210;
          workingCandidate[off + 1] = 140;
          workingCandidate[off + 2] = 60;
        }
      }
    }

    // Carry the exact approved mask to full 12 MP resolution (resample mask, never re-derive from differences).
    const docMask = resamplePermissionMaskAlpha8(workingMask, reqW, reqH, docW, docH);

    // Procedural 12 MP strip reader (avoids allocating a 48 MB full-frame original buffer in the test).
    const readOrigPixel = (x: number, y: number): readonly [number, number, number, number] => [
      70 + ((Math.floor((x + 0.5) * reqW / docW)) % 40),
      80 + ((Math.floor((y + 0.5) * reqH / docH)) % 40),
      90,
      255,
    ];

    const result = await compositeLockedRegionStripsAsync({
      documentWidth: docW,
      documentHeight: docH,
      requestWidth: reqW,
      requestHeight: reqH,
      workingSourceRgba: workingSource,
      workingCandidateRgba: workingCandidate,
      documentPermissionMaskAlpha8: docMask,
      inwardFeatherPx: PIXEL_LOCK_INWARD_FEATHER_PX,
      readBoundsStrip: async (bounds, localStripY, stripHeight) => {
        const strip = new Uint8Array(bounds.width * stripHeight * 4);
        for (let row = 0; row < stripHeight; row += 1) {
          const docY = bounds.y + localStripY + row;
          for (let col = 0; col < bounds.width; col += 1) {
            const [r, g, b, a] = readOrigPixel(bounds.x + col, docY);
            const off = (row * bounds.width + col) * 4;
            strip[off] = r;
            strip[off + 1] = g;
            strip[off + 2] = b;
            strip[off + 3] = a;
          }
        }
        return strip;
      },
    });

    expect(result).not.toBeNull();
    expect(result!.outsideFeatherMaxDelta).toBe(0);
    expect(result!.changedPixels).toBeGreaterThan(100_000);

    // Independent verification over every pixel inside bounds (and confirm bounds covers all editable pixels).
    const { bounds, rgba, form } = result!;
    let outsideChanged = 0;
    let insideChanged = 0;
    for (let y = 0; y < bounds.height; y += 1) {
      const docY = bounds.y + y;
      for (let x = 0; x < bounds.width; x += 1) {
        const docX = bounds.x + x;
        const off = (y * bounds.width + x) * 4;
        const inside = docMask[docY * docW + docX]! > 0;
        if (!inside) {
          if (form === 'overlay') {
            if (rgba[off + 3]! !== 0) outsideChanged += 1;
          } else {
            const [r, g, b, a] = readOrigPixel(docX, docY);
            if (rgba[off] !== r || rgba[off + 1] !== g || rgba[off + 2] !== b || rgba[off + 3] !== a) outsideChanged += 1;
          }
        } else if (form === 'overlay' && rgba[off + 3]! > 0) {
          insideChanged += 1;
        }
      }
    }
    expect(outsideChanged).toBe(0);
    expect(insideChanged).toBeGreaterThan(100_000);
  }, 30000);

  it('re-registers a 1-pixel misregistration so exterior red does not cross the mask boundary inward', () => {
    const width = 64;
    const height = 64;
    const source = new Uint8Array(width * height * 4);
    const mask = new Uint8Array(width * height * 4);
    const inside = (x: number, y: number) => x >= 16 && x < 48 && y >= 16 && y < 48;

    // Textured exterior with a red [255, 0, 0] marker right outside the mask; dark [0, 0, 0] inside the mask.
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const off = (y * width + x) * 4;
        if (inside(x, y)) {
          source.set([0, 0, 0, 255], off);
          mask.set([255, 255, 255, 255], off);
        } else if (x >= 13 && x < 16 && y >= 16 && y < 48) {
          source.set([255, 0, 0, 255], off);
        } else {
          const v = ((x >> 2) + (y >> 2)) % 2 === 0 ? 150 : 70;
          source.set([v, v, v, 255], off);
        }
      }
    }

    // Model returns the image shifted right by 1 pixel (with an interior blue edit [0, 60, 180]).
    const edited = new Uint8Array(source);
    for (let y = 16; y < 48; y += 1) {
      for (let x = 16; x < 48; x += 1) {
        edited.set([0, 60, 180, 255], (y * width + x) * 4);
      }
    }
    const shifted = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const sx = Math.max(0, x - 1);
        shifted.set(edited.subarray((y * width + sx) * 4, (y * width + sx) * 4 + 4), (y * width + x) * 4);
      }
    }

    // Without re-registration, shifting copies exterior red inward on the left boundary (x=16, linear-light raised-cosine blend).
    const unaligned = compositeWithInwardMaskLock(source, shifted, mask, width, height);
    expect(unaligned.pixels[(32 * width + 16) * 4]!).toBe(137);

    // Re-registration detects the (+1, 0) shift from outside-mask pixels and aligns back before compositing.
    const aligned = alignCandidateToSourceOutsideMask(source, shifted, mask, width, height);
    expect(aligned.shiftX).toBe(1);
    expect(aligned.shiftY).toBe(0);
    const locked = compositeWithInwardMaskLock(source, aligned.pixels, mask, width, height);
    expect(locked.outsideAreaChangedPixels).toBe(0);
    // Zero red moved inward across the boundary (x=16), while the interior blue edit blends smoothly in linear light.
    expect(locked.pixels[(32 * width + 16) * 4]!).toBe(0);
    expect(locked.pixels[(32 * width + 16) * 4 + 2]!).toBe(95);
  });

  it('refuses Keep commit verification with a plain reason if even one outside pixel differs by 1/255', () => {
    const width = 16;
    const height = 16;
    const original = new Uint8Array(width * height * 4).fill(100);
    for (let i = 3; i < original.length; i += 4) original[i] = 255;
    const docMask = new Uint8Array(width * height);
    for (let y = 4; y < 12; y += 1) for (let x = 4; x < 12; x += 1) docMask[y * width + x] = 255;

    const tamperedOverlay = new Uint8Array(width * height * 4);
    // Valid inside change
    tamperedOverlay.set([150, 150, 150, 255], (6 * width + 6) * 4);
    // Single 1/255 alpha leak outside the mask at (1, 1)
    tamperedOverlay.set([101, 100, 100, 1], (1 * width + 1) * 4);

    const check = verifyKeepCommittedPixels({
      originalRgba: original,
      committedRgba: tamperedOverlay,
      form: 'overlay',
      bounds: { x: 0, y: 0, width, height },
      documentWidth: width,
      documentHeight: height,
      documentPermissionMaskAlpha8: docMask,
    });
    expect(check.ok).toBe(false);
    expect(check.outsideChangedPixels).toBe(1);
    expect(check.reason).toBe(PIXEL_LOCK_COPY.keepOutsideViolation);
  });

  describe('outside-mask registration check (no re-registration by guess)', () => {
    function buildTexturedMarkerScene(width: number, height: number) {
      const source = new Uint8Array(width * height * 4);
      const mask = new Uint8Array(width * height * 4);
      const inside = (x: number, y: number) => x >= 24 && x < width - 24 && y >= 24 && y < height - 24;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const off = (y * width + x) * 4;
          if (inside(x, y)) {
            source.set([20, 30, 40, 255], off);
            mask.set([255, 255, 255, 255], off);
          } else {
            // High-contrast exterior texture (checker/stripe frame) + bright red marker stripe outside left edge.
            const isMarker = x >= 21 && x < 24 && y >= 24 && y < 38;
            if (isMarker) {
              source.set([255, 0, 0, 255], off);
            } else {
              const v = ((x >> 2) + (y >> 2)) % 2 === 0 ? 150 : 60;
              source.set([v, v - 10, v - 20, 255], off);
            }
          }
        }
      }
      const edited = source.slice();
      for (let y = 24; y < height - 24; y += 1) {
        for (let x = 24; x < width - 24; x += 1) {
          edited.set([10, 80, 190, 255], (y * width + x) * 4);
        }
      }
      return { source, mask, edited, inside };
    }

    function sampleNearest(buf: Uint8Array, w: number, h: number, sx: number, sy: number): readonly [number, number, number, number] {
      const ix = Math.max(0, Math.min(w - 1, Math.round(sx)));
      const iy = Math.max(0, Math.min(h - 1, Math.round(sy)));
      const off = (iy * w + ix) * 4;
      return [buf[off]!, buf[off + 1]!, buf[off + 2]!, buf[off + 3]!];
    }

    it('rejects a 3-px shift, rotation, and scale drift with plain misalignment reason instead of guessing', () => {
      const w = 96;
      const h = 96;
      const { source, mask, edited } = buildTexturedMarkerScene(w, h);
      const cx = (w - 1) / 2;
      const cy = (h - 1) / 2;

      // 1) 3-px horizontal shift
      const shifted3 = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          shifted3.set(sampleNearest(edited, w, h, x - 3, y), (y * w + x) * 4);
        }
      }
      const r3 = alignCandidateToSourceOutsideMask(source, shifted3, mask, w, h);
      expect(r3.ok).toBe(false);
      expect(r3.reason).toBe('misaligned');
      expect(r3.message).toBe(PIXEL_LOCK_COPY.misalignedCandidate);
      const enforced3 = enforceServiceCandidatePixelLock(
        encodeGeneralImagePixels(w, h, source)!,
        encodeGeneralImagePixels(w, h, shifted3)!,
        encodeGeneralImagePixels(w, h, mask)!,
      );
      expect(enforced3).toEqual({
        ok: false,
        reason: 'misaligned-candidate',
        message: PIXEL_LOCK_COPY.misalignedCandidate,
      });

      // 2) Rotation (4 degrees)
      const rotated = new Uint8Array(w * h * 4);
      const rad = (4 * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const dx = x - cx;
          const dy = y - cy;
          rotated.set(sampleNearest(edited, w, h, cx + dx * cos - dy * sin, cy + dx * sin + dy * cos), (y * w + x) * 4);
        }
      }
      const rRot = alignCandidateToSourceOutsideMask(source, rotated, mask, w, h);
      expect(rRot.ok).toBe(false);
      expect(rRot.reason).toBe('misaligned');
      expect(rRot.message).toBe(PIXEL_LOCK_COPY.misalignedCandidate);

      // 3) Scale drift (6% zoom)
      const scaled = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          scaled.set(sampleNearest(edited, w, h, cx + (x - cx) / 1.06, cy + (y - cy) / 1.06), (y * w + x) * 4);
        }
      }
      const rScale = alignCandidateToSourceOutsideMask(source, scaled, mask, w, h);
      expect(rScale.ok).toBe(false);
      expect(rScale.reason).toBe('misaligned');
      expect(rScale.message).toBe(PIXEL_LOCK_COPY.misalignedCandidate);
    });

    it('permits NO shift (identity only) on a flat exterior band and aligns a true 1-px shift on a textured band', () => {
      const w = 96;
      const h = 96;
      // Flat exterior: uniform gray outside, dark inside.
      const flatSource = new Uint8Array(w * h * 4);
      const flatMask = new Uint8Array(w * h * 4);
      const flatEdited = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const off = (y * w + x) * 4;
          const isIn = x >= 24 && x < w - 24 && y >= 24 && y < h - 24;
          if (isIn) {
            flatSource.set([30, 30, 30, 255], off);
            flatMask.set([255, 255, 255, 255], off);
            flatEdited.set([10, 90, 180, 255], off);
          } else {
            flatSource.set([120, 120, 120, 255], off);
            flatEdited.set([120, 120, 120, 255], off);
          }
        }
      }
      // Clean flat candidate -> identity only (no shift).
      const flatClean = alignCandidateToSourceOutsideMask(flatSource, flatEdited, flatMask, w, h);
      expect(flatClean.ok).toBe(true);
      expect(flatClean.flatBand).toBe(true);
      expect(flatClean.shiftX).toBe(0);
      expect(flatClean.shiftY).toBe(0);
      expect(flatClean.reRegistered).toBe(false);

      // Shifted flat candidate -> must NOT guess a shift; flat band permits identity only.
      const flatShifted = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          flatShifted.set(sampleNearest(flatEdited, w, h, x - 1, y), (y * w + x) * 4);
        }
      }
      const flatShiftCheck = alignCandidateToSourceOutsideMask(flatSource, flatShifted, flatMask, w, h);
      expect(flatShiftCheck.flatBand).toBe(true);
      expect(flatShiftCheck.shiftX).toBe(0);
      expect(flatShiftCheck.shiftY).toBe(0);
      expect(flatShiftCheck.reRegistered).toBe(false);

      // True 1-px shift on textured scene -> aligned cleanly, 0 red marker pixels moved inward.
      const { source, mask, edited } = buildTexturedMarkerScene(w, h);
      const shifted1 = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          shifted1.set(sampleNearest(edited, w, h, x - 1, y), (y * w + x) * 4);
        }
      }
      const aligned = alignCandidateToSourceOutsideMask(source, shifted1, mask, w, h);
      expect(aligned.ok).toBe(true);
      expect(aligned.flatBand).toBe(false);
      expect(aligned.shiftX).toBe(1);
      expect(aligned.shiftY).toBe(0);
      expect(aligned.reRegistered).toBe(true);
      const locked = compositeWithInwardMaskLock(source, aligned.pixels, mask, w, h);
      expect(locked.outsideAreaChangedPixels).toBe(0);
      // Verify 0 red marker pixels moved into x=24 (left interior edge).
      let redInward = 0;
      for (let y = 24; y < 38; y += 1) {
        const off = (y * w + 24) * 4;
        if (locked.pixels[off]! > 50) redInward += 1;
      }
      expect(redInward).toBe(0);
    });

    it('does not classify a band with a feature above noise (single bright marker pixel) as flat', () => {
      const w = 96;
      const h = 96;
      const source = new Uint8Array(w * h * 4);
      const mask = new Uint8Array(w * h * 4);
      const edited = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const off = (y * w + x) * 4;
          const isIn = x >= 24 && x < w - 24 && y >= 24 && y < h - 24;
          if (isIn) {
            source.set([30, 30, 30, 255], off);
            mask.set([255, 255, 255, 255], off);
            edited.set([10, 90, 180, 255], off);
          } else {
            source.set([120, 120, 120, 255], off);
            edited.set([120, 120, 120, 255], off);
          }
        }
      }
      // Place a single bright red marker pixel immediately outside the left mask boundary at (23, 32).
      source.set([255, 0, 0, 255], (32 * w + 23) * 4);
      edited.set([255, 0, 0, 255], (32 * w + 23) * 4);

      // 1-px rightward shift moves the bright marker pixel inward to (24, 32) unless detected and re-registered.
      const shifted1 = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          shifted1.set(sampleNearest(edited, w, h, x - 1, y), (y * w + x) * 4);
        }
      }
      const check1 = alignCandidateToSourceOutsideMask(source, shifted1, mask, w, h);
      expect(check1.flatBand).toBe(false);
      expect(check1.ok).toBe(true);
      expect(check1.shiftX).toBe(1);
      expect(check1.shiftY).toBe(0);
      const locked1 = compositeWithInwardMaskLock(source, check1.pixels, mask, w, h);
      expect(locked1.outsideAreaChangedPixels).toBe(0);
      // Marker pixel stays outside: interior (24, 32) is NOT red.
      expect(locked1.pixels[(32 * w + 24) * 4]!).toBeLessThan(50);

      // 3-px rightward shift exceeds ±1 px and is rejected rather than classified as flat.
      const shifted3 = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          shifted3.set(sampleNearest(edited, w, h, x - 3, y), (y * w + x) * 4);
        }
      }
      const check3 = alignCandidateToSourceOutsideMask(source, shifted3, mask, w, h);
      expect(check3.flatBand).toBe(false);
      expect(check3.ok).toBe(false);
      expect(check3.reason).toBe('misaligned');
    });

    it('documents known limit: mild scale drift within exterior-band tolerance passes registration while still locking 0 pixels outside the approved area', () => {
      // Stated limit: inside the approved area the model may change anything, and a mild global scale
      // drift whose exterior-band residual stays within tolerance passes registration. The outside pixel
      // lock still guarantees 0 changed pixels outside the approved mask.
      const w = 96;
      const h = 96;
      const { source, mask, edited } = buildTexturedMarkerScene(w, h);
      const cx = (w - 1) / 2;
      const cy = (h - 1) / 2;

      // Mild 1.5% scale drift: small enough that the exterior band residual stays under tolerance.
      const mildScaled = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          mildScaled.set(sampleNearest(edited, w, h, cx + (x - cx) / 1.015, cy + (y - cy) / 1.015), (y * w + x) * 4);
        }
      }
      const check = alignCandidateToSourceOutsideMask(source, mildScaled, mask, w, h);
      expect(check.ok).toBe(true);
      const locked = compositeWithInwardMaskLock(source, check.pixels, mask, w, h);
      expect(locked.outsideAreaChangedPixels).toBe(0);
      expect(locked.insideAreaChangedPixels).toBeGreaterThan(0);
    });
  });
});
