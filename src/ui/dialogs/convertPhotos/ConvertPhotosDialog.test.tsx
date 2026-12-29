// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { ConvertPlan } from '@/lib/export/convertPhotos/convertPhotosModel';
import type { PhotoToConvert } from '@/lib/export/convertPhotos/convertSession';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { makeSingleLayerDocument } from '@/test/factories';
import { ConvertPhotosDialog } from './ConvertPhotosDialog';

const { readPhotosMock } = vi.hoisted(() => ({ readPhotosMock: vi.fn() }));

vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useCanvasActions: () => ({
    photoLayouts: { readPhotos: readPhotosMock },
  }),
}));

vi.mock('@/lib/export/convertPhotos/convertSession', () => ({
  createConvertSession: () => {
    let photos: PhotoToConvert[] = [];
    let lastId = 0;
    const listeners = new Set<() => void>();
    const publish = (next: PhotoToConvert[]) => {
      photos = next;
      for (const listener of [...listeners]) listener();
    };
    return {
      subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      photos: () => photos,
      add(files: readonly File[]) {
        if (files.length === 0) return;
        publish([
          ...photos,
          ...files.map((file) => ({
            id: ++lastId,
            file,
            made: {
              file: new Blob([new Uint8Array(120_000)], { type: 'image/jpeg' }),
              width: 1200,
              height: 800,
              thumb: new Blob([new Uint8Array(8)], { type: 'image/png' }),
              aiMade: undefined,
              transparent: false,
              shrunk: false,
              over: false,
              cameraDataLeftOut: false,
            },
            failure: null,
            settled: true,
          })),
        ]);
      },
      remove(id: number) { publish(photos.filter((photo) => photo.id !== id)); },
      follow(_plan: ConvertPlan) { /* Settled immediately in unit test. */ },
      lookAt() { /* Unused in unit test. */ },
      answers: async () => undefined,
      close() { /* Unused in unit test. */ },
    };
  },
  readOriginal: async () => new Blob(),
}));

const initialTabs = useDocumentTabsStore.getState();
const initialEditor = useEditorStore.getState();

function seedThreeTabs() {
  const doc1 = makeSingleLayerDocument({}, { name: 'holiday.jpg' }) as unknown as Document;
  const doc2 = makeSingleLayerDocument({}, { name: 'broken.jpg' }) as unknown as Document;
  const doc3 = makeSingleLayerDocument({}, { name: 'sunset.jpg' }) as unknown as Document;
  useEditorStore.setState({ document: doc1 });
  useDocumentTabsStore.setState({
    activeTabId: 'tab-1',
    tabs: [
      { id: 'tab-1', title: 'holiday.jpg', session: { document: doc1 } },
      { id: 'tab-2', title: 'broken.jpg', session: { document: doc2 } },
      { id: 'tab-3', title: 'sunset.jpg', session: { document: doc3 } },
    ] as unknown as ReturnType<typeof useDocumentTabsStore.getState>['tabs'],
  });
}

const originalCreateObjectUrl = URL.createObjectURL;
const originalRevokeObjectUrl = URL.revokeObjectURL;

beforeEach(() => {
  readPhotosMock.mockReset();
  URL.createObjectURL = vi.fn(() => 'blob:mock-thumb');
  URL.revokeObjectURL = vi.fn();
  seedThreeTabs();
});

afterEach(() => {
  cleanup();
  URL.createObjectURL = originalCreateObjectUrl;
  URL.revokeObjectURL = originalRevokeObjectUrl;
  useDocumentTabsStore.setState(initialTabs, true);
  useEditorStore.setState(initialEditor, true);
});

it('stops reading once the dropped photos are in, so more can be added', async () => {
  const files = [new File([new Uint8Array(4)], 'mug.jpg', { type: 'image/jpeg' })];
  render(<StrictMode><ConvertPhotosDialog dropped={{ files, handles: Promise.resolve([null]) }} onClose={vi.fn()} /></StrictMode>);
  expect(screen.getByText('Reading…')).toBeTruthy();
  await screen.findByText('mug.jpg');
  await waitFor(() => { expect(screen.queryByText('Reading…')).toBeNull(); });
});

it('streams open tabs one at a time, strips double extensions, recovers from failures without shifting tab tracking, and disables camera-data switch', async () => {
  readPhotosMock.mockImplementation(async (ids: readonly string[]) => {
    const [tabId] = ids;
    if (tabId === 'tab-1') return { files: [new File([new Uint8Array(5_000_000)], 'holiday.jpg.png', { type: 'image/png' })], missed: [] };
    if (tabId === 'tab-2') return { files: [], missed: [{ name: 'broken.jpg.png', reason: 'stalled' }] };
    if (tabId === 'tab-3') return { files: [new File([new Uint8Array(4_000_000)], 'sunset.jpg.png', { type: 'image/png' })], missed: [] };
    return { files: [], missed: [] };
  });

  render(<ConvertPhotosDialog onClose={() => undefined} />);
  fireEvent.click(screen.getByRole('button', { name: 'Use 3 Open Photos' }));

  await waitFor(() => {
    expect(screen.getByText('holiday.jpg')).toBeTruthy();
    expect(screen.getByText('sunset.jpg')).toBeTruthy();
  });

  // One tab per readPhotos call, never all at once.
  expect(readPhotosMock.mock.calls.map(([ids]) => ids)).toEqual([['tab-1'], ['tab-2'], ['tab-3']]);
  // No double extensions like holiday.jpg.jpg.
  expect(screen.queryByText('holiday.jpg.jpg')).toBeNull();
  expect(screen.queryByText('sunset.jpg.jpg')).toBeNull();
  // Failed tab is reported and remains available to retry.
  expect(screen.getByText(/1 file left out: broken/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Add 1 Open Photo' })).toBeTruthy();
  // Open-tab photos disable "Keep place and camera data" and never display bogus PNG-to-JPEG percentages.
  const cameraSwitch = screen.getByRole('switch', { name: 'Keep place and camera data' }) as HTMLInputElement;
  expect(cameraSwitch.checked).toBe(false);
  expect(cameraSwitch.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(cameraSwitch);
  expect(cameraSwitch.checked).toBe(false);
  expect(screen.queryByText(/−\d+%/)).toBeNull();

  // Removing sunset uses the photo's own title (no synthetic .png) and re-enables sunset (now 2 remaining open tabs: broken + sunset), proving tab tracking did not shift.
  fireEvent.click(screen.getByRole('button', { name: 'Remove sunset' }));
  await waitFor(() => {
    expect(screen.getByRole('button', { name: 'Add 2 Open Photos' })).toBeTruthy();
  });
});

it('shows live Reading N of M progress with a Stop button that cancels reading mid-batch', async () => {
  let resolveSecond: ((value: { files: File[]; missed: [] }) => void) | null = null;
  readPhotosMock.mockImplementation((ids: readonly string[]) => {
    const [tabId] = ids;
    if (tabId === 'tab-1') return Promise.resolve({ files: [new File([new Uint8Array(1024)], 'holiday.jpg.png', { type: 'image/png' })], missed: [] });
    return new Promise((resolve) => { resolveSecond = resolve; });
  });

  render(<ConvertPhotosDialog onClose={() => undefined} />);
  fireEvent.click(screen.getByRole('button', { name: 'Use 3 Open Photos' }));

  await waitFor(() => {
    expect(screen.getAllByText('Reading 2 of 3…').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
  });
  expect(screen.queryByRole('button', { name: 'Save as ZIP' })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  await act(async () => {
    resolveSecond?.({ files: [new File([new Uint8Array(1024)], 'broken.jpg.png', { type: 'image/png' })], missed: [] });
  });

  await waitFor(() => {
    expect(screen.getByText('Stopped. 1 of 3 open photos were added.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add 2 Open Photos' })).toBeTruthy();
  });
});

it('aborts reading on Escape: closes when no photos are loaded yet, and keeps loaded photos when some arrived', async () => {
  let aborted = false;
  readPhotosMock.mockImplementation((_ids: readonly string[], signal?: AbortSignal) => new Promise(() => {
    signal?.addEventListener('abort', () => { aborted = true; });
  }));
  const onClose = vi.fn();

  render(<ConvertPhotosDialog onClose={onClose} />);
  fireEvent.click(screen.getByRole('button', { name: 'Use 3 Open Photos' }));

  await waitFor(() => {
    expect(screen.getAllByText('Reading 1 of 3…')).toHaveLength(1);
  });

  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => {
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(aborted).toBe(true);
  });

  // When photos have already arrived, Escape stops reading without silently discarding them.
  cleanup();
  onClose.mockClear();
  let resolveSecond: ((value: { files: File[]; missed: [] }) => void) | null = null;
  readPhotosMock.mockImplementation((ids: readonly string[]) => {
    const [tabId] = ids;
    if (tabId === 'tab-1') return Promise.resolve({ files: [new File([new Uint8Array(1024)], 'holiday.jpg.png', { type: 'image/png' })], missed: [] });
    return new Promise((resolve) => { resolveSecond = resolve; });
  });

  render(<ConvertPhotosDialog onClose={onClose} />);
  fireEvent.click(screen.getByRole('button', { name: 'Use 3 Open Photos' }));

  await waitFor(() => {
    expect(screen.getAllByText('Reading 2 of 3…')).toHaveLength(1);
  });

  fireEvent.keyDown(document, { key: 'Escape' });
  await act(async () => {
    resolveSecond?.({ files: [new File([new Uint8Array(1024)], 'broken.jpg.png', { type: 'image/png' })], missed: [] });
  });

  await waitFor(() => {
    expect(screen.getByText('Stopped. 1 of 3 open photos were added.')).toBeTruthy();
  });
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByText('holiday.jpg')).toBeTruthy();
});

it('asks before closing an unsaved open-tab batch with plain converted-files copy', async () => {
  readPhotosMock.mockImplementation(async (ids: readonly string[]) => ({
    files: [new File([new Uint8Array(1024)], `${ids[0]}.jpg.png`, { type: 'image/png' })],
    missed: [],
  }));
  const onClose = vi.fn();
  render(<ConvertPhotosDialog onClose={onClose} />);
  fireEvent.click(screen.getByRole('button', { name: 'Use 3 Open Photos' }));
  await waitFor(() => { expect(screen.getByText('holiday.jpg')).toBeTruthy(); });

  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => {
    expect(screen.getByText('Close without saving?')).toBeTruthy();
    expect(screen.getByText('The converted files have not been saved yet.')).toBeTruthy();
  });
  expect(onClose).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(onClose).toHaveBeenCalledTimes(1);
});
