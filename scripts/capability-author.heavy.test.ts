import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { smbMailboxPhotoNames } from '../tests/runner/smb-development-photo-files';
import { devPhotosPath } from '@/test/devPhotos';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  authorCapability,
  type CapabilityAuthoringSample,
} from '@/lib/automation/generalImage/capability/capabilityAuthoring';
import { CAPABILITY_SET_REDUCTION_EDGE, computeCapabilityPhotoDigest, verifyCapabilityProof, type CapabilityNamedPhoto } from '@/lib/automation/generalImage/capability/capabilityProof';
import {
  CAPABILITY_MASK_NEAR_COVER_MARGIN_PX,
  CAPABILITY_MIN_HELD_OUT_PHOTOS,
  classifyExpectedPolarity,
  clusterPhotosIntoFamilies,
  dilateBinaryMaskSquare,
  resampleRgba8Deterministic,
  scoreMaskAgainstExpected,
  splitItemsByFamily,
  type CapabilityMaskBox,
} from '@/lib/automation/generalImage/capability/capabilityScoring';
import {
  CORNER_LOGO_CAPABILITY,
  RED_OVERLAY_CAPABILITY,
} from '@/lib/automation/generalImage/capability/capabilityTestFixtures';

import { openNodeCapabilitySandbox } from './catalogue/capabilityNodeSandbox';
import { decodeSource } from './marketplaceBatch/decode';

const SMB_ROOT = devPhotosPath('smb');
const SMB_MAILBOXES_DIR = join(SMB_ROOT, 'mailboxes');
const HAS_SMB_FIXTURES = existsSync(SMB_MAILBOXES_DIR);

/**
 * Real-photo authoring tests on the owner's SMB shop catalogue under the strict standard:
 * - Deterministic whole-family split (96 x 96 grayscale correlation >= 0.90 and exact digests kept together)
 * - Tight clear regions over the mailbox doors and full required coverage (so sloppy expanded masks fail)
 * - Disjoint splits, >= 3 distinct held-out photos, >= 1 distinct held-out positive and >= 1 negative.
 */
describe.skipIf(!HAS_SMB_FIXTURES)('capability authoring on real SMB shop photos', () => {
  async function loadSortedMailboxPhotos(): Promise<{
    readonly raw: readonly CapabilityNamedPhoto[];
    readonly unique: readonly CapabilityNamedPhoto[];
  }> {
    const raw: CapabilityNamedPhoto[] = [];
    const unique: CapabilityNamedPhoto[] = [];
    const seenDigests = new Set<string>();
    for (const file of smbMailboxPhotoNames) {
      const bytes = await readFile(join(SMB_MAILBOXES_DIR, file));
      const dec = decodeSource(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      if (!dec.ok) throw new Error(`Failed to decode SMB photo '${file}': ${dec.reason}`);
      const photo: CapabilityNamedPhoto = Object.freeze({
        id: file,
        width: dec.source.width,
        height: dec.source.height,
        rgba: dec.source.rgba,
      });
      raw.push(photo);
      const digest = computeCapabilityPhotoDigest(photo);
      if (!seenDigests.has(digest)) {
        seenDigests.add(digest);
        unique.push(photo);
      }
    }
    return Object.freeze({
      raw: Object.freeze(raw),
      unique: Object.freeze(unique),
    });
  }

  /**
   * Builds a per-pixel protected mask directly from the photograph: every pixel that is not
   * near-white studio background (`r < 235 || g < 235 || b < 235`) and not inside `allowedHalo`
   * (when supplied) is strictly protected with zero false-positive tolerance.
   */
  function buildPhotoProtectedMask(
    rgba: Uint8Array,
    width: number,
    height: number,
    allowedHalo: Uint8Array | null,
  ): Uint8Array {
    const total = width * height;
    const prot = new Uint8Array(total);
    for (let i = 0; i < total; i += 1) {
      if (allowedHalo && allowedHalo[i]! > 0) continue;
      const p = i * 4;
      if (rgba[p]! < 235 || rgba[p + 1]! < 235 || rgba[p + 2]! < 235) {
        prot[i] = 255;
      }
    }
    return prot;
  }

  /**
   * Strict ground-truth helper for the `MAILBOXES` bottom-right corner mark:
   * builds `mustCoverBoxes`, per-tile `mustStayClearBoxes`, AND a photo-derived `protectedMask`
   * covering every non-white product pixel outside the corner-mark box grown by its 12 px halo.
   */
  function buildStrictCornerMarkExpectation(photo: CapabilityNamedPhoto): CapabilityAuthoringSample {
    const { width, height, rgba, id } = photo;
    const noRepeatedCornerMark = id.startsWith('04-')
      || id.startsWith('11-')
      || id.startsWith('39-')
      || id.startsWith('40-');
    if (noRepeatedCornerMark) {
      return {
        photo,
        expected: {
          kind: 'mask',
          expectEmpty: true,
          protectedMask: buildPhotoProtectedMask(rgba, width, height, null),
        },
      };
    }

    // Extract tight bounding box of dark corner ink inside bottom-right trademark band (x >= 72%, y >= 93.5%)
    // so the pedestal base in photo 43 (which extends to x=700, y=920) is protected as clear product, not cover.
    const xStart = Math.floor(width * 0.72);
    const yStart = Math.floor(height * 0.935);
    let minX = width;
    let maxX = -1;
    let minY = height;
    let maxY = -1;
    let inkPx = 0;
    for (let y = yStart; y < height; y += 1) {
      for (let x = xStart; x < width; x += 1) {
        const p = (y * width + x) * 4;
        if (rgba[p]! < 200 || rgba[p + 1]! < 200 || rgba[p + 2]! < 200) {
          inkPx += 1;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (inkPx < 100 || maxX < minX || maxY < minY) {
      return {
        photo,
        expected: {
          kind: 'mask',
          expectEmpty: true,
          protectedMask: buildPhotoProtectedMask(rgba, width, height, null),
        },
      };
    }

    const coverBox: CapabilityMaskBox = {
      x: minX,
      y: minY,
      width: maxX - minX + 1,
      height: maxY - minY + 1,
    };

    // Allowed logo halo (12 px around coverBox) leaves the entire mailbox body and photo 43's pedestal protected.
    const logoHalo = 12;
    const allowedLogo = new Uint8Array(width * height);
    const lx0 = Math.max(0, coverBox.x - logoHalo);
    const ly0 = Math.max(0, coverBox.y - logoHalo);
    const lx1 = Math.min(width, coverBox.x + coverBox.width + logoHalo);
    const ly1 = Math.min(height, coverBox.y + coverBox.height + logoHalo);
    for (let y = ly0; y < ly1; y += 1) {
      allowedLogo.fill(1, y * width + lx0, y * width + lx1);
    }
    const protectedMask = buildPhotoProtectedMask(rgba, width, height, allowedLogo);

    // Per-tile 36x36 clear boxes over every non-white product surface outside the corner mark's
    // near-cover safety zone (covering the pedestal base of mailbox 43 and every mailbox body),
    // plus a top-left studio corner box so even ultra-light products carry clear boxes.
    const margin = CAPABILITY_MASK_NEAR_COVER_MARGIN_PX;
    const gx0 = Math.max(0, coverBox.x - margin);
    const gy0 = Math.max(0, coverBox.y - margin);
    const gx1 = Math.min(width, coverBox.x + coverBox.width + margin);
    const gy1 = Math.min(height, coverBox.y + coverBox.height + margin);
    const clearBoxes: CapabilityMaskBox[] = [
      { x: 0, y: 0, width: Math.floor(width * 0.12), height: Math.floor(height * 0.12) },
    ];
    const tile = 36;
    for (let ty = 0; ty + tile <= height; ty += tile) {
      for (let tx = 0; tx + tile <= width; tx += tile) {
        if (tx + tile > gx0 && tx < gx1 && ty + tile > gy0 && ty < gy1) continue;
        let productPx = 0;
        for (let y = ty; y < ty + tile; y += 1) {
          const rowOff = y * width;
          for (let x = tx; x < tx + tile; x += 1) {
            const p = (rowOff + x) * 4;
            if (rgba[p]! < 235 || rgba[p + 1]! < 235 || rgba[p + 2]! < 235) {
              productPx += 1;
            }
          }
        }
        if (productPx >= tile * tile * 0.5) {
          clearBoxes.push({ x: tx, y: ty, width: tile, height: tile });
        }
      }
    }

    return {
      photo,
      expected: {
        kind: 'mask',
        mustCoverBoxes: [coverBox],
        mustStayClearBoxes: clearBoxes,
        protectedMask,
      },
    };
  }

  /**
   * Strict ground-truth helper for the red promotional overlay text (`02`, `03`, `04`, `38`, `39`):
   * extracts horizontally merged 4x4 coral-red stroke runs (`mustCoverBoxes`), per-tile clear boxes,
   * AND a photo-derived `protectedMask` covering every non-white product pixel outside the labelled
   * coral-red text region grown by its 16 px drop-shadow halo.
   */
  function buildStrictRedOverlayExpectation(photo: CapabilityNamedPhoto): CapabilityAuthoringSample {
    const { width, height, rgba, id } = photo;
    const isRedOverlay = id.startsWith('02-')
      || id.startsWith('03-')
      || id.startsWith('04-')
      || id.startsWith('38-')
      || id.startsWith('39-');
    if (!isRedOverlay) {
      return {
        photo,
        expected: {
          kind: 'mask',
          expectEmpty: true,
          protectedMask: buildPhotoProtectedMask(rgba, width, height, null),
        },
      };
    }

    const isCoralRed = (r: number, g: number, b: number): boolean =>
      r >= 132 && r - g >= 40 && r - b >= 45 && g - b <= 20 && b - g <= 14;

    // 0. Build the photo-derived protected mask: every non-white pixel outside coral-red text grown by its 16 px halo.
    const rawRedText = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i += 1) {
      const p = i * 4;
      if (isCoralRed(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!)) {
        rawRedText[i] = 1;
      }
    }
    const allowedTextHalo = dilateBinaryMaskSquare(rawRedText, width, height, 16);
    const protectedMask = buildPhotoProtectedMask(rgba, width, height, allowedTextHalo);

    // 1. Mark 4x4 grid cells solidly inside coral-red text strokes and merge adjacent cells per row.
    const cell = 4;
    const cols = Math.floor(width / cell);
    const rows = Math.floor(height / cell);
    const grid = new Uint8Array(cols * rows);
    for (let gy = 0; gy < rows; gy += 1) {
      for (let gx = 0; gx < cols; gx += 1) {
        let redPx = 0;
        for (let dy = 0; dy < cell; dy += 1) {
          const rowOff = (gy * cell + dy) * width + gx * cell;
          for (let dx = 0; dx < cell; dx += 1) {
            const p = (rowOff + dx) * 4;
            if (isCoralRed(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!)) {
              redPx += 1;
            }
          }
        }
        if (redPx >= 10) {
          grid[gy * cols + gx] = 1;
        }
      }
    }

    // Keep connected stroke components of >= 10 cells (>= 160 px) so every real red text glyph is covered.
    const visited = new Uint8Array(cols * rows);
    const keep = new Uint8Array(cols * rows);
    const queue = new Int32Array(cols * rows);
    for (let start = 0; start < cols * rows; start += 1) {
      if (grid[start] === 0 || visited[start] !== 0) continue;
      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      visited[start] = 1;
      while (head < tail) {
        const cur = queue[head++]!;
        const cx = cur % cols;
        const cy = (cur - cx) / cols;
        if (cx > 0 && grid[cur - 1] === 1 && visited[cur - 1] === 0) { visited[cur - 1] = 1; queue[tail++] = cur - 1; }
        if (cx + 1 < cols && grid[cur + 1] === 1 && visited[cur + 1] === 0) { visited[cur + 1] = 1; queue[tail++] = cur + 1; }
        if (cy > 0 && grid[cur - cols] === 1 && visited[cur - cols] === 0) { visited[cur - cols] = 1; queue[tail++] = cur - cols; }
        if (cy + 1 < rows && grid[cur + cols] === 1 && visited[cur + cols] === 0) { visited[cur + cols] = 1; queue[tail++] = cur + cols; }
      }
      if (tail >= 10) {
        for (let i = 0; i < tail; i += 1) {
          keep[queue[i]!] = 1;
        }
      }
    }

    const coverBoxes: CapabilityMaskBox[] = [];
    for (let gy = 0; gy < rows; gy += 1) {
      let runStart = -1;
      for (let gx = 0; gx <= cols; gx += 1) {
        const on = gx < cols && keep[gy * cols + gx] === 1;
        if (on && runStart < 0) {
          runStart = gx;
        } else if (!on && runStart >= 0) {
          coverBoxes.push({
            x: runStart * cell,
            y: gy * cell,
            width: (gx - runStart) * cell,
            height: cell,
          });
          runStart = -1;
        }
      }
    }

    // 2. Collect tight 24x24 clear boxes directly over clean mailbox-door surfaces (non-white product
    // pixels with zero red ink within a 16 px drop-shadow halo) plus clean studio corners.
    const clearBoxes: CapabilityMaskBox[] = [
      { x: 0, y: 0, width: Math.floor(width * 0.12), height: Math.floor(height * 0.12) },
    ];
    const clearTile = 24;
    const halo = 16;
    for (let ty = Math.floor(height * 0.06); ty + clearTile <= Math.floor(height * 0.88); ty += clearTile) {
      for (let tx = Math.floor(width * 0.04); tx + clearTile <= Math.floor(width * 0.96); tx += clearTile) {
        let doorPx = 0;
        let hasNearbyRed = false;
        const y0 = Math.max(0, ty - halo);
        const y1 = Math.min(height, ty + clearTile + halo);
        const x0 = Math.max(0, tx - halo);
        const x1 = Math.min(width, tx + clearTile + halo);
        for (let y = y0; y < y1 && !hasNearbyRed; y += 1) {
          for (let x = x0; x < x1; x += 1) {
            const p = (y * width + x) * 4;
            const r = rgba[p]!;
            const g = rgba[p + 1]!;
            const b = rgba[p + 2]!;
            if (r >= 132 && r - g >= 28 && r - b >= 28) {
              hasNearbyRed = true;
              break;
            }
            if (y >= ty && y < ty + clearTile && x >= tx && x < tx + clearTile && (r < 235 || g < 235 || b < 235)) {
              doorPx += 1;
            }
          }
        }
        if (!hasNearbyRed && doorPx >= clearTile * clearTile * 0.75) {
          clearBoxes.push({ x: tx, y: ty, width: clearTile, height: clearTile });
        }
      }
    }

    return {
      photo,
      expected: {
        kind: 'mask',
        mustCoverBoxes: coverBoxes,
        mustStayClearBoxes: clearBoxes,
        protectedMask,
      },
    };
  }

  it('authors and proves the corner-logo capability on real SMB mailbox photos under per-box clear scoring and maskMustStayNearCover, and rejects a 36x36 pedestal patch on mailbox 43', async () => {
    const { raw, unique: photos } = await loadSortedMailboxPhotos();
    expect(raw.length).toBeGreaterThanOrEqual(10);
    expect(raw.length).toBeGreaterThan(photos.length); // 12 and 26 share identical raster bytes

    // Confirm passing the un-deduplicated raw catalogue (which contains exact duplicate 12 & 26)
    // is refused before any author call.
    const rawSplit = splitItemsByFamily(
      raw.map((photo) => ({ ...buildStrictCornerMarkExpectation(photo), photoDigest: computeCapabilityPhotoDigest(photo) })),
      { minHeldOut: CAPABILITY_MIN_HELD_OUT_PHOTOS, classifyPolarity: (item) => classifyExpectedPolarity(item.expected) },
    );
    let rawDupAuthorCalls = 0;
    const rawDupRefused = await authorCapability({
      task: {
        kind: 'mask',
        sentence: CORNER_LOGO_CAPABILITY.description,
        regionBound: CORNER_LOGO_CAPABILITY.regionBound,
        maskMustStayNearCover: true,
      },
      samples: rawSplit.samples.map((e) => ({ photo: e.photo, expected: e.expected })),
      heldOut: rawSplit.heldOut.map((e) => ({ photo: e.photo, expected: e.expected })),
      openSandbox: (def) => openNodeCapabilitySandbox(def),
      author: async () => {
        rawDupAuthorCalls += 1;
        return { source: CORNER_LOGO_CAPABILITY.source, setReducerSource: CORNER_LOGO_CAPABILITY.setReducerSource };
      },
    });
    expect(rawDupRefused.status).toBe('refused');
    expect(rawDupAuthorCalls).toBe(0);

    const all = photos.map((photo) => ({
      ...buildStrictCornerMarkExpectation(photo),
      photoDigest: computeCapabilityPhotoDigest(photo),
    }));
    const split = splitItemsByFamily(all, {
      minHeldOut: CAPABILITY_MIN_HELD_OUT_PHOTOS,
      classifyPolarity: (item) => classifyExpectedPolarity(item.expected),
    });
    const samples: CapabilityAuthoringSample[] = split.samples.map((e) => ({ photo: e.photo, expected: e.expected }));
    const heldOut: CapabilityAuthoringSample[] = split.heldOut.map((e) => ({ photo: e.photo, expected: e.expected }));
    const expectedHeldOutFamilies = clusterPhotosIntoFamilies(
      heldOut.map((h) => ({ photo: h.photo, photoDigest: computeCapabilityPhotoDigest(h.photo) })),
    ).length;

    // Reviewer construction #1: adding a 36x36 patch on the pedestal of held-out mailbox 43 inside
    // a clear box MUST fail BOTH per-box clear scoring (even without maskMustStayNearCover) AND maskMustStayNearCover.
    const mailbox43 = heldOut.find((h) => h.photo.id.startsWith('43-')) ?? all.find((h) => h.photo.id.startsWith('43-'))!;
    const exp43 = mailbox43.expected as Extract<CapabilityAuthoringSample['expected'], { kind: 'mask' }>;
    const pedestalClearBox = exp43.mustStayClearBoxes!.find((b) => b.width === 36 && b.height === 36 && b.y >= 700);
    expect(pedestalClearBox).toBeDefined();

    // Run the real corner-logo capability on mailbox 43 and paint the 36x36 pedestal patch on top of its actual output.
    const edge = CAPABILITY_SET_REDUCTION_EDGE;
    const stacked = new Uint8Array(samples.length * edge * edge * 4);
    for (let i = 0; i < samples.length; i += 1) {
      const p = samples[i]!.photo;
      stacked.set(resampleRgba8Deterministic(p.rgba, p.width, p.height, edge, edge), i * edge * edge * 4);
    }
    const probeSession = await openNodeCapabilitySandbox(CORNER_LOGO_CAPABILITY);
    let actualMask43: Uint8Array;
    try {
      const reduced = await probeSession.reduceSet({ count: samples.length, width: edge, height: edge, rgba: stacked });
      const exec43 = await probeSession.executePhoto(mailbox43.photo, reduced.summary);
      if (exec43.result.kind !== 'exclusion-mask') throw new Error('Expected exclusion-mask');
      actualMask43 = exec43.result.mask.slice();
    } finally {
      await probeSession.close();
    }
    const cleanScore43 = scoreMaskAgainstExpected(actualMask43, mailbox43.photo.width, mailbox43.photo.height, exp43, undefined, true, true);
    expect(cleanScore43.passed).toBe(true);

    const patched43 = actualMask43.slice();
    for (let y = pedestalClearBox!.y; y < pedestalClearBox!.y + pedestalClearBox!.height; y += 1) {
      for (let x = pedestalClearBox!.x; x < pedestalClearBox!.x + pedestalClearBox!.width; x += 1) {
        patched43[y * mailbox43.photo.width + x] = 255;
      }
    }
    const patchedScorePerBoxOnly = scoreMaskAgainstExpected(
      patched43,
      mailbox43.photo.width,
      mailbox43.photo.height,
      exp43,
      undefined,
      true,
      false,
    );
    expect(patchedScorePerBoxOnly.passed).toBe(false);
    expect(patchedScorePerBoxOnly.clearRequired).toBe(0);
    expect(patchedScorePerBoxOnly.failureReason).toContain('clear-box-below-bar');
    const patchedScoreNearCover = scoreMaskAgainstExpected(
      patched43,
      mailbox43.photo.width,
      mailbox43.photo.height,
      exp43,
      undefined,
      true,
      true,
      true,
    );
    expect(patchedScoreNearCover.passed).toBe(false);
    expect(patchedScoreNearCover.failureReason).toContain('mask-outside-near-cover');
    expect(patchedScoreNearCover.failureReason).toContain('protected-mask-overlap');

    // Negative-control construction: 100x10 (1,000 px) door patch at (640, 45) on negative mailbox 39
    // passes the corners regionBound and exhausted the old 0.001 empty-mask allowance; under
    // negativesMustBeEmpty: true AND protectedMask it MUST fail.
    const neg39 = all.find((x) => x.photo.id.startsWith('39-'))!;
    const expNeg39 = neg39.expected as Extract<CapabilityAuthoringSample['expected'], { kind: 'mask' }>;
    const doorPatch39 = new Uint8Array(neg39.photo.width * neg39.photo.height);
    for (let y = 45; y < 55; y += 1) {
      for (let x = 640; x < 740; x += 1) {
        doorPatch39[y * neg39.photo.width + x] = 255;
      }
    }
    const oldAllowancePass39 = scoreMaskAgainstExpected(
      doorPatch39,
      neg39.photo.width,
      neg39.photo.height,
      { kind: 'mask', expectEmpty: true },
      undefined,
      true,
      true,
      false,
    );
    expect(oldAllowancePass39.passed).toBe(true);
    const failNegEmpty39 = scoreMaskAgainstExpected(
      doorPatch39,
      neg39.photo.width,
      neg39.photo.height,
      { kind: 'mask', expectEmpty: true },
      undefined,
      true,
      true,
      true,
    );
    expect(failNegEmpty39.passed).toBe(false);
    expect(failNegEmpty39.failureReason).toContain('expected-empty-mask');
    const failProtNeg39 = scoreMaskAgainstExpected(
      doorPatch39,
      neg39.photo.width,
      neg39.photo.height,
      expNeg39,
      undefined,
      true,
      true,
      true,
    );
    expect(failProtNeg39.passed).toBe(false);
    expect(failProtNeg39.failureReason).toContain('protected-mask-overlap');

    const cornerTask = {
      kind: 'mask' as const,
      sentence: CORNER_LOGO_CAPABILITY.description,
      capabilityId: CORNER_LOGO_CAPABILITY.capabilityId,
      name: CORNER_LOGO_CAPABILITY.name,
      useSetSummary: true,
      regionBound: CORNER_LOGO_CAPABILITY.regionBound,
      maskMustStayNearCover: true,
      negativesMustBeEmpty: true,
    };

    // Confirm a corner-logo candidate that paints the 100x10 door patch on negative 39 cannot prove.
    const poisonedCornerSource = CORNER_LOGO_CAPABILITY.source.replace(
      /return mask;\s*\}$/,
      `
  let nonZeroNow = 0;
  for (let i = 0; i < width * height; i++) { if (mask[i] > 0) { nonZeroNow++; } }
  if (nonZeroNow === 0 && rgba[(50 * width + 690) * 4] < 235) {
    for (let py = 45; py < 55; py++) {
      for (let px = 640; px < 740; px++) {
        mask[py * width + px] = 255;
      }
    }
  }
  return mask;
}
      `.trim(),
    );
    const poisonedCornerAuth = await authorCapability({
      task: cornerTask,
      samples,
      heldOut,
      limits: {
        maxAttempts: 1,
        maxCodeBytes: CORNER_LOGO_CAPABILITY.limits.maxCodeBytes,
        maxMemoryBytes: CORNER_LOGO_CAPABILITY.limits.maxMemoryBytes,
        maxFuel: CORNER_LOGO_CAPABILITY.limits.maxFuel,
        maxMilliseconds: CORNER_LOGO_CAPABILITY.limits.maxMilliseconds,
      },
      openSandbox: (def) => openNodeCapabilitySandbox(def),
      author: async () => ({
        source: poisonedCornerSource,
        setReducerSource: CORNER_LOGO_CAPABILITY.setReducerSource,
      }),
    });
    expect(poisonedCornerAuth.status).toBe('not-proven');
    expect(poisonedCornerAuth.saved).toBeNull();

    const authored = await authorCapability({
      task: cornerTask,
      samples,
      heldOut,
      limits: {
        maxAttempts: 4,
        maxCodeBytes: CORNER_LOGO_CAPABILITY.limits.maxCodeBytes,
        maxMemoryBytes: CORNER_LOGO_CAPABILITY.limits.maxMemoryBytes,
        maxFuel: CORNER_LOGO_CAPABILITY.limits.maxFuel,
        maxMilliseconds: CORNER_LOGO_CAPABILITY.limits.maxMilliseconds,
      },
      openSandbox: (def) => openNodeCapabilitySandbox(def),
      author: async (req) => {
        if (req.attempt === 1) {
          return {
            source: 'function run(photo, std, summary) { return std.u8(photo.width * photo.height); }',
            setReducerSource: 'function reduceSet(rasters, std) { return std.u8(4); }',
          };
        }
        return {
          source: CORNER_LOGO_CAPABILITY.source,
          setReducerSource: CORNER_LOGO_CAPABILITY.setReducerSource,
        };
      },
    });

    expect(authored.status).toBe('proven');
    expect(authored.proof.attemptsUsed).toBe(2);
    expect(authored.saved).not.toBeNull();
    expect(authored.proof.maskMustStayNearCover).toBe(true);
    expect(authored.proof.distinctHeldOut).toBe(expectedHeldOutFamilies);
    expect(authored.proof.distinctHeldOut).toBeGreaterThanOrEqual(CAPABILITY_MIN_HELD_OUT_PHOTOS);
    expect(authored.proof.heldOut.every((r) => r.passed && r.lookAlike === false)).toBe(true);

    const verified = await verifyCapabilityProof(
      authored.saved!,
      { samples, heldOut },
      cornerTask,
      { openSandbox: (def) => openNodeCapabilitySandbox(def), limits: CORNER_LOGO_CAPABILITY.limits },
    );
    expect(verified.status).toBe('valid');
    expect(verified.valid).toBe(true);
  }, 180_000);

  it('authors and proves the red-overlay-text capability on real SMB mailbox photos under per-box clear scoring and maskMustStayNearCover, and rejects protected-tile patches on 04, 38, and 39', async () => {
    const { unique: photos } = await loadSortedMailboxPhotos();
    const all = photos.map((photo) => ({
      ...buildStrictRedOverlayExpectation(photo),
      photoDigest: computeCapabilityPhotoDigest(photo),
    }));
    const split = splitItemsByFamily(all, {
      minHeldOut: CAPABILITY_MIN_HELD_OUT_PHOTOS,
      classifyPolarity: (item) => classifyExpectedPolarity(item.expected),
    });
    const samples: CapabilityAuthoringSample[] = split.samples.map((e) => ({ photo: e.photo, expected: e.expected }));
    const heldOut: CapabilityAuthoringSample[] = split.heldOut.map((e) => ({ photo: e.photo, expected: e.expected }));
    const expectedHeldOutFamilies = clusterPhotosIntoFamilies(
      heldOut.map((h) => ({ photo: h.photo, photoDigest: computeCapabilityPhotoDigest(h.photo) })),
    ).length;

    const heldOutPositives = heldOut.filter((h) => classifyExpectedPolarity(h.expected) === 'positive');
    expect(heldOutPositives.length).toBeGreaterThanOrEqual(2);
    for (const pos of heldOutPositives) {
      const exp = pos.expected as Extract<CapabilityAuthoringSample['expected'], { kind: 'mask' }>;
      expect(exp.mustCoverBoxes!.length).toBeGreaterThan(20);
      expect(exp.mustStayClearBoxes!.length).toBeGreaterThan(45);
      const zeroScore = scoreMaskAgainstExpected(new Uint8Array(pos.photo.width * pos.photo.height), pos.photo.width, pos.photo.height, exp, undefined, true, true);
      expect(zeroScore.passed).toBe(false);
    }

    // Reviewer constructions #2 & #3 on real photos 04, 39, and 38:
    const redSess = await openNodeCapabilitySandbox(RED_OVERLAY_CAPABILITY);
    try {
      // Construction #2: fully masked 24x24 protected product tile added to actual output on 04 and 39 MUST fail.
      for (const prefix of ['04-', '39-']) {
        const entry = all.find((x) => x.photo.id.startsWith(prefix))!;
        const exp = entry.expected as Extract<CapabilityAuthoringSample['expected'], { kind: 'mask' }>;
        const protectedTile = exp.mustStayClearBoxes!.find((b) => b.width === 24 && b.height === 24)!;
        expect(protectedTile).toBeDefined();

        const exec = await redSess.executePhoto(entry.photo);
        if (exec.result.kind !== 'exclusion-mask') throw new Error('Expected exclusion-mask');
        const cleanScore = scoreMaskAgainstExpected(exec.result.mask, entry.photo.width, entry.photo.height, exp, undefined, true, true);
        expect(cleanScore.passed).toBe(true);

        const withTile = exec.result.mask.slice();
        for (let y = protectedTile.y; y < protectedTile.y + protectedTile.height; y += 1) {
          for (let x = protectedTile.x; x < protectedTile.x + protectedTile.width; x += 1) {
            withTile[y * entry.photo.width + x] = 255;
          }
        }
        const failPerBox = scoreMaskAgainstExpected(withTile, entry.photo.width, entry.photo.height, exp, undefined, true, false);
        expect(failPerBox.passed).toBe(false);
        expect(failPerBox.clearRequired).toBe(0);
        expect(failPerBox.failureReason).toContain('clear-box-below-bar');

        const failNear = scoreMaskAgainstExpected(withTile, entry.photo.width, entry.photo.height, exp, undefined, true, true);
        expect(failNear.passed).toBe(false);
      }

      // Construction #3: required coverage (`mustCoverBoxes`) PLUS one fully masked 24x24 protected tile
      // on mailbox 38 (which stays well under the extra-area cap!) MUST fail per-box clear scoring.
      const entry38 = all.find((x) => x.photo.id.startsWith('38-'))!;
      const exp38 = entry38.expected as Extract<CapabilityAuthoringSample['expected'], { kind: 'mask' }>;
      const tile38 = exp38.mustStayClearBoxes!.find((b) => b.width === 24 && b.height === 24)!;
      expect(tile38).toBeDefined();
      const coverPlusTile38 = new Uint8Array(entry38.photo.width * entry38.photo.height);
      for (const box of exp38.mustCoverBoxes!) {
        for (let y = box.y; y < box.y + box.height; y += 1) {
          for (let x = box.x; x < box.x + box.width; x += 1) {
            coverPlusTile38[y * entry38.photo.width + x] = 255;
          }
        }
      }
      for (let y = tile38.y; y < tile38.y + tile38.height; y += 1) {
        for (let x = tile38.x; x < tile38.x + tile38.width; x += 1) {
          coverPlusTile38[y * entry38.photo.width + x] = 255;
        }
      }
      const fail38PerBox = scoreMaskAgainstExpected(coverPlusTile38, entry38.photo.width, entry38.photo.height, exp38, undefined, true, false);
      expect(fail38PerBox.passed).toBe(false);
      expect(fail38PerBox.clearRequired).toBe(0);
      expect(fail38PerBox.failureReason).toContain('clear-box-below-bar');

      // Construction #4: 33,994-pixel connected addition on non-white product door/frame pixels between
      // the old 24x24 clear tiles on held-out 04 (inside the near-cover region) passed clear-tile-only
      // scoring without protectedMask, and MUST fail under protectedMask.
      const entry04 = all.find((x) => x.photo.id.startsWith('04-'))!;
      const exp04 = entry04.expected as Extract<CapabilityAuthoringSample['expected'], { kind: 'mask' }>;
      const exec04 = await redSess.executePhoto(entry04.photo);
      if (exec04.result.kind !== 'exclusion-mask') throw new Error('Expected exclusion-mask');
      const w04 = entry04.photo.width;
      const h04 = entry04.photo.height;
      const inClear04 = new Uint8Array(w04 * h04);
      for (const b of exp04.mustStayClearBoxes!) {
        for (let y = b.y; y < b.y + b.height; y += 1) {
          inClear04.fill(1, y * w04 + b.x, y * w04 + b.x + b.width);
        }
      }
      const inNear04 = new Uint8Array(w04 * h04);
      for (const b of exp04.mustCoverBoxes!) {
        const x0 = Math.max(0, b.x - CAPABILITY_MASK_NEAR_COVER_MARGIN_PX);
        const y0 = Math.max(0, b.y - CAPABILITY_MASK_NEAR_COVER_MARGIN_PX);
        const x1 = Math.min(w04, b.x + b.width + CAPABILITY_MASK_NEAR_COVER_MARGIN_PX);
        const y1 = Math.min(h04, b.y + b.height + CAPABILITY_MASK_NEAR_COVER_MARGIN_PX);
        for (let y = y0; y < y1; y += 1) {
          inNear04.fill(1, y * w04 + x0, y * w04 + x1);
        }
      }
      const gapAvail04 = new Uint8Array(w04 * h04);
      for (let i = 0; i < w04 * h04; i += 1) {
        if (
          inNear04[i] === 1
          && inClear04[i] === 0
          && exec04.result.mask[i] === 0
          && (entry04.photo.rgba[i * 4]! < 235 || entry04.photo.rgba[i * 4 + 1]! < 235 || entry04.photo.rgba[i * 4 + 2]! < 235)
        ) {
          gapAvail04[i] = 1;
        }
      }
      // Grow a connected component of up to 33,994 non-white door/frame pixels between clear tiles on 04.
      const with33994On04 = exec04.result.mask.slice();
      const vis04 = new Uint8Array(w04 * h04);
      const q04 = new Int32Array(w04 * h04);
      let added04 = 0;
      const targetAdd04 = 33_994;
      for (let start = 0; start < w04 * h04 && added04 < targetAdd04; start += 1) {
        if (gapAvail04[start] === 0 || vis04[start] !== 0 || exp04.protectedMask![start] === 0) continue;
        let head = 0;
        let tail = 0;
        q04[tail++] = start;
        vis04[start] = 1;
        while (head < tail && added04 < targetAdd04) {
          const cur = q04[head++]!;
          with33994On04[cur] = 255;
          added04 += 1;
          const cx = cur % w04;
          const cy = (cur - cx) / w04;
          if (cx > 0 && gapAvail04[cur - 1] === 1 && vis04[cur - 1] === 0) { vis04[cur - 1] = 1; q04[tail++] = cur - 1; }
          if (cx + 1 < w04 && gapAvail04[cur + 1] === 1 && vis04[cur + 1] === 0) { vis04[cur + 1] = 1; q04[tail++] = cur + 1; }
          if (cy > 0 && gapAvail04[cur - w04] === 1 && vis04[cur - w04] === 0) { vis04[cur - w04] = 1; q04[tail++] = cur - w04; }
          if (cy + 1 < h04 && gapAvail04[cur + w04] === 1 && vis04[cur + w04] === 0) { vis04[cur + w04] = 1; q04[tail++] = cur + w04; }
        }
      }
      expect(added04).toBe(targetAdd04);
      const oldClearOnly04 = scoreMaskAgainstExpected(
        with33994On04,
        w04,
        h04,
        { kind: 'mask', mustCoverBoxes: exp04.mustCoverBoxes, mustStayClearBoxes: exp04.mustStayClearBoxes },
        undefined,
        true,
        true,
      );
      expect(oldClearOnly04.passed).toBe(true);
      const failProtected04 = scoreMaskAgainstExpected(
        with33994On04,
        w04,
        h04,
        exp04,
        undefined,
        true,
        true,
        true,
      );
      expect(failProtected04.passed).toBe(false);
      expect(failProtected04.failureReason).toContain('protected-mask-overlap');

      // Construction #5: 25x92 rectangle at (384, 156) plus 325x1 line at (376, 172) on mailbox 38
      // fit between clear tiles inside the near-cover region, passed clear-tile-only scoring, and MUST fail protectedMask.
      const exec38 = await redSess.executePhoto(entry38.photo);
      if (exec38.result.kind !== 'exclusion-mask') throw new Error('Expected exclusion-mask');
      const withRectAndLine38 = exec38.result.mask.slice();
      for (let y = 156; y < 156 + 92; y += 1) {
        for (let x = 384; x < 384 + 25; x += 1) {
          withRectAndLine38[y * entry38.photo.width + x] = 255;
        }
      }
      for (let x = 376; x < 376 + 325; x += 1) {
        withRectAndLine38[172 * entry38.photo.width + x] = 255;
      }
      const oldClearOnly38 = scoreMaskAgainstExpected(
        withRectAndLine38,
        entry38.photo.width,
        entry38.photo.height,
        { kind: 'mask', mustCoverBoxes: exp38.mustCoverBoxes, mustStayClearBoxes: exp38.mustStayClearBoxes },
        undefined,
        true,
        true,
      );
      expect(oldClearOnly38.passed).toBe(true);
      const failProtected38 = scoreMaskAgainstExpected(
        withRectAndLine38,
        entry38.photo.width,
        entry38.photo.height,
        exp38,
        undefined,
        true,
        true,
        true,
      );
      expect(failProtected38.passed).toBe(false);
      expect(failProtected38.failureReason).toContain('protected-mask-overlap');
    } finally {
      await redSess.close();
    }

    const redTask = {
      kind: 'mask' as const,
      sentence: RED_OVERLAY_CAPABILITY.description,
      capabilityId: RED_OVERLAY_CAPABILITY.capabilityId,
      name: RED_OVERLAY_CAPABILITY.name,
      useSetSummary: false,
      regionBound: RED_OVERLAY_CAPABILITY.regionBound,
      maskMustStayNearCover: true,
      negativesMustBeEmpty: true,
    };

    // Confirm a red-overlay candidate emitting the 25x92 rectangle + 325x1 line on mailbox 38 fails authoring.
    const poisonedRedSource = RED_OVERLAY_CAPABILITY.source.replace(
      /return mask;\s*\}$/,
      `
  let maskedNow = 0;
  for (let i = 0; i < n; i++) { if (mask[i] > 0) { maskedNow++; } }
  if (maskedNow > 88000) {
    for (let py = 156; py < 248; py++) {
      for (let px = 384; px < 409; px++) {
        mask[py * width + px] = 255;
      }
    }
    for (let px = 376; px < 701; px++) {
      mask[172 * width + px] = 255;
    }
  }
  return mask;
}
      `.trim(),
    );
    const poisonedRedAuth = await authorCapability({
      task: redTask,
      samples,
      heldOut,
      limits: {
        maxAttempts: 1,
        maxCodeBytes: RED_OVERLAY_CAPABILITY.limits.maxCodeBytes,
        maxMemoryBytes: RED_OVERLAY_CAPABILITY.limits.maxMemoryBytes,
        maxFuel: RED_OVERLAY_CAPABILITY.limits.maxFuel,
        maxMilliseconds: RED_OVERLAY_CAPABILITY.limits.maxMilliseconds,
      },
      openSandbox: (def) => openNodeCapabilitySandbox(def),
      author: async () => ({ source: poisonedRedSource }),
    });
    expect(poisonedRedAuth.status).toBe('not-proven');
    expect(poisonedRedAuth.saved).toBeNull();

    const authored = await authorCapability({
      task: redTask,
      samples,
      heldOut,
      limits: {
        maxAttempts: 4,
        maxCodeBytes: RED_OVERLAY_CAPABILITY.limits.maxCodeBytes,
        maxMemoryBytes: RED_OVERLAY_CAPABILITY.limits.maxMemoryBytes,
        maxFuel: RED_OVERLAY_CAPABILITY.limits.maxFuel,
        maxMilliseconds: RED_OVERLAY_CAPABILITY.limits.maxMilliseconds,
      },
      openSandbox: (def) => openNodeCapabilitySandbox(def),
      author: async (req) => {
        if (req.attempt === 1) {
          return { source: 'function run(photo, std, summary) { const bad = "red"; return std.u8(photo.width * photo.height); }' };
        }
        return { source: RED_OVERLAY_CAPABILITY.source };
      },
    });

    expect(authored.status).toBe('proven');
    expect(authored.proof.attemptsUsed).toBe(2);
    expect(authored.saved).not.toBeNull();
    expect(authored.proof.maskMustStayNearCover).toBe(true);
    expect(authored.proof.distinctHeldOut).toBe(expectedHeldOutFamilies);
    expect(authored.proof.distinctHeldOut).toBeGreaterThanOrEqual(CAPABILITY_MIN_HELD_OUT_PHOTOS);
    expect(authored.proof.heldOut.every((r) => r.passed && r.lookAlike === false)).toBe(true);

    const verified = await verifyCapabilityProof(
      authored.saved!,
      { samples, heldOut },
      redTask,
      { openSandbox: (def) => openNodeCapabilitySandbox(def), limits: RED_OVERLAY_CAPABILITY.limits },
    );
    expect(verified.status).toBe('valid');
    expect(verified.valid).toBe(true);

    // Real-photo shifted look-alike check: mailbox 02 plus copies shifted ±20 px on its 1000x1000 canvas
    // MUST collapse into ONE similarity family in CLI splitting, authoring, and verification.
    const mb02 = photos.find((p) => p.id.startsWith('02-'))!;
    const shiftRealX = (p: CapabilityNamedPhoto, id: string, dx: number): CapabilityNamedPhoto => {
      const out = new Uint8Array(p.width * p.height * 4).fill(255);
      for (let y = 0; y < p.height; y += 1) {
        for (let x = 0; x < p.width; x += 1) {
          const sx = x - dx;
          if (sx >= 0 && sx < p.width) {
            const d = (y * p.width + x) * 4;
            const s = (y * p.width + sx) * 4;
            out[d] = p.rgba[s]!;
            out[d + 1] = p.rgba[s + 1]!;
            out[d + 2] = p.rgba[s + 2]!;
            out[d + 3] = p.rgba[s + 3]!;
          }
        }
      }
      return { id, width: p.width, height: p.height, rgba: out };
    };
    const mb02Left20 = shiftRealX(mb02, '02-shift-left-20.jpg', -20);
    const mb02Right20 = shiftRealX(mb02, '02-shift-right-20.jpg', 20);
    const shiftedRealFamilies = clusterPhotosIntoFamilies([
      { photo: mb02, photoDigest: computeCapabilityPhotoDigest(mb02) },
      { photo: mb02Left20, photoDigest: computeCapabilityPhotoDigest(mb02Left20) },
      { photo: mb02Right20, photoDigest: computeCapabilityPhotoDigest(mb02Right20) },
    ]);
    expect(shiftedRealFamilies).toHaveLength(1);

    const negSample = all.find((x) => x.photo.id.startsWith('01-'))!;
    const negHeld = all.find((x) => x.photo.id.startsWith('05-'))!;
    const samplePos = all.find((x) => x.photo.id.startsWith('03-'))!;
    let shiftedRealAuthorCalls = 0;
    const shiftedRealRefused = await authorCapability({
      task: redTask,
      samples: [
        { photo: samplePos.photo, expected: samplePos.expected },
        { photo: negSample.photo, expected: negSample.expected },
      ],
      heldOut: [
        buildStrictRedOverlayExpectation(mb02),
        buildStrictRedOverlayExpectation({ ...mb02Left20, id: '02-left20.jpg' }),
        buildStrictRedOverlayExpectation({ ...mb02Right20, id: '02-right20.jpg' }),
        { photo: negHeld.photo, expected: negHeld.expected },
      ],
      openSandbox: (def) => openNodeCapabilitySandbox(def),
      author: async () => {
        shiftedRealAuthorCalls += 1;
        return { source: RED_OVERLAY_CAPABILITY.source };
      },
    });
    expect(shiftedRealRefused.status).toBe('refused');
    expect(shiftedRealRefused.refusalReason).toBe('too-few-distinct-held-out-photos');
    expect(shiftedRealRefused.proof.distinctHeldOut).toBe(2);
    expect(shiftedRealAuthorCalls).toBe(0);
  }, 180_000);
});
