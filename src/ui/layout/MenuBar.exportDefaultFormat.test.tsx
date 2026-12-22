// @vitest-environment jsdom
import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ExportSubmission } from '@/ui/dialogs/exportWorkspaceModel';
import type { RasterSourceProvenance } from '@/model/Layer';
import type { ExportDeliveryOutcome } from '@/lib/export/exportDeliveryOutcome';
import type { InteractiveExportRequest } from '@/ui/canvas/CanvasActionsContext';
import type { ExportBatchControls } from '@/ui/dialogs/exportBatchCopy';

type TestDropdownItem = {
  children?: TestDropdownItem[];
  disabled?: boolean;
  label: string;
  onSelect?: () => unknown;
};

type CapturedSubmit = (submission: ExportSubmission, controls: ExportBatchControls) => Promise<void>;

const exportDialogMock = vi.hoisted(() => ({
  submit: null as CapturedSubmit | null,
  format: null as string | null,
  fileName: null as string | null,
  changeFormat: null as ((format: 'png' | 'jpeg' | 'webp') => void) | null,
  changeOpen: null as ((open: boolean) => void) | null,
}));
const canvasActionsMock = vi.hoisted(() => ({
  current: null as null | { exportCompositeWithMetadata: (request: InteractiveExportRequest) => Promise<ExportDeliveryOutcome> },
}));

function TestDropdown({ items, trigger }: { items: TestDropdownItem[]; trigger: React.ReactNode }) {
  const renderItems = (entries: TestDropdownItem[]): React.ReactNode => entries.map((item, index) => (
    item.label === '-' ? null : (
      <div key={`${item.label}-${index}`}>
        <button disabled={item.disabled} onClick={() => item.onSelect?.()} type="button">{item.label}</button>
        {item.children ? renderItems(item.children) : null}
      </div>
    )
  ));

  return <div>{trigger}{renderItems(items)}</div>;
}

vi.mock('@/ui/primitives/ConfirmDialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives/ConfirmDialog')>()),
  ConfirmDialog: () => null,
}));
vi.mock('@/ui/primitives/Dialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives/Dialog')>()),
  Dialog: () => null,
}));
vi.mock('@/ui/primitives/dialogLayout', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives/dialogLayout')>()),
  DialogButtons: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/ui/primitives/Dropdown', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives/Dropdown')>()),
  Dropdown: TestDropdown,
}));
vi.mock('@/ui/primitives/Tooltip', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives/Tooltip')>()),
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => canvasActionsMock.current }));
vi.mock('@/ui/automation/shared/EditorCommandRegistry', () => ({
  useEditorCommandRegistry: () => ({
    clearCommands: vi.fn(),
    getCommands: () => [],
    getSnapshot: () => ({ commands: [], state: 'unpopulated', surfaceScope: null }),
    registerCommands: vi.fn(() => ({ release: vi.fn() })),
  }),
}));
vi.mock('@/ui/layout/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
vi.mock('@/ui/canvas/overlay/ContextualActionBar', () => ({
  CONTEXTUAL_ACTION_BAR_PORTAL_ID: 'test-contextual-actions',
  ContextualActionBar: () => null,
}));
// The dialog is stubbed down to the props this file is about: the format and file name
// MenuBar opens it with, and the callbacks for editing and dismissing the draft.
vi.mock('@/ui/dialogs/ExportDialog', () => ({
  ExportDialog: ({ exportFileName, exportFormat, onFormatChange, onOpenChange }: {
    exportFileName: string;
    exportFormat: string;
    onFormatChange: (format: 'png' | 'jpeg' | 'webp') => void;
    onOpenChange: (open: boolean) => void;
  }) => {
    exportDialogMock.format = exportFormat;
    exportDialogMock.fileName = exportFileName;
    exportDialogMock.changeFormat = onFormatChange;
    exportDialogMock.changeOpen = onOpenChange;

    return <div data-export-dialog="mounted" />;
  },
}));

import { MenuBar } from './MenuBar';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

function provenance(type: string): RasterSourceProvenance {
  return {
    version: 1,
    importMode: 'open',
    original: { name: 'shot', type, byteSize: 1, lastModified: null, fingerprint: { algorithm: 'fnv1a-32', value: '0' } },
    capabilities: { pixelStorage: 'embedded', originalFileBytes: 'not-retained', linkedFile: 'not-linked', refresh: 'reimport-required' },
  };
}

function openPhoto(type: string | null): void {
  const layer = createRasterLayer({ name: 'shot', width: 32, height: 24, ...(type ? { sourceProvenance: provenance(type) } : {}) });
  useEditorStore.setState({
    document: createDocument({ activeLayerId: layer.id, height: 24, layers: [layer], name: 'shot', width: 32 }),
    activeLayerId: layer.id,
    selectedLayerIds: [layer.id],
    hubOpen: false,
  });
}

afterEach(() => {
  exportDialogMock.format = null;
  exportDialogMock.fileName = null;
  exportDialogMock.changeFormat = null;
  exportDialogMock.changeOpen = null;
  canvasActionsMock.current = null;
  cleanup();
  vi.clearAllMocks();
});

async function openExport(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole('button', { name: EXPORT_IMAGE_COPY.menu }));
}

describe('Export opens on the opened photo\u2019s format', () => {
  it('offers JPEG for a photo opened from a JPEG', async () => {
    openPhoto('image/jpeg');
    const user = userEvent.setup();
    render(<MenuBar />);
    await openExport(user);

    expect(exportDialogMock.format).toBe('jpeg');
    expect(exportDialogMock.fileName).toBe('shot.jpg');
  });

  it('offers WebP for a WebP photo and PNG for a canvas with no source file', async () => {
    openPhoto('image/webp');
    const user = userEvent.setup();
    const view = render(<MenuBar />);
    await openExport(user);
    expect(exportDialogMock.format).toBe('webp');
    view.unmount();

    openPhoto(null);
    render(<MenuBar />);
    await openExport(user);
    expect(exportDialogMock.format).toBe('png');
  });

  it('uses the next photo’s format after a draft format change is canceled', async () => {
    openPhoto('image/jpeg');
    const user = userEvent.setup();
    render(<MenuBar />);
    await openExport(user);
    expect(exportDialogMock.format).toBe('jpeg');

    act(() => exportDialogMock.changeFormat?.('png'));
    expect(exportDialogMock.fileName).toBe('shot.png');
    act(() => exportDialogMock.changeOpen?.(false));
    openPhoto('image/webp');
    await openExport(user);

    expect(exportDialogMock.format).toBe('webp');
    expect(exportDialogMock.fileName).toBe('shot.webp');
  });
});
