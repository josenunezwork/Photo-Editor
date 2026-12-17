// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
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
import { EXPORT_PRESET_INVENTORY_COPY, exportPresetModifiedLabel } from './exportPresetInventoryCopy';
import { EXPORT_WORKSPACE_COPY } from './exportWorkspaceCopy';
import { saveLastExportPreset } from '@/lib/export/quickPresets';
import { EXPORT_WORKSPACE_PRESETS_STORAGE_KEY } from '@/lib/export/workspace';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider, type CanvasActions, useCanvasActionsRegistry } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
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

function Harness({ initialFormat = 'png' }: { initialFormat?: ExportFormat }) {
  const [visit] = useState(() => {
    const doc = createBlankDocument(1200, 800, 'Campaign', 300);
    doc.id = 'doc-1';
    doc.revision = 1;
    useEditorStore.getState().setDocument(doc);
    useEditorStore.getState().setExperienceMode('pro');
    return { active: true };
  });
  const [format, setFormat] = useState<ExportFormat>(initialFormat);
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
            onOpenChange={vi.fn()} onQualityChange={setQuality} onSubmit={vi.fn(async () => undefined)}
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

async function pickPreset(user: ReturnType<typeof userEvent.setup>, option: RegExp) {
  screen.getByRole('combobox', { name: EXPORT_FLOW_COPY.presets }).focus();
  await user.keyboard('{ArrowDown}');
  fireEvent.keyDown(await screen.findByRole('option', { name: option }), { key: 'Enter' });
}

// Review round 1 (agy-neon) repros: Radix's hidden native <select> echoed onChange('') after a list had opened once.
describe('ExportDialog with the real Select: code-set values survive the hidden-select echo', () => {
  it('R1: picking a saved delivery preset then modifying a setting keeps the preset selected as (modified) instead of clearing it with an unavailable error', async () => {
    localStorage.setItem(EXPORT_WORKSPACE_PRESETS_STORAGE_KEY, JSON.stringify([{
      name: 'Store Hero', format: 'jpeg', quality: 0.85, background: 'white',
      previewBackdrop: 'transparent', scope: 'document', sizes: [{ scale: 1, suffix: '' }],
    }]));
    const user = userEvent.setup({ delay: null });
    render(<Harness initialFormat="png" />);
    await user.click(screen.getByRole('button', { name: EXPORT_WORKSPACE_COPY.presetOptions }));
    const savedPresetTrigger = screen.getByRole('combobox', { name: EXPORT_PRESET_INVENTORY_COPY.label });
    savedPresetTrigger.focus();
    await user.keyboard('{ArrowDown}');
    fireEvent.keyDown(await screen.findByRole('option', { name: /Store Hero/u }), { key: 'Enter' });
    expect(savedPresetTrigger.textContent).toContain('Store Hero');

    await user.click(screen.getByRole('radio', { name: 'White' }));
    expect(screen.queryByText(EXPORT_WORKSPACE_COPY.unavailableDeliveryPreset)).toBeNull();
    expect(savedPresetTrigger.textContent).toContain(exportPresetModifiedLabel('Store Hero'));
  });

  // R2 as reported expected AVIF to stay; but the dialog itself moves an unsupported AVIF to PNG (the
  // avifSupported === false effect, from main). The Select-level echo is pinned in Select.formEcho.test.tsx; here the
  // pin is that opening Format first changes nothing: both paths land on PNG through that effect, with no echo.
  it.each([false, true])('R2: an unsupported AVIF last-used preset lands on PNG the same way (Format opened first: %s)', async (openFirst) => {
    saveLastExportPreset({
      id: 'last-used', name: 'Last used', format: 'avif', quality: 0.8,
      background: 'transparent', metadataPolicy: 'strip-location', size: { kind: 'full' },
    });
    const user = userEvent.setup({ delay: null });
    render(<Harness initialFormat="png" />);
    await waitFor(() => expect(encodeMocks.isAvifExportSupported).toHaveBeenCalled());
    await pickPreset(user, /^Web \(JPEG/u);
    // Format is a set of choice cards now; "opened first" means the chosen card took focus before the preset changed.
    const chosenCard = () => screen.getByRole('radiogroup', { name: EXPORT_IMAGE_COPY.formatLabel })
      .querySelector<HTMLElement>('[role="radio"][aria-checked="true"]');
    expect(chosenCard()?.textContent).toMatch(/^JPEG/u);
    if (openFirst) chosenCard()?.focus();
    await pickPreset(user, new RegExp(`^${EXPORT_FLOW_COPY.lastUsed}`, 'u'));
    expect(chosenCard()?.textContent).toMatch(/^PNG/u);
    expect(screen.queryByText(EXPORT_WORKSPACE_COPY.unavailableDeliveryPreset)).toBeNull();
  });
});
