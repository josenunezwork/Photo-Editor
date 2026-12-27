import { expect, it } from 'vitest';

import { getPreset, instantiateOpPresetNodes } from '@/engine/ops/presets';
import { resolveRecordedLookPreset } from '@/lib/automation/recorded/recordedEffectRender';
import { parseEffects } from '@/lib/project/gimpshop';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import { FORMER_LOOKS } from './formerLooks';
import { lookOnLayer } from './lookOnLayer';
import { recogniseLook } from './recogniseLook';

const photo = { vignette: null, darkFraction: 0, medianLuminance: .3, safeVibrancePermille: 200, safeTintPermille: () => 50, safeTemperaturePermille: () => 300 };

it('leaves a Look put on before the Looks were set anew as it was, and still knows it', () => {
  for (const former of FORMER_LOOKS) {
    expect(getPreset(former.id)?.nodes).not.toEqual(former.nodes);
    const effects = instantiateOpPresetNodes(former, 'saved', photo, 1, true);
    const saved = createDocument({ name: 'Saved', width: 2, height: 2, layers: [{ ...createRasterLayer({ id: 'photo', name: 'Photo', width: 2, height: 2 }), effects }] });
    const reopened = parseEffects(JSON.parse(JSON.stringify(effects)));
    expect(reopened.map(({ opacity, params, type }) => ({ opacity, params, type }))).toEqual(effects.map(({ opacity, params, type }) => ({ opacity, params, type })));
    expect(recogniseLook({ ...saved, layers: [{ ...saved.layers[0]!, effects: reopened }] }, 'photo', [getPreset(former.id)!], () => photo, FORMER_LOOKS)).toBe(true);
    expect(lookOnLayer(reopened)?.preset).toBe(former);
  }
});

it('repeats a recorded step with the Look it was recorded with', () => {
  const [former] = FORMER_LOOKS, now = getPreset(former!.id)!;
  expect(resolveRecordedLookPreset(former!.id)).toBe(former);
  expect(resolveRecordedLookPreset(now.id, { preset: { name: now.label, nodes: now.nodes as never } })).toBe(now);
  expect(resolveRecordedLookPreset('sepia')).toBe(getPreset('sepia'));
});
