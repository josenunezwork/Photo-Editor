// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useState, type ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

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

import { ExportDialog } from './ExportDialog';
import { EXPORT_FLOW_COPY } from './exportFlowCopy';
import { exportSelectedActionLabel } from './exportWorkspaceCopy';
import type { ExportSubmission } from './exportWorkspaceModel';
import { loadLastExportPreset, saveLastExportPreset } from '@/lib/export/quickPresets';
import { largestExportSquare } from '@/lib/export/exportSizeLimits';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider, type CanvasActions, useCanvasActionsRegistry } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { clampNoticeText } from '@/ui/primitives/clampNotice';
import { DRAFT_SUBMIT_HELD_NOTICE } from '@/ui/primitives/useDraftSubmitGuard';
import type { ExportFormat } from '@/lib/export/encode';
import type { ExportBackground } from '@/lib/export/summary';

const originalScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
beforeAll(() => {
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
});
afterAll(() => {
  if (originalScrollIntoView) Object.defineProperty(Element.prototype, 'scrollIntoView', originalScrollIntoView);
  else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

function ActionsRegistrar({ actions, children }: { actions: CanvasActions; children: ReactNode }) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => { setActions(actions); return () => setActions(null); }, [actions, setActions]);
  return <>{children}</>;
}

function Harness({ onSubmit }: { onSubmit: (submission: ExportSubmission) => Promise<void> }) {
  const [visit] = useState(() => {
    const doc = createBlankDocument(1200, 800, 'Campaign', 300);
    doc.id = 'doc-1';
    doc.revision = 1;
    useEditorStore.getState().setDocument(doc);
    useEditorStore.getState().setExperienceMode('pro');
    return { active: true };
  });
  const [format, setFormat] = useState<ExportFormat>('jpeg');
  const [background, setBackground] = useState<ExportBackground>('transparent');
  const [quality, setQuality] = useState(0.82);
  const [fileName, setFileName] = useState('campaign');
  const actions = {
    deepColorExportAvailable: vi.fn(() => false),
    snapshotComposite: vi.fn(async () => ({
      blob: new Blob([new Uint8Array(1024)], { type: 'image/png' }),
      dataUrl: 'data:image/png;base64,AAAA',
      height: 800, sourceHeight: 800, sourceWidth: 1200, width: 1200,
    })),
  } as unknown as CanvasActions;
  return (
    <CanvasActionsProvider>
      <ActionsRegistrar actions={actions}>
        <TooltipProvider>
          <ExportDialog
            exportBackground={background} exportFileName={fileName} exportFormat={format} exportQuality={quality}
            onBackgroundChange={setBackground} onFileNameChange={setFileName} onFormatChange={setFormat}
            onOpenChange={vi.fn()} onQualityChange={setQuality} onSubmit={onSubmit}
            open visit={visit}
          />
        </TooltipProvider>
      </ActionsRegistrar>
    </CanvasActionsProvider>
  );
}

beforeEach(() => {
  localStorage.clear();
  encodeMocks.isAvifExportSupported.mockResolvedValue(false);
  encodeMocks.encodePixelsToBlob.mockResolvedValue(new Blob([new Uint8Array(512)], { type: 'image/jpeg' }));
  encodeMocks.decodeBlobToImageData.mockResolvedValue(null);
});
afterEach(() => { cleanup(); localStorage.clear(); });

const MAX_EXPORT_SQUARE_EDGE = largestExportSquare(['jpeg']);
const squareField = () => screen.getByRole<HTMLInputElement>('spinbutton', { name: EXPORT_FLOW_COPY.square });
const exportButton = () => screen.getByRole<HTMLButtonElement>('button', { name: exportSelectedActionLabel(1) });

/** Opens the dialog on the built-in Shop square preset's settings: a 2000 px square. */
function openSquare(pixels = 2000, maxBytes?: number) {
  saveLastExportPreset({
    id: 'last-used', name: 'Last used', format: 'jpeg', quality: 0.92,
    background: 'white', metadataPolicy: 'strip-location', size: { kind: 'square', pixels }, maxBytes,
  });
  const onSubmit = vi.fn(async (_submission: ExportSubmission) => undefined);
  render(<Harness onSubmit={onSubmit} />);
  return { onSubmit, user: userEvent.setup({ delay: null }) };
}
const savedSquare = (onSubmit: ReturnType<typeof openSquare>['onSubmit']) => onSubmit.mock.calls[0]?.[0].targets[0]?.squareSize;

describe('typing an export size', () => {
  it('clears to empty, takes the typed number, and saves that number', async () => {
    const { onSubmit, user } = openSquare();
    await user.clear(squareField());
    expect(squareField().value).toBe('');
    await user.type(squareField(), '1500');
    expect(squareField().value).toBe('1500');
    await user.click(exportButton());
    expect(savedSquare(onSubmit)).toBe(1500);
  });

  it('puts the size back and does not save when Export is pressed over an empty field', async () => {
    const { onSubmit, user } = openSquare();
    await user.clear(squareField());
    await user.click(exportButton());
    expect(onSubmit).not.toHaveBeenCalled();
    expect(squareField().value).toBe('2000');
    expect(screen.getByText(DRAFT_SUBMIT_HELD_NOTICE)).toBeTruthy();
    await user.click(exportButton());
    expect(savedSquare(onSubmit)).toBe(2000);
  });

  it('shows the largest square and does not save it in the same press that typed a larger one', async () => {
    const { onSubmit, user } = openSquare();
    await user.clear(squareField());
    await user.type(squareField(), '21500');
    await user.click(exportButton());
    expect(onSubmit).not.toHaveBeenCalled();
    expect(squareField().value).toBe(String(MAX_EXPORT_SQUARE_EDGE));
    expect(screen.getByText(clampNoticeText(EXPORT_FLOW_COPY.square, 21_500, MAX_EXPORT_SQUARE_EDGE, 'px'))).toBeTruthy();
    await user.click(exportButton());
    expect(savedSquare(onSubmit)).toBe(MAX_EXPORT_SQUARE_EDGE);
  });

  it('does not save from a click that leaves the typing unfinished, as a screen reader can send', async () => {
    const { onSubmit, user } = openSquare();
    await user.clear(squareField());
    fireEvent.click(exportButton());
    expect(onSubmit).not.toHaveBeenCalled();
    expect(squareField().value).toBe('2000');
  });

  it('holds the long edge to the same rule: 8x is the limit, so 20000 over a 1200 px photo is shown first', async () => {
    const { onSubmit, user } = openSquare();
    const longEdge = screen.getAllByRole<HTMLInputElement>('spinbutton', { name: EXPORT_FLOW_COPY.longEdge })[0]!;
    await user.clear(longEdge);
    await user.type(longEdge, '20000');
    await user.click(exportButton());
    expect(longEdge.value).toBe('9600');
    expect(screen.getByText(clampNoticeText(EXPORT_FLOW_COPY.longEdge, 20_000, 9600, 'px'))).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
    await user.click(exportButton());
    expect(onSubmit.mock.calls[0]?.[0].targets[0]).toMatchObject({ width: 9600 });
  });

  it('leaves the size alone when the first Escape drops the typing', async () => {
    const { onSubmit, user } = openSquare();
    await user.clear(squareField());
    await user.type(squareField(), '9');
    await user.keyboard('{Escape}');
    expect(squareField().value).toBe('2000');
    await user.click(exportButton());
    expect(savedSquare(onSubmit)).toBe(2000);
  });

  it('keeps the limit note only while the field holds that limit', async () => {
    const { user } = openSquare();
    await user.clear(squareField());
    await user.type(squareField(), '99999');
    await user.tab();
    const note = clampNoticeText(EXPORT_FLOW_COPY.square, 99_999, MAX_EXPORT_SQUARE_EDGE, 'px');
    expect(screen.getByText(note)).toBeTruthy();
    screen.getByRole('combobox', { name: EXPORT_FLOW_COPY.presets }).focus();
    await user.keyboard('{ArrowDown}');
    fireEvent.keyDown(await screen.findByRole('option', { name: /Shop square/u }), { key: 'Enter' });
    expect(squareField().value).toBe('2000');
    expect(screen.queryByText(note)).toBeNull();
  });

  it('opens a saved square over the limit at the limit, says so, and leaves the saved preset alone', async () => {
    const { onSubmit, user } = openSquare(20_000);
    expect(squareField().value).toBe(String(MAX_EXPORT_SQUARE_EDGE));
    expect(screen.getByText(clampNoticeText(EXPORT_FLOW_COPY.square, 20_000, MAX_EXPORT_SQUARE_EDGE, 'px'))).toBeTruthy();
    expect(loadLastExportPreset()?.size).toEqual({ kind: 'square', pixels: 20_000 });
    await user.click(exportButton());
    expect(savedSquare(onSubmit)).toBe(MAX_EXPORT_SQUARE_EDGE);
  });

  it.each(['', '800000'])('still exports on Enter in the file size limit (typed "%s")', async (typed) => {
    const { onSubmit, user } = openSquare(2000, 900_000);
    const limit = screen.getByDisplayValue('900000');
    await user.click(limit);
    if (typed) { await user.clear(limit); await user.type(limit, typed); }
    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onSubmit.mock.calls[0]![0].targets[0]?.maxBytes).toBe(typed ? 800_000 : 900_000);
  });

  it('keeps the focus in the field when a click without a press is refused', async () => {
    const { onSubmit, user } = openSquare();
    await user.clear(squareField());
    fireEvent.click(exportButton());
    expect(onSubmit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(squareField());
  });

  it('puts the focus on Export when a refused press left it on the page, as Safari does', async () => {
    const { onSubmit, user } = openSquare();
    await user.clear(squareField());
    const button = exportButton();
    fireEvent.pointerDown(button);
    squareField().blur();
    fireEvent.click(button, { detail: 1 });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button);
  });
});

describe('Enter in a size field', () => {
  const longEdge = () => screen.getAllByRole<HTMLInputElement>('spinbutton', { name: EXPORT_FLOW_COPY.longEdge })[0]!;

  it('exports from the field the dialog opens in', async () => {
    const { onSubmit, user } = openSquare();
    expect(document.activeElement).toBe(longEdge());
    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('takes the typed size and exports it', async () => {
    const { onSubmit, user } = openSquare();
    await user.clear(squareField());
    await user.type(squareField(), '1500{Enter}');
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(savedSquare(onSubmit)).toBe(1500);
  });

  it('shows the limit on the first Enter and exports it only on the next', async () => {
    const { onSubmit, user } = openSquare();
    await user.clear(squareField());
    await user.type(squareField(), '21500{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(squareField().value).toBe(String(MAX_EXPORT_SQUARE_EDGE));
    expect(screen.getByText(clampNoticeText(EXPORT_FLOW_COPY.square, 21_500, MAX_EXPORT_SQUARE_EDGE, 'px'))).toBeTruthy();
    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(savedSquare(onSubmit)).toBe(MAX_EXPORT_SQUARE_EDGE);
  });

  it('puts an emptied field back and does not export', async () => {
    const { onSubmit, user } = openSquare();
    await user.clear(squareField());
    await user.keyboard('{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(squareField().value).toBe('2000');
  });

  it('takes a typed long edge on Enter', async () => {
    const { onSubmit, user } = openSquare();
    await user.clear(longEdge());
    await user.type(longEdge(), '600{Enter}');
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onSubmit.mock.calls[0]?.[0].targets[0]).toMatchObject({ width: 600 });
  });
});

describe('arithmetic in the square size', () => {
  it('saves the sum of a typed expression and prints px outside the value', async () => {
    const { onSubmit, user } = openSquare();
    const unit = squareField().closest('label')?.querySelector('[data-number-unit]');
    expect(unit?.textContent).toBe('px');
    expect(squareField().value).toBe('2000');
    await user.clear(squareField());
    await user.type(squareField(), '1000+500');
    await user.tab();
    expect(squareField().value).toBe('1500');
    await user.click(exportButton());
    expect(savedSquare(onSubmit)).toBe(1500);
  });
});
