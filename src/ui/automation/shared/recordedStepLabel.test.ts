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
