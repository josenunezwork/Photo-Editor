// rec-bgplace: a recorded "Select Background" step finds the background on light-grey, beige and near-white studio
// backdrops with the editor's own plain-background detector. Synthetic scenes only (generated shapes, no photos).
import { describe, expect, it } from 'vitest';

import type { RecordedAutomationV1, RecordedStepV1 } from './recordedAutomationTypes';
import { recordedPlainBackdropSubjectV1, recordedRoleAtlasV1 } from './recordedBackdrop';
import { generalizeSelectionV1 } from './recordedGeneralize';
import { recordedRoleAtlasFromPixelsV1, type RecordedRoleSampleV1 } from './recordedRoleAtlas';
import { buildRecordedStepContextV1 } from './recordedStepContext';
import { recordedTryOnRenderV1 } from './useRecordedReplayDraft';

type Px = readonly [number, number, number];
const NAVY: Px = [28, 38, 88];
const W = 320, H = 240;

function scene(backdrop: Px): RecordedRoleSampleV1 {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dx = (x / W - 0.5) / 0.2, dy = (y / H - 0.52) / 0.3;
    data.set([...(dx * dx + dy * dy <= 1 ? NAVY : backdrop), 255], (y * W + x) * 4);
  }
  return { width: W, height: H, data };
}

/** A busy frame: a coarse random checkerboard of saturated colours, no plain backdrop anywhere. */
function busy(): RecordedRoleSampleV1 {
  const data = new Uint8Array(W * H * 4);
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const tiles: Px[] = [];
  for (let i = 0; i < 40 * 30; i++) tiles.push([Math.floor(rnd() * 256), Math.floor(rnd() * 256), Math.floor(rnd() * 256)]);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data.set([...tiles[Math.floor(y / 8) * 40 + Math.floor(x / 8)]!, 255], (y * W + x) * 4);
  return { width: W, height: H, data };
}

const BACKDROPS: Readonly<Record<string, Px>> = { 'light grey': [196, 196, 198], beige: [232, 218, 186], 'near-white': [247, 247, 247] };
const DOC = { width: W, height: H, layers: [{ type: 'raster', visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: W, height: H } }] };

/** "Select Background" as the editor publishes it: everything but the product, 0..1 per pixel. */
function backgroundSelection(sample: RecordedRoleSampleV1) {
  const data = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) data[i] = sample.data[i * 4] === NAVY[0] && sample.data[i * 4 + 2] === NAVY[2] ? 0 : 1;
  return { width: W, height: H, data };
}

describe('recordedRoleAtlasV1', () => {
  for (const [name, rgb] of Object.entries(BACKDROPS)) {
    it(`finds the background and the product on a ${name} backdrop`, async () => {
      const atlas = await recordedRoleAtlasV1(scene(rgb));
      expect(atlas.listParts()).toEqual(expect.arrayContaining(['whole-photo', 'subject', 'backdrop']));
      const backdrop = atlas.getMask({ part: 'backdrop' }, 'working')!;
      // A corner is background, the product's centre is not.
      expect(backdrop[5 * W + 5]).toBeGreaterThanOrEqual(128);
      expect(backdrop[Math.round(0.52 * H) * W + W / 2]).toBeLessThan(128);
    });

    it(`a Select Background step on a ${name} backdrop records "the background", never the whole canvas`, async () => {
      const sample = scene(rgb);
      const context = buildRecordedStepContextV1(DOC, backgroundSelection(sample), await recordedRoleAtlasV1(sample));
      const result = generalizeSelectionV1(context.selection, context);
      expect(result.status).toBe('decided');
      expect(result.binding).toEqual({ kind: 'role', where: { role: 'backdrop' } });
      // Neither "the same spot" spanning the whole canvas nor the whole photo is offered for the background.
      const wholeCanvas = (binding: (typeof result.candidates)[number]) => (binding.kind === 'relative-box' && binding.of === 'canvas'
        && binding.x0 <= 0.002 && binding.y0 <= 0.002 && binding.x1 >= 0.998 && binding.y1 >= 0.998)
        || (binding.kind === 'role' && JSON.stringify(binding.where) === JSON.stringify({ role: 'full-frame' }));
      expect(result.candidates.filter(wholeCanvas)).toEqual([]);
    });
  }

  it('near-white keeps the light-backdrop atlas, unchanged', async () => {
    const sample = scene(BACKDROPS['near-white']!);
    const light = recordedRoleAtlasFromPixelsV1(sample);
    const atlas = await recordedRoleAtlasV1(sample);
    expect(atlas.listParts()).toEqual(light.listParts());
    for (const part of light.listParts()) expect(atlas.getMask({ part }, 'working')).toEqual(light.getMask({ part }, 'working'));
  });

  it('a busy frame still has no background', async () => {
    expect(await recordedPlainBackdropSubjectV1(busy())).toBeNull();
    expect((await recordedRoleAtlasV1(busy())).listParts()).toEqual(['whole-photo']);
  });
});

describe('Try on and the per-photo run (recordedTryOnRenderV1) on plain backdrops', () => {
  const brightenBackground = {
    id: 's1', say: 'Brighten the background', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
    literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'backdrop' }, node: { type: 'brightness-contrast', params: { brightness: 0.3 } } },
    binding: { kind: 'role', where: { role: 'backdrop' } }, status: 'decided',
  } as unknown as RecordedStepV1;
  const automation: RecordedAutomationV1 = {
    schema: 'recorded-automation-v1', id: 'a', name: 'Whiter backdrop', createdAt: '2026-12-13T00:00:00.000Z', steer: null, constraints: [], steps: [brightenBackground],
  };
  for (const name of ['light grey', 'beige'] as const) {
    it(`finds the background on a ${name} backdrop instead of holding`, async () => {
      const { replay } = await recordedTryOnRenderV1(automation, scene(BACKDROPS[name]!));
      expect(replay.status).not.toBe('held');
    });
  }
});
