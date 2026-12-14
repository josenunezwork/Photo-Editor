// @vitest-environment jsdom
import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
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
import { EXPORT_FLOW_COPY, exportFillNote } from './exportFlowCopy';
import { EXPORT_WORKSPACE_COPY, exportActionLabel, exportFooterSummary, exportPrimaryActionLabel, exportQueueEditLabel, exportSelectedActionLabel, exportSelectedFileSummary, exportRecoveryChoiceLabel } from './exportWorkspaceCopy';
import { EXPORT_BYTE_LIMIT_COPY, exportByteLimitSummary } from './exportByteLimitCopy';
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
import { createBlankDocument } from '@/model/Document';
import { createFullSelection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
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
import { contrastRatio, TEXT_CONTRAST_FLOOR } from '@/lib/platform/appearance';
import {
  CanvasActionsProvider,
  type CanvasActions,
  useCanvasActionsRegistry,
} from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, dialogSurfaceClass } from '@/ui/primitives/dialogLayout';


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

const nextFrame = () => act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));

it('moves focus to the format select after Use white PNG', async () => {
  const user = userEvent.setup({ delay: null });
  renderExportDialog({ initialFormat: 'jpeg', initialBackground: 'white' });
  await user.click(await screen.findByRole('button', { name: EXPORT_CODEC_COPY.useWhitePng }));
  await nextFrame();
  expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Export format' }));
});

it('moves focus to the quality slider after Use lossless WebP', async () => {
  const user = userEvent.setup({ delay: null });
  renderExportDialog({ initialFormat: 'webp', initialQuality: 0.9, initialBackground: 'transparent' });
  await user.click(await screen.findByRole('button', { name: EXPORT_CODEC_COPY.useLosslessWebp }));
  await nextFrame();
  expect(document.activeElement).toBe(screen.getByRole('slider', { name: 'Export quality' }));
});
