// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
import userEvent from '@testing-library/user-event';
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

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


import { EXPORT_CODEC_COPY } from '@/lib/export/exportCodecCopy';
import { loadLastExportPreset, saveLastExportPreset } from '@/lib/export/quickPresets';
import { ExportDialog } from './ExportDialog';
import type { ExportSubmission } from './exportWorkspaceModel';
import { createBlankDocument } from '@/model/Document';
import { createFullSelection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { type ExportBatchControls } from './exportBatchCopy';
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

it('moves focus to the chosen format card after Use white PNG', async () => {
  const user = userEvent.setup({ delay: null });
  renderExportDialog({ initialFormat: 'jpeg', initialBackground: 'white' });
  await user.click(await screen.findByRole('button', { name: EXPORT_CODEC_COPY.useWhitePng }));
  await nextFrame();
  const png = within(screen.getByRole('radiogroup', { name: EXPORT_IMAGE_COPY.formatLabel })).getByRole('radio', { name: /^PNG/u });
  expect(png.getAttribute('aria-checked')).toBe('true');
  expect(document.activeElement).toBe(png);
});

it('moves focus to the quality slider after Use lossless WebP', async () => {
  const user = userEvent.setup({ delay: null });
  renderExportDialog({ initialFormat: 'webp', initialQuality: 0.9, initialBackground: 'transparent' });
  await user.click(await screen.findByRole('button', { name: EXPORT_CODEC_COPY.useLosslessWebp }));
  await nextFrame();
  expect(document.activeElement).toBe(screen.getByRole('slider', { name: 'Export quality' }));
});
