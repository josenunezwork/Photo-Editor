import { describe, expect, it } from 'vitest';
import { generalImageLayerProgramSchema, parseSource, type LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import { opSourcePlugin } from './opSource';

const scene: LayerProgramWireScene = {
  native: { width: 1000, height: 800 }, working: { width: 1000, height: 800 }, backdrop: 'plain',
  subject: { x: 150, y: 100, width: 500, height: 600 }, tilt: null, corners: [], logoReference: false, upscale: false,
  localSkills: 'qualified', localSkillSegmentation: true, parts: [],
};

interface SchemaNode {
  readonly anyOf?: readonly SchemaNode[];
  readonly enum?: readonly (string | number)[];
  readonly maximum?: number;
  readonly required?: readonly string[];
  readonly properties?: Readonly<Record<string, SchemaNode>>;
  readonly $defs?: Readonly<Record<string, SchemaNode>>;
}

/** The masked-tone params object the planner's schema admits, filled with each field's largest allowed value. */
function schemaShapedMaskedToneParams(): Record<string, unknown> {
  const schema = generalImageLayerProgramSchema({ mode: 'plan', scene, refusedRungs: [] }, false, true) as SchemaNode;
  const patch = schema.$defs?.layer?.anyOf?.find(variant => variant.properties?.kind?.enum?.[0] === 'patch');
  const variant = patch?.properties?.source?.anyOf?.find(source => source.properties?.op?.enum?.[0] === 'masked-tone');
  const params = variant?.properties?.params;
  expect(params?.required).toBeDefined();
  return Object.fromEntries(params!.required!.map(key => {
    const rule = params!.properties![key]!;
    return [key, rule.enum ? rule.enum[0] : rule.maximum];
  }));
}

describe('op:masked-tone patch source', () => {
  it('changes the masked pixels when the planner fills in exactly what the schema asks for', async () => {
    const params = schemaShapedMaskedToneParams();
    const source = parseSource({ op: 'masked-tone', params });
    expect(source).not.toBeNull();
    const width = 8, height = 8;
    const crop: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data: new Uint8Array(width * height * 4).fill(100).map((v, i) => i % 4 === 3 ? 255 : v) };
    const alpha = new Uint8Array(width * height);
    for (let i = 0; i < alpha.length / 2; i++) alpha[i] = 255; // top half masked
    const out = await opSourcePlugin.execute(source!, crop, alpha, new Uint8Array(width * height), {});
    const changed = (start: number, end: number) => {
      let count = 0;
      for (let i = start; i < end; i++) if (out.data[i * 4] !== crop.data[i * 4]) count++;
      return count;
    };
    console.info(`[masked-tone] params=${JSON.stringify(params)} inside-changed=${changed(0, 32)} outside-changed=${changed(32, 64)}`);
    expect(changed(0, 32)).toBe(32);
    expect(changed(32, 64)).toBe(0);
  });

  it('still parses a program saved with the v2 box, luma and direction', () => {
    const legacy = { left: 0, top: 0, right: 10000, bottom: 10000, targetLuma: 128, direction: 'brighter' };
    expect(parseSource({ op: 'masked-tone', params: legacy })).toEqual({ op: 'masked-tone', params: legacy });
    expect(parseSource({ op: 'masked-tone', params: { ...legacy, exposureMilliEv: 400 } })).toEqual({ op: 'masked-tone', params: { ...legacy, exposureMilliEv: 400 } });
    expect(parseSource({ op: 'masked-tone', params: { exposureMilliEv: 400 } })).toEqual({ op: 'masked-tone', params: { exposureMilliEv: 400 } });
    expect(parseSource({ op: 'masked-tone', params: {} })).toBeNull();
    expect(parseSource({ op: 'masked-tone', params: { exposureMilliEv: 400, direction: 'brighter' } })).toBeNull();
  });
});
