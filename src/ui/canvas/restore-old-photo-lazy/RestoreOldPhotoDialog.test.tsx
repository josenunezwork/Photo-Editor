// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { OldPhoto } from '@/lib/restoreOldPhoto/restoreTypes';
import { closeRestoreOldPhoto, openRestoreOldPhoto, useRestoreOldPhotoDialog } from '@/lib/shell/restoreOldPhotoState';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import type { keepRestoredPhoto } from './keepRestoredPhoto';
import { RestoreOldPhotoDialog } from './RestoreOldPhotoDialog';

const SMALL = { width: 2, height: 2, data: new Uint8Array(16).fill(255) };
const OFFERED: OldPhoto = {
  photo: SMALL, page: SMALL, corners: null, straight: null, faults: [{ id: 'contrast', isSure: false }], isDoubtful: true,
  dust: [], lines: [], faintLines: [], torn: [], stains: [], stainRims: [],
  contrast: { lowInput: 0.1, highInput: 0.9, gamma: 1 }, faded: null, yellowing: null, soft: null,
  small: { photo: SMALL, angle: null, dust: null, lines: null, faintLines: null, torn: null, stainRims: null },
};
const keep = vi.fn<typeof keepRestoredPhoto>();

vi.mock('./keepRestoredPhoto', () => ({ keepRestoredPhoto: (...call: Parameters<typeof keepRestoredPhoto>) => keep(...call) }));
vi.mock('./restoreWorkerHost', () => ({ readOldPhotoInWorker: () => Promise.resolve(OFFERED) }));
vi.mock('./restorePreview', () => ({ createRestorePreview: () => ({ draw: () => null, dispose: () => undefined }) }));
vi.mock('./photoAsSeen', () => ({
  photoAsSeen: (document: unknown) => ({ document, seen: document, top: null }), cropMovesOnlyLayers: () => true,
  readSmall: () => Promise.resolve(SMALL), readWhole: () => Promise.resolve({ ...SMALL, data: new Uint8Array(16) }),
}));
vi.mock('@/ui/canvas/hooks/graphicsCaughtUp', () => ({ graphicsCaughtUp: () => Promise.resolve() }));
vi.mock('@/lib/shell/shopReadyState', async (original) => ({ ...await original<object>(), shopReadyPort: () => ({ renderer: () => ({}), editIsActive: () => false }) }));

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  keep.mockReset().mockResolvedValue(null);
  const layer = createRasterLayer({ id: 'print', name: 'Print', width: 2, height: 2 });
  useEditorStore.getState().setDocument(createDocument({ id: 'doc', name: 'Print', width: 2, height: 2, layers: [layer], activeLayerId: layer.id }));
  useEditorStore.getState().setActiveTool('move');
});
afterEach(() => {
  act(closeRestoreOldPhoto);
  cleanup();
  useEditorStore.getState().setDocument(null);
  vi.restoreAllMocks();
});

const openWindow = async () => {
  render(<RestoreOldPhotoDialog />);
  act(openRestoreOldPhoto);
  return screen.findByRole('switch');
};
const brush = () => screen.getByRole('button', { name: /healing brush/iu });

it('keeps the repairs a person switched on before it hands over the Healing Brush', async () => {
  fireEvent.click(await openWindow());
  fireEvent.click(brush());
  await waitFor(() => expect(useEditorStore.getState().activeTool).toBe('heal'));
  expect(keep).toHaveBeenCalledOnce();
  expect(keep.mock.calls[0]![2].on.contrast).toBe(true);
  expect(useRestoreOldPhotoDialog.getState().open).toBe(false);
});

it('stays open with the repairs when they could not be kept', async () => {
  keep.mockResolvedValue('No room.');
  fireEvent.click(await openWindow());
  fireEvent.click(brush());
  expect((await screen.findByRole('alert')).textContent).toBe('No room.');
  expect(useRestoreOldPhotoDialog.getState().open).toBe(true);
  expect(useEditorStore.getState().activeTool).toBe('move');
});

it('changes nothing on the way to the Healing Brush when no repair is on', async () => {
  await openWindow();
  fireEvent.click(brush());
  await waitFor(() => expect(useEditorStore.getState().activeTool).toBe('heal'));
  expect(keep).not.toHaveBeenCalled();
});
