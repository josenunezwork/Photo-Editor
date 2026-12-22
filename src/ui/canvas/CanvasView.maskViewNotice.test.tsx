// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useMaskViewStore } from '@/lib/layer/maskViewStore';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { MaskViewNotice } from './overlay/MaskViewNotice';

beforeEach(() => {
  useMaskViewStore.getState().clear();
});

afterEach(() => {
  cleanup();
  useMaskViewStore.getState().clear();
});

describe('MaskViewNotice', () => {
  it('shows the active mask view mode with the layer name and clears mask view when Exit is clicked', () => {
    const layer = createRasterLayer({ id: 'cutout', name: 'Product cutout', width: 16, height: 16 });
    layer.hasMask = true;
    const document = createDocument({ name: 'Catalog', width: 16, height: 16, layers: [layer], activeLayerId: layer.id });

    const { container } = render(<MaskViewNotice document={document} />);
    expect(container.querySelector('[data-mask-view-hud]')).toBeNull();

    act(() => {
      useMaskViewStore.getState().toggle(document.id, layer.id, 'alone');
    });
    const aloneHud = container.querySelector('[data-mask-view-hud="alone"]');
    expect(aloneHud).not.toBeNull();
    expect(aloneHud?.textContent).toContain('Mask alone · Product cutout');

    expect(screen.getByText('Black is hidden')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Show Overlay' }));
    const overlayHud = container.querySelector('[data-mask-view-hud="overlay"]');
    expect(overlayHud).not.toBeNull();
    expect(overlayHud?.textContent).toContain('Mask overlay · Product cutout');
    expect(screen.getByText('Red is hidden')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Green' }));
    expect(screen.getByText('Green is hidden')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Green' }).getAttribute('aria-pressed')).toBe('true');
    expect(window.localStorage.getItem('gimpshop:maskTint:v1')).toBe('green');
    fireEvent.click(screen.getByRole('button', { name: 'Red' }));

    fireEvent.click(screen.getByRole('button', { name: 'Exit' }));
    expect(useMaskViewStore.getState().mode).toBeNull();
    expect(container.querySelector('[data-mask-view-hud]')).toBeNull();
  });

  it('stays hidden for another document or when the referenced layer has no mask', () => {
    const unmasked = createRasterLayer({ id: 'base', name: 'Background', width: 16, height: 16 });
    const document = createDocument({ name: 'Catalog', width: 16, height: 16, layers: [unmasked], activeLayerId: unmasked.id });

    useMaskViewStore.getState().toggle('other-doc', unmasked.id, 'alone');
    const { container } = render(<MaskViewNotice document={document} />);
    expect(container.querySelector('[data-mask-view-hud]')).toBeNull();

    act(() => {
      useMaskViewStore.getState().toggle(document.id, unmasked.id, 'alone');
    });
    expect(container.querySelector('[data-mask-view-hud]')).toBeNull();
  });

  it('ends the view when its mask is deleted, so a mask added later does not reopen in it', () => {
    const masked = { ...createRasterLayer({ id: 'base', name: 'Background', width: 16, height: 16 }), hasMask: true };
    const document = createDocument({ name: 'Catalog', width: 16, height: 16, layers: [masked], activeLayerId: masked.id });
    useMaskViewStore.getState().toggle(document.id, masked.id, 'alone');
    const { container, rerender } = render(<MaskViewNotice document={document} />);
    rerender(<MaskViewNotice document={{ ...document, layers: [{ ...masked, hasMask: false }] }} />);
    expect(useMaskViewStore.getState().mode).toBeNull();
    rerender(<MaskViewNotice document={document} />);
    expect(container.querySelector('[data-mask-view-hud]')).toBeNull();
  });

  it('is mounted inside CanvasView EditorNotice', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/ui/canvas/CanvasView.tsx'), 'utf8');
    const noticeStart = source.indexOf('<EditorNotice>');
    const noticeEnd = source.indexOf('</EditorNotice>', noticeStart);
    expect(noticeStart).toBeGreaterThan(-1);
    expect(noticeEnd).toBeGreaterThan(noticeStart);
    expect(source.slice(noticeStart, noticeEnd)).toContain('<MaskViewNotice document={document} />');
  });
});
