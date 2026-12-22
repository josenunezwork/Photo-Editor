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
//      and once at the end; requested downloads do not establish disk arrival.
import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ExportSubmission } from '@/ui/dialogs/exportWorkspaceModel';
import type { ExportDeliveryOutcome } from '@/lib/export/exportDeliveryOutcome';
import { loadLastExportPreset } from '@/lib/export/quickPresets';
import type { InteractiveExportRequest } from '@/ui/canvas/CanvasActionsContext';
import type { ExportFileDescriptor } from '@/ui/dialogs/exportFormatSetModel';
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

const TARGETS: ExportFileDescriptor[] = Array.from({ length: 8 }, (_value, index) => ({
  fileName: 'shot-' + (index + 1).toString() + '.png',
  scale: 1, suffix: '', width: 32, height: 24,
  background: 'transparent', bitDepth: 8, format: 'png', metadata: undefined, quality: undefined,
}));

afterEach(() => {
  exportDialogMock.submit = null;
  canvasActionsMock.current = null;
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

async function mountExportSubmit(
  exportCompositeWithMetadata: (request: InteractiveExportRequest) => Promise<ExportDeliveryOutcome>,
): Promise<CapturedSubmit> {
  canvasActionsMock.current = { exportCompositeWithMetadata };
  useEditorStore.setState({ document: createBlankDocument(32, 24, 'Batch'), hubOpen: false });

  const user = userEvent.setup();
  render(<MenuBar />);
  await user.click(screen.getByRole('button', { name: EXPORT_IMAGE_COPY.menu }));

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
  const deliveries: Array<[number, ExportDeliveryOutcome]> = [];

  return {
    progress, deliveries,
    handle: {
      onProgress: (completed: number, total: number, _currentIndex: number | null) => { progress.push([completed, total]); },
      onDelivery: (index: number, delivery: ExportDeliveryOutcome) => { deliveries.push([index, delivery]); },
      signal,
    } satisfies ExportBatchControls,
  };
}

describe('MenuBar multi-file export', () => {
  it('remembers a successful document scale as a percentage of the next photo', async () => {
    const submit = await mountExportSubmit(async (request) => ({ status: 'download-requested', fileName: request.fileName! }));
    const { handle } = controls(new AbortController().signal);
    await submit(submission([{ ...TARGETS[0]!, width: 16, height: 12, scale: .5 }]), handle);
    expect(loadLastExportPreset()?.size).toEqual({ kind: 'scale', value: .5 });
  });

  it('remembers the Web limit when the exported image was already smaller', async () => {
    const submit = await mountExportSubmit(async (request) => ({ status: 'download-requested', fileName: request.fileName! }));
    const { handle } = controls(new AbortController().signal);
    await submit(submission([{ ...TARGETS[0]!, repeatLongEdge: 2048 }]), handle);
    expect(loadLastExportPreset()?.size).toEqual({ kind: 'long-edge', pixels: 2048 });
  });

  it('remembers the primary target rather than the trailing companion on multi-target export', async () => {
    const submit = await mountExportSubmit(async (request) => ({ status: 'download-requested', fileName: request.fileName! }));
    const { handle } = controls(new AbortController().signal);
    const primary: ExportFileDescriptor = {
      ...TARGETS[0]!, fileName: 'hero.jpg', format: 'jpeg', background: 'white', quality: 0.9, scale: 1, width: 32, height: 24,
    };
    const companion: ExportFileDescriptor = {
      ...TARGETS[1]!, fileName: 'hero@0.5x.webp', format: 'webp', background: 'transparent', quality: 0.72, scale: 0.5, width: 16, height: 12,
    };
    await submit(submission([primary, companion]), handle);
    expect(loadLastExportPreset()).toMatchObject({
      format: 'jpeg', quality: 0.9, background: 'white', fileName: 'hero.jpg', size: { kind: 'full' },
    });
  });

  it('stops at the file boundary and reports the count it wrote', async () => {
    const written: string[] = [];
    const controller = new AbortController();
    const exportCompositeWithMetadata = vi.fn(async (request: InteractiveExportRequest) => {
      written.push(request.fileName!);

      // The third file is the last one the user allows; Stop lands while it is
      // already in flight, so it must still finish.
      if (written.length === 3) {
        controller.abort();
      }
      return { status: 'download-requested' as const, fileName: request.fileName! };
    });

    const submit = await mountExportSubmit(exportCompositeWithMetadata);
    const { handle, progress } = controls(controller.signal);

    await submit(submission(TARGETS), handle);

    expect(written).toEqual(['shot-1.png', 'shot-2.png', 'shot-3.png']);
    expect(progress.at(-1)).toEqual([3, 8]);
    expect(progress).toEqual([[0, 8], [1, 8], [1, 8], [2, 8], [2, 8], [3, 8], [3, 8]]);
  });

  it('hands the abort signal to the worker so cancellation stops before download', async () => {
    const requests: unknown[] = [];
    const controller = new AbortController();
    const exportCompositeWithMetadata = vi.fn(async (request: InteractiveExportRequest) => {
      requests.push(request);
      return { status: 'download-requested' as const, fileName: request.fileName! };
    });

    const submit = await mountExportSubmit(exportCompositeWithMetadata);
    const { handle } = controls(controller.signal);

    await submit(submission(TARGETS.slice(0, 2)), handle);

    expect(requests).toHaveLength(2);
    for (const request of requests) {
      expect((request as InteractiveExportRequest).signal).toBe(controller.signal);
      expect(Object.keys(request as Record<string, unknown>)).not.toContain('abort');
    }
  });

  it('writes nothing when the run is stopped before its first file', async () => {
    const exportCompositeWithMetadata = vi.fn(async (request: InteractiveExportRequest): Promise<ExportDeliveryOutcome> => ({ status: 'download-requested', fileName: request.fileName! }));
    const controller = new AbortController();
    controller.abort();

    const submit = await mountExportSubmit(exportCompositeWithMetadata);
    const { handle, progress } = controls(controller.signal);

    await submit(submission(TARGETS), handle);

    expect(exportCompositeWithMetadata).not.toHaveBeenCalled();
    expect(progress).toEqual([[0, 8]]);
  });

  it('reports every file of a queue that runs to completion', async () => {
    const exportCompositeWithMetadata = vi.fn(async (request: InteractiveExportRequest): Promise<ExportDeliveryOutcome> => ({ status: 'download-requested', fileName: request.fileName! }));
    const submit = await mountExportSubmit(exportCompositeWithMetadata);
    const { handle, progress } = controls(new AbortController().signal);

    await submit(submission(TARGETS), handle);

    expect(exportCompositeWithMetadata).toHaveBeenCalledTimes(8);
    expect(progress.at(-1)).toEqual([8, 8]);
  });
});


describe('MenuBar admitted export settings and held file boundary', () => {
  it('forwards the submitted settings and exact source rather than ambient menu defaults', async () => {
    const exportCompositeWithMetadata = vi.fn(async (request: InteractiveExportRequest): Promise<ExportDeliveryOutcome> => ({ status: 'download-requested', fileName: request.fileName! }));
    const submit = await mountExportSubmit(exportCompositeWithMetadata);
    const request: ExportSubmission = {
      ...submission([{ ...TARGETS[0]!, background: 'black', bitDepth: 16, format: 'tiff',
        metadata: { author: 'Reviewed author' }, quality: undefined }]),
      quality: 0.41, scope: 'active-layer',
    };
    await submit(request, controls(new AbortController().signal).handle);
    expect(exportCompositeWithMetadata).toHaveBeenCalledExactlyOnceWith({
      background: 'black', bitDepth: 16, fileName: TARGETS[0]!.fileName, format: 'tiff',
      metadata: { author: 'Reviewed author' }, quality: 0.41, scale: 1, scope: 'active-layer',
      signal: expect.any(AbortSignal), sourceExpectation: request.sourceExpectation, outcomeShown: true,
    });
  });

  it('finishes a held file after Stop and starts no suffix file', async () => {
    let finish!: () => void;
    const held = new Promise<void>((resolve) => { finish = resolve; });
    const exportCompositeWithMetadata = vi.fn(async (request: InteractiveExportRequest): Promise<ExportDeliveryOutcome> => {
      await held;
      return { status: 'download-requested', fileName: request.fileName! };
    });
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

describe('MenuBar native delivery publication', () => {
  it.each(['not-requested', 'request-unconfirmed'] as const)('publishes a %s refusal and starts no later file', async (status) => {
    const delivery: ExportDeliveryOutcome = { status, fileName: 'native-name.png', reason: 'Exact native refusal.' };
    const exportCompositeWithMetadata = vi.fn(async () => delivery);
    const submit = await mountExportSubmit(exportCompositeWithMetadata);
    const { handle, progress, deliveries } = controls(new AbortController().signal);
    await submit(submission(TARGETS), handle);
    expect(exportCompositeWithMetadata).toHaveBeenCalledTimes(1);
    expect(deliveries).toEqual([[0, delivery]]);
    expect(deliveries[0]?.[1]).toBe(delivery);
    expect(progress).toEqual([[0, 8]]);
  });

  it('rechecks Stop after the progress callback and before native work', async () => {
    const controller = new AbortController();
    const exportCompositeWithMetadata = vi.fn(async (request: InteractiveExportRequest): Promise<ExportDeliveryOutcome> => ({
      status: 'download-requested', fileName: request.fileName!,
    }));
    const submit = await mountExportSubmit(exportCompositeWithMetadata);
    const { handle, deliveries } = controls(controller.signal);
    handle.onProgress = vi.fn(() => controller.abort());
    await submit(submission(TARGETS), handle);
    expect(exportCompositeWithMetadata).not.toHaveBeenCalled();
    expect(deliveries).toEqual([]);
  });

  it('forwards complete per-file format settings and preserves post-handoff warning evidence', async () => {
    const targets: ExportFileDescriptor[] = [TARGETS[0]!, {
      ...TARGETS[1]!, format: 'jpeg', fileName: 'shot-2.jpg', background: 'white', quality: 0.63,
      metadata: { author: 'Author' }, maxBytes: 1000,
    }];
    const exportCompositeWithMetadata = vi.fn(async (request: InteractiveExportRequest): Promise<ExportDeliveryOutcome> => ({
      status: 'download-requested', fileName: request.fileName!, reason: 'Publication warning.',
    }));
    const submit = await mountExportSubmit(exportCompositeWithMetadata);
    const { handle, deliveries, progress } = controls(new AbortController().signal);
    const request = submission(targets);
    await submit(request, handle);
    expect(exportCompositeWithMetadata.mock.calls.map(([native]) => native)).toEqual([
      { background: 'transparent', bitDepth: 8, fileName: 'shot-1.png', format: 'png',
        quality: 0.82, scale: 1, scope: 'document', signal: handle.signal, sourceExpectation: request.sourceExpectation, outcomeShown: true },
      { background: 'white', bitDepth: 8, fileName: 'shot-2.jpg', format: 'jpeg', metadata: { author: 'Author' },
        maxBytes: 1000, quality: 0.63, scale: 1, scope: 'document', signal: handle.signal, sourceExpectation: request.sourceExpectation, outcomeShown: true },
    ]);
    expect(deliveries.map(([index, delivery]) => [index, delivery.status, delivery.reason])).toEqual([
      [0, 'download-requested', 'Publication warning.'], [1, 'download-requested', 'Publication warning.'],
    ]);
    expect(progress.at(-1)).toEqual([2, 2]);
  });
});
