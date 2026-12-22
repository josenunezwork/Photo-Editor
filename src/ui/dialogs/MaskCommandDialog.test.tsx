// @vitest-environment jsdom
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { MaskCommandDialog } from './MaskCommandDialog';
import { MASK_COMMAND_COPY as COPY } from './maskCommandCopy';
import { closeMaskCommand, openMaskCommand, useMaskCommandStore } from './maskCommandStore';

const state = () => useEditorStore.getState();
beforeEach(() => {
  state().setDocument(createDocument({ name: 'Mask', width: 2, height: 1, activeLayerId: 'a',
    layers: [createRasterLayer({ id: 'a', name: 'Mask', width: 2, height: 1, hasMask: true })] }));
});
afterEach(() => { cleanup(); closeMaskCommand(); });
function open(kind: 'feather' | 'density') {
  openMaskCommand(kind, 'a'); render(<TooltipProvider><MaskCommandDialog request={useMaskCommandStore.getState().request!} /></TooltipProvider>);
}
function type(name: string, value: string) {
  const field = screen.getByRole('spinbutton', { name }) as HTMLInputElement;
  field.focus(); fireEvent.change(field, { target: { value } }); fireEvent.blur(field);
  return field;
}
describe('mask property dialog', () => {
  it('seeds density without float noise', () => {
    state().setLayerMaskProperties('a', { density: 0.57 });
    open('density');
    expect((screen.getByRole('spinbutton', { name: COPY.densityLabel }) as HTMLInputElement).value).toBe('57');
  });
  it('holds typed feather outside the document until Set Feather, then records exactly one undoable edit', () => {
    const before = state().document;
    open('feather'); type(COPY.featherLabel, '8');
    expect(state().document).toBe(before); expect(state().history.undoStack).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: COPY.setFeather }));
    expect(state().document!.layers[0]!.maskProperties?.feather).toBe(8); expect(state().history.undoStack).toHaveLength(1);
    state().undo(); expect(state().document).toBe(before);
  });
  it('cancels density input without publishing anything', () => {
    const before = state().document;
    open('density'); fireEvent.change(screen.getByRole('spinbutton', { name: COPY.densityLabel }), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.cancel }));
    expect(state().document).toBe(before); expect(state().history.undoStack).toHaveLength(0);
    expect(useMaskCommandStore.getState().request).toBeNull();
  });
  it('refuses to publish against a changed document', () => {
    open('feather'); type(COPY.featherLabel, '8');
    act(() => state().setLayerMaskProperties('a', { density: 0.5 }));
    const before = state().document; const count = state().history.undoStack.length;
    fireEvent.click(screen.getByRole('button', { name: COPY.setFeather }));
    expect(state().document).toBe(before); expect(state().history.undoStack).toHaveLength(count);
    expect(screen.getByRole('status').textContent).toBe(COPY.unavailable);
    const action = screen.getByRole('button', { name: COPY.setFeather });
    expect(action.getAttribute('aria-disabled')).toBe('true');
    expect(action.getAttribute('title')).toBe(COPY.unavailable);
  });
  it('submits on Enter in the number field with one undoable edit', () => {
    open('feather');
    const field = screen.getByRole('spinbutton', { name: COPY.featherLabel }) as HTMLInputElement;
    field.focus(); fireEvent.change(field, { target: { value: '12' } });
    fireEvent.keyDown(field, { key: 'Enter' }); fireEvent.submit(field.form!);
    expect(state().document!.layers[0]!.maskProperties?.feather).toBe(12);
    expect(state().history.undoStack).toHaveLength(1);
    expect(useMaskCommandStore.getState().request).toBeNull();
  });
  it('clamps an out-of-range density to 100 % instead of sending it', () => {
    open('density'); type(COPY.densityLabel, '250');
    expect((screen.getByRole('spinbutton', { name: COPY.densityLabel }) as HTMLInputElement).value).toBe('100');
    // The clamp is explained, not an unavailable-action reason.
    expect(screen.getByRole('status').textContent).toBe('Mask density set to the 100 % maximum.');
    fireEvent.click(screen.getByRole('button', { name: COPY.setDensity }));
    expect(state().document!.layers[0]!.maskProperties?.density ?? 1).toBe(1);
  });
  it('clamps an out-of-range feather to 1000 px', () => {
    open('feather'); type(COPY.featherLabel, '5000');
    fireEvent.click(screen.getByRole('button', { name: COPY.setFeather }));
    expect(state().document!.layers[0]!.maskProperties?.feather).toBe(1000);
  });
  it('names Copy Mask and explains why it is unavailable without a destination', () => {
    openMaskCommand('copyTo', 'a'); render(<TooltipProvider><MaskCommandDialog request={useMaskCommandStore.getState().request!} /></TooltipProvider>);
    const action = screen.getByRole('button', { name: COPY.copyMask });
    expect(action.getAttribute('aria-disabled')).toBe('true');
    expect(document.getElementById(action.getAttribute('aria-describedby')!)?.textContent).toBe(COPY.noDestination);
    expect(screen.getByRole('status').textContent).toBe(COPY.noDestination);
  });
  it('strips menu ellipses from dialog titles while keeping them on menu copy and shows the layer subtitle', () => {
    expect(COPY.feather.endsWith('…')).toBe(true);
    expect(COPY.density.endsWith('…')).toBe(true);
    expect(COPY.copyTo.endsWith('…')).toBe(true);
    state().setDocument(createDocument({ name: 'Doc', width: 2, height: 1, activeLayerId: 'a',
      layers: [createRasterLayer({ id: 'a', name: 'Studio Bowl', width: 2, height: 1, hasMask: true })] }));
    for (const [kind, expectedTitle, expectedSubtitle] of [
      ['feather', 'Feather Mask', 'Studio Bowl · Layer mask'],
      ['density', 'Mask Density', 'Studio Bowl · Layer mask'],
      ['copyTo', 'Copy Mask to Layer', 'From Studio Bowl · Layer mask'],
    ] as const) {
      openMaskCommand(kind, 'a');
      render(<TooltipProvider><MaskCommandDialog request={useMaskCommandStore.getState().request!} /></TooltipProvider>);
      expect(screen.getByRole('heading', { name: expectedTitle })).toBeTruthy();
      expect(screen.getByText(expectedSubtitle)).toBeTruthy();
      cleanup();
      closeMaskCommand();
    }
  });
  it('updates the mask preview live, uses layer thumbnails when available, and resets on label double-click', () => {
    state().setLayerThumbnails({ a: { mask: 'data:image/png;base64,maskthumb' } });
    open('feather');
    const preview = document.querySelector('[data-mask-command-preview="feather"]');
    expect(preview?.querySelector('[data-mask-command-preview-thumb="layer"]')).not.toBeNull();
    expect(preview?.textContent).toContain('Sharp edge');
    type(COPY.featherLabel, '16');
    expect(preview?.textContent).toContain('16 px soft edge');
    expect(preview?.textContent).toContain('0 px → 16 px');
    fireEvent.doubleClick(screen.getByText('Mask feather'));
    expect((screen.getByRole('spinbutton', { name: COPY.featherLabel }) as HTMLInputElement).value).toBe('0');
    expect(preview?.textContent).toContain('Sharp edge');
  });
  it('says what 0% density means, and that nothing has changed yet', () => {
    open('density');
    const preview = document.querySelector('[data-mask-command-preview="density"]');
    expect(preview?.textContent).toContain('Full strength');
    expect(preview?.textContent).toContain('No change yet');
    type(COPY.densityLabel, '0');
    expect(preview?.textContent).toContain('Hides nothing');
    expect(preview?.textContent).toContain('100 % → 0 %');
  });
  it('focuses the inline number field on open (never close) and pins actions in the dialog footer', () => {
    open('feather');
    const field = screen.getByRole('spinbutton', { name: COPY.featherLabel });
    expect(document.activeElement).toBe(field);
    const submitButton = screen.getByRole('button', { name: COPY.setFeather });
    const form = field.closest('form');
    expect(form).not.toBeNull();
    expect(form?.contains(submitButton)).toBe(false);
    expect(submitButton.getAttribute('form')).toBe(form?.id);
  });
});
