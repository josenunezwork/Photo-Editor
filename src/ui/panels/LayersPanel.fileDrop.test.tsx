// @vitest-environment jsdom
import { useEffect, type ReactNode } from 'react';

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  emptyCanvasDropOverlayMeta,
  FILE_DROP_OVERLAY_LABELS,
} from '@/lib/shell/emptyCanvas';
import {
  layersPanelExtraDroppedFilesMessage
} from '@/lib/shell/layersPanelDropCopy';
import { createDocument } from '@/model/Document';
import { nothingOpenableMessage } from '@/ui/canvas/hooks/openImportCopy';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import {
  CanvasActionsProvider,
  type CanvasActions,
  useCanvasActionsRegistry,
} from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { LayersPanel } from './LayersPanel';

function ActionsRegistrar({ actions, children }: { actions: CanvasActions; children: ReactNode }) {
  const { setActions } = useCanvasActionsRegistry();

  useEffect(() => {
    setActions(actions);
    return () => setActions(null);
  }, [actions, setActions]);

  return <>{children}</>;
}

function renderPanel(actions?: Partial<CanvasActions>) {
  const panel = <TooltipProvider><LayersPanel /></TooltipProvider>;

  return render(
    <CanvasActionsProvider>
      {actions ? (
        <ActionsRegistrar actions={actions as CanvasActions}>{panel}</ActionsRegistrar>
      ) : panel}
    </CanvasActionsProvider>,
  );
}

function pngFile(name: string): File {
  return new File([new Uint8Array([137, 80, 78, 71])], name, { type: 'image/png' });
}

function textFile(name: string): File {
  return new File(['notes'], name, { type: 'text/plain' });
}

function fileDropTransfer(files: File[]) {
  return {
    dropEffect: 'none',
    files,
    types: ['Files'],
  };
}

function dropTarget(): HTMLElement {
  const scrollViewport = window.document.querySelector('[data-layer-list-scroll="true"]');
  expect(scrollViewport, 'layers list scroll container is mounted').not.toBeNull();
  return scrollViewport as HTMLElement;
}

function installDocument(): void {
  const base = createRasterLayer({ id: 'drop-base', name: 'Background', width: 64, height: 64 });
  useEditorStore.getState().setDocument(createDocument({
    activeLayerId: base.id,
    id: 'doc-file-drop',
    layers: [base],
    name: 'Drop Test',
    width: 64,
    height: 64,
  }));
}

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 1; });
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
  useEditorStore.setState({ hubOpen: false, zenMode: false, showPanels: true, experienceMode: 'pro' });
  installDocument();
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('LayersPanel file drop wording and extra-file notice', () => {
  it('renders the shared place-as-layer overlay label when a document is open', () => {
    renderPanel();

    fireEvent.dragOver(dropTarget(), { dataTransfer: fileDropTransfer([pngFile('a.png')]) });

    expect(emptyCanvasDropOverlayMeta(true).label).toBe(FILE_DROP_OVERLAY_LABELS.place);
    expect(screen.getByText(emptyCanvasDropOverlayMeta(true).label)).toBeTruthy();
  });

  it('renders the shared open overlay label when no document is open', () => {
    useEditorStore.getState().setDocument(null);
    renderPanel();

    fireEvent.dragOver(dropTarget(), { dataTransfer: fileDropTransfer([pngFile('a.png')]) });

    expect(emptyCanvasDropOverlayMeta(false).label).toBe(FILE_DROP_OVERLAY_LABELS.open);
    expect(screen.getByText(emptyCanvasDropOverlayMeta(false).label)).toBeTruthy();
  });

  it('places only the first PNG and toasts the left-out count when two PNGs are dropped', () => {
    const openFileByMode = vi.fn().mockResolvedValue({ opened: true });
    const showToast = vi.fn();
    renderPanel({ openFileByMode, showToast });

    const first = pngFile('first.png');
    const second = pngFile('second.png');
    fireEvent.drop(dropTarget(), { dataTransfer: fileDropTransfer([first, second]) });

    expect(openFileByMode).toHaveBeenCalledTimes(1);
    expect(openFileByMode).toHaveBeenCalledWith(first, 'place');
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(layersPanelExtraDroppedFilesMessage(2, 'place'), 'info');
    expect(showToast.mock.calls[0]?.[0]).toContain('1 of 2');
    expect(showToast.mock.calls[0]?.[0]).toContain('1 file left out');
  });

  it('places only the first PNG and names 2 left-out files when three PNGs are dropped', () => {
    const openFileByMode = vi.fn().mockResolvedValue({ opened: true });
    const showToast = vi.fn();
    renderPanel({ openFileByMode, showToast });

    const first = pngFile('one.png');
    const second = pngFile('two.png');
    const third = pngFile('three.png');
    fireEvent.drop(dropTarget(), { dataTransfer: fileDropTransfer([first, second, third]) });

    expect(openFileByMode).toHaveBeenCalledTimes(1);
    expect(openFileByMode).toHaveBeenCalledWith(first, 'place');
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(layersPanelExtraDroppedFilesMessage(3, 'place'), 'info');
    expect(showToast.mock.calls[0]?.[0]).toContain('1 of 3');
    expect(showToast.mock.calls[0]?.[0]).toContain('2 files left out');
  });

  it.each([
    ['poster.gimpshop', ''],
    ['poster.ora', 'image/openraster'],
    ['poster.psd', 'image/vnd.adobe.photoshop'],
    ['poster.psb', ''],
  ])('opens a dropped %s in its own tab while a document is open', (name, type) => {
    const openFileByMode = vi.fn().mockResolvedValue({ opened: true });
    const showToast = vi.fn();
    renderPanel({ openFileByMode, showToast });

    const project = new File(['project'], name, { type });
    fireEvent.drop(dropTarget(), { dataTransfer: fileDropTransfer([project, pngFile('extra.png')]) });

    expect(openFileByMode).toHaveBeenCalledExactlyOnceWith(project, 'open');
    expect(showToast).toHaveBeenCalledExactlyOnceWith(layersPanelExtraDroppedFilesMessage(2, 'open'), 'info');
  });

  it('passes on the dropped file\'s own handle, asked for before the drop event ends', async () => {
    const openFileByMode = vi.fn().mockResolvedValue({ opened: true });
    renderPanel({ openFileByMode, showToast: vi.fn() });

    const project = new File(['project'], 'poster.gimpshop');
    const notesHandle = { kind: 'file', name: 'notes.txt' };
    const projectHandle = { kind: 'file', name: 'poster.gimpshop' };
    const item = (handle: object) => ({ kind: 'file', getAsFileSystemHandle: vi.fn().mockResolvedValue(handle) });
    const items = [item(notesHandle), item(projectHandle)];
    fireEvent.drop(dropTarget(), { dataTransfer: { ...fileDropTransfer([textFile('notes.txt'), project]), items } });

    expect(items[1]!.getAsFileSystemHandle).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(openFileByMode).toHaveBeenCalledTimes(1));
    expect(openFileByMode.mock.calls[0]).toEqual([project, 'open', undefined, projectHandle]);

    openFileByMode.mockClear();
    fireEvent.drop(dropTarget(), { dataTransfer: { ...fileDropTransfer([textFile('notes.txt'), project]), items: [items[0]] } });
    expect(openFileByMode).toHaveBeenCalledExactlyOnceWith(project, 'open');
  });

  it('uses Opened wording when multiple PNGs are dropped with no document open', () => {
    useEditorStore.getState().setDocument(null);
    const openFileByMode = vi.fn().mockResolvedValue({ opened: true });
    const showToast = vi.fn();
    renderPanel({ openFileByMode, showToast });

    const first = pngFile('first.png');
    const second = pngFile('second.png');
    fireEvent.drop(dropTarget(), { dataTransfer: fileDropTransfer([first, second]) });

    expect(openFileByMode).toHaveBeenCalledTimes(1);
    expect(openFileByMode).toHaveBeenCalledWith(first, 'open');
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(layersPanelExtraDroppedFilesMessage(2, 'open'), 'info');
    expect(showToast.mock.calls[0]?.[0]).toContain('Opened 1 of 2');
    expect(showToast.mock.calls[0]?.[0]).toContain('1 file left out');
  });

  it('stays quiet when one openable file is dropped alone or alongside an unsupported file', () => {
    const openFileByMode = vi.fn().mockResolvedValue({ opened: true });
    const showToast = vi.fn();
    renderPanel({ openFileByMode, showToast });

    const solo = pngFile('solo.png');
    fireEvent.drop(dropTarget(), { dataTransfer: fileDropTransfer([solo]) });
    expect(openFileByMode).toHaveBeenCalledTimes(1);
    expect(openFileByMode).toHaveBeenCalledWith(solo, 'place');
    expect(showToast).not.toHaveBeenCalled();

    const mixed = pngFile('mixed.png');
    fireEvent.drop(dropTarget(), { dataTransfer: fileDropTransfer([textFile('readme.txt'), mixed]) });
    expect(openFileByMode).toHaveBeenCalledTimes(2);
    expect(openFileByMode).toHaveBeenLastCalledWith(mixed, 'place');
    expect(showToast).not.toHaveBeenCalled();
  });

  it('counts only openable files in the extra-file notice when unsupported files are also dropped', () => {
    const openFileByMode = vi.fn().mockResolvedValue({ opened: true });
    const showToast = vi.fn();
    renderPanel({ openFileByMode, showToast });

    const first = pngFile('a.png');
    const second = pngFile('b.png');
    fireEvent.drop(dropTarget(), { dataTransfer: fileDropTransfer([textFile('notes.txt'), first, second]) });

    expect(openFileByMode).toHaveBeenCalledTimes(1);
    expect(openFileByMode).toHaveBeenCalledWith(first, 'place');
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast.mock.calls[0]?.[0]).toContain('1 of 2');
    expect(showToast.mock.calls[0]?.[0]).toContain('1 file left out');
  });

  it('toasts the unsupported-file error when no dropped file is openable, and ignores empty drops', () => {
    const openFileByMode = vi.fn().mockResolvedValue({ opened: true });
    const showToast = vi.fn();
    renderPanel({ openFileByMode, showToast });

    fireEvent.drop(dropTarget(), { dataTransfer: fileDropTransfer([textFile('notes.txt')]) });
    expect(openFileByMode).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(nothingOpenableMessage([{ name: 'notes.txt', type: 'text/plain' }]), 'error');

    showToast.mockClear();
    fireEvent.drop(dropTarget(), { dataTransfer: fileDropTransfer([]) });
    expect(openFileByMode).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
  });
});
