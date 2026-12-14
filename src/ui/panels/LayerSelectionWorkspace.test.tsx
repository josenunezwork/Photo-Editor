// @vitest-environment jsdom
//
// The selected-layers review: an icon Remove per member whose reason for being unavailable reaches keyboard users,
// and the organize explanation shown once, in its tooltip.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { LayerSelectionWorkspace } from './LayerSelectionWorkspace';
import { LAYER_SELECTION_WORKSPACE_COPY as COPY } from './layerSelectionWorkspaceCopy';

afterEach(cleanup);

function documentOf(count: number): Document {
  const layers = Array.from({ length: count }, (_, index) => createRasterLayer({
    id: 'review-' + index.toString(), name: 'Review ' + index.toString(), width: 20, height: 20,
  }));
  return createDocument({ activeLayerId: layers[0]!.id, id: 'document-review', layers, name: 'Review', width: 20, height: 20 });
}

function Harness({ filterActive }: { filterActive: boolean }) {
  const document = useEditorStore((state) => state.document);
  const documentReplacementEpoch = useEditorStore((state) => state.documentReplacementEpoch);
  const selectedLayerIds = useEditorStore((state) => state.selectedLayerIds);
  const activeLayerId = useEditorStore((state) => state.activeLayerId);
  const activeEditTarget = useEditorStore((state) => state.activeEditTarget);
  if (!document) return null;
  const ids = new Set(document.layers.map((layer) => layer.id));
  return (
    <LayerSelectionWorkspace
      clearFilters={() => undefined}
      context={{ activeEditTarget, activeLayerId, document, documentReplacementEpoch, selectedLayerIds }}
      displayedLayerIds={ids}
      filterActive={filterActive}
      filterKey="key"
      matchingLayerIds={ids}
      setLayerSelection={(next, active) => useEditorStore.getState().setLayerSelection(next, active)}
      showMatches={false}
    />
  );
}

function renderReview(filterActive = false): Document {
  const document = documentOf(3);
  useEditorStore.getState().setDocument(document);
  useEditorStore.getState().setLayerSelection([document.layers[0]!.id, document.layers[1]!.id], document.layers[1]!.id);
  render(<TooltipProvider><Harness filterActive={filterActive} /></TooltipProvider>);
  fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + COPY.review, 'u') }));
  return document;
}

describe('LayerSelectionWorkspace review', () => {
  it('gives each member an icon Remove button named for its layer', () => {
    renderReview();
    const list = screen.getByRole('list', { name: COPY.list });
    const remove = within(list).getByRole('button', { name: /Review 0/u });
    expect(remove.tagName).toBe('BUTTON');
    expect(remove.textContent?.trim()).toBe('');
    expect(remove.querySelector('svg')).not.toBeNull();
    expect(remove.getAttribute('aria-disabled')).not.toBe('true');
  });

  it('keeps the last member Remove focusable and explains why in a tooltip', async () => {
    const document = renderReview();
    act(() => useEditorStore.getState().setLayerSelection([document.layers[1]!.id], document.layers[1]!.id));
    const list = screen.getByRole('list', { name: COPY.list });
    const remove = within(list).getByRole('button', { name: /Review 1/u });
    expect(remove.getAttribute('aria-disabled')).toBe('true');
    expect(remove.hasAttribute('disabled')).toBe(false);
    expect(remove.hasAttribute('title')).toBe(false);
    act(() => remove.focus());
    expect(globalThis.document.activeElement).toBe(remove);
    expect((await screen.findByRole('tooltip')).textContent).toBe('Keep at least one layer selected');
  });

  it('shows the organize explanation once, in its tooltip only', async () => {
    renderReview(true);
    const section = screen.getByRole('region', { name: COPY.review });
    expect(section.textContent).not.toContain(COPY.organizeScope);
    const organize = within(section).getByRole('button', { name: COPY.organize });
    act(() => organize.focus());
    expect((await screen.findByRole('tooltip')).textContent).toBe(COPY.organizeScope);
    expect(section.textContent).not.toContain(COPY.organizeScope);
  });

  it('opens with the short edit-target line and sentence-case labels', () => {
    renderReview(true);
    expect(screen.getByText('Edits go to layer pixels.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear filters to organize' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Review selected layers · 2 layers' })).toBeTruthy();
    expect([COPY.select, COPY.add]).toEqual(['Select matches', 'Add matches']);
  });
});
