import { describe, expect, it } from 'vitest';

import { getPreset, instantiateOpPresetNodes, OP_PRESETS, opPresetInstanceKey, type LookPhotoAdaptation, type OpPreset } from '@/engine/ops/presets';
import { createAdjustmentNode } from '@/engine/ops/registry';
import { createGimpshopArchive, parseGimpshopProject } from '@/lib/project/gimpshop';
import { lookPhotoAdaptation } from '@/lib/shell/lookPhotoAdaptation';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createDocument, remapImportedDocumentIds, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import { FORMER_LOOKS } from './formerLooks';
import { lookOnLayer } from './lookOnLayer';
import { recogniseLook } from './recogniseLook';

const SIZE = { width: 64, height: 64 };

type PixelSample = Readonly<{ width: number; height: number; data: Uint8Array }>;

function makeSample(fill: (x: number, y: number) => [number, number, number]): PixelSample {
  const data = new Uint8Array(SIZE.width * SIZE.height * 4);
  for (let y = 0; y < SIZE.height; y += 1) {
    for (let x = 0; x < SIZE.width; x += 1) {
      const [r, g, b] = fill(x, y);
      const i = (y * SIZE.width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return { ...SIZE, data };
}

const SAMPLES: ReadonlyArray<readonly [string, PixelSample]> = [
  ['varied', makeSample((x, y) => [Math.round((x / 63) * 220 + 20), Math.round((y / 63) * 180 + 40), Math.round(((63 - x) / 63) * 200 + 30)])],
  ['very dark', makeSample((x, y) => [6 + (x % 4), 5 + (y % 4), 8 + ((x + y) % 4)])],
  ['very bright', makeSample((x, y) => [242 + (x % 8), 240 + (y % 8), 238 + ((x + y) % 8)])],
  ['gray', makeSample(() => [128, 128, 128])],
  ['saturated subject', makeSample((x, y) => (x > 16 && x < 48 && y > 16 && y < 48 ? [250, 28, 18] : [244, 244, 244]))],
];

async function roundTrip(document: Document, sample: PixelSample): Promise<{ document: Document; pixels: PixelSample }> {
  const archive = await createGimpshopArchive({
    document,
    viewport: { zoom: 1, panX: 0, panY: 0 },
    readLayerPixels: () => sample,
    readMaskPixels: () => null,
    encodePixels: async (each) => new Uint8Array(each.data),
  });
  const parsed = await parseGimpshopProject(new File([archive as Uint8Array<ArrayBuffer>], 'look.gimpshop'));
  const remapped = remapImportedDocumentIds(parsed.document).document;
  const asset = parsed.manifest.layers[0]?.rasterAsset;
  const raw = asset ? parsed.files[asset] : undefined;
  const pixels: PixelSample = raw ? { ...SIZE, data: new Uint8Array(raw) } : sample;
  return { document: remapped, pixels };
}

const ALL_LOOKS: ReadonlyArray<{ preset: OpPreset; former: boolean }> = [
  ...OP_PRESETS.map((preset) => ({ preset, former: false })),
  ...FORMER_LOOKS.map((preset) => ({ preset, former: true })),
];

function docWithEffects(effects: AdjustmentNode[]): Document {
  return createDocument({
    id: 'doc',
    name: 'LookTest',
    ...SIZE,
    layers: [{ ...createRasterLayer({ id: 'photo', name: 'Photo', ...SIZE }), effects }],
    activeLayerId: 'photo',
  });
}

describe('recogniseLook after project save and reopen', () => {
  for (const [name, sample] of SAMPLES) {
    it(`recognises every current and former Look on a ${name} photo and confuses none with another`, async () => {
      const photo: LookPhotoAdaptation | null = lookPhotoAdaptation(sample);
      const failures: string[] = [];
      const confusions: string[] = [];

      for (const { preset, former } of ALL_LOOKS) {
        const key = opPresetInstanceKey('doc', 1, 'photo', preset.id);
        const effects = instantiateOpPresetNodes(preset, key, photo, 1, former || undefined);
        const { document: reopened, pixels } = await roundTrip(docWithEffects(effects), sample);
        const layerId = reopened.layers[0]!.id;
        const reopenedPhoto = lookPhotoAdaptation(pixels);

        for (const other of ALL_LOOKS) {
          if (other.preset === preset) continue;
          const wrong = recogniseLook(
            reopened,
            layerId,
            other.former ? [] : [other.preset],
            () => reopenedPhoto,
            other.former ? [other.preset] : [],
          );
          if (wrong) {
            confusions.push(`${former ? 'former:' : 'current:'}${preset.id} mistaken for ${other.former ? 'former:' : 'current:'}${other.preset.id}`);
          }
        }

        const found = recogniseLook(reopened, layerId, OP_PRESETS, () => reopenedPhoto, FORMER_LOOKS);
        const seen = lookOnLayer(reopened.layers[0]!.effects);
        if (!found || seen?.preset !== preset) {
          failures.push(`${former ? 'former:' : 'current:'}${preset.id} (found=${String(found)}, seen=${seen?.preset.id ?? 'null'})`);
        }
      }

      expect(confusions).toEqual([]);
      expect(failures).toEqual([]);
    });
  }

  it('recognises unadapted Looks without confusing any pair and preserves the measured clean photo', async () => {
    const sample = SAMPLES[4]![1];
    const measured = lookPhotoAdaptation(sample);
    expect(measured?.vignette).not.toBeNull();
    const failures: string[] = [];
    const confusions: string[] = [];

    for (const { preset, former } of ALL_LOOKS) {
      const key = opPresetInstanceKey('doc', 1, 'photo', preset.id);
      const effects = instantiateOpPresetNodes(preset, key, null, 1, former || undefined);
      const { document: reopened } = await roundTrip(docWithEffects(effects), sample);
      const layerId = reopened.layers[0]!.id;

      for (const other of ALL_LOOKS) {
        if (other.preset === preset) continue;
        const wrong = recogniseLook(
          reopened,
          layerId,
          other.former ? [] : [other.preset],
          () => measured,
          other.former ? [other.preset] : [],
        );
        if (wrong) {
          confusions.push(`${former ? 'former:' : 'current:'}${preset.id} mistaken for ${other.former ? 'former:' : 'current:'}${other.preset.id}`);
        }
      }

      const found = recogniseLook(reopened, layerId, OP_PRESETS, () => measured, FORMER_LOOKS);
      const seen = lookOnLayer(reopened.layers[0]!.effects);
      if (!found || seen?.preset !== preset || seen.photo !== measured) {
        failures.push(`${former ? 'former:' : 'current:'}${preset.id} (found=${String(found)}, seen=${seen?.preset.id ?? 'null'}, keptPhoto=${String(seen?.photo === measured)})`);
      }
    }

    expect(confusions).toEqual([]);
    expect(failures).toEqual([]);
  });

  it('tolerates omitted nested defaults, explicit undefined, curve/gradient ids, and permille drift without matching hand edits', async () => {
    const sample = SAMPLES[4]![1];
    const photo = lookPhotoAdaptation(sample)!;
    expect(photo.vignette).not.toBeNull();
    const warmSunset = getPreset('warm-sunset')!;
    const crossProcess = getPreset('cross-process')!;

    for (const preset of [warmSunset, crossProcess]) {
      const effects = instantiateOpPresetNodes(preset, opPresetInstanceKey('doc', 1, 'photo', preset.id), photo, 1);
      // Strip top-level defaults and omitted identity curve channels (alpha), rewrite curve point ids,
      // and include an explicit undefined param alongside 1-permille drift.
      const perturbed: AdjustmentNode[] = effects.map((node) => {
        const defaults = createAdjustmentNode(node.type).params;
        const nextParams: Record<string, AdjustmentNode['params'][string]> = {};
        for (const [k, v] of Object.entries(node.params)) {
          if (JSON.stringify(v) === JSON.stringify(defaults[k])) continue;
          if (k === 'curves' && typeof v === 'object' && v !== null && !Array.isArray(v)) {
            const nextCurves: Record<string, unknown> = {};
            for (const [ch, pts] of Object.entries(v)) {
              nextCurves[ch] = Array.isArray(pts)
                ? pts.map((pt: { x: number; y: number }, i: number) => ({ x: pt.x, y: pt.y + (i === 1 ? 1e-4 : 0), id: `reopened-${ch}-${String(i)}` }))
                : pts;
            }
            nextParams[k] = nextCurves as AdjustmentNode['params'][string];
          } else if (typeof v === 'number') {
            nextParams[k] = v + 1e-4;
          } else {
            nextParams[k] = v;
          }
        }
        return { ...node, params: nextParams };
      });
      const { document: reopened } = await roundTrip(docWithEffects(perturbed), sample);
      // Also verify an omitted nested default channel (alpha) and an explicit undefined property do not break matching.
      reopened.layers[0]!.effects = reopened.layers[0]!.effects.map((node) => {
        if (node.type === 'curves' && typeof node.params.curves === 'object' && node.params.curves !== null && !Array.isArray(node.params.curves)) {
          const { alpha: _alpha, ...withoutAlpha } = node.params.curves as Record<string, unknown>;
          return { ...node, params: { ...node.params, curves: withoutAlpha as AdjustmentNode['params'][string] } };
        }
        if (node.type === 'color-balance') {
          return { ...node, params: { ...node.params, preserveLuminosity: undefined as unknown as boolean } };
        }
        return node;
      });
      const layerId = reopened.layers[0]!.id;
      // Simulate a 1-permille shift in subject vignette placement on reopen.
      const driftedPhoto: LookPhotoAdaptation = {
        ...photo,
        vignette: photo.vignette ? { ...photo.vignette, centerX: photo.vignette.centerX + 0.001 } : null,
      };
      expect(recogniseLook(reopened, layerId, OP_PRESETS, () => driftedPhoto, FORMER_LOOKS)).toBe(true);
      expect(lookOnLayer(reopened.layers[0]!.effects)?.preset).toBe(preset);
    }

    // Migrated legacy gradient-map preset whose stop ids are rewritten on parseEffects still matches.
    const legacyGradientPreset: OpPreset = {
      id: 'legacy-duotone',
      label: 'Legacy Duotone',
      nodes: [
        { type: 'gradient-map', params: { shadow: '#1b1420', highlight: '#f2d9b8' } },
        { type: 'vibrance', params: { vibrance: 0.12 } },
      ],
    };
    const legacyEffects: AdjustmentNode[] = [
      { id: 'legacy-gm-1', type: 'gradient-map', enabled: true, opacity: 1, params: { shadow: '#1b1420', highlight: '#f2d9b8' } },
      { id: 'legacy-vib-2', type: 'vibrance', enabled: true, opacity: 1, params: { vibrance: 0.12, saturation: 0 } },
    ];
    const { document: reopenedLegacy } = await roundTrip(docWithEffects(legacyEffects), sample);
    expect(recogniseLook(reopenedLegacy, reopenedLegacy.layers[0]!.id, [legacyGradientPreset], () => photo)).toBe(true);
    expect(lookOnLayer(reopenedLegacy.layers[0]!.effects)?.preset).toBe(legacyGradientPreset);

    // A hand-edited parameter outside tolerance is not recognised as the Look.
    const handEdited = instantiateOpPresetNodes(crossProcess, opPresetInstanceKey('doc', 1, 'photo', crossProcess.id), photo, 1)
      .map((node) => (node.type === 'vibrance' ? { ...node, params: { ...node.params, vibrance: Number(node.params.vibrance) + 0.05 } } : node));
    const { document: reopenedEdited } = await roundTrip(docWithEffects(handEdited), sample);
    expect(recogniseLook(reopenedEdited, reopenedEdited.layers[0]!.id, OP_PRESETS, () => photo, FORMER_LOOKS)).toBe(false);
  });
});
