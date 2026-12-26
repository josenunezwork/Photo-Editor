import { describe, expect, it } from 'vitest';

import { blendIfRangeReference } from '@/engine/blendReference';
import { evaluateNormalizedCurve, normalizedPoints } from '@/engine/ops/curveMath';
import { linearToSrgb, srgbToLinear } from '@/lib/color/color';
import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import { buildAddLightPlan, createInitialLamp, lightsInGroup } from '@/lib/light/addLightPlan';
import { analyzePhotoForLight, computeLampMasks, computeLampMasksAsync, LightFieldCancelledError } from '@/lib/light/lightField';
import { LIT_TONES, lightEffects } from '@/lib/light/lightTones';
import { limitedUnzipSync } from '@/lib/platform/archiveLimits';
import { assembleGimpshopProject, createGimpshopArchive, readGimpshopManifest } from '@/lib/project/gimpshop';
import { MANIFEST_PATH } from '@/lib/project/projectArchiveLayout';
import { addedLightEditRefusalReason, findAddedLightGroup, lightToEdit } from '@/lib/shell/addLightState';
import { parseAddedLight, type AddedLightLamp } from '@/model/AddedLight';
import type { CurveMap } from '@/model/AdjustmentNode';
import { createBlankDocument, type Document } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';

const W = 32, H = 24;
const lamp = (more: Partial<AddedLightLamp> = {}): AddedLightLamp => ({ id: 'light', x: 0.25, y: 0.5, strength: 50, size: 45, warmth: 10, softness: 60, ...more });

function lit(document: Document, lamps: readonly AddedLightLamp[], existingGroupId?: string) {
  const alpha8ByLampId = new Map(lamps.map(({ id }) => [id, new Uint8Array(W * H).fill(120)]));
  return buildAddLightPlan({ document, lamps, alpha8ByLampId, maskWidth: W, maskHeight: H, existingGroupId });
}

const change = (document: Document, id: string, patch: Partial<Layer>): Document => (
  { ...document, layers: document.layers.map((layer) => (layer.id === id ? { ...layer, ...patch } : layer)) }
);

/** A gray photo tone, 0 to 1, right under several lights: what the light's layers make of it, one after the other. */
function toneUnder(lamps: readonly AddedLightLamp[], tone: number): number[] {
  return lamps.reduce((below, light) => {
    const curves = lightEffects(light)[1]!.params.curves as CurveMap;
    const { blackFull, blackFade, whiteFade, whiteFull } = LIT_TONES.underlying;
    const gray = 0.2126 * below[0]! + 0.7152 * below[1]! + 0.0722 * below[2]!;
    const share = blendIfRangeReference([blackFull / 255, blackFade / 255, whiteFade / 255, whiteFull / 255], gray);
    return (['red', 'green', 'blue'] as const).map((channel, index) => {
      const over = evaluateNormalizedCurve(normalizedPoints(curves[channel]), below[index]!);
      return linearToSrgb(srgbToLinear(below[index]!) * (1 - share) + srgbToLinear(over) * share);
    });
  }, [tone, tone, tone]);
}

function photo(width: number, height: number, tone: (x: number, y: number) => number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let i = 0; i < width * height; i += 1) rgba.fill(tone(i % width, Math.floor(i / width)) * 255, i * 4, i * 4 + 3);
  return rgba;
}

describe('Add Light', () => {
  it('keeps black black, burns nothing out where three lights meet, and keeps darker things darker', () => {
    for (const warmth of [-100, 0, 100]) {
      const lamps = [1, 2, 3].map((n) => lamp({ id: `light-${n}`, strength: 100, warmth }));
      const tones = Array.from({ length: 256 }, (_, tone) => toneUnder(lamps, tone / 255));
      expect(tones[0]).toEqual([0, 0, 0]);
      expect(tones[60]![1]).toBeGreaterThan(90 / 255);
      expect(Math.max(...tones[250]!)).toBeLessThan(1);
      const gray = tones.map(([r, g, b]) => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!);
      gray.slice(1).forEach((tone, index) => { expect(tone).toBeGreaterThan(gray[index]! - 0.002); });
    }
    expect(lightEffects(lamp({ strength: 0 }))).toEqual([]);
  });

  it('gives the sides that face a light more of it, and a flat wall the same whatever its tone', async () => {
    const size = 160;
    const ball = photo(size, size, (x, y) => 0.25 + 0.5 * Math.sqrt(Math.max(0, 1 - ((x - 80) / 48) ** 2 - ((y - 80) / 48) ** 2)));
    const maskOf = (rgba: Uint8ClampedArray) => computeLampMasks({
      analysis: analyzePhotoForLight(rgba, size, size), lamps: [lamp({ x: 0.5 })], targetWidth: size, targetHeight: size,
    }).alpha8ByLampId.get('light')!;
    const wall = maskOf(photo(size, size, () => 0.2));
    expect(maskOf(photo(size, size, () => 0.9))).toEqual(wall);
    // The light is in the middle of the ball, so its sides turn away from the light and get less than the wall does.
    const side = 80 * size + 108;
    expect(maskOf(ball)[side]!).toBeLessThan(wall[side]! - 4);

    const input = { analysis: analyzePhotoForLight(ball, size, size), lamps: [lamp()], targetWidth: size, targetHeight: size, yieldSlice: () => Promise.resolve() };
    expect((await computeLampMasksAsync(input)).alpha8ByLampId).toEqual(computeLampMasks(input).alpha8ByLampId);
    await expect(computeLampMasksAsync({ ...input, isCancelled: () => true })).rejects.toBeInstanceOf(LightFieldCancelledError);
  });

  it('opens a saved project with its lights, and an older one without any', async () => {
    const plain = createGroupLayer({ id: 'plain', name: 'Plain', width: W, height: H });
    const { after, groupId } = lit({ ...createBlankDocument(W, H, 'Lights'), layers: [plain] }, [lamp(), lamp({ id: 'second', x: 0.7, warmth: -25 })]);
    const pixels = { width: W, height: H, data: new Uint8Array(W * H * 4).fill(255) };
    const archive = await createGimpshopArchive({
      document: after, viewport: { zoom: 1, panX: 0, panY: 0 }, readLayerPixels: () => pixels, readMaskPixels: () => pixels,
      encodePixels: async () => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    });
    const files = limitedUnzipSync(archive, 'test');
    const { document } = await assembleGimpshopProject(readGimpshopManifest(files[MANIFEST_PATH]), files);
    const saved = (id: string) => document.layers.find((layer) => layer.id === id)?.addedLight;
    expect(saved(groupId)).toEqual(after.layers.find((layer) => layer.id === groupId)?.addedLight);
    expect(saved(groupId)?.lamps).toHaveLength(2);
    expect(saved('plain')).toBeUndefined();
    expect(parseAddedLight({ version: 99, lamps: [lamp()] })).toBeUndefined();
  });

  it('changes only the lights when it is opened again, and keeps what a person did in the group', () => {
    const first = lit(createBlankDocument(W, H, 'Lights'), [lamp(), lamp({ id: 'second' })]);
    const [kept, deleted] = first.masks.map(({ layerId }) => layerId);
    const box = { width: W, height: H, parentId: first.groupId };
    const mine = createAdjustmentLayer({ ...box, id: 'my-look', name: 'Curves', effects: lightEffects(lamp()) });
    const notes = createRasterLayer({ ...box, id: 'my-notes', name: 'Notes' });
    const hidden = change({ ...first.after, layers: [...first.after.layers.filter(({ id }) => id !== deleted), mine, notes] }, first.groupId, { visible: false });
    const faded = change(hidden, kept!, { opacity: 0.4, effects: [...hidden.layers.find(({ id }) => id === kept)!.effects, ...mine.effects.slice(1)] });

    const lamps = lightsInGroup(faded, faded.layers.find(({ id }) => id === first.groupId)!);
    expect(lamps).toEqual([lamp()]);
    const { after, groupId, masks } = lit(faded, [{ ...lamps[0]!, x: 0.6 }], first.groupId);
    expect(after.activeLayerId).toBe(faded.activeLayerId);
    const inside = after.layers.filter(({ parentId }) => parentId === groupId);
    expect(inside.map(({ id }) => id)).toEqual([masks[0]!.layerId, 'my-look', 'my-notes']);
    expect(inside[0]).toMatchObject({ opacity: 0.4, name: 'Light', effects: [{ type: 'vibrance' }, { type: 'curves' }, { type: 'curves' }] });
    expect(after.layers.find(({ id }) => id === first.groupId)).toMatchObject({ visible: true, addedLight: { lamps: [lamp({ x: 0.6 })] } });
  });

  it('opens the light right over the photo again, unless it cannot be changed', () => {
    const { after, groupId, masks } = lit(createBlankDocument(W, H, 'Lights'), [lamp()]);
    const group = after.layers.find(({ id }) => id === groupId)!;
    expect(findAddedLightGroup(after, masks[0]!.layerId)).toBe(group);
    expect(lightToEdit(after)).toBe(group);
    const pasted = createRasterLayer({ id: 'pasted', name: 'Pasted', width: W, height: H });
    expect(lightToEdit({ ...after, layers: [...after.layers, pasted] })).toBeNull();

    const lockedChild = change(after, masks[0]!.layerId, { locked: true });
    expect(addedLightEditRefusalReason(lockedChild, group)).toContain('locked');
    expect(lightToEdit(lockedChild)).toBeNull();
    const outer = createGroupLayer({ id: 'outer', name: 'Outer', width: W, height: H, visible: false });
    const inside = change({ ...after, layers: [outer, ...after.layers] }, groupId, { parentId: 'outer' });
    expect(addedLightEditRefusalReason(inside, inside.layers.find(({ id }) => id === groupId)!)).toContain('Outer');
  });

  it('keeps every light over the same thing, and as wide, through a crop and a turn', () => {
    const { after, groupId } = lit(createBlankDocument(400, 200, 'Lights'), [createInitialLamp({ x: 0.5, y: 0.5 }, 'light')]);
    const lightAfter = (operation: Parameters<typeof planDocumentGeometry>[1]) => {
      const plan = planDocumentGeometry(after, operation);
      if (plan.kind !== 'planned') throw new Error('Expected a plan.');
      const [group, own] = plan.after.layers.filter(({ addedLight }) => addedLight);
      expect([group!.id, own!.addedLight]).toEqual([groupId, group!.addedLight]);
      return group!.addedLight!.lamps[0]!;
    };
    expect(lightAfter({ kind: 'rotate-90-cw' })).toMatchObject({ x: 0.5, y: 0.5, size: 45 });
    const cut = lightAfter({ kind: 'crop', x: 100, y: 50, width: 200, height: 100 });
    expect(cut).toMatchObject({ x: 0.5, y: 0.5 });
    expect(cut.size).toBeGreaterThan(80);
    expect(lightAfter({ kind: 'crop', x: 150, y: 0, width: 250, height: 200 }).x).toBeCloseTo(0.2, 3);
  });
});
