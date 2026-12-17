import { describe, expect, it } from 'vitest';
import { parseGeneralImageLayerProgramContext } from './layerProgramContract';

const scene = {
  native: { width: 2600, height: 1950 }, working: { width: 1024, height: 768 }, backdrop: 'plain',
  subject: null, tilt: null, corners: [], logoReference: false, upscale: false, inpaintDonorAvailable: true,
  parts: [{ pick: 1, id: 'whole-photo', kind: 'backdrop', label: 'Whole photo', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true }],
};
const context = (extra: object) => ({ mode: 'plan', scene: { ...scene, ...extra }, refusedRungs: [] });

describe('the wire scene carries a measured compressionArtefacts flag', () => {
  it('keeps compressionArtefacts: true through the parser', () => {
    const parsed = parseGeneralImageLayerProgramContext(context({ compressionArtefacts: true }));
    expect(parsed).not.toBeNull();
    expect(parsed!.scene.compressionArtefacts).toBe(true);
    expect(Object.isFrozen(parsed!.scene)).toBe(true);
  });

  it.each([false, 'yes', 1, null])('refuses compressionArtefacts: %j', value => {
    expect(parseGeneralImageLayerProgramContext(context({ compressionArtefacts: value }))).toBeNull();
  });

  it('parses a scene without the key to the same JSON as before the flag existed', () => {
    const parsed = parseGeneralImageLayerProgramContext(context({}));
    expect(parsed).not.toBeNull();
    expect(parsed!.scene).not.toHaveProperty('compressionArtefacts');
    // The JSON a scene without the key parsed to on main (1c05760653), byte for byte.
    expect(JSON.stringify(parsed)).toBe('{"mode":"plan","scene":{"native":{"width":2600,"height":1950},"working":{"width":1024,"height":768},"backdrop":"plain","subject":null,"tilt":null,"corners":[],"logoReference":false,"upscale":false,"inpaintDonorAvailable":true,"parts":[{"pick":1,"id":"whole-photo","kind":"backdrop","label":"Whole photo","box":{"left":0,"top":0,"right":10000,"bottom":10000},"reliable":true}]},"refusedRungs":[]}');
  });
});
