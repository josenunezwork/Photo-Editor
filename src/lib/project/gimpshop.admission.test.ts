import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import {
  OP_DEFINITIONS, createAdjustmentNode, defaultCurveMap, defaultGradientRamp, defaultLevelsMap,
} from '@/engine/ops/registry';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { floorShadowParams, readFloorShadow } from '@/lib/selection/floorShadowMap';
import { parseEffects, parseGimpshopProject, projectEffectAdmissionCopy } from './gimpshop';

/** Real manifest bytes enter the production ZIP reader; no parser or decoder seam. */
function projectWithEffects(effects: unknown[], replaceJson?: (json: string) => string): File {
  const json = JSON.stringify({
    format: 'gimpshop-web', version: 1, savedAt: '2026-09-10T00:00:00.000Z',
    document: { id: 'doc', name: 'Admission', width: 1, height: 1, dpi: 72, guides: [], revision: 1 },
    viewport: { zoom: 1, panX: 0, panY: 0 },
    layers: [{ id: 'layer', name: 'Group', type: 'group', size: { w: 1, h: 1 }, offset: { x: 0, y: 0 }, effects }],
  });
  const archive = zipSync({ 'manifest.json': strToU8(replaceJson ? replaceJson(json) : json) });
  return { size: archive.byteLength, arrayBuffer: async () => archive.slice().buffer } as File;
}

const malformedParams: Array<[string, string, unknown]> = [
  ['null params', 'levels', null],
  ['array params', 'levels', []],
  ['primitive params', 'levels', true],
  ['null channel', 'levels', { levels: { ...defaultLevelsMap(), value: null } }],
  ['empty channel', 'levels', { levels: { ...defaultLevelsMap(), red: {} } }],
  ['wrong boolean', 'levels', { levels: { ...defaultLevelsMap(), alpha: { ...defaultLevelsMap().alpha, clampOutput: 'false' } } }],
  ['wrong numeric primitive', 'levels', { levels: { ...defaultLevelsMap(), green: { ...defaultLevelsMap().green, gamma: '1' } } }],
  ['scalar in place of levels', 'levels', { levels: 1 }],
  ['null curve point', 'curves', { curves: { ...defaultCurveMap(), blue: [null, { x: 1, y: 1 }] } }],
  ['gradient color array', 'gradient-map', { gradient: { stops: [{ ...defaultGradientRamp().stops[0], color: ['#112233'] }, defaultGradientRamp().stops[1]] } }],
  ['mixed numeric array', 'hue-saturation', { hue: [0, 0, 0, false, 0, 0, 0] }],
  ['short numeric array', 'color-balance', { cyanRed: [0, 0] }],
  ['scalar in place of array', 'hue-saturation', { hue: 0 }],
  ['wrong scalar', 'exposure', { exposure: true }],
  ['wrong checkbox', 'color-balance', { preserveLuminosity: 'false' }],
  ['wrong choice', 'levels', { space: 1 }],
  ['wrong color', 'color-fill', { color: 1 }],
  ['arbitrary legacy record', 'levels', { extra: { unsupported: true } }],
  ['invalid migrated ramp', 'gradient-map', { shadow: 'bad-color', highlight: '#ffffff' }],
];

describe('native project adjustment admission', () => {
  it('rejects unknown operations with the project refusal before rendering', async () => {
    await expect(parseGimpshopProject(projectWithEffects([{ id: 'effect', type: 'future-operation', params: {} }])))
      .rejects.toThrow(projectEffectAdmissionCopy.unsupportedOperation);
  });

  it.each(malformedParams)('rejects %s with the project parameter refusal', async (_label, type, params) => {
    await expect(parseGimpshopProject(projectWithEffects([{ id: 'effect', type, params }])))
      .rejects.toThrow(projectEffectAdmissionCopy.malformedParams);
  });

  it.each(['1e400', '-1e400'])('rejects non-finite JSON number %s in a levels channel', async (number) => {
    const levels = { ...defaultLevelsMap(), value: { ...defaultLevelsMap().value, gamma: 'OVERFLOW' } };
    const file = projectWithEffects([{ id: 'effect', type: 'levels', params: { levels } }],
      (json) => json.replace('"OVERFLOW"', number));
    await expect(parseGimpshopProject(file)).rejects.toThrow(projectEffectAdmissionCopy.malformedParams);
  });

  it('rejects non-finite legacy numeric fields and arrays before typed node construction', () => {
    for (const value of [NaN, Infinity, -Infinity, [0, NaN], [Infinity]]) {
      expect(() => parseEffects([{ id: 'effect', type: 'levels', params: { legacy: value } }]))
        .toThrow(projectEffectAdmissionCopy.malformedParams);
    }
  });

  it('loads every current operation including nested maps and hidden seeds', async () => {
    const nodes = OP_DEFINITIONS.map((definition) => createAdjustmentNode(definition.type));
    const project = await parseGimpshopProject(projectWithEffects(nodes));
    expect(project.document.layers[0]!.effects).toEqual(nodes.map((node) => node.type === '3d-lut'
      ? { ...node, enabled: false, disabledReason: 'missing-lut-asset' } : node));
  });

  it('reopens a background fill with the map of its floor shadow exactly as saved', async () => {
    const shadow = Uint8Array.from({ length: 64 * 48 }, (_, i) => i % 64 > 20 && i % 64 < 50 && i > 64 * 30 ? i % 200 : 0);
    const node: AdjustmentNode = { id: 'fill', type: 'color-fill', enabled: true, opacity: 1, params: { color: '#ffffff', opacity: 1, subjectSafeMask: true, ...floorShadowParams(64, 48, shadow) } };
    const project = await parseGimpshopProject(projectWithEffects([node]));
    expect(project.document.layers[0]!.effects).toEqual([node]);
    expect(readFloorShadow(project.document.layers[0]!.effects[0]!.params)).not.toBeNull();
  });

  it('preserves legacy defaults, scalar fields, gradient migration and dynamic LUT strings', () => {
    const [levels, gradient, lut] = parseEffects([
      { id: 'levels', type: 'levels', params: { gamma: 1.2 } },
      { id: 'gradient', type: 'gradient-map', params: { shadow: '#112233', highlight: '#ddeeff', mix: 0.4 }, opacity: 0.5 },
      { id: 'lut', type: '3d-lut', params: { assetId: 'local-asset', digest: 'local-digest' } },
    ]);
    expect(levels).toMatchObject({ params: { gamma: 1.2 }, enabled: true, opacity: 1 });
    expect(gradient?.opacity).toBe(0.2);
    expect(gradient?.params.gradient).toMatchObject({ stops: [{ color: '#112233' }, { color: '#ddeeff' }] });
    expect(lut?.params).toEqual({ assetId: 'local-asset', digest: 'local-digest' });
    expect(parseEffects([{ id: 'missing', type: 'levels' }])[0]?.params).toEqual({});
  });
});
