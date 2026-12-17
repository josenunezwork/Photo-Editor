// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { VectorGeometrySnapshot, VectorGeometryVisit } from '@/ui/layout/useVectorAnchorGeometryWorkflow';
import { VECTOR_ANCHOR_GEOMETRY_COPY as COPY } from '@/ui/layout/vectorAnchorGeometryCopy';
import { VectorAnchorGeometryDialog } from './VectorAnchorGeometryDialog';

afterEach(cleanup);

function mount(busy: boolean) {
  const visit = { token: 'v', retired: false, busy } as unknown as VectorGeometryVisit;
  const source = {
    name: 'Path', ref: { shapeIndex: 0, subpathIndex: 0, anchorIndex: 0 },
    anchor: { x: 1, y: 2 }, hIn: { x: 0, y: 0 }, hOut: { x: 3, y: 3 },
  } as unknown as VectorGeometrySnapshot;
  render(<VectorAnchorGeometryDialog visit={visit} source={source} message="" present={() => true} close={vi.fn()} apply={() => null} />);
}

it('marks the target cards disabled while the visit is busy', () => {
  mount(true);
  for (const name of [COPY.anchor, COPY.incoming, COPY.outgoing]) {
    expect(screen.getByRole('radio', { name }).closest('label')?.hasAttribute('data-disabled')).toBe(true);
  }
});

it('leaves the target cards enabled when the visit is idle', () => {
  mount(false);
  expect(screen.getByRole('radio', { name: COPY.anchor }).closest('label')?.hasAttribute('data-disabled')).toBe(false);
});
