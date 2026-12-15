// @vitest-environment jsdom
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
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
