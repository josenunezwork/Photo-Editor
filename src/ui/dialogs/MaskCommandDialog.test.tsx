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
describe('mask property Keep', () => {
  it('holds typed feather outside the document until Keep, then records exactly one undoable edit', () => {
    const before = state().document;
    open('feather'); fireEvent.change(screen.getByRole('spinbutton', { name: COPY.featherLabel }), { target: { value: '8' } });
    expect(state().document).toBe(before); expect(state().history.undoStack).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: COPY.keep }));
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
    open('feather'); fireEvent.change(screen.getByRole('spinbutton', { name: COPY.featherLabel }), { target: { value: '8' } });
    act(() => state().setLayerMaskProperties('a', { density: 0.5 }));
    const before = state().document; const count = state().history.undoStack.length;
    fireEvent.click(screen.getByRole('button', { name: COPY.keep }));
    expect(state().document).toBe(before); expect(state().history.undoStack).toHaveLength(count);
    expect(screen.getByText(COPY.unavailable)).toBeTruthy();
    expect((screen.getByRole('button', { name: COPY.keep }) as HTMLButtonElement).disabled).toBe(true);
  });
});
