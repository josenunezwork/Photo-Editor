// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AgentImageInspectionV1 } from '@/lib/automation/agent/agentImageInspection';
import type { AgentImageInspectionRequest } from '@/lib/automation/agent/canvasPort';
import {
  AGENT_LOOK_BASELINE_MAX_READBACK_SAMPLES,
  AGENT_LOOK_CELL_COUNT,
  AGENT_LOOK_CELL_MAX_READBACK_SAMPLES,
} from '@/lib/automation/agent/agentLookFinding';
import { agentLookBindingIsExactV1, type AgentLookSourceBindingV1 } from '@/lib/automation/agent/execution/agentLookExecution';
import type { TransientDocumentPreviewRequest } from '@/lib/shell/transientDocumentPreview';
import type { TransientCanvasMarksRequestV1 } from '@/ui/canvas/overlay/transientCanvasMarkPainters';
import { createDocument, type Document } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import type { HistogramData } from '@/model/Histogram';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';

import { AgentWorkspacePeekProvider } from '@/ui/automation/agentRun/workspace/AgentWorkspacePeekContext';

import { AgentLookController, agentLookBindingIsLiveV1, type AgentLookControllerPortsV1 } from './AgentLookController';

/*
  jsdom is a BROWSER realm with no Web Locks, and the shipped execution gate
  deliberately fails closed there rather than falling back to its Node-only
  FIFO queue ("Browser automation must fail closed instead",
  `executionGate.ts`). So this file installs a minimal same-realm lock manager
  BEFORE that module is evaluated, which exercises the REAL gate through its
  real Web Locks path rather than handing the executor a test-only bypass.
*/
vi.hoisted(() => {
  const state = { tail: Promise.resolve() as Promise<unknown> };
  Object.defineProperty(globalThis.navigator, 'locks', {
    configurable: true,
    value: {
      request: <T,>(_name: string, _options: unknown, callback: () => Promise<T> | T): Promise<T> => {
        const run = state.tail.then(() => callback());
        state.tail = run.then(() => undefined, () => undefined);
        return run;
      },
    },
  });
});
import {
  AGENT_LOOK_CHECK_PASS_COPY,
  AGENT_LOOK_EMPTY_COPY,
  AGENT_LOOK_INELIGIBLE_COPY,
  AGENT_LOOK_STALE_COPY,
  AGENT_LOOK_UNAVAILABLE_COPY,
  agentLookApplyingMessage,
  agentLookKeptMessage,
} from './agentLookCopy';

/* ── Fixtures ─────────────────────────────────────────────────────────────── */

function histogram(offset = 0): HistogramData {
  const bins = 256;
  const luminance = new Uint32Array(bins);
  const red = new Uint32Array(bins);
  const green = new Uint32Array(bins);
  const blue = new Uint32Array(bins);
  for (let index = 40; index < 200; index += 1) {
    luminance[index] = 10 + ((index + offset) % 7);
    red[index] = 12 + ((index + offset) % 5);
    green[index] = 9 + ((index + offset) % 3);
    blue[index] = 7 + ((index + offset) % 11);
  }
  let sampleCount = 0;
  for (let index = 0; index < bins; index += 1) sampleCount += luminance[index] ?? 0;
  return { bins, luminance, red, green, blue, max: 32, sampleCount };
}

function installDocument(overrides: (document: Document) => Document = (document) => document): Document {
  const layer = createRasterLayer({ name: 'Photo', width: 60, height: 48 });
  useEditorStore.getState().setDocument(overrides(createDocument({ name: 'Look', width: 60, height: 48, layers: [layer] })));
  const installed = useEditorStore.getState().document;
  if (!installed) throw new Error('fixture document did not install');
  return installed;
}

function inspection(scope: 'rect' | 'document', metrics: Record<string, unknown>): AgentImageInspectionV1 {
  return { digest: '', metrics, sampleCount: 4_096, scope, version: 'agent-image-inspection-v1' } as AgentImageInspectionV1;
}

/** Cell 0 clips highlights hard; the rest are unremarkable. */
const CLEAN_CELL = {
  clipping: { highlights: 0, shadows: 0 },
  'white-balance': { redGreen: 5_000, blueGreen: 5_000 },
  contrast: { p01ToP99: 9_000 },
};
const CLIPPED_CELL = { ...CLEAN_CELL, clipping: { highlights: 900, shadows: 0 } };
const BASELINE = { contrast: { p01ToP99: 4_000 }, 'white-balance': { redGreen: 5_000, blueGreen: 5_000 } };
/** The Look check passes: the whole-image spread moved up by 1,000 bp. */
const BASELINE_AFTER = { contrast: { p01ToP99: 5_000 }, 'white-balance': { redGreen: 5_000, blueGreen: 5_000 } };

interface Harness {
  readonly ports: AgentLookControllerPortsV1;
  readonly inspections: AgentImageInspectionRequest[];
  /** CR8-evidence — the metric groups each displayed-frame readback asked for. */
  readonly displayedInspections: readonly string[][];
  readonly previews: TransientDocumentPreviewRequest[];
  readonly marks: TransientCanvasMarksRequestV1[];
  readonly binding: AgentLookSourceBindingV1;
}

function harness(document: Document, options: {
  readonly cells?: Record<string, unknown>[];
  readonly baselineAfterCommit?: Record<string, unknown> | null;
  readonly captureHistogram?: () => HistogramData | null;
  readonly bindingIsLive?: () => boolean;
  /*
    CR8-evidence — the two reading ports, present only for the cases that
    exercise them. Absent, the controller measures nothing and every case above
    runs exactly as it did before this lane, which is also the shipped answer
    for a host with no compositor readback.
  */
  readonly displayedHighlightsBp?: number;
  readonly committedHighlightsBp?: number;
} = {}): Harness {
  const inspections: AgentImageInspectionRequest[] = [];
  const previews: TransientDocumentPreviewRequest[] = [];
  const marks: TransientCanvasMarksRequestV1[] = [];
  const displayedInspections: string[][] = [];
  let documentReads = 0;
  const binding: AgentLookSourceBindingV1 = {
    activeTabId: 'tab-1',
    sourceDocument: document,
    sourceHistory: useEditorStore.getState().history,
    documentReplacementEpoch: 1,
    documentId: document.id,
    revision: document.revision,
    activeLayerId: document.activeLayerId ?? '',
    width: document.width,
    height: document.height,
    resourceBridge: Object.freeze({}),
    compositorGeneration: 1,
    operationGeneration: 1,
  };
  const cells = options.cells ?? [CLIPPED_CELL, ...Array.from({ length: AGENT_LOOK_CELL_COUNT - 1 }, () => CLEAN_CELL)];
  return {
    binding,
    displayedInspections,
    inspections,
    marks,
    previews,
    ports: {
      inspectImage: async (request) => {
        inspections.push(request);
        if (request.scope === 'rect') {
          const index = inspections.filter((entry) => entry.scope === 'rect').length - 1;
          const metrics = cells[index];
          return metrics ? inspection('rect', metrics) : null;
        }
        // CR8-evidence — the critics ask for groups Look never does, so the
        // committed half is answered by what it asked for rather than by a
        // read counter it does not participate in.
        if (request.metrics.includes('zone-stats'))
          return inspection('document', {
            clipping: { highlights: options.committedHighlightsBp ?? 0, shadows: 0 },
          });
        documentReads += 1;
        if (documentReads === 1) return inspection('document', BASELINE);
        const after = options.baselineAfterCommit === undefined ? BASELINE_AFTER : options.baselineAfterCommit;
        return after ? inspection('document', after) : null;
      },
      presentMarks: (request) => {
        marks.push(request);
        return request.kind === 'show'
          ? Object.freeze({ code: 'presented' as const, leaseToken: `marks-${String(marks.length)}` })
          : Object.freeze({ code: 'cleared' as const });
      },
      previewTransientDocument: (request) => {
        previews.push(request);
        return request.kind === 'show'
          ? Object.freeze({ code: 'shown' as const, leaseToken: `preview-${String(previews.length)}` })
          : Object.freeze({ code: 'cleared' as const });
      },
      readBinding: () => ({ ...binding, sourceDocument: useEditorStore.getState().document ?? binding.sourceDocument }),
      ...(options.displayedHighlightsBp === undefined ? {} : {
        awaitDisplayedTransientFrame: async (ownerToken: string, leaseToken: string) =>
          Object.freeze({
            documentId: document.id,
            frameSequence: 1,
            lease: Object.freeze({}),
            leaseToken,
            ownerToken,
            sourceRevision: document.revision,
            transientRenderRevision: -1,
          }),
        inspectDisplayedTransientFrame: async (
          _frame: unknown,
          request: { readonly metrics: readonly string[] },
        ) => {
          displayedInspections.push([...request.metrics]);
          return inspection('document', {
            clipping: { highlights: options.displayedHighlightsBp, shadows: 0 },
          });
        },
      }),
      execution: {
        getState: () => useEditorStore.getState(),
        captureHistogram: options.captureHistogram ?? (() => histogram()),
        commandForDocument: commandPublishedForDocument,
        bindingIsLive: options.bindingIsLive ?? (() => true),
      },
    },
  };
}

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().setResourceBridge(null);
});
afterEach(cleanup);

async function renderLook(harnessValue: Harness, onDismiss = vi.fn()) {
  render(<AgentLookController onDismiss={onDismiss} ports={harnessValue.ports} />);
  return onDismiss;
}

/* ── The measurement pass ─────────────────────────────────────────────────── */

describe('one gesture takes one bounded batch', () => {
  it('issues nine sequential rect reads at the narrowed cap plus one whole-document baseline', async () => {
    const document = installDocument();
    const view = harness(document);
    await renderLook(view);
    await waitFor(() => { expect(screen.getAllByRole('button', { name: /Highlights are clipped/ })).toHaveLength(1); });

    const rects = view.inspections.filter((request) => request.scope === 'rect');
    expect(rects).toHaveLength(AGENT_LOOK_CELL_COUNT);
    for (const request of rects) {
      expect(request.maxReadbackSamples).toBe(AGENT_LOOK_CELL_MAX_READBACK_SAMPLES);
      expect(request.expectedDocument).toBe(document);
      expect(request.expectedRevision).toBe(document.revision);
      expect([...request.metrics].sort()).toEqual(['clipping', 'contrast', 'white-balance']);
    }
    // Gap-free, non-overlapping, row-major, and exactly covering.
    expect(rects.map((request) => `${String(request.rect?.x)},${String(request.rect?.y)}`)).toEqual([
      '0,0', '20,0', '40,0', '0,16', '20,16', '40,16', '0,32', '20,32', '40,32',
    ]);
    const baseline = view.inspections.filter((request) => request.scope === 'document');
    expect(baseline).toHaveLength(1);
    expect(baseline[0]?.maxReadbackSamples).toBe(AGENT_LOOK_BASELINE_MAX_READBACK_SAMPLES);
    // The whole batch: ten reads, and the document read comes last.
    expect(view.inspections).toHaveLength(AGENT_LOOK_CELL_COUNT + 1);
    expect(view.inspections[view.inspections.length - 1]?.scope).toBe('document');
  });

  it('presents at most three powerless marks bound to the measured frame', async () => {
    const document = installDocument();
    const view = harness(document);
    await renderLook(view);
    await waitFor(() => { expect(view.marks.length).toBeGreaterThan(0); });
    const show = view.marks.find((request) => request.kind === 'show');
    expect(show?.kind).toBe('show');
    if (show?.kind !== 'show') return;
    expect(show.documentId).toBe(document.id);
    expect(show.sourceRevision).toBe(document.revision);
    expect(show.marks.length).toBeLessThanOrEqual(3);
    expect(show.activeMarkId).toBeNull();
  });

  /**
   * Found in a real browser (2026-09-04). `useAgentLookPortsV1` rebuilds its
   * wrapper whenever the Canvas actions object changes identity, and
   * CanvasView rebuilds that object on an ordinary re-render — including the
   * one Look's own approval causes. With `ports` in the measurement effect's
   * dependency list, Look silently took a SECOND, ungestured ten-read batch
   * and overwrote its own kept sentence with a fresh "findings are ready".
   * ADR 0072 decision 10 refuses exactly that ambient variant.
   */
  it('takes one batch per mount, however often the canvas port is rebuilt', async () => {
    const document = installDocument();
    const view = harness(document);
    const { rerender } = render(<AgentLookController onDismiss={vi.fn()} ports={view.ports} />);
    await screen.findByRole('button', { name: /Highlights are clipped/ });
    const first = view.inspections.length;
    expect(first).toBe(AGENT_LOOK_CELL_COUNT + 1);
    // A NEW ports object with the same underlying callbacks: exactly what a
    // CanvasView re-render hands down.
    rerender(<AgentLookController onDismiss={vi.fn()} ports={{ ...view.ports }} />);
    rerender(<AgentLookController onDismiss={vi.fn()} ports={{ ...view.ports }} />);
    await waitFor(() => { expect(screen.getAllByRole('button', { name: /Highlights are clipped/ })).toHaveLength(1); });
    expect(view.inspections).toHaveLength(first);
    // And the same rebuild must not REVOKE the presentation either: the
    // teardown that clears it belongs to unmount, not to a changed port
    // identity. In the browser this bump was what silently dropped the Look
    // check's own answer.
    expect(view.marks.filter((request) => request.kind === 'clear')).toEqual([]);
    expect(view.previews.filter((request) => request.kind === 'clear')).toEqual([]);
  });

  it('refuses the whole batch when one cell is unavailable, and never mutates', async () => {
    const document = installDocument();
    const cells: Record<string, unknown>[] = [CLIPPED_CELL, ...Array.from({ length: AGENT_LOOK_CELL_COUNT - 1 }, () => CLEAN_CELL)];
    cells[4] = { ...CLEAN_CELL, contrast: {} };
    const view = harness(document, { cells });
    await renderLook(view);
    await screen.findByText(AGENT_LOOK_UNAVAILABLE_COPY);
    expect(view.inspections.filter((request) => request.scope === 'document')).toHaveLength(0);
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('refuses before any read when the document is not one full-canvas raster', async () => {
    const document = installDocument((created) => ({
      ...created,
      layers: [...created.layers, createAdjustmentLayer({ name: 'Curves', width: 60, height: 48, effects: [] })],
    }));
    const view = harness(document);
    await renderLook(view);
    await screen.findByText(AGENT_LOOK_INELIGIBLE_COPY);
    expect(view.inspections).toHaveLength(0);
  });

  it('says so honestly when nothing crossed a threshold', async () => {
    const document = installDocument();
    const view = harness(document, { cells: Array.from({ length: AGENT_LOOK_CELL_COUNT }, () => CLEAN_CELL) });
    await renderLook(view);
    await screen.findByText(AGENT_LOOK_EMPTY_COPY);
    expect(screen.queryByRole('button', { name: /Preview Auto/ })).toBeNull();
  });

  it('refuses before mutation when the pre-edit baseline is missing', async () => {
    const document = installDocument();
    const view = harness(document);
    // Make the FIRST document read fail: the baseline the Look check needs.
    const ports: AgentLookControllerPortsV1 = {
      ...view.ports,
      inspectImage: async (request) => (request.scope === 'document' ? null : view.ports.inspectImage(request)),
    };
    render(<AgentLookController onDismiss={vi.fn()} ports={ports} />);
    await screen.findByText(AGENT_LOOK_UNAVAILABLE_COPY);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});

/* ── The audition, and the one activation ─────────────────────────────────── */

describe('activation', () => {
  /**
   * §11 arm A's named case. The FIRST activation of a finding may only
   * audition: no document object, revision, History entry or checkpoint may
   * move. The SECOND activation of the SAME finding is the one explicit
   * request for the staged command, and it commits exactly once.
   */
  it('first touch activation auditions without document or History change; second same activation commits once', async () => {
    const user = userEvent.setup();
    const document = installDocument();
    const view = harness(document);
    await renderLook(view);
    const row = await screen.findByRole('button', { name: /Highlights are clipped/ });

    await user.click(row);
    await waitFor(() => { expect(view.previews.some((request) => request.kind === 'show')).toBe(true); });
    // The audition changed nothing that can be undone.
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().document?.revision).toBe(document.revision);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    const shown = view.previews.find((request) => request.kind === 'show');
    expect(shown?.kind === 'show' ? shown.sourceDocument : null).toBe(document);
    expect(shown?.kind === 'show' ? shown.previewDocument.revision : null).toBe(document.revision);

    await user.click(row);
    await waitFor(() => { expect(useEditorStore.getState().history.undoStack).toHaveLength(1); });
    const after = useEditorStore.getState().document!;
    expect(after.revision).toBe(document.revision + 1);
    expect(after.layers[0]?.effects).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack[0]?.label).toBe('Auto Levels');
    await screen.findByText(new RegExp(agentLookKeptMessage('editor.image.auto-levels')));
  });

  /**
   * The commit runs a whole-layer operation and a 32,768-sample readback. For
   * that whole duration the region's one `role="status"` line used to keep
   * saying "Previewing … Press Enter or Space to Approve" — an instruction to
   * start a gesture that had already started, next to a canvas `clearPreview()`
   * had already reverted. `fireEvent` flushes React synchronously without
   * draining the commit's own microtasks, so this reads the line mid-commit.
   */
  it('names the commit while it is running instead of leaving the audition sentence standing', async () => {
    const user = userEvent.setup();
    const document = installDocument();
    const view = harness(document);
    await renderLook(view);
    const row = await screen.findByRole('button', { name: /Highlights are clipped/ });
    await user.click(row);
    await waitFor(() => { expect(view.previews.some((request) => request.kind === 'show')).toBe(true); });
    const approve = await screen.findByRole('button', { name: 'Approve' });

    fireEvent.click(approve);
    const status = window.document.querySelector('[data-agent-look-status="true"]');
    expect(status?.textContent).toBe(agentLookApplyingMessage('editor.image.auto-levels'));
    expect(status?.textContent).not.toContain('Press Enter or Space to Approve');

    await waitFor(() => { expect(useEditorStore.getState().history.undoStack).toHaveLength(1); });
    await screen.findByText(new RegExp(agentLookKeptMessage('editor.image.auto-levels')));
  });

  it('does not double-commit when the activation is dispatched repeatedly', async () => {
    const user = userEvent.setup();
    const document = installDocument();
    const view = harness(document);
    await renderLook(view);
    const row = await screen.findByRole('button', { name: /Highlights are clipped/ });
    await user.click(row);
    await waitFor(() => { expect(view.previews.some((request) => request.kind === 'show')).toBe(true); });
    const approve = await screen.findByRole('button', { name: 'Approve' });
    await user.click(approve);
    await user.click(approve).catch(() => undefined);
    await waitFor(() => { expect(useEditorStore.getState().history.undoStack).toHaveLength(1); });
    expect(useEditorStore.getState().document?.revision).toBe(document.revision + 1);
  });

  /**
   * Found in a real browser (2026-09-04), not here: after the commit the
   * Approve button unmounts, focus falls to the document body, and the
   * region's focus-within boundary fires one last "clear the audition". That
   * used to overwrite the kept sentence with the ready one AND bump the
   * generation the Look check's own answer was waiting on, so the operator saw
   * an edit land and then be described as if nothing had happened.
   * `userEvent.click` never moves focus out afterwards, which is why only the
   * browser could see it; the blur is fired explicitly here so it cannot come
   * back.
   */
  it('keeps the post-commit answer when focus leaves the region afterwards', async () => {
    const user = userEvent.setup();
    const document = installDocument();
    const view = harness(document);
    await renderLook(view);
    const row = await screen.findByRole('button', { name: /Highlights are clipped/ });
    await user.click(row);
    await waitFor(() => { expect(view.previews.some((request) => request.kind === 'show')).toBe(true); });
    await user.click(row);
    await waitFor(() => { expect(useEditorStore.getState().history.undoStack).toHaveLength(1); });
    const kept = await screen.findByText(new RegExp(agentLookKeptMessage('editor.image.auto-levels')));

    fireEvent.blur(screen.getByRole('region', { name: 'Look findings' }), { relatedTarget: window.document.body });
    // The answer survives, and the check still arrives afterwards.
    expect(kept.textContent).toContain(agentLookKeptMessage('editor.image.auto-levels'));
    await screen.findByText(new RegExp(AGENT_LOOK_CHECK_PASS_COPY));
    // And nothing was re-presented onto the frame the findings never measured.
    const republished = view.marks.filter((request) => request.kind === 'show');
    for (const request of republished) {
      if (request.kind !== 'show') continue;
      expect(request.sourceRevision).toBe(document.revision);
    }
  });

  it('reports the Look check verdict beside the kept edit', async () => {
    const user = userEvent.setup();
    const document = installDocument();
    const view = harness(document);
    await renderLook(view);
    const row = await screen.findByRole('button', { name: /Highlights are clipped/ });
    await user.click(row);
    await waitFor(() => { expect(view.previews.some((request) => request.kind === 'show')).toBe(true); });
    await user.click(row);
    await screen.findByText(new RegExp(AGENT_LOOK_CHECK_PASS_COPY));
  });

  it('says the edit landed but the check was unavailable when the after evidence is lost', async () => {
    const user = userEvent.setup();
    const document = installDocument();
    const view = harness(document, { baselineAfterCommit: null });
    await renderLook(view);
    const row = await screen.findByRole('button', { name: /Highlights are clipped/ });
    await user.click(row);
    await waitFor(() => { expect(view.previews.some((request) => request.kind === 'show')).toBe(true); });
    await user.click(row);
    await waitFor(() => { expect(useEditorStore.getState().history.undoStack).toHaveLength(1); });
    // It never fabricates a pass.
    await waitFor(() => { expect(screen.queryByText(new RegExp(AGENT_LOOK_CHECK_PASS_COPY))).toBeNull(); });
  });

  it('clears the audition and the preview when the audition is released', async () => {
    const user = userEvent.setup();
    const document = installDocument();
    const view = harness(document);
    await renderLook(view);
    const row = await screen.findByRole('button', { name: /Highlights are clipped/ });
    await user.click(row);
    await waitFor(() => { expect(view.previews.some((request) => request.kind === 'show')).toBe(true); });
    await user.keyboard('{Escape}');
    await waitFor(() => { expect(view.previews.some((request) => request.kind === 'clear')).toBe(true); });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('refuses to commit when the staged parameters drift under the audition', async () => {
    const user = userEvent.setup();
    const document = installDocument();
    // The photograph the histogram describes changes AFTER the operator saw
    // the preview and BEFORE they approve it.
    const drift = { offset: 0 };
    const view = harness(document, { captureHistogram: () => histogram(drift.offset) });
    await renderLook(view);
    const row = await screen.findByRole('button', { name: /Highlights are clipped/ });
    await user.click(row);
    const approve = await screen.findByRole('button', { name: 'Approve' });
    drift.offset = 5;
    await user.click(approve);
    await screen.findByText(AGENT_LOOK_UNAVAILABLE_COPY);
    // Drift never commits a different correction than the one that was shown.
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().document).toBe(document);
  });
});

/* ── Revocation ───────────────────────────────────────────────────────────── */

describe('the presentation is revoked with the frame it described', () => {
  it('drops findings and marks when the committed document is replaced', async () => {
    const document = installDocument();
    const view = harness(document);
    await renderLook(view);
    await screen.findByRole('button', { name: /Highlights are clipped/ });
    installDocument();
    await screen.findByText(AGENT_LOOK_STALE_COPY);
    expect(view.marks.some((request) => request.kind === 'clear')).toBe(true);
  });

  it('clears everything on unmount without touching the document', async () => {
    const document = installDocument();
    const view = harness(document);
    const { unmount } = render(<AgentLookController onDismiss={vi.fn()} ports={view.ports} />);
    await screen.findByRole('button', { name: /Highlights are clipped/ });
    unmount();
    expect(view.marks.some((request) => request.kind === 'clear')).toBe(true);
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('renders the unavailable sentence rather than reaching a null canvas port', async () => {
    installDocument();
    render(<AgentLookController onDismiss={vi.fn()} ports={null} />);
    await screen.findByText(AGENT_LOOK_UNAVAILABLE_COPY);
  });
});

describe('the out-of-model half of the binding fence', () => {
  it('refuses a tab, epoch, generation or bridge change', () => {
    const document = installDocument();
    const view = harness(document);
    const binding = view.binding;
    expect(agentLookBindingIsLiveV1(binding, binding)).toBe(true);
    expect(agentLookBindingIsLiveV1(binding, null)).toBe(false);
    expect(agentLookBindingIsLiveV1(binding, { ...binding, activeTabId: 'tab-2' })).toBe(false);
    expect(agentLookBindingIsLiveV1(binding, { ...binding, documentReplacementEpoch: 2 })).toBe(false);
    expect(agentLookBindingIsLiveV1(binding, { ...binding, operationGeneration: 2 })).toBe(false);
    expect(agentLookBindingIsLiveV1(binding, { ...binding, compositorGeneration: 2 })).toBe(false);
    expect(agentLookBindingIsLiveV1(binding, { ...binding, resourceBridge: Object.freeze({}) })).toBe(false);
    // And the model half still answers for the same binding.
    expect(agentLookBindingIsExactV1(binding, view.ports.execution)).toBe(true);
  });
});

/* ── CR8-evidence: the critics on a Look audition ─────────────────────────── */

/*
  cr8a-feed refused this seat because Look's one speculative frame is admitted,
  held and revoked inside the controller (its fifth deviation). With the
  controller in scope, the audition is measurable by exactly the mechanism that
  lane built: the committed half through the shipped store-bound `inspectImage`
  against the binding's own source document, the speculative half through
  cr3b's displayed-frame readback under this controller's preview lease.

  The asymmetry is the whole test. The committed photograph clips nothing and
  the staged correction clips 2.4% of its highlights, so a reading can only
  appear if each half was read from the right document — swapping them inverts
  the subtraction and the finding disappears.

  Look's host is CR1's peek strip, so these cases run in effective peek, which
  is where the strip renders at all (`AgentLookFindings`'s own rule).
*/
const PEEK_CONTEXT = {
  effectiveSheetMode: 'peek' as const,
  peekHost: null as HTMLElement | null,
  registerPeek: () => () => undefined,
  sheetPresentation: true,
};

function renderLookInPeek(harnessValue: Harness) {
  const host = window.document.createElement('div');
  window.document.body.append(host);
  const view = render(
    <AgentWorkspacePeekProvider value={{ ...PEEK_CONTEXT, peekHost: host }}>
      <AgentLookController onDismiss={vi.fn()} ports={harnessValue.ports} />
    </AgentWorkspacePeekProvider>,
  );
  return { host, view };
}

describe('a Look audition carries the critics’ reading, and loses it with the frame', () => {
  it('speaks a measured clipping reading about the staged correction', async () => {
    // This checks one first activation; a preceding hover is a separate audition
    // whose inspection may finish before focus starts the activation's audition.
    const user = userEvent.setup({ skipHover: true });
    const document = installDocument();
    const view = harness(document, { committedHighlightsBp: 0, displayedHighlightsBp: 240 });
    renderLookInPeek(view);
    const row = await screen.findByRole('button', { name: /Highlights are clipped/ });

    await user.click(row);
    const voice = await screen.findByText(
      (_text, element) => element?.getAttribute('data-critic-code') === 'highlight-clipping-introduced',
      {},
      { timeout: 5_000 },
    );
    // The evaluator's own clause, from the 240 bp the readback reported.
    expect(voice.textContent).toContain('2.4%');

    // Each half was read from its own document, with the critics' own groups.
    expect(view.displayedInspections).toHaveLength(1);
    expect([...(view.displayedInspections[0] ?? [])].sort()).toEqual([
      'clipping', 'luminance-histogram', 'saturation', 'white-balance', 'zone-stats',
    ]);
    const committed = view.inspections.filter(
      (request) => request.scope === 'document' && request.metrics.includes('zone-stats'),
    );
    expect(committed).toHaveLength(1);
    expect(committed[0]?.expectedDocument).toBe(document);
    expect(committed[0]?.expectedRevision).toBe(document.revision);
  });

  it('withdraws the reading when the audition ends, and takes no reading before one', async () => {
    const user = userEvent.setup();
    const document = installDocument();
    const view = harness(document, { committedHighlightsBp: 0, displayedHighlightsBp: 240 });
    renderLookInPeek(view);
    const row = await screen.findByRole('button', { name: /Highlights are clipped/ });
    // Findings on screen, nothing auditioned: no readback of either half.
    expect(view.displayedInspections).toHaveLength(0);

    await user.click(row);
    await screen.findByText(
      (_text, element) => element?.getAttribute('data-critic-code') === 'highlight-clipping-introduced',
      {},
      { timeout: 5_000 },
    );

    // The findings region's own Cancel — the peek strip renders a second one
    // with the same label, which is the strip's caller-supplied third control.
    const cancel = window.document.querySelector<HTMLButtonElement>('[data-agent-look-cancel="true"]');
    expect(cancel).not.toBeNull();
    fireEvent.click(cancel!);
    await waitFor(() => {
      expect(
        window.document.querySelector('[data-critic-frame-voices]'),
        'a reading outlived the frame it describes',
      ).toBeNull();
    });
  });

  /**
   * The pin path of the tap-twin rule, with a reading already on screen.
   *
   * Green on the tip this lane started from — the phone regression it belongs
   * to was geometric, not stateful (CR1's strip grew past the pin and took the
   * second tap) — so this is a PIN, not the lane's red-then-green case. It
   * exists because no jsdom case drove `onActivate` at all: every activation
   * case above goes through the findings ROW, and the phone's only finding
   * surface in peek is the pin.
   */
  it('still approves on a pin’s second activation once the reading has arrived', async () => {
    const document = installDocument();
    const view = harness(document, { committedHighlightsBp: 0, displayedHighlightsBp: 240 });
    renderLookInPeek(view);
    await screen.findByRole('button', { name: /Highlights are clipped/ });
    const presentation = () => {
      const show = [...view.marks].reverse().find((request) => request.kind === 'show');
      if (show?.kind !== 'show') throw new Error('the marks were never presented');
      return show;
    };
    const findingId = presentation().marks[0]?.id ?? '';
    expect(findingId).not.toBe('');

    // The FIRST activation of the pin auditions and resolves nothing.
    act(() => { presentation().onActivate(findingId); });
    await waitFor(() => { expect(view.previews.some((request) => request.kind === 'show')).toBe(true); });
    await screen.findByText(
      (_text, element) => element?.getAttribute('data-critic-code') === 'highlight-clipping-introduced',
      {},
      { timeout: 5_000 },
    );
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    // The SECOND activation of the SAME pin, with the reading on screen.
    act(() => { presentation().onActivate(findingId); });
    await waitFor(() => { expect(useEditorStore.getState().history.undoStack).toHaveLength(1); });
    expect(useEditorStore.getState().document?.revision).toBe(document.revision + 1);
  });

  it('measures nothing at all when the host offers no displayed-frame readback', async () => {
    // The shipped answer for a host with no compositor readback, and the state
    // every other case in this file runs in: the findings render exactly as
    // they do today and no reading is claimed.
    const user = userEvent.setup();
    const document = installDocument();
    const view = harness(document);
    renderLookInPeek(view);
    const row = await screen.findByRole('button', { name: /Highlights are clipped/ });
    await user.click(row);
    await waitFor(() => { expect(view.previews.some((request) => request.kind === 'show')).toBe(true); });
    expect(
      view.inspections.filter((request) => request.metrics.includes('zone-stats')),
    ).toEqual([]);
    expect(window.document.querySelector('[data-critic-frame-voices]')).toBeNull();
  });
});
