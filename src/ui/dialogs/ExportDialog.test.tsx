// @vitest-environment jsdom
import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
import { clampNoticeText } from '@/ui/primitives/clampNotice';
import { DRAFT_SUBMIT_HELD_NOTICE } from '@/ui/primitives/useDraftSubmitGuard';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EXPORT_DELIVERY_COPY, ExportRefusal } from '@/lib/export/exportDeliveryOutcome';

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

import { TOGGLE_GROUP_COARSE_FLOOR_CLASS } from '@/ui/primitives/ToggleGroup';

import type { ExportPreviewPixelsRequest } from '@/ui/canvas/hooks/useCompositeExport';
import { exportEstimateEligibility, exportTargetValidationError, formatExportBytes } from '@/lib/export/workspace';
import { EXPORT_CODEC_COPY } from '@/lib/export/exportCodecCopy';
import { QUICK_EXPORT_PRESETS, loadLastExportPreset, loadQuickExportPresets, saveLastExportPreset, type QuickExportPreset } from '@/lib/export/quickPresets';
import { dimensionText } from '@/lib/shell/copyFormat';
import { ExportDialog } from './ExportDialog';
import { exportByteLimitDefault } from './ExportByteLimitPanel';
import { EXPORT_FLOW_COPY, exportFillNote } from './exportFlowCopy';
import { EXPORT_WORKSPACE_COPY, exportActionLabel, exportFooterSummary, exportPrimaryActionLabel, exportQueueEditLabel, exportSelectedActionLabel, exportSelectedFileSummary, exportRecoveryChoiceLabel } from './exportWorkspaceCopy';
import { EXPORT_BYTE_LIMIT_COPY, exportByteLimitEstimate, exportByteLimitPreview, exportByteLimitSummary } from './exportByteLimitCopy';
import { EXPORT_ENCODING_COMPARISON_OWNER_COPY } from './exportEncodingComparisonOwnerCopy';
import { EXPORT_ENCODING_COMPARISON_COPY } from './export-comparison-lazy/exportEncodingComparisonCopy';
import { EXPORT_FORMAT_SET_COPY, exportCompanionFormatLabel as exportFormatSetCompanion } from './exportFormatSetCopy';
import { EXPORT_PRESET_INVENTORY_COPY } from './exportPresetInventoryCopy';
import { EXPORT_DELIVERY_RECEIPT_OWNER_COPY as RECEIPT_COPY } from './exportDeliveryReceiptOwnerCopy';
import { EXPORT_SOURCE_REVIEW_COPY } from './exportSourceReviewCopy';
import { EXPORT_WIDTH_SET_OWNER_COPY } from './exportWidthSetOwnerCopy';
import { EXPORT_WIDTH_SET_COPY, exportWidthSetApplied, exportWidthSetUpscale } from './export-size-set-lazy/exportWidthSetCopy';
import { EXPORT_REMAINING_REVISION_COPY, exportRemainingRevisionSummary } from './exportRemainingRevisionCopy';
import { exportSettingSummary } from './exportWorkspaceCopy';
import { EXPORT_COMPLETION_COPY, exportCompletedFileLine } from './exportCompletionCopy';
import { EXPORT_MORE_OPTIONS_LABEL } from './exportMoreOptions';
import type { ExportSubmission } from './exportWorkspaceModel';
import { ExportSourceChangedError, exportSourceMatches } from '@/lib/export/exportSource';
import { OPEN_PROJECTS_FOR_STORAGE, STORAGE_FULL_OPERATION, StorageFullError } from '@/lib/platform/storageFullCopy';
import { createBlankDocument } from '@/model/Document';
import { createFullSelection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { EXPORT_DEEP_COLOR_TOOLTIP } from './exportDeepColorCopy';
import {
  EXPORT_PREVIEW_LOADING_LABEL,
  EXPORT_PREVIEW_SOURCE_ERROR_LABEL,
  EXPORT_PREVIEW_SOURCE_TOO_LARGE_LABEL,
  EXPORT_PREVIEW_SOURCE_UNSUPPORTED_LABEL,
} from './exportPreviewCopy';
import { EXPORT_BATCH_ENCODING_LABEL, EXPORT_BATCH_STOP_LABEL, exportBatchEncodingLabel, exportBatchFailureMessage, exportBatchOutcomeMessage, type ExportBatchControls } from './exportBatchCopy';
import type { EncodeOptions, PixelBuffer } from '@/lib/export/encode';
import type { ExportBackground } from '@/lib/export/summary';
import { installPlatformHost, webPlatformHost } from '@/lib/platform/host/platformHost';
import { contrastRatio, TEXT_CONTRAST_FLOOR } from '@/lib/platform/appearance';
import {
  CanvasActionsProvider,
  type CanvasActions,
  useCanvasActionsRegistry,
} from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, dialogSurfaceClass } from '@/ui/primitives/dialogLayout';
import { passTime, skippableClock } from '@/test/skippableClock';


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
  /**
   * Export opens on the last-used settings, else the Web preset. Most cases pin
   * behaviour from a known starting state, so by default the harness stands in for a
   * device that last exported the initial format at full size; `firstExport` leaves
   * storage empty so the dialog opens on Web.
   */
  firstExport?: boolean;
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
  firstExport = false,
  onBackgroundChange,
  onFileNameChange,
  onFormatChange,
  onOpenChange,
  onQualityChange,
  onSubmit,
  open = true,
}: ExportHarnessProps) {
  const [visit] = useState(() => {
    if (!firstExport && !loadLastExportPreset()) {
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

it('switches the shown white matte to PNG only on explicit request', async () => {
  const user = userEvent.setup({ delay: null });
  const onBackgroundChange = vi.fn();
  const { onSubmit } = renderExportDialog({ initialFormat: 'jpeg', onBackgroundChange });

  expect(screen.getByText(EXPORT_CODEC_COPY.lossyWhite)).toBeTruthy();
  expect(chosenFormat()).toBe('jpeg');
  await user.click(screen.getByRole('button', { name: EXPORT_CODEC_COPY.useWhitePng }));
  expect(chosenFormat()).toBe('png');
  expect(formatCard('png').getAttribute('aria-checked')).toBe('true');
  expect(onBackgroundChange).toHaveBeenLastCalledWith('white');
  expect(screen.queryByText(EXPORT_CODEC_COPY.lossyWhite)).toBeNull();
  expect(onSubmit).not.toHaveBeenCalled();
});

it('switches lossy WebP to full quality without starting an export', async () => {
  const user = userEvent.setup({ delay: null });
  const onQualityChange = vi.fn();
  const { onSubmit } = renderExportDialog({ initialFormat: 'webp', initialQuality: 0.90, onQualityChange });

  expect(screen.getByText(EXPORT_CODEC_COPY.lossyTones)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: EXPORT_CODEC_COPY.useLosslessWebp }));
  expect(onQualityChange).toHaveBeenLastCalledWith(1);
  expect(screen.getByText(EXPORT_CODEC_COPY.losslessQuality)).toBeTruthy();
  expect(screen.queryByText(EXPORT_CODEC_COPY.lossyTones)).toBeNull();
  expect(onSubmit).not.toHaveBeenCalled();
});

/** Scale, Width and Height sit under one size disclosure beside Long edge; open it before reading them. */
function sizeField(name: string): HTMLInputElement {
  const more = screen.queryByRole('button', { name: EXPORT_FLOW_COPY.moreSizes });
  if (more?.getAttribute('aria-expanded') === 'false') fireEvent.click(more);
  return screen.getByRole<HTMLInputElement>('spinbutton', { name });
}

/** The format cards; their group is named by its visible label. */
const formatCards = () => screen.getByRole('radiogroup', { name: EXPORT_IMAGE_COPY.formatLabel });
/** The card for one format: its name starts with the format's label, then its trait line. */
const formatCard = (format: string) => within(formatCards()).getByRole('radio', {
  name: new RegExp(`^${EXPORT_IMAGE_COPY.formatNames[format as keyof typeof EXPORT_IMAGE_COPY.formatNames]}`, 'u'),
});
/** The format the dialog shows as chosen. */
const chosenFormat = () => document.querySelector('[data-export-format-cards]')?.getAttribute('data-export-format-cards');

async function selectValue(
  user: ReturnType<typeof userEvent.setup>,
  label: string,
  value: string,
) {
  // Format is a set of choice cards (a radiogroup); every other choice here is a Select.
  if (label === 'Export format') {
    // The print and archive formats are the "Other format" Select under the cards.
    if (['tiff', 'bmp', 'pdf'].includes(value)) return selectValue(user, EXPORT_IMAGE_COPY.otherFormat, value);
    await user.click(formatCard(value));
    return;
  }
  const control = screen.getByRole('combobox', { name: label });
  // The shared Select renders a trigger button plus Radix's hidden native select; a native control is its own target.
  const native = control instanceof HTMLSelectElement ? control : control.parentElement?.querySelector('select');
  await user.selectOptions(native!, value);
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
    await user.click(screen.getByRole('button', { name: 'Add Size' }));
  }
}

/**
 * The second `onSubmit` argument is the run's control channel — progress
 * reporting plus the file-boundary abort signal. Matched by shape so the
 * argument assertions above stay about the export request itself.
 */
function submitControls() {
  return expect.objectContaining({
    onProgress: expect.any(Function),
    onDelivery: expect.any(Function),
    signal: expect.objectContaining({ aborted: expect.any(Boolean) }),
  });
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
  localStorage.removeItem('gimpshop:export-quick-presets:v1');
  localStorage.removeItem('gimpshop:export-last-used:v1');
});

it('keeps an in-flight export preview through a thumbnail refresh', async () => {
  const actions = createCanvasActions();
  let finish!: (snapshot: ReturnType<typeof createSnapshot>) => void;
  vi.mocked(actions.snapshotComposite).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const props = { actions, onOpenChange: vi.fn(), onSubmit: vi.fn() };
  const { rerender } = render(<ExportHarness {...props} />);
  await waitFor(() => expect(actions.snapshotComposite).toHaveBeenCalledOnce());
  rerender(<ExportHarness {...props} actions={{ ...actions, documentTabs: [] }} />);
  await act(async () => finish(createSnapshot()));
  await waitFor(() => expect(screen.queryAllByText(EXPORT_PREVIEW_LOADING_LABEL)).toHaveLength(0));
  expect(actions.snapshotComposite).toHaveBeenCalledOnce();
});

describe('ExportDialog', () => {
  const rememberedJpeg: QuickExportPreset = {
    id: 'last-used', name: EXPORT_FLOW_COPY.lastUsed, format: 'jpeg', quality: 0.82,
    background: 'white', metadataPolicy: 'strip-location', size: { kind: 'long-edge', pixels: 1_200 },
  };

  it('loads legacy Last used settings without admitting another photo’s authored metadata', async () => {
    const user = userEvent.setup({ delay: null });
    localStorage.setItem('gimpshop:export-last-used:v1', JSON.stringify({
      ...rememberedJpeg, sourceName: 'Campaign', metadataPolicy: 'keep',
      metadata: { author: 'Previous author', copyright: 'Previous rights', description: 'Previous description' },
    }));
    try {
      const { onSubmit } = renderExportDialog({ initialFormat: 'jpeg' });
      expect(screen.getByRole('combobox', { name: EXPORT_FLOW_COPY.presets })).toHaveProperty('value', 'last-used');
      expect(screen.getByRole('combobox', { name: EXPORT_FLOW_COPY.metadata })).toHaveProperty('value', 'keep');
      await user.click(screen.getByRole('button', { name: /^Author and copyright/u }));
      expect(screen.getByRole('textbox', { name: 'Author' })).toHaveProperty('value', '');
      expect(screen.getByRole('textbox', { name: 'Copyright' })).toHaveProperty('value', '');
      expect(screen.getByRole('textbox', { name: 'Description' })).toHaveProperty('value', '');

      await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
      expect(vi.mocked(onSubmit).mock.calls[0]?.[0].targets).toMatchObject([{ format: 'jpeg', metadata: undefined }]);
    } finally {
      localStorage.removeItem('gimpshop:export-last-used:v1');
    }
  });

  it.each([
    { dismissal: 'Cancel', button: 'Cancel' },
    { dismissal: 'Close', button: EXPORT_IMAGE_COPY.close },
    { dismissal: 'Escape', button: null },
  ])('discards size and preset changes after $dismissal before exporting the next photo', async ({ button }) => {
    const user = userEvent.setup({ delay: null });
    const onSubmit = vi.fn(requestDownloads);
    const onOpenChange = vi.fn();
    const props = {
      actions: createCanvasActions(), initialFormat: 'jpeg' as const, onOpenChange, onSubmit,
      documentWidth: 1_000, documentHeight: 1_000,
    };
    const view = render(<ExportHarness {...props} />);
    const width = () => sizeField(EXPORT_WORKSPACE_COPY.width);
    const preset = () => screen.getByRole('combobox', { name: EXPORT_FLOW_COPY.presets });

    await selectValue(user, EXPORT_FLOW_COPY.presets, 'jpeg');
    await user.click(width());
    fireEvent.change(width(), { target: { value: '600' } });
    await user.tab();
    expect(sizeField(EXPORT_WORKSPACE_COPY.height)).toHaveProperty('value', '600');
    await waitFor(() => expect(encodeMocks.encodePixelsToBlob).toHaveBeenLastCalledWith(
      expect.anything(), expect.objectContaining({ scale: 0.6 }),
    ));
    if (button) await user.click(screen.getByRole('button', { name: button }));
    else {
      await user.click(screen.getByRole('textbox', { name: 'File name' }));
      await user.keyboard('{Escape}');
    }
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
    expect(onSubmit).not.toHaveBeenCalled();

    view.rerender(<ExportHarness {...props} open={false} />);
    act(() => useEditorStore.getState().setDocument(createBlankDocument(1_000, 1_000, 'Second photo')));
    view.rerender(<ExportHarness {...props} />);
    expect(width()).toHaveProperty('value', '1000');
    // Reopens on the saved last-used settings, not on the discarded edits.
    expect(preset()).toHaveProperty('value', 'last-used');
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    expect(onSubmit.mock.calls[0]?.[0].targets).toMatchObject([{ width: 1_000, height: 1_000, scale: 1, format: 'jpeg' }]);
  });

  it('opens a first export on the Web preset and submits exactly what choosing Web by hand does', async () => {
    const user = userEvent.setup({ delay: null });
    const first = renderExportDialog({ firstExport: true, documentWidth: 4000, documentHeight: 3000 });
    const preset = () => screen.getByRole<HTMLSelectElement>('combobox', { name: EXPORT_FLOW_COPY.presets });
    expect(preset().value).toBe('web');
    expect(chosenFormat()).toBe('jpeg');
    expect(screen.getByRole('spinbutton', { name: EXPORT_FLOW_COPY.longEdge })).toHaveProperty('value', '2048');
    expect(screen.getByRole('status', { name: EXPORT_FLOW_COPY.outputSize }).textContent).toBe(dimensionText(2048, 1536));
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    const opened = vi.mocked(first.onSubmit).mock.calls[0]?.[0].targets;
    expect(opened).toMatchObject([{ format: 'jpeg', width: 2048, height: 1536, quality: 0.82, background: 'white' }]);
    first.unmount();
    localStorage.removeItem('gimpshop:export-last-used:v1');

    const chosen = renderExportDialog({ documentWidth: 4000, documentHeight: 3000 });
    expect(preset().value).toBe('last-used');
    await selectValue(user, EXPORT_FLOW_COPY.presets, 'web');
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    expect(vi.mocked(chosen.onSubmit).mock.calls[0]?.[0].targets).toEqual(opened);
  });

  it('opens on the last-used settings rather than Web when there are some', () => {
    saveLastExportPreset({ id: 'last-used', name: 'Last used', format: 'webp', quality: 0.7, background: 'transparent', metadataPolicy: 'strip-all', size: { kind: 'full' } });
    renderExportDialog({ firstExport: true });
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: EXPORT_FLOW_COPY.presets }).value).toBe('last-used');
    expect(chosenFormat()).toBe('webp');
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: EXPORT_FLOW_COPY.metadata }).value).toBe('strip-all');
  });

  it('ignores legacy autosaved drafts, while remembering per-format edits during the current visit', async () => {
    const user = userEvent.setup({ delay: null });
    localStorage.setItem('gimpshop:export-last:jpeg', JSON.stringify({
      quality: 0.65, scale: 0.6, background: 'black', metadataPolicy: 'strip-all',
    }));
    renderExportDialog({ initialFormat: 'jpeg', documentWidth: 1_000, documentHeight: 1_000 });
    const width = () => sizeField(EXPORT_WORKSPACE_COPY.width);
    const metadata = () => screen.getByRole('combobox', { name: EXPORT_FLOW_COPY.metadata });
    expect(width()).toHaveProperty('value', '1000');
    expect(metadata()).toHaveProperty('value', 'strip-location');

    await user.click(width());
    fireEvent.change(width(), { target: { value: '700' } });
    await user.tab();
    await selectValue(user, EXPORT_FLOW_COPY.metadata, 'strip-all');
    await selectValue(user, 'Export format', 'png');
    await selectValue(user, EXPORT_FLOW_COPY.metadata, 'strip-location');
    await selectValue(user, 'Export format', 'jpeg');
    expect(width()).toHaveProperty('value', '700');
    expect(metadata()).toHaveProperty('value', 'strip-all');
  });

  it('gives the Export action the same filled primary every other dialog uses', () => {
    renderExportDialog();
    const primary = document.querySelector<HTMLButtonElement>('button[type="submit"]');

    expect(primary?.className).toContain(DIALOG_SUBMIT_BUTTON_CLASS);
    expect(primary?.className).not.toContain('bg-accent-muted');
  });

  it('lifts Cancel like every other dialog footer and does not repeat the preset label inside its select', () => {
    renderExportDialog();
    const cancel = screen.getByRole('button', { name: /Cancel/u });

    expect(cancel.className).toBe(DIALOG_CANCEL_BUTTON_CLASS);
    // Matches every other dialog footer (DIALOG_PINNED_FOOTER_CLASS): bg-dialog-footer with a hairline divider.
    expect(cancel.closest('footer')!.className).toContain('bg-dialog-footer ');
    expect(cancel.closest('footer')!.className).not.toContain('bg-panel-raised');
    const preset = screen.getByRole('combobox', { name: EXPORT_FLOW_COPY.presets });
    expect(preset.textContent).not.toContain(EXPORT_FLOW_COPY.presets);
  });

  it('opens with a fresh queue and no preset selected while retaining an explicitly saved preset', async () => {
    const user = userEvent.setup({ delay: null });
    const actions = createCanvasActions();
    const onOpenChange = vi.fn();
    const props = { actions, onOpenChange, onSubmit: vi.fn(requestDownloads) };
    const view = renderExportDialog(props);
    await fillExportQueue(user, 2);
    await user.type(screen.getByRole('textbox', { name: EXPORT_WORKSPACE_COPY.presetName }), 'Two sizes');
    await user.click(screen.getByRole('button', { name: EXPORT_WORKSPACE_COPY.save }));
    const inventory = () => screen.getByRole('combobox', { name: EXPORT_PRESET_INVENTORY_COPY.label });
    const saved = () => within(inventory()).getByRole('option', { name: /Two sizes/u });
    expect((saved() as HTMLOptionElement).selected).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
    view.rerender(<ExportHarness {...props} open={false} />);
    view.rerender(<ExportHarness {...props} />);
    const disclosure = screen.getByRole('button', { name: EXPORT_WORKSPACE_COPY.presetOptions });
    if (disclosure.getAttribute('aria-expanded') === 'false') await user.click(disclosure);

    expect((saved() as HTMLOptionElement).selected).toBe(false);
    expect(screen.getByRole('textbox', { name: EXPORT_WORKSPACE_COPY.presetName })).toHaveProperty('value', '');
    expect(screen.getByRole('button', { name: exportSelectedActionLabel(1) })).toBeTruthy();
    await user.selectOptions(inventory(), saved());
    expect(screen.getByRole('button', { name: exportSelectedActionLabel(2) })).toBeTruthy();
  });

  it('applies the remembered long edge once per visit and preserves edits on source refresh', async () => {
    const user = userEvent.setup({ delay: null });
    const actions = createCanvasActions();
    const onSubmit = vi.fn(requestDownloads);
    const props = { actions, onOpenChange: vi.fn(), onSubmit, documentWidth: 2_000, documentHeight: 1_341 };
    const view = render(<ExportHarness {...props} />);
    const expectSize = (width: number, height: number, scale: number) => {
      expect(screen.getByRole('combobox', { name: EXPORT_FLOW_COPY.presets })).toHaveProperty('value', 'last-used');
      expect(sizeField(EXPORT_WORKSPACE_COPY.scale)).toHaveProperty('value', String(scale));
      expect(sizeField(EXPORT_WORKSPACE_COPY.width)).toHaveProperty('value', String(width));
      expect(sizeField(EXPORT_WORKSPACE_COPY.height)).toHaveProperty('value', String(height));
      expect(screen.getByRole('region', { name: 'Live export preview' }).textContent).toContain(dimensionText(width, height));
    };

    expect(saveLastExportPreset(rememberedJpeg)).toBe(true);
    try {
      view.rerender(<ExportHarness {...props} open={false} />);
      view.rerender(<ExportHarness {...props} />);
      expectSize(1_200, 805, 60);
      const scale = sizeField(EXPORT_WORKSPACE_COPY.scale);
      await user.click(scale);
      fireEvent.change(scale, { target: { value: '50' } });
      await user.tab();
      expect(sizeField(EXPORT_WORKSPACE_COPY.width)).toHaveProperty('value', '1000');
      act(() => useEditorStore.getState().setDocument({ ...useEditorStore.getState().document! }));
      await user.click(screen.getByRole('button', { name: EXPORT_SOURCE_REVIEW_COPY.refresh }));
      expect(sizeField(EXPORT_WORKSPACE_COPY.scale)).toHaveProperty('value', '50');
      expect(sizeField(EXPORT_WORKSPACE_COPY.width)).toHaveProperty('value', '1000');
      view.rerender(<ExportHarness {...props} open={false} />);
      act(() => useEditorStore.getState().setDocument(createBlankDocument(1_000, 1_000, 'Second photo')));
      view.rerender(<ExportHarness {...props} />);
      expectSize(1_000, 1_000, 100);
      await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
      expect(onSubmit.mock.calls[0]?.[0].targets[0]).toMatchObject({ width: 1_000, height: 1_000, scale: 1 });
    } finally {
      localStorage.removeItem('gimpshop:export-last-used:v1');
    }
  });

  it.each(['reopen', 'reselect'] as const)('restores the Last used byte limit on %s and submits it after scaling', async (route) => {
    const user = userEvent.setup({ delay: null });
    const onSubmit = vi.fn(requestDownloads);
    const props = { actions: createCanvasActions(), onOpenChange: vi.fn(), onSubmit };
    const view = render(<ExportHarness {...props} />);
    expect(saveLastExportPreset({ ...rememberedJpeg, quality: 0.92, size: { kind: 'full' }, maxBytes: 230_000 })).toBe(true);
    try {
      if (route === 'reopen') {
        view.rerender(<ExportHarness {...props} open={false} />);
        view.rerender(<ExportHarness {...props} />);
      } else {
        view.rerender(<ExportHarness {...props} />);
        await selectValue(user, EXPORT_FLOW_COPY.presets, 'last-used');
      }
      expect(screen.getByRole('combobox', { name: EXPORT_FLOW_COPY.presets })).toHaveProperty('value', 'last-used');
      const limitPanel = screen.getByRole('button', { name: EXPORT_WORKSPACE_COPY.batchOptions });
      if (limitPanel.getAttribute('aria-expanded') === 'false') await user.click(limitPanel);
      const limitEnabled = screen.getByRole<HTMLInputElement>('checkbox', { name: EXPORT_BYTE_LIMIT_COPY.enable });
      expect(limitEnabled.checked).toBe(true);
      expect(screen.getByRole('textbox', { name: EXPORT_BYTE_LIMIT_COPY.value })).toHaveProperty('value', '230000');
      expect(screen.getByRole('combobox', { name: EXPORT_BYTE_LIMIT_COPY.unit })).toHaveProperty('value', 'bytes');

      const scale = sizeField(EXPORT_WORKSPACE_COPY.scale);
      await user.click(scale);
      fireEvent.change(scale, { target: { value: '200' } });
      await user.tab();
      await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
      expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
        maxBytes: 230_000, quality: 0.92,
        targets: [{ format: 'jpeg', scale: 2, width: 2_400, height: 1_600, maxBytes: 230_000 }],
      });
    } finally {
      localStorage.removeItem('gimpshop:export-last-used:v1');
    }
  });

  it.each(['png', 'jpeg'] as const)('clears a remembered Last used byte limit when switching to %s so Export succeeds', async (nextPreset) => {
    const user = userEvent.setup({ delay: null });
    const onSubmit = vi.fn(requestDownloads);
    expect(saveLastExportPreset({ ...rememberedJpeg, quality: 0.92, size: { kind: 'full' }, maxBytes: 200_000 })).toBe(true);
    try {
      renderExportDialog({ onSubmit });
      expect(screen.getByRole('combobox', { name: EXPORT_FLOW_COPY.presets })).toHaveProperty('value', 'last-used');
      const limitPanel = screen.getByRole('button', { name: EXPORT_WORKSPACE_COPY.batchOptions });
      if (limitPanel.getAttribute('aria-expanded') === 'false') await user.click(limitPanel);
      const limitEnabled = screen.getByRole<HTMLInputElement>('checkbox', { name: EXPORT_BYTE_LIMIT_COPY.enable });
      expect(limitEnabled.checked).toBe(true);

      await selectValue(user, EXPORT_FLOW_COPY.presets, nextPreset);

      expect(limitEnabled.checked).toBe(false);
      expect(screen.getByText(EXPORT_BYTE_LIMIT_COPY.unlimited)).toBeTruthy();
      await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
      expect(onSubmit).toHaveBeenCalledOnce();
      expect(onSubmit.mock.calls[0]?.[0].format).toBe(nextPreset);
      expect(onSubmit.mock.calls[0]?.[0].maxBytes).toBeUndefined();
      expect(onSubmit.mock.calls[0]?.[0].targets[0]?.maxBytes).toBeUndefined();
    } finally {
      localStorage.removeItem('gimpshop:export-last-used:v1');
    }
  });

  it('rounds the measured size up to a round limit the export already meets', () => {
    expect(exportByteLimitDefault(null)).toEqual({ value: '1', unit: 'MB' });
    expect(exportByteLimitDefault(687_123)).toEqual({ value: '700', unit: 'kB' });
    expect(exportByteLimitDefault(700_000)).toEqual({ value: '700', unit: 'kB' });
    expect(exportByteLimitDefault(42_100)).toEqual({ value: '50', unit: 'kB' });
    expect(exportByteLimitDefault(3_400)).toEqual({ value: '4', unit: 'kB' });
    expect(exportByteLimitDefault(12)).toEqual({ value: '1', unit: 'kB' });
    expect(exportByteLimitDefault(999_500)).toEqual({ value: '1', unit: 'MB' });
    expect(exportByteLimitDefault(2_300_000)).toEqual({ value: '3', unit: 'MB' });
  });

  it('fills a visible, editable maximum size when the limit is ticked, so Export stays enabled', async () => {
    const user = userEvent.setup({ delay: null });
    const onSubmit = vi.fn(requestDownloads);
    renderExportDialog({ onSubmit });
    const limitPanel = screen.getByRole('button', { name: EXPORT_WORKSPACE_COPY.batchOptions });
    if (limitPanel.getAttribute('aria-expanded') === 'false') await user.click(limitPanel);
    await user.click(screen.getByRole('checkbox', { name: EXPORT_BYTE_LIMIT_COPY.enable }));

    const field = screen.getByRole<HTMLInputElement>('textbox', { name: EXPORT_BYTE_LIMIT_COPY.value });
    expect(field.value).toMatch(/^[1-9]\d*$/u);
    expect(screen.queryByText(EXPORT_BYTE_LIMIT_COPY.invalid)).toBeNull();
    const unit = (screen.getByRole('combobox', { name: EXPORT_BYTE_LIMIT_COPY.unit }) as HTMLSelectElement).value;
    const maxBytes = Number(field.value) * (unit === 'MB' ? 1_000_000 : unit === 'kB' ? 1_000 : 1);

    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    expect(onSubmit.mock.calls[0]?.[0].maxBytes).toBe(maxBytes);
  });

  it('lines the header up with the body: same left inset as the preset row and the columns', () => {
    renderExportDialog();
    const leftInset = (element: Element | null) => (element?.className.match(/(?:^|\s)(?:pl|px)-(\d+(?:\.\d+)?)(?=\s|$)/u) ?? [])[1];
    const header = screen.getByRole('heading', { name: EXPORT_IMAGE_COPY.title }).closest('[class*="justify-between"]');
    const presetRow = screen.getByRole('combobox', { name: EXPORT_FLOW_COPY.presets }).closest('section');
    const columns = screen.getByRole('region', { name: 'Live export preview' }).parentElement;
    // 16 px (px-4): the body, its header and the footer share one inset.
    expect(leftInset(presetRow)).toBe('4');
    expect(leftInset(columns)).toBe('4');
    expect(leftInset(header)).toBe(leftInset(presetRow));
  });

  it('keeps the last maximum size when the limit is unticked and ticked again', async () => {
    const user = userEvent.setup({ delay: null });
    renderExportDialog();
    const limitPanel = screen.getByRole('button', { name: EXPORT_WORKSPACE_COPY.batchOptions });
    if (limitPanel.getAttribute('aria-expanded') === 'false') await user.click(limitPanel);
    const limit = screen.getByRole('checkbox', { name: EXPORT_BYTE_LIMIT_COPY.enable });
    await user.click(limit);
    const field = screen.getByRole<HTMLInputElement>('textbox', { name: EXPORT_BYTE_LIMIT_COPY.value });
    await user.clear(field);
    await user.type(field, '9');
    await user.click(limit);
    await user.click(limit);
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: EXPORT_BYTE_LIMIT_COPY.value }).value).toBe('9');
  });

  it('applies a Last used preset saved without a byte limit', async () => {
    const user = userEvent.setup({ delay: null });
    const onSubmit = vi.fn(requestDownloads);
    expect(saveLastExportPreset(rememberedJpeg)).toBe(true);
    try {
      renderExportDialog({ onSubmit });
      await selectValue(user, EXPORT_FLOW_COPY.presets, 'jpeg');
      const limitEnabled = screen.getByRole<HTMLInputElement>('checkbox', { name: EXPORT_BYTE_LIMIT_COPY.enable });
      await user.click(limitEnabled);
      await user.clear(screen.getByRole('textbox', { name: EXPORT_BYTE_LIMIT_COPY.value }));
      await user.type(screen.getByRole('textbox', { name: EXPORT_BYTE_LIMIT_COPY.value }), '2');
      await selectValue(user, EXPORT_FLOW_COPY.presets, 'last-used');
      expect(limitEnabled.checked).toBe(false);
      expect(screen.getByText(EXPORT_BYTE_LIMIT_COPY.unlimited)).toBeTruthy();
      await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
      expect(onSubmit.mock.calls[0]?.[0].maxBytes).toBeUndefined();
      expect(onSubmit.mock.calls[0]?.[0].targets[0]?.maxBytes).toBeUndefined();
    } finally {
      localStorage.removeItem('gimpshop:export-last-used:v1');
    }
  });

  it('opens a remembered scale past the memory limit at the largest size that saves, and says so', async () => {
    const user = userEvent.setup({ delay: null });
    expect(saveLastExportPreset({ ...rememberedJpeg, size: { kind: 'scale', value: 8 } })).toBe(true);
    try {
      const { onSubmit } = renderExportDialog({ documentWidth: 2_000, documentHeight: 1_341, expandOptions: false });
      expect(exportTargetValidationError(2_000, 1_341, 8)).toContain('too large for this device');
      const width = Number(sizeField(EXPORT_WORKSPACE_COPY.width).value), height = Number(sizeField(EXPORT_WORKSPACE_COPY.height).value);
      expect(width).toBeGreaterThan(14_000);
      expect(screen.getByRole('region', { name: 'Live export preview' }).textContent).toContain(dimensionText(width, height));
      expect(screen.getByText(clampNoticeText(EXPORT_FLOW_COPY.longEdge, 16_000, width, 'px'))).toBeTruthy();
      expect(loadLastExportPreset()?.size).toEqual({ kind: 'scale', value: 8 });
      const exportButton = screen.getByRole('button', { name: exportSelectedActionLabel(1) });
      expect(exportButton).toHaveProperty('disabled', false);
      await user.click(exportButton);
      expect(onSubmit).toHaveBeenCalledTimes(1);
    } finally {
      localStorage.removeItem('gimpshop:export-last-used:v1');
    }
  });

  it('reduces a WebP to a side WebP can hold', () => {
    renderExportDialog({ documentWidth: 16_384, documentHeight: 1_000, initialFormat: 'webp', initialQuality: 0.82 });
    const width = Number(sizeField(EXPORT_WORKSPACE_COPY.width).value);
    expect(width).toBe(16_382);
    expect(screen.getByText(clampNoticeText(EXPORT_FLOW_COPY.longEdge, 16_384, width, 'px'))).toBeTruthy();
  });

  it('keeps Export ready when two sizes both shrink to what WebP can hold, and says they became one', async () => {
    const user = userEvent.setup({ delay: null });
    const { onSubmit } = renderExportDialog({ documentWidth: 8_200, documentHeight: 1_000, initialFormat: 'png' });
    await user.click(screen.getByRole('button', { name: '200%' }));
    await user.click(screen.getByRole('button', { name: '300%' }));
    expect(screen.getByRole('button', { name: exportSelectedActionLabel(3) })).toBeTruthy();
    await selectValue(user, 'Export format', 'webp');
    const kept = Number(sizeField(EXPORT_WORKSPACE_COPY.width).value);
    expect(kept).toBeGreaterThan(16_380);
    expect(screen.getByText(clampNoticeText(EXPORT_FLOW_COPY.longEdge, 16_400, kept, 'px') + ' 2 sizes came out the same, so they are now one.')).toBeTruthy();
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(2) }));
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('fits an area larger than the canvas whose WebP preview was refused for its size, instead of stopping at the failed preview', async () => {
    const user = userEvent.setup({ delay: null });
    const originalCreate = URL.createObjectURL, originalRevoke = URL.revokeObjectURL;
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:preview'), revokeObjectURL: vi.fn() });
    class PreviewWorker {
      onmessage: ((event: { data: object }) => void) | null = null;
      onerror: (() => void) | null = null;
      terminate = vi.fn();
      postMessage({ id, options }: { id: number; options: EncodeOptions }) {
        queueMicrotask(() => this.onmessage?.({ data: (options.scale ?? 1) > 0.9999
          ? { id, error: EXPORT_DELIVERY_COPY.webpTooLarge } : { id, blob: new Blob(['x'], { type: 'image/webp' }) } }));
      }
    }
    vi.stubGlobal('Worker', PreviewWorker);
    const actions = createCanvasActions();
    actions.readExportPreviewPixels = vi.fn(async (): Promise<PixelBuffer> => ({ width: 16_384, height: 10, data: new Uint8Array(4) }));
    try {
      renderExportDialog({ actions, documentWidth: 1_000, documentHeight: 10, hasSelection: true, initialFormat: 'webp' });
      await user.click(screen.getByRole('radio', { name: 'Selection' }));
      await waitFor(() => expect(sizeField(EXPORT_WORKSPACE_COPY.width).value).toBe('16382'));
      expect(screen.queryByText(EXPORT_WORKSPACE_COPY.previewFailed)).toBeNull();
    } finally {
      cleanup(); vi.unstubAllGlobals();
      Object.assign(URL, { createObjectURL: originalCreate, revokeObjectURL: originalRevoke });
    }
  });

  it('fits a bounded whole-image preview and offers a native region without encoding the full photograph', async () => {
    const user = userEvent.setup({ delay: null });
    const originalCreate = URL.createObjectURL, originalRevoke = URL.revokeObjectURL;
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:region'), revokeObjectURL: vi.fn() });
    class PreviewWorker {
      onmessage: ((event: { data: { id: number; blob: Blob; estimate?: number } }) => void) | null = null;
      onerror: (() => void) | null = null;
      terminate = vi.fn();
      postMessage(request: { id: number; sample?: unknown }) {
        queueMicrotask(() => this.onmessage?.({ data: { id: request.id,
          blob: new Blob([new Uint8Array(request.sample ? 1000 : 2000)], { type: 'image/png' }),
          ...(request.sample ? { estimate: 800_000 } : {}) } }));
      }
    }
    vi.stubGlobal('Worker', PreviewWorker);
    let finishRead!: (pixels: PixelBuffer) => void;
    const actions = createCanvasActions();
    actions.readExportPreviewPixels = vi.fn(async (request: ExportPreviewPixelsRequest): Promise<PixelBuffer | null> => request.rects
      ? { width: 1536, height: 1536, data: new Uint8Array(4) } : request.rect
      ? { width: request.rect.w, height: request.rect.h, data: new Uint8Array(request.rect.w * request.rect.h * 4) }
      : new Promise<PixelBuffer>(resolve => { finishRead = resolve; }));
    try {
      renderExportDialog({ actions, documentWidth: 6000, documentHeight: 4000 });
      const fit = screen.getByRole('radio', { name: EXPORT_FLOW_COPY.fit });
      expect(fit.getAttribute('aria-checked')).toBe('true');
      const whole = await screen.findByRole('img', { name: 'Campaign ' + EXPORT_FLOW_COPY.wholeSourcePreview.toLowerCase() });
      expect(whole.getAttribute('src')).toBe(createSnapshot().dataUrl);
      expect(screen.getByTestId('export-preview-source').getAttribute('data-export-preview-source')).toBe('source');
      expect(screen.getByText(EXPORT_FLOW_COPY.regionEstimate)).toBeTruthy();
      expect(screen.getByText('≈ ' + formatExportBytes(800_000))).toBeTruthy();
      expect(actions.snapshotComposite).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ maxEdge: 960, scope: 'document' }));
      expect(finishRead).toBeUndefined();
      expect(vi.mocked(actions.readExportPreviewPixels).mock.calls.every(([request]) => request.rect || request.rects)).toBe(true);
      expect(URL.createObjectURL).toHaveBeenCalledTimes(1);

      const actual = screen.getByRole('radio', { name: EXPORT_FLOW_COPY.actualPixels });
      await user.click(actual);
      expect(actual.getAttribute('aria-checked')).toBe('true');
      const region = screen.getByRole('img', { name: EXPORT_FLOW_COPY.samplePreview });
      expect(region.getAttribute('src')).toBe('blob:region');
      expect(region.className).toContain('max-w-none');
      expect(screen.getByTestId('export-preview-source').getAttribute('data-export-preview-source')).toBe('encoded');
      await user.click(fit);
      expect(screen.getByRole('img').getAttribute('src')).toBe(createSnapshot().dataUrl);
      expect(actions.snapshotComposite).toHaveBeenCalledOnce();
    } finally {
      cleanup(); vi.unstubAllGlobals();
      Object.assign(URL, { createObjectURL: originalCreate, revokeObjectURL: originalRevoke });
    }
  });

  it.each([['pixels read from the canvas', true], ['a region picture, when pixels cannot be read', false]])(
    'shows a large photo inside its square and estimates the square file, from %s', async (_source, readsPixels) => {
      const user = userEvent.setup({ delay: null });
      const originalCreate = URL.createObjectURL, originalRevoke = URL.revokeObjectURL;
      Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:region'), revokeObjectURL: vi.fn() });
      const samples: Array<{ options: EncodeOptions; sample: { width: number; height: number } }> = [];
      class PreviewWorker {
        onmessage: ((event: { data: { id: number; blob: Blob; estimate?: number } }) => void) | null = null;
        onerror: (() => void) | null = null;
        terminate = vi.fn();
        postMessage(request: { id: number; options: EncodeOptions; sample?: { width: number; height: number } }) {
          if (request.sample) samples.push({ options: request.options, sample: request.sample });
          else if (!readsPixels) return; // The whole file is still being encoded: the estimate stands in for its size.
          queueMicrotask(() => this.onmessage?.({ data: { id: request.id, blob: new Blob([new Uint8Array(1000)], { type: 'image/jpeg' }),
            ...(request.sample ? { estimate: 800_000 } : {}) } }));
        }
      }
      vi.stubGlobal('Worker', PreviewWorker);
      encodeMocks.decodeBlobToImageData.mockResolvedValue({ width: 256, height: 256, data: new Uint8ClampedArray(256 * 256 * 4) });
      const actions = createCanvasActions();
      if (readsPixels) {
        actions.readExportPreviewPixels = vi.fn(async ({ rect }: ExportPreviewPixelsRequest): Promise<PixelBuffer | null> => ({
          width: rect?.w ?? 1536, height: rect?.h ?? 1536, data: new Uint8Array(4),
        }));
      }
      try {
        renderExportDialog({ actions, documentWidth: 6000, documentHeight: 4000 });
        await selectValue(user, EXPORT_FLOW_COPY.presets, 'shop');
        // Squares up to 2048 px are encoded whole; a larger one is estimated from sample tiles.
        const square = screen.getByRole('spinbutton', { name: EXPORT_FLOW_COPY.square });
        await user.click(square);
        fireEvent.change(square, { target: { value: '3000' } });
        await user.tab();
        await waitFor(() => expect(samples.at(-1)?.options.squareSize).toBe(3000));
        expect(samples.at(-1)).toMatchObject({
          sample: { width: 6000, height: 4000 },
          options: { format: 'jpeg', quality: 0.92, flattenAlpha: true, matte: [255, 255, 255], resolution: useEditorStore.getState().document!.dpi },
        });
        expect(await screen.findByText('≈ ' + formatExportBytes(800_000))).toBeTruthy();
        if (!readsPixels) return;
        const picture = screen.getByRole('img', { name: 'Campaign ' + EXPORT_FLOW_COPY.wholeSourcePreview.toLowerCase() });
        expect(picture.style.aspectRatio).toBe('1');
        expect(picture.style.backgroundColor).toBe('white');
        await selectValue(user, EXPORT_FLOW_COPY.presets, 'jpeg');
        await waitFor(() => expect(screen.getByRole('img').style.backgroundColor).toBe(''));
      } finally {
        cleanup(); vi.unstubAllGlobals();
        Object.assign(URL, { createObjectURL: originalCreate, revokeObjectURL: originalRevoke });
      }
    });

  it('fills Web and Shop fields and saves edits to the chosen local preset', async () => {
    const user = userEvent.setup({ delay: null });
    const { onSubmit } = renderExportDialog({ documentWidth: 6000, documentHeight: 4000 });
    const presets = screen.getByRole<HTMLSelectElement>('combobox', { name: EXPORT_FLOW_COPY.presets });
    await selectValue(user, EXPORT_FLOW_COPY.presets, 'web');
    expect(presets.value).toBe('web');
    expect(chosenFormat()).toBe('jpeg');
    expect((sizeField('Scale %') as HTMLInputElement).checkValidity()).toBe(true);
    expect(screen.getByRole('slider', { name: 'Export quality' }).getAttribute('aria-valuenow')).toBe('82');
    expect((screen.getByRole('combobox', { name: EXPORT_FLOW_COPY.metadata }) as HTMLSelectElement).value).toBe('strip-location');
    await selectValue(user, EXPORT_FLOW_COPY.presets, 'shop');
    const square = screen.getByRole('spinbutton', { name: EXPORT_FLOW_COPY.square });
    fireEvent.change(square, { target: { value: '1800' } });
    fireEvent.blur(square);
    expect(presets.selectedOptions[0]?.textContent).toBe(EXPORT_FLOW_COPY.modifiedPreset);
    await user.click(screen.getByRole('button', { name: EXPORT_FLOW_COPY.savePreset }));
    expect(screen.getByText(EXPORT_FLOW_COPY.presetSaved)).toBeTruthy();
    await selectValue(user, EXPORT_FLOW_COPY.presets, 'web');
    await selectValue(user, EXPORT_FLOW_COPY.presets, 'shop');
    expect(presets.selectedOptions[0]?.textContent).toContain(dimensionText(1800, 1800));
    expect((screen.getByRole('spinbutton', { name: EXPORT_FLOW_COPY.square }) as HTMLInputElement).value).toBe('1800');
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    expect(vi.mocked(onSubmit).mock.calls[0]![0].targets[0]).toMatchObject({ format: 'jpeg', squareSize: 1800, width: 1800, height: 1800, background: 'white' });
  });

  it('names a saved PNG preset override for the JPEG and white fill it actually delivers', async () => {
    const user = userEvent.setup({ delay: null });
    const { onSubmit } = renderExportDialog({ documentWidth: 1000, documentHeight: 800 });
    const presets = screen.getByRole<HTMLSelectElement>('combobox', { name: EXPORT_FLOW_COPY.presets });
    await user.selectOptions(presets, 'png');
    const builtInName = QUICK_EXPORT_PRESETS.find((preset) => preset.id === 'png')!.name;
    expect(presets.selectedOptions[0]?.textContent).toBe(builtInName);
    await user.click(screen.getByRole('radio', { name: 'White background' }));
    expect(presets.selectedOptions[0]?.textContent).toBe(EXPORT_FLOW_COPY.modifiedPreset);
    await selectValue(user, 'Export format', 'jpeg');
    await user.click(screen.getByRole('button', { name: EXPORT_FLOW_COPY.savePreset }));
    await user.selectOptions(presets, 'webp');
    await user.selectOptions(presets, 'png');
    expect(presets.selectedOptions[0]?.textContent).toMatch(/Custom JPEG.*White background/u);
    expect(presets.selectedOptions[0]?.textContent).not.toContain(builtInName);
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    expect(vi.mocked(onSubmit).mock.calls[0]?.[0].targets).toMatchObject([
      { fileName: 'campaign.jpg', format: 'jpeg', background: 'white', width: 1000, height: 800 },
    ]);
  });

  it('keeps Close and Save Preset in the focus order while a file is being saved, and refuses them', async () => {
    const user = userEvent.setup({ delay: null });
    const { onOpenChange } = renderExportDialog({ onSubmit: vi.fn(() => new Promise<void>(() => undefined)) });
    await selectValue(user, EXPORT_FLOW_COPY.presets, 'shop');
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    for (const name of [EXPORT_IMAGE_COPY.close, EXPORT_FLOW_COPY.savePreset]) {
      const button = screen.getByRole<HTMLButtonElement>('button', { name });
      expect(button.disabled).toBe(false);
      expect(button.getAttribute('aria-disabled')).toBe('true');
      await user.click(button);
    }
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.queryByText(EXPORT_FLOW_COPY.presetSaved)).toBeNull();
  });

  it('replaces the square preset label when a scale edit produces different dimensions', async () => {
    const user = userEvent.setup({ delay: null });
    const { onSubmit } = renderExportDialog({ documentWidth: 1000, documentHeight: 1000 });
    const presets = screen.getByRole<HTMLSelectElement>('combobox', { name: EXPORT_FLOW_COPY.presets });
    await user.selectOptions(presets, 'shop');
    const builtInName = QUICK_EXPORT_PRESETS.find((preset) => preset.id === 'shop')!.name;
    expect(presets.selectedOptions[0]?.textContent).toBe(builtInName);
    const square = screen.getByRole('spinbutton', { name: EXPORT_FLOW_COPY.square });
    fireEvent.change(square, { target: { value: '1200' } });
    fireEvent.blur(square);
    expect(presets.selectedOptions[0]?.textContent).toBe(EXPORT_FLOW_COPY.modifiedPreset);
    const scale = sizeField(EXPORT_WORKSPACE_COPY.scale);
    await user.click(scale);
    fireEvent.change(scale, { target: { value: '40' } });
    await user.tab();

    expect(screen.queryByRole('spinbutton', { name: EXPORT_FLOW_COPY.square })).toBeNull();
    expect(presets.selectedOptions[0]?.textContent).toBe(EXPORT_FLOW_COPY.modifiedPreset);
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    expect(vi.mocked(onSubmit).mock.calls[0]?.[0].targets).toMatchObject([
      { format: 'jpeg', background: 'white', width: 400, height: 400 },
    ]);
    expect(vi.mocked(onSubmit).mock.calls[0]?.[0].targets[0]?.squareSize).toBeUndefined();
  });

  it('keeps another photo’s authored metadata out of a legacy quick preset export', async () => {
    const user = userEvent.setup({ delay: null });
    const original = QUICK_EXPORT_PRESETS.find((preset) => preset.id === 'png')!;
    localStorage.setItem('gimpshop:export-quick-presets:v1', JSON.stringify([{
      ...original, sourceName: 'Earlier photo', metadata: { author: 'Earlier photo author' },
    }]));
    const { onSubmit } = renderExportDialog();
    await selectValue(user, EXPORT_FLOW_COPY.presets, 'png');
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    const target = vi.mocked(onSubmit).mock.calls[0]?.[0].targets[0];
    expect(target?.format).toBe('png');
    expect(target?.metadata).toBeUndefined();
  });

  it('restores a single PNG when reapplying the preset after adding a companion format', async () => {
    const user = userEvent.setup({ delay: null });
    const { onSubmit } = renderExportDialog();
    const presets = screen.getByRole<HTMLSelectElement>('combobox', { name: EXPORT_FLOW_COPY.presets });
    await user.selectOptions(presets, 'png');
    await user.click(screen.getByRole('checkbox', { name: 'Also export JPEG' }));
    expect(presets.selectedOptions[0]?.textContent).toBe(EXPORT_FLOW_COPY.modifiedPreset);

    await user.selectOptions(presets, 'png');
    expect(presets.value).toBe('png');
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    expect(vi.mocked(onSubmit).mock.calls[0]?.[0].targets).toMatchObject([
      { format: 'png', background: 'transparent' },
    ]);
  });

  it('keeps the Web size limit when saving a non-size change on a smaller photo', async () => {
    const user = userEvent.setup({ delay: null });
    const { onSubmit } = renderExportDialog({ documentWidth: 525, documentHeight: 639 });
    await selectValue(user, EXPORT_FLOW_COPY.presets, 'web');
    const presets = screen.getByRole<HTMLSelectElement>('combobox', { name: EXPORT_FLOW_COPY.presets });
    expect(presets.value).toBe('web');
    expect(sizeField(EXPORT_WORKSPACE_COPY.scale)).toHaveProperty('value', '100');
    try {
      await selectValue(user, EXPORT_FLOW_COPY.metadata, 'strip-all');
      expect(presets.selectedOptions[0]?.textContent).toBe(EXPORT_FLOW_COPY.modifiedPreset);
      await user.click(screen.getByRole('button', { name: EXPORT_FLOW_COPY.savePreset }));
      expect(loadQuickExportPresets().find(({ id }) => id === 'web')).toMatchObject({
        metadataPolicy: 'strip-all', size: { kind: 'long-edge', pixels: 2048 },
      });
      expect(presets.value).toBe('web');
      await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
      expect(vi.mocked(onSubmit).mock.calls[0]?.[0].targets[0]).toMatchObject({ width: 525, height: 639, scale: 1, repeatLongEdge: 2048 });
    } finally {
      localStorage.removeItem('gimpshop:export-quick-presets:v1');
    }
  });

  it('keeps the preset row wrappable and the size fields on one label column for narrow windows', () => {
    renderExportDialog({ documentWidth: 4000, documentHeight: 3000 });
    const presetRow = screen.getByRole('combobox', { name: EXPORT_FLOW_COPY.presets }).closest('div.flex-wrap')!;
    expect(presetRow.className).toContain('flex-wrap');
    // Long edge is the visible size field, with a read-only W × H read-out beside it.
    const edge = screen.getByRole('spinbutton', { name: EXPORT_FLOW_COPY.longEdge });
    expect(screen.getByRole('status', { name: EXPORT_FLOW_COPY.outputSize }).textContent).toBe(dimensionText(4000, 3000));
    // Long edge, Scale, Width and Height all use one label column, so every input starts at the same x.
    const column = (input: HTMLElement) => input.closest('[class*="[&_label>span:first-child]:min-w-[4.5rem]"]');
    for (const input of [edge, sizeField(EXPORT_WORKSPACE_COPY.scale), sizeField(EXPORT_WORKSPACE_COPY.width), sizeField(EXPORT_WORKSPACE_COPY.height)]) {
      expect(column(input)).not.toBeNull();
    }
  });

  it('saves an edited long edge as a pixel cap on differently sized photos', async () => {
    const user = userEvent.setup({ delay: null });
    const first = renderExportDialog({ documentWidth: 4000, documentHeight: 3000 });
    await selectValue(user, EXPORT_FLOW_COPY.presets, 'web');
    const edge = screen.getByRole('spinbutton', { name: EXPORT_FLOW_COPY.longEdge });
    await user.click(edge);
    fireEvent.change(edge, { target: { value: '1600' } });
    await user.tab();
    await user.click(screen.getByRole('button', { name: EXPORT_FLOW_COPY.savePreset }));
    expect(loadQuickExportPresets().find(({ id }) => id === 'web')?.size).toEqual({ kind: 'long-edge', pixels: 1600 });
    first.unmount();

    for (const [width, height, outputWidth, outputHeight] of [[1000, 800, 1000, 800], [6000, 4000, 1600, 1067]] as const) {
      const next = renderExportDialog({ documentWidth: width, documentHeight: height });
      await selectValue(user, EXPORT_FLOW_COPY.presets, 'web');
      await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
      expect(vi.mocked(next.onSubmit).mock.calls[0]?.[0].targets[0]).toMatchObject({
        width: outputWidth, height: outputHeight, repeatLongEdge: 1600,
      });
      next.unmount();
    }
  });

  it('hands off the edited long edge for Last used before saving any preset changes', async () => {
    const user = userEvent.setup({ delay: null });
    const { onSubmit } = renderExportDialog({ documentWidth: 4000, documentHeight: 3000 });
    await selectValue(user, EXPORT_FLOW_COPY.presets, 'web');
    const edge = screen.getByRole('spinbutton', { name: EXPORT_FLOW_COPY.longEdge });
    await user.click(edge);
    fireEvent.change(edge, { target: { value: '1600' } });
    await user.tab();
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    expect(vi.mocked(onSubmit).mock.calls[0]?.[0].targets[0]).toMatchObject({
      width: 1600, height: 1200, scale: .4, repeatLongEdge: 1600,
    });
  });

  it('keeps the edited long edge on its own queue row', async () => {
    const user = userEvent.setup({ delay: null });
    const { onSubmit } = renderExportDialog({ documentWidth: 4000, documentHeight: 3000 });
    await selectValue(user, EXPORT_FLOW_COPY.presets, 'web');
    const edge = screen.getByRole('spinbutton', { name: EXPORT_FLOW_COPY.longEdge });
    await user.click(edge);
    fireEvent.change(edge, { target: { value: '1600' } });
    await user.tab();
    await user.click(screen.getByRole('button', { name: '50%' }));
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(2) }));
    const targets = vi.mocked(onSubmit).mock.calls[0]?.[0].targets;
    expect(targets).toMatchObject([
      { width: 1600, height: 1200, scale: .4, repeatLongEdge: 1600 },
      { width: 2000, height: 1500, scale: .5 },
    ]);
    expect(targets?.[1]?.repeatLongEdge).toBeUndefined();
  });

  it('keeps explicit percentage sizing when the scale returns to the preset’s former value', async () => {
    const user = userEvent.setup({ delay: null });
    const { onSubmit } = renderExportDialog({ documentWidth: 4000, documentHeight: 3000 });
    await selectValue(user, EXPORT_FLOW_COPY.presets, 'web');
    const scale = sizeField(EXPORT_WORKSPACE_COPY.scale);
    for (const value of ['40', '51.2']) {
      await user.click(scale);
      fireEvent.change(scale, { target: { value } });
      await user.tab();
    }
    expect(screen.getByRole('combobox', { name: EXPORT_FLOW_COPY.presets })).toHaveProperty('value', 'modified');
    await user.click(screen.getByRole('button', { name: EXPORT_FLOW_COPY.savePreset }));
    expect(loadQuickExportPresets().find(({ id }) => id === 'web')?.size).toEqual({ kind: 'scale', value: .512 });
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    const target = vi.mocked(onSubmit).mock.calls[0]?.[0].targets[0];
    expect(target).toMatchObject({ width: 2048, height: 1536, scale: .512 });
    expect(target?.repeatLongEdge).toBeUndefined();
  });

  it('saves a manually edited preset scale without a pixel target', async () => {
    const user = userEvent.setup({ delay: null });
    const { onSubmit } = renderExportDialog({ documentWidth: 800, documentHeight: 528 });
    await selectValue(user, EXPORT_FLOW_COPY.presets, 'web');
    const presets = screen.getByRole<HTMLSelectElement>('combobox', { name: EXPORT_FLOW_COPY.presets });
    const scale = sizeField(EXPORT_WORKSPACE_COPY.scale);
    await user.click(scale);
    fireEvent.change(scale, { target: { value: '50' } });
    await user.tab();
    try {
      await user.click(screen.getByRole('button', { name: EXPORT_FLOW_COPY.savePreset }));
      expect(loadQuickExportPresets().find(({ id }) => id === 'web')?.size).toEqual({ kind: 'scale', value: .5 });
      await user.selectOptions(presets, 'png');
      await user.selectOptions(presets, 'web');
      expect(presets.selectedOptions[0]?.textContent).toMatch(/Custom JPEG.*50%/u);
      await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
      const target = vi.mocked(onSubmit).mock.calls[0]?.[0].targets[0];
      expect(target).toMatchObject({ width: 400, height: 264, scale: .5 });
      expect(target?.repeatLongEdge).toBeUndefined();
    } finally {
      localStorage.removeItem('gimpshop:export-quick-presets:v1');
    }
  });

  it('keeps the Web long edge within the cap after the displayed scale is rounded', async () => {
    const user = userEvent.setup({ delay: null });
    const { onSubmit } = renderExportDialog({ documentWidth: 10_217, documentHeight: 128 });
    await selectValue(user, EXPORT_FLOW_COPY.presets, 'web');
    expect(Number(screen.getByRole<HTMLInputElement>('spinbutton', { name: EXPORT_FLOW_COPY.longEdge }).value)).toBeLessThanOrEqual(2048);
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    expect(vi.mocked(onSubmit).mock.calls[0]?.[0].targets[0]?.width).toBe(2047);
  });

  it('labels a pending capture as loading and offers retry only after a terminal failure', async () => {
    const user = userEvent.setup({ delay: null });
    let rejectCapture!: (reason: Error) => void;
    const actions = createCanvasActions();
    vi.mocked(actions.snapshotComposite).mockReturnValueOnce(new Promise((_resolve, reject) => { rejectCapture = reject; }));
    renderExportDialog({ actions });
    await waitFor(() => expect(actions.snapshotComposite).toHaveBeenCalled());
    expect(screen.getByTestId('export-preview-source').textContent).toBe(EXPORT_PREVIEW_LOADING_LABEL);
    expect(screen.queryByText(EXPORT_PREVIEW_SOURCE_ERROR_LABEL)).toBeNull();
    expect(screen.queryByRole('button', { name: EXPORT_WORKSPACE_COPY.retryPreview })).toBeNull();
    await act(async () => rejectCapture(new Error('Capture unavailable.')));
    expect(screen.getByTestId('export-preview-source').textContent).toBe(EXPORT_PREVIEW_SOURCE_ERROR_LABEL);
    await user.click(screen.getByRole('button', { name: EXPORT_WORKSPACE_COPY.retryPreview }));
    await waitFor(() => expect(actions.snapshotComposite).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('button', { name: EXPORT_WORKSPACE_COPY.retryPreview })).toBeNull());
    expect(screen.getByTestId('export-preview-source').textContent).not.toBe(EXPORT_PREVIEW_LOADING_LABEL);
  });

  it('uses the encoded browser image and revokes its stale object URL before a source fallback', async () => {
    const createObjectURL = vi.fn(() => 'blob:encoded-preview');
    const revokeObjectURL = vi.fn();
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    Object.assign(URL, { createObjectURL, revokeObjectURL });

    try {
      const user = userEvent.setup({ delay: null });
      renderExportDialog({ initialFormat: 'jpeg' });

      const encoded = await screen.findByRole('img', { name: 'Campaign preview' });
      expect(encoded.getAttribute('src')).toBe('blob:encoded-preview');
      expect(screen.getByTestId('export-preview-source').textContent).toBe('Preview');

      await selectValue(user, 'Export format', 'tiff');
      await screen.findByRole('img', { name: 'Campaign ' + EXPORT_PREVIEW_SOURCE_UNSUPPORTED_LABEL.toLocaleLowerCase() });
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:encoded-preview');
    } finally {
      Object.assign(URL, { createObjectURL: originalCreate, revokeObjectURL: originalRevoke });
    }
  });

  it('keeps an oversized preview bounded and labels its source-pixel fallback honestly', async () => {
    renderExportDialog({ documentHeight: 12_000, documentWidth: 16_000, initialFormat: 'jpeg' });

    await screen.findByRole('img', { name: 'Campaign ' + EXPORT_PREVIEW_SOURCE_TOO_LARGE_LABEL.toLocaleLowerCase() });
    expect(encodeMocks.encodePixelsToBlob).not.toHaveBeenCalled();
    expect(screen.getByTestId('export-preview-source').textContent).toBe(EXPORT_PREVIEW_SOURCE_TOO_LARGE_LABEL);
  });

  it('caps the preview frame on a short viewport so the encoded size stays above the footer', async () => {
    renderExportDialog({ initialFormat: 'jpeg' });
    const frame = await waitFor(() => {
      const element = document.querySelector('[data-export-preview-frame="true"]');
      expect(element).not.toBeNull();
      return element!;
    });
    // The browser journey at 1280 × 720 (export-decisions.editor-canary.spec.ts) measures the result.
    expect(frame.className).toContain('[@media(max-height:760px)]:max-h-[22vh]');
    expect(frame.className).toContain('[@media(max-height:760px)]:min-h-[150px]');
  });

  it.each(['jpeg', 'webp'] as const)('labels an eligible %s encoder rejection as an encoding fallback', async (format) => {
    encodeMocks.encodePixelsToBlob.mockRejectedValueOnce(new Error('Encoder rejected this preview.'));

    renderExportDialog({ initialFormat: format });

    await screen.findByRole('img', { name: 'Campaign ' + EXPORT_PREVIEW_SOURCE_ERROR_LABEL.toLocaleLowerCase() });
    expect(screen.getByTestId('export-preview-source').getAttribute('data-export-preview-fallback')).toBe('error');
    expect(screen.getByTestId('export-preview-source').textContent).toBe(EXPORT_PREVIEW_SOURCE_ERROR_LABEL);
    expect(screen.queryByText(/Encoder rejected this preview/)).toBeNull();
  });

  it('rebuilds the encoded preview with the latest quality setting', async () => {
    const user = userEvent.setup({ delay: null });
    renderExportDialog({ initialFormat: 'jpeg' });

    await waitFor(() => expect(encodeMocks.encodePixelsToBlob).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ quality: 0.82 }),
    ));

    fireEvent.keyDown(screen.getByRole('slider', { name: 'Export quality' }), { key: 'ArrowLeft' });
    await waitFor(() => expect(encodeMocks.encodePixelsToBlob).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ quality: 0.81 }),
    ));
    await user.keyboard('{Escape}');
  });

  it('switches formats and exposes only the controls each encoder can honor', async () => {
    const user = userEvent.setup({ delay: null });
    const onQualityChange = vi.fn();
    renderExportDialog({ onQualityChange });

    expect(screen.queryByRole('slider', { name: 'Export quality' })).toBeNull();
    expect(screen.getByRole('radio', { name: 'Transparent' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('button', { name: /^Selection\. Unavailable:/u }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('button', { name: /^Layer\. Unavailable:/u }).getAttribute('aria-disabled')).toBe('true');

    await selectValue(user, 'Export format', 'jpeg');

    const quality = await screen.findByRole('slider', { name: 'Export quality' });
    fireEvent.keyDown(quality, { key: 'ArrowLeft' });
    expect(onQualityChange).toHaveBeenCalledWith(0.81);
    // JPEG has no alpha: no Transparent choice, and the fill colour moves to Source and Color.
    expect(screen.queryByRole('radio', { name: 'Transparent' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Transparent\./u })).toBeNull();
    expect(screen.getByRole('radio', { name: 'White background' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText(exportFillNote('jpeg'))).toBeTruthy();
    expect(screen.getByText(
      'Every format exports RGB tagged or treated as sRGB, with no CMYK separation or output-profile conversion.',
    )).toBeTruthy();

    await selectValue(user, 'Export format', 'webp');
    await user.click(screen.getByRole('button', { name: /Author and copyright.*Not included in WebP/u }));
    expect((screen.getByRole('textbox', { name: 'Author' }).closest('fieldset') as HTMLFieldSetElement).disabled).toBe(true);
    // The disclosure's own summary says it once; no second box restates it.
    expect(screen.queryByText(/does not embed metadata/u)).toBeNull();

    await selectValue(user, 'Export format', 'tiff');
    expect(screen.queryByRole('slider', { name: 'Export quality' })).toBeNull();
    expect(screen.getByRole('radio', { name: '8-bit' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('button', { name: /^16-bit\. Unavailable:/u }).getAttribute('aria-disabled')).toBe('true');

    await selectValue(user, 'Export format', 'pdf');
    expect(screen.queryByRole('slider', { name: 'Export quality' })).toBeNull();
    await user.click(screen.getByRole('radio', { name: 'White background' }));
    expect(await screen.findByRole('slider', { name: 'Export quality' })).toBeTruthy();

    await selectValue(user, 'Export format', 'bmp');
    expect(screen.queryByRole('slider', { name: 'Export quality' })).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Transparent' })).toBeNull();
    expect(screen.getByText(exportFillNote('bmp'))).toBeTruthy();
  });

  it('links width and height and remeasures the encoded-size estimate at the new scale', async () => {
    encodeMocks.encodePixelsToBlob.mockImplementation(async (_pixels: PixelBuffer, options: EncodeOptions) => (
      new Blob([new Uint8Array(options.scale === 0.5 ? 1_024 : 2_048)], { type: 'image/jpeg' })
    ));
    const actions = createCanvasActions();
    renderExportDialog({ actions, initialFormat: 'jpeg' });

    expect(await screen.findByText('2.0 KB')).toBeTruthy();
    expect(actions.snapshotComposite).toHaveBeenCalledWith({
      background: 'white',
      maxEdge: 1_200,
      scope: 'document',
      documentId: 'document-1', expectedDocument: useEditorStore.getState().document, expectedRevision: 7,
    });
    expect(encodeMocks.encodePixelsToBlob).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.any(Uint8Array), height: 1, width: 2 }),
      expect.objectContaining({
        flattenAlpha: true,
        format: 'jpeg',
        matte: [255, 255, 255],
        quality: 0.82,
        resolution: 300,
        scale: 1,
      }),
    );

    fireEvent.change(sizeField('Width'), { target: { value: '600' } });
    fireEvent.blur(sizeField('Width'));

    await waitFor(() => expect(
      (sizeField('Height') as HTMLInputElement).value,
    ).toBe('400'));
    expect(screen.getByRole('button', { name: exportQueueEditLabel(0, 600, 400) })).toBeTruthy();
    expect(await screen.findByText('1.0 KB')).toBeTruthy();
    await waitFor(() => expect(encodeMocks.encodePixelsToBlob).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ scale: 0.5 }),
    ));
  });

  it('keeps a blank size draft from resetting the queue and reverts it on Escape', async () => {
    const user = userEvent.setup({ delay: null });
    const onSubmit = vi.fn(requestDownloads);
    renderExportDialog({ onSubmit });
    const width = sizeField('Width') as HTMLInputElement;

    await user.click(width);
    fireEvent.change(width, { target: { value: '' } });
    expect(width.value).toBe('');
    await user.keyboard('{Escape}');

    expect(width.value).toBe('1200');
    expect(screen.getByRole('button', { name: exportQueueEditLabel(0, 1200, 800) })).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('commits a valid size draft with Enter and exports that size, as the other size dialogs do', async () => {
    const user = userEvent.setup({ delay: null });
    const onSubmit = vi.fn(requestDownloads);
    renderExportDialog({ onSubmit });
    const width = sizeField('Width') as HTMLInputElement;

    await user.click(width);
    fireEvent.change(width, { target: { value: '600' } });
    await user.keyboard('{Enter}');

    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit.mock.calls[0]?.[0].targets[0]).toMatchObject({ width: 600, height: 400 });
  });

  it('commits a width draft before submitting the canonical export target', async () => {
    const user = userEvent.setup({ delay: null });
    const onSubmit = vi.fn(requestDownloads);
    renderExportDialog({ onSubmit });
    const width = sizeField('Width');

    await user.click(width);
    fireEvent.change(width, { target: { value: '600' } });
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(
      {
        background: 'transparent', bitDepth: 8, format: 'png', metadata: undefined, quality: 0.82,
        scope: 'document', sourceExpectation: expect.objectContaining({
          document: expect.any(WeakRef), replacementEpoch: useEditorStore.getState().documentReplacementEpoch, retired: false,
        }), targets: [{ fileName: 'campaign.png', height: 400, scale: 0.5, suffix: '', width: 600, background: 'transparent', bitDepth: 8, format: 'png', metadata: undefined, metadataPolicy: 'strip-location', quality: undefined }],
      },
      submitControls(),
    ));
  });

  it('submits the canonical descriptor and retains success until explicit Done', async () => {
    const user = userEvent.setup({ delay: null });
    const onOpenChange = vi.fn();
    const onSubmit = vi.fn(requestDownloads);
    renderExportDialog({ initialFileName: 'campaign.jpg', onOpenChange, onSubmit });

    fireEvent.change(screen.getByRole('textbox', { name: 'File name' }), {
      target: { value: 'campaign-final.jpg' },
    });
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(
      {
        background: 'transparent', bitDepth: 8, format: 'png', metadata: undefined, quality: 0.82,
        scope: 'document', sourceExpectation: expect.objectContaining({
          document: expect.any(WeakRef), replacementEpoch: useEditorStore.getState().documentReplacementEpoch, retired: false,
        }), targets: [{ fileName: 'campaign-final.png', height: 800, scale: 1, suffix: '', width: 1_200, background: 'transparent', bitDepth: 8, format: 'png', metadata: undefined, metadataPolicy: 'strip-location', quality: undefined }],
      },
      submitControls(),
    ));
    expect(onOpenChange).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: RECEIPT_COPY.done }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('forwards entered authoring metadata on a supported format', async () => {
    const user = userEvent.setup({ delay: null });
    const onSubmit = vi.fn(requestDownloads);
    renderExportDialog({ onSubmit });

    await user.click(screen.getByRole('button', { name: /Author and copyright.*Available for PNG/u }));
    await user.type(screen.getByRole('textbox', { name: 'Author' }), 'Jane Smith');
    await user.type(screen.getByRole('textbox', { name: 'Description' }), 'Portfolio hero');
    expect(screen.getByText('2 fields set · Included in PNG')).toBeTruthy();
    await waitFor(() => expect(encodeMocks.encodePixelsToBlob).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        format: 'png',
        metadata: { author: 'Jane Smith', description: 'Portfolio hero' },
      }),
    ));

    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit).toHaveBeenCalledWith(
      {
        background: 'transparent', bitDepth: 8, format: 'png', metadata: { author: 'Jane Smith', description: 'Portfolio hero' }, quality: 0.82,
        scope: 'document', sourceExpectation: expect.objectContaining({
          document: expect.any(WeakRef), replacementEpoch: useEditorStore.getState().documentReplacementEpoch, retired: false,
        }), targets: expect.anything(),
      },
      submitControls(),
    );
  });

  it('locks 16-bit TIFF to one native-size target and forwards the deep bit depth', async () => {
    const user = userEvent.setup({ delay: null });
    const onSubmit = vi.fn(requestDownloads);
    renderExportDialog({
      actions: createCanvasActions(true),
      initialFormat: 'tiff',
      onSubmit,
    });

    await user.click(screen.getByRole('radio', { name: '16-bit' }));

    expect(screen.getByRole('spinbutton', { name: /^Scale %:/u }).getAttribute('aria-disabled')).toBe('true');
    expect((screen.getByRole('button', { name: '50%' }) as HTMLButtonElement).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText(EXPORT_WORKSPACE_COPY.deepQueue)).toBeTruthy();

    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(
      {
        background: 'transparent', bitDepth: 16, format: 'tiff', metadata: undefined, quality: 0.82,
        scope: 'document', sourceExpectation: expect.objectContaining({
          document: expect.any(WeakRef), replacementEpoch: useEditorStore.getState().documentReplacementEpoch, retired: false,
        }), targets: [{ fileName: 'campaign.tif', height: 800, scale: 1, suffix: '', width: 1_200, background: 'transparent', bitDepth: 16, format: 'tiff', metadata: undefined, metadataPolicy: 'strip-location', quality: undefined }],
      },
      submitControls(),
    ));
  });

  it('disables confirmation when there is no document size to export', () => {
    const onSubmit = vi.fn(requestDownloads);
    renderExportDialog({ documentHeight: null, documentWidth: null, onSubmit });

    expect(screen.getAllByText(EXPORT_SOURCE_REVIEW_COPY.unavailable).length).toBeGreaterThan(0);
    const exportButton = screen.getByRole('button', { name: new RegExp(`^${exportSelectedActionLabel(1)}`, 'u') }) as HTMLButtonElement;
    expect(exportButton.disabled).toBe(true);
    fireEvent.submit(exportButton.closest('form')!);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('keeps the close tooltip shut for programmatic focus until the person presses a key in the dialog', async () => {
    renderExportDialog();
    const close = screen.getByRole('button', { name: EXPORT_IMAGE_COPY.close });
    const tooltipShown = () => screen.queryAllByText(EXPORT_IMAGE_COPY.close).length > 0;

    act(() => close.focus());
    await act(async () => {});
    expect(tooltipShown()).toBe(false);

    act(() => close.blur());
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    act(() => close.focus());
    await act(async () => {});
    expect(tooltipShown()).toBe(true);
  });

  it('rejects a duplicate responsive scale and keeps the invalid queue from submitting', async () => {
    const user = userEvent.setup({ delay: null });
    const onSubmit = vi.fn(requestDownloads);
    renderExportDialog({ onSubmit });

    await user.click(screen.getByRole('button', { name: '50%' }));
    expect(screen.getByRole('button', { name: exportQueueEditLabel(1, 600, 400) })).toBeTruthy();
    fireEvent.change(sizeField('Width'), { target: { value: '1200' } });
    fireEvent.blur(sizeField('Width'));

    expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual([
      EXPORT_WORKSPACE_COPY.duplicateScale, EXPORT_FORMAT_SET_COPY.collision,
    ]);
    expect(screen.getByText(EXPORT_FORMAT_SET_COPY.collision).getAttribute('role')).toBe('alert');
    const exportButton = screen.getByRole('button', { name: exportActionLabel(exportSelectedActionLabel(2), EXPORT_WORKSPACE_COPY.duplicateScale) }) as HTMLButtonElement;
    expect(exportButton.disabled).toBe(true);
    fireEvent.submit(exportButton.closest('form')!);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('fills the eight queue slots it advertises rather than dead-ending at the four quick scales', async () => {
    // E4-3 — the counter reads "1/8" on open, but the four quick-scale buttons
    // each disable themselves once their scale is queued and the
    // Scale/Width/Height fields edit the SELECTED target rather than creating
    // one, so a 320/640/960/1280/1920 ladder stopped at four.
    const user = userEvent.setup({ delay: null });
    renderExportDialog();

    const queueCount = () =>
      screen.getByRole('list', { name: 'Queued export sizes' }).getAttribute('data-export-size-count');
    // The control keeps "Add Size" as the visible label and the start of its
    // accessible name; once the queue is full the refusal is appended, because a
    // greyed control that cannot open its own tooltip has nowhere else to say why.
    const addSize = () => screen.getByRole('button', { name: /^Add Size/u }) as HTMLButtonElement;

    for (const quickScale of ['50%', '200%', '300%']) {
      await user.click(screen.getByRole('button', { name: quickScale }));
    }

    expect(queueCount()).toBe('4');
    for (const quickScale of ['50%', '100%', '200%', '300%']) {
      expect((screen.getByRole('button', { name: quickScale }) as HTMLButtonElement).getAttribute('aria-disabled')).toBe('true');
    }

    expect(addSize().getAttribute('aria-disabled')).toBeNull();
    await user.click(addSize());
    expect(queueCount()).toBe('5');
    expect(screen.getByRole('button', { name: exportQueueEditLabel(4, 300, 200) }).getAttribute('aria-pressed')).toBe('true');

    while (Number(queueCount()) < 8) {
      await user.click(addSize());
    }

    expect(queueCount()).toBe('8');
    expect(addSize().getAttribute('aria-disabled')).toBe('true');
    expect(addSize().getAttribute('aria-label')).toBe('Add Size. The export queue is full');
  });

  it('captures and submits the selected export scope rather than silently using the document', async () => {
    const user = userEvent.setup({ delay: null });
    const actions = createCanvasActions();
    const onSubmit = vi.fn(requestDownloads);
    renderExportDialog({ actions, hasSelection: true, onSubmit });

    await user.click(screen.getByRole('radio', { name: 'Selection' }));
    expect(screen.getByText('Output is cropped to the selection bounds; feathered selection coverage becomes alpha.')).toBeTruthy();
    await waitFor(() => expect(actions.snapshotComposite).toHaveBeenCalledWith(
      expect.objectContaining({ scope: 'selection' }),
    ));

    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(
      {
        background: 'transparent', bitDepth: 8, format: 'png', metadata: undefined, quality: 0.82,
        scope: 'selection', sourceExpectation: expect.objectContaining({
          document: expect.any(WeakRef), replacementEpoch: useEditorStore.getState().documentReplacementEpoch, retired: false,
        }), targets: [{ fileName: 'campaign.png', height: 800, scale: 1, suffix: '', width: 1_200, background: 'transparent', bitDepth: 8, format: 'png', metadata: undefined, metadataPolicy: 'strip-location', quality: undefined }],
      },
      submitControls(),
    ));
  });

  it('routes Cancel and the close affordance through the parent dismissal callback', async () => {
    const user = userEvent.setup({ delay: null });
    const onOpenChange = vi.fn();
    renderExportDialog({ onOpenChange });

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onOpenChange).toHaveBeenLastCalledWith(false);

    onOpenChange.mockClear();
    await user.click(screen.getByRole('button', { name: EXPORT_IMAGE_COPY.close }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('blocks duplicate submission and dismissal while an export is still encoding', async () => {
    const user = userEvent.setup({ delay: null });
    const onOpenChange = vi.fn();
    let resolveSubmit: (() => void) | null = null;
    const pendingSubmit = new Promise<void>((resolve) => {
      resolveSubmit = resolve;
    });
    const onSubmit = vi.fn(async (request: ExportSubmission, controls: ExportBatchControls) => {
      controls.onProgress(0, request.targets.length, 0);
      await pendingSubmit;
      await requestDownloads(request, controls);
    });
    renderExportDialog({ onOpenChange, onSubmit });

    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    const encoding = await screen.findByRole('button', { name: exportActionLabel(EXPORT_BATCH_ENCODING_LABEL, EXPORT_WORKSPACE_COPY.exportPending) }) as HTMLButtonElement;
    const cancel = screen.getByRole('button', { name: EXPORT_BATCH_STOP_LABEL }) as HTMLButtonElement;
    const close = screen.getByRole('button', { name: EXPORT_IMAGE_COPY.close }) as HTMLButtonElement;
    expect(encoding.disabled).toBe(true);
    expect(cancel.disabled).toBe(false);
    expect(close.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(close);

    fireEvent.submit(encoding.closest('form')!);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onOpenChange).not.toHaveBeenCalled();

    await act(async () => {
      resolveSubmit?.();
      await pendingSubmit;
    });
    await user.click(await screen.findByRole('button', { name: RECEIPT_COPY.done }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('shows a rejected export and does not dismiss the workspace', async () => {
    const user = userEvent.setup({ delay: null });
    const onOpenChange = vi.fn();
    const onSubmit = vi.fn(async ({ targets }: ExportSubmission, controls: ExportBatchControls) => {
      controls.onProgress(0, targets.length, 0);
      controls.onDelivery(0, { status: 'not-requested', fileName: targets[0]!.fileName, reason: 'Disk access was denied.' });
    });
    renderExportDialog({ onOpenChange, onSubmit });

    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));

    const failedName = (onSubmit.mock.calls[0]![0] as ExportSubmission).targets[0]!.fileName;
    expect((await screen.findByRole('alert')).textContent).toBe(exportBatchFailureMessage(1, 1, 0, failedName, false));
    expect(failedName).toBeTruthy();
    expect(screen.getByText('Disk access was denied.')).toBeTruthy();
    expect(onOpenChange).not.toHaveBeenCalled();
    await waitFor(() => expect(
      (screen.getByRole('button', { name: EXPORT_WORKSPACE_COPY.remaining }) as HTMLButtonElement).disabled,
    ).toBe(false));
  });

  it('names the file a queued export is on and stops it at the file boundary', async () => {
    // f1 — a queue of up to eight composites reported a flat "Encoding…", closed
    // every exit for its whole duration, and never said how many files it wrote.
    const user = userEvent.setup({ delay: null });
    const onOpenChange = vi.fn();
    let releasePause: (() => void) | undefined;
    const paused = new Promise<void>((resolve) => {
      releasePause = resolve;
    });

    const onSubmit = vi.fn(async (
      { targets }: ExportSubmission,
      controls: ExportBatchControls,
    ) => {
      let completed = 0;

      for (const [index, target] of targets.entries()) {
        if (controls.signal.aborted) {
          break;
        }

        controls.onProgress(completed, targets.length, completed);

        if (completed === 2 && onSubmit.mock.calls.length === 1) {
          await paused;
        }

        controls.onDelivery(index, { status: 'download-requested', fileName: target.fileName });
        completed += 1;
        controls.onProgress(completed, targets.length, null);
      }

      controls.onProgress(completed, targets.length, null);
    });

    renderExportDialog({ onOpenChange, onSubmit });
    await fillExportQueue(user, 8);
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(8) }));

    // The count names the file in flight, not the flat label it replaced.
    await screen.findByRole('button', { name: exportActionLabel(exportBatchEncodingLabel(2, 8), EXPORT_WORKSPACE_COPY.exportPending) });
    // The header close stays shut: a half-written batch must not vanish before
    // it has reported what it wrote.
    expect(screen.getByRole('button', { name: EXPORT_IMAGE_COPY.close }).getAttribute('aria-disabled')).toBe('true');

    const stop = screen.getByRole('button', { name: EXPORT_BATCH_STOP_LABEL }) as HTMLButtonElement;
    expect(stop.disabled).toBe(false);
    await user.click(stop);

    await act(async () => {
      releasePause?.();
      await paused;
    });

    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(exportBatchOutcomeMessage(3, 8, EXPORT_WORKSPACE_COPY.retainedHint)));
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
    await waitFor(() => expect(
      (screen.getByRole('button', { name: 'Export Remaining' }) as HTMLButtonElement).disabled,
    ).toBe(false));
    expect(screen.getByRole('button', { name: EXPORT_WORKSPACE_COPY.restart })).toBeTruthy();
    // The two hints that only repeat a button's tooltip are not drawn; Export Again… carries its hint as a title.
    expect(screen.queryByText(EXPORT_WORKSPACE_COPY.restartHint)).toBeNull();
    expect(screen.queryByText(RECEIPT_COPY.configureHint)).toBeNull();
    expect(screen.getByRole('button', { name: RECEIPT_COPY.exportAgain }).getAttribute('title')).toBe(RECEIPT_COPY.configureHint);
    // The button row holds exactly Done then Export Remaining; the two other recoveries are links under the hint.
    const stoppedFooter = screen.getByRole('dialog').querySelector('footer')!;
    const buttonRow = screen.getByRole('button', { name: 'Export Remaining' }).parentElement!;
    expect([...buttonRow.querySelectorAll('button')].map((button) => button.textContent)).toEqual([RECEIPT_COPY.done, 'Export Remaining']);
    for (const name of [EXPORT_WORKSPACE_COPY.restart, RECEIPT_COPY.exportAgain]) {
      const link = screen.getByRole('button', { name });
      expect(stoppedFooter.contains(link)).toBe(true);
      expect(buttonRow.contains(link)).toBe(false);
      expect(link.className).toContain('underline');
    }
    expect(screen.getByText(EXPORT_WORKSPACE_COPY.remainingHint).textContent).toBe('Export Remaining sends only the files not sent yet.');

    await user.click(screen.getByRole('button', { name: 'Export Remaining' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    expect(onSubmit.mock.calls[1]?.[0].targets).toHaveLength(5);
    expect(onOpenChange).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: RECEIPT_COPY.done }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('settles into Done after Stop arrives while the final queued file settles', async () => {
    const user = userEvent.setup({ delay: null });
    const onOpenChange = vi.fn();
    let releaseFinalFile: (() => void) | undefined;
    const finalFileSettled = new Promise<void>((resolve) => {
      releaseFinalFile = resolve;
    });
    const onSubmit = vi.fn(async (
      { targets }: ExportSubmission,
      controls: ExportBatchControls,
    ) => {
      controls.onProgress(0, targets.length, 0);
      controls.onDelivery(0, { status: 'download-requested', fileName: targets[0]!.fileName });
      controls.onProgress(1, targets.length, 1);
      await finalFileSettled;
      controls.onDelivery(1, { status: 'download-requested', fileName: targets[1]!.fileName });
      controls.onProgress(2, targets.length, null);
    });

    renderExportDialog({ onOpenChange, onSubmit });
    await fillExportQueue(user, 2);
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(2) }));
    await screen.findByRole('button', { name: exportActionLabel(exportBatchEncodingLabel(1, 2), EXPORT_WORKSPACE_COPY.exportPending) });

    await user.click(screen.getByRole('button', { name: EXPORT_BATCH_STOP_LABEL }));
    await act(async () => {
      releaseFinalFile?.();
      await finalFileSettled;
    });

    expect(onOpenChange).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: RECEIPT_COPY.done }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.queryByRole('button', { name: 'Export Remaining' })).toBeNull();
    expect(screen.queryByRole('button', { name: EXPORT_WORKSPACE_COPY.restart })).toBeNull();
  });

  it('leads a part-way failed queue with the count it actually wrote', async () => {
    const user = userEvent.setup({ delay: null });
    const onOpenChange = vi.fn();
    const onSubmit = vi.fn(async (
      { targets }: ExportSubmission,
      controls: ExportBatchControls,
    ) => {
      controls.onProgress(0, targets.length, 0);
      controls.onDelivery(0, { status: 'download-requested', fileName: targets[0]!.fileName });
      controls.onProgress(1, targets.length, 1);
      controls.onDelivery(1, { status: 'download-requested', fileName: targets[1]!.fileName });
      controls.onProgress(2, targets.length, 2);

      throw new Error('Disk access was denied.');
    });

    renderExportDialog({ onOpenChange, onSubmit });
    await fillExportQueue(user, 8);
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(8) }));

    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(
      exportBatchOutcomeMessage(2, 8, EXPORT_DELIVERY_COPY.failed),
    ));
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('holds Restart Selected, like Export, when pressing it settles an empty size field', async () => {
    const user = userEvent.setup({ delay: null });
    const onSubmit = vi.fn(async ({ targets }: ExportSubmission, controls: ExportBatchControls) => {
      controls.onDelivery(0, { status: 'download-requested', fileName: targets[0]!.fileName });
      controls.onProgress(1, targets.length, 1);
      throw new Error('Disk access was denied.');
    });
    renderExportDialog({ onSubmit });
    await fillExportQueue(user, 2);
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(2) }));
    const restart = await screen.findByRole<HTMLButtonElement>('button', { name: EXPORT_WORKSPACE_COPY.restart });
    const scale = sizeField(EXPORT_WORKSPACE_COPY.scale);
    const before = scale.value;
    await user.clear(scale);
    await user.click(restart);
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(scale.value).toBe(before);
    expect(screen.getByText(DRAFT_SUBMIT_HELD_NOTICE)).toBeTruthy();
    await user.click(restart);
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it('stops a single file before any download is requested', async () => {
    const user = userEvent.setup({ delay: null });
    let resolveSubmit: (() => void) | undefined;
    const pendingSubmit = new Promise<void>((resolve) => {
      resolveSubmit = resolve;
    });
    const onSubmit = vi.fn(async (request: ExportSubmission, controls: ExportBatchControls) => {
      controls.onProgress(0, request.targets.length, 0);
      await pendingSubmit;
      await requestDownloads(request, controls);
    });
    renderExportDialog({ onSubmit });

    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));

    await screen.findByRole('button', { name: exportActionLabel(EXPORT_BATCH_ENCODING_LABEL, EXPORT_WORKSPACE_COPY.exportPending) });
    const stop = screen.getByRole('button', { name: EXPORT_BATCH_STOP_LABEL });
    await user.click(stop);
    expect(onSubmit.mock.calls[0]![1].signal.aborted).toBe(true);

    await act(async () => {
      resolveSubmit?.();
      await pendingSubmit;
    });
  });

  it('states the effective precision 16-bit TIFF actually carries, not 16 bits per channel', async () => {
    // f7 — ADR 0017 §4: the float16 pipeline gives roughly 11–12 effective bits
    // after sRGB encoding, "not 16 independent bits of scene information, and
    // the feature is not described as such". The enabled tooltip described it
    // as exactly that.
    const user = userEvent.setup({ delay: null });
    renderExportDialog({ actions: createCanvasActions(true), initialFormat: 'tiff' });

    await user.hover(screen.getByRole('radio', { name: '16-bit' }));

    const tooltip = await screen.findByRole('tooltip');

    expect(tooltip.textContent).toContain(EXPORT_DEEP_COLOR_TOOLTIP);
    expect(tooltip.textContent).not.toContain('16 bits per channel');
  });

  it('keeps the deep-color claim inside what ADR 0017 permits', () => {
    // A property of the sentence itself, so a future rewrite cannot quietly
    // re-promise the precision the pipeline does not hold.
    expect(EXPORT_DEEP_COLOR_TOOLTIP).not.toMatch(/16 bits per channel/u);
    expect(EXPORT_DEEP_COLOR_TOOLTIP).toContain('effective bits');
    expect(EXPORT_DEEP_COLOR_TOOLTIP).toContain('not 16 independent bits');
    // The label names the container, which really is 16-bit; only the quality
    // claim moved.
    expect(EXPORT_DEEP_COLOR_TOOLTIP.startsWith('Deep color: a 16-bit TIFF')).toBe(true);
  });

  it('draws the canonical dialog surface rather than a hand-copied one', () => {
    // Asserted as equality, not containment, so the next change to the shared
    // surface cannot silently skip the one dialog that used to copy it.
    renderExportDialog();

    const surface = screen.getByRole('dialog');

    expect(surface.className).toBe(dialogSurfaceClass({
      className: 'data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out',
      widthClass: 'w-[min(860px,calc(100vw-24px))]',
    }));
  });

  it('gives the largest dialog in the app the same 44px dismiss target as every other', () => {
    renderExportDialog();

    expect(screen.getByRole('button', { name: EXPORT_IMAGE_COPY.close }).className).toContain('h-11');
  });

  it('gives its hand-rolled footer the same phone-sized targets as the shared one', () => {
    renderExportDialog();

    for (const name of ['Cancel', exportSelectedActionLabel(1)]) {
      const action = screen.getByRole('button', { name });
      expect(action.className).toContain('min-h-11');
      expect(action.className).toContain('md:min-h-8');
    }
  });

  // UX9 G9. Every toggle in this dialog was 28 px tall on a touch screen, half
  // the 44 px the dialog's own close button and footer already honour. The
  // primitive's default stays put for the 40 px options bar; the groups
  // that live in this dialog opt into the floor.
  it('gives its toggle groups the 44px coarse-pointer floor the rest of the dialog has', () => {
    renderExportDialog({ actions: createCanvasActions(true), initialFormat: 'tiff' });

    for (const label of [EXPORT_FLOW_COPY.previewMode, 'Show preview on', 'Export scope', 'Export output matte', 'TIFF bit depth']) {
      const group = document.querySelector('[aria-label="' + label + '"][role="radiogroup"]');
      expect(group, label).toBeTruthy();

      for (const item of Array.from(group!.children).filter((child) => child.getAttribute('aria-hidden') !== 'true')) {
        const control = item.matches('button, [role="radio"]') ? item : item.querySelector('button, [role="radio"]');
        expect(control, label).toBeTruthy();
        expect(control!.className, label).toContain(TOGGLE_GROUP_COARSE_FLOOR_CLASS);
      }
    }
  });

  it('lets an uncommitted size draft keep the workspace open on the first Escape', async () => {
    // Everything configured here — the size queue, the metadata, the scope —
    // lives in this one surface, so dismissing on the Escape that was meant to
    // undo a mistyped width discarded all of it.
    const user = userEvent.setup({ delay: null });
    const onOpenChange = vi.fn();
    renderExportDialog({ onOpenChange });

    const scale = sizeField('Scale %') as HTMLInputElement;
    await user.click(scale);
    fireEvent.change(scale, { target: { value: '250' } });

    await user.keyboard('{Escape}');
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(scale.value).toBe('100');

    await user.keyboard('{Escape}');
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('keeps format, quality and dimensions before independently collapsed advanced controls', async () => {
    const user = userEvent.setup({ delay: null });
    renderExportDialog({ initialFormat: 'jpeg', expandOptions: false });
    const edge = await screen.findByRole('spinbutton', { name: EXPORT_FLOW_COPY.longEdge });
    // Width sits under the size disclosure, which starts collapsed like the advanced ones.
    expect(screen.getByRole('button', { name: EXPORT_FLOW_COPY.moreSizes }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('spinbutton', { name: EXPORT_WORKSPACE_COPY.width })).toBeNull();
    const width = sizeField(EXPORT_WORKSPACE_COPY.width);
    expect(edge.compareDocumentPosition(width) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(formatCards()).toBeTruthy();
    expect(screen.getByRole('slider', { name: 'Export quality' })).toBeTruthy();
    const batch = screen.getByRole('button', { name: EXPORT_WORKSPACE_COPY.batchOptions });
    const presets = screen.getByRole('button', { name: EXPORT_WORKSPACE_COPY.presetOptions });
    expect(width.compareDocumentPosition(batch) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(batch.getAttribute('aria-expanded')).toBe('false');
    expect(presets.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('list', { name: EXPORT_WORKSPACE_COPY.queueLabel })).toBeNull();
    await user.click(batch);
    expect(screen.getByRole('list', { name: EXPORT_WORKSPACE_COPY.queueLabel })).toBeTruthy();
    expect(screen.getAllByRole('spinbutton', { name: EXPORT_WORKSPACE_COPY.width })).toHaveLength(1);
    expect(presets.getAttribute('aria-expanded')).toBe('false');
    await user.click(presets);
    expect(batch.getAttribute('aria-expanded')).toBe('true');
    await user.click(batch);
    expect(screen.queryByRole('list', { name: EXPORT_WORKSPACE_COPY.queueLabel })).toBeNull();
    expect(presets.getAttribute('aria-expanded')).toBe('true');
    expect(sizeField(EXPORT_WORKSPACE_COPY.width)).toBe(width);
  });

  it('stacks Width and Height in the same label column as Scale so a four-digit size still reads', () => {
    // G1 measured Width as "160(" at 1280x720 when Width and Height shared a
    // two-column grid. Each field now takes the full column width and its input
    // starts at the same x as Scale and Long edge.
    renderExportDialog();

    const width = sizeField('Width');
    const height = sizeField('Height');
    const scale = sizeField('Scale %');

    const column = width.closest('label')?.parentElement;
    expect(column).toBeTruthy();
    expect(column?.className).not.toContain('grid-cols-2');
    expect(column?.className).toContain('[&_label>span:first-child]:min-w-[4.5rem]');
    expect(height.closest('label')?.parentElement).toBe(column);
    expect(scale.closest('label')?.parentElement).toBe(column);
  });

  it('lets a refused export state its whole reason instead of one clipped line', async () => {
    // The footer's file-name preview is truncated on purpose; the refusal reason
    // beside it is the one string the operator has to read in full.
    const user = userEvent.setup({ delay: null });
    const reason = EXPORT_DELIVERY_COPY.deepUnavailable;
    const onSubmit = vi.fn(async () => {
      throw new ExportRefusal(reason);
    });
    renderExportDialog({ onSubmit });

    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(exportBatchOutcomeMessage(0, 1, reason));
    expect(alert.className).not.toContain('truncate');
  });

  it('opens on the long edge field rather than on its own close button', async () => {
    // The focus scope takes the first tabbable candidate, and in this hand-rolled
    // surface that is the header's close button — so the first Enter after
    // opening the largest dialog in the app dismissed it. Long edge is the one
    // visible size field, so the dialog opens there.
    renderExportDialog();

    const edge = screen.getByRole('spinbutton', { name: EXPORT_FLOW_COPY.longEdge });

    await waitFor(() => expect(document.activeElement).toBe(edge));
    expect(document.activeElement?.tagName).toBe('INPUT');
  });
});

/*
 * Round 6, rule 12. `Tooltip.tsx` hands its content to a Radix trigger with no
 * handling of `disabled`, and a disabled native button dispatches no pointer
 * events and takes no focus — so both routes Radix opens a tooltip on are dead
 * and every refusal sentence computed for these controls reached nobody. The
 * sentences are written once and now ride the accessible name as well.
 */
describe('Export for Web names the reason a queue control is refused', () => {
  it('tells a 16-bit TIFF user why the size queue is locked', async () => {
    const user = userEvent.setup({ delay: null });
    renderExportDialog({ actions: createCanvasActions(true), initialFormat: 'tiff' });

    await user.click(screen.getByRole('radio', { name: '16-bit' }));

    expect(screen.getByRole('button', { name: /^Add Size/u }).getAttribute('aria-label'))
      .toBe('Add Size. 16-bit TIFF locks the size queue');
    expect(screen.getByRole('button', { name: /^Remove export size 1/u }).getAttribute('aria-label'))
      .toBe('Remove export size 1. 16-bit TIFF locks the size queue');
  });

  it('tells a single-size user why the last size cannot be removed', () => {
    renderExportDialog();

    // Route (a): TooltipIconButton keeps its button focusable and marks it
    // aria-disabled instead of native disabled, so the tooltip still opens.
    const remove = screen.getByRole('button', { name: /^Remove export size 1/u });

    expect(remove.getAttribute('aria-label')).toBe('Remove export size 1. Keep at least one export size');
    expect(remove.getAttribute('aria-disabled')).toBe('true');
    expect(remove.tagName).toBe('BUTTON');
    expect((remove as HTMLButtonElement).disabled).toBe(false);
  });

  it('tells a user with no preset chosen why Delete is refused', () => {
    renderExportDialog();

    const remove = screen.getByRole('button', { name: /^Delete saved export preset/u });

    expect(remove.getAttribute('aria-label')).toBe('Delete saved export preset. Choose a saved preset to delete');
    expect(remove.getAttribute('aria-disabled')).toBe('true');
  });
});

/* The shared raised header inherits its text; measure emitted tokens against both shipped palettes. */
describe('Export for Web keeps its raised header on a token that carries prose', () => {
  it('says its name once and emits no text token the raised header it renders on fails', () => {
    renderExportDialog();

    // UX12 — the subtitle restated the title, so the header carries the name alone and the
    // dialog declares no description rather than reading a removed sentence aloud on open.
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-describedby')).toBeNull();
    const header = screen.getByRole('heading', { name: EXPORT_IMAGE_COPY.title }).parentElement!;
    expect(header.textContent).toBe(EXPORT_IMAGE_COPY.title);

    const emitted = new Set(['text-primary']);
    for (const element of Array.from(header.querySelectorAll<HTMLElement>('*')).concat(header)) {
      const classes = typeof element.className === 'string' ? element.className.split(/\s+/u) : [];
      for (const token of ['text-primary', 'text-secondary', 'text-muted']) {
        if (classes.includes(token)) emitted.add(token);
      }
    }
    const css = readFileSync(resolve(import.meta.dirname ?? __dirname, '../../theme/tokens.css'), 'utf8');
    for (const selector of [':root', ":root[data-theme='light']"]) {
      const block = css.slice(css.indexOf(selector + ' {')).split('}')[0];
      const tokens = new Map(Array.from(block.matchAll(/--([\w-]+):\s*(#[\da-f]{6})/giu), match => [match[1], match[2]]));
      const background = tokens.get('bg-panel-raised');
      expect(background).toBeDefined();
      for (const token of emitted) {
        const foreground = tokens.get(token);
        expect(foreground).toBeDefined();
        expect(contrastRatio(foreground!, background!), selector + ' ' + token).toBeGreaterThanOrEqual(TEXT_CONTRAST_FLOOR);
      }
    }
  });
});

describe('Export for Web size chips keep desktop density', () => {
  it('keeps Add size at 28 px and quick scales at 24 px', () => {
    renderExportDialog();

    const addSize = screen.getByRole('button', { name: /^Add Size/u });
    const quickScales = ['50%', '100%', '200%', '300%'].map((label) => screen.getByRole('button', { name: label }));

    // Add size matches the 28 px (h-7) More button beside it; quick-scale pills stay 24 px (h-6).
    expect(addSize.className).toContain('h-7');
    expect(quickScales).toHaveLength(4);
    for (const chip of quickScales) {
      expect(chip.className).toContain('h-6');
    }
  });
});

/*
 * Round 7, dialogs-and-forms-5. One scroller holds both columns, so reaching
 * Format, the queue or Metadata scrolls the live preview — the thing the
 * subtitle promises — off the top of the dialog. The preview sticks instead of
 * a section moving.
 *
 * The height half of the gate is arithmetic, not taste: the scrollport is
 * viewportH minus 24 (surface inset) minus 44 (header) minus ~57 (footer) minus
 * 32 (p-4), so a 420px preview needs ~609px of viewport. At 1280x560 the port is
 * ~403px and a stuck preview would hide its own bottom with nothing left to
 * scroll — which is why the variant carries a min-height and not just `md:`.
 */
describe('Export for Web keeps the preview it promises in view', () => {
  it('sticks the preview above the viewport height at which sticking would trap it', () => {
    renderExportDialog();

    const preview = screen.getByRole('region', { name: 'Live export preview' });
    const variant = '[@media(min-width:768px)_and_(min-height:640px)]';

    expect(preview.className).toContain(variant + ':sticky');
    expect(preview.className).toContain(variant + ':top-0');
    // `self-start` is load-bearing: a stretched grid item fills its grid area, and
    // a sticky box with no travel inside its container never moves.
    expect(preview.className).toContain(variant + ':self-start');
  });
});

/*
 * Round 7, motion-feedback-loading-3. Pressing Export disabled the focused
 * control and then mutated that disabled element's text, so the only progress a
 * queue reported lived somewhere no screen reader visits and no keyboard can
 * reach — while the footer's other action was simultaneously refused. The count
 * now has a region of its own, mounted at rest so its arrival is a change, and a
 * determinate bar that owns no interactive child.
 */
describe('Export for Web speaks its queue progress instead of writing it on the button it disabled', () => {
  it('mounts the region empty, counts native requests and falls silent when a refusal speaks', async () => {
    const user = userEvent.setup({ delay: null });
    let release: (() => void) | undefined;
    const paused = new Promise<void>((resolve) => {
      release = resolve;
    });
    const onSubmit = vi.fn(async (
      { targets }: ExportSubmission,
      controls: ExportBatchControls,
    ) => {
      controls.onDelivery(0, { status: 'download-requested', fileName: targets[0]!.fileName });
      controls.onProgress(1, targets.length, 1);
      await paused;

      throw new Error('Disk access was denied.');
    });

    renderExportDialog({ onSubmit });
    await fillExportQueue(user, 2);

    // Queried by the data hook, not by role: the dialog already renders a
    // conditional role="status" for the scope fallback.
    const region = document.querySelector('[data-export-progress]');
    expect(region).not.toBeNull();
    expect(region?.getAttribute('role')).toBe('status');
    expect(region?.getAttribute('aria-live')).toBe('polite');
    expect(region?.textContent).toBe('');

    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(2) }));
    await waitFor(() => expect(region?.textContent).toBe(exportBatchEncodingLabel(1, 2)));

    const bar = screen.getByRole('progressbar');
    expect(bar.getAttribute('aria-valuemin')).toBe('0');
    expect(bar.getAttribute('aria-valuemax')).toBe('2');
    expect(bar.getAttribute('aria-valuenow')).toBe('1');
    expect(bar.getAttribute('aria-valuetext')).toBe(exportBatchEncodingLabel(1, 2));
    // Stop and Export are siblings of the bar, never its children.
    expect(bar.querySelector('button')).toBeNull();
    // The bar is 4 px tall with room above it, and the preview header is the one word Preview.
    const track = bar.querySelector('.bg-control-track')!;
    expect(track.className).toContain('h-1 ');
    expect(track.className).toContain('mt-1.5');
    expect(track.className).not.toContain('h-px');
    expect(document.querySelector('[data-export-preview] header')!.firstElementChild!.firstElementChild!.textContent).toBe('Preview');

    await act(async () => {
      release?.();
      await paused;
    });

    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(
      exportBatchOutcomeMessage(1, 2, EXPORT_DELIVERY_COPY.failed),
    ));
    expect(region?.textContent).toBe('');
    expect(screen.queryByRole('progressbar')).toBeNull();
  });
});


describe('ExportDialog exact source and visit ownership', () => {
  it('drops authored fields when refreshing to a replacement with the same name and ID', async () => {
    const user = userEvent.setup({ delay: null });
    const { onSubmit } = renderExportDialog();
    await user.click(screen.getByRole('button', { name: /Author and copyright.*Available for PNG/u }));
    const author = screen.getByRole('textbox', { name: 'Author' });
    await user.type(author, 'Previous author');
    const source = useEditorStore.getState().document!;
    act(() => useEditorStore.getState().setDocument({ ...source }));
    await user.click(screen.getByRole('button', { name: EXPORT_SOURCE_REVIEW_COPY.refresh }));

    expect(author).toHaveProperty('value', '');
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    expect(vi.mocked(onSubmit).mock.calls[0]?.[0].targets).toMatchObject([{ metadata: undefined }]);
  });

  it('retires an away-and-back source until explicit refresh while preserving settings', async () => {
    const user = userEvent.setup({ delay: null });
    const onSubmit = vi.fn<ExportDialogProps['onSubmit']>(async () => undefined);
    const { actions } = renderExportDialog({ onSubmit });
    await waitFor(() => expect(actions.snapshotComposite).toHaveBeenCalled());
    const original = useEditorStore.getState().document!;
    const captures = vi.mocked(actions.snapshotComposite).mock.calls.length;
    fireEvent.change(screen.getByRole('textbox', { name: 'File name' }), { target: { value: 'retained-name' } });
    await act(async () => {
      useEditorStore.getState().setDocument({ ...original });
      useEditorStore.getState().setDocument(original);
    });
    expect(screen.getAllByText(EXPORT_SOURCE_REVIEW_COPY.changed).length).toBeGreaterThan(0);
    const exportButton = screen.getByRole('button', { name: new RegExp(`^${exportSelectedActionLabel(1)}`, 'u') }) as HTMLButtonElement;
    expect(exportButton.disabled).toBe(true);
    fireEvent.submit(exportButton.closest('form')!);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(vi.mocked(actions.snapshotComposite).mock.calls.length).toBe(captures);
    expect((screen.getByRole('textbox', { name: 'File name' }) as HTMLInputElement).value).toBe('retained-name');
    await user.click(screen.getByRole('button', { name: EXPORT_SOURCE_REVIEW_COPY.refresh }));
    await waitFor(() => expect(vi.mocked(actions.snapshotComposite).mock.calls.length).toBeGreaterThan(captures));
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    const admitted = vi.mocked(onSubmit).mock.calls[0]?.[0] as ExportSubmission;
    expect(admitted.sourceExpectation.document.deref()).toBe(original);
    expect(admitted.sourceExpectation.replacementEpoch).toBe(useEditorStore.getState().documentReplacementEpoch);
    expect(admitted.targets[0]?.fileName).toBe('retained-name.png');
  });

  it('keeps the captured prefix factual when the source changes during a held file', async () => {
    const user = userEvent.setup({ delay: null });
    let settle!: () => void;
    const held = new Promise<void>((resolve) => { settle = resolve; });
    const onSubmit = vi.fn(async (request: ExportSubmission, controls: ExportBatchControls) => {
      controls.onProgress(0, request.targets.length, 0);
      await held;
      controls.onDelivery(0, { status: 'download-requested', fileName: request.targets[0]!.fileName });
      controls.onProgress(1, request.targets.length, 1);
      const state = useEditorStore.getState();
      if (!exportSourceMatches(request.sourceExpectation, state.document, state.documentReplacementEpoch)) {
        throw new ExportSourceChangedError();
      }
      throw new Error('The reviewed source should have retired.');
    });
    const { onOpenChange } = renderExportDialog({ onSubmit });
    await fillExportQueue(user, 2);
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(2) }));
    await act(async () => { useEditorStore.getState().setDocument({ ...useEditorStore.getState().document! }); });
    await act(async () => { settle(); await held; });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(exportBatchOutcomeMessage(1, 2, EXPORT_SOURCE_REVIEW_COPY.stopped)));
    expect(screen.getAllByText(EXPORT_WORKSPACE_COPY.downloadRequested)).toHaveLength(1);
    expect(screen.getAllByText(EXPORT_WORKSPACE_COPY.notRequested)).toHaveLength(1);
    // Each file line carries a status icon whose tooltip repeats the words beside it.
    expect([...document.querySelectorAll('[data-export-file-status]')].map((line) => line.getAttribute('data-export-file-status'))).toEqual(['done', 'skipped']);
    expect(document.querySelector('[data-export-file-status="done"] [title]')?.getAttribute('title')).toBe(EXPORT_WORKSPACE_COPY.downloadRequested);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('ignores old held completion after close and reopen', async () => {
    const user = userEvent.setup({ delay: null });
    let settle!: () => void;
    let oldControls!: ExportBatchControls;
    const held = new Promise<void>((resolve) => { settle = resolve; });
    const onSubmit = vi.fn((_request: ExportSubmission, controls: ExportBatchControls) => {
      oldControls = controls;
      return held;
    });
    const actions = createCanvasActions();
    const onOpenChange = vi.fn();
    const view = renderExportDialog({ actions, onSubmit, onOpenChange });
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    view.rerender(<ExportHarness actions={actions} onOpenChange={onOpenChange} onSubmit={onSubmit} open={false} />);
    expect(oldControls.signal.aborted).toBe(true);
    view.rerender(<ExportHarness actions={actions} onOpenChange={onOpenChange} onSubmit={onSubmit} open />);
    await act(async () => { oldControls.onProgress(1, 1, null); settle(); await held; });
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.queryByRole('button', { name: exportActionLabel(EXPORT_BATCH_ENCODING_LABEL, EXPORT_WORKSPACE_COPY.exportPending) })).toBeNull();
  });
});

describe('ExportDialog historical delivery and fresh submission', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  async function pendingDelivery() {
    const user = userEvent.setup({ delay: null });
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const onSubmit = vi.fn(async (request: ExportSubmission, controls: ExportBatchControls) => {
      await pending;
      await requestDownloads(request, controls);
    });
    const onOpenChange = vi.fn();
    const view = renderExportDialog({ onSubmit, onOpenChange });
    const primary = screen.getByRole('button', { name: exportSelectedActionLabel(1) }) as HTMLButtonElement;
    const rect = new DOMRect(0, 0, 100, 30);
    vi.spyOn(primary, 'getClientRects').mockReturnValue(Object.assign([rect], { item: () => rect }));
    await clickWhenEnabled(user, primary);
    await waitFor(() => expect(primary.disabled).toBe(true));
    // jsdom cannot blur a disabled button; model Chromium's disabling blur while keeping the guard.
    primary.disabled = false;
    primary.blur();
    primary.disabled = true;
    expect(document.activeElement).toBe(document.body);
    const finish = async () => { await act(async () => { release(); await pending; }); };
    return { user, primary, onSubmit, onOpenChange, view, finish };
  }

  it('restores the primary seat after native disabled-button blur and successful delivery', async () => {
    const { user, primary, onSubmit, onOpenChange, finish } = await pendingDelivery();
    fireEvent.submit(primary.closest('form')!);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    await finish();
    const configure = await screen.findByRole('button', { name: RECEIPT_COPY.done });
    expect(configure).toBe(primary);
    expect(document.activeElement).toBe(primary);
    expect(primary.disabled).toBe(false);
    fireEvent.submit(primary.closest('form')!);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: RECEIPT_COPY.done }));
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('restores the primary seat after Radix recovers disabled-button blur to the same dialog', async () => {
    const { primary, finish } = await pendingDelivery();
    const surface = screen.getByRole('dialog');
    surface.focus();
    expect(document.activeElement).toBe(surface);
    await finish();
    await screen.findByRole('button', { name: RECEIPT_COPY.done });
    expect(document.activeElement).toBe(primary);
  });

  it.each(['later focus', 'focus returned to body', 'pointer gesture', 'keyboard gesture',
    'window departure', 'unfocused document', 'hidden view', 'closed surface'] as const)(
    'does not restore the primary seat after %s', async (departure) => {
      const { primary, finish } = await pendingDelivery();
      const name = screen.getByRole('textbox', { name: 'File name' });
      if (departure === 'later focus' || departure === 'focus returned to body') {
        name.focus();
        if (departure === 'focus returned to body') name.blur();
      } else if (departure === 'pointer gesture') {
        fireEvent.pointerDown(screen.getByRole('dialog'));
      } else if (departure === 'keyboard gesture') {
        fireEvent.keyDown(document.body, { key: 'Tab' });
      } else if (departure === 'window departure') {
        fireEvent.blur(window);
        fireEvent.focus(window);
      } else if (departure === 'unfocused document') {
        vi.spyOn(document, 'hasFocus').mockReturnValue(false);
      } else if (departure === 'hidden view') {
        const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
        fireEvent(document, new Event('visibilitychange'));
        visibility.mockReturnValue('visible');
        fireEvent(document, new Event('visibilitychange'));
      } else {
        screen.getByRole('dialog').setAttribute('data-state', 'closed');
      }
      await finish();
      await screen.findByRole('button', { name: RECEIPT_COPY.done });
      expect(document.activeElement).not.toBe(primary);
      if (departure === 'later focus') expect(document.activeElement).toBe(name);
    },
  );

  it('retires the old primary focus intent when the dialog closes and reopens before delivery settles', async () => {
    const { primary, onSubmit, onOpenChange, view, finish } = await pendingDelivery();
    view.rerender(<ExportHarness actions={view.actions} onSubmit={onSubmit} onOpenChange={onOpenChange} open={false} />);
    view.rerender(<ExportHarness actions={view.actions} onSubmit={onSubmit} onOpenChange={onOpenChange} open />);
    const edge = screen.getByRole('spinbutton', { name: EXPORT_FLOW_COPY.longEdge });
    await waitFor(() => expect(document.activeElement).toBe(edge));
    await finish();
    expect(document.activeElement).toBe(edge);
    expect(primary.isConnected).toBe(false);
    expect(screen.queryByRole('button', { name: RECEIPT_COPY.done })).toBeNull();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('does not restore primary focus when Stop aborts a queue whose final file still completes', async () => {
    const user = userEvent.setup({ delay: null });
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const onSubmit = vi.fn(async ({ targets }: ExportSubmission, controls: ExportBatchControls) => {
      controls.onDelivery(0, { status: 'download-requested', fileName: targets[0]!.fileName });
      controls.onProgress(1, targets.length, 1);
      await pending;
      controls.onDelivery(1, { status: 'download-requested', fileName: targets[1]!.fileName });
      controls.onProgress(2, targets.length, null);
    });
    renderExportDialog({ onSubmit });
    await fillExportQueue(user, 2);
    const primary = screen.getByRole('button', { name: exportSelectedActionLabel(2) }) as HTMLButtonElement;
    const rect = new DOMRect(0, 0, 100, 30);
    vi.spyOn(primary, 'getClientRects').mockReturnValue(Object.assign([rect], { item: () => rect }));
    await clickWhenEnabled(user, primary);
    await waitFor(() => expect(primary.disabled).toBe(true));
    primary.disabled = false;
    primary.blur();
    primary.disabled = true;
    // Click without pointer/focus movement isolates Stop's revocation from gesture retirement.
    fireEvent.click(screen.getByRole('button', { name: EXPORT_BATCH_STOP_LABEL }));
    expect(onSubmit.mock.calls[0]![1].signal.aborted).toBe(true);
    await act(async () => { release(); await pending; });
    await screen.findByRole('button', { name: RECEIPT_COPY.done });
    expect(document.activeElement).not.toBe(primary);
    expect(screen.getByRole('button', { name: RECEIPT_COPY.done })).toBeTruthy();
    fireEvent.submit(primary.closest('form')!);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it.each(['download-requested', 'request-unconfirmed'] as const)('shows compact completion only for a clean requested download, with %s evidence', async (status) => {
    const user = userEvent.setup({ delay: null });
    const onSubmit = vi.fn(async (request: ExportSubmission, controls: ExportBatchControls) => {
      controls.onDelivery(0, { status, fileName: request.targets[0]!.fileName, byteSize: 2048 });
    });
    renderExportDialog({ onSubmit });
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    await waitFor(() => expect(screen.getByRole('dialog').querySelector('form')?.getAttribute('aria-busy')).toBe('false'));
    if (status === 'download-requested') {
      expect(screen.getByText(exportCompletedFileLine('campaign.png', '2.0 KB')).parentElement!.className).toContain('px-4');
      expect(screen.queryByRole('region', { name: EXPORT_WORKSPACE_COPY.manifestTitle })).toBeNull();
      expect(screen.getAllByRole('button', { name: RECEIPT_COPY.exportAgain })).toHaveLength(1);
      await user.click(screen.getByRole('button', { name: EXPORT_COMPLETION_COPY.details }));
      expect(screen.getByRole('region', { name: EXPORT_WORKSPACE_COPY.manifestTitle })).toBeTruthy();
      expect(screen.getByText(EXPORT_COMPLETION_COPY.browserLimit)).toBeTruthy();
      // Details only reports: no preview, no editable setting, no second copy under Last Export.
      expect(screen.queryByRole('region', { name: 'Live export preview' })).toBeNull();
      expect(screen.queryByRole('textbox')).toBeNull();
      expect(screen.queryByRole('radiogroup')).toBeNull();
      expect(screen.queryByRole('button', { name: RECEIPT_COPY.title })).toBeNull();
      expect(onSubmit).toHaveBeenCalledTimes(1);
      // Export Again… brings the same settings back and the file name takes focus.
      const rect = { width: 1, height: 1 } as DOMRect;
      const fileName = document.querySelector<HTMLInputElement>('[data-export-output] input')!;
      const typed = fileName.value;
      vi.spyOn(document, 'hasFocus').mockReturnValue(true);
      vi.spyOn(fileName, 'getClientRects').mockImplementation(() =>
        Object.assign(fileName.closest<HTMLElement>('[data-export-settings]')!.style.display === 'none' ? [] : [rect], { item: () => rect }) as unknown as DOMRectList);
      await user.click(screen.getByRole('button', { name: RECEIPT_COPY.exportAgain }));
      expect(screen.getByRole('region', { name: 'Live export preview' })).toBeTruthy();
      expect(screen.getByRole('textbox', { name: 'File name' })).toBe(fileName);
      expect(fileName.value).toBe(typed);
      expect(document.activeElement).toBe(fileName);
    } else {
      expect(screen.queryByRole('button', { name: EXPORT_COMPLETION_COPY.details })).toBeNull();
      expect(screen.getByRole('region', { name: EXPORT_WORKSPACE_COPY.manifestTitle })).toBeTruthy();
      expect(screen.getByRole('button', { name: exportRecoveryChoiceLabel(EXPORT_WORKSPACE_COPY.retryFile, 'campaign.png') })).toBeTruthy();
    }
  });

  it('offers Show in Finder after a single export only where the app can show the file', async () => {
    const user = userEvent.setup({ delay: null });
    const reveal = vi.fn(async () => undefined);
    installPlatformHost({ ...webPlatformHost, files: { reveal } } as unknown as Parameters<typeof installPlatformHost>[0]);
    try {
      const onSubmit = vi.fn(requestDownloads);
      renderExportDialog({ onSubmit });
      await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
      await screen.findByRole('button', { name: RECEIPT_COPY.done });
      await user.click(screen.getByRole('button', { name: 'Show in Finder' }));
      expect(reveal).toHaveBeenCalledExactlyOnceWith({ name: onSubmit.mock.calls[0]![0].targets[0]!.fileName });
    } finally {
      cleanup();
      installPlatformHost(webPlatformHost);
    }
    renderExportDialog({ onSubmit: vi.fn(requestDownloads) });
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    await screen.findByRole('button', { name: RECEIPT_COPY.done });
    expect(screen.queryByRole('button', { name: 'Show in Finder' })).toBeNull();
  });

  it('keeps the terminal primary seat, refuses implicit submit and requires a fresh export gesture', async () => {
    const user = userEvent.setup({ delay: null });
    const onSubmit = vi.fn(requestDownloads);
    const onOpenChange = vi.fn();
    renderExportDialog({ onSubmit, onOpenChange });
    const primary = screen.getByRole('button', { name: exportSelectedActionLabel(1) });
    await clickWhenEnabled(user, primary);
    const configure = await screen.findByRole('button', { name: RECEIPT_COPY.done });
    expect(configure).toBe(primary);
    expect(configure.getAttribute('type')).toBe('button');
    expect(document.querySelector('[data-export-progress]')?.textContent).toBe(exportBatchOutcomeMessage(1, 1));
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.submit(configure.closest('form')!);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    // Export Again… opens the settings, so it carries the ellipsis; it sits in the footer, immediately left of Done.
    const again = screen.getByRole('button', { name: 'Export Again…' });
    expect(again.getAttribute('title')).toBe(RECEIPT_COPY.configureHint);
    expect(again.nextElementSibling).toBe(configure.closest('[data-radix-popper-content-wrapper]') ?? configure);
    await user.click(again);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: exportSelectedActionLabel(1) })).toBe(primary);
    expect(screen.queryByRole('button', { name: EXPORT_WORKSPACE_COPY.remaining })).toBeNull();
    await user.click(screen.getByRole('button', { name: RECEIPT_COPY.title, expanded: false }));
    expect(screen.getByRole('button', { name: RECEIPT_COPY.review }).getAttribute('aria-disabled')).toBe('false');
    await clickWhenEnabled(user, primary);
    await screen.findByRole('button', { name: RECEIPT_COPY.done });
    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect(onSubmit.mock.calls[1]?.[0].targets).toEqual(onSubmit.mock.calls[0]?.[0].targets);
    await user.click(screen.getByRole('button', { name: RECEIPT_COPY.done }));
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('retains detached details across close/reopen without restoring live recovery authority', async () => {
    const user = userEvent.setup({ delay: null });
    const onSubmit = vi.fn(requestDownloads);
    const actions = createCanvasActions();
    const onOpenChange = vi.fn();
    const view = renderExportDialog({ actions, onSubmit, onOpenChange });
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    await user.click(await screen.findByRole('button', { name: RECEIPT_COPY.done }));
    view.rerender(<ExportHarness actions={actions} onOpenChange={onOpenChange} onSubmit={onSubmit} open={false} />);
    view.rerender(<ExportHarness actions={actions} onOpenChange={onOpenChange} onSubmit={onSubmit} open />);
    await user.click(screen.getByRole('button', { name: RECEIPT_COPY.title, expanded: false }));
    await user.click(screen.getByRole('button', { name: RECEIPT_COPY.review }));
    const { EXPORT_DELIVERY_RECEIPT_COPY: copy } = await import('./export-delivery-review-lazy/exportDeliveryReceiptCopy');
    await screen.findByRole('heading', { name: copy.title });
    expect(screen.getByText(copy.plan)).toBeTruthy();
    expect(screen.getByText(copy.handoff)).toBeTruthy();
    expect(screen.queryByRole('button', { name: EXPORT_WORKSPACE_COPY.remaining })).toBeNull();
    expect(screen.queryByRole('button', { name: EXPORT_WORKSPACE_COPY.restart })).toBeNull();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: copy.close }));
    await user.click(screen.getByRole('button', { name: RECEIPT_COPY.clear }));
    expect(screen.queryByText(RECEIPT_COPY.empty)).toBeNull();
    expect(screen.queryByRole('button', { name: RECEIPT_COPY.title })).toBeNull();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('keeps progress observational when the submitter returns no native handoff evidence', async () => {
    const user = userEvent.setup({ delay: null });
    const onSubmit = vi.fn(async ({ targets }: ExportSubmission, controls: ExportBatchControls) => {
      controls.onProgress(targets.length, targets.length, null);
    });
    renderExportDialog({ onSubmit });
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(exportBatchFailureMessage(1, 1, 0, (onSubmit.mock.calls[0]![0] as ExportSubmission).targets[0]!.fileName, false)));
    expect(screen.getByText(EXPORT_WORKSPACE_COPY.notRequested)).toBeTruthy();
    expect(screen.queryByText(EXPORT_WORKSPACE_COPY.downloadRequested)).toBeNull();
  });
});

describe('ExportDialog explicit uncertain delivery decisions', () => {
  it('requires a separate retry gesture, preserves earlier uncertainty after refusal and omits without downloading', async () => {
    const user = userEvent.setup({ delay: null });
    const onSubmit = vi.fn(async ({ targets }: ExportSubmission, controls: ExportBatchControls) => {
      if (onSubmit.mock.calls.length === 1) {
        controls.onProgress(0, targets.length, 0);
        controls.onDelivery(0, { status: 'download-requested', fileName: targets[0]!.fileName });
        controls.onProgress(1, targets.length, 1);
        controls.onDelivery(1, { status: 'request-unconfirmed', fileName: targets[1]!.fileName, reason: 'Handoff threw.' });
      } else {
        controls.onProgress(0, targets.length, 0);
        controls.onDelivery(0, { status: 'not-requested', fileName: targets[0]!.fileName, reason: 'Retry refused before handoff.' });
      }
    });
    renderExportDialog({ onSubmit });
    await fillExportQueue(user, 2);
    await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(2) }));
    const first = onSubmit.mock.calls[0]![0];
    const secondName = first.targets[1]!.fileName;
    const retryName = exportRecoveryChoiceLabel(EXPORT_WORKSPACE_COPY.retryFile, secondName);
    const omitName = exportRecoveryChoiceLabel(EXPORT_WORKSPACE_COPY.omitFile, secondName);
    await screen.findByRole('button', { name: retryName });
    expect(screen.getByRole('button', { name: exportActionLabel(EXPORT_WORKSPACE_COPY.remaining, EXPORT_WORKSPACE_COPY.chooseRecovery) }).getAttribute('disabled')).not.toBeNull();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: retryName }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    await clickWhenEnabled(user, screen.getByRole('button', { name: EXPORT_WORKSPACE_COPY.remaining }));
    await screen.findByText('Retry refused before handoff.');
    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect(onSubmit.mock.calls[1]![0].targets).toEqual([first.targets[1]]);
    expect(screen.getByText(EXPORT_WORKSPACE_COPY.earlierUnconfirmed)).toBeTruthy();
    expect(screen.getByText(EXPORT_WORKSPACE_COPY.downloadRequested)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: omitName }));
    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect(screen.getByText(EXPORT_WORKSPACE_COPY.omitChosen)).toBeTruthy();
    expect(screen.queryByRole('button', { name: EXPORT_WORKSPACE_COPY.remaining })).toBeNull();
    expect(screen.getByRole('button', { name: RECEIPT_COPY.done })).toBeTruthy();
  });
});

/*
 * UX12 A1–A2. Essentials opens the simple form: the same component, state and `submit` arranged
 * smaller. These pin what it shows, the remembered switch to the full form, the one line that
 * names settings it does not show, and that one state produces one export request in both forms.
 */
describe('Export for Web in Essentials', () => {
  beforeEach(() => {
    localStorage.removeItem('gimpshop:exportMoreOptions');
    useEditorStore.setState({ experienceMode: 'essentials' });
  });

  const moreOptions = () => screen.getByRole('button', { name: EXPORT_MORE_OPTIONS_LABEL });
  const form = () => screen.getByRole('dialog').getAttribute('data-export-form');
  const footerSummary = () => screen.getByRole('dialog').querySelector('footer .line-clamp-2')?.textContent;

  it('opens on the simple form: preview, format, quality where it applies, size, file name, Cancel and Export', async () => {
    const user = userEvent.setup({ delay: null });
    renderExportDialog();

    expect(form()).toBe('simple');
    expect(moreOptions().getAttribute('aria-expanded')).toBe('false');
    for (const [role, name] of [
      ['radiogroup', EXPORT_IMAGE_COPY.formatLabel], ['textbox', 'File name'], ['spinbutton', EXPORT_FLOW_COPY.longEdge],
      ['button', 'Cancel'], ['button', exportPrimaryActionLabel(true, 1, 1)],
    ] as const) expect(screen.getByRole(role, { name })).toBeTruthy();
    // Scale, Width and Height wait under one size disclosure; the read-out says the pixel size.
    expect(screen.getByRole('status', { name: EXPORT_FLOW_COPY.outputSize }).textContent).toBe(dimensionText(1_200, 800));
    expect(screen.getByRole('button', { name: EXPORT_FLOW_COPY.moreSizes })).toBeTruthy();
    // One Privacy section with the privacy line and no Select; the simple form has no authorship fields.
    expect(screen.queryByRole('combobox', { name: EXPORT_FLOW_COPY.metadata })).toBeNull();
    expect(screen.getByText(EXPORT_FLOW_COPY.metadata).textContent).toBe('Privacy');
    expect(screen.getByText(EXPORT_WORKSPACE_COPY.privacySimple)).toBeTruthy();
    expect(screen.queryByText(EXPORT_FLOW_COPY.privacy)).toBeNull();
    // The privacy line points at the control on this dialog, More export options, not at a workspace not yet met.
    expect(EXPORT_WORKSPACE_COPY.privacySimple).toBe(`Location and camera details are always removed. To add an author or copyright, choose ${EXPORT_MORE_OPTIONS_LABEL}.`);
    expect(screen.getByRole('button', { name: EXPORT_MORE_OPTIONS_LABEL })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Author and copyright/u })).toBeNull();
    // One file: the footer names it alone and the primary says Export, never the counts.
    expect(exportPrimaryActionLabel(true, 1, 1)).toBe('Export Image');
    expect(screen.queryByRole('button', { name: exportSelectedActionLabel(1) })).toBeNull();
    const fileName = (screen.getByRole('textbox', { name: 'File name' }) as HTMLInputElement).value;
    expect(footerSummary()).toBe(exportFooterSummary(true, 1, 1, fileName + '.png'));
    expect(exportFooterSummary(true, 1, 1, 'a.png')).toBe('Goes to your browser’s downloads · a.png');
    expect(screen.getByText('File size')).toBeTruthy();
    // PNG has no quality; JPEG does.
    expect(screen.queryByRole('slider', { name: 'Export quality' })).toBeNull();
    for (const hidden of ['Export scope', 'Show preview on', 'Source capture', EXPORT_BYTE_LIMIT_COPY.title,
      EXPORT_FORMAT_SET_COPY.title, 'Saved preset', RECEIPT_COPY.title, 'Compare Encodings…']) {
      expect(screen.queryByText(hidden)).toBeNull();
    }
    expect(screen.queryByRole('region', { name: EXPORT_SOURCE_REVIEW_COPY.title })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Queued export sizes' })).toBeNull();
    // Nothing is hidden that Export would write, so there is no line to read.
    expect(moreOptions().getAttribute('aria-describedby')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('spinbutton', { name: EXPORT_FLOW_COPY.longEdge })));

    await selectValue(user, 'Export format', 'jpeg');
    expect(await screen.findByRole('slider', { name: 'Export quality' })).toBeTruthy();
  });

  it('switches to the full form with More export options, remembers it, and Pro never shows the switch', async () => {
    const user = userEvent.setup({ delay: null });
    const first = renderExportDialog();

    // The file name comes first; the control sits after Privacy, right above the sections it opens.
    const column = moreOptions().closest('#export-completion-details')!;
    const privacy = column.querySelector('[data-export-metadata]')!;
    expect(screen.getByRole('textbox', { name: 'File name' }).compareDocumentPosition(privacy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(privacy.nextElementSibling!.contains(moreOptions())).toBe(true);

    // The full form pushes the control 150 px down; the column scrolls so it stays under the pointer.
    const tops = [300, 450];
    const measured = [
      vi.spyOn(column, 'getBoundingClientRect').mockReturnValue({ top: 100 } as DOMRect),
      vi.spyOn(column, 'clientHeight', 'get').mockReturnValue(600),
      vi.spyOn(moreOptions(), 'getBoundingClientRect').mockImplementation(() => ({ top: tops.shift() ?? 0 }) as DOMRect),
    ];
    moreOptions().focus();
    fireEvent.click(moreOptions());
    expect(column.scrollTop).toBe(150);
    for (const spy of measured) spy.mockRestore();
    expect(form()).toBe('full');
    expect(moreOptions().getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(moreOptions());
    expect(moreOptions().closest('div')!.nextElementSibling!.textContent).toContain(EXPORT_WORKSPACE_COPY.sourceOptions);
    // The full form keeps the counts for one file too.
    const fileName = footerSummary()!.split(' · ')[2] ?? null;
    expect(footerSummary()).toBe(exportFooterSummary(false, 1, 1, fileName));
    expect(footerSummary()).toContain(exportSelectedFileSummary(1, 1, fileName));
    expect(screen.getByRole('button', { name: exportSelectedActionLabel(1) })).toBeTruthy();
    expect(screen.queryByRole('button', { name: exportPrimaryActionLabel(true, 1, 1) })).toBeNull();
    expect(screen.getByText('Export scope')).toBeTruthy();
    expect(localStorage.getItem('gimpshop:exportMoreOptions')).toBe('true');
    first.unmount();

    renderExportDialog();
    expect(form()).toBe('full');
    await user.click(moreOptions());
    expect(form()).toBe('simple');
    expect(localStorage.getItem('gimpshop:exportMoreOptions')).toBe('false');
    cleanup();

    useEditorStore.setState({ experienceMode: 'pro' });
    renderExportDialog();
    expect(form()).toBe('full');
    expect(screen.queryByRole('button', { name: EXPORT_MORE_OPTIONS_LABEL })).toBeNull();
  });

  it('hides Use Current Photo until the photo differs and Save Preset Changes until a preset is chosen', async () => {
    const user = userEvent.setup({ delay: null });
    useEditorStore.setState({ experienceMode: 'pro' });
    renderExportDialog({ documentWidth: 1000, documentHeight: 800 });
    expect(screen.queryByRole('button', { name: EXPORT_SOURCE_REVIEW_COPY.refresh })).toBeNull();
    expect(screen.queryByRole('button', { name: EXPORT_FLOW_COPY.savePreset })).toBeNull();
    await user.selectOptions(screen.getByRole('combobox', { name: EXPORT_FLOW_COPY.presets }), 'png');
    expect(screen.getByRole('button', { name: EXPORT_FLOW_COPY.savePreset })).toBeTruthy();
    act(() => useEditorStore.getState().setDocument({ ...useEditorStore.getState().document! }));
    expect(screen.getByRole('button', { name: EXPORT_SOURCE_REVIEW_COPY.refresh })).toBeTruthy();
  });

  it('keeps the source refusal and its recovery in the simple form', () => {
    renderExportDialog({ documentHeight: null, documentId: null, documentWidth: null });

    expect(form()).toBe('simple');
    const source = screen.getByRole('region', { name: EXPORT_SOURCE_REVIEW_COPY.title });
    expect(source.textContent).toContain(EXPORT_SOURCE_REVIEW_COPY.unavailable);
    expect(screen.getByRole('button', { name: EXPORT_SOURCE_REVIEW_COPY.refresh })).toBeTruthy();
  });

  // Layer scope, a second size, a WebP companion and a byte limit: four settings the simple form does not show.
  async function configureInFullForm(user: ReturnType<typeof userEvent.setup>) {
    await clickWhenEnabled(user, screen.getByRole('radio', { name: 'Layer' }));
    await clickWhenEnabled(user, screen.getByRole('button', { name: '200%' }));
    await user.click(screen.getByRole('checkbox', { name: 'Also export WebP' }));
    await user.click(screen.getByRole('checkbox', { name: EXPORT_BYTE_LIMIT_COPY.enable }));
    await user.clear(screen.getByRole('textbox', { name: EXPORT_BYTE_LIMIT_COPY.value }));
    await user.type(screen.getByRole('textbox', { name: EXPORT_BYTE_LIMIT_COPY.value }), '2');
    await user.tab();
  }

  it('keeps the active-layer copy suffix visible in the export preview', async () => {
    const name = 'Long original product name in an export preview copy 2';
    localStorage.setItem('gimpshop:exportMoreOptions', 'true');
    const user = userEvent.setup({ delay: null });
    renderExportDialog({ activeLayerExportable: true, activeLayerName: name });

    await clickWhenEnabled(user, screen.getByRole('radio', { name: 'Layer' }));
    const preview = screen.getByRole('region', { name: 'Live export preview' });
    expect(within(preview).getByTitle(name).contains(within(preview).getByText('copy 2'))).toBe(true);
  });

  it('exports exactly what the full form would from the same state, and names what it does not show', async () => {
    const requests: ExportSubmission[] = [];
    const record = vi.fn(async (submission: ExportSubmission, controls: ExportBatchControls) => {
      requests.push(submission);
      await requestDownloads(submission, controls);
    });
    const exportButton = () => screen.getByRole('button', { name: new RegExp('^' + exportSelectedActionLabel(4), 'u') });

    // Full form: configure and export.
    let user = userEvent.setup({ delay: null });
    localStorage.setItem('gimpshop:exportMoreOptions', 'true');
    renderExportDialog({ activeLayerExportable: true, activeLayerName: 'Hero', onSubmit: record });
    expect(form()).toBe('full');
    await configureInFullForm(user);
    await clickWhenEnabled(user, exportButton());
    await waitFor(() => expect(requests).toHaveLength(1));
    cleanup();

    // Clear remembered sizing so both independent setups begin at native size.
    localStorage.removeItem('gimpshop:export-last:png');
    // Same state, then the simple form: it says what it is not showing and exports the same request.
    user = userEvent.setup({ delay: null });
    renderExportDialog({ activeLayerExportable: true, activeLayerName: 'Hero', onSubmit: record });
    await configureInFullForm(user);
    await user.click(moreOptions());
    expect(form()).toBe('simple');
    const line = screen.getByText(/^Also exporting:/u);
    expect(line.textContent).toBe('Also exporting: Layer only · 2 sizes · WebP copies · size limit');
    expect(moreOptions().getAttribute('aria-describedby')).toBe(line.id);
    // More than one file: the simple form keeps the counts on the footer and the primary.
    expect(footerSummary()).toBe(exportFooterSummary(true, 4, 4, null));
    await clickWhenEnabled(user, exportButton());
    await waitFor(() => expect(requests).toHaveLength(2));

    const comparable = ({ sourceExpectation: _source, ...request }: ExportSubmission) => request;
    expect(requests[0]!.targets).toHaveLength(4);
    expect(requests[0]!.scope).toBe('active-layer');
    // The draft opens in megabytes.
    expect(requests[0]!.maxBytes).toBe(2_000_000);
    expect(comparable(requests[1]!)).toEqual(comparable(requests[0]!));
  });
});

describe('Export for Web gives every refused control a reason a person can read', () => {
  beforeEach(() => {
    useEditorStore.setState({ experienceMode: 'pro' });
  });

  it('says why a queued quick scale and an unnamed preset Save are refused', () => {
    renderExportDialog();

    const queued = screen.getByRole('button', { name: '100%' }) as HTMLButtonElement;
    expect(queued.getAttribute('aria-disabled')).toBe('true');
    expect(queued.title).toBe(EXPORT_WORKSPACE_COPY.duplicateScale);
    expect(queued.getAttribute('aria-description')).toBe(EXPORT_WORKSPACE_COPY.duplicateScale);
    expect((screen.getByRole('button', { name: '50%' }) as HTMLButtonElement).title).toBe('');

    const save = screen.getByRole('button', { name: exportActionLabel(EXPORT_WORKSPACE_COPY.save, EXPORT_WORKSPACE_COPY.nameRequired) }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
  });

  it('offers no dead Review or Clear before there is a delivery to review', () => {
    renderExportDialog();

    expect(screen.queryByText(RECEIPT_COPY.empty)).toBeNull();
    expect(screen.queryByRole('button', { name: RECEIPT_COPY.title })).toBeNull();
    expect(screen.queryByRole('button', { name: RECEIPT_COPY.review })).toBeNull();
    expect(screen.queryByRole('button', { name: RECEIPT_COPY.clear })).toBeNull();
  });
});

for (const mode of ['pro', 'essentials'] as const) {
  it('first export then choosing PNG keeps transparency (' + mode + ')', async () => {
    useEditorStore.setState({ experienceMode: mode });
    const user = userEvent.setup({ delay: null });
    const { onSubmit } = renderExportDialog({ firstExport: true, initialFormat: 'png', initialBackground: 'transparent' });
    await selectValue(user, 'Export format', 'png');
    await clickWhenEnabled(user, screen.getByRole('button', { name: mode === 'pro' ? exportSelectedActionLabel(1) : 'Export Image' }));
    expect(vi.mocked(onSubmit).mock.calls[0]?.[0].targets[0]?.background).toBe('transparent');
  });
}

describe('export queue copy uses plain words', () => {
  it('keeps engine words out of the queue, preset and recovery strings', () => {
    const strings = [
      ...Object.values(EXPORT_WORKSPACE_COPY),
      ...Object.values(EXPORT_REMAINING_REVISION_COPY),
      ...Object.values(EXPORT_SOURCE_REVIEW_COPY),
      exportRemainingRevisionSummary(2, 1),
      exportSettingSummary('document', 'png', 'transparent', 0.9),
    ];
    for (const text of strings) expect(text).not.toMatch(/\b(retained|native|subset|matte|omitted|omission|continuation|never-requested)\b/i);
    expect(EXPORT_WORKSPACE_COPY.presetExclusions).toBe('Presets keep formats, sizes, background, quality and file-size limit, not file names or author details.');
    expect(EXPORT_REMAINING_REVISION_COPY.noEffectiveChange.startsWith('None of the files left to export change with these settings.')).toBe(true);
    expect(exportSettingSummary('document', 'png', 'transparent', 0.9)).toContain('Background: ');
  });
});

describe('Export Image real-app findings (2026-12-13)', () => {
  it('lays the format out as cards, each with its trait line, and shows the quality value on its label row', () => {
    renderExportDialog({ initialFormat: 'jpeg', initialQuality: 0.82 });
    const cards = within(formatCards()).getAllByRole('radio');
    for (const format of ['png', 'jpeg', 'webp'] as const) {
      const card = formatCard(format);
      expect(cards).toContain(card);
      expect(card.textContent).toBe(EXPORT_IMAGE_COPY.formatNames[format] + EXPORT_IMAGE_COPY.formatTraits[format]);
    }
    expect(cards.map((card) => card.textContent!.replace(/[A-Z][a-z]+$/u, ''))).not.toContain('TIFF');
    expect(formatCard('png').textContent).toBe('PNGExact');
    expect(formatCard('jpeg').textContent).toBe('JPEGSmall');
    expect(formatCard('webp').textContent).toBe('WebPWeb');
    expect(cards.filter((card) => card.getAttribute('aria-checked') === 'true')).toEqual([formatCard('jpeg')]);
    // One tab stop: the chosen card.
    expect(cards.filter((card) => card.tabIndex === 0)).toEqual([formatCard('jpeg')]);
    const quality = document.querySelector('[data-export-quality]')!;
    expect(quality.firstElementChild?.textContent).toBe(EXPORT_IMAGE_COPY.qualityLabel + '82%');
    expect(within(quality as HTMLElement).getByRole('slider', { name: 'Export quality' })).toBeTruthy();
  });

  it('gives the output matte its own full-width row so Black is not cut off', () => {
    renderExportDialog({ initialFormat: 'png' });
    const matte = document.querySelector('[aria-label="Export output matte"][role="radiogroup"]');
    expect(matte).toBeTruthy();
    const row = matte!.closest('.grid');
    expect(row?.className).not.toContain('grid-cols-2');
    expect(row?.contains(formatCards())).toBe(true);
  });

  it('names the preset the settings equal instead of Modified settings', async () => {
    const user = userEvent.setup({ delay: null });
    renderExportDialog({ firstExport: true, initialFormat: 'png' });
    const presets = screen.getByRole<HTMLSelectElement>('combobox', { name: EXPORT_FLOW_COPY.presets });
    await selectValue(user, EXPORT_FLOW_COPY.presets, 'jpeg');
    expect(presets.value).toBe('jpeg');
    await selectValue(user, 'Export format', 'png');
    await user.click(screen.getByRole('radio', { name: EXPORT_FLOW_COPY.matteTransparent }));
    // PNG, transparent, full size, strip location: exactly the built-in PNG preset.
    expect(presets.value).toBe('png');
    expect([...presets.options].map((option) => option.textContent)).not.toContain(EXPORT_FLOW_COPY.modifiedPreset);
    // A change that matches no preset still says so.
    await user.click(screen.getByRole('radio', { name: 'Black background' }));
    expect(presets.selectedOptions[0]?.textContent).toBe(EXPORT_FLOW_COPY.modifiedPreset);
  });

  it('says the sizes in plain words', () => {
    expect(exportSelectedActionLabel(1)).toBe('Export 1 File');
    expect(exportSelectedFileSummary(2, 2, null)).toBe('2 files');
    expect(exportSelectedFileSummary(1, 3, null)).toBe('1 of 3 files');
    const jargon = /composite|compositor|encoder|queue|companion|reviewed source|revision|planned/iu;
    for (const text of [EXPORT_WORKSPACE_COPY.queueTitle, EXPORT_WORKSPACE_COPY.planned, EXPORT_WORKSPACE_COPY.manifestHint,
      EXPORT_SOURCE_REVIEW_COPY.title, EXPORT_SOURCE_REVIEW_COPY.refresh, EXPORT_SOURCE_REVIEW_COPY.changed,
      EXPORT_FORMAT_SET_COPY.hint, EXPORT_FORMAT_SET_COPY.details, exportFormatSetCompanion('webp'),
      exportByteLimitSummary(undefined), exportEstimateEligibility(1200, 800, 1).reason ?? '']) expect(text).not.toMatch(jargon);
  });

  it('closes the width proposal after Replace Size List and notes an enlargement', async () => {
    const user = userEvent.setup({ delay: null });
    renderExportDialog({ initialFormat: 'png' });
    await user.click(screen.getByRole('button', { name: EXPORT_WIDTH_SET_OWNER_COPY.launch }));
    const widths = await screen.findByRole('textbox', { name: EXPORT_WIDTH_SET_COPY.widths });
    await user.type(widths, '600, 1600');
    await user.click(screen.getByRole('button', { name: EXPORT_WIDTH_SET_COPY.review }));
    expect(screen.getByText(exportWidthSetUpscale(1200, 133))).toBeTruthy();
    await user.click(screen.getByRole('button', { name: EXPORT_WIDTH_SET_COPY.replace }));
    await waitFor(() => expect(screen.getByText(exportWidthSetApplied(2))).toBeTruthy());
    expect(screen.queryByRole('textbox', { name: EXPORT_WIDTH_SET_COPY.widths })).toBeNull();
    expect(screen.queryByText(EXPORT_WIDTH_SET_COPY.candidates)).toBeNull();
    expect(screen.queryByRole('button', { name: EXPORT_WIDTH_SET_COPY.replace })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: EXPORT_WIDTH_SET_COPY.return }));
  });

  it('shows the complete storage-full message without clipping and offers Open Projects when export throws StorageFullError', async () => {
    const user = userEvent.setup({ delay: null });
    const onOpenChange = vi.fn();
    const storageError = new StorageFullError(STORAGE_FULL_OPERATION.exportFile, 24 * 1024 * 1024);
    const onSubmit = vi.fn(async () => {
      throw storageError;
    });
    const prevHubOpen = useEditorStore.getState().hubOpen;
    const prevHubSection = useLibraryStore.getState().hubSection;
    const prevHubProjectId = useLibraryStore.getState().hubProjectId;
    useEditorStore.setState({ hubOpen: false });
    useLibraryStore.setState({ hubSection: 'recents', hubProjectId: 'p1' });
    try {
      renderExportDialog({ onOpenChange, onSubmit });
      await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));

      const alert = await screen.findByRole('alert');
      expect(alert.className).not.toContain('line-clamp-');
      expect(alert.textContent).toContain(storageError.message);
      const openProjects = within(alert).getByRole('button', { name: OPEN_PROJECTS_FOR_STORAGE });
      await user.click(openProjects);
      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(useEditorStore.getState().hubOpen).toBe(true);
      expect(useLibraryStore.getState().hubSection).toBe('projects');
      expect(useLibraryStore.getState().hubProjectId).toBeNull();
    } finally {
      useEditorStore.setState({ hubOpen: prevHubOpen });
      useLibraryStore.setState({ hubSection: prevHubSection, hubProjectId: prevHubProjectId });
    }
  });

  it('surfaces the storage-full explanation and Open Projects when delivery records storageFull', async () => {
    const user = userEvent.setup({ delay: null });
    const onOpenChange = vi.fn();
    const storageError = new StorageFullError(STORAGE_FULL_OPERATION.exportFile, 18 * 1024 * 1024);
    const onSubmit = vi.fn(async ({ targets }: ExportSubmission, controls: ExportBatchControls) => {
      controls.onProgress(0, targets.length, 0);
      controls.onDelivery(0, {
        status: 'not-requested',
        fileName: targets[0]!.fileName,
        reason: storageError.message,
        storageFull: true,
      });
    });
    const prevHubOpen = useEditorStore.getState().hubOpen;
    const prevHubSection = useLibraryStore.getState().hubSection;
    const prevHubProjectId = useLibraryStore.getState().hubProjectId;
    useEditorStore.setState({ hubOpen: false });
    useLibraryStore.setState({ hubSection: 'recents', hubProjectId: 'p1' });
    try {
      renderExportDialog({ onOpenChange, onSubmit });
      await clickWhenEnabled(user, screen.getByRole('button', { name: exportSelectedActionLabel(1) }));

      const alert = await screen.findByRole('alert');
      expect(alert.className).not.toContain('line-clamp-');
      expect(alert.textContent).toContain(storageError.message);
      const openProjects = within(alert).getByRole('button', { name: OPEN_PROJECTS_FOR_STORAGE });
      await user.click(openProjects);
      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(useEditorStore.getState().hubOpen).toBe(true);
      expect(useLibraryStore.getState().hubSection).toBe('projects');
      expect(useLibraryStore.getState().hubProjectId).toBeNull();
    } finally {
      useEditorStore.setState({ hubOpen: prevHubOpen });
      useLibraryStore.setState({ hubSection: prevHubSection, hubProjectId: prevHubProjectId });
    }
  });
});

describe('Export Image on a photo larger than 2048 px', () => {
  const jpeg = (size: number) => {
    const bytes = new Uint8Array(size);
    bytes.set([0xff, 0xd8, 0xff]);
    return new Blob([bytes], { type: 'image/jpeg' });
  };
  const originalCreate = URL.createObjectURL, originalRevoke = URL.revokeObjectURL;
  const originalArrayBuffer = Object.getOwnPropertyDescriptor(Blob.prototype, 'arrayBuffer');
  beforeEach(() => {
    // jsdom's Blob has no arrayBuffer(); the comparison checks the preview's leading bytes with it.
    Object.defineProperty(Blob.prototype, 'arrayBuffer', { configurable: true, value(this: Blob) {
      return new Promise<ArrayBuffer>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.readAsArrayBuffer(this);
      });
    } });
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:preview'), revokeObjectURL: vi.fn() });
    class PreviewWorker {
      onmessage: ((event: { data: { id: number; blob: Blob; estimate?: number } }) => void) | null = null;
      onerror: (() => void) | null = null;
      terminate = vi.fn();
      postMessage(request: { id: number; sample?: unknown }) {
        queueMicrotask(() => this.onmessage?.({ data: { id: request.id,
          blob: jpeg(request.sample ? 1000 : 300_000), ...(request.sample ? { estimate: 800_000 } : {}) } }));
      }
    }
    vi.stubGlobal('Worker', PreviewWorker);
  });
  afterEach(() => {
    cleanup(); vi.unstubAllGlobals();
    Object.assign(URL, { createObjectURL: originalCreate, revokeObjectURL: originalRevoke });
    localStorage.removeItem('gimpshop:export-last-used:v1');
    if (originalArrayBuffer) Object.defineProperty(Blob.prototype, 'arrayBuffer', originalArrayBuffer);
    else Reflect.deleteProperty(Blob.prototype, 'arrayBuffer');
  });

  function openOnPhoto(size: QuickExportPreset['size'], background: QuickExportPreset['background'] = 'white') {
    saveLastExportPreset({ id: 'last-used', name: EXPORT_FLOW_COPY.lastUsed, format: 'jpeg', quality: 0.82,
      background, metadataPolicy: 'strip-location', size, maxBytes: 900_000 });
    const actions = createCanvasActions();
    actions.readExportPreviewPixels = vi.fn(async (request: ExportPreviewPixelsRequest): Promise<PixelBuffer | null> => request.rects
      ? { width: 1536, height: 1536, data: new Uint8Array(4) } : request.rect
      ? { width: request.rect.w, height: request.rect.h, data: new Uint8Array(4) }
      : { width: 4000, height: 3000, data: new Uint8Array(4) });
    renderExportDialog({ actions, documentWidth: 4000, documentHeight: 3000 });
    return actions;
  }
  async function showLimit(user: ReturnType<typeof userEvent.setup>) {
    const limitPanel = screen.getByRole('button', { name: EXPORT_WORKSPACE_COPY.batchOptions });
    if (limitPanel.getAttribute('aria-expanded') === 'false') await user.click(limitPanel);
  }
  async function holdButton(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: EXPORT_ENCODING_COMPARISON_OWNER_COPY.launch }));
    return screen.findByRole('button', { name: EXPORT_ENCODING_COMPARISON_COPY.hold });
  }

  it('measures the real file when the output is 2048 px or smaller, so the size limit and Compare Formats work', async () => {
    const user = userEvent.setup({ delay: null });
    const actions = openOnPhoto({ kind: 'long-edge', pixels: 2048 });
    await showLimit(user);
    expect(await screen.findByText(exportByteLimitPreview(300_000, 900_000))).toBeTruthy();
    expect(screen.queryByText(EXPORT_BYTE_LIMIT_COPY.unknown)).toBeNull();
    expect(vi.mocked(actions.readExportPreviewPixels!).mock.calls.some(([request]) => request.rects)).toBe(false);
    const hold = await holdButton(user);
    await waitFor(() => expect(hold.getAttribute('aria-disabled')).toBe('false'));
  });

  it('keeps a held JPEG when the format changes to PNG, though JPEG fills transparency with white', async () => {
    const user = userEvent.setup({ delay: null });
    openOnPhoto({ kind: 'long-edge', pixels: 2048 }, 'transparent');
    const hold = await holdButton(user);
    expect(document.activeElement).toBe(hold);
    await waitFor(() => expect(hold.getAttribute('aria-disabled')).toBe('false'));
    await user.click(hold);
    await user.click(formatCard('png'));
    expect(chosenFormat()).toBe('png');
    expect(screen.getByRole('button', { name: EXPORT_ENCODING_COMPARISON_COPY.replace })).toBeTruthy();
    expect(screen.queryByText(EXPORT_ENCODING_COMPARISON_COPY.retired)).toBeNull();
  });

  it('checks the limit against an estimate, labelled as one, and says why Compare Formats is off at full size', async () => {
    const user = userEvent.setup({ delay: null });
    openOnPhoto({ kind: 'full' });
    await showLimit(user);
    expect(await screen.findByText(exportByteLimitEstimate(800_000, 900_000))).toBeTruthy();
    expect(exportByteLimitEstimate(800_000, 900_000)).toMatch(/^This file: about /u);
    expect(screen.queryByText(EXPORT_BYTE_LIMIT_COPY.unknown)).toBeNull();
    const hold = await holdButton(user);
    expect(hold.getAttribute('aria-disabled')).toBe('true');
    expect(screen.queryByText(EXPORT_ENCODING_COMPARISON_COPY.waiting)).toBeNull();
    expect(screen.getByText(/2,048 px/u)).toBeTruthy();
  });
});

describe('Export preview cost on a large photo', () => {
  type PreviewRequest = { id: number; options: EncodeOptions; pixels?: PixelBuffer; sample?: unknown; keepResampled?: boolean };
  const originalCreate = URL.createObjectURL, originalRevoke = URL.revokeObjectURL;
  let requests: PreviewRequest[] = [];
  let workersCreated = 0;
  const fileSize = (options: EncodeOptions) => 1_000 + Math.round((options.quality ?? 1) * 1_000) + (options.format === 'tiff' ? 50_000 : options.format === 'png' ? 20_000 : 0);
  beforeEach(() => {
    requests = []; workersCreated = 0;
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:preview'), revokeObjectURL: vi.fn() });
    class PreviewWorker {
      onmessage: ((event: { data: object }) => void) | null = null;
      onerror: (() => void) | null = null;
      terminate = vi.fn();
      constructor() { workersCreated += 1; }
      postMessage(request: PreviewRequest) {
        requests.push(request);
        // A worker asked to keep its resample sends the export-size pixels back with the file.
        const resampled = request.keepResampled && request.pixels ? { resampled: { width: 2048, height: 1365, data: new Uint8Array(4) } } : {};
        queueMicrotask(() => this.onmessage?.({ data: { id: request.id, blob: new Blob([new Uint8Array(fileSize(request.options))], { type: 'image/' + request.options.format }),
          ...resampled, ...(request.sample ? { estimate: 800_000 } : {}) } }));
      }
    }
    vi.stubGlobal('Worker', PreviewWorker);
  });
  afterEach(() => {
    cleanup(); vi.unstubAllGlobals();
    Object.assign(URL, { createObjectURL: originalCreate, revokeObjectURL: originalRevoke });
    localStorage.removeItem('gimpshop:export-last-used:v1');
  });

  it('reads the full photo once, resamples once per size, and only re-encodes for Quality and format', async () => {
    const user = userEvent.setup({ delay: null });
    saveLastExportPreset({ id: 'last-used', name: EXPORT_FLOW_COPY.lastUsed, format: 'jpeg', quality: 0.82,
      background: 'white', metadataPolicy: 'strip-location', size: { kind: 'long-edge', pixels: 2048 } });
    const actions = createCanvasActions();
    actions.readExportPreviewPixels = vi.fn(async (): Promise<PixelBuffer> => ({ width: 6000, height: 4000, data: new Uint8Array(4) }));
    renderExportDialog({ actions, documentWidth: 6000, documentHeight: 4000 });
    const encodes = () => requests.filter((request) => request.pixels && !request.sample);
    // Each full-size post makes the worker resample the photo to the export size.
    const resamples = () => encodes().filter((request) => request.pixels!.width === 6000).length;
    const fullReads = () => vi.mocked(actions.readExportPreviewPixels!).mock.calls.length
      + vi.mocked(actions.snapshotComposite).mock.calls.filter(([request]) => (request?.maxEdge ?? Infinity) > 2048).length;
    const sizeReadout = () => document.querySelector('[data-export-encoded-bytes] .numeric')!;

    await waitFor(() => expect(sizeReadout().textContent).toBe(formatExportBytes(fileSize({ format: 'jpeg', quality: 0.82 }))));
    expect({ fullReads: fullReads(), resamples: resamples(), encodes: encodes().length }).toEqual({ fullReads: 1, resamples: 1, encodes: 1 });

    // Dragging Quality across 20 ticks keeps the last picture and size, marked as updating, never a blank or a dash.
    const slider = screen.getByRole('slider', { name: 'Export quality' });
    for (let tick = 0; tick < 20; tick += 1) {
      fireEvent.keyDown(slider, { key: 'ArrowLeft' });
      expect(screen.getByRole('img').getAttribute('src')).toBe('blob:preview');
      expect(sizeReadout().textContent).toBe(formatExportBytes(fileSize({ format: 'jpeg', quality: 0.82 })));
      expect(sizeReadout().getAttribute('data-export-size-updating')).toBe('true');
    }
    // The newest setting wins.
    await waitFor(() => expect(sizeReadout().textContent).toBe(formatExportBytes(fileSize({ format: 'jpeg', quality: 0.62 }))));
    expect(encodes().at(-1)!.options.quality).toBe(0.62);
    expect({ fullReads: fullReads(), resamples: resamples(), encodes: encodes().length }).toEqual({ fullReads: 1, resamples: 1, encodes: 2 });
    // One worker for the dialog: the warmed one, reused by every preview.
    expect(workersCreated).toBeLessThanOrEqual(1);

    // A format change re-encodes the kept export-size pixels, TIFF included.
    await selectValue(user, 'Export format', 'png');
    await waitFor(() => expect(encodes()).toHaveLength(3));
    await selectValue(user, 'Export format', 'tiff');
    await waitFor(() => expect(encodes().at(-1)!.options.format).toBe('tiff'));
    await waitFor(() => expect(sizeReadout().textContent).toBe(formatExportBytes(fileSize(encodes().at(-1)!.options))));
    expect(encodes().at(-1)!.options.format).toBe('tiff');
    expect({ fullReads: fullReads(), resamples: resamples(), encodes: encodes().length }).toEqual({ fullReads: 1, resamples: 1, encodes: 4 });
    expect(vi.mocked(actions.snapshotComposite).mock.calls.every(([request]) => (request?.maxEdge ?? Infinity) <= 2048)).toBe(true);

    // A new size resamples once more, from the pixels already read.
    const edge = screen.getByRole('spinbutton', { name: EXPORT_FLOW_COPY.longEdge });
    await user.click(edge);
    fireEvent.change(edge, { target: { value: '1600' } });
    await user.tab();
    await waitFor(() => expect(encodes()).toHaveLength(5));
    expect(encodes().at(-1)!.options.resize ?? encodes().at(-1)!.options.scale).toBeTruthy();
    expect({ fullReads: fullReads(), resamples: resamples() }).toEqual({ fullReads: 1, resamples: 2 });
    expect(workersCreated).toBeLessThanOrEqual(1);
  });

  it('still measures a large JPEG output whole when the canvas cannot read pixels, instead of reporting a failed preview', async () => {
    saveLastExportPreset({ id: 'last-used', name: EXPORT_FLOW_COPY.lastUsed, format: 'jpeg', quality: 0.82,
      background: 'white', metadataPolicy: 'strip-location', size: { kind: 'full' } });
    encodeMocks.decodeBlobToImageData.mockResolvedValue({ width: 256, height: 256, data: new Uint8ClampedArray(256 * 256 * 4) });
    renderExportDialog({ actions: createCanvasActions(), documentWidth: 6000, documentHeight: 4000 });
    await waitFor(() => expect(document.querySelector('[data-export-encoded-bytes]')!.getAttribute('data-export-encoded-bytes')).not.toBe('unavailable'));
    expect(screen.getByTestId('export-preview-source').getAttribute('data-export-preview-fallback')).toBeNull();
    expect(requests.some((request) => !request.sample && !request.pixels)).toBe(true);
  });

  it('never shows a retired photo\'s estimated size on the refreshed photo while it loads', async () => {
    const user = userEvent.setup({ delay: null });
    saveLastExportPreset({ id: 'last-used', name: EXPORT_FLOW_COPY.lastUsed, format: 'tiff', quality: 0.82,
      background: 'white', metadataPolicy: 'strip-location', size: { kind: 'full' } });
    encodeMocks.decodeBlobToImageData.mockResolvedValue({ width: 256, height: 256, data: new Uint8ClampedArray(256 * 256 * 4) });
    const actions = createCanvasActions();
    actions.readExportPreviewPixels = vi.fn(() => new Promise<PixelBuffer | null>(() => undefined));
    renderExportDialog({ actions, documentWidth: 6000, documentHeight: 4000 });
    await waitFor(() => expect(document.querySelector('[data-export-encoded-bytes]')!.getAttribute('data-export-estimated-bytes')).toBe('800000'));
    vi.mocked(actions.snapshotComposite).mockImplementation(() => new Promise(() => undefined));
    act(() => useEditorStore.getState().setDocument(createBlankDocument(400, 300, 'Campaign', 300)));
    await user.click(screen.getByRole('button', { name: EXPORT_SOURCE_REVIEW_COPY.refresh }));
    expect(document.querySelector('[data-export-encoded-bytes] .numeric')!.textContent).toBe('—');
  });

  it('pictures a large 16-bit TIFF from a bounded snapshot, never a full-size one', async () => {
    saveLastExportPreset({ id: 'last-used', name: EXPORT_FLOW_COPY.lastUsed, format: 'tiff', quality: 0.82,
      background: 'white', metadataPolicy: 'strip-location', size: { kind: 'full' }, bitDepth: 16 });
    const actions = createCanvasActions(true);
    actions.readExportPreviewPixels = vi.fn(async (): Promise<PixelBuffer> => ({ width: 6000, height: 4000, data: new Uint8Array(4) }));
    renderExportDialog({ actions, documentWidth: 6000, documentHeight: 4000 });
    expect(screen.getByRole('radio', { name: '16-bit' }).getAttribute('aria-checked')).toBe('true');
    await waitFor(() => expect(screen.getByTestId('export-preview-source').getAttribute('data-export-preview-fallback')).toBe('too-large'));
    const edges = vi.mocked(actions.snapshotComposite).mock.calls.map(([request]) => request?.maxEdge ?? Infinity);
    expect(edges.length).toBeGreaterThan(0);
    // Same picture size a large 8-bit TIFF gets; 16-bit bytes are never measured from the preview.
    expect(edges.every((edge) => edge <= 960)).toBe(true);
    expect(actions.readExportPreviewPixels).not.toHaveBeenCalled();
    expect(requests).toHaveLength(0);
  });

  it.each([['Web JPEG', 8], ['16-bit TIFF', 16]] as const)('holds at most one full-size buffer on the main thread and sends at most one to a worker on a 60 MP photo: %s', async (_name, bitDepth) => {
    const [width, height] = [9_488, 6_324];
    saveLastExportPreset({ id: 'last-used', name: EXPORT_FLOW_COPY.lastUsed, format: bitDepth === 16 ? 'tiff' : 'jpeg', quality: 0.82,
      background: 'white', metadataPolicy: 'strip-location', size: bitDepth === 16 ? { kind: 'full' } : { kind: 'long-edge', pixels: 2048 }, bitDepth });
    const actions = createCanvasActions(true);
    actions.readExportPreviewPixels = vi.fn(async (): Promise<PixelBuffer> => ({ width, height, data: new Uint8Array(4) }));
    renderExportDialog({ actions, documentWidth: width, documentHeight: height });
    await waitFor(() => expect(screen.getByTestId('export-preview-source').getAttribute('data-export-preview-fallback')).toBe(bitDepth === 16 ? 'too-large' : null));
    if (bitDepth === 8) await waitFor(() => expect(document.querySelector('[data-export-encoded-bytes]')!.getAttribute('data-export-encoded-bytes')).not.toBe('unavailable'));
    // Full-size allocations in the fake pipeline: canvas reads (kept for the dialog), full-size snapshots, full-size posts.
    const fullReads = vi.mocked(actions.readExportPreviewPixels!).mock.calls.length;
    const fullSnapshots = vi.mocked(actions.snapshotComposite).mock.calls.filter(([request]) => (request?.maxEdge ?? Infinity) > 2048).length;
    const fullPosts = requests.filter((request) => request.pixels && request.pixels.width === width).length;
    expect({ fullReads, fullSnapshots, fullPosts }).toEqual(bitDepth === 16
      ? { fullReads: 0, fullSnapshots: 0, fullPosts: 0 }
      : { fullReads: 1, fullSnapshots: 0, fullPosts: 1 });
  });

  it('pictures a small 16-bit TIFF at its own size, as before', async () => {
    saveLastExportPreset({ id: 'last-used', name: EXPORT_FLOW_COPY.lastUsed, format: 'tiff', quality: 0.82,
      background: 'white', metadataPolicy: 'strip-location', size: { kind: 'full' }, bitDepth: 16 });
    const actions = createCanvasActions(true);
    renderExportDialog({ actions, documentWidth: 1200, documentHeight: 800 });
    await waitFor(() => expect(screen.getByTestId('export-preview-source').getAttribute('data-export-preview-fallback')).toBe('too-large'));
    expect(vi.mocked(actions.snapshotComposite).mock.calls.map(([request]) => request?.maxEdge)).toEqual([1200]);
  });

  it('estimates a large TIFF output from a region and pictures it small, without reading or encoding the whole photo', async () => {
    saveLastExportPreset({ id: 'last-used', name: EXPORT_FLOW_COPY.lastUsed, format: 'tiff', quality: 0.82,
      background: 'white', metadataPolicy: 'strip-location', size: { kind: 'full' } });
    encodeMocks.decodeBlobToImageData.mockResolvedValue({ width: 256, height: 256, data: new Uint8ClampedArray(256 * 256 * 4) });
    const actions = createCanvasActions();
    actions.readExportPreviewPixels = vi.fn(async (): Promise<PixelBuffer> => ({ width: 6000, height: 4000, data: new Uint8Array(4) }));
    const posted = () => requests.filter((request) => request.sample);
    renderExportDialog({ actions, documentWidth: 6000, documentHeight: 4000 });
    await waitFor(() => expect(posted()).toHaveLength(1));
    await waitFor(() => expect(document.querySelector('[data-export-encoded-bytes]')!.getAttribute('data-export-estimated-bytes')).toBe('800000'));
    expect(vi.mocked(actions.snapshotComposite).mock.calls.map(([request]) => request?.maxEdge)).toEqual(expect.arrayContaining([256, 960]));
    expect(vi.mocked(actions.snapshotComposite).mock.calls.every(([request]) => (request?.maxEdge ?? Infinity) <= 960)).toBe(true);
    expect(actions.readExportPreviewPixels).not.toHaveBeenCalled();
    expect(requests.filter((request) => !request.sample)).toHaveLength(0);
  });
});

describe('Export preview of an output over 2048 px, whose overview arrives after its size', () => {
  type Held = { worker: { onmessage: ((event: { data: object }) => void) | null }; request: { id: number; options: EncodeOptions; previewMaxEdge?: number } };
  const originalCreate = URL.createObjectURL, originalRevoke = URL.revokeObjectURL;
  let held: Held[] = [];
  let urls = 0;
  beforeEach(() => {
    held = []; urls = 0;
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:picture-' + (urls += 1)), revokeObjectURL: vi.fn() });
    class PreviewWorker {
      onmessage: ((event: { data: object }) => void) | null = null;
      onerror: (() => void) | null = null;
      terminate = vi.fn();
      postMessage(request: Held['request']) { held.push({ worker: this, request }); }
    }
    vi.stubGlobal('Worker', PreviewWorker);
  });
  afterEach(() => {
    cleanup(); vi.unstubAllGlobals();
    Object.assign(URL, { createObjectURL: originalCreate, revokeObjectURL: originalRevoke });
    localStorage.removeItem('gimpshop:export-last-used:v1');
  });
  const answer = (index: number, data: object) => act(async () => {
    const { worker, request } = held[index]!;
    worker.onmessage?.({ data: { id: request.id, ...data } });
  });
  const file = (quality: number) => new Blob([new Uint8Array(1_000 + Math.round(quality * 1_000))], { type: 'image/jpeg' });

  it('marks the earlier picture as updating until the new overview is shown, and drops it when the overview fails', async () => {
    const user = userEvent.setup({ delay: null });
    const actions = createCanvasActions();
    actions.readExportPreviewPixels = vi.fn(async (): Promise<PixelBuffer> => ({ width: 3000, height: 2000, data: new Uint8Array(4) }));
    renderExportDialog({ actions, documentWidth: 3000, documentHeight: 2000, hasSelection: true, initialFormat: 'jpeg' });
    await user.click(screen.getByRole('radio', { name: 'Selection' }));
    const overviewRequests = () => held.flatMap((entry, index) => entry.request.previewMaxEdge ? [index] : []);
    await waitFor(() => expect(overviewRequests()).toHaveLength(1));
    const first = overviewRequests()[0]!;
    await answer(first, { blob: file(0.82), thumbnailPending: true });
    await answer(first, { blob: new Blob(['overview']), thumbnail: true });
    const picture = await screen.findByRole('img', { name: 'Campaign preview' });
    const shown = picture.getAttribute('src');
    expect(picture.getAttribute('data-export-preview-updating')).toBeNull();

    // Size settled, overview not yet here: the earlier picture is still marked as updating, never current.
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Export quality' }), { key: 'ArrowLeft' });
    await waitFor(() => expect(overviewRequests()).toHaveLength(2));
    const second = overviewRequests()[1]!;
    expect(held[second]!.request.options.quality).toBe(0.81);
    await answer(second, { blob: file(0.81), thumbnailPending: true });
    await waitFor(() => expect(document.querySelector('[data-export-encoded-bytes]')!.getAttribute('data-export-encoded-bytes')).toBe(String(file(0.81).size)));
    expect(screen.getByRole('img').getAttribute('src')).toBe(shown);
    expect(screen.getByRole('img').getAttribute('data-export-preview-updating')).toBe('true');
    expect(screen.queryByRole('img', { name: 'Campaign preview' })).toBeNull();

    // The overview fails: the earlier picture goes, the measured size stays.
    await answer(second, { error: 'The overview could not be made.' });
    await waitFor(() => expect(screen.queryByRole('img')).toBeNull());
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(shown);
    expect(document.querySelector('[data-export-encoded-bytes]')!.getAttribute('data-export-encoded-bytes')).toBe(String(file(0.81).size));
  });
});

describe('Export Image with 16-bit TIFF on a large photo (real-browser finds 2026-12-20)', () => {
  const REGION_URL = 'data:image/png;base64,cmVnaW9u';
  afterEach(() => {
    cleanup();
    localStorage.removeItem('gimpshop:export-last-used:v1');
  });
  const deepActions = (region: 'returns' | 'refuses') => {
    saveLastExportPreset({ id: 'last-used', name: EXPORT_FLOW_COPY.lastUsed, format: 'tiff', quality: 0.82,
      background: 'white', metadataPolicy: 'strip-location', size: { kind: 'full' }, bitDepth: 16 });
    const actions = createCanvasActions(true);
    vi.mocked(actions.snapshotComposite).mockImplementation(async (request) => {
      if (!request?.rect) return { ...createSnapshot(), width: 960, height: 640, sourceWidth: 6000, sourceHeight: 4000 };
      if (region === 'refuses') return null;
      const { width, height } = request.rect;
      return { blob: new Blob([new Uint8Array(4)], { type: 'image/png' }), dataUrl: REGION_URL, width, height, sourceWidth: 6000, sourceHeight: 4000 };
    });
    return actions;
  };

  it('shows a true 1:1 region of the output under Actual pixels, never the bounded 960 px picture', async () => {
    const user = userEvent.setup({ delay: null });
    const actions = deepActions('returns');
    renderExportDialog({ actions, documentWidth: 6000, documentHeight: 4000 });
    await waitFor(() => expect(screen.getByTestId('export-preview-source').getAttribute('data-export-preview-fallback')).toBe('too-large'));
    await user.click(screen.getByRole('radio', { name: EXPORT_FLOW_COPY.actualPixels }));
    const shown = await waitFor(() => {
      const img = document.querySelector('[data-export-preview-frame] img');
      expect(img?.getAttribute('src')).toBe(REGION_URL);
      return img!;
    });
    expect(shown.className).toContain('max-w-none');
    // The region is read at document scale: its rect is captured with no downscale.
    const regionCalls = vi.mocked(actions.snapshotComposite).mock.calls.map(([request]) => request).filter((request) => request?.rect);
    expect(regionCalls.length).toBeGreaterThan(0);
    for (const request of regionCalls) {
      expect(request!.scope).toBe('document');
      expect(request!.maxEdge).toBeGreaterThanOrEqual(Math.max(request!.rect!.width, request!.rect!.height));
    }
    // The frame scrolls (a leftover overflow-hidden once won over overflow-auto), and a drag pans it until release.
    const frame = document.querySelector<HTMLElement>('[data-export-preview-frame]')!;
    expect(frame.className.split(' ')).toContain('overflow-auto');
    expect(frame.className.split(' ')).not.toContain('overflow-hidden');
    // jsdom's pointer events carry no coordinates, so mouse events stand in under the pointer names.
    const pointer = (type: string, x: number, y: number) => new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y });
    fireEvent(shown, pointer('pointerdown', 300, 200));
    fireEvent(window, pointer('pointermove', 180, 150));
    expect([frame.scrollLeft, frame.scrollTop]).toEqual([120, 50]);
    fireEvent(window, pointer('pointerup', 180, 150));
    fireEvent(window, pointer('pointermove', 0, 0));
    expect([frame.scrollLeft, frame.scrollTop]).toEqual([120, 50]);
    // Fit goes back to the whole picture.
    await user.click(screen.getByRole('radio', { name: EXPORT_FLOW_COPY.fit }));
    expect(document.querySelector('[data-export-preview-frame] img')?.getAttribute('src')).toBe(createSnapshot().dataUrl);
  });

  it('turns Actual pixels off with a plain reason when no 1:1 region of a large 16-bit TIFF can be read', async () => {
    renderExportDialog({ actions: deepActions('refuses'), documentWidth: 6000, documentHeight: 4000 });
    await waitFor(() => expect(screen.getByTestId('export-preview-source').getAttribute('data-export-preview-fallback')).toBe('too-large'));
    const actual = await screen.findByRole('button', { name: /^Actual pixels \(100%\)\. Unavailable: .+\./u });
    expect(actual.getAttribute('aria-disabled')).toBe('true');
    expect(screen.queryByRole('radio', { name: EXPORT_FLOW_COPY.actualPixels })).toBeNull();
  });

  it('shows one tooltip at a time at the bit-depth control when 16-bit locks the size field', async () => {
    skippableClock();
    const user = userEvent.setup({ delay: null });
    saveLastExportPreset({ id: 'last-used', name: EXPORT_FLOW_COPY.lastUsed, format: 'tiff', quality: 0.82,
      background: 'white', metadataPolicy: 'strip-location', size: { kind: 'full' } });
    renderExportDialog({ actions: createCanvasActions(true), documentWidth: 6000, documentHeight: 4000 });
    // Export opens with the size field focused.
    expect(document.activeElement).toBe(screen.getByRole('spinbutton', { name: EXPORT_FLOW_COPY.longEdge }));
    await user.click(screen.getByRole('radio', { name: '16-bit' }));
    await passTime(400);
    const tooltips = screen.queryAllByRole('tooltip').map((tooltip) => tooltip.textContent ?? '');
    expect(tooltips.filter((text) => text.includes(EXPORT_WORKSPACE_COPY.deepNative))).toEqual([]);
    expect(tooltips.length).toBeLessThanOrEqual(1);
  });

  it('says why 16-bit TIFF has no file size in one full plain sentence', async () => {
    renderExportDialog({ actions: deepActions('returns'), documentWidth: 6000, documentHeight: 4000 });
    await waitFor(() => expect(screen.getByTestId('export-preview-source').getAttribute('data-export-preview-fallback')).toBe('too-large'));
    const card = document.querySelector('[data-export-encoded-bytes]')!;
    expect(card.querySelector('.numeric')!.textContent).toBe('—');
    const reason = card.querySelector('.numeric')!.nextElementSibling!.textContent!;
    expect(reason).toMatch(/^[A-Z][^:;]*\.$/u);
    expect(reason).not.toMatch(/snapshot|encoded size/iu);
  });
});

describe('Export Image format cards and the Other format Select', () => {
  const otherValue = () => {
    const control = screen.getByRole('combobox', { name: EXPORT_IMAGE_COPY.otherFormat });
    return (control instanceof HTMLSelectElement ? control : control.parentElement!.querySelector('select')!).value;
  };

  it('keeps TIFF, BMP and PDF out of the cards and in one Select that starts at its placeholder', async () => {
    const user = userEvent.setup({ delay: null });
    renderExportDialog({ initialFormat: 'png' });
    const names = within(formatCards()).getAllByRole('radio').map((card) => card.textContent);
    expect(names.some((name) => /TIFF|BMP|PDF/u.test(name ?? ''))).toBe(false);
    expect(otherValue()).toBe('choose');
    await selectValue(user, 'Export format', 'tiff');
    expect(chosenFormat()).toBe('tiff');
    expect(otherValue()).toBe('tiff');
    expect(within(formatCards()).getAllByRole('radio').filter((card) => card.getAttribute('aria-checked') === 'true')).toEqual([]);
    await user.click(formatCard('jpeg'));
    expect(chosenFormat()).toBe('jpeg');
    expect(otherValue()).toBe('choose');
  });
});

describe('Export Image privacy words', () => {
  it('says Privacy with the two choices and Clear Fields in the full form', () => {
    renderExportDialog({ initialFormat: 'jpeg' });
    const select = screen.getByRole<HTMLSelectElement>('combobox', { name: EXPORT_FLOW_COPY.metadata });
    expect([...select.options].map((option) => option.textContent)).toEqual(['Include author and copyright', 'Leave them out']);
    expect(EXPORT_FLOW_COPY.metadata).toBe('Privacy');
    expect(EXPORT_WORKSPACE_COPY.noMetadata).toBe('No author or copyright');
    // The authorship panel starts closed, so its button is hidden from the accessibility tree.
    expect(screen.getByRole('button', { name: 'Clear Fields', hidden: true })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Clear metadata', hidden: true })).toBeNull();
  });
});
