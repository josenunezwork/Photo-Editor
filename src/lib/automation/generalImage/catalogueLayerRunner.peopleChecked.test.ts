import { describe, expect, it } from 'vitest';
import { createFallbackCataloguePorts, runRoleProgramPhoto } from './catalogueLayerRunner';
import type { RoleProgram } from './roleProgramTypes';

const template: RoleProgram = {
  schema: 'layer-program-role-template-v1', templateId: 'reduce-exposure', name: 'Reduce Exposure',
  description: 'Darken the subject by 0.25 EV.', execution: 'device-local', parameters: [],
  pre: [{ id: 'tone', kind: 'adjust', intent: 'Darken by 0.25 EV.', where: { role: 'subject' },
    node: { type: 'exposure', params: { exposure: -0.25, blackLevel: 0 } } }],
  reframe: null, post: [], policies: { personProtection: 'fail-closed', browserFallback: 'degrade' },
};
const width = 48, height = 40;
const source = { width, height, data: new Uint8Array(width * height * 4).fill(255) };
const subjectMask = new Uint8Array(width * height);
for (let y = 8; y < 32; y++) for (let x = 10; x < 38; x++) { subjectMask[y * width + x] = 255; source.data.set([90, 86, 98, 255], (y * width + x) * 4); }
/** Ports whose device atlas reports `share` of the frame as body-outline (person) matte. */
function portsWithAtlasPerson(share: number) {
  const base = createFallbackCataloguePorts();
  const build = base.buildAtlas.bind(base);
  const ports = { ...base, buildAtlas: async (...args: Parameters<typeof build>) => {
    const atlas = await build(...args);
    const getMask = atlas.getMask.bind(atlas);
    return Object.assign(atlas, { getMask: (ref: Parameters<typeof getMask>[0], grid: Parameters<typeof getMask>[1], roi?: Parameters<typeof getMask>[2]) => {
      if (!('part' in ref) || ref.part !== 'person') return getMask(ref, grid, roi);
      const size = grid === 'working' ? atlas.workingSize : atlas.nativeSize;
      const mask = new Uint8Array(size.width * size.height);
      mask.fill(255, 0, Math.round(mask.length * share));
      return mask;
    } });
  } };
  return ports;
}
const run = (share: number, peopleChecked?: 'clear') => runRoleProgramPhoto({
  photoId: 'p', source, subjectMask, template, strictProjectMethod: true, ports: portsWithAtlasPerson(share), ...(peopleChecked ? { peopleChecked } : {}),
});

describe('strict project run person decision from the device atlas', () => {
  it('does not treat a small body-outline speck as a person once the face check is clear', async () => {
    expect((await run(0.1, 'clear')).measurement.personDetected).toBe(false);
  });
  it('holds a large body-outline share even when the face check is clear', async () => {
    expect((await run(0.5, 'clear')).measurement.personDetected).toBe(true);
  });
  it('keeps any person pixel decisive when no face check ran', async () => {
    expect((await run(0.1)).measurement.personDetected).toBe(true);
  });
});
