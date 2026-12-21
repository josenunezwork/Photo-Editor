// @vitest-environment jsdom
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { MaskCommandDialog } from './MaskCommandDialog';
import { MASK_COMMAND_COPY as COPY } from './maskCommandCopy';
import { closeMaskCommand, openMaskCommand, useMaskCommandStore } from './maskCommandStore';

beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
  Element.prototype.scrollIntoView = () => undefined;
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => undefined;
});
afterEach(() => { cleanup(); closeMaskCommand(); });

function open(names: string[]) {
  const layers = names.map((name, index) => createRasterLayer({ id: `l${index}`, name, width: 2, height: 1, hasMask: index === 0 }));
  useEditorStore.getState().setDocument(createDocument({ name: 'Mask', width: 2, height: 1, activeLayerId: 'l0', layers }));
  openMaskCommand('copyTo', 'l0');
  render(<TooltipProvider><MaskCommandDialog request={useMaskCommandStore.getState().request!} /></TooltipProvider>);
}

it('exposes the full layer name on every destination option', () => {
  const long = ['Product shot front view with shadow v1', 'Product shot front view with shadow v2'];
  open(['Source', ...long]);
  const trigger = screen.getByRole('combobox', { name: COPY.destination });
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  const options = screen.getAllByRole('option');
  expect(options).toHaveLength(2);
  for (const [index, name] of long.entries()) {
    const option = options[index]!;
    expect(option.getAttribute('title')).toBe(name);
    expect(option.getAttribute('aria-label')).toBe(`${index + 2}. ${name}`);
  }
});

it('disables the destination select when no layer can receive the mask', () => {
  open(['Only layer']);
  const trigger = screen.getByRole('combobox', { name: COPY.destination });
  expect(trigger.getAttribute('aria-disabled')).toBe('true');
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  expect(screen.queryByRole('listbox')).toBeNull();
});

it('names each destination option by its full layer name for assistive technology', () => {
  const long = ['Product shot front view with shadow v1', 'Product shot front view with shadow v2'];
  open(['Source', ...long]);
  fireEvent.keyDown(screen.getByRole('combobox', { name: COPY.destination }), { key: 'ArrowDown' });
  for (const name of long) expect(screen.getByRole('option', { name: new RegExp(name) })).toBeTruthy();
});

it('shows source-to-destination preview, warns when replacing an existing mask, and focuses the select', () => {
  const layers = [
    createRasterLayer({ id: 'l0', name: 'Hero Bowl', width: 2, height: 1, hasMask: true }),
    createRasterLayer({ id: 'l1', name: 'Shadow Copy', width: 2, height: 1, hasMask: true }),
  ];
  useEditorStore.getState().setDocument(createDocument({ name: 'Mask', width: 2, height: 1, activeLayerId: 'l0', layers }));
  useEditorStore.getState().setLayerThumbnails({
    l0: { mask: 'data:image/png;base64,srcmask' },
    l1: { layer: 'data:image/png;base64,destlayer' },
  });
  openMaskCommand('copyTo', 'l0');
  render(<TooltipProvider><MaskCommandDialog request={useMaskCommandStore.getState().request!} /></TooltipProvider>);

  expect(screen.getByRole('heading', { name: 'Copy Mask to Layer' })).toBeTruthy();
  expect(screen.getByText('From Hero Bowl · Layer mask')).toBeTruthy();
  const trigger = screen.getByRole('combobox', { name: COPY.destination });
  expect(document.activeElement).toBe(trigger);

  const preview = document.querySelector('[data-mask-command-preview="copyTo"]');
  expect(preview?.querySelector('[data-mask-command-source-thumb="layer"]')).not.toBeNull();
  expect(preview?.querySelector('[data-mask-command-dest-thumb="layer"]')).not.toBeNull();
  expect(preview?.textContent).toContain('2. Shadow Copy');
  expect(preview?.textContent).toContain('Replaces existing mask');
});

function openWithLocks(extra: Parameters<typeof createRasterLayer>[0][], groupLocked: boolean) {
  const layers = [
    createRasterLayer({ id: 'l0', name: 'Source', width: 2, height: 1, hasMask: true }),
    createGroupLayer({ id: 'g', name: 'Locked group', width: 2, height: 1, locked: groupLocked }),
    createRasterLayer({ id: 'child', name: 'In locked group', width: 2, height: 1, parentId: 'g' }),
    ...extra.map(options => createRasterLayer(options)),
  ];
  useEditorStore.getState().setDocument(createDocument({ name: 'Mask', width: 2, height: 1, activeLayerId: 'l0', layers }));
  openMaskCommand('copyTo', 'l0');
  render(<TooltipProvider><MaskCommandDialog request={useMaskCommandStore.getState().request!} /></TooltipProvider>);
}

it('never offers a layer inside a locked group as a destination', () => {
  openWithLocks([{ id: 'free', name: 'Free layer', width: 2, height: 1 }], true);
  fireEvent.keyDown(screen.getByRole('combobox', { name: COPY.destination }), { key: 'ArrowDown' });
  expect(screen.getAllByRole('option').map(option => option.getAttribute('title'))).toEqual(['Free layer']);
});

it('says why when every other layer is locked or inside a locked group', () => {
  openWithLocks([{ id: 'locked', name: 'Locked layer', width: 2, height: 1, locked: true }], true);
  const trigger = screen.getByRole('combobox', { name: COPY.destination });
  expect(trigger.getAttribute('aria-disabled')).toBe('true');
  expect(screen.getByRole('status').textContent).toBe(COPY.allDestinationsLocked);
  expect(document.querySelector('[data-mask-command-preview="copyTo"]')?.textContent).toContain(COPY.allDestinationsLocked);
});
