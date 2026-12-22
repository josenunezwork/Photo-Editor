// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { selectionModeToggleItems } from '@/lib/shell/toolStatus';
import type { ShapeSelectionSource, ShapeSelectionVisit } from '@/ui/layout/useShapeSelectionWorkflow';

import { ShapeSelectionDialog } from './ShapeSelectionDialog';

afterEach(cleanup);

describe('ShapeSelectionDialog mode radios', () => {
  it('uses the tool bar labels for every combine mode, without its key hints', () => {
    const visit = { token: 'v', retired: false, consumed: false, busy: false } as unknown as ShapeSelectionVisit;
    const source: ShapeSelectionSource = {
      name: 'a', width: 100, height: 80, fromBounds: false,
      draft: { shape: 'rectangle', mode: 'replace', x: '0', y: '0', w: '10', h: '10', feather: '0' },
    };
    render(<ShapeSelectionDialog visit={visit} source={source} message="" present={() => true} close={vi.fn()} apply={vi.fn()} />);
    const items = selectionModeToggleItems();
    expect(items.map(item => item.label)).toContain('New');
    for (const item of items) {
      const radio = screen.getByRole('radio', { name: item.label }) as HTMLInputElement;
      expect(radio.value).toBe(item.value);
      expect(radio.closest('label')?.hasAttribute('title')).toBe(false);
    }
    expect(screen.queryByRole('radio', { name: 'Replace' })).toBeNull();
  });
});

describe('ShapeSelectionDialog wording', () => {
  it('names itself after its button, states the photo once, and does not echo the fields back', () => {
    const visit = { token: 'v', retired: false, consumed: false, busy: false } as unknown as ShapeSelectionVisit;
    const draft = { shape: 'ellipse', mode: 'add', x: '7', y: '9', w: '10', h: '10', feather: '0' } as const;
    render(<ShapeSelectionDialog visit={visit} source={{ name: 'photo', width: 100, height: 80, fromBounds: true, draft }} message=""
      present={() => true} close={vi.fn()} apply={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Exact Size Selection', description: 'photo · 100 × 80 px' });
    expect(dialog.textContent).toContain('Filled in from your current selection.');
    expect(dialog.textContent).not.toContain('Your selection');
    expect(dialog.textContent).not.toContain('X 7');
  });
});

describe('ShapeSelectionDialog Enter and Apply', () => {
  const invalid = 'Enter numbers inside the image, at least 1 px wide and high, with feather 0–256 px.';
  const mount = (w = '10') => {
    const visit = { token: 'v', retired: false, consumed: false, busy: false } as unknown as ShapeSelectionVisit;
    const source: ShapeSelectionSource = {
      name: 'a', width: 100, height: 80, fromBounds: false,
      draft: { shape: 'rectangle', mode: 'replace', x: '0', y: '0', w, h: '10', feather: '0' },
    };
    const apply = vi.fn(() => { (visit as { consumed: boolean }).consumed = true; });
    const view = render(<ShapeSelectionDialog visit={visit} source={source} message="" present={() => true} close={vi.fn()} apply={apply} />);
    const rerender = () => view.rerender(<ShapeSelectionDialog visit={visit} source={source} message="" present={() => true} close={vi.fn()} apply={apply} />);
    return { apply, rerender, x: screen.getByRole('textbox', { name: 'X position (px)' }) as HTMLInputElement };
  };

  it('applies the typed draft once on Enter and refuses a second Enter after the visit is consumed', () => {
    const { apply, rerender, x } = mount();
    fireEvent.change(x, { target: { value: '5' } });
    fireEvent.keyDown(x, { key: 'Enter' });
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledWith({ shape: 'rectangle', mode: 'replace', x: '5', y: '0', w: '10', h: '10', feather: '0' });
    rerender();
    fireEvent.keyDown(x, { key: 'Enter' });
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('ignores a repeating Enter', () => {
    const { apply, x } = mount();
    fireEvent.keyDown(x, { key: 'Enter', repeat: true });
    expect(apply).not.toHaveBeenCalled();
  });

  it('refuses Enter on invalid numbers and says why on an aria-disabled Apply', () => {
    const { apply, x } = mount('0');
    fireEvent.keyDown(x, { key: 'Enter' });
    expect(apply).not.toHaveBeenCalled();
    const button = screen.getByRole('button', { name: 'Apply' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.hasAttribute('disabled')).toBe(false);
    expect(button.getAttribute('title')).toBe(invalid);
    const describedBy = button.getAttribute('aria-describedby');
    expect(describedBy && document.getElementById(describedBy)?.textContent).toBe(invalid);
    expect(screen.getAllByText(invalid)).toHaveLength(1);
    fireEvent.click(button);
    expect(apply).not.toHaveBeenCalled();
  });

  it('hides the invalid sentence and the units line while the numbers are valid', () => {
    mount();
    expect(screen.queryByText(invalid)).toBeNull();
    expect(screen.queryByText('Position in the image · px')).toBeNull();
    const button = screen.getByRole('button', { name: 'Apply' });
    expect(button.getAttribute('aria-disabled')).toBeNull();
    expect(button.getAttribute('aria-describedby')).toBeNull();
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
