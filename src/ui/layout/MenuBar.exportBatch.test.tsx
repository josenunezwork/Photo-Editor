// @vitest-environment jsdom
//
// f1 — the host half of a stoppable multi-file export.
//
// `ExportDialog.test.tsx` pins what the operator sees; this file pins the loop
// behind it. Two invariants matter and neither is visible from the dialog:
//
//   1. Stopping takes effect at the FILE boundary. The signal is checked before
//      each target and is never handed to `exportCompositeWithMetadata` — a
//      single composite render plus its encode is not interruptible, so a
//      cancelled encode could leave a partial file that the reported count
//      would then be lying about.
//   2. The loop reports the number of files it actually wrote, before each file
//      and once at the end, so `Saved N of M files.` can be believed.
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ExportSubmission } from '@/ui/dialogs/exportWorkspaceModel';
import type { ExportBatchControls } from '@/ui/dialogs/exportBatchCopy';

type TestDropdownItem = {
  children?: TestDropdownItem[];
  disabled?: boolean;
  label: string;
  onSelect?: () => unknown;
};

type CapturedSubmit = (submission: ExportSubmission, controls: ExportBatchControls) => Promise<void>;

const exportDialogMock = vi.hoisted(() => ({ submit: null as CapturedSubmit | null }));
const canvasActionsMock = vi.hoisted(() => ({
  current: null as null | { exportCompositeWithMetadata: (request: unknown) => Promise<void> },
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

vi.mock('@/ui/primitives', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives')>()),
  ConfirmDialog: () => null,
  Dialog: () => null,
  DialogButtons: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Dropdown: TestDropdown,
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
// The dialog is stubbed down to the one prop this file is about: the submit
// callback MenuBar hands it.
vi.mock('@/ui/dialogs/ExportDialog', () => ({
  ExportDialog: ({ onSubmit }: { onSubmit: CapturedSubmit }) => {
    exportDialogMock.submit = onSubmit;

    return <div data-export-dialog="mounted" />;
  },
}));

import { MenuBar } from './MenuBar';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

const TARGETS = Array.from({ length: 8 }, (_value, index) => ({
  fileName: 'shot-' + (index + 1).toString() + '.png',
  scale: 1, suffix: '', width: 32, height: 24,
}));

afterEach(() => {
  exportDialogMock.submit = null;
  canvasActionsMock.current = null;
  cleanup();
  vi.clearAllMocks();
});

async function mountExportSubmit(
  exportCompositeWithMetadata: (request: unknown) => Promise<void>,
): Promise<CapturedSubmit> {
  canvasActionsMock.current = { exportCompositeWithMetadata };
  useEditorStore.setState({ document: createBlankDocument(32, 24, 'Batch'), hubOpen: false });

  const user = userEvent.setup();
  render(<MenuBar />);
  await user.click(screen.getByRole('button', { name: 'Export for Web…' }));

  const submit = exportDialogMock.submit;

  if (!submit) {
    throw new Error('The export dialog never received a submit callback.');
  }

  return submit;
}

function submission(targets = TARGETS): ExportSubmission {
  const state = useEditorStore.getState();
  return {
    background: 'transparent', bitDepth: 8, format: 'png', metadata: undefined, quality: 0.82, scope: 'document', targets,
    sourceExpectation: { document: new WeakRef(state.document!), replacementEpoch: state.documentReplacementEpoch, retired: false },
  };
}

function controls(signal: AbortSignal) {
  const progress: Array<[number, number]> = [];

  return {
    progress,
    handle: { onProgress: (completed: number, total: number) => progress.push([completed, total]), signal },
  };
}

describe('MenuBar multi-file export', () => {
  it('stops at the file boundary and reports the count it wrote', async () => {
    const written: string[] = [];
    const controller = new AbortController();
    const exportCompositeWithMetadata = vi.fn(async (request: unknown) => {
      written.push((request as { fileName: string }).fileName);

      // The third file is the last one the user allows; Stop lands while it is
      // already in flight, so it must still finish.
      if (written.length === 3) {
        controller.abort();
      }
    });

    const submit = await mountExportSubmit(exportCompositeWithMetadata);
    const { handle, progress } = controls(controller.signal);

    await submit(submission(TARGETS), handle);

    expect(written).toEqual(['shot-1.png', 'shot-2.png', 'shot-3.png']);
    expect(progress.at(-1)).toEqual([3, 8]);
    expect(progress).toEqual([[0, 8], [1, 8], [1, 8], [2, 8], [2, 8], [3, 8], [3, 8]]);
  });

  it('never hands the abort signal to the encoder, whose file cannot be half-written', async () => {
    const requests: unknown[] = [];
    const controller = new AbortController();
    const exportCompositeWithMetadata = vi.fn(async (request: unknown) => {
      requests.push(request);
    });

    const submit = await mountExportSubmit(exportCompositeWithMetadata);
    const { handle } = controls(controller.signal);

    await submit(submission(TARGETS.slice(0, 2)), handle);

    expect(requests).toHaveLength(2);
    for (const request of requests) {
      expect(Object.keys(request as Record<string, unknown>)).not.toContain('signal');
      expect(Object.keys(request as Record<string, unknown>)).not.toContain('abort');
    }
  });

  it('writes nothing when the run is stopped before its first file', async () => {
    const exportCompositeWithMetadata = vi.fn(async () => undefined);
    const controller = new AbortController();
    controller.abort();

    const submit = await mountExportSubmit(exportCompositeWithMetadata);
    const { handle, progress } = controls(controller.signal);

    await submit(submission(TARGETS), handle);

    expect(exportCompositeWithMetadata).not.toHaveBeenCalled();
    expect(progress).toEqual([[0, 8]]);
  });

  it('reports every file of a queue that runs to completion', async () => {
    const exportCompositeWithMetadata = vi.fn(async () => undefined);
    const submit = await mountExportSubmit(exportCompositeWithMetadata);
    const { handle, progress } = controls(new AbortController().signal);

    await submit(submission(TARGETS), handle);

    expect(exportCompositeWithMetadata).toHaveBeenCalledTimes(8);
    expect(progress.at(-1)).toEqual([8, 8]);
  });
});


describe('MenuBar admitted export settings and held file boundary', () => {
  it('forwards the submitted settings and exact source rather than ambient menu defaults', async () => {
    const exportCompositeWithMetadata = vi.fn(async () => undefined);
    const submit = await mountExportSubmit(exportCompositeWithMetadata);
    const request: ExportSubmission = {
      ...submission(TARGETS.slice(0, 1)), background: 'black', bitDepth: 16, format: 'tiff',
      metadata: { author: 'Reviewed author' }, quality: 0.41, scope: 'active-layer',
    };
    await submit(request, controls(new AbortController().signal).handle);
    expect(exportCompositeWithMetadata).toHaveBeenCalledExactlyOnceWith({
      background: 'black', bitDepth: 16, fileName: TARGETS[0]!.fileName, format: 'tiff',
      metadata: { author: 'Reviewed author' }, quality: 0.41, scale: 1, scope: 'active-layer',
      sourceExpectation: request.sourceExpectation,
    });
  });

  it('finishes a held file after Stop and starts no suffix file', async () => {
    let finish!: () => void;
    const held = new Promise<void>((resolve) => { finish = resolve; });
    const exportCompositeWithMetadata = vi.fn(() => held);
    const submit = await mountExportSubmit(exportCompositeWithMetadata);
    const controller = new AbortController();
    const { handle, progress } = controls(controller.signal);
    const running = submit(submission(TARGETS.slice(0, 2)), handle);
    expect(exportCompositeWithMetadata).toHaveBeenCalledTimes(1);
    expect(progress).toEqual([[0, 2]]);
    controller.abort();
    expect(exportCompositeWithMetadata).toHaveBeenCalledTimes(1);
    await act(async () => { finish(); await running; });
    expect(exportCompositeWithMetadata).toHaveBeenCalledTimes(1);
    expect(progress).toEqual([[0, 2], [1, 2], [1, 2]]);
  });
});
