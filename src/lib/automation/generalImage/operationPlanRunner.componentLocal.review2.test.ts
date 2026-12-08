import { describe, expect, it, vi } from 'vitest';
import type { PartAtlas, PixelRect } from '@/lib/automation/generalImage/layerProgramTypes';
import { DEFAULT_MATTE_BAND_PX, extractMatteCrop, resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { applyRetainedMaskedPatch, type GeneralImageMaskedPatchStep } from '@/lib/automation/generalImage/operationPlanRunner';
import { proposeLayerCandidates, runLayerCompetition, runSource } from '@/lib/automation/generalImage/sources';

const calls = vi.hoisted(() => ({ native: 0 }));
vi.mock('./sources/componentLocalFill', async importOriginal => {
  const original = await importOriginal<typeof import('./sources/componentLocalFill')>();
  return {
    ...original,
    componentLocalFill: (...args: Parameters<typeof original.componentLocalFill>) => {
      if ((args[3]?.scale ?? 1) > 1) calls.native++;
      return original.componentLocalFill(...args);
    },
  };
});

interface Image { width: number; height: number; data: Uint8Array }
const PREVIEW = { width: 120, height: 90 } as const;

function twoZoneWood(width: number, height: number, scale: number): Image {
  const data = new Uint8Array(width * height * 4);
  let seed = 4242;
  const noise = () => {
    seed = (seed * 1103515245 + 12345) >>> 0;
    return ((seed >>> 16) & 255) / 255 - 0.5;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x / scale, v = y / scale;
      const glare = u < PREVIEW.width * 0.45;
      const base = glare ? [196, 170, 140] : [118, 78, 46];
      const detail = Math.sin(v * 0.55 + 2.5 * Math.sin(u * 0.045)) * (glare ? 12 : 22) + Math.sin(y * 0.9 + x * 0.05) * 6;
      const n = noise() * 8;
      const o = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) data[o + c] = Math.max(0, Math.min(255, Math.round(base[c]! + detail + n)));
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

function downsample(image: Image, scale: number): Image {
  const width = image.width / scale, height = image.height / scale;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) sum += image.data[((y * scale + dy) * image.width + x * scale + dx) * 4 + c]!;
        }
        data[(y * width + x) * 4 + c] = Math.round(sum / (scale * scale));
      }
    }
  }
  return { width, height, data };
}

function mae(truth: Uint8Array, out: Uint8Array, pixels: (i: number) => boolean, count: number) {
  let sum = 0, n = 0;
  for (let i = 0; i < count; i++) {
    if (!pixels(i)) continue;
    for (let c = 0; c < 3; c++) sum += Math.abs(truth[i * 4 + c]! - out[i * 4 + c]!);
    n += 3;
  }
  return sum / n;
}

// Review round 2 (agy-carbon) reproduction: a realistic resolveMatte speck matte through the competition.
describe('component-local Keep: review round 2', () => {
  it.each(['bounded', 'open'] as const)(
    'resolveMatte (%s) speck matte heals natively and beats the upsampled patch',
    async (edgeKind) => {
      const scale = 4, width = PREVIEW.width * scale, height = PREVIEW.height * scale;
      const truth = twoZoneWood(width, height, scale);
      const marked = { ...truth, data: truth.data.slice() };
      const fullWorkMask = new Uint8Array(PREVIEW.width * PREVIEW.height);
      const specks = [
        [12, 14, 3], [32, 42, 4], [18, 68, 3],
        [70, 18, 3], [84, 44, 4], [66, 66, 3],
      ] as const;
      specks.forEach(([px, py, sz], k) => {
        for (let wy = py; wy < py + sz; wy++) {
          for (let wx = px; wx < px + sz; wx++) {
            fullWorkMask[wy * PREVIEW.width + wx] = 255;
            for (let dy = 0; dy < scale; dy++) {
              for (let dx = 0; dx < scale; dx++) {
                marked.data.set(k % 2 ? [242, 238, 230, 255] : [30, 24, 18, 255],
                  ((wy * scale + dy) * width + (wx * scale + dx)) * 4);
              }
            }
          }
        }
      });
      const protectWork = new Uint8Array(PREVIEW.width * PREVIEW.height);
      for (let wy = 72; wy < 86; wy++) for (let wx = 95; wx < 116; wx++) protectWork[wy * PREVIEW.width + wx] = 255;

      const atlas: PartAtlas = {
        workingSize: PREVIEW,
        nativeSize: { width, height },
        getMask(ref, grid, roi: PixelRect | undefined) {
          if (grid !== 'working') return null;
          const src = 'part' in ref && ref.part === 'specks' ? fullWorkMask
            : 'part' in ref && ref.part === 'mug' ? protectWork : null;
          if (!src || !roi) return src;
          const out = new Uint8Array(roi.width * roi.height);
          for (let y = 0; y < roi.height; y++) {
            const start = (roi.y + y) * PREVIEW.width + roi.x;
            out.set(src.subarray(start, start + roi.width), y * roi.width);
          }
          return out;
        },
        isReliable: () => true,
        listPicks: () => [],
        listParts: () => ['specks', 'mug'],
      };
      const fullResolved = resolveMatte(
        { part: 'specks' },
        edgeKind === 'bounded' ? { part: 'mug' } : undefined,
        atlas,
        'working',
      );
      const pad = Math.max(DEFAULT_MATTE_BAND_PX, 12);
      const x0 = Math.max(0, fullResolved.roi.x - pad), y0 = Math.max(0, fullResolved.roi.y - pad);
      const x1 = Math.min(PREVIEW.width, fullResolved.roi.x + fullResolved.roi.width + pad);
      const y1 = Math.min(PREVIEW.height, fullResolved.roi.y + fullResolved.roi.height + pad);
      const paddedRoi = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
      const cropped = extractMatteCrop(fullResolved, PREVIEW, paddedRoi);
      const resolved = { ...fullResolved, roi: paddedRoi, alpha: cropped.alpha, band: cropped.band };
      expect(resolved.edge).toBe(edgeKind);

      const preview = downsample(marked, scale);
      const layer = {
        id: 'specks',
        kind: 'patch' as const,
        where: { part: 'specks' },
        ...(edgeKind === 'bounded' ? { protect: { part: 'mug' } } : {}),
        source: { fill: 'match-ring' as const },
        detail: 'none' as const,
      };
      const competed = (await runLayerCompetition({
        layer,
        intent: 'Remove the crumbs.',
        baseRaster: preview,
        matte: resolved,
        stage: { atlas, grid: 'working', frame: null, where: layer.where, recolorTarget: null },
        proposals: proposeLayerCandidates(layer, { inpaintDonorAvailable: false, markRemovalAvailable: false }),
        runSource,
        writeLimit: () => resolved.alpha,
        sharePreviews: false,
      }))!;
      expect(competed.winner.proposal.id).toBe('specks:component-local');
      expect(Buffer.from(competed.winner.alpha).equals(Buffer.from(resolved.alpha))).toBe(true);

      calls.native = 0;
      const step: GeneralImageMaskedPatchStep = {
        sourceSize: PREVIEW,
        roi: resolved.roi,
        patch: competed.winner.crop,
        mask: competed.winner.alpha,
        band: resolved.band,
        featherPx: 0,
        detail: 'none',
        nativeReplay: competed.winner.nativeReplay,
      };
      const kept = applyRetainedMaskedPatch(marked, step);
      const upsampled = applyRetainedMaskedPatch(marked, { ...step, nativeReplay: undefined });
      const isSpeck = (i: number) => {
        const wy = Math.floor(Math.floor(i / width) / scale);
        const wx = Math.floor((i % width) / scale);
        return fullWorkMask[wy * PREVIEW.width + wx]! > 0;
      };
      const nativeMae = mae(truth.data, kept.data, isSpeck, width * height);
      const upsampledMae = mae(truth.data, upsampled.data, isSpeck, width * height);

      expect({ replayKind: competed.winner.nativeReplay?.kind, nativeHealed: calls.native > 0, nativeMae, upsampledMae })
        .toEqual({ replayKind: 'component-local', nativeHealed: true, nativeMae, upsampledMae });
      expect(nativeMae).toBeLessThan(upsampledMae);
    },
  );
});
