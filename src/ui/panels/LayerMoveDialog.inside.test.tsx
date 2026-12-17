// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { LayerMoveDialog } from './LayerMoveDialog';
import { LAYER_MOVE_COPY } from './layerMoveCopy';
import { captureLayerMoveOwner } from './layerMoveWorkflow';

/** `topFirst` is the order the dialog lists; the document stores layers bottom-first. */
function openDialog(topFirst: readonly Layer[], movingId: string) {
  const layers = [...topFirst].reverse();
  const document = { ...createDocument({ height: 32, name: 'Stack', width: 32 }), activeLayerId: movingId, layers };
  useEditorStore.setState({
    activeEditTarget: { kind: 'layer', layerId: movingId },
    activeLayerId: movingId,
    document,
    selectedLayerIds: [movingId],
  });
  const owner = captureLayerMoveOwner();
  if (!owner) throw new Error('no owner');
  const onMove = vi.fn();
  render(<TooltipProvider><LayerMoveDialog onClose={() => undefined} onMove={onMove} owner={owner} /></TooltipProvider>);
  return onMove;
}

const raster = (id: string, name: string) => createRasterLayer({ height: 32, id, name, width: 32 });
const insideRadio = () => screen.getByRole('radio', { name: LAYER_MOVE_COPY.inside }) as HTMLButtonElement;
const destination = (name: string) => screen.getAllByRole('radio').find((radio) => radio.getAttribute('aria-label')?.endsWith(name)) as HTMLInputElement;

afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null, activeLayerId: null, selectedLayerIds: [] });
});

it('choosing Inside Group moves the selection to the first group and Move is allowed', () => {
  const onMove = openDialog([raster('a', 'Layer A'), createGroupLayer({ height: 32, id: 'g', name: 'Group G', width: 32 }), raster('b', 'Layer B')], 'b');
  expect(destination('Layer A').checked).toBe(true);

  fireEvent.click(insideRadio());

  expect(insideRadio().getAttribute('aria-checked')).toBe('true');
  expect(destination('Group G').checked).toBe(true);
  expect(screen.queryByText(LAYER_MOVE_COPY.groupRequired, { selector: '[role="status"]' })).toBeNull();
  const move = screen.getByRole('button', { name: LAYER_MOVE_COPY.submit });
  expect(move.hasAttribute('disabled') || move.getAttribute('aria-disabled') === 'true').toBe(false);
  fireEvent.click(move);
  expect(onMove).toHaveBeenCalledWith('g', 'inside');
});

it('a stack with no group keeps Inside Group focusable, refuses it and says why', () => {
  openDialog([raster('a', 'Layer A'), raster('c', 'Layer C'), raster('b', 'Layer B')], 'b');
  const inside = insideRadio();
  expect(inside.disabled).toBe(false);
  expect(inside.getAttribute('aria-disabled')).toBe('true');

  fireEvent.click(inside);

  expect(insideRadio().getAttribute('aria-checked')).toBe('false');
  expect(screen.getByRole('radio', { name: LAYER_MOVE_COPY.above }).getAttribute('aria-checked')).toBe('true');
  const describedBy = insideRadio().getAttribute('aria-describedby');
  expect(describedBy).toBeTruthy();
  expect(document.getElementById(describedBy ?? '')?.textContent).toBe(LAYER_MOVE_COPY.noGroup);
});

it('a chosen destination hidden by the search says so instead of asking for a destination', () => {
  const onMove = openDialog([raster('a', 'Layer A'), raster('c', 'Layer C'), raster('b', 'Layer B')], 'b');
  fireEvent.click(destination('Layer C'));

  fireEvent.change(screen.getByRole('searchbox', { name: LAYER_MOVE_COPY.search }), { target: { value: 'Layer A' } });

  expect(screen.getAllByRole('status').some((node) => node.textContent === LAYER_MOVE_COPY.hiddenBySearch)).toBe(true);
  expect(screen.getAllByRole('status').some((node) => node.textContent === LAYER_MOVE_COPY.chooseDestination)).toBe(false);
  const move = screen.getByRole('button', { name: LAYER_MOVE_COPY.submit });
  expect(move.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(move);
  expect(onMove).not.toHaveBeenCalled();
});
