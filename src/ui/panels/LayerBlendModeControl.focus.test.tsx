// @vitest-environment jsdom
//
// Tab to Blend mode, then move onto an adjustment layer (Alt+]): the control turns
// unavailable and used to replace its trigger, dropping focus to the page.
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { LayerBlendModeControl } from './LayerBlendModeControl';

afterEach(cleanup);

it('keeps focus on the blend mode trigger when the active layer becomes an adjustment layer', () => {
  const document = createBlankDocument(32, 32, 'Focus');
  const raster = createRasterLayer({ id: 'raster', name: 'Raster', width: 32, height: 32 });
  const adjustment = createAdjustmentLayer({ id: 'adjustment', name: 'Levels', width: 32, height: 32, effects: [] });
  document.layers = [raster, adjustment];
  const view = (active: typeof raster) => (
    <CanvasActionsProvider>
      <TooltipProvider>
        <LayerBlendModeControl activeLayer={active} document={document} filterKey="all" selectedLayerIds={[active.id]} />
      </TooltipProvider>
    </CanvasActionsProvider>
  );
  const { rerender } = render(view(raster));
  const trigger = screen.getByRole('combobox');
  expect(trigger.getAttribute('aria-disabled')).toBeNull();
  trigger.focus();
  expect(window.document.activeElement).toBe(trigger);

  act(() => { rerender(view(adjustment)); });

  expect(screen.getByRole('combobox')).toBe(trigger);
  expect(trigger.getAttribute('aria-disabled')).toBe('true');
  expect(window.document.activeElement).toBe(trigger);
  expect(window.document.activeElement).not.toBe(window.document.body);
});
