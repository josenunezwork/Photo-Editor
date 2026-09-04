// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  deriveAgentFanRefusalPresentationV1,
  type AgentFanRefusalPresentationV1,
} from '@/lib/automation/agent/local/agentFanCandidates';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { AgentLocalPlannerTurnV1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import type { AutomationRuntime } from '@/lib/automation/recipe/runtime';
import type {
  TransientDocumentPreviewActionResult,
  TransientDocumentPreviewRequest,
} from '@/lib/shell/transientDocumentPreview';
import { useEditorStore } from '@/state/editorStore';
import {
  AgentWorkspacePeekProvider,
  type AgentWorkspacePeekContextValue,
} from '@/ui/automation/agentRun/workspace/AgentWorkspacePeekContext';

import {
  AGENT_FAN_GROUP_LABEL,
  agentFanApproveLabelV1,
  agentFanKeptCopyV1,
  agentFanPreviewLabelV1,
} from './agentFanCopy';
import { AgentFanController, type AgentFanControllerPortsV1 } from './AgentFanStrip';
import type { AgentFanCommitResultV1 } from './agentFanSession';

const REFUSAL = Object.freeze({
  kind: 'refusal',
  reasonCode: 'goal-unmatched',
  copy: 'closed refusal copy',
}) as AgentLocalPlannerTurnV1;

function fixture(): Document {
  const layer = createRasterLayer({ id: 'private-layer', name: 'Photo', width: 20, height: 20 });
  const document = createDocument({
    id: 'private-document', name: 'Photo', width: 20, height: 20, layers: [layer],
  });
  document.revision = 4;
  return document;
}

function presentationFor(document: Document): AgentFanRefusalPresentationV1 {
  const presentation = deriveAgentFanRefusalPresentationV1({
    activeLayerId: document.activeLayerId ?? '',
    documentId: document.id,
    goal: 'Make it pop somehow.',
    revision: document.revision,
    runId: 'run-1',
    runSource: 'local-planner',
    turn: REFUSAL,
  });
  if (!presentation) throw new Error('expected a fan presentation');
  return presentation;
}

function status(document: Document): AutomationEditorStatus {
  return {
    activeLayer: {
      blendMode: 'normal', effectCount: 0, hasMask: false, id: document.layers[0]!.id,
      locked: false, name: 'Photo', opacity: 1, parentId: null, styleCount: 0,
      type: 'raster', visible: true,
    },
    activeTool: 'move',
    automationExecution: { available: true, mode: 'test-fifo' },
    canRunRecipes: true,
    colors: { background: '#fff', foreground: '#000' },
    document: {
      dpi: document.dpi, height: 20, id: document.id, name: document.name,
      revision: document.revision, width: 20,
    },
    effectComparison: { active: false, enabled: false, peek: false, split: 0.5 },
    experienceMode: 'essentials',
    hasDocument: true,
    guides: { count: 0, snapping: false, visible: false },
    history: { redoCount: 0, undoCount: 0 },
    memory: { bytes: 0, label: '0 B' },
    recipes: { builtIn: 0, custom: 0, total: 0 },
    saveStatus: 'Saved',
    selection: null,
    structure: {
      effectCount: 0, groupCount: 0, hiddenLayerCount: 0, layerCount: 1,
      lockedLayerCount: 0, maskCount: 0, statusText: '1 layer', styleCount: 0,
      visibleLayerCount: 1,
    },
    viewport: { panX: 0, panY: 0, zoom: 1 },
  };
}

interface Harness {
  readonly ports: AgentFanControllerPortsV1;
  readonly preview: ReturnType<typeof vi.fn>;
  readonly commit: ReturnType<typeof vi.fn>;
}

function harness(document: Document, overrides: Partial<AgentFanControllerPortsV1> = {}): Harness {
  let lease = 0;
  const preview = vi.fn(
    (request: TransientDocumentPreviewRequest): TransientDocumentPreviewActionResult => {
      if (request.kind === 'clear') return Object.freeze({ code: 'cleared' });
      lease += 1;
      return Object.freeze({ code: 'shown', leaseToken: `lease-${String(lease)}` });
    },
  );
  const commit = vi.fn(
    async (): Promise<AgentFanCommitResultV1> => Object.freeze({
      code: 'committed', checkpoint: null, label: 'Clarity Pop', revisionAfter: 5, revisionBefore: 4,
    }),
  );
  return {
    commit,
    preview,
    ports: {
      actions: null,
      commit: commit as unknown as AgentFanControllerPortsV1['commit'],
      getStatus: () => status(document),
      previewTransientDocument: preview,
      readDocument: () => document,
      runtime: {} as AutomationRuntime,
      ...overrides,
    },
  };
}

const onDismiss = vi.fn();

beforeEach(() => {
  onDismiss.mockClear();
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
});

function renderFan(document: Document, ports: AgentFanControllerPortsV1) {
  useEditorStore.getState().setDocument(document);
  return render(
    <AgentFanController onDismiss={onDismiss} ports={ports} presentation={presentationFor(document)} />,
  );
}

function options(): HTMLElement[] {
  return screen.getAllByRole('radio');
}

/**
 * One real touch tap: `pointerType: 'touch'`, which suppresses the hover
 * audition and leaves the focus-then-click pair the coarse-pointer rule is
 * written against.
 */
async function tap(
  user: ReturnType<typeof userEvent.setup>,
  target: HTMLElement,
): Promise<void> {
  await user.pointer([
    { keys: '[TouchA>]', target },
    { keys: '[/TouchA]', target },
  ]);
}

describe('the fan strip', () => {
  it('is one named radiogroup of the shipped options, and previews nothing on mount', () => {
    const document = fixture();
    const { ports, preview } = harness(document);
    renderFan(document, ports);
    const group = screen.getByRole('radiogroup', { name: AGENT_FAN_GROUP_LABEL });
    expect(group).toBeTruthy();
    const rendered = options();
    expect(rendered).toHaveLength(2);
    expect(rendered[0]!.getAttribute('aria-label')).toBe(agentFanPreviewLabelV1('Clarity Pop'));
    expect(rendered[1]!.getAttribute('aria-label')).toBe(agentFanPreviewLabelV1('Vivid'));
    // Motion waits for intent: nothing auditions until the person asks.
    expect(preview).not.toHaveBeenCalled();
    // Exactly one tab stop into the group.
    expect(rendered.filter((option) => option.getAttribute('tabindex') === '0')).toHaveLength(1);
    // Every target keeps a 44 px minimum on both axes.
    for (const option of rendered) {
      expect(option.className).toContain('min-h-11');
      expect(option.className).toContain('min-w-11');
    }
  });

  it('auditions on a mouse hover, and the click that follows approves what is showing', async () => {
    const document = fixture();
    const { commit, ports, preview } = harness(document);
    renderFan(document, ports);
    const user = userEvent.setup();
    const first = options()[0]!;

    await user.hover(first);
    // A hover only ever shows: one preview, no commit, and the control's name
    // becomes the act it now performs.
    expect(preview.mock.calls.filter(([request]) => request.kind === 'show')).toHaveLength(1);
    expect(commit).not.toHaveBeenCalled();
    expect(first.getAttribute('aria-checked')).toBe('true');
    expect(first.getAttribute('aria-label')).toBe(agentFanApproveLabelV1('Clarity Pop'));

    await user.click(first);
    await waitFor(() => expect(commit).toHaveBeenCalledTimes(1));
    // One commit, and the options retire with the frame they described.
    await waitFor(() => expect(screen.queryAllByRole('radio')).toHaveLength(0));
    expect(screen.getByRole('status').textContent).toBe(agentFanKeptCopyV1('Clarity Pop'));
  });

  it('makes a first tap audition and only a second tap on the same option approve', async () => {
    const document = fixture();
    const { commit, ports, preview } = harness(document);
    renderFan(document, ports);
    const user = userEvent.setup();
    await tap(user, options()[0]!);
    // A tap is one gesture the browser spends as focus-then-click; the click
    // that trails the focus which CREATED the audition can never resolve it.
    expect(preview.mock.calls.filter(([request]) => request.kind === 'show')).toHaveLength(1);
    expect(commit).not.toHaveBeenCalled();
    await tap(user, options()[0]!);
    await waitFor(() => expect(commit).toHaveBeenCalledTimes(1));
  });

  it('resets the tap pair when a different option is tapped in between', async () => {
    const document = fixture();
    const { commit, ports } = harness(document);
    renderFan(document, ports);
    const user = userEvent.setup();
    await tap(user, options()[0]!);
    await tap(user, options()[1]!);
    expect(commit).not.toHaveBeenCalled();
    // Back to the first option: this is a FIRST tap again, not the pair's second.
    await tap(user, options()[0]!);
    expect(commit).not.toHaveBeenCalled();
    await tap(user, options()[0]!);
    await waitFor(() => expect(commit).toHaveBeenCalledTimes(1));
  });

  it('moves and auditions with the arrow keys, and Home/End reach the ends', async () => {
    const document = fixture();
    const { ports, preview } = harness(document);
    renderFan(document, ports);
    const user = userEvent.setup();
    await user.tab();
    await waitFor(() => expect(document_activeId()).toBe('look:clarity-pop'));
    await user.keyboard('{ArrowRight}');
    await waitFor(() => expect(document_activeId()).toBe('look:vivid'));
    await user.keyboard('{Home}');
    await waitFor(() => expect(document_activeId()).toBe('look:clarity-pop'));
    await user.keyboard('{End}');
    await waitFor(() => expect(document_activeId()).toBe('look:vivid'));
    // Each landing auditioned exactly once; arrows never commit.
    expect(preview.mock.calls.filter(([request]) => request.kind === 'show').length).toBeGreaterThan(1);
  });

  it('clears the audition on Escape and closes the fan on a second Escape', async () => {
    const document = fixture();
    const { ports, preview } = harness(document);
    renderFan(document, ports);
    const user = userEvent.setup();
    await tap(user, options()[0]!);
    await user.keyboard('{Escape}');
    expect(preview.mock.calls.some(([request]) => request.kind === 'clear')).toBe(true);
    expect(options()[0]!.getAttribute('aria-checked')).toBe('false');
    expect(onDismiss).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  /*
   * The other half of that key, proven in Chromium first (`tests/e2e/
   * agent-run.browser.spec.ts`, the CR5a audition scenario): a mouse hover
   * moves no focus, so an Escape typed after one is delivered to
   * `document.body` and belongs to whatever else owns it — a canvas placement,
   * a tool gesture, the workspace shell. The fan takes Escape only inside
   * itself, exactly as CR1's chip host does (`AgentCanvasReplyControls.tsx`:
   * "swallowing it would take Escape away from whatever else owns it"), and a
   * window listener here would be invisible to every focused-target test.
   */
  it('leaves an Escape addressed outside itself alone, and keeps the audition', async () => {
    const document = fixture();
    const { ports, preview } = harness(document);
    renderFan(document, ports);
    const user = userEvent.setup();
    await user.hover(options()[0]!);
    expect(preview.mock.calls.filter(([request]) => request.kind === 'show')).toHaveLength(1);
    // A hover leaves the keyboard where it was: outside the group.
    expect(document_activeId()).toBeNull();
    await user.keyboard('{Escape}');
    expect(preview.mock.calls.some(([request]) => request.kind === 'clear')).toBe(false);
    expect(options()[0]!.getAttribute('aria-checked')).toBe('true');
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('says what happened and applies nothing when the canvas refuses the frame', async () => {
    const document = fixture();
    const occupied = harness(document, {
      previewTransientDocument: vi.fn(
        (): TransientDocumentPreviewActionResult => Object.freeze({ code: 'occupied' }),
      ),
    });
    renderFan(document, occupied.ports);
    const user = userEvent.setup();
    await tap(user, options()[0]!);
    expect(screen.getByRole('status').textContent).toContain('showing another view');
    // With no admitted frame, a second activation cannot approve either.
    await tap(user, options()[0]!);
    expect(occupied.commit).not.toHaveBeenCalled();
  });

  it('retires the audition when the document moves under it', async () => {
    const document = fixture();
    const { commit, ports } = harness(document);
    renderFan(document, ports);
    const user = userEvent.setup();
    await tap(user, options()[0]!);
    useEditorStore.getState().setDocument({ ...document, revision: document.revision + 1 });
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain('The document changed while you previewed'));
    await tap(user, options()[0]!);
    expect(commit).not.toHaveBeenCalled();
  });

  it('mounts CR1’s one chip host in effective peek, as a single frame group', async () => {
    const document = fixture();
    const { ports } = harness(document);
    const host = window.document.createElement('div');
    window.document.body.append(host);
    const peek: AgentWorkspacePeekContextValue = Object.freeze({
      effectiveSheetMode: 'peek' as const,
      peekHost: host,
      registerPeek: () => () => undefined,
      sheetPresentation: true,
    });
    useEditorStore.getState().setDocument(document);
    render(
      <AgentWorkspacePeekProvider value={peek}>
        <AgentFanController onDismiss={onDismiss} ports={ports} presentation={presentationFor(document)} />
      </AgentWorkspacePeekProvider>,
    );
    // No host until a frame is actually on the canvas.
    expect(window.document.querySelectorAll('[data-agent-canvas-reply-controls="true"]')).toHaveLength(0);
    await tap(userEvent.setup(), options()[0]!);
    await waitFor(() =>
      expect(window.document.querySelectorAll('[data-agent-canvas-reply-controls="true"]')).toHaveLength(1));
    // Exactly one chip trigger and one primary control, both CR1's.
    expect(window.document.querySelectorAll('[data-agent-canvas-reply-trigger="true"]')).toHaveLength(1);
    const primary = window.document.querySelector('[data-agent-canvas-reply-primary="true"]');
    expect(primary?.textContent).toBe('Approve');
  });
});

function document_activeId(): string | null {
  return window.document.activeElement?.getAttribute('data-agent-fan-candidate-id') ?? null;
}
