// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { VectorGeometrySnapshot, VectorGeometryVisit } from '@/ui/layout/useVectorAnchorGeometryWorkflow';

import { VECTOR_ANCHOR_GEOMETRY_COPY as COPY } from '@/ui/layout/vectorAnchorGeometryCopy';
import { VectorAnchorGeometryDialog } from './VectorAnchorGeometryDialog';

afterEach(cleanup);

const invalid = 'Enter a number from −1,000,000 to 1,000,000 px.';
const source = {
  name: 'Path', ref: { shapeIndex: 0, subpathIndex: 0, anchorIndex: 0 }, anchor: { x: 4, y: 6 }, hIn: null, hOut: null,
} as unknown as VectorGeometrySnapshot;

function mount(busy = false) {
  const visit = { token: 'v', retired: false, busy } as unknown as VectorGeometryVisit;
  const apply = vi.fn(() => null);
  render(<VectorAnchorGeometryDialog visit={visit} source={source} message="" present={() => true} close={vi.fn()} apply={apply} />);
  return { apply, x: screen.getByRole('textbox', { name: 'X position (px)' }) as HTMLInputElement };
}

describe('VectorAnchorGeometryDialog Enter and Apply', () => {
  it('applies the typed position on Enter', () => {
    const { apply, x } = mount();
    fireEvent.change(x, { target: { value: '12.5' } });
    fireEvent.keyDown(x, { key: 'Enter' });
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledWith(expect.objectContaining({ kind: 'anchor', x: '12.5', y: '6' }));
    fireEvent.keyDown(x, { key: 'Enter', repeat: true });
    expect(apply).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(invalid)).toBeNull();
    expect(screen.queryByText('Position on the layer · px')).toBeNull();
  });

  it('refuses Enter while busy', () => {
    const { apply, x } = mount(true);
    fireEvent.keyDown(x, { key: 'Enter' });
    expect(apply).not.toHaveBeenCalled();
  });

  it('refuses Enter on an invalid number and says why on an aria-disabled Apply', () => {
    const { apply, x } = mount();
    fireEvent.change(x, { target: { value: 'abc' } });
    fireEvent.keyDown(x, { key: 'Enter' });
    expect(apply).not.toHaveBeenCalled();
    const button = screen.getByRole('button', { name: 'Apply' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.getAttribute('title')).toBe(invalid);
    const describedBy = button.getAttribute('aria-describedby');
    expect(describedBy && document.getElementById(describedBy)?.textContent).toBe(invalid);
    fireEvent.click(button);
    expect(apply).not.toHaveBeenCalled();
  });

  it('reads Reset at the left, then Done, then the filled Apply last, in Tab order too', () => {
    mount();
    const footer = screen.getByRole('dialog').querySelector('.bg-dialog-footer')!;
    expect([...footer.querySelectorAll('button')].map(button => button.textContent)).toEqual([COPY.reset, COPY.done, COPY.apply]);
    expect(footer.querySelector('button')!.classList.contains('mr-auto')).toBe(true);
  });

  it('pins the footer outside the scrolling body on the elevated animated surface', () => {
    mount();
    const dialog = screen.getByRole('dialog');
    expect(dialog.className).toContain('bg-elevated');
    expect(dialog.className).toContain('outline-none');
    expect(dialog.className).toContain('data-[state=open]:animate-dialog-in');
    expect(dialog.className).not.toContain('overflow-y-auto');
    const footer = dialog.querySelector('.bg-dialog-footer');
    expect(footer).not.toBeNull();
    expect(footer?.closest('.overflow-y-auto')).toBeNull();
  });
});
