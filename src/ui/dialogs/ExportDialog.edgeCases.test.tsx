// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { exportOutputDimensions, exportResizeDimensions } from '@/lib/export/exportOptions';
import { exportSizeLimits, fitExportSize, largestExportSquare } from '@/lib/export/exportSizeLimits';
import { saveLastExportPreset } from '@/lib/export/quickPresets';
import type { ExportFormat } from '@/lib/export/encode';
import type { ExportBackground } from '@/lib/export/summary';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import {
  CanvasActionsProvider,
  type CanvasActions,
  useCanvasActionsRegistry,
} from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';

import { ExportDialog } from './ExportDialog';
import { EXPORT_BATCH_STOP_LABEL, type ExportBatchControls } from './exportBatchCopy';
import { EXPORT_WORKSPACE_COPY, exportQueueEditLabel } from './exportWorkspaceCopy';
import { fitExportQueue, type ExportQueueDraft, type ExportSubmission } from './exportWorkspaceModel';

vi.mock('@/lib/export/encode', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/export/encode')>();
  return {
    ...original,
    decodeBlobToImageData: vi.fn(async () => ({ width: 20, height: 10, data: new Uint8ClampedArray(20 * 10 * 4) })),
    encodePixelsToBlob: vi.fn(async () => new Blob([new Uint8Array(512)], { type: 'image/jpeg' })),
    isAvifExportSupported: vi.fn(async () => false),
  };
});

type ExportDialogProps = ComponentProps<typeof ExportDialog>;

function ActionsRegistrar({ actions, children }: { actions: CanvasActions; children: ReactNode }) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => {
    setActions(actions);
    return () => setActions(null);
  }, [actions, setActions]);
  return <>{children}</>;
}

function createCanvasActions(): CanvasActions {
  return {
    deepColorExportAvailable: vi.fn(() => false),
    snapshotComposite: vi.fn(async () => ({
      blob: new Blob([new Uint8Array(512)], { type: 'image/png' }),
      dataUrl: 'data:image/png;base64,AA==',
      height: 800,
      sourceHeight: 800,
      sourceWidth: 1200,
      width: 1200,
    })),
  } as unknown as CanvasActions;
}

function DialogHost({
  actions,
  initialFormat = 'jpeg',
  onSubmit,
}: {
  actions: CanvasActions;
  initialFormat?: ExportFormat;
  onSubmit: ExportDialogProps['onSubmit'];
}) {
  const [format, setFormat] = useState<ExportFormat>(initialFormat);
  const [background, setBackground] = useState<ExportBackground>('white');
  const [quality, setQuality] = useState(0.9);
  const [fileName, setFileName] = useState('photo');
  const [visit] = useState(() => ({ active: true }));
  return (
    <TooltipProvider>
      <CanvasActionsProvider>
        <ActionsRegistrar actions={actions}>
          <ExportDialog
            exportBackground={background}
            exportFileName={fileName}
            exportFormat={format}
            exportQuality={quality}
            onBackgroundChange={setBackground}
            onFileNameChange={setFileName}
            onFormatChange={setFormat}
            onOpenChange={() => {}}
            onQualityChange={setQuality}
            onSubmit={onSubmit}
            open
            visit={visit}
          />
        </ActionsRegistrar>
      </CanvasActionsProvider>
    </TooltipProvider>
  );
}

beforeEach(() => {
  localStorage.clear();
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
  const doc = createBlankDocument(1200, 800, 'Campaign', 300);
  useEditorStore.getState().setDocument(doc);
  useEditorStore.setState({ experienceMode: 'pro' });
  saveLastExportPreset({
    id: 'last-used',
    name: 'Last used',
    format: 'jpeg',
    quality: 0.9,
    background: 'white',
    metadataPolicy: 'strip-location',
    size: { kind: 'full' },
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('editor export edge cases', () => {
  // Product defect: ExportDialog.tsx:418-426 (chooseFormat) saves only the active target's scale into
  // formatDraftsRef and restores it with editExportQueue(current, { type: 'scale', scale: draft.scale })
  // onto whichever queue row happens to be selected now. Switching JPEG (1x active) -> PNG -> select 2x -> JPEG
  // overwrites the 2x row with 1x, creating a Duplicate scale error that disables Export.
  it.fails('switching formats back and forth in a multi-size queue does not corrupt another row into a duplicate scale', async () => {
    const user = userEvent.setup();
    render(<DialogHost actions={createCanvasActions()} initialFormat="jpeg" onSubmit={vi.fn(async () => {})} />);

    // Open Batch Options and add a 2x size alongside 1x.
    await user.click(screen.getByRole('button', { name: EXPORT_WORKSPACE_COPY.batchOptions }));
    await user.click(screen.getByRole('button', { name: '200%' }));
    // Select row 1 (1x) so JPEG remembers scale 1.
    await user.click(screen.getByRole('button', { name: exportQueueEditLabel(0, 1200, 800) }));

    // Switch to PNG, select row 2 (2x), then switch back to JPEG.
    await user.click(screen.getByRole('radio', { name: new RegExp(`^${EXPORT_IMAGE_COPY.formatNames.png}`) }));
    await user.click(screen.getByRole('button', { name: exportQueueEditLabel(1, 2400, 1600) }));
    // Sanity before triggering defect: both sizes are distinct and Export 2 Files is enabled.
    expect(screen.queryAllByText(EXPORT_WORKSPACE_COPY.duplicateScale)).toHaveLength(0);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: /Export 2/i }).disabled).toBe(false);

    await user.click(screen.getByRole('radio', { name: new RegExp(`^${EXPORT_IMAGE_COPY.formatNames.jpeg}`) }));

    // Defect: chooseFormat restores JPEG's saved scale (1x) onto the currently selected row (2x),
    // leaving two 1x rows with a Duplicate scale error and disabling Export.
    expect(screen.queryAllByText(EXPORT_WORKSPACE_COPY.duplicateScale)).toHaveLength(0);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: /Export 2/i }).disabled).toBe(false);
  });

  // Product defect: exportWorkspaceModel.ts:166-178 (fitExportQueue) runs withExportSizeScale with
  // draft.items.length > 1 before merging duplicates. When clamping collapses a 2-item queue down to 1 item,
  // the sole remaining item keeps a stale scale suffix (e.g. '-1.6383x') instead of clearing to '' as remove does.
  it.fails('clears the auto-generated scale suffix when fitExportQueue collapses a multi-size queue down to one size', () => {
    const draft: ExportQueueDraft = {
      activeId: 2,
      nextId: 3,
      items: [
        { id: 1, included: true, scale: 2, suffix: '-2x' },
        { id: 2, included: true, scale: 4, suffix: '-4x' },
      ],
    };
    const fitted = fitExportQueue(draft, { minScale: 0.01, maxScale: 1.6383 });
    expect(fitted.items).toHaveLength(1);
    expect(fitted.items[0]!.scale).toBe(1.6383);
    expect(fitted.items[0]!.suffix).toBe('');
  });

  it('rejects zero, negative and non-finite export sizes and scales cleanly', () => {
    for (const badScale of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => exportOutputDimensions(100, 100, { scale: badScale })).toThrow(/positive export size/i);
    }
    expect(() => exportResizeDimensions(100, 100, { mode: 'long-edge', value: 0 })).toThrow(/positive export size/i);
    expect(() => exportResizeDimensions(100, 100, { mode: 'percent', value: -50 })).toThrow(/positive export size/i);
    expect(() => exportResizeDimensions(100, 100, { mode: 'pixels', width: 0, height: 100 })).toThrow(/positive export size/i);
    expect(exportSizeLimits(0, 100, ['png'])).toBeNull();
    expect(exportSizeLimits(-10, 100, ['png'])).toBeNull();
    expect(exportSizeLimits(30_000, 30_000, ['png'])).toBeNull(); // exceeds 1 GiB RGBA8 readback bound
    // Huge WebP square reduces to the largest savable WebP square and reports reducedTo.
    const maxSquare = largestExportSquare(['webp']);
    expect(fitExportSize(4000, 3000, { squareSize: 20_000 }, ['webp']).reducedTo).toEqual({
      width: maxSquare,
      height: maxSquare,
    });
  });

  it('export, Stop, and Export Remaining never push History or mutate document revision, so Undo still undoes the prior edit', async () => {
    const user = userEvent.setup();
    // Create a real History entry via setLayerOpacity before opening export.
    const initialDoc = useEditorStore.getState().document!;
    const layerId = initialDoc.layers[0]!.id;
    act(() => { useEditorStore.getState().setLayerOpacity(layerId, 0.5); });
    const afterEdit = useEditorStore.getState();
    expect(afterEdit.document!.layers[0]!.opacity).toBe(0.5);
    expect(afterEdit.history.undoStack).toHaveLength(1);
    const editedRevision = afterEdit.document!.revision;

    const submissions: ExportSubmission[] = [];
    let releaseSecond!: () => void;
    let callCount = 0;
    const onSubmit = vi.fn(async (submission: ExportSubmission, controls: ExportBatchControls) => {
      submissions.push(submission);
      callCount += 1;
      if (callCount === 1) {
        controls.onProgress(0, submission.targets.length, 0);
        controls.onDelivery(0, { status: 'download-requested', fileName: submission.targets[0]!.fileName, byteSize: 512 });
        controls.onProgress(1, submission.targets.length, 1);
        await new Promise<void>(resolve => { releaseSecond = resolve; });
        controls.onDelivery(1, { status: 'not-requested', fileName: submission.targets[1]!.fileName, reason: 'Export canceled.' });
        return;
      }
      // Second call (Export Remaining) runs only the 1 unrequested file.
      controls.onProgress(0, submission.targets.length, 0);
      controls.onDelivery(0, { status: 'download-requested', fileName: submission.targets[0]!.fileName, byteSize: 512 });
      controls.onProgress(1, submission.targets.length, null);
    });

    render(<DialogHost actions={createCanvasActions()} initialFormat="jpeg" onSubmit={onSubmit} />);
    await user.click(screen.getByRole('button', { name: EXPORT_WORKSPACE_COPY.batchOptions }));
    await user.click(screen.getByRole('button', { name: '200%' }));

    const form = screen.getByRole('button', { name: /Export 2/i }).closest('form')!;
    fireEvent.submit(form);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));

    // Stop mid-batch during file 2.
    await user.click(screen.getByRole('button', { name: EXPORT_BATCH_STOP_LABEL }));
    await act(async () => { releaseSecond(); });

    // Resume only the remaining file.
    const remainingButton = await screen.findByRole('button', { name: EXPORT_WORKSPACE_COPY.remaining });
    await user.click(remainingButton);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    expect(submissions[1]!.targets).toHaveLength(1);
    expect(submissions[1]!.targets[0]!.scale).toBe(2);

    // Document revision and History stack are completely untouched by export / Stop / Resume.
    const afterExport = useEditorStore.getState();
    expect(afterExport.document?.revision).toBe(editedRevision);
    expect(afterExport.history.undoStack).toHaveLength(1);

    // Undo removes the pre-export opacity edit cleanly.
    act(() => { useEditorStore.getState().undo(); });
    expect(useEditorStore.getState().document?.layers[0]?.opacity).toBe(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});
