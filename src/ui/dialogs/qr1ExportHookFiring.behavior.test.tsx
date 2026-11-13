// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const encodeMocks = vi.hoisted(() => ({
  decodeBlobToImageData: vi.fn(),
  encodePixelsToBlob: vi.fn(),
  isAvifExportSupported: vi.fn(),
}));

vi.mock('@/lib/export/encode', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/export/encode')>();

  return {
    ...original,
    decodeBlobToImageData: encodeMocks.decodeBlobToImageData,
    encodePixelsToBlob: encodeMocks.encodePixelsToBlob,
    isAvifExportSupported: encodeMocks.isAvifExportSupported,
  };
});

import type { ExportBackground } from '@/lib/export/summary';
import {
  CanvasActionsProvider,
  type CanvasActions,
  useCanvasActionsRegistry,
} from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { ExportDialog } from './ExportDialog';
import { createBlankDocument } from '@/model/Document';
import { createFullSelection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';


type ExportDialogProps = ComponentProps<typeof ExportDialog>;

function ActionsRegistrar({
  actions,
  children,
}: {
  actions: CanvasActions;
  children: ReactNode;
}) {
  const { setActions } = useCanvasActionsRegistry();

  useEffect(() => {
    setActions(actions);
    return () => setActions(null);
  }, [actions, setActions]);

  return <>{children}</>;
}

function exportActions(): CanvasActions {
  return {
    deepColorExportAvailable: vi.fn(() => true),
    snapshotComposite: vi.fn(async () => ({
      blob: new Blob([new Uint8Array(64)], { type: 'image/png' }),
      dataUrl: 'data:image/png;base64,cXIx',
      height: 8,
      sourceHeight: 8,
      sourceWidth: 8,
      width: 8,
    })),
  } as unknown as CanvasActions;
}

interface HarnessProps {
  readonly actions: CanvasActions;
  readonly activeLayerExportable: boolean;
  readonly hasSelection: boolean;
  readonly open: boolean;
}

function Harness({
  actions,
  activeLayerExportable,
  hasSelection,
  open,
}: HarnessProps) {
  const [visit] = useState(() => {
    const source = createBlankDocument(8, 8, 'Export hook pin', 300);
    source.id = 'qr1-export-hook-pin';
    if (!activeLayerExportable) { source.layers = []; source.activeLayerId = null; }
    if (hasSelection) source.selection = createFullSelection(8, 8);
    useEditorStore.getState().setDocument(source);
    return { active: open };
  });
  visit.active = open;
  const previousCapabilities = useRef({ activeLayerExportable, hasSelection });
  useLayoutEffect(() => {
    const previous = previousCapabilities.current;
    if (previous.activeLayerExportable === activeLayerExportable && previous.hasSelection === hasSelection) return;
    previousCapabilities.current = { activeLayerExportable, hasSelection };
    const source = createBlankDocument(8, 8, 'Export hook pin', 300);
    source.id = 'qr1-export-hook-pin';
    if (!activeLayerExportable) { source.layers = []; source.activeLayerId = null; }
    if (hasSelection) source.selection = createFullSelection(8, 8);
    useEditorStore.getState().setDocument(source);
  }, [activeLayerExportable, hasSelection]);
  const noopBackground = vi.fn<(background: ExportBackground) => void>();
  const noopFormat = vi.fn<ExportDialogProps['onFormatChange']>();
  const noopString = vi.fn<(value: string) => void>();
  const noopNumber = vi.fn<(value: number) => void>();
  const noopOpen = vi.fn<(value: boolean) => void>();
  const noopSubmit = vi.fn<ExportDialogProps['onSubmit']>(async () => undefined);

  return (
    <CanvasActionsProvider>
      <ActionsRegistrar actions={actions}>
        <TooltipProvider>
          <ExportDialog
            exportBackground="transparent"
            exportFileName="hook-pin"
            exportFormat="tiff"
            exportQuality={0.82}
            onBackgroundChange={noopBackground}
            onFileNameChange={noopString}
            onFormatChange={noopFormat}
            onOpenChange={noopOpen}
            onQualityChange={noopNumber}
            onSubmit={noopSubmit}
            open={open}
            visit={visit}
          />
        </TooltipProvider>
      </ActionsRegistrar>
    </CanvasActionsProvider>
  );
}

beforeEach(() => {
  // Pins the full form, which is what Pro opens; the simple form is covered in ExportDialog.test.tsx.
  useEditorStore.setState({ experienceMode: 'pro' });
  encodeMocks.isAvifExportSupported.mockReset().mockResolvedValue(false);
  encodeMocks.decodeBlobToImageData.mockReset().mockResolvedValue({
    data: new Uint8ClampedArray(4),
    height: 1,
    width: 1,
  } as ImageData);
  encodeMocks.encodePixelsToBlob.mockReset().mockResolvedValue(
    new Blob([new Uint8Array(64)], { type: 'image/tiff' }),
  );
});

afterEach(() => {
  cleanup();
});

describe('QR1a ExportDialog hook firing discipline', () => {
  it('preserves form state through while-open capability changes and reseeds on reopen', async () => {
    const user = userEvent.setup();
    const actions = exportActions();
    const view = render(
      <Harness
        actions={actions}
        activeLayerExportable={false}
        hasSelection={false}
        open
      />,
    );

    await user.click(await screen.findByRole('radio', { name: '16-bit' }));
    expect(
      screen.getByRole('radio', { name: '16-bit' }).getAttribute('aria-checked'),
    ).toBe('true');

    view.rerender(
      <Harness
        actions={actions}
        activeLayerExportable
        hasSelection
        open
      />,
    );
    expect(
      screen.getByRole('radio', { name: '16-bit' }).getAttribute('aria-checked'),
    ).toBe('true');

    view.rerender(
      <Harness
        actions={actions}
        activeLayerExportable
        hasSelection
        open={false}
      />,
    );
    view.rerender(
      <Harness
        actions={actions}
        activeLayerExportable
        hasSelection
        open
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByRole('radio', { name: '8-bit' }).getAttribute('aria-checked'),
      ).toBe('true');
    });
  });
});
