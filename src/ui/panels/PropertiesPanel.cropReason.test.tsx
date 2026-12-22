// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { DEFAULT_INSPECTOR_DISCLOSURE_PREFS, persistInspectorDisclosurePrefs } from '@/lib/shell/panelDockView';
import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { PropertiesPanel } from './PropertiesPanel';

function showLayer(overrides: Partial<Layer>): void {
  const layer = { ...createRasterLayer({ id: 'crop', name: 'Crop', width: 80, height: 60, offset: { x: -10, y: 0 } }), ...overrides };
  useEditorStore.getState().setDocument(createDocument({ name: 'Crop', width: 100, height: 80, layers: [layer], activeLayerId: layer.id }));
  render(<CanvasActionsProvider><TooltipProvider><PropertiesPanel /></TooltipProvider></CanvasActionsProvider>);
}

beforeEach(() => {
  persistInspectorDisclosurePrefs({ ...DEFAULT_INSPECTOR_DISCLOSURE_PREFS, position: true });
});
afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
});

const cropButton = () => screen.getByRole('button', { name: 'Crop layer to canvas' });

it('refuses to crop a rotated layer from the inspector and says why', async () => {
  showLayer({ rotation: 0.5 });
  expect(cropButton().getAttribute('aria-disabled')).toBe('true');
  fireEvent.focus(cropButton());
  expect((await screen.findByRole('tooltip')).textContent).toBe("Rotated layers can't be cropped; reset the rotation first");
});

it('still crops an unrotated layer that overhangs the canvas', () => {
  showLayer({});
  expect(cropButton().getAttribute('aria-disabled')).toBeNull();
});
