// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { clearRequestedExportPreset, QUICK_EXPORT_PRESETS, requestedExportPreset, type QuickExportPreset } from '@/lib/export/quickPresets';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { sessionCropRect, useCropSession } from '@/tools/cropSession';
import { personCommands } from '@/ui/layout/menuBar/personCommands';

import { ExportPaperRow, useCropToPaper } from './ExportPaperRow';

const asSet: QuickExportPreset = { ...QUICK_EXPORT_PRESETS[3]!, paper: 'photo-13-18', fileName: 'grandma.jpg' };
const openExport = vi.fn();
let afterClose: () => void;

function Export({ start, close }: { start: () => boolean; close: () => void }) {
  const crop = useCropToPaper({ active: true }, start, close);
  afterClose = crop.afterClose;
  const { width, height } = useEditorStore.getState().document!;
  return <ExportPaperRow disabled={false} height={height} onCrop={(paper) => { void crop.start(paper, asSet); }} onPaper={vi.fn()}
    print={{ ppi: 300, paper: asSet.paper }} width={width} />;
}

/** Export of a standing photo with the offer pressed and the dialog gone; `cut` is the crop applied. */
async function cropForPaper() {
  const photo = createBlankDocument(1000, 1500);
  useEditorStore.setState({ document: photo, activeTool: 'move' });
  const start = vi.fn(() => true), close = vi.fn();
  render(<Export close={close} start={start} />);
  fireEvent.click(screen.getByRole('button', { name: 'Crop to Fill the Paper' }));
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(start).not.toHaveBeenCalled();
  act(() => afterClose());
  expect(start).toHaveBeenCalledOnce();
  const { w, h } = sessionCropRect(useEditorStore.getState().toolOptions.cropAspectRatio, photo);
  return { photo, cut: (width = Math.round(w), height = Math.round(h)) => {
    useEditorStore.setState({ document: { ...photo, width, height } });
    vi.advanceTimersByTime(1000);
  } };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  personCommands.publish([{ id: 'editor.file.export-as', title: 'Export Image', group: 'File', enabled: true, run: openExport }]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  personCommands.publish([]);
  clearRequestedExportPreset();
  useCropSession.setState({ custom: false, flipped: false });
});

it('crops to the paper once Export is gone, and brings Export back as it was set', async () => {
  const { photo, cut } = await cropForPaper();
  expect(useEditorStore.getState()).toMatchObject({ activeTool: 'crop', toolOptions: { cropAspectRatio: '18:13' } });
  useEditorStore.setState({ activeTool: 'hand' });
  useEditorStore.setState({ activeTool: 'crop' });
  cut();
  expect(useEditorStore.getState().document).toMatchObject({ width: 1000, height: 1385 });
  expect(openExport).toHaveBeenCalledOnce();
  expect(requestedExportPreset(photo.id)).toBe(asSet);
  cleanup();
  render(<Export close={vi.fn()} start={() => true} />);
  expect(screen.getByRole('status').textContent).toContain('13 × 18 cm');
  expect(screen.queryByRole('button', { name: 'Crop to Fill the Paper' })).toBeNull();
});

it('leaves Export closed when the photo is cut to another shape or another tool was used first', async () => {
  (await cropForPaper()).cut(1000, 1000);
  cleanup();
  const { cut } = await cropForPaper();
  useEditorStore.setState({ activeTool: 'brush' });
  cut();
  expect(openExport).not.toHaveBeenCalled();
});
