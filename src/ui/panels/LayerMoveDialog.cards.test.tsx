// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { DIALOG_PINNED_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';
import { LayerMoveDialog } from './LayerMoveDialog';
import { LAYER_MOVE_COPY } from './layerMoveCopy';
import { captureLayerMoveOwner } from './layerMoveWorkflow';

afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null, activeLayerId: null, selectedLayerIds: [] });
});

it('renders DialogIconTile, one-line subtitle, DialogChoiceCards for Position, vertical Destination stack, and pinned footer', () => {
  const group = { ...createGroupLayer({ height: 32, id: 'g', name: 'Group G', width: 32 }), collapsed: true };
  const child = { ...createRasterLayer({ height: 32, id: 'c', name: 'Child C', width: 32 }), parentId: 'g' };
  const base = createRasterLayer({ height: 32, id: 'a', name: 'Layer A', width: 32 });
  const moving = createRasterLayer({ height: 32, id: 'b', name: 'Layer B', width: 32 });
  // Document stores layers bottom-first; group sits below its child in storage.
  const layers = [base, group, child, moving];
  useEditorStore.setState({
    activeEditTarget: { kind: 'layer', layerId: 'b' },
    activeLayerId: 'b',
    document: { ...createDocument({ height: 32, name: 'Stack', width: 32 }), activeLayerId: 'b', layers },
    selectedLayerIds: ['b'],
  });
  const owner = captureLayerMoveOwner();
  if (!owner) throw new Error('no owner');
  render(<TooltipProvider><LayerMoveDialog onClose={() => undefined} onMove={() => undefined} owner={owner} /></TooltipProvider>);

  expect(document.querySelector('[data-dialog-icon-tile="tool"]')).toBeTruthy();
  expect(screen.getByText('Moving 1 selected layer · Layer B')).toBeTruthy();
  expect(screen.queryByText(LAYER_MOVE_COPY.description)).toBeNull();
  // Initial focus lands on the search box, never the header close button.
  expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: LAYER_MOVE_COPY.search }));

  // Position uses DialogChoiceCards: 3 button radios with SVG diagrams and zero stray radio inputs.
  const positionGroup = screen.getByRole('radiogroup', { name: LAYER_MOVE_COPY.position });
  expect(positionGroup.querySelectorAll('input[type="radio"]').length).toBe(0);
  for (const name of [LAYER_MOVE_COPY.above, LAYER_MOVE_COPY.below, LAYER_MOVE_COPY.inside]) {
    const card = within(positionGroup).getByRole('radio', { name });
    expect(card.tagName).toBe('BUTTON');
    expect(card.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
  }
  const aboveCard = within(positionGroup).getByRole('radio', { name: LAYER_MOVE_COPY.above });
  const belowCard = within(positionGroup).getByRole('radio', { name: LAYER_MOVE_COPY.below });
  expect(aboveCard.getAttribute('aria-checked')).toBe('true');
  fireEvent.keyDown(aboveCard, { key: 'ArrowRight' });
  expect(belowCard.getAttribute('aria-checked')).toBe('true');

  // Destination renders as a vertical flex-col stack in top-down tree order, including collapsed children.
  const destinations = screen.getByRole('radiogroup', { name: LAYER_MOVE_COPY.destinations });
  expect(destinations.className).toContain('flex-col');
  const destinationRadios = within(destinations).getAllByRole('radio') as HTMLInputElement[];
  expect(destinationRadios.map((radio) => radio.getAttribute('aria-label'))).toEqual([
    '1. Layer B',
    '2. Group G',
    '2. Group G → 1. Child C',
    '3. Layer A',
  ]);
  for (const radio of destinationRadios) {
    const wrapper = radio.closest('div');
    expect(wrapper?.className).toContain('w-full');
    expect(wrapper?.className).toContain('!flex');
  }

  // Pinned footer holds Cancel and Move.
  const moveButton = screen.getByRole('button', { name: LAYER_MOVE_COPY.submit });
  expect(moveButton.parentElement?.className).toContain(DIALOG_PINNED_FOOTER_CLASS);
});
