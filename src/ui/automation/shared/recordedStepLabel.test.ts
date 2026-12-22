import { expect, it } from 'vitest';

import { recordedStepLabel } from './recordedStepLabel';

it('names steps saved from History the way the editor names them', () => {
  expect(recordedStepLabel({ type: 'minted-adjustment-add', op: 'brightness-contrast', scope: 'document' })).toBe('Brightness-Contrast');
  expect(recordedStepLabel({ type: 'minted-effect-add', op: 'gaussian-blur', scope: 'layer' })).toBe('Gaussian Blur');
  expect(recordedStepLabel({ type: 'minted-layer-property', visible: true, opacityBps: 4_200, blendMode: 'multiply' }))
    .toBe('Show layer · Layer opacity 42% · Layer blend mode multiply');
});

it('leaves every other step in its existing words', () => {
  expect(recordedStepLabel({ type: 'fit-to-window' })).toBe('Fit document to window');
});

it('names a look, a layer style and a text by what the person sees, not by its id', () => {
  expect(recordedStepLabel({ type: 'apply-look-preset', presetId: 'teal-orange' })).toBe('Look: Teal & Orange');
  expect(recordedStepLabel({ type: 'apply-look-preset', presetId: 'gone' })).toBe('Look: gone');
  expect(recordedStepLabel({ type: 'apply-layer-style-preset', presetId: 'sticker' })).toBe('Layer style: Sticker');
  expect(recordedStepLabel({ type: 'add-text-layer', text: { content: 'New Arrival' } })).toBe('Text: New Arrival');
});
