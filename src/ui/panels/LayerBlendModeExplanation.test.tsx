// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { BLEND_MODES } from '@/engine/blendModes';
import { createRasterLayer } from '@/model/Layer';
import { LayerBlendModeExplanation } from './LayerBlendModeExplanation';
import { LAYER_BLEND_MODE_WORKFLOW_COPY as COPY } from './layerBlendModeWorkflowCopy';

afterEach(cleanup);
it('explains every clipped-to-backdrop mode, including legacy modes, without changing the layer', () => {
  for (const mode of BLEND_MODES.filter((entry) => entry.compositeAtop)) {
    const layer = createRasterLayer({ name: 'Photo', width: 10, height: 10, blendMode: mode.id });
    const snapshot = JSON.stringify(layer);
    render(<LayerBlendModeExplanation layer={layer} />);
    expect(screen.getByRole('note').textContent).toBe(COPY.backdrop(mode.label));
    expect(JSON.stringify(layer)).toBe(snapshot);
    cleanup();
  }
});
it('does not claim backdrop clipping for Normal, other non-clipping modes, or an absent layer', () => {
  for (const mode of BLEND_MODES.filter((entry) => !entry.compositeAtop && !['erase', 'split', 'color-erase'].includes(entry.id))) {
    render(<LayerBlendModeExplanation layer={createRasterLayer({ name: 'Photo', width: 10, height: 10, blendMode: mode.id })} />);
    expect(screen.queryByRole('note')).toBeNull();
    cleanup();
  }
  render(<LayerBlendModeExplanation layer={null} />);
  expect(screen.queryByRole('note')).toBeNull();
});

it('also explains structural erasing modes whose shader bypasses compositeAtop', () => {
  for (const id of ['erase', 'split', 'color-erase'] as const) {
    const mode = BLEND_MODES.find((entry) => entry.id === id)!;
    expect(mode.compositeAtop).toBe(false);
    render(<LayerBlendModeExplanation layer={createRasterLayer({ name: 'Photo', width: 10, height: 10, blendMode: id })} />);
    expect(screen.getByRole('note').textContent).toBe(COPY.removesBackdrop(mode.label));
    cleanup();
  }
});

it('does not explain a blend control that is unavailable on adjustment layers', () => {
  const layer = createRasterLayer({ name: 'Adjustment', width: 10, height: 10, blendMode: 'multiply' });
  render(<LayerBlendModeExplanation layer={{ ...layer, type: 'adjustment' }} />);
  expect(screen.queryByRole('note')).toBeNull();
});
