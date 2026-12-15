// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { MaskReuseReview } from '@/ui/panels/useMaskReuseWorkflow';
import { TooltipProvider } from '@/ui/primitives';
import { MASK_REUSE_COPY as COPY } from './maskReuseCopy';
import { MaskReuseWorkspace } from './MaskReuseWorkspace';

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
afterEach(cleanup);

function setup(phase: MaskReuseReview['phase']) {
  const source = createRasterLayer({ height: 8, id: 'src', name: 'Source', width: 8 });
  source.hasMask = true;
  const other = createRasterLayer({ height: 8, id: 'dst', name: 'Target', width: 8 });
  const document = createDocument({ activeLayerId: source.id, height: 8, layers: [other, source], name: 'Synthetic', width: 8 });
  const review: MaskReuseReview = {
    destinationPath: null, documentName: 'Synthetic', message: null, phase, sourceEnabled: true,
    sourceId: source.id, sourceName: 'Source', sourcePath: 'Source (1)', visit: {},
  };
  const handlers = { onAddMask: vi.fn(), onClose: vi.fn(), onMakeSelection: vi.fn() };
  render(<TooltipProvider><MaskReuseWorkspace {...handlers} bindContent={vi.fn()} readDocument={() => document} review={review} /></TooltipProvider>);
  return handlers;
}

describe('MaskReuseWorkspace', () => {
  it('offers one filled primary, Make Selection, and a quiet Cancel in the source step', () => {
    const { onClose, onMakeSelection } = setup('source');
    const make = screen.getByRole('button', { name: COPY.make });
    expect(make.className).toContain('bg-action');
    const cancel = screen.getByRole('button', { name: COPY.cancel });
    expect(cancel.className).not.toContain('bg-action');
    expect(cancel.className).not.toContain('border-control');
    expect(screen.getByLabelText(COPY.consequences)).toBeTruthy();
    expect(screen.getAllByText(/Source \(1\)/).length).toBeGreaterThan(0);
    fireEvent.click(make);
    expect(onMakeSelection).toHaveBeenCalledTimes(1);
    fireEvent.click(cancel);
    expect(onClose).toHaveBeenCalledWith();
  });

  it('focuses the safe Cancel button first', () => {
    setup('source');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.cancel }));
  });

  it('keeps Add Mask to Layer disabled until an available destination is chosen', () => {
    const { onAddMask } = setup('destination');
    const add = screen.getByRole<HTMLButtonElement>('button', { name: COPY.add });
    expect(add.disabled).toBe(true);
    expect(screen.queryByRole('button', { name: COPY.make })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Target (2)' }));
    expect(add.disabled).toBe(false);
    fireEvent.click(add);
    expect(onAddMask).toHaveBeenCalledWith('dst', 'Target (2)');
  });

  it('makes Return to Layers the primary on completion', () => {
    const { onClose } = setup('complete');
    fireEvent.click(screen.getByRole('button', { name: COPY.return }));
    expect(onClose).toHaveBeenCalledWith(true);
    expect(screen.getByRole('button', { name: COPY.close })).toBeTruthy();
  });
});
