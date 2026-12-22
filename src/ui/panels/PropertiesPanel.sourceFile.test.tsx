// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { DEFAULT_INSPECTOR_DISCLOSURE_PREFS, persistInspectorDisclosurePrefs } from '@/lib/shell/panelDockView';
import { createDocument } from '@/model/Document';
import { createRasterLayer, type RasterSourceProvenance } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { PropertiesPanel } from './PropertiesPanel';

const provenance: RasterSourceProvenance = {
  version: 1,
  importMode: 'open',
  original: { name: 'shot.png', type: 'image/png', byteSize: 2048, lastModified: null, fingerprint: null },
  capabilities: { pixelStorage: 'embedded', originalFileBytes: 'not-retained', linkedFile: 'not-linked', refresh: 'reimport-required' },
};

function show(withFile: boolean): void {
  const layer = createRasterLayer({ id: 'src', name: 'Src', width: 20, height: 10, ...(withFile ? { sourceProvenance: provenance } : {}) });
  useEditorStore.getState().setDocument(createDocument({ name: 'Src', width: 20, height: 10, layers: [layer], activeLayerId: layer.id }));
  persistInspectorDisclosurePrefs({ ...DEFAULT_INSPECTOR_DISCLOSURE_PREFS, 'source-provenance': true });
  render(<CanvasActionsProvider><TooltipProvider><PropertiesPanel /></TooltipProvider></CanvasActionsProvider>);
}

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
});

it('says once that a layer was not opened from a file', () => {
  show(false);
  expect(screen.getByText('Not from a file')).toBeTruthy();
  expect(screen.getByText('This layer was not opened from a file.')).toBeTruthy();
  expect(screen.queryByText('No file details')).toBeNull();
  expect(screen.queryByText('No original-file metadata')).toBeNull();
});

it('drops the Embedded pixels chip and explains the saved picture in plain words', () => {
  show(true);
  const group = screen.getByRole('group', { name: 'Raster source provenance' });
  expect(group.textContent).not.toContain('Embedded pixels');
  expect(group.textContent).toContain('The picture is saved inside this document. To pick up changes to the file, open it again.');
  expect(group.textContent).toContain('shot.png');
});
