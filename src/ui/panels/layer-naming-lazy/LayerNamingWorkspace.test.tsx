// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { TooltipProvider } from '@/ui/primitives';
import { DIALOG_PINNED_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';
import { buildLayerNamingReview, LayerNamingWorkspace } from './LayerNamingWorkspace';
import { LAYER_NAMING_COPY as COPY } from './layerNamingCopy';

afterEach(cleanup);

function setup(overrides: { onApply?: (names: readonly string[]) => void; onClose?: () => void } = {}) {
  const layers = [
    createRasterLayer({ height: 8, id: 'a', name: 'Layer A', width: 8 }),
    createRasterLayer({ height: 8, id: 'b', name: 'Layer B', width: 8 }),
  ];
  const doc = { ...createDocument({ height: 8, name: 'Stack', width: 8 }), layers };
  const review = buildLayerNamingReview(doc, ['a', 'b']);
  const onApply = overrides.onApply ?? vi.fn();
  const onClose = overrides.onClose ?? vi.fn();
  render(<TooltipProvider><LayerNamingWorkspace bindContent={() => undefined} documentName="Stack" message=""
    onApply={onApply} onClose={onClose} onPresent={() => true} phase="ready" review={review} /></TooltipProvider>);
  return { onApply, onClose };
}

it('uses the dialog language: icon tile, subtitle, quiet X, one filled primary in a pinned footer', () => {
  setup();
  expect(document.querySelector('[data-dialog-icon-tile="tool"]')).toBeTruthy();
  expect(screen.getByText('Stack · 2 layers')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Close Rename Selected Layers dialog' })).toBeTruthy();
  const footer = screen.getByRole('button', { name: COPY.apply }).parentElement;
  expect(footer?.className).toBe(DIALOG_PINNED_FOOTER_CLASS);
  expect(footer?.querySelectorAll('button').length).toBe(2);
  expect(screen.getAllByRole('button', { name: COPY.close }).length).toBe(1);
  expect(document.querySelectorAll('.bg-action').length).toBe(1);
  expect(document.querySelector('.bg-input')).toBeNull();
  expect(document.querySelector('.border-control')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: COPY.field('1. Layer B', 'b') }));
});

it('keeps rename behaviour: numbering, blank refusal, apply and cancel', () => {
  const { onApply, onClose } = setup();
  const base = screen.getByLabelText(COPY.baseName);
  fireEvent.click(screen.getByRole('button', { name: COPY.number }));
  expect(screen.getByRole('status').textContent).toContain(COPY.blankBase);
  fireEvent.change(base, { target: { value: 'Cleanup' } });
  fireEvent.click(screen.getByRole('button', { name: COPY.number }));
  expect((screen.getByRole('textbox', { name: COPY.field('2. Layer A', 'a') }) as HTMLInputElement).value).toBe('Cleanup 2');
  fireEvent.change(screen.getByRole('textbox', { name: COPY.field('1. Layer B', 'b') }), { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: COPY.apply }));
  expect(onApply).not.toHaveBeenCalled();
  expect(screen.getByRole('status').textContent).toContain(COPY.blank);
  fireEvent.change(screen.getByRole('textbox', { name: COPY.field('1. Layer B', 'b') }), { target: { value: 'Top' } });
  fireEvent.click(screen.getByRole('button', { name: COPY.apply }));
  expect(onApply).toHaveBeenCalledWith(['Top', 'Cleanup 2']);
  fireEvent.click(screen.getByRole('button', { name: COPY.close }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('shows the original name only once a draft differs, and describes the field with it then', () => {
  setup();
  const field = screen.getByRole('textbox', { name: COPY.field('2. Layer A', 'a') }) as HTMLInputElement;
  expect(screen.queryByText(/Original name/)).toBeNull();
  expect(field.getAttribute('aria-describedby')?.split(' ').length).toBe(1);
  fireEvent.change(field, { target: { value: 'Renamed' } });
  expect(screen.getAllByText(`${COPY.original}: Layer A`).length).toBe(1);
  const ids = (field.getAttribute('aria-describedby') ?? '').split(' ');
  expect(ids.length).toBe(2);
  expect(document.getElementById(ids[1] ?? '')?.textContent).toBe(`${COPY.original}: Layer A`);
  fireEvent.change(field, { target: { value: 'Layer A' } });
  expect(screen.queryByText(/Original name/)).toBeNull();
});

it('renders Number from Base Name as a quiet fill, not a bordered raised button', () => {
  setup();
  const button = screen.getByRole('button', { name: COPY.number });
  expect(button.className).toContain('bg-control-fill');
  expect(button.className).not.toContain('bg-elevated');
  expect(button.className).not.toContain('box-shadow');
});

it('uses a real ellipsis in copy', () => {
  expect(JSON.stringify(COPY)).not.toContain('...');
});

it('runs on the shared Dialog: presents once with the surface bound and tagged', () => {
  const bindContent = vi.fn();
  const onPresent = vi.fn(() => true);
  const doc = { ...createDocument({ height: 8, name: 'Stack', width: 8 }), layers: [createRasterLayer({ height: 8, id: 'a', name: 'Layer A', width: 8 })] };
  render(<TooltipProvider><LayerNamingWorkspace bindContent={bindContent} documentName="Stack" message="" onApply={vi.fn()}
    onClose={vi.fn()} onPresent={onPresent} phase="ready" review={buildLayerNamingReview(doc, ['a'])} /></TooltipProvider>);
  const surface = screen.getByRole('dialog');
  expect(onPresent).toHaveBeenCalledTimes(1);
  expect(bindContent).toHaveBeenCalledWith(surface);
  expect(surface.getAttribute('data-layer-naming-dialog')).toBe('true');
  expect(surface.getAttribute('data-gimpshop-focus-layer')).toBe('true');
});
