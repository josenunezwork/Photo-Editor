import { describe, expect, it, vi } from 'vitest';
import { parseLayerProgram } from '@/lib/automation/generalImage/layerProgramContract';
import type { RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { registerPaidMarkSource, registerPaidRemovalZone } from '@/lib/automation/generalImage/paidMarkFootprint';
import {
  PAID_PATCH_KINDS,
  PAID_PATCH_PROMPT_LIMIT,
  detectPaidPatchKind,
  isNegativeOnlyPaidInstruction,
  type PaidPatchKind,
} from '@/lib/automation/generalImage/paidPatchPrompt';
import { generativeSourcePlugin } from './generativeSource';
import { SourceUnavailableError, type GenerativeSourceRequest } from './types';

function makeCrop(width: number, height: number): RgbCrop {
  const data = new Uint8Array(width * height * 4).fill(255);
  return { width, height, roi: { x: 10, y: 20, width, height }, data };
}

describe('generativeSourcePlugin task-typed positive prompts', () => {
  it('formats all PaidPatchKinds with {W}x{H} framing, <= 480 chars, and 0 negative-only instructions', async () => {
    const crop = makeCrop(384, 256);
    const alpha = new Uint8Array(crop.width * crop.height).fill(255);
    const ring = new Uint8Array(crop.width * crop.height);

    let reached = 0;
    let triggered = 0;
    for (const kind of PAID_PATCH_KINDS) {
      reached += 1;
      const captured: GenerativeSourceRequest[] = [];
      const source: Source = {
        generative: {
          prompt: kind === 'add-integrate' ? 'Add a stainless steel clasp.' : 'Remove the red mark. Match brushed steel.',
          refs: [],
          kind,
          ...(kind === 'surgical-repair' ? { defectKind: 'broken-rail-or-silhouette' } : {}),
        },
      };
      await generativeSourcePlugin.execute(source, crop, alpha, ring, {
        runGenerative: async req => {
          captured.push(req);
          return crop;
        },
      });
      expect(captured).toHaveLength(1);
      const req = captured[0]!;
      expect(req.patchKind).toBe(kind);
      // Removal-repair kinds are crop-locked: they never go full-frame (paid regional repair, crop-lock).
      expect(req.cropOnly).toBe(['remove', 'clean-plate', 'surgical-repair'].includes(kind) ? true : undefined);
      expect(req.prompt.length).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);
      expect(req.prompt).toContain('384x256 px');
      expect(req.prompt).not.toContain('Remove the mark inside the edit mask.');
      expect(isNegativeOnlyPaidInstruction(req.prompt)).toBe(false);
      expect(detectPaidPatchKind(req.prompt)).toBe(kind);
      if (kind === 'clean-plate') {
        expect(req.prompt).toContain('leaving the reconstructed surface blank.');
        expect(req.prompt).not.toContain('red mark');
      }
      if (kind === 'surgical-repair') {
        expect(req.prompt).toContain('reconstruct the broken crossing rail');
      }
      if (kind === 'add-integrate') {
        expect(req.prompt).toContain('integrate a stainless steel clasp naturally onto the surface');
      }
      if (kind === 'outpaint-frame') {
        expect(req.prompt).toMatch(/^Edit Image 1 in place to return the 384x256 px photograph/u);
      }
      triggered += 1;
    }

    console.info(`generativeSourcePlugin kinds: reached=${reached} triggered=${triggered}`);
  });

  it('replaces the legacy removal prefix on registered paidMark sources and honours clean-plate overrides', async () => {
    const crop = makeCrop(280, 192);
    const alpha = new Uint8Array(crop.width * crop.height).fill(255);
    const ring = new Uint8Array(crop.width * crop.height);

    const defaultRemoval: Source = {
      generative: { prompt: 'Remove the printed sticker. continue the painted locker door.', refs: [] },
    };
    registerPaidMarkSource(defaultRemoval, { roi: crop.roi, alpha });

    const removalSpy = vi.fn(async (req: GenerativeSourceRequest) => {
      expect(req.cropOnly).toBe(true);
      expect(req.patchKind).toBe('remove');
      expect(req.prompt).toContain('Edit Image 1 in place to return the 280x192 px photograph');
      expect(req.prompt).toContain('remove what is marked. Fill the space with the painted locker door already visible around it,');
      expect(req.prompt).not.toContain('Remove the mark inside the edit mask.');
      expect(req.prompt).not.toContain('Remove the printed sticker.');
      expect(req.prompt.length).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);
      return crop;
    });
    await generativeSourcePlugin.execute(defaultRemoval, crop, alpha, ring, { runGenerative: removalSpy });
    expect(removalSpy).toHaveBeenCalledOnce();

    const cleanPlateMark: Source = {
      generative: { prompt: 'Replace the old badge with the NewBrand emblem.', refs: [], kind: 'clean-plate' },
    };
    registerPaidMarkSource(cleanPlateMark, { roi: crop.roi, alpha });

    const cleanPlateSpy = vi.fn(async (req: GenerativeSourceRequest) => {
      expect(req.cropOnly).toBe(true);
      expect(req.patchKind).toBe('clean-plate');
      expect(req.prompt).toContain('Edit Image 1 in place to return the 280x192 px photograph');
      expect(req.prompt).toContain('leaving the reconstructed surface blank.');
      expect(req.prompt).not.toContain('NewBrand');
      expect(req.prompt.length).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);
      return crop;
    });
    await generativeSourcePlugin.execute(cleanPlateMark, crop, alpha, ring, { runGenerative: cleanPlateSpy });
    expect(cleanPlateSpy).toHaveBeenCalledOnce();
  });

  it('refuses a placeholder addition before calling the generative port', async () => {
    const crop = makeCrop(384, 256);
    const alpha = new Uint8Array(crop.width * crop.height).fill(255);
    const runGenerative = vi.fn(async () => crop);
    const source = { generative: { prompt: 'Add the requested subject.', refs: [], kind: 'add-integrate' as const } };
    await expect(generativeSourcePlugin.execute(source, crop, alpha, alpha, { runGenerative })).rejects.toThrow(SourceUnavailableError);
    expect(runGenerative).not.toHaveBeenCalled();
  });

  it('keeps untyped non-paidMark generative sources byte-identical and fails closed on adversarial inputs', async () => {
    const crop = makeCrop(128, 128);
    const alpha = new Uint8Array(crop.width * crop.height).fill(255);
    const ring = new Uint8Array(crop.width * crop.height);

    const legacy: Source = { generative: { prompt: 'realistic interior', refs: ['ref-1'] } };
    const spy = vi.fn(async () => crop);
    await generativeSourcePlugin.execute(legacy, crop, alpha, ring, { runGenerative: spy });
    expect(spy).toHaveBeenCalledExactlyOnceWith({
      prompt: 'realistic interior',
      refs: ['ref-1'],
      rgbCrop: crop,
      alpha,
      ring,
    });

    let adversarialRejected = 0;
    // Missing port fails closed with SourceUnavailableError.
    await expect(generativeSourcePlugin.execute(legacy, crop, alpha, ring, {})).rejects.toThrow(SourceUnavailableError);
    adversarialRejected += 1;

    // Invalid runtime kind fails closed before invoking runGenerative.
    const badSpy = vi.fn(async () => crop);
    const invalidKind = { generative: { prompt: 'test', refs: [], kind: 'unknown' as PaidPatchKind } } satisfies Source;
    await expect(generativeSourcePlugin.execute(invalidKind, crop, alpha, ring, { runGenerative: badSpy })).rejects.toThrow(TypeError);
    expect(badSpy).not.toHaveBeenCalled();
    adversarialRejected += 1;

    // LayerProgram parser admits valid kinds and rejects invalid kinds or misplaced defectKind.
    const baseProgram = {
      programId: 'prog-1',
      sourceSha256: 'a'.repeat(64),
      steerEpoch: 0,
      intent: [{ id: 'i1', say: 'Reconstruct panel', layerId: 'l1' }],
      queries: [],
      pre: [{
        id: 'l1',
        kind: 'patch',
        where: { part: 'mark' },
        source: { generative: { prompt: 'Clean plate', refs: [], kind: 'clean-plate' } },
        detail: 'none',
      }],
      reframe: null,
      post: [],
      attempts: [],
    };
    expect(parseLayerProgram(baseProgram)).not.toBeNull();
    expect(parseLayerProgram({
      ...baseProgram,
      pre: [{ ...baseProgram.pre[0]!, source: { generative: { prompt: 'Repair', refs: [], kind: 'surgical-repair', defectKind: 'broken rail' } } }],
    })).not.toBeNull();
    expect(parseLayerProgram({
      ...baseProgram,
      pre: [{ ...baseProgram.pre[0]!, source: { generative: { prompt: 'Bad', refs: [], kind: 'not-a-kind' } } }],
    })).toBeNull();
    adversarialRejected += 1;
    expect(parseLayerProgram({
      ...baseProgram,
      pre: [{ ...baseProgram.pre[0]!, source: { generative: { prompt: 'Bad', refs: [], kind: 'remove', defectKind: 'broken rail' } } }],
    })).toBeNull();
    adversarialRejected += 1;

    expect(adversarialRejected).toBe(4);
    console.info(`generativeSourcePlugin guard: reached=5 triggered=1 adversarialRejected=${adversarialRejected}`);
  });
});

it("hands a removal zone's measured shadow to the port, and no field when none was measured", async () => {
  const crop = makeCrop(8, 8), count = 64, core = new Uint8Array(count), shadow = new Uint8Array(count);
  core[9] = 255; shadow[17] = 255;
  for (const measured of [shadow, null]) {
    const source: Source = { generative: { prompt: 'Remove the red mark.', refs: [], kind: 'remove' } }, seen: GenerativeSourceRequest[] = [];
    registerPaidRemovalZone(source, Object.freeze({ roi: crop.roi, frameSize: { width: 64, height: 64 }, core, zone: new Uint8Array(count).fill(255), protect: new Uint8Array(count),
      bounds: crop.roi, haloPx: 0, ...(measured ? { shadow: measured } : {}) }));
    await generativeSourcePlugin.execute(source, crop, new Uint8Array(count).fill(255), new Uint8Array(count), { runGenerative: async req => { seen.push(req); return crop; } });
    expect(seen[0]!.softZone).toBeDefined();
    expect(seen[0]!.softZone!.shadow).toEqual(measured ?? undefined);
  }
});
