// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
import userEvent from '@testing-library/user-event';
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadLastExportPreset, saveLastExportPreset } from '@/lib/export/quickPresets';

type SelectStubProps = {
  disabled?: boolean;
  label: string;
  onChange?: (value: string) => void;
  options?: ReadonlyArray<{ disabled?: boolean; label: string; value: string }>;
  value: string;
};

// The workspace owns the available formats/presets and their callback wiring.
// Stand in for Radix Select's portal with the same value/options contract so
// these tests exercise ExportDialog rather than floating-layer mechanics.
vi.mock('@/ui/primitives', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/ui/primitives')>();

  return {
    ...original,
    Select: ({ disabled, label, onChange, options = [], value }: SelectStubProps) => (
      <select
        aria-label={label}
        disabled={disabled}
        onChange={(event) => onChange?.(event.currentTarget.value)}
        value={value}
      >
        {options.map((option) => (
          <option disabled={option.disabled} key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    ),
  };
});

const encodeMocks = vi.hoisted(() => ({
  decodeBlobToImageData: vi.fn(),
  encodePixelsToBlob: vi.fn(),
  isAvifExportSupported: vi.fn(),
}));

// ExportDialog measures with the real encoder, but the actual encode/download
// boundary belongs to the canvas host. Keep this suite deterministic at both
// seams: mocked preview encoding plus an asserted onSubmit request.
vi.mock('@/lib/export/encode', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/export/encode')>();

  return {
    ...original,
    decodeBlobToImageData: encodeMocks.decodeBlobToImageData,
    encodePixelsToBlob: encodeMocks.encodePixelsToBlob,
    isAvifExportSupported: encodeMocks.isAvifExportSupported,
  };
});

import { EXPORT_FLOW_COPY } from './exportFlowCopy';
import { ExportDialog } from './ExportDialog';
import { EXPORT_COMPLETION_COPY } from './exportCompletionCopy';
import { EXPORT_WORKSPACE_COPY, exportSelectedActionLabel, exportRecoveryChoiceLabel } from './exportWorkspaceCopy';
import { EXPORT_DELIVERY_RECEIPT_OWNER_COPY as RECEIPT_COPY } from './exportDeliveryReceiptOwnerCopy';
import { EXPORT_REMAINING_REVISION_COPY } from './exportRemainingRevisionCopy';
import type { ExportSubmission } from './exportWorkspaceModel';
import { createBlankDocument } from '@/model/Document';
import { createFullSelection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import type { ExportBatchControls } from './exportBatchCopy';
import type { ExportBackground } from '@/lib/export/summary';
import {
  CanvasActionsProvider,
  type CanvasActions,
  useCanvasActionsRegistry,
} from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';


type ExportDialogProps = ComponentProps<typeof ExportDialog>;

function ActionsRegistrar({ actions, children }: { actions: CanvasActions; children: ReactNode }) {
  const { setActions } = useCanvasActionsRegistry();

  useEffect(() => {
    setActions(actions);
    return () => setActions(null);
  }, [actions, setActions]);

  return <>{children}</>;
}

function createSnapshot() {
  return {
    blob: new Blob([new Uint8Array(1_536)], { type: 'image/png' }),
    dataUrl: 'data:image/png;base64,cHJldmlldw==',
    height: 800,
    sourceHeight: 800,
    sourceWidth: 1_200,
    width: 1_200,
  };
}

function createCanvasActions(deepColor = false): CanvasActions {
  return {
    deepColorExportAvailable: vi.fn(() => deepColor),
    snapshotComposite: vi.fn(async () => createSnapshot()),
  } as unknown as CanvasActions;
}

interface ExportHarnessProps {
  actions: CanvasActions;
  activeLayerExportable?: boolean;
  activeLayerName?: string | null;
  documentDpi?: number | null;
  documentHeight?: number | null;
  documentId?: string | null;
  documentName?: string | null;
  documentRevision?: number | null;
  documentWidth?: number | null;
  hasSelection?: boolean;
  initialBackground?: ExportBackground;
  initialFileName?: string;
  initialFormat?: ExportDialogProps['exportFormat'];
  initialQuality?: number;
  onBackgroundChange?: ExportDialogProps['onBackgroundChange'];
  onFileNameChange?: ExportDialogProps['onFileNameChange'];
  onFormatChange?: ExportDialogProps['onFormatChange'];
  onOpenChange: ExportDialogProps['onOpenChange'];
  onQualityChange?: ExportDialogProps['onQualityChange'];
  onSubmit: ExportDialogProps['onSubmit'];
  open?: boolean;
}

function ExportHarness({
  actions,
  activeLayerExportable = false,
  activeLayerName = null,
  documentDpi = 300,
  documentHeight = 800,
  documentId = 'document-1',
  documentName = 'Campaign',
  documentRevision = 7,
  documentWidth = 1_200,
  hasSelection = false,
  initialBackground = 'transparent',
  initialFileName = 'campaign',
  initialFormat = 'png',
  initialQuality = 0.82,
  onBackgroundChange,
  onFileNameChange,
  onFormatChange,
  onOpenChange,
  onQualityChange,
  onSubmit,
  open = true,
}: ExportHarnessProps) {
  const [visit] = useState(() => {
    // Stand in for a device that last exported the initial format at full size; with
    // nothing saved, Export would open on the Web preset instead.
    if (!loadLastExportPreset()) {
      saveLastExportPreset({
        id: 'last-used', name: 'Last used', format: initialFormat, quality: initialQuality,
        background: initialBackground, metadataPolicy: 'strip-location', size: { kind: 'full' },
      });
    }
    const source = documentId && documentWidth && documentHeight
      ? createBlankDocument(documentWidth, documentHeight, documentName ?? 'Campaign', documentDpi ?? 300) : null;
    if (source) {
      source.id = documentId!;
      source.revision = documentRevision ?? 7;
      if (!activeLayerExportable) { source.layers = []; source.activeLayerId = null; }
      else source.layers[0]!.name = activeLayerName ?? 'Background';
      if (hasSelection) source.selection = createFullSelection(source.width, source.height);
    }
    useEditorStore.getState().setDocument(source);
    return { active: true };
  });
  visit.active = open;
  const [background, setBackground] = useState<ExportBackground>(initialBackground);
  const [fileName, setFileName] = useState(initialFileName);
  const [format, setFormat] = useState<ExportDialogProps['exportFormat']>(initialFormat);
  const [quality, setQuality] = useState(initialQuality);

  return (
    <CanvasActionsProvider>
      <ActionsRegistrar actions={actions}>
        <TooltipProvider>
          <ExportDialog
            exportBackground={background}
            exportFileName={fileName}
            exportFormat={format}
            exportQuality={quality}
            onBackgroundChange={(next) => {
              onBackgroundChange?.(next);
              setBackground(next);
            }}
            onFileNameChange={(next) => {
              onFileNameChange?.(next);
              setFileName(next);
            }}
            onFormatChange={(next) => {
              onFormatChange?.(next);
              setFormat(next);
            }}
            onOpenChange={onOpenChange}
            onQualityChange={(next) => {
              onQualityChange?.(next);
              setQuality(next);
            }}
            onSubmit={onSubmit}
            open={open}
            visit={visit}
          />
        </TooltipProvider>
      </ActionsRegistrar>
    </CanvasActionsProvider>
  );
}

function requestDownloads({ targets }: ExportSubmission, controls: ExportBatchControls): Promise<void> {
  for (const [index, target] of targets.entries()) {
    if (controls.signal.aborted) break;
    controls.onProgress(index, targets.length, index);
    if (controls.signal.aborted) break;
    controls.onDelivery(index, { status: 'download-requested', fileName: target.fileName });
    controls.onProgress(index + 1, targets.length, null);
  }
  return Promise.resolve();
}

type RenderExportOptions = Partial<ExportHarnessProps> & { expandOptions?: boolean };

function renderExportDialog(options: RenderExportOptions = {}) {
  const {
    expandOptions = true,
    actions = createCanvasActions(),
    onOpenChange = vi.fn(),
    onSubmit = vi.fn(requestDownloads),
    ...rest
  } = options;

  const view = render(
    <ExportHarness
      {...rest}
      actions={actions}
      onOpenChange={onOpenChange}
      onSubmit={onSubmit}
    />,
  );

  if (expandOptions) {
    for (const button of screen.queryAllByRole('button').filter((element) => element.hasAttribute('data-export-options-disclosure'))) {
      fireEvent.click(button);
    }
  }
  return { actions, onOpenChange, onSubmit, ...view };
}

async function selectValue(
  user: ReturnType<typeof userEvent.setup>,
  label: string,
  value: string,
) {
  // Format is a set of choice cards; a card's name starts with the format's label.
  if (label === 'Export format') {
    const name = EXPORT_IMAGE_COPY.formatNames[value as keyof typeof EXPORT_IMAGE_COPY.formatNames];
    await user.click(within(screen.getByRole('radiogroup', { name: EXPORT_IMAGE_COPY.formatLabel }))
      .getByRole('radio', { name: new RegExp(`^${name}`, 'u') }));
    return;
  }
  await user.selectOptions(screen.getByRole('combobox', { name: label }), value);
}

async function clickWhenEnabled(user: ReturnType<typeof userEvent.setup>, element: HTMLElement) {
  await waitFor(() => expect((element as HTMLButtonElement).disabled).toBe(false));
  await user.click(element);
}

/**
 * Grows the responsive size queue to `count` targets through the same controls a
 * user has: the quick scales first, then Add size.
 */
async function fillExportQueue(user: ReturnType<typeof userEvent.setup>, count: number) {
  const queueCount = () =>
    Number(screen.getByRole('list', { name: 'Queued export sizes' }).getAttribute('data-export-size-count'));

  for (const quickScale of ['50%', '200%', '300%']) {
    if (queueCount() >= count) {
      break;
    }

    await user.click(screen.getByRole('button', { name: quickScale }));
  }

  while (queueCount() < count) {
    await user.click(screen.getByRole('button', { name: 'Add size' }));
  }
}

beforeEach(() => {
  // These suites pin the full form, which is what Pro opens; ExportDialog.essentials.test.tsx covers the simple form.
  useEditorStore.setState({ experienceMode: 'pro' });
  encodeMocks.isAvifExportSupported.mockReset().mockResolvedValue(false);
  encodeMocks.decodeBlobToImageData.mockReset().mockResolvedValue({
    data: new Uint8ClampedArray(8),
    height: 1,
    width: 2,
  } as ImageData);
  encodeMocks.encodePixelsToBlob.mockReset().mockResolvedValue(
    new Blob([new Uint8Array(2_048)], { type: 'image/jpeg' }),
  );
});

afterEach(() => {
  cleanup();
  localStorage.removeItem('gimpshop:export-last-used:v1');
});

describe('Export delivery safety across changing settings and recovery', () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('strips authored metadata from every delivered target without clearing the form', async () => {
    const user = userEvent.setup({ delay: null });
    const onSubmit = vi.fn(async (_submission: ExportSubmission) => undefined);
    renderExportDialog({ onSubmit });
    await user.click(screen.getByRole('button', { name: /Author and copyright/ }));
    await user.type(screen.getByRole('textbox', { name: 'Author' }), 'Local author');
    await user.selectOptions(screen.getByRole('combobox', { name: EXPORT_FLOW_COPY.metadata }), 'strip-all');
    await user.click(screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    const submission = onSubmit.mock.calls[0]![0] as ExportSubmission;
    expect(submission.metadata).toBeUndefined();
    expect(submission.targets.every((target) => target.metadata === undefined)).toBe(true);
    expect(screen.getByRole('textbox', { name: 'Author' })).toHaveProperty('value', 'Local author');
  });

  it('excludes retained metadata from WebP delivery and restores it when returning to PNG', async () => {
    const user = userEvent.setup({ delay: null });
    const onSubmit = vi.fn(requestDownloads);
    renderExportDialog({ onSubmit });
    await user.click(screen.getByRole('button', { name: /Author and copyright.*Available for PNG/u }));
    await user.type(screen.getByRole('textbox', { name: 'Author' }), 'Example Author');
    await selectValue(user, 'Export format', 'webp');
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    const webp = onSubmit.mock.calls[0]![0];
    expect(webp.format).toBe('webp');
    expect(webp.metadata).toBeUndefined();
    expect(webp.targets[0]).toEqual(expect.objectContaining({ fileName: 'campaign.webp', format: 'webp', metadata: undefined }));
    await user.click(await screen.findByRole('button', { name: EXPORT_COMPLETION_COPY.details }));
    await user.click(screen.getByRole('button', { name: RECEIPT_COPY.configure }));
    await selectValue(user, 'Export format', 'png');
    expect((screen.getByRole('textbox', { name: 'Author' }) as HTMLInputElement).value).toBe('Example Author');
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    const png = onSubmit.mock.calls[1]![0];
    expect(png.metadata).toEqual({ author: 'Example Author' });
    expect(png.targets[0]).toEqual(expect.objectContaining({ fileName: 'campaign.png', format: 'png', metadata: { author: 'Example Author' } }));
  });

  it('submits selection bounds and metadata with native-size 16-bit TIFF', async () => {
    const user = userEvent.setup({ delay: null });
    const actions = createCanvasActions(true);
    vi.mocked(actions.snapshotComposite).mockImplementation(async (options) => options?.scope === 'selection'
      ? { ...createSnapshot(), width: 320, height: 240, sourceWidth: 320, sourceHeight: 240 }
      : createSnapshot());
    const onSubmit = vi.fn(requestDownloads);
    renderExportDialog({ actions, hasSelection: true, initialFormat: 'tiff', onSubmit });
    await user.click(screen.getByRole('radio', { name: 'Selection' }));
    await user.click(screen.getByRole('radio', { name: '16-bit' }));
    await user.click(screen.getByRole('button', { name: /Author and copyright.*Available for TIFF/u }));
    await user.type(screen.getByRole('textbox', { name: 'Author' }), 'Artist');
    await waitFor(() => expect(actions.snapshotComposite).toHaveBeenCalledWith(expect.objectContaining({ scope: 'selection' })));
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    const request = onSubmit.mock.calls[0]![0];
    expect(request).toEqual(expect.objectContaining({ scope: 'selection', format: 'tiff', bitDepth: 16, metadata: { author: 'Artist' } }));
    expect(request.targets).toEqual([expect.objectContaining({ fileName: 'campaign.tif', width: 320, height: 240, scale: 1, bitDepth: 16, metadata: { author: 'Artist' } })]);
  });

  it('never shows an older picture as current: it stays marked as updating, discards a late encoding, and is revoked once replaced', async () => {
    const user = userEvent.setup({ delay: null });
    const createUrl = vi.fn().mockReturnValueOnce('blob:first').mockReturnValueOnce('blob:latest');
    const revokeUrl = vi.fn();
    vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: createUrl, revokeObjectURL: revokeUrl }));
    let release!: (blob: Blob) => void;
    const pending = new Promise<Blob>((resolve) => { release = resolve; });
    const view = renderExportDialog();
    await waitFor(() => expect(screen.getByRole('img', { name: 'Campaign preview' }).getAttribute('src')).toBe('blob:first'));
    encodeMocks.encodePixelsToBlob.mockReturnValueOnce(pending);
    await selectValue(user, 'Export format', 'jpeg');
    await waitFor(() => expect(encodeMocks.encodePixelsToBlob).toHaveBeenCalledTimes(2));
    // The last preview stays on screen only marked as updating, never as the preview of the new settings.
    expect(screen.getByRole('img').getAttribute('src')).toBe('blob:first');
    expect(screen.getByRole('img').getAttribute('data-export-preview-updating')).toBe('true');
    expect(screen.queryByRole('img', { name: 'Campaign preview' })).toBeNull();
    expect(revokeUrl).not.toHaveBeenCalledWith('blob:first');
    await selectValue(user, 'Export format', 'png');
    await waitFor(() => expect(screen.getByRole('img', { name: 'Campaign preview' }).getAttribute('src')).toBe('blob:latest'));
    expect(revokeUrl).toHaveBeenCalledWith('blob:first');
    await act(async () => { release(new Blob(['late'], { type: 'image/jpeg' })); await pending; });
    expect(createUrl).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('img', { name: 'Campaign preview' }).getAttribute('src')).toBe('blob:latest');
    view.unmount();
    expect(revokeUrl).toHaveBeenCalledWith('blob:latest');
  });

  it('revises quality only for never-requested files after a partial delivery', async () => {
    const user = userEvent.setup({ delay: null });
    const onSubmit = vi.fn(async (request: ExportSubmission, controls: ExportBatchControls) => {
      if (onSubmit.mock.calls.length === 1) {
        controls.onDelivery(0, { status: 'download-requested', fileName: request.targets[0]!.fileName });
        controls.onProgress(1, request.targets.length, null);
        return;
      }
      await requestDownloads(request, controls);
    });
    renderExportDialog({ initialFormat: 'jpeg', onSubmit });
    await fillExportQueue(user, 2);
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(2) }));
    await screen.findByRole('alert');
    const original = onSubmit.mock.calls[0]![0];
    expect(original.targets.map((target) => target.quality)).toEqual([0.82, 0.82]);
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Export quality' }), { key: 'ArrowLeft' });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    await clickWhenEnabled(user, screen.getByRole('button', { name: EXPORT_REMAINING_REVISION_COPY.action }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    const revised = onSubmit.mock.calls[1]![0];
    expect(revised.quality).toBe(0.81);
    expect(revised.targets).toEqual([{ ...original.targets[1], quality: 0.81 }]);
    expect(revised.targets.some((target) => target.fileName === original.targets[0]!.fileName)).toBe(false);
  });

  it('retries only undelivered queue entries after a partial failure', async () => {
    const user = userEvent.setup({ delay: null });
    const onSubmit = vi.fn(async (request: ExportSubmission, controls: ExportBatchControls) => {
      if (onSubmit.mock.calls.length === 1) {
        controls.onDelivery(0, { status: 'download-requested', fileName: request.targets[0]!.fileName });
        controls.onProgress(1, request.targets.length, 1);
        controls.onDelivery(1, { status: 'not-requested', fileName: request.targets[1]!.fileName, reason: 'Delivery refused.' });
        throw new Error('Delivery failed before the next file.');
      }
      await requestDownloads(request, controls);
    });
    renderExportDialog({ onSubmit });
    await fillExportQueue(user, 3);
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(3) }));
    await screen.findByRole('alert');
    const first = onSubmit.mock.calls[0]![0];
    expect(screen.getByText(EXPORT_WORKSPACE_COPY.downloadRequested)).toBeTruthy();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: exportRecoveryChoiceLabel(EXPORT_WORKSPACE_COPY.retryFile, first.targets[1]!.fileName) }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    await clickWhenEnabled(user, screen.getByRole('button', { name: EXPORT_WORKSPACE_COPY.remaining }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    expect(onSubmit.mock.calls[1]![0].targets).toEqual(first.targets.slice(1));
    expect(onSubmit.mock.calls[1]![0].sourceExpectation).toBe(first.sourceExpectation);
  });
});
