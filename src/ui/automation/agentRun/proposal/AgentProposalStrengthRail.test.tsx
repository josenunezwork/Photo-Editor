// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CanvasActionsProvider,
  useCanvasActionsRegistry,
  type CanvasActions,
} from '@/ui/canvas/CanvasActionsContext';
import type { ProposalPreviewableRequestV1 } from '@/lib/automation/agent/review/agentProposalPreviewDocument';
import type { AgentPlanStepV1 } from '@/lib/automation/agent/agentRunProtocol';
import type { AgentRunPlanStateV1 } from '@/lib/automation/agent/run/agentRunPlan';
import type {
  CanvasEdgeOverlayGeometryV1,
  CanvasEdgeOverlayRegistrationRequestV1,
} from '@/ui/canvas/agent/agentCanvasEdgeOverlayGeometry';
import type { DisplayedTransientFrameV1 } from '@/ui/canvas/agent/agentDisplayedTransientFrameInspection';
import { scheduleAgentRunStrengthCancelFocus } from '@/ui/automation/agentRun/run/scheduleAgentRunStrengthCancelFocus';
import { useFocusHandoffs } from '@/ui/automation/agentRun/workspace/focusHandoff';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import {
  AGENT_PROPOSAL_STRENGTH_AUTHORITY_PENDING_COPY,
  AGENT_PROPOSAL_STRENGTH_FRAME_GROUP_LABEL_COPY,
  AGENT_PROPOSAL_STRENGTH_REGION_COPY,
  AGENT_PROPOSAL_STRENGTH_SLIDER_LABEL_COPY,
  AGENT_PROPOSAL_STRENGTH_STALE_FRAME_COPY,
} from '@/ui/automation/agentRun/workspace/copy';

import {
  AgentProposalStrengthRail,
  __resetAgentProposalStrengthTabFuseForTests,
  type AgentProposalStrengthPresentationV1,
} from './AgentProposalStrengthRail';
import type {
  AgentProposalStrengthBindingV1,
  AgentProposalStrengthHandoffV1,
} from './agentProposalStrengthSession';

const GEOMETRY: CanvasEdgeOverlayGeometryV1 = Object.freeze({
  documentRect: Object.freeze({ left: 100, top: 40, right: 900, bottom: 860 }),
  canvasSize: Object.freeze({ width: 1_200, height: 900 }),
  zoom: 1,
  bottomInsetPx: 0,
});

/**
 * The same canvas box with a much shorter visible document: 40 + 16 to
 * 230 - 16 is 158 px of usable rail, one step under § 4's 160 px floor. This
 * is the shape a phone actually produces for a fit-to-window landscape sample.
 */
const SHORT_GEOMETRY: CanvasEdgeOverlayGeometryV1 = Object.freeze({
  documentRect: Object.freeze({ left: 100, top: 40, right: 900, bottom: 230 }),
  canvasSize: Object.freeze({ width: 1_200, height: 900 }),
  zoom: 1,
  bottomInsetPx: 0,
});

function editorDocument(): Document {
  const layer = createRasterLayer({ id: 'layer-1', name: 'Layer', width: 64, height: 64 });
  return createDocument({
    id: 'doc-1',
    name: 'Document',
    width: 64,
    height: 64,
    layers: [layer],
    activeLayerId: layer.id,
  });
}

const STEP = Object.freeze({ tool: 'gimpshop.set_layer_properties' }) as unknown as AgentPlanStepV1;
/**
 * A real approved plan transition: the release token validates the exact step
 * object at the exact pre-evaluation cursor, so these fixtures carry `steps`,
 * `runId` and `documentId` rather than a shape that merely looks plausible.
 */
const PLAN_BEFORE = Object.freeze({
  status: 'approved',
  steps: Object.freeze([STEP]),
  cursor: 0,
  runId: 'run-1',
  documentId: 'doc-1',
}) as unknown as AgentRunPlanStateV1;
const PLAN_AFTER = Object.freeze({
  status: 'completed',
  steps: Object.freeze([STEP]),
  cursor: 1,
  runId: 'run-1',
  documentId: 'doc-1',
}) as unknown as AgentRunPlanStateV1;

function previewRequest(document: Document): ProposalPreviewableRequestV1 {
  return Object.freeze({
    family: 'set-layer-properties' as const,
    layerBinding: Object.freeze({
      documentId: document.id,
      revision: document.revision,
      handle: 'layer-1',
    }),
    proposal: Object.freeze({ layer: 'layer-1', opacityBps: 5_000 }),
  });
}

interface Harness {
  readonly binding: AgentProposalStrengthBindingV1;
  readonly frames: DisplayedTransientFrameV1[];
  readonly released: AgentProposalStrengthHandoffV1[];
  readonly approvedProposed: { count: number };
  readonly published: (AgentProposalStrengthPresentationV1 | null)[];
}

function harness(
  overrides: Partial<AgentProposalStrengthBindingV1> = {},
): Harness {
  const document = editorDocument();
  const frames: DisplayedTransientFrameV1[] = [];
  const released: AgentProposalStrengthHandoffV1[] = [];
  const approvedProposed = { count: 0 };
  let leases = 0;
  const binding: AgentProposalStrengthBindingV1 = Object.freeze({
    review: Object.freeze({}),
    runSource: 'local-planner',
    runId: 'run-1',
    actionId: 'action-1',
    document,
    generation: 1,
    operationClass: 'layer-properties' as const,
    ownerToken: 'canvas-reply:run-1:action-1:doc-1:0',
    previewRequest: previewRequest(document),
    proposedAnnouncement: 'Showing Change Layer Properties on Layer on the canvas.',
    plan: Object.freeze({
      planBefore: PLAN_BEFORE,
      planAfter: PLAN_AFTER,
      step: STEP,
      cursorBefore: 0,
      cursorAfter: 1,
    }),
    planSeat: null,
    planFold: null,
    showStrengthFrame: async (ownerToken: string) => {
      leases += 1;
      const frame: DisplayedTransientFrameV1 = Object.freeze({
        lease: Object.freeze({}),
        ownerToken,
        leaseToken: `lease-${String(leases)}`,
        frameSequence: leases,
        documentId: document.id,
        sourceRevision: document.revision,
        transientRenderRevision: -2 - leases,
      });
      frames.push(frame);
      return frame;
    },
    releaseStrength: (handoff: AgentProposalStrengthHandoffV1) => { released.push(handoff); },
    approveProposedStrength: () => { approvedProposed.count += 1; },
    ...overrides,
  });
  return { binding, frames, released, approvedProposed, published: [] };
}

function canvasActions(
  published: { geometry: ((next: CanvasEdgeOverlayGeometryV1 | null) => void) | null },
  geometry: CanvasEdgeOverlayGeometryV1 = GEOMETRY,
): CanvasActions {
  const host = window.document.createElement('div');
  host.setAttribute('data-canvas-edge-overlay-host', 'true');
  window.document.body.append(host);
  let occupied = false;
  return {
    registerCanvasEdgeOverlay: (request: CanvasEdgeOverlayRegistrationRequestV1) => {
      if (occupied) return Object.freeze({ code: 'occupied' as const });
      occupied = true;
      published.geometry = request.onGeometry;
      request.onGeometry(geometry);
      return Object.freeze({
        code: 'registered' as const,
        lease: Object.freeze({}),
        host,
        release: () => { occupied = false; },
      });
    },
  } as unknown as CanvasActions;
}

function Harnessed({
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

function renderRail(subject: Harness) {
  const published = { geometry: null as ((next: CanvasEdgeOverlayGeometryV1 | null) => void) | null };
  const actions = canvasActions(published);
  render(
    <CanvasActionsProvider>
      <Harnessed actions={actions}>
        <AgentProposalStrengthRail
          binding={subject.binding}
          onPublish={(presentation) => { subject.published.push(presentation); }}
        />
      </Harnessed>
    </CanvasActionsProvider>,
  );
  return published;
}

async function findThumb(): Promise<HTMLElement> {
  return screen.findByRole('slider', { name: AGENT_PROPOSAL_STRENGTH_SLIDER_LABEL_COPY });
}

function lane(): HTMLElement {
  const thumb = screen.getByRole('slider', { name: AGENT_PROPOSAL_STRENGTH_SLIDER_LABEL_COPY });
  const element = thumb.parentElement;
  if (!element) throw new Error('expected the rail lane');
  return element;
}

/**
 * jsdom reports every rect as zero, so the lane's own measurement would make
 * every pointer position identical. Pin it to the band the geometry describes:
 * 40 + 16 = 56 to 860 − 16 = 844.
 */
function stubLaneRect(): void {
  Object.defineProperty(lane(), 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ top: 56, bottom: 844, left: 878, right: 922, width: 44, height: 788, x: 878, y: 56, toJSON: () => ({}) }),
  });
}

beforeEach(() => {
  __resetAgentProposalStrengthTabFuseForTests();
  window.localStorage.clear();
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => true);
});

afterEach(() => {
  cleanup();
  window.document.body.innerHTML = '';
});

describe('the strength rail mounts through the canvas-edge overlay host', () => {
  it('renders one slider with normalized value text and the proposed starting position', async () => {
    const subject = harness();
    renderRail(subject);
    const thumb = await findThumb();

    expect(screen.getByRole('region', { name: AGENT_PROPOSAL_STRENGTH_REGION_COPY })).toBeTruthy();
    await waitFor(() => expect(subject.frames).toHaveLength(1));
    expect(thumb.getAttribute('aria-valuemin')).toBe('0');
    expect(thumb.getAttribute('aria-valuemax')).toBe('2');
    await waitFor(() => expect(thumb.getAttribute('aria-valuenow')).toBe('1'));
    expect(thumb.getAttribute('aria-valuetext')).toMatch(/^100% strength\./);
    // Every readout sentence says the opposite of "applied".
    expect(thumb.getAttribute('aria-valuetext')).toMatch(/Not applied\.$/);
    expect(screen.getAllByRole('slider')).toHaveLength(1);
  });

  it('publishes exactly one frame group and a value-carrying primary label', async () => {
    const subject = harness();
    renderRail(subject);
    await findThumb();
    await waitFor(() => {
      const latest = subject.published[subject.published.length - 1];
      expect(latest?.primaryLabel).toBe('Apply 100%');
    });
    const latest = subject.published[subject.published.length - 1];
    expect(latest?.frameGroup.label).toBe(AGENT_PROPOSAL_STRENGTH_FRAME_GROUP_LABEL_COPY);
    expect(latest?.frameGroup.frames.map((frame: { id: string }) => frame.id)).toEqual([
      'strength-neutral',
      'strength-proposed',
      'strength-current',
    ]);
  });

  /**
   * The dev build wraps the app in `React.StrictMode` (`src/main.tsx:53`), so
   * every effect runs setup → cleanup → setup on the first mount. A one-way
   * `useRef(true)` mounted latch is silently fatal there: the first cleanup
   * clears it, the second mount never restores it, and from then on every async
   * continuation the rail owns — the source fingerprint, the derive/display
   * pump, the settle — returns early. The rail then paints NOTHING, and says
   * nothing about why, because an idle session cannot carry an unavailable
   * reason. `AutomationBridge.test.tsx:164` pins the same discipline for the
   * command registry; this is the rail's.
   */
  it('survives the StrictMode setup → cleanup → setup remount the dev build performs', async () => {
    const subject = harness();
    const published = { geometry: null as ((next: CanvasEdgeOverlayGeometryV1 | null) => void) | null };
    const actions = canvasActions(published);
    render(
      <StrictMode>
        <CanvasActionsProvider>
          <Harnessed actions={actions}>
            <AgentProposalStrengthRail
              binding={subject.binding}
              onPublish={(presentation) => { subject.published.push(presentation); }}
            />
          </Harnessed>
        </CanvasActionsProvider>
      </StrictMode>,
    );

    const thumb = await findThumb();
    await waitFor(() => expect(thumb.getAttribute('aria-valuenow')).toBe('1'));
    await waitFor(() => expect(subject.frames.length).toBeGreaterThanOrEqual(1));
  });

  /**
   * A withdrawal has to reach the peek strip as well as the canvas.
   *
   * The strip's primary is a caller-supplied slot: publishing `Apply <N>%`
   * into it claims this rail IS the strength control. When the band is under
   * the 160 px floor there is no handle to aim at, so the claim would relabel
   * cr1's `Approve` on a phone that shows nothing. The order here is the order
   * a phone produces: the short geometry arrives at registration, BEFORE the
   * source fingerprint resolves and opens the session — which is exactly why
   * the band's own `unavailable` marking cannot be relied on (it is a no-op on
   * a session that does not exist yet).
   */
  it('withdraws from the peek strip too when the band is under 160 px', async () => {
    const subject = harness();
    const published = { geometry: null as ((next: CanvasEdgeOverlayGeometryV1 | null) => void) | null };
    const actions = canvasActions(published, SHORT_GEOMETRY);
    render(
      <CanvasActionsProvider>
        <Harnessed actions={actions}>
          <AgentProposalStrengthRail
            binding={subject.binding}
            onPublish={(presentation) => { subject.published.push(presentation); }}
          />
        </Harnessed>
      </CanvasActionsProvider>,
    );

    await waitFor(() =>
      expect(window.document.querySelector('[data-agent-proposal-strength-notice="true"]')).toBeTruthy());
    expect(screen.queryByRole('slider')).toBeNull();
    // Long enough for the fingerprint to resolve and open the session, which
    // is the moment the old gate published into the strip anyway.
    await new Promise((resolve) => { setTimeout(resolve, 30); });
    expect(subject.published.filter((presentation) => presentation !== null)).toEqual([]);
  });

  it('withdraws to the fixed fallback when the host is already occupied', async () => {
    const subject = harness();
    const published = { geometry: null as ((next: CanvasEdgeOverlayGeometryV1 | null) => void) | null };
    const actions = canvasActions(published);
    // Take the host first: a second registration refuses, it never replaces.
    (actions.registerCanvasEdgeOverlay as CanvasActions['registerCanvasEdgeOverlay'])({
      owner: Object.freeze({}),
      onGeometry: () => undefined,
    });
    render(
      <CanvasActionsProvider>
        <Harnessed actions={actions}>
          <AgentProposalStrengthRail binding={subject.binding} onPublish={() => undefined} />
        </Harnessed>
      </CanvasActionsProvider>,
    );
    await waitFor(() =>
      expect(window.document.querySelector('[data-agent-proposal-strength-notice="true"]')).toBeTruthy());
    expect(screen.queryByRole('slider')).toBeNull();
  });
});

/**
 * The AX33 § 3.5 carve-out, proved rather than assumed.
 *
 * The narrowing this lane declared authorizes EXACTLY two gestures plus one
 * labelled button. Every assertion below is one of the things that must remain
 * inert; a single one of them starting to resolve a decision means the bend has
 * silently widened past what was declared.
 */
describe('the declared AX33 gesture carve-out', () => {
  it('resolves on a captured pointerup that began inside the 44 px lane', async () => {
    const user = userEvent.setup();
    const subject = harness();
    renderRail(subject);
    await findThumb();
    stubLaneRect();

    // 646 is one quarter up the 56…844 band — a real, changed value.
    await user.pointer([
      { target: lane(), coords: { clientY: 646 }, keys: '[MouseLeft>]' },
      { target: lane(), coords: { clientY: 646 }, keys: '[/MouseLeft]' },
    ]);
    await waitFor(() => expect(subject.released.length).toBe(1));
    const handoff = subject.released[0]!;
    expect(handoff.strengthPermille).toBeGreaterThan(0);
    expect(handoff.release.kind).toBe('agent-proposal-strength-release-v1');
    expect(handoff.release.strengthPermille).toBe(handoff.strengthPermille);
    expect(handoff.operationClass).toBe('layer-properties');
  });

  it('resolves on Enter while the slider holds focus', async () => {
    const user = userEvent.setup();
    const subject = harness();
    renderRail(subject);
    const thumb = await findThumb();
    stubLaneRect();

    thumb.focus();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    await waitFor(() => expect(thumb.getAttribute('aria-valuenow')).toBe('0.98'));
    await user.keyboard('{Enter}');
    await waitFor(() => expect(subject.released.length).toBe(1));
    expect(subject.released[0]?.strengthPermille).toBe(980);
  });

  it('resolves nothing from a pointerup the rail never captured', async () => {
    const user = userEvent.setup();
    const subject = harness();
    renderRail(subject);
    await findThumb();
    stubLaneRect();

    // A pointerup whose pointerdown happened somewhere else entirely: the
    // capture check refuses it before any settle work begins.
    await user.pointer({ target: lane(), coords: { clientY: 646 }, keys: '[/MouseLeft]' });
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(subject.released).toHaveLength(0);
    expect(subject.approvedProposed.count).toBe(0);
  });

  it('resolves nothing from hover, wheel, Page keys, Space, or a character key', async () => {
    const user = userEvent.setup();
    const subject = harness();
    renderRail(subject);
    const thumb = await findThumb();
    stubLaneRect();

    await user.hover(lane());
    lane().dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -240 }));
    thumb.focus();
    await user.keyboard('{PageDown}{PageUp}[Space] k');
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(subject.released).toHaveLength(0);
    expect(subject.approvedProposed.count).toBe(0);
    // …and none of them moved the value either.
    expect(thumb.getAttribute('aria-valuenow')).toBe('1');
  });

  it('resolves nothing when the pointerdown began outside the 44 px lane', async () => {
    const user = userEvent.setup();
    const subject = harness();
    renderRail(subject);
    await findThumb();
    stubLaneRect();

    // The canvas keeps this pointer: the rail never captured it, so the
    // pointerup that lands on the lane resolves nothing.
    const outside = window.document.createElement('div');
    window.document.body.append(outside);
    await user.pointer([
      { target: outside, keys: '[MouseLeft>]' },
      { target: lane(), coords: { clientY: 646 }, keys: '[/MouseLeft]' },
    ]);
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(subject.released).toHaveLength(0);
    expect(subject.approvedProposed.count).toBe(0);
  });

  /**
   * A double-tap is two taps, and the AX33 narrowing admits each captured
   * release on its own merits — it does not make a tap inert. What must never
   * happen is the SECOND tap resolving a second decision: one release resolves
   * one review of one proposal, and the session is settling by then.
   */
  it('lets a double-tap resolve at most one decision', async () => {
    const user = userEvent.setup();
    const subject = harness();
    renderRail(subject);
    await findThumb();
    stubLaneRect();

    await user.dblClick(lane());
    await new Promise((resolve) => { setTimeout(resolve, 40); });
    expect(subject.released.length + subject.approvedProposed.count).toBe(1);
  });

  /**
   * § 4.5 says Escape cancels a LIVE gesture. A gesture is live only while a
   * pointer is down, and `onPointerDown` calls `preventDefault()` (it must, or
   * the browser starts a text selection over the canvas), which also suppresses
   * the browser's own focus move. Without an explicit focus the keydown would
   * be delivered to whatever held focus before the grab — usually the document
   * body — and Escape mid-drag would silently do nothing. Focusing the rail's
   * one tab stop is also what keeps the arrow keys continuing the value the
   * hand just set. It moves focus and nothing else: no decision is resolved
   * here, and § 3.8's ordered chain still requires the keydown to arrive inside
   * the portaled root, so a canvas-focused Escape stays editor-owned.
   */
  it('focuses its one tab stop on a grab, so Escape can cancel the live gesture', async () => {
    const user = userEvent.setup();
    const subject = harness();
    renderRail(subject);
    const thumb = await findThumb();
    stubLaneRect();

    expect(window.document.activeElement).not.toBe(thumb);
    // Press and HOLD: the gesture is live, and nothing has been released.
    await user.pointer({ target: lane(), coords: { clientY: 646 }, keys: '[MouseLeft>]' });
    expect(window.document.activeElement).toBe(thumb);
    expect(subject.released).toHaveLength(0);

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('slider')).toBeNull());
    expect(subject.released).toHaveLength(0);
    expect(subject.approvedProposed.count).toBe(0);
  });

  it('cancels without approving on pointercancel and on Escape', async () => {
    const user = userEvent.setup();
    const subject = harness();
    renderRail(subject);
    const thumb = await findThumb();
    stubLaneRect();

    thumb.focus();
    await user.keyboard('{ArrowUp}');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('slider')).toBeNull());
    expect(subject.released).toHaveLength(0);
    expect(subject.approvedProposed.count).toBe(0);
  });

  it('exposes no Keep, Undo, Decline, Revert, or Stop control at all', async () => {
    const subject = harness();
    renderRail(subject);
    await findThumb();
    const region = screen.getByRole('region', { name: AGENT_PROPOSAL_STRENGTH_REGION_COPY });
    for (const verb of [/Keep/i, /Undo/i, /Decline/i, /Revert/i, /Stop/i]) {
      expect(region.textContent ?? '').not.toMatch(verb);
    }
    expect(region.querySelectorAll('button')).toHaveLength(0);
  });
});

describe('the proposed value takes the unchanged approval path', () => {
  it('mints no token when the released value is the proposal already under review', async () => {
    const user = userEvent.setup();
    const subject = harness();
    renderRail(subject);
    const thumb = await findThumb();
    stubLaneRect();

    thumb.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(subject.approvedProposed.count).toBe(1));
    expect(subject.released).toHaveLength(0);
  });
});

describe('CR3d — an unplanned keyless proposal review, under ADR 0069', () => {
  it('mints the unplanned member for a changed release with no plan step at all', async () => {
    // This is the case cr3b had to refuse: a keyless proposal review that no
    // approved step and no plan card backs. ADR 0069 (Accepted 2026-09-03,
    // keyless-only) is what changed, and the release it admits is exactly one
    // displayed magnitude — the token still proves identity, frame, both
    // fingerprints and the exact concrete proposal.
    const user = userEvent.setup();
    const subject = harness({ plan: null });
    renderRail(subject);
    const thumb = await findThumb();
    stubLaneRect();

    thumb.focus();
    await user.keyboard('{ArrowDown}{Enter}');
    await waitFor(() => expect(subject.released.length).toBe(1));

    const handoff = subject.released[0]!;
    expect(handoff.release.authority).toEqual({ kind: 'unplanned-keyless' });
    // No plan was invented to carry it, which is the alternative ADR 0069
    // explicitly rejects ("a workspace-minted one-step plan launders an
    // unplanned value").
    expect(handoff.release.actionId).toBe('action-1');
    expect(subject.approvedProposed.count).toBe(0);
    // The seat is covered now, so the rail no longer says it is waiting on one.
    expect(screen.queryByText(AGENT_PROPOSAL_STRENGTH_AUTHORITY_PENDING_COPY)).toBeNull();
  });

  it('stages nothing on any seat but the keyless planner', async () => {
    /*
      Two layered guards stand between a provider seat and a released value, and
      this pins the FIRST of them.

      1. The identity fence (`agentProposalStrengthIdentityIsCurrentV1`) refuses
         any run source but the literal keyless planner, so a release on a
         provider seat never reaches the authority question at all — the notice
         it produces is the stale-frame one, and nothing is staged.
      2. `agentProposalStrengthReleaseAuthorityV1` refuses the same seats a
         second time, independently, and its refusal is what
         `AGENT_PROPOSAL_STRENGTH_AUTHORITY_PENDING_COPY` still speaks for. That
         guard is pinned directly in `agentProposalStrengthSession.test.ts`,
         because guard 1 keeps it from being reachable through this surface.

      Beyond both, the workspace never builds a binding for a provider seat, and
      `mintAgentProposalStrengthReleaseV1` refuses a non-keyless source outright.
    */
    const user = userEvent.setup();
    const subject = harness({ plan: null, runSource: 'gemini' });
    renderRail(subject);
    const thumb = await findThumb();
    stubLaneRect();

    thumb.focus();
    await user.keyboard('{ArrowDown}{Enter}');
    await waitFor(() =>
      expect(screen.getByText(AGENT_PROPOSAL_STRENGTH_STALE_FRAME_COPY)).toBeTruthy());
    expect(subject.released).toHaveLength(0);
    expect(subject.approvedProposed.count).toBe(0);
  });
});

/* ------------------------------------------------------------------ *
 * CR3c — the plan card seat
 * ------------------------------------------------------------------ */

const PLAN_SEAT_STEP = Object.freeze({
  tool: 'gimpshop.set_layer_properties',
}) as unknown as AgentPlanStepV1;
const PLAN_PROPOSED = Object.freeze({
  status: 'proposed',
  steps: Object.freeze([PLAN_SEAT_STEP]),
  cursor: 0,
  runId: 'run-1',
  documentId: 'doc-1',
  teardownCode: null,
}) as unknown as AgentRunPlanStateV1;

/** The plan-seat harness: no approved capture, one proposed step, one fold. */
function planSeatHarness(
  overrides: Partial<AgentProposalStrengthBindingV1> = {},
): Harness & { readonly discarded: { count: number }; readonly staged: Document[] } {
  const discarded = { count: 0 };
  const staged: Document[] = [];
  const base = harness();
  const document = base.binding.document;
  const subject = harness({
    plan: null,
    planSeat: Object.freeze({ planProposed: PLAN_PROPOSED, step: PLAN_SEAT_STEP, stepIndex: 0 }),
    planFold: Object.freeze({ requests: [previewRequest(document)], index: 0 }),
    discardReleasedStrength: () => { discarded.count += 1; },
    ...overrides,
  });
  const inner = subject.binding.showStrengthFrame;
  const binding: AgentProposalStrengthBindingV1 = Object.freeze({
    ...subject.binding,
    showStrengthFrame: (
      ownerToken: string,
      previewDocument: Document,
      affectedEffectNodeIds: readonly string[],
      announceShown: string,
    ) => {
      staged.push(previewDocument);
      return inner(ownerToken, previewDocument, affectedEffectNodeIds, announceShown);
    },
  });
  return { ...subject, binding, discarded, staged };
}

describe('CR3c — the handle on the plan card seat', () => {
  it('stages a released value without approving anything, and hands the strip back to Approve Plan', async () => {
    const user = userEvent.setup();
    const subject = planSeatHarness();
    renderRail(subject);
    const thumb = await findThumb();
    stubLaneRect();

    // While the displayed value is not the staged one, the strip's primary is
    // the labelled twin of the release.
    await waitFor(() => {
      expect(subject.published[subject.published.length - 1]?.primaryLabel).toBeNull();
    });
    thumb.focus();
    await user.keyboard('{ArrowUp}');
    await waitFor(() => {
      expect(subject.published[subject.published.length - 1]?.primaryLabel).toBe('Apply 101%');
    });
    await user.keyboard('{Enter}');
    await waitFor(() => expect(subject.released.length).toBe(1));

    const handoff = subject.released[0]!;
    // A plan-seat token, sealed to the card that is still on screen.
    expect(handoff.release.authority.kind).toBe('proposed-plan-step');
    expect(handoff.percentText).toBe('101%');
    expect(handoff.exactValues?.length).toBeGreaterThan(0);
    // Nothing was approved: the plan card's own button is still the only way.
    expect(subject.approvedProposed.count).toBe(0);
    // And the strip hands its primary slot back, because the displayed value
    // IS what Approve Plan would now approve.
    await waitFor(() => {
      expect(subject.published[subject.published.length - 1]?.primaryLabel).toBeNull();
    });
  });

  it('ends the staged release when the handle moves off it', async () => {
    const user = userEvent.setup();
    const subject = planSeatHarness();
    renderRail(subject);
    const thumb = await findThumb();
    stubLaneRect();

    thumb.focus();
    await user.keyboard('{ArrowUp}{Enter}');
    await waitFor(() => expect(subject.released.length).toBe(1));
    expect(subject.discarded.count).toBe(0);
    await user.keyboard('{ArrowUp}');
    await waitFor(() => expect(subject.discarded.count).toBe(1));
    // …and the strip offers the new value again.
    await waitFor(() => {
      expect(subject.published[subject.published.length - 1]?.primaryLabel).toBe('Apply 102%');
    });
  });

  it('treats a release at the proposed value as “the shipped values, please”', async () => {
    const user = userEvent.setup();
    const subject = planSeatHarness();
    renderRail(subject);
    const thumb = await findThumb();
    stubLaneRect();

    thumb.focus();
    await user.keyboard('{Enter}');
    // `approveProposedStrength` is the seat's own meaning of a release at
    // 1000 per mille; the workspace binds it to dropping the staged row.
    await waitFor(() => expect(subject.approvedProposed.count).toBe(1));
    expect(subject.released).toHaveLength(0);
  });

  /**
   * The base frame on this seat is the plan's STAGED WHOLE (cr2b), so a
   * scrubbed value has to be re-derived the way it was staged. Deriving the
   * scrubbed step alone would quietly show the operator less than `Approve
   * Plan` grants — the sibling step would simply vanish from the canvas.
   */
  it('folds the whole staged plan, so a scrubbed step never drops its siblings', async () => {
    const user = userEvent.setup();
    const document = editorDocument();
    const sibling: ProposalPreviewableRequestV1 = Object.freeze({
      family: 'set-layer-properties' as const,
      layerBinding: Object.freeze({
        documentId: document.id,
        revision: document.revision,
        handle: 'layer-1',
      }),
      proposal: Object.freeze({ layer: 'layer-1', blendMode: 'multiply' }),
    });
    const subject = planSeatHarness({
      planFold: Object.freeze({ requests: [previewRequest(document), sibling], index: 0 }),
    });
    renderRail(subject);
    const thumb = await findThumb();
    stubLaneRect();

    thumb.focus();
    await user.keyboard('{ArrowUp}');
    await waitFor(() => {
      const latest = subject.staged[subject.staged.length - 1];
      // The scrubbed step's own value…
      expect(latest?.layers[0]?.opacity).toBeCloseTo(0.495, 3);
    });
    // …and the sibling step, still there.
    expect(subject.staged[subject.staged.length - 1]?.layers[0]?.blendMode).toBe('multiply');
    expect(thumb.getAttribute('aria-valuetext')).toMatch(/^101% strength\./);
  });
});

type ReviewFocusName = 'planReviewHeading' | 'proposalDetailsHeading' | 'decisionHeading';

interface ReviewFocusOptions {
  readonly details?: boolean;
  readonly headingKey?: string;
  readonly hiddenBy?: 'hidden' | 'inert' | 'aria-hidden';
  readonly rail?: boolean;
  readonly seat?: 'plan' | 'proposal';
  readonly showHeading?: boolean;
}

/** Actual rail and registry; the fixture registers the host's presentation targets without execution authority. */
function ReviewFocusRail({
  frames,
  options,
  subject,
}: {
  readonly frames: (() => void)[];
  readonly options: ReviewFocusOptions;
  readonly subject: Harness;
}) {
  const focus = useFocusHandoffs<ReviewFocusName>((frame) => frames.push(frame));
  const seat = options.seat ?? 'proposal';
  const visibility = options.hiddenBy ? {
    [options.hiddenBy]: options.hiddenBy === 'hidden' ? true : options.hiddenBy === 'aria-hidden' ? 'true' : '',
  } : {};
  return (
    <>
      <div {...visibility}>
        <h2 ref={focus.bind('decisionHeading')} tabIndex={-1}>Decision</h2>
        {options.showHeading !== false && (seat === 'plan' || options.details !== false) ? (
          <h3
            key={options.headingKey ?? 'original'}
            ref={focus.bind(seat === 'plan' ? 'planReviewHeading' : 'proposalDetailsHeading')}
            tabIndex={-1}
          >
            Review destination
          </h3>
        ) : null}
      </div>
      <button type="button">Newer button</button>
      <input aria-label="Newer radio" type="radio" />
      <input aria-label="Newer field" />
      {options.rail !== false ? (
        <AgentProposalStrengthRail
          binding={subject.binding}
          onKeyboardCancel={(origin, isCurrent) => scheduleAgentRunStrengthCancelFocus({
            focus,
            isCurrent,
            origin,
            targets: seat === 'plan' ? ['planReviewHeading'] : ['proposalDetailsHeading', 'decisionHeading'],
          })}
          onPublish={(presentation) => { subject.published.push(presentation); }}
        />
      ) : null}
    </>
  );
}

function renderReviewRail(subject: Harness, options: ReviewFocusOptions = {}) {
  const frames: (() => void)[] = [];
  const geometry = { geometry: null as ((next: CanvasEdgeOverlayGeometryV1 | null) => void) | null };
  const actions = canvasActions(geometry);
  const tree = (nextSubject: Harness, nextOptions: ReviewFocusOptions) => (
    <CanvasActionsProvider>
      <Harnessed actions={actions}>
        <ReviewFocusRail frames={frames} options={nextOptions} subject={nextSubject} />
      </Harnessed>
    </CanvasActionsProvider>
  );
  const view = render(tree(subject, options));
  return {
    frames,
    flush: () => act(() => { frames.splice(0).forEach((frame) => frame()); }),
    rerender: (nextSubject = subject, nextOptions = options) => view.rerender(tree(nextSubject, nextOptions)),
    unmount: view.unmount,
  };
}

async function settledReviewThumb(subject: Harness): Promise<HTMLElement> {
  const thumb = await findThumb();
  await waitFor(() => expect(subject.frames.length).toBeGreaterThan(0));
  await waitFor(() => expect(thumb.getAttribute('aria-valuenow')).toBe('1'));
  await waitFor(() => {
    const exactValues = document.querySelector('[data-agent-proposal-strength-readout]')?.children.item(1)?.textContent;
    expect(exactValues?.trim()).toBeTruthy();
  });
  return thumb;
}

async function holdReviewEscape(subject: Harness, frames: readonly (() => void)[]) {
  const thumb = await settledReviewThumb(subject);
  thumb.focus();
  expect(document.activeElement).toBe(thumb);
  fireEvent.keyDown(thumb, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('slider')).toBeNull());
  expect(frames).toHaveLength(1);
  expect(document.activeElement).toBe(document.body);
  expect(subject.released).toHaveLength(0);
  expect(subject.approvedProposed.count).toBe(0);
}

describe('strength Escape returns only to its original available review', () => {
  it.each(['proposal', 'plan', 'fallback'] as const)('returns the %s seat after its owned slider disappears', async (seat) => {
    const subject = seat === 'plan' ? planSeatHarness() : harness();
    const view = renderReviewRail(subject, {
      details: seat !== 'fallback',
      seat: seat === 'plan' ? 'plan' : 'proposal',
    });
    const heading = screen.getByRole('heading', { name: seat === 'fallback' ? 'Decision' : 'Review destination' });
    const focus = vi.spyOn(heading, 'focus');
    const scroll = vi.fn();
    Object.defineProperty(heading, 'scrollIntoView', { value: scroll });

    await holdReviewEscape(subject, view.frames);
    expect(focus).not.toHaveBeenCalled();
    view.flush();

    expect(document.activeElement).toBe(heading);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
    expect(subject.released).toHaveLength(0);
    expect(subject.approvedProposed.count).toBe(0);
    expect(view.frames).toHaveLength(0);
  });

  it.each(['button', 'radio', 'field', 'portal'] as const)('preserves a newer %s focus choice', async (claimant) => {
    const subject = harness();
    const view = renderReviewRail(subject);
    const heading = screen.getByRole('heading', { name: 'Review destination' });
    const focus = vi.spyOn(heading, 'focus');
    await holdReviewEscape(subject, view.frames);
    const target = claimant === 'portal'
      ? document.body.appendChild(document.createElement('button'))
      : screen.getByRole(claimant === 'field' ? 'textbox' : claimant, { name: `Newer ${claimant}` });
    if (claimant === 'portal') {
      const layer = document.createElement('div');
      layer.setAttribute('data-gimpshop-focus-layer', 'true');
      layer.setAttribute('data-state', 'open');
      document.body.append(layer);
      layer.append(target);
    }
    target.focus();
    expect(document.activeElement).toBe(target);
    view.flush();

    expect(document.activeElement).toBe(target);
    expect(focus).not.toHaveBeenCalled();
    expect(subject.released).toHaveLength(0);
    expect(subject.approvedProposed.count).toBe(0);
  });

  it.each(['review', 'owner'] as const)('declines a replaced %s even when the heading DOM is reused', async (boundary) => {
    const subject = harness();
    const view = renderReviewRail(subject);
    const heading = screen.getByRole('heading', { name: 'Review destination' });
    const focus = vi.spyOn(heading, 'focus');
    await holdReviewEscape(subject, view.frames);
    const replacement = {
      ...subject,
      binding: Object.freeze({
        ...subject.binding,
        ...(boundary === 'review' ? { review: Object.freeze({}) } : { ownerToken: 'replacement-owner' }),
      }),
    };
    view.rerender(replacement);
    expect(screen.getByRole('heading', { name: 'Review destination' })).toBe(heading);
    view.flush();

    expect(focus).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
    expect(subject.released).toHaveLength(0);
    expect(subject.approvedProposed.count).toBe(0);
  });

  it('accepts a fresh binding wrapper that retains the established plan identity', async () => {
    const subject = planSeatHarness();
    const view = renderReviewRail(subject, { seat: 'plan' });
    const heading = screen.getByRole('heading', { name: 'Review destination' });
    await holdReviewEscape(subject, view.frames);
    view.rerender({ ...subject, binding: Object.freeze({ ...subject.binding }) });
    view.flush();
    expect(document.activeElement).toBe(heading);
    expect(subject.released).toHaveLength(0);
    expect(subject.approvedProposed.count).toBe(0);
  });

  it.each(['replace', 'remove', 'rail-unmount', 'host-unmount'] as const)('declines destination or lifetime %s', async (change) => {
    const subject = harness();
    const view = renderReviewRail(subject);
    const heading = screen.getByRole('heading', { name: 'Review destination' });
    const focus = vi.spyOn(heading, 'focus');
    const fallback = vi.spyOn(screen.getByRole('heading', { name: 'Decision' }), 'focus');
    await holdReviewEscape(subject, view.frames);
    if (change === 'host-unmount') view.unmount();
    else view.rerender(subject, {
      headingKey: change === 'replace' ? 'replacement' : 'original',
      rail: change !== 'rail-unmount',
      showHeading: change !== 'remove',
    });
    const replacement = change === 'replace'
      ? vi.spyOn(screen.getByRole('heading', { name: 'Review destination' }), 'focus') : null;
    if (change === 'replace' || change === 'remove' || change === 'host-unmount') expect(heading.isConnected).toBe(false);
    view.flush();

    expect(focus).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();
    if (replacement) expect(replacement).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
    expect(subject.released).toHaveLength(0);
    expect(subject.approvedProposed.count).toBe(0);
  });

  it('keeps the fallback captured before later details mount', async () => {
    const subject = harness();
    const view = renderReviewRail(subject, { details: false });
    const heading = screen.getByRole('heading', { name: 'Decision' });
    await holdReviewEscape(subject, view.frames);
    view.rerender(subject, { details: true });
    const later = vi.spyOn(screen.getByRole('heading', { name: 'Review destination' }), 'focus');
    view.flush();
    expect(document.activeElement).toBe(heading);
    expect(later).not.toHaveBeenCalled();
  });

  it.each(['hidden', 'inert', 'aria-hidden'] as const)('declines an original review that becomes %s', async (hiddenBy) => {
    const subject = harness();
    const view = renderReviewRail(subject);
    const heading = screen.getByRole('heading', { name: 'Review destination' });
    const focus = vi.spyOn(heading, 'focus');
    await holdReviewEscape(subject, view.frames);
    view.rerender(subject, { hiddenBy });
    expect(heading.closest(`[${hiddenBy}]`)).toBeTruthy();
    view.flush();
    expect(focus).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
  });

  it.each(['unfocused-thumb', 'lane-event'] as const)('requests no return for %s Escape', async (route) => {
    const subject = harness();
    const view = renderReviewRail(subject);
    const thumb = await settledReviewThumb(subject);
    const newer = screen.getByRole('button', { name: 'Newer button' });
    if (route === 'unfocused-thumb') newer.focus();
    else thumb.focus();
    expect(document.activeElement).toBe(route === 'unfocused-thumb' ? newer : thumb);
    fireEvent.keyDown(route === 'unfocused-thumb' ? thumb : lane(), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('slider')).toBeNull());
    expect(view.frames).toHaveLength(0);
    if (route === 'unfocused-thumb') expect(document.activeElement).toBe(newer);
    expect(subject.released).toHaveLength(0);
    expect(subject.approvedProposed.count).toBe(0);
  });

  it('keeps captured pointer cancellation outside the keyboard return', async () => {
    const user = userEvent.setup();
    const subject = harness();
    const view = renderReviewRail(subject);
    const thumb = await settledReviewThumb(subject);
    stubLaneRect();
    await user.pointer({ target: lane(), coords: { clientY: 646 }, keys: '[MouseLeft>]' });
    expect(document.activeElement).toBe(thumb);
    expect(Element.prototype.setPointerCapture).toHaveBeenCalledWith(1);
    const cancelledPointer = new Event('pointercancel', { bubbles: true });
    Object.defineProperty(cancelledPointer, 'pointerId', { value: 1 });
    fireEvent(lane(), cancelledPointer);
    await waitFor(() => expect(screen.queryByRole('slider')).toBeNull());
    expect(view.frames).toHaveLength(0);
    expect(subject.released).toHaveLength(0);
    expect(subject.approvedProposed.count).toBe(0);
  });

  it('discards a staged plan strength on Escape without another release or approval', async () => {
    const user = userEvent.setup();
    const subject = planSeatHarness();
    const view = renderReviewRail(subject, { seat: 'plan' });
    const heading = screen.getByRole('heading', { name: 'Review destination' });
    const thumb = await settledReviewThumb(subject);
    thumb.focus();
    await user.keyboard('{ArrowUp}{Enter}');
    await waitFor(() => expect(subject.released).toHaveLength(1));
    expect(subject.discarded.count).toBe(0);
    expect(subject.approvedProposed.count).toBe(0);

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('slider')).toBeNull());
    expect(view.frames).toHaveLength(1);
    expect(subject.discarded.count).toBe(1);
    view.flush();
    expect(document.activeElement).toBe(heading);
    expect(subject.released).toHaveLength(1);
    expect(subject.discarded.count).toBe(1);
    expect(subject.approvedProposed.count).toBe(0);
  });
});
