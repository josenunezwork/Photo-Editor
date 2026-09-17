// @vitest-environment jsdom
/**
 * CR4 Half A — the Instant posture, at the workspace seam.
 *
 * The pure authority model is falsified in
 * `src/lib/automation/agent/trust/agentInstantSession.test.ts`; this file
 * proves the wiring around it: that Ask is what a fresh workspace opens in,
 * that choosing the radio starts nothing, that a refused admission applies zero
 * edits and lands back on Ask, and that an ADMITTED child is the only state in
 * which the Prepare control and the consent checkbox are absent.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument, type Document } from '@/model/Document';
import type { LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import {
  CanvasActionsProvider,
  useCanvasActionsRegistry,
  type CanvasActions,
} from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives/Tooltip';

import { AgentRunWorkspace, canvasReplyMeasurementIsLiveV1 } from './AgentRunWorkspace';
import {
  AgentWorkspacePeekProvider,
  type AgentWorkspacePeekContextValue,
  type AgentWorkspacePeekRegistration,
} from '@/ui/automation/agentRun/workspace/AgentWorkspacePeekContext';
import {
  AGENT_INSTANT_ADMISSION_REFUSAL_DETAIL_COPY,
  AGENT_INSTANT_ADMISSION_REFUSED_COPY,
} from '@/ui/automation/agentRun/workspace/copy';

const linkage = vi.hoisted(() => ({ get: vi.fn() }));
const snapshotCapacity = vi.hoisted(() => ({ assess: vi.fn() }));
/**
 * CR4-restore § 11.25 — the AX21 trigger, replaced by a prop recorder.
 *
 * The trigger renders nothing until stage `requesting`, which jsdom never
 * reaches (`prepareExactPreview` cannot produce a preview here), so the only
 * thing observable at this seam is WHAT the workspace hands it. Its own branch
 * — adopt or mint — is falsified in
 * `run/AgentRunRestorePoint.test.tsx`, and the two together are proven end to
 * end in `tests/e2e/instant-local.agent-run.browser.spec.ts`.
 */
const restorePointTrigger = vi.hoisted(() => ({
  read: null as null | ((runId: string) => unknown),
}));

vi.mock('@/ui/projects/projectDocumentLinkage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/projects/projectDocumentLinkage')>()),
  getProjectDocumentLink: (documentId: string) => linkage.get(documentId),
}));

vi.mock('@/ui/automation/agentRun/run/AgentRunRestorePoint', () => ({
  AgentRunRestorePoint: (props: {
    readonly readAdmittedRestorePoint?: (runId: string) => unknown;
  }) => {
    restorePointTrigger.read = props.readAdmittedRestorePoint ?? null;
    return null;
  },
}));

vi.mock('@/lib/library/projectDocuments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/projectDocuments')>()),
  assessProjectSnapshotCapacity: (...args: readonly unknown[]) =>
    snapshotCapacity.assess(...args),
}));

const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL5HgAAAABJRU5ErkJggg==';
const PNG_BYTES = Uint8Array.from(
  atob(PNG_DATA_URL.slice('data:image/png;base64,'.length)),
  (character) => character.charCodeAt(0),
);

function libraryProject(versionCount: number): LibraryProject {
  return {
    id: 'project-1',
    name: 'Project',
    createdAt: 1,
    updatedAt: 1,
    documents: [
      {
        id: 'ref-1',
        title: 'hero.png',
        width: 32,
        height: 32,
        layerCount: 1,
        thumbnail: null,
        source: { kind: 'snapshot', tileDocumentId: 'tile-head' },
        addedAt: 1,
        versions: Array.from({ length: versionCount }, (_unused, index) => ({
          id: 'version-' + index.toString(),
          tileDocumentId: 'tile-' + index.toString(),
          savedAt: index + 1,
          estimatedBytes: 10,
          revisionAtSave: index,
        })),
      },
    ],
  };
}

function canvasActions(): CanvasActions {
  return {
    renderPrecision: 'uint8',
    snapshotComposite: vi.fn(async () => ({
      blob: new Blob([PNG_BYTES], { type: 'image/png' }),
      dataUrl: PNG_DATA_URL,
      height: 1,
      width: 1,
    })),
    captureLibrarySnapshot: vi.fn(async () => ({
      tileDocumentId: 'tile-new',
      estimatedBytes: 32,
      fidelity: 'editable' as const,
    })),
    captureTransientComparisonCheckpoint: vi.fn(() => 'transient-checkpoint:one'),
    showTransientComparisonCheckpoint: vi.fn(() => true),
    releaseTransientComparisonCheckpoint: vi.fn(),
    // CR4-hold — the second channel every release path clears. The hold's
    // restore calls both, so a stub that omits this one would throw inside a
    // React event handler rather than fail an assertion.
    previewHistorySnapshot: vi.fn(),
    withRevertedDocumentState: vi.fn(
      async (run: (lease: unknown) => Promise<unknown>) => run({}),
    ),
  } as unknown as CanvasActions;
}

function CanvasHarness({
  actions,
  children,
}: {
  readonly actions: CanvasActions;
  readonly children: ReactNode;
}) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => {
    setActions(actions);
    return () => setActions(null);
  }, [actions, setActions]);
  return <>{children}</>;
}

function installDocument(): Document {
  const document = createBlankDocument(32, 32, 'Instant Run');
  useEditorStore.getState().setDocument(document);
  return document;
}

/*
 * OAS M6 — rendered on the DEFAULT pace, deliberately. M4 took the reviewed
 * pace step here because the posture radio's "Ask" opened beside Prepare;
 * under decision 18 Instant IS the default position on this seat, and taking
 * the reviewed step would render the one seat this file is not about.
 */
function renderWorkspace(actions: CanvasActions = canvasActions()) {
  return render(
    <TooltipProvider>
      <CanvasActionsProvider>
        <CanvasHarness actions={actions}>
          <AgentRunWorkspace executionAvailable />
        </CanvasHarness>
      </CanvasActionsProvider>
    </TooltipProvider>,
  );
}

/**
 * CR4-peek — a phone-shaped peek context that records who asks for the strip.
 *
 * `sheetPresentation` is what the narrow sheet publishes, and `review` is the
 * mode it publishes until an owner registers and AppShell commits the
 * transition. The value is built once per probe on purpose: `registerPeek` is
 * a dependency of the registration effects, so a fresh identity per render
 * would re-register on every render.
 */
function peekProbe() {
  const registrations: AgentWorkspacePeekRegistration[] = [];
  const value: AgentWorkspacePeekContextValue = Object.freeze({
    effectiveSheetMode: 'review' as const,
    sheetPresentation: true,
    peekHost: null,
    registerPeek: (registration: AgentWorkspacePeekRegistration) => {
      registrations.push(registration);
      return () => {
        const held = registrations.indexOf(registration);
        if (held >= 0) registrations.splice(held, 1);
      };
    },
  });
  return { registrations, value };
}

function renderPhoneWorkspace(
  probe: ReturnType<typeof peekProbe>,
  actions: CanvasActions = canvasActions(),
) {
  return render(
    <TooltipProvider>
      <CanvasActionsProvider>
        <CanvasHarness actions={actions}>
          <AgentWorkspacePeekProvider value={probe.value}>
            <AgentRunWorkspace executionAvailable />
          </AgentWorkspacePeekProvider>
        </CanvasHarness>
      </CanvasActionsProvider>
    </TooltipProvider>,
  );
}

/*
 * OAS M6 (root's decision 18) — the apply-edits radio, its Run Instantly
 * button and its exit button are gone. Instant is what the ONE pace's
 * "Don't stop" position means on the proven keyless seat: the intake wrapper
 * says so (`data-agent-intake-entry="instant-run"`), Make It begins admission,
 * the wrapper carries `data-agent-instant-window="live"` for exactly as long
 * as the grant does, and moving the pace to "Review each edit" is the exit.
 * Every case below keeps its intent and reads those seams instead.
 */
const INSTANT_ENTRY = '[data-agent-intake-entry="instant-run"]';
const INSTANT_WINDOW_LIVE = '[data-agent-instant-window="live"]';

function paceRadio(pace: 'dont-stop' | 'plan' | 'review'): HTMLInputElement {
  const radio = document.querySelector<HTMLInputElement>(`[data-agent-run-pace="${pace}"]`);
  expect(radio, `the pace radio for ${pace} did not render`).not.toBeNull();
  return radio!;
}
const makeIt = () => screen.getByTestId<HTMLButtonElement>('agent-run-make-it');
const instantWindowLive = () => document.querySelector(INSTANT_WINDOW_LIVE) !== null;

/**
 * Render, then wait for the seat to be PROVEN keyless before reading Instant.
 *
 * The provider probe answers asynchronously, and `resolveAgentRunSourceV1`
 * reads an unfinished probe as "not ready" — so the first paint of a build that
 * offers a provider source carries a provisional `local-planner` that may flip
 * to `gemini` a moment later. The Instant entry is deliberately absent for
 * exactly those frames (the route is `model` until the probe answers), so every
 * assertion about it waits on the entry's own arrival, which is the settled
 * seat's signal. The "withholds Instant entirely while the provider probe is
 * unanswered" test below pins the other side of the fork.
 */
async function renderSettledKeylessWorkspace(
  actions: CanvasActions = canvasActions(),
) {
  const rendered = renderWorkspace(actions);
  await waitFor(() => expect(document.querySelector(INSTANT_ENTRY)).not.toBeNull());
  return rendered;
}

/** Puts a Library-tracked, snapshot-backed ref behind the live document. */
function trackDocumentInLibrary(
  versionCount: number,
  push: (
    ...args: readonly unknown[]
  ) => Promise<
    | { status: 'changed'; project: LibraryProject }
    | { status: 'refused'; reason: 'version-slots-full' | 'ref-not-snapshot' }
    | { status: 'unchanged' }
  >,
) {
  linkage.get.mockImplementation((documentId: string) => ({
    documentId,
    projectId: 'project-1',
    refId: 'ref-1',
  }));
  useLibraryStore.setState({
    projects: [libraryProject(versionCount)],
    pushDocumentVersionIfCapacity: push,
  } as never);
}

beforeEach(() => {
  linkage.get.mockReset();
  linkage.get.mockReturnValue(undefined);
  snapshotCapacity.assess.mockReset();
  snapshotCapacity.assess.mockResolvedValue({
    decision: 'save-requested',
    aggregateBytes: 0,
    requested: { estimatedBytes: 32, canSave: true },
    flattenedAlternative: null,
  });
  useLibraryStore.setState({ projects: [] } as never);
  restorePointTrigger.read = null;
  installDocument();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('AgentRunWorkspace — the Instant entry of the one pace', () => {
  it('opens on "Don’t stop", where Make It is Instant, with no restore point in sight', async () => {
    const push = vi.fn();
    trackDocumentInLibrary(0, push);
    await renderSettledKeylessWorkspace();
    // One tempo control, three positions, the default first.
    expect(paceRadio('dont-stop').checked).toBe(true);
    expect(paceRadio('plan').checked).toBe(false);
    expect(paceRadio('review').checked).toBe(false);
    expect(screen.queryByTestId('agent-instant-posture')).toBeNull();
    expect(screen.queryByTestId('agent-run-plan-mode-toggle')).toBeNull();
    // The seat reads Make It, and opening the workspace bought nothing: no
    // restore point was written and no window is live.
    expect(makeIt().textContent).toContain('Make It');
    expect(push).not.toHaveBeenCalled();
    expect(instantWindowLive()).toBe(false);
    // The reviewed tempo is one pace step away, verbatim.
    fireEvent.click(paceRadio('review'));
    expect(screen.getByRole('button', { name: 'Prepare Exact Preview' })).toBeTruthy();
    expect(screen.queryByTestId('agent-run-make-it')).toBeNull();
  });

  it('has no live window until one has actually been admitted', () => {
    renderWorkspace();
    expect(instantWindowLive()).toBe(false);
  });

  it('withholds Instant entirely while the provider probe is unanswered', async () => {
    trackDocumentInLibrary(0, vi.fn());
    renderWorkspace();
    /*
      First paint. The probe is a dynamic import plus a request, so it cannot
      have answered inside `render`, and `resolveAgentRunSourceV1` is therefore
      resolving `auto` to local-planner PROVISIONALLY. A control offered on that
      frame and withdrawn on the next is a keyless posture flashed into what is
      about to be a provider intake — 245 px of it at the phone width, enough to
      push the goal under the fold and leave the workspace's own
      focus-then-scrollIntoView holding a scrolled first screen.
    */
    expect(document.querySelector(INSTANT_ENTRY)).toBeNull();
    // And it does arrive — once the seat is settled, which is the only moment
    // at which this build is provably keyless.
    await waitFor(() => expect(document.querySelector(INSTANT_ENTRY)).not.toBeNull());
  });

  it('blocks Make It for a document with nowhere to save a restore point, and says why', async () => {
    await renderSettledKeylessWorkspace();
    const goalInput = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Agent Run goal' });
    fireEvent.change(goalInput, { target: { value: 'brighten the sky' } });
    expect(makeIt().disabled).toBe(true);
    // The restore-point requirement IS the one blocker line under this pace.
    expect(
      screen.getByText(AGENT_INSTANT_ADMISSION_REFUSAL_DETAIL_COPY['document-not-in-library']),
    ).toBeTruthy();
  });

  it('the default position grants nothing: no window, no version, until Make It is pressed', async () => {
    const push = vi.fn();
    trackDocumentInLibrary(0, push);
    await renderSettledKeylessWorkspace();
    const goalInput = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Agent Run goal' });
    fireEvent.change(goalInput, { target: { value: 'brighten the sky' } });
    await waitFor(() => expect(makeIt().disabled).toBe(false));
    // The gesture is there; nothing has started.
    expect(push).not.toHaveBeenCalled();
    expect(instantWindowLive()).toBe(false);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('cannot be run before a goal exists', async () => {
    trackDocumentInLibrary(0, vi.fn());
    await renderSettledKeylessWorkspace();
    expect(makeIt().disabled).toBe(true);
  });

  it('an admitted window hides Prepare, shows the exit, and writes exactly one version', async () => {
    const user = userEvent.setup();
    const push = vi.fn(async () => ({
      status: 'changed' as const,
      project: libraryProject(1),
    }));
    trackDocumentInLibrary(0, push);
    await renderSettledKeylessWorkspace();
    const goalInput = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Agent Run goal' });
    goalInput.focus();
    await user.paste('brighten the sky');
    expect(goalInput.value).toBe('brighten the sky');
    const run = makeIt();
    await waitFor(() => expect(run.disabled).toBe(false));
    await user.click(run);

    await waitFor(() => expect(instantWindowLive()).toBe(true));
    // No reviewed control belongs to this seat, and the consent checkbox is
    // gone with it — for this admitted child only.
    expect(screen.queryByRole('button', { name: 'Prepare Exact Preview' })).toBeNull();
    expect(screen.queryByTestId('agent-run-interactive-s-consent')).toBeNull();
    // The pace still reads "Don't stop" for as long as the window is live; the
    // seat that admitted it is inert until the window ends.
    expect(paceRadio('dont-stop').checked).toBe(true);
    expect(makeIt().disabled).toBe(true);
    // Exactly one capacity-safe write; never the ordinary evicting push.
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('a refused restore applies zero edits, states the fixed sentence, and lands on "Review each edit"', async () => {
    const user = userEvent.setup();
    const push = vi.fn(async () => ({
      status: 'refused' as const,
      reason: 'version-slots-full' as const,
    }));
    trackDocumentInLibrary(0, push);
    const revisionBefore = useEditorStore.getState().document?.revision;
    await renderSettledKeylessWorkspace();
    const goalInput = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Agent Run goal' });
    goalInput.focus();
    await user.paste('brighten the sky');
    expect(goalInput.value).toBe('brighten the sky');
    const run = makeIt();
    await waitFor(() => expect(run.disabled).toBe(false));
    await user.click(run);

    const notice = await screen.findByTestId('agent-instant-admission-refused');
    expect(notice.textContent).toContain(AGENT_INSTANT_ADMISSION_REFUSED_COPY);
    expect(notice.textContent).toContain(
      AGENT_INSTANT_ADMISSION_REFUSAL_DETAIL_COPY['version-slots-full'],
    );
    expect(paceRadio('review').checked).toBe(true);
    expect(instantWindowLive()).toBe(false);
    // Zero edits, and the ordinary control is back in charge.
    expect(useEditorStore.getState().document?.revision).toBe(revisionBefore);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Prepare Exact Preview' })).toBeTruthy();
  });

  /*
    CR4-mount (north-star § 11.21) — the one chip host renders for a live
    run-history group, and a window that has applied nothing is not one.

    The positive half of that rule needs a witnessed, marked commit, which only
    a full local run produces; it is proven at the presentation level in
    `proposal/AgentCanvasReplyControls.test.tsx` and at the rule level in
    `src/ui/canvas/transientDocumentPreviewWiring.contract.test.ts`. This is the
    negative half, where the whole workspace is standing: an admitted window
    with zero edits shows no chip, because there is nothing to keep, compare, or
    rewind, and a chip promising "hold to compare" over a document nothing has
    changed would be a control with nothing behind it.
  */
  it('an admitted window with no witnessed edits shows no chip host at all', async () => {
    const user = userEvent.setup();
    trackDocumentInLibrary(
      0,
      vi.fn(async () => ({ status: 'changed' as const, project: libraryProject(1) })),
    );
    const { container } = await renderSettledKeylessWorkspace();
    const goalInput = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Agent Run goal' });
    goalInput.focus();
    await user.paste('brighten the sky');
    expect(goalInput.value).toBe('brighten the sky');
    const run = makeIt();
    await waitFor(() => expect(run.disabled).toBe(false));
    await user.click(run);

    // The window really is admitted — the wrapper's attribute is the state's own witness.
    await waitFor(() => expect(instantWindowLive()).toBe(true));
    expect(container.querySelector('[data-agent-canvas-reply-controls]')).toBeNull();
    expect(document.querySelector('[data-agent-canvas-reply-trigger]')).toBeNull();
    expect(screen.queryByRole('button', { name: /Agent run history:/ })).toBeNull();
  });

  /*
    CR4-peek (north-star § 11.22) — the same boundary, one layer down.

    The run-history seat now asks for the phone strip, and it asks through
    exactly the rule that decides whether the seat exists at all. So the state
    that renders no chip must also register no owner: a window that has applied
    nothing would otherwise collapse the review column to `inert` and put a
    `Keep` over a document it has not changed.

    The positive half needs a witnessed, marked commit, which only a full local
    run produces (cr4-mount's e2e repair is the record of that). It is proven as
    a rule in `src/ui/canvas/transientDocumentPreviewWiring.contract.test.ts`, at
    the Shell seam in `workspace/AgentWorkspaceShell.test.tsx`, and end to end in
    `tests/e2e/instant-local.agent-run.browser.spec.ts`.
  */
  it('an admitted window with no witnessed edits asks for no peek strip', async () => {
    const user = userEvent.setup();
    const probe = peekProbe();
    trackDocumentInLibrary(
      0,
      vi.fn(async () => ({ status: 'changed' as const, project: libraryProject(1) })),
    );
    renderPhoneWorkspace(probe);
    await waitFor(() => expect(document.querySelector(INSTANT_ENTRY)).not.toBeNull());
    const goalInput = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Agent Run goal' });
    goalInput.focus();
    await user.paste('brighten the sky');
    expect(goalInput.value).toBe('brighten the sky');
    const run = makeIt();
    await waitFor(() => expect(run.disabled).toBe(false));
    await user.click(run);

    await waitFor(() => expect(instantWindowLive()).toBe(true));
    expect(
      probe.registrations.filter((registration) => registration.kind === 'run-history'),
    ).toHaveLength(0);
  });

  it('moving the pace to "Review each edit" is the exit: it revokes the window and restores the ordinary control', async () => {
    const user = userEvent.setup();
    trackDocumentInLibrary(
      0,
      vi.fn(async () => ({ status: 'changed' as const, project: libraryProject(1) })),
    );
    await renderSettledKeylessWorkspace();
    const goalInput = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Agent Run goal' });
    goalInput.focus();
    await user.paste('brighten the sky');
    expect(goalInput.value).toBe('brighten the sky');
    const run = makeIt();
    await waitFor(() => expect(run.disabled).toBe(false));
    await user.click(run);
    await waitFor(() => expect(instantWindowLive()).toBe(true));
    await user.click(paceRadio('review'));

    await waitFor(() => expect(instantWindowLive()).toBe(false));
    expect(paceRadio('review').checked).toBe(true);
    expect(screen.getByRole('button', { name: 'Prepare Exact Preview' })).toBeTruthy();
  });

  /*
    CR4-restore (north-star § 11.25) — the admission proof, threaded.

    ADR 0070 decision 3 says an admitted window saves EXACTLY ONE editable
    Library version. Measured before this lane, an Instant run wrote two: the
    awaited admission's and AX21's ordinary per-run-id trigger's, spending two
    of the five capacity slots. The fix is a proof, not a suppression — the
    workspace publishes the version the admission already wrote, and the trigger
    records that one instead of writing another.

    The claim is by run id and it is taken ONCE, because the trigger asks at
    stage `requesting`: after `run()` mints the run id, and before the first
    proposal latches `instantChildRunIdRef`, so neither existing binding can
    answer the question at the moment it is asked.
  */
  it('publishes the admission’s one version to the first run that asks, and to no other', async () => {
    const user = userEvent.setup();
    trackDocumentInLibrary(
      0,
      vi.fn(async () => ({ status: 'changed' as const, project: libraryProject(1) })),
    );
    await renderSettledKeylessWorkspace();
    // Nothing admitted yet: there is no proof to hand anyone.
    expect(restorePointTrigger.read?.('run-1') ?? null).toBeNull();

    const goalInput = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Agent Run goal' });
    goalInput.focus();
    await user.paste('brighten the sky');
    expect(goalInput.value).toBe('brighten the sky');
    const run = makeIt();
    await waitFor(() => expect(run.disabled).toBe(false));
    await user.click(run);
    await waitFor(() => expect(instantWindowLive()).toBe(true));

    const read = restorePointTrigger.read;
    expect(typeof read).toBe('function');
    // Exactly what the capacity-safe write produced, for the ref the document
    // is tracked by — never a fabricated or re-derived pointer.
    const adopted = read?.('run-1');
    expect(adopted).toMatchObject({
      fidelity: 'editable',
      projectId: 'project-1',
      refId: 'ref-1',
      tileDocumentId: 'tile-new',
    });
    // Claimed once. A different run id gets nothing and mints its own version,
    // which is AX21's shipped behaviour and stays reachable.
    expect(read?.('run-2') ?? null).toBeNull();
    expect(read?.('run-1')).toBe(adopted);
  });

  /*
    CR4-hold (north-star § 11.26) — Half B's Backslash hold, wired.

    Half B shipped the binding and its release resolver; the RENAME lane then
    measured that the workspace supplied neither the gate nor either handler
    and bound `onKeyUp` nowhere, so the keystroke resolved to nothing on every
    seat. These three cases are that missing seam.

    They assert `defaultPrevented` as well as the canvas call on purpose. The
    audition ALSO refuses when no grant is standing, so a case that watched
    only the canvas would stay green with the gate wedged open and would prove
    nothing about the gate. `fireEvent` returns `false` for an event whose
    default was prevented, and this surface prevents default only for a
    keystroke that actually RESOLVED — which makes the return value the gate's
    own observable.
  */
  const BACKSLASH = Object.freeze({ code: 'Backslash', key: '\\' });

  /** Canvas actions whose two comparison channels are individually countable. */
  function holdProbe() {
    const show = vi.fn(() => true);
    const preview = vi.fn();
    return {
      actions: {
        ...canvasActions(),
        previewHistorySnapshot: preview,
        showTransientComparisonCheckpoint: show,
      } as unknown as CanvasActions,
      preview,
      show,
    };
  }

  /** Types a goal and presses Make It under "Don't stop" — the admitted-window state. */
  async function admitInstantWindow(
    user: ReturnType<typeof userEvent.setup>,
  ): Promise<void> {
    const goalInput = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Agent Run goal' });
    goalInput.focus();
    await user.paste('brighten the sky');
    expect(goalInput.value).toBe('brighten the sky');
    const run = makeIt();
    await waitFor(() => expect(run.disabled).toBe(false));
    await user.click(run);
    await waitFor(() => expect(instantWindowLive()).toBe(true));
  }

  it('leaves Backslash alone while no window has been admitted', async () => {
    const probe = holdProbe();
    trackDocumentInLibrary(
      0,
      vi.fn(async () => ({ status: 'changed' as const, project: libraryProject(1) })),
    );
    await renderSettledKeylessWorkspace(probe.actions);

    // A real control inside the surface boundary — not an input, which the
    // target rule refuses first — so the keystroke is refused by the gate.
    const inside = screen.getByLabelText('Goal starters and recent goals');
    expect(fireEvent.keyDown(inside, BACKSLASH)).toBe(true);
    expect(fireEvent.keyUp(inside, BACKSLASH)).toBe(false);
    // The release half is deliberately almost ungated — it may claim the
    // keystroke — but with nothing held there is nothing to restore.
    expect(probe.show).not.toHaveBeenCalled();
    expect(probe.preview).not.toHaveBeenCalled();
  });

  it('shows this window’s before-source while Backslash is held, and restores on release', async () => {
    const user = userEvent.setup();
    const probe = holdProbe();
    trackDocumentInLibrary(
      0,
      vi.fn(async () => ({ status: 'changed' as const, project: libraryProject(1) })),
    );
    await renderSettledKeylessWorkspace(probe.actions);
    await admitInstantWindow(user);
    probe.show.mockClear();

    const inside = screen.getByLabelText('Goal starters and recent goals');
    expect(fireEvent.keyDown(inside, BACKSLASH)).toBe(false);
    // Exactly the handle the admission captured — the same before-source the
    // chip's press-and-hold shows, through the same port.
    expect(probe.show.mock.calls).toEqual([['transient-checkpoint:one']]);

    probe.show.mockClear();
    expect(fireEvent.keyUp(inside, BACKSLASH)).toBe(false);
    expect(probe.show.mock.calls).toEqual([[null]]);
    // A hold displays, and does nothing else: nothing was applied, kept, or
    // undone by pressing and releasing it.
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(instantWindowLive()).toBe(true);
  });

  it('restores exactly once when the window loses focus mid-hold', async () => {
    const user = userEvent.setup();
    const probe = holdProbe();
    trackDocumentInLibrary(
      0,
      vi.fn(async () => ({ status: 'changed' as const, project: libraryProject(1) })),
    );
    await renderSettledKeylessWorkspace(probe.actions);
    await admitInstantWindow(user);
    probe.show.mockClear();

    const inside = screen.getByLabelText('Goal starters and recent goals');
    fireEvent.keyDown(inside, BACKSLASH);
    probe.show.mockClear();

    // A keyup that never arrives is the normal case when focus leaves the
    // window mid-press; the restore has to happen anyway, or the saved point
    // stays on the canvas being read as the current document.
    fireEvent.blur(window);
    expect(probe.show.mock.calls).toEqual([[null]]);

    // And the keyup that eventually arrives ends nothing a second time. It
    // still claims the keystroke — the release resolver is deliberately almost
    // ungated — but the hold it would end is already over.
    probe.show.mockClear();
    expect(fireEvent.keyUp(inside, BACKSLASH)).toBe(false);
    expect(probe.show).not.toHaveBeenCalled();
  });

  it('withdraws the admission proof with the window the exit revoked', async () => {
    const user = userEvent.setup();
    trackDocumentInLibrary(
      0,
      vi.fn(async () => ({ status: 'changed' as const, project: libraryProject(1) })),
    );
    await renderSettledKeylessWorkspace();
    const goalInput = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Agent Run goal' });
    goalInput.focus();
    await user.paste('brighten the sky');
    expect(goalInput.value).toBe('brighten the sky');
    const run = makeIt();
    await waitFor(() => expect(run.disabled).toBe(false));
    await user.click(run);
    await waitFor(() => expect(instantWindowLive()).toBe(true));
    await user.click(paceRadio('review'));
    await waitFor(() => expect(instantWindowLive()).toBe(false));

    // A revoked window's version is still a legitimate saved version; it is
    // simply no longer a proof, so the next run mints its own restore point.
    expect(restorePointTrigger.read?.('run-3') ?? null).toBeNull();
  });
});

/*
  ══ CR8-evidence: a reading may not outlive its occupant ═══════════════════

  The canvas-reply capture publishes only if three things still hold, and the
  orchestrator's audit found the third — that the LIVE lease is still the one
  the capture was taken for — surviving every mutation, because the two
  reachable ways a frame is replaced also bump the measurement generation.

  The conjunct is not redundant. The admission effect installs a new offer's
  lease synchronously and touches no generation; the bump happens later, when
  that offer's own frame is presented. Between the two, an in-flight capture
  for the previous owner resolves against a lease that is no longer its own,
  and without this term it would publish a reading of one proposal's pixels
  beside another proposal's photograph.

  It is pinned as the predicate rather than through the component precisely
  because no component-level path can discriminate it today — which is what
  made it an equivalent mutant, and what makes the equivalence a property of
  the current call graph rather than of the rule.
*/
describe('the canvas-reply capture fence', () => {
  const live = {
    capturedGeneration: 4,
    currentGeneration: 4,
    leaseOwnerToken: 'owner-a',
    measuredOwnerToken: 'owner-a',
    mounted: true,
  };

  it('publishes for the mounted, current, still-leased capture', () => {
    expect(canvasReplyMeasurementIsLiveV1(live)).toBe(true);
  });

  it('discards a capture whose lease was replaced by a DIFFERENT owner', () => {
    // Same generation, same mount: only the occupant changed.
    expect(canvasReplyMeasurementIsLiveV1({ ...live, leaseOwnerToken: 'owner-b' }))
      .toBe(false);
  });

  it('discards a capture with no live lease at all', () => {
    expect(canvasReplyMeasurementIsLiveV1({ ...live, leaseOwnerToken: null }))
      .toBe(false);
  });

  it('discards a superseded capture and an unmounted one', () => {
    expect(canvasReplyMeasurementIsLiveV1({ ...live, currentGeneration: 5 })).toBe(false);
    expect(canvasReplyMeasurementIsLiveV1({ ...live, mounted: false })).toBe(false);
  });
});
