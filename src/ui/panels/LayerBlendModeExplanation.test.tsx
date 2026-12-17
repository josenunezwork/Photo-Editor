// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { BLEND_MODES } from '@/engine/blendModes';
import { createRasterLayer } from '@/model/Layer';
import { TooltipProvider } from '@/ui/primitives';
import { LayerBlendModeExplanation } from './LayerBlendModeExplanation';
import { LAYER_BLEND_MODE_WORKFLOW_COPY as COPY } from './layerBlendModeWorkflowCopy';

afterEach(cleanup);
it('explains every clipped-to-backdrop mode, including legacy modes, without changing the layer', () => {
  for (const mode of BLEND_MODES.filter((entry) => entry.compositeAtop)) {
    const layer = createRasterLayer({ name: 'Photo', width: 10, height: 10, blendMode: mode.id });
    const snapshot = JSON.stringify(layer);
    render(<TooltipProvider><LayerBlendModeExplanation layer={layer} /></TooltipProvider>);
    expect(screen.getByRole('note').textContent).toContain(COPY.backdropSummary);
    expect(screen.getByRole('button', { name: COPY.backdrop(mode.label) })).toBeTruthy();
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
    render(<TooltipProvider><LayerBlendModeExplanation layer={createRasterLayer({ name: 'Photo', width: 10, height: 10, blendMode: id })} /></TooltipProvider>);
    expect(screen.getByRole('note').textContent).toContain(COPY.removesBackdropSummary);
    expect(screen.getByRole('button', { name: COPY.removesBackdrop(mode.label) })).toBeTruthy();
    cleanup();
  }
});

it('does not explain a blend control that is unavailable on adjustment layers', () => {
  const layer = createRasterLayer({ name: 'Adjustment', width: 10, height: 10, blendMode: 'multiply' });
  render(<LayerBlendModeExplanation layer={{ ...layer, type: 'adjustment' }} />);
  expect(screen.queryByRole('note')).toBeNull();
});

it('opens the full guidance from its compact button without expanding the panel', () => {
  const layer = createRasterLayer({ name: 'Photo', width: 10, height: 10, blendMode: 'soft-light' });
  render(<TooltipProvider><LayerBlendModeExplanation layer={layer} /></TooltipProvider>);
  const button = screen.getByRole('button', { name: COPY.backdrop('Soft Light') });
  fireEvent.focus(button);
  expect(screen.getByRole('tooltip').textContent).toBe(COPY.backdrop('Soft Light'));
  fireEvent.click(button);
  expect(screen.getByRole('tooltip').textContent).toBe(COPY.backdrop('Soft Light'));
  expect(screen.getByRole('note').textContent).not.toContain(COPY.backdrop('Soft Light'));
  fireEvent.keyDown(button, { key: 'Escape' });
  expect(screen.queryByRole('tooltip')).toBeNull();
});

it('draws a lucide icon, not the text glyph', () => {
  const layer = createRasterLayer({ name: 'Photo', width: 10, height: 10, blendMode: 'soft-light' });
  render(<TooltipProvider><LayerBlendModeExplanation layer={layer} /></TooltipProvider>);
  const button = screen.getByRole('button', { name: COPY.backdrop('Soft Light') });
  expect(button.querySelector('svg')).not.toBeNull();
  expect(button.textContent).not.toContain('ⓘ');
});
