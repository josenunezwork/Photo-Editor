import { describe, expect, it } from 'vitest';

import { instantiateOpPresetNodes, OP_PRESETS } from '@/engine/ops/presets';

import { lookPhotoAdaptation } from './lookPhotoAdaptation';
import { loadLookPhotoAdaptation, measureLookPhoto } from './lookPhotoAdaptationLoader';

function productOnWhite() {
  const width = 100, height = 80, data = new Uint8Array(width * height * 4).fill(255);
  for (let y = 20; y < 60; y++) for (let x = 10; x < 30; x++) data.set([45, 70, 90, 255], (y * width + x) * 4);
  return { width, height, data };
}

describe('look photo adaptation', () => {
  it('adapts built-in look placement and contrast to the sampled photograph without changing custom looks', () => {
    const adaptation = lookPhotoAdaptation(productOnWhite());
    const preset = OP_PRESETS.find(entry => entry.id === 'dramatic')!;
    const adapted = instantiateOpPresetNodes(preset, 'photo', adaptation);
    expect(adapted.find(node => node.type === 'vignette')?.params).toMatchObject({ centerX: .2, centerY: .5, radiusX: .3, radiusY: .75 });
    expect(adapted[0]?.type).toBe('curves');
    expect(instantiateOpPresetNodes({ ...preset, id: 'custom' }, 'custom', adaptation)[0]?.type).toBe('brightness-contrast');
    const custom = { id: 'custom-clarity', label: 'Custom clarity', nodes: [{ type: 'clarity' as const, params: { amount: .6 }, opacity: .8 }] };
    expect(instantiateOpPresetNodes(custom, 'custom', adaptation)[0]?.opacity).toBe(.8);
    expect(instantiateOpPresetNodes(custom, 'custom')[0]?.opacity).toBe(.8);
  });

  it('measures nothing and does not read the canvas until the analysis has loaded, then measures synchronously', async () => {
    let captures = 0;
    const capture = () => { captures += 1; return productOnWhite(); };
    expect(measureLookPhoto(capture)).toBeNull();
    expect(captures).toBe(0);
    await loadLookPhotoAdaptation();
    expect(measureLookPhoto(capture)?.vignette).toEqual({ centerX: .2, centerY: .5, radiusX: .3, radiusY: .75 });
    expect(captures).toBe(1);
    expect(measureLookPhoto(() => null)).toBeNull();
  });
});
