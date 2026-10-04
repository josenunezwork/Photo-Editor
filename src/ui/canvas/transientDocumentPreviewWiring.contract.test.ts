import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import type { AgentCanvasReplyFrameGroup } from '@/ui/automation/agentRun/proposal/AgentCanvasReplyControls';
import {
  agentInstantCanvasReplyHostV1,
  type AgentRunCanvasReplyPresentation,
} from '@/ui/automation/agentRun/run/AgentRunDecisionRegion';
import {
  agentWorkspacePeekOwnerV1,
  type AgentWorkspacePeekRegistration,
} from '@/ui/automation/agentRun/workspace/AgentWorkspacePeekContext';

/** The two shapes the chip-host matrix below is written over. */
const PROPOSAL_REPLY: AgentRunCanvasReplyPresentation = Object.freeze({
  kind: 'proposal' as const,
  status: 'showing' as const,
  frame: 'proposal' as const,
  title: 'Add Non-destructive Adjustment',
  target: 'Current document',
});
const PLAN_REPLY: AgentRunCanvasReplyPresentation = Object.freeze({
  ...PROPOSAL_REPLY,
  kind: 'plan' as const,
});
const RUN_HISTORY_GROUP: AgentCanvasReplyFrameGroup = Object.freeze({
  id: 'agent-instant-run-history',
  label: '1 agent edit · undoable · hold to compare',
  frames: Object.freeze([
    Object.freeze({ id: 'agent-instant-run-history-before', label: 'Before this window', onCommit: () => undefined }),
  ]),
});
const KEEP = (): void => undefined;

/** CR4-peek — the two peek owners, as the run loop registers them. */
const CANVAS_REPLY_OWNER: AgentWorkspacePeekRegistration = Object.freeze({
  kind: 'canvas-reply' as const,
  ownerToken: 'canvas-reply:run:action:document:1',
  leaseToken: null,
  title: 'Add Non-destructive Adjustment',
  target: 'Current document',
  active: true,
  approve: () => undefined,
  requestCommittedFrame: () => undefined,
  requestProposalFrame: () => undefined,
  returnToReview: () => undefined,
});
const CREATIVE_SESSION_OWNER: AgentWorkspacePeekRegistration = Object.freeze({
  kind: 'creative-session' as const,
  ownerToken: 'creative-session-workspace',
  active: true,
});
const RUN_HISTORY_OWNER: AgentWorkspacePeekRegistration = Object.freeze({
  kind: 'run-history' as const,
  ownerToken: 'agent-instant-run-history:run:agent-instant-run-history',
  active: true,
});
const RELEASED_CANVAS_REPLY_OWNER: AgentWorkspacePeekRegistration = Object.freeze({
  ...CANVAS_REPLY_OWNER,
  active: false,
});
/**
 * CR6c's two owners (north-star §11.32, §11.39).
 *
 * `look-marks` carries the one verb its seat cannot get from anywhere else —
 * there is no chip host over a photograph — and `ring-assist` carries none at
 * all, because the ring's single acceptance is `Use Selected Region` on the
 * canvas's own candidate review.
 */
const LOOK_MARKS_OWNER: AgentWorkspacePeekRegistration = Object.freeze({
  kind: 'look-marks' as const,
  ownerToken: 'agent-look-marks:document:2',
  active: true,
  settle: () => undefined,
});
const RING_ASSIST_OWNER: AgentWorkspacePeekRegistration = Object.freeze({
  kind: 'ring-assist' as const,
  ownerToken: 'agent-ring-assist:circle-it-noun-1',
  active: true,
});

/**
 * CR1's Canvas seam, read as source.
 *
 * `CanvasView` owns the WebGL2 compositor lifecycle and has no headless render
 * harness, so the properties that matter here — that the speculative frame is
 * the first render choice, that the DOM attribute tracks the live lease rather
 * than the mere existence of a proposal, that the chip stays invisible to
 * assistive technology, that the persistent announcement channels stay at five,
 * and that the eager Canvas gains no agent import — are structural facts about
 * this file. The behavioural fence lives in the neutral helper's own tests.
 */
const source = readFileSync(new URL('./CanvasView.tsx', import.meta.url), 'utf8');
const actionsSource = readFileSync(new URL('./CanvasActionsContext.tsx', import.meta.url), 'utf8');
const notificationCenterSource = readFileSync(new URL('./overlay/NotificationCenter.tsx', import.meta.url), 'utf8');
const seatsSource = readFileSync(new URL('./overlay/canvasCornerSeats.ts', import.meta.url), 'utf8');
const viewBarSource = readFileSync(new URL('./overlay/CanvasViewBar.tsx', import.meta.url), 'utf8');
const circleItHostSource = readFileSync(new URL('./segmentation-lazy/CircleItCandidateHost.tsx', import.meta.url), 'utf8');
const marksOverlaySource = readFileSync(new URL('./overlay/TransientCanvasMarksOverlay.tsx', import.meta.url), 'utf8');

const importSpecifiers = [
  ...source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/gu),
  ...source.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/gu),
].map((match) => match[1]!);

describe('CanvasView transient-document preview wiring', () => {
  it('declares the lease ref immediately after the look-preset ref', () => {
    expect(source).toContain('const lookPresetPreviewRef = useRef<LookPresetPreview | null>(null);');
    const lookIndex = source.indexOf('const lookPresetPreviewRef =');
    const transientIndex = source.indexOf('const transientDocumentPreviewRef =');
    const effectSoloIndex = source.indexOf('const effectSoloPreviewRef =');
    expect(transientIndex).toBeGreaterThan(lookIndex);
    expect(transientIndex).toBeLessThan(effectSoloIndex);
  });

  it('keeps the neutral seam free of new agent runtime edges', () => {
    expect(importSpecifiers).toContain('@/lib/shell/transientDocumentPreview');
    // CP19 adds only this erased overlay-controller type; runtime implementation stays lazy.
    expect(source).toContain("import type { RegionReviewControllerV1 } from '@/lib/automation/agent/creativePartner/regions/regionReviewController';");

    // CanvasView already carried these nine agent-library modules before CR1
    // (canvas capability, image inspection, colour range and colour
    // difference, the pixel-rect contract, checkpoint diff and its image
    // sibling, raster transform, handle resolution, and the exact resource
    // command), some through both a static and a dynamic edge. The CR1
    // boundary is that it gains none: the seam is agent-agnostic and the
    // proposal mapper stays in the on-demand graph. This is a pinned
    // inventory; the added geometry request contract is checked as type-only below.
    expect(
      [...new Set(importSpecifiers.filter((specifier) => specifier.startsWith('@/lib/automation/agent/')))].sort(),
    ).toEqual([
      '@/lib/automation/agent/agentCheckpointDiff',
      '@/lib/automation/agent/agentCheckpointDiffImage',
      '@/lib/automation/agent/agentColorDifference',
      '@/lib/automation/agent/agentDocumentGraph',
      '@/lib/automation/agent/agentImageInspection',
      '@/lib/automation/agent/agentObservationContractV2',
      '@/lib/automation/agent/agentRasterTransform',
      '@/lib/automation/agent/creativePartner/regions/regionReviewController',
      '@/lib/automation/agent/execution/agentCanvasCapability',
      '@/lib/automation/agent/execution/agentExactResourceCommand',
      '@/lib/automation/agent/recipe/agentRecipeActions',
      '@/lib/automation/agent/selection/agentColorRangeSelection',
    ]);
    // Geometry names its request contract here; its implementation stays lazy.
    expect(source.split('\n').filter(line => line.startsWith('import ') && line.includes('@/lib/automation/agent/recipe/agentRecipeActions')))
      .toEqual(["import type { AgentDocumentGeometryV1 } from '@/lib/automation/agent/recipe/agentRecipeActions';"]);
    expect(source.split('@/lib/automation/agent/recipe/agentRecipeActions')).toHaveLength(2);
    expect(importSpecifiers).not.toContain('@/lib/automation/agent/review/agentProposalPreviewDocument');

    for (const specifier of importSpecifiers) {
      expect(specifier, 'the eager Canvas must not import the automation runtime').not.toMatch(
        /^@\/automationRuntime\//u,
      );
      // Agent Run UI specifically: the shared editor-command registry under
      // `ui/automation/shared` is a pre-existing cross-lane surface and is not
      // what this boundary is about.
      if (specifier === '@/ui/automation/agentRun/creative/partner/regions/RegionMaskOverlay') {
        expect(source.split('\n').filter(line => line.startsWith('import ') && line.includes(specifier)))
          .toEqual(["import type { RegionNavigationGestureV1 } from '@/ui/automation/agentRun/creative/partner/regions/RegionMaskOverlay';"]);
        expect(source.lastIndexOf(`import('${specifier}')`)).toBeGreaterThan(source.indexOf('const createCreativePartnerSession:'));
        expect(source.indexOf('const createCreativePartnerSession:')).toBeGreaterThan(-1);
        continue;
      }
      expect(specifier, 'the eager Canvas must not import Agent Run UI').not.toMatch(
        /^@\/ui\/automation\/agentRun\//u,
      );
    }
  });

  it('registers exactly one neutral preview action beside the existing three', () => {
    expect(source).toMatch(/previewLookPreset,\s*\n\s*previewEffectSolo,\s*\n\s*previewTransientDocument,/u);
    expect(actionsSource).toContain('previewTransientDocument: (request: TransientDocumentPreviewRequest) => TransientDocumentPreviewActionResult;');
    // The name carries no agent vocabulary: every later lane reuses this slot.
    expect(actionsSource).not.toContain('previewAgentProposal');
  });

  it('renders the speculative document ahead of every manual audition', () => {
    const renderChoice = source.slice(
      source.indexOf('const renderDocumentWithPreviews ='),
      source.indexOf('const renderDocument = documentForInlineTextEdit('),
    );
    expect(renderChoice).toContain('transientDocumentPreviewRef.current');
    expect(renderChoice.indexOf('documentForTransientDocumentPreview'))
      .toBeLessThan(renderChoice.indexOf('documentForEffectSoloPreview'));
    expect(renderChoice.indexOf('documentForEffectSoloPreview'))
      .toBeLessThan(renderChoice.indexOf('documentForLookPresetPreview'));
    expect(renderChoice.indexOf('documentForLookPresetPreview'))
      .toBeLessThan(renderChoice.indexOf('documentForLayerBlendPreview'));
  });

  it('publishes the data attribute from the live lease, not from a proposal existing', () => {
    expect(source).toContain(
      "data-transient-document-preview-active={transientDocumentPreviewState ? 'true' : undefined}",
    );
    // `undefined`, not 'false': the attribute must disappear in the same frame
    // as a clear or a refusal.
    expect(source).not.toContain("data-transient-document-preview-active={transientDocumentPreviewState ? 'true' : 'false'}");
  });

  it('keeps the visual chip out of the accessibility tree and out of the hit region', () => {
    const chip = source.slice(
      source.indexOf('{transientDocumentPreviewState ? ('),
      source.indexOf('data-transient-document-preview-chip="true"') + 200,
    );
    expect(chip).toContain('aria-hidden="true"');
    expect(chip).toContain('pointer-events-none');
    expect(chip).not.toContain('tabIndex');
    expect(chip).not.toContain('<button');
  });

  it('keeps exactly five always-mounted announcement channels', () => {
    const persistentBlock = source.slice(
      source.indexOf('id="canvas-guide-instructions"'),
      source.indexOf('<canvas', source.indexOf('id="canvas-guide-instructions"')),
    );
    expect(persistentBlock.match(/aria-live=/gu)).toHaveLength(5);
    // The look-preview channel is generalized, not duplicated.
    expect(persistentBlock).toContain('transientDocumentPreviewAnnouncement}');
    expect(persistentBlock).toContain('lookPresetPreviewState.presetLabel');
  });

  it('mints the lease and the transient revision on the Canvas side', () => {
    const action = source.slice(
      source.indexOf('const previewTransientDocument = useCallback('),
      source.indexOf("return { code: 'shown', leaseToken };"),
    );
    expect(action).toContain('nextTransientRenderRevision(transientRenderRevisionRef.current)');
    expect(action).toContain("createId('canvas-transient-preview')");
    expect(action).toContain('createTransientDocumentPreview(state.document, request, leaseToken, renderRevision)');
    // A human-owned view of different pixels outranks the speculative frame.
    expect(action).toContain("return { code: 'occupied' };");
    expect(action).toContain('state.compareEffectsEnabled || state.compareEffectsPeek');
    expect(action).toContain('historyScrubPreviewRef.current');
    // Same-id-different-semantics nodes are dropped before the first render.
    expect(action).toContain('invalidateEffectCaches([...next.affectedEffectNodeIds])');
    // Nothing here commits.
    for (const banned of ['commitDocumentChange', 'commitCompletedDocumentResourceCommand', 'setDocument('] as const) {
      expect(action, `the preview action must not call ${banned}`).not.toContain(banned);
    }
  });

  it('requires both tokens to clear and invalidates caches on the way out', () => {
    const clear = source.slice(
      source.indexOf('const clearTransientDocumentPreview = useCallback('),
      source.indexOf('/** Canvas-owned revocation'),
    );
    expect(clear).toContain('transientDocumentPreviewMatchesLease(current, ownerToken, leaseToken)');
    expect(clear).toContain('invalidateEffectCaches([...cleared.affectedEffectNodeIds])');
    // The ref is nulled before the owner is told, so a re-entrant owner never
    // observes the lease it is being told has ended.
    expect(clear.indexOf('transientDocumentPreviewRef.current = null'))
      .toBeLessThan(clear.indexOf('cleared.onCleared?.(reason)'));
  });

  it('clears the lease for drift, replacement, history scrub, and teardown', () => {
    expect(source).toContain("clearActiveTransientDocumentPreview('source-changed')");
    expect(source).toContain("clearActiveTransientDocumentPreview('replaced')");
    expect(source).toContain("clearActiveTransientDocumentPreview('renderer-unavailable')");
    // Every manual audition takes the slot through the same replacement path.
    expect(source.match(/clearActiveTransientDocumentPreview\('replaced'\)/gu)!.length).toBeGreaterThanOrEqual(4);
  });

  it('offsets the bottom canvas controls by the measured phone-peek inset', () => {
    /*
      The view bar moved to `overlay/CanvasViewBar.tsx` on 2026-09-15 (ADR 0068
      §4) and the corner's four seats to `overlay/canvasCornerSeats.ts`, so this
      pin splits rather than following one of them: the VARIABLE is declared in
      the seats module and still exported under its old name from CanvasView,
      which is what other modules and this contract have always named; the seat
      that reads it is applied by the bar; and the stacked left-hand inset and
      the pin-clearance measurement below stay here, in CanvasView, because that
      is where the surfaces that use them render.
    */
    expect(seatsSource).toContain("export const CANVAS_PEEK_INSET_VARIABLE = '--agent-canvas-reply-peek-inset';");
    expect(source).toContain("export { CANVAS_PEEK_INSET_VARIABLE } from './overlay/canvasCornerSeats';");
    expect(viewBarSource).toContain('style={VIEW_BAR_BOTTOM_INSET_STYLE}');
    expect(seatsSource).toContain('export const VIEW_BAR_BOTTOM_INSET_STYLE = { bottom: `calc(0.75rem + var(${CANVAS_PEEK_INSET_VARIABLE}, 0px))` } as const;');
    /*
      UX9 lane A (2026-09-16): the stacked left-hand inset stopped being an
      inline style object and became a class pair, because a media query is the
      only way to give the selection HUD the taller coarse view bar's clearance
      and an inline `style` cannot carry one. The name is otherwise unchanged,
      and the value it now holds is declared with the bar height it is derived
      from, so the pin follows the rename rather than the storage form.
    */
    expect(source).toContain('CANVAS_BOTTOM_STACKED_INSET_CLASS = SELECTION_HUD_BOTTOM_INSET_CLASS');
    // The inset is a measured variable, never a hard-coded strip height.
    expect(source).not.toContain('72px');
    expect(viewBarSource).not.toContain('72px');
    // The separately-owned notification trigger reads the same variable, so a
    // rename here cannot silently leave the bell under the strip.
    expect(notificationCenterSource).toContain('NOTIFICATION_TRIGGER_INSET_CLASS');
    expect(seatsSource).toContain('bottom-[calc(3.5rem+var(--agent-canvas-reply-peek-inset,0px))]');
    /*
      CR8-evidence — the marks overlay is the third consumer and the only one
      that needs the value as a NUMBER: a pin is placed by the fan, not by a
      CSS box, so `calc()` cannot lift it and a rename would silently leave the
      phone's only finding targets under the strip with nothing to fail.

      The band it clears is the strip PLUS the bottom controls the strip lifts,
      found by the marker below — a `querySelector` that stops matching would
      quietly degrade to the strip alone, which is exactly the state Chromium
      measured on 2026-09-05 with both pins inside the wrapped zoom controls.
    */
    expect(source).toContain('bottomInsetPx={transientCanvasMarksBottomInsetPx}');
    // The marker is written by the bar and read by CanvasView's measurement —
    // two files since the move, so each half is pinned where it lives. Asserting
    // the attribute on CanvasView would now pass on the `querySelector` string
    // alone, which is the silent degradation this block exists to prevent.
    expect(viewBarSource).toContain(`data-canvas-bottom-controls="true"`);
    expect(source).toContain(`node.querySelector<HTMLElement>('[data-canvas-bottom-controls="true"]')`);
    expect(marksOverlaySource).toContain('bottomInsetPx = 0');
  });
});

/**
 * The one speculative source, as data.
 *
 * CanvasView shows at most one non-committed document at a time. This table is
 * the precedence order and the ownership rule for every occupant the Canvas
 * Reply program expects, present and future, so a later lane adds a row rather
 * than rewriting the render choice. `present: false` rows are named here on
 * purpose and are asserted absent — the repo does not pay boot bytes for a
 * table of things that do not exist yet, so the matrix lives in this guard
 * rather than in the eager module it describes.
 *
 * Overlay layers (CR6's marks) are deliberately NOT occupants: they draw over
 * whichever document is showing and are non-exclusive.
 */
const SPECULATIVE_SOURCE_MATRIX = [
  { id: 'transient-document', owner: 'cr1', exclusive: true, present: true, marker: 'documentForTransientDocumentPreview' },
  { id: 'effect-solo', owner: 'shipped', exclusive: true, present: true, marker: 'documentForEffectSoloPreview' },
  { id: 'look-preset', owner: 'shipped', exclusive: true, present: true, marker: 'documentForLookPresetPreview' },
  { id: 'layer-blend', owner: 'shipped', exclusive: true, present: true, marker: 'documentForLayerBlendPreview' },
  { id: 'history-scrub', owner: 'shipped', exclusive: true, present: true, marker: 'previewHistorySnapshot' },
  { id: 'effect-comparison', owner: 'shipped', exclusive: true, present: true, marker: 'compareEffectsEnabled' },
  // CR4 landed. Its occupant is not a derived *document* — it is a captured
  // screen-space texture — so its marker is the render call, not a
  // `documentFor…` helper that was never going to exist.
  { id: 'run-checkpoint-comparison', owner: 'cr4', exclusive: true, present: true, marker: 'renderTransientComparisonCheckpoint' },
  { id: 'canvas-pointer-down-revocation', owner: 'cr8', exclusive: true, present: false, marker: 'clearTransientPreviewOnPointerDown' },
  { id: 'marks-overlay', owner: 'cr6', exclusive: false, present: false, marker: 'MarksOverlayLayer' },
] as const;

describe('the one speculative canvas source', () => {
  it('names every present occupant in the render choice or its revocation paths', () => {
    for (const row of SPECULATIVE_SOURCE_MATRIX.filter((entry) => entry.present)) {
      expect(source, `${row.id} (${row.owner}) must be wired`).toContain(row.marker);
    }
  });

  it('does not ship a future occupant before the lane that mounts it', () => {
    for (const row of SPECULATIVE_SOURCE_MATRIX.filter((entry) => !entry.present)) {
      expect(source, `${row.id} belongs to ${row.owner}, not to CR1`).not.toContain(row.marker);
    }
  });

  it('gives the transient document the highest precedence among exclusive occupants', () => {
    const renderChoice = source.slice(
      source.indexOf('const renderDocumentWithPreviews ='),
      source.indexOf('const renderDocument = documentForInlineTextEdit('),
    );
    const present = SPECULATIVE_SOURCE_MATRIX
      .filter((row) => row.present && row.exclusive && renderChoice.includes(row.marker))
      .map((row) => renderChoice.indexOf(row.marker));
    expect(present[0], 'the transient document is chosen first').toBe(Math.min(...present));
  });

  it('refuses human-owned views and retires each manual audition before installing a speculative frame', () => {
    const action = source.slice(
      source.indexOf('const previewTransientDocument = useCallback('),
      source.indexOf("return { code: 'shown', leaseToken };"),
    );
    // History scrub and Before/After refuse admission outright rather than
    // being cleared: they are the person's own view of different pixels.
    expect(action).toContain("return { code: 'occupied' };");
    expect(action).toContain('historyScrubPreviewRef.current || state.compareEffectsEnabled || state.compareEffectsPeek');
    expect(action).toContain('|| transientComparisonCheckpointShowingRef.current');
    // Every manual audition retires before the incoming lease becomes visible.
    for (const marker of ['clearEffectSoloPreview(false)', 'clearLookPresetPreview()', 'clearLayerBlendSession()'] as const) {
      expect(action.indexOf(marker)).toBeGreaterThan(-1);
      expect(action.indexOf(marker)).toBeLessThan(action.indexOf('transientDocumentPreviewRef.current = next'));
    }
    const blendCleanup = source.slice(
      source.indexOf('const clearLayerBlendSession = useCallback('),
      source.indexOf('const activateEffectSoloPreview = useCallback('),
    );
    expect(blendCleanup).toContain('layerBlendSessionRef.current = null;');
    expect(blendCleanup).toContain('layerBlendPreviewRef.current = null;');
    expect(blendCleanup).toContain('dirtyRef.current = true;');
    expect(blendCleanup).toContain('if (notify) session?.onRetire();');
    expect(blendCleanup.indexOf('layerBlendSessionRef.current = null;'))
      .toBeLessThan(blendCleanup.indexOf('session?.onRetire()'));
    expect(blendCleanup.indexOf('layerBlendPreviewRef.current = null;'))
      .toBeLessThan(blendCleanup.indexOf('session?.onRetire()'));
  });
});

/**
 * The one CHIP host's occupants, as data — the second half of §3.2's
 * render-precedence matrix, added by CR4-mount (north-star §11.21).
 *
 * The table above answers "what is the canvas showing"; this one answers "who
 * is the single `AgentCanvasReplyControls` host rendering for", which until
 * CR4-mount had exactly one answer: a pending review with a canvas frame. An
 * admitted Instant window is the state in which nothing is pending, so the
 * run-history filmstrip, its hold-to-compare and its two-press rewind had no
 * host on screen during ordinary Instant work. The rule that fixes it is a
 * function rather than a paragraph, so a later lane's row is a row here.
 *
 * `null` means the host does not render at all — which is what a window with
 * zero witnessed edits gets, because there is nothing to keep.
 *
 * CR4-peek (north-star §11.22) adds the `stripOwner` column: on a phone the
 * host's three-control strip renders only in effective peek, and peek is
 * reached only by a registered owner. Until §11.22 there was exactly one owner
 * kind — a proposal showing on the canvas — so the run-history seat's `Keep`,
 * its `Back to Review` and its exit were supplied to the host and rendered
 * nowhere. The column is on this table rather than on one of its own because
 * the two answers are derived from the same state, and a row where they
 * disagree is the defect.
 */
const CHIP_HOST_OCCUPANT_MATRIX = [
  {
    id: 'pending review with a canvas frame',
    owner: 'cr1 / cr2b',
    canvasReply: PROPOSAL_REPLY,
    instantFrameGroup: RUN_HISTORY_GROUP,
    instantKeep: KEEP,
    lookMarks: false,
    ringAssist: true,
    occupant: 'canvas-reply',
    stripOwner: 'canvas-reply',
  },
  {
    id: 'pending review, no Instant window',
    owner: 'cr1',
    canvasReply: PROPOSAL_REPLY,
    instantFrameGroup: null,
    instantKeep: null,
    lookMarks: false,
    ringAssist: false,
    occupant: 'canvas-reply',
    stripOwner: 'canvas-reply',
  },
  {
    id: 'admitted window, edits witnessed, nothing pending',
    owner: 'cr4-mount + cr4-peek',
    canvasReply: null,
    instantFrameGroup: RUN_HISTORY_GROUP,
    instantKeep: KEEP,
    lookMarks: true,
    ringAssist: false,
    occupant: 'instant-run-history',
    stripOwner: 'run-history',
  },
  {
    id: 'admitted window, zero witnessed edits',
    owner: 'cr4-mount',
    canvasReply: null,
    instantFrameGroup: null,
    instantKeep: KEEP,
    lookMarks: false,
    ringAssist: false,
    occupant: null,
    stripOwner: null,
  },
  {
    id: 'run history without a proven keyless seat or a live grant',
    owner: 'cr4-mount',
    canvasReply: null,
    instantFrameGroup: RUN_HISTORY_GROUP,
    instantKeep: null,
    lookMarks: false,
    ringAssist: false,
    occupant: null,
    stripOwner: null,
  },
  {
    id: 'change marks published over the committed frame, nothing pending',
    owner: 'cr6c',
    canvasReply: null,
    instantFrameGroup: null,
    instantKeep: null,
    lookMarks: true,
    ringAssist: false,
    occupant: null,
    stripOwner: 'look-marks',
  },
  {
    id: 'an armed Circle It ring, and nothing proposed at all',
    owner: 'cr6c',
    canvasReply: null,
    instantFrameGroup: null,
    instantKeep: null,
    lookMarks: false,
    ringAssist: true,
    occupant: null,
    stripOwner: 'ring-assist',
  },
  {
    id: 'no review and no Instant window',
    owner: '—',
    canvasReply: null,
    instantFrameGroup: null,
    instantKeep: null,
    lookMarks: false,
    ringAssist: false,
    occupant: null,
    stripOwner: null,
  },
] as const;

/**
 * The registrations the run loop makes for one row of the table above, in the
 * order `AgentRunWorkspace` makes them.
 *
 * CR1 registers whenever it has an offer — which on this table means whenever
 * a presentation exists — and CR4-peek registers exactly when
 * `agentInstantCanvasReplyHostV1` says its seat exists. Deriving both from the
 * row rather than listing them per row is the point: it is the same derivation
 * the workspace performs, so a row cannot quietly claim a strip owner its own
 * state would not produce.
 */
function registrationsFor(
  row: (typeof CHIP_HOST_OCCUPANT_MATRIX)[number],
): readonly AgentWorkspacePeekRegistration[] {
  return [
    ...(row.canvasReply === null ? [] : [CANVAS_REPLY_OWNER]),
    ...(agentInstantCanvasReplyHostV1({
      canvasReply: row.canvasReply,
      instantFrameGroup: row.instantFrameGroup,
      instantKeep: row.instantKeep,
    }) === null
      ? []
      : [RUN_HISTORY_OWNER]),
    // CR6c's two seats are state the run loop already holds — a live marks
    // presentation over the frame on screen, and an armed ring waiting for a
    // gesture — so they are row facts rather than derivations. Both are listed
    // LAST on purpose: registration order must not be able to win the strip,
    // and the rows above deliberately place them under an owner that outranks
    // them.
    ...(row.lookMarks ? [LOOK_MARKS_OWNER] : []),
    ...(row.ringAssist ? [RING_ASSIST_OWNER] : []),
  ];
}

describe('the one chip host', () => {
  it.each(CHIP_HOST_OCCUPANT_MATRIX)(
    'renders for $occupant when the state is: $id ($owner)',
    ({ canvasReply, instantFrameGroup, instantKeep, occupant }) => {
      const host = agentInstantCanvasReplyHostV1({
        canvasReply,
        instantFrameGroup,
        instantKeep,
      });
      // One question, one answer: does the run-history seat render? Both
      // "cr1 owns the host" and "nobody does" answer no, and the row's own
      // `occupant` is what says which of the two this state is.
      expect(host !== null).toBe(occupant === 'instant-run-history');
      // A run-history seat hands back exactly the group and the Keep it was
      // given: the host never reconstructs either, so a group the workspace
      // withheld can never reappear here.
      if (occupant !== 'instant-run-history') return;
      expect(host?.group).toBe(instantFrameGroup);
      expect(host?.keep).toBe(instantKeep);
    },
  );

  it.each(CHIP_HOST_OCCUPANT_MATRIX)(
    'gives the phone strip to $stripOwner when the state is: $id',
    (row) => {
      // CR4-peek (north-star §11.22). `null` means no owner asks for peek, so
      // the sheet stays the ordinary modal review and no strip exists at all.
      expect(agentWorkspacePeekOwnerV1(registrationsFor(row))?.kind ?? null).toBe(row.stripOwner);
    },
  );

  it('never lets the run-history seat own the strip while a review is pending', () => {
    // §11.21 fixes the strip's second control as `Back to Review` only when a
    // review is pending — which §11.22 makes true by construction rather than
    // by a second condition: whenever a review exists, CR1 owns the strip, and
    // its primary is `Approve` over pixels that are not applied. The
    // post-commit verb can therefore never stand over an uncommitted view.
    for (const row of CHIP_HOST_OCCUPANT_MATRIX) {
      if (row.canvasReply === null) continue;
      expect(agentWorkspacePeekOwnerV1(registrationsFor(row))?.kind).not.toBe('run-history');
    }
  });

  it('gives a pending review the host, so a second Keep primary is impossible', () => {
    // The one state both callers want at once. cr1 wins it and appends CR4's
    // group to its own listbox (CR4 Half A's 25 lines in the region), which is
    // why `Keep` can never stand beside `Approve` over the same canvas.
    expect(
      agentInstantCanvasReplyHostV1({
        canvasReply: PROPOSAL_REPLY,
        instantFrameGroup: RUN_HISTORY_GROUP,
        instantKeep: KEEP,
      }),
    ).toBeNull();
    expect(
      agentInstantCanvasReplyHostV1({
        canvasReply: PLAN_REPLY,
        instantFrameGroup: RUN_HISTORY_GROUP,
        instantKeep: KEEP,
      }),
    ).toBeNull();
  });
});

/**
 * The peek owner rule on its own (CR4-peek, north-star §11.22).
 *
 * The table above walks the states the workspace actually produces; these are
 * the three the rule has to get right whatever produces them — both owners
 * live at once, an owner that has released the canvas but is still under
 * review, and registration order.
 */
describe('who owns the phone peek strip', () => {
  it('gives the strip to the canvas-reply owner whenever both are active', () => {
    // The overlap is real: a fifth proposal inside a live Instant window falls
    // back to ordinary review (ADR 0070 decision 2), so CR1's owner registers
    // beside a run-history seat that has not settled yet.
    expect(agentWorkspacePeekOwnerV1([CANVAS_REPLY_OWNER, RUN_HISTORY_OWNER])).toBe(CANVAS_REPLY_OWNER);
  });

  it('decides by kind, never by registration order', () => {
    // The run loop registers CR1's owner first, but effect order is not a
    // safety property, and a later lane's owner must not be able to win the
    // strip by registering last.
    expect(agentWorkspacePeekOwnerV1([RUN_HISTORY_OWNER, CANVAS_REPLY_OWNER])).toBe(CANVAS_REPLY_OWNER);
  });

  it('hands the strip on when the canvas-reply owner has released the canvas', () => {
    // CR1 keeps its registration and flips `active` to false once the person
    // presses `Committed canvas` or `Back to Review` while its review is still
    // up. An inactive owner is not an owner.
    expect(agentWorkspacePeekOwnerV1([RELEASED_CANVAS_REPLY_OWNER, RUN_HISTORY_OWNER])).toBe(RUN_HISTORY_OWNER);
    expect(agentWorkspacePeekOwnerV1([RELEASED_CANVAS_REPLY_OWNER])).toBeNull();
  });

  it('asks for nothing when no owner is registered', () => {
    expect(agentWorkspacePeekOwnerV1([])).toBeNull();
  });

  /**
   * CR6c (north-star §11.32, §11.39) — the whole order, stated once.
   *
   * `canvas-reply > creative-session > run-history > look-marks > ring-assist`.
   * Creative Session joins the pending views ahead of the committed seats.
   * Every step down is further from a live decision: pixels not yet applied, pixels
   * applied inside an open window, pixels applied and settled with an
   * explanation over them, and finally a canvas on which nothing has been
   * proposed at all. Each pair is asserted in BOTH registration orders,
   * because effect order is not a safety property and the run loop's
   * registration sequence is not the one a reader would guess.
   */
  it('ranks all five owner kinds, in both registration orders', () => {
    const ORDER = [
      CANVAS_REPLY_OWNER,
      CREATIVE_SESSION_OWNER,
      RUN_HISTORY_OWNER,
      LOOK_MARKS_OWNER,
      RING_ASSIST_OWNER,
    ] as const;
    for (let higher = 0; higher < ORDER.length; higher += 1)
      for (let lower = higher + 1; lower < ORDER.length; lower += 1) {
        const winner = ORDER[higher]!;
        const loser = ORDER[lower]!;
        expect(agentWorkspacePeekOwnerV1([winner, loser]), `${winner.kind} outranks ${loser.kind}`).toBe(winner);
        expect(agentWorkspacePeekOwnerV1([loser, winner]), `${winner.kind} outranks ${loser.kind}, registered second`).toBe(winner);
      }
    // All five at once still resolve to exactly one strip.
    expect(agentWorkspacePeekOwnerV1([...ORDER].reverse())).toBe(CANVAS_REPLY_OWNER);
  });

  it('hands the strip down the table when the owner above it goes inactive', () => {
    const releasedCreative = Object.freeze({ ...CREATIVE_SESSION_OWNER, active: false });
    expect(agentWorkspacePeekOwnerV1([RELEASED_CANVAS_REPLY_OWNER, CREATIVE_SESSION_OWNER, RUN_HISTORY_OWNER])).toBe(CREATIVE_SESSION_OWNER);
    expect(agentWorkspacePeekOwnerV1([releasedCreative, RUN_HISTORY_OWNER])).toBe(RUN_HISTORY_OWNER);
    expect(agentWorkspacePeekOwnerV1([releasedCreative])).toBeNull();
    const settledMarks = Object.freeze({ ...LOOK_MARKS_OWNER, active: false });
    expect(agentWorkspacePeekOwnerV1([settledMarks, RING_ASSIST_OWNER])).toBe(RING_ASSIST_OWNER);
    // And a seat that has settled on its own holds nothing: Keep retires the
    // marks, and a strip over a photograph with no marks on it is a strip
    // making a claim about pixels it is no longer annotating.
    expect(agentWorkspacePeekOwnerV1([settledMarks])).toBeNull();
  });
});

/**
 * CR6c / north-star § 11.39 — the ring's second door, read as source.
 *
 * `CanvasView` has no headless render harness, so the property that matters is
 * structural: the tool option arms the SAME flag the composer's request arms,
 * and the legacy review still has exactly one staging branch and acceptance.
 * Creative Session also requests that same ring, but receives detached points
 * before the legacy review branch. A second armed flag, or a second legacy
 * `setCircleItRegion` reachable from a gesture, is what this guard catches.
 */
describe('the Circle Region tool option', () => {
  it('derives the armed ring from the mode, rather than adding a second flag', () => {
    expect(source).toContain("const circleItToolMode = toolOptions.lassoMode === 'ring-assist';");
    expect(source).toContain('armed: circleItArmed || circleItToolMode,');
    const detachedStart = source.indexOf('const requestCreativeRegion = useCallback(');
    const detachedEnd = source.indexOf('const circleItPendingRef = useRef<', detachedStart);
    expect(detachedStart, 'the detached request is found').toBeGreaterThan(0);
    expect(detachedEnd, 'the detached request ends before the legacy request state').toBeGreaterThan(detachedStart);
    const detachedRequest = source.slice(detachedStart, detachedEnd);
    const legacySource = source.slice(0, detachedStart) + source.slice(detachedEnd);
    expect(
      legacySource.match(/setCircleItArmed\(true\)/gu),
      'the legacy request and Draw Again remain the only legacy arms',
    ).toHaveLength(2);
    expect(detachedRequest.match(/setCircleItArmed\(true\)/gu), 'the detached request arms the same flag once').toHaveLength(1);
    expect(detachedRequest).not.toContain('useState');
  });

  it('returns detached creative points before legacy staging without publishing a selection', () => {
    const stagedStart = source.indexOf('onRingStaged: (points: readonly PointShape[]) => {');
    const legacyStart = source.indexOf('const pending = circleItPendingRef.current;', stagedStart);
    expect(stagedStart, 'the shared staging callback is found').toBeGreaterThan(0);
    expect(legacyStart, 'the legacy branch follows the detached branch').toBeGreaterThan(stagedStart);
    const detached = source.slice(stagedStart, legacyStart);
    expect(detached).toContain('const creative = creativeRegionPendingRef.current;');
    expect(detached).toContain('creativeRegionPendingRef.current = null;');
    expect(detached).toContain('setCircleItArmed(false);');
    expect(detached).toMatch(/creative\.resolve\(useEditorStore\.getState\(\)\.document === creative\.document \? points : null\);\s+return;/u);
    for (const banned of ['setCircleItRegion', 'applySelection', 'setSelectionDirect', 'commitDocumentChange', 'publishCircleItSelection'])
      expect(detached, `${banned} would make detached pointer-up a selection publication`).not.toContain(banned);
  });

  it('stages a tool-drawn ring without an awaiting caller, and publishes nothing', () => {
    const staged = source.slice(
      source.indexOf('onRingStaged: (points: readonly PointShape[]) => {'),
      source.indexOf('onRingCleared: clearCircleItRegion,'),
    );
    expect(staged.length, 'the staging branch is found in source').toBeGreaterThan(0);
    // The request became optional; the document did not. A ring over no
    // document stages nothing at all.
    expect(staged).toContain('if (!currentDocument) return;');
    expect(staged).toContain('candidate: pending?.candidate ?? \'subject\',');
    // Staging is not accepting: the branch mounts the review and touches
    // neither the selection nor History (cr7 § 3.4, ADR 0073).
    for (const banned of ['applySelection', 'setSelectionDirect', 'commitDocumentChange', 'publishCircleItSelection'])
      expect(staged, `${banned} in the staging branch would make pointer-up an acceptance`)
        .not.toContain(banned);
  });

  it('keeps one acceptance for both doors', () => {
    expect(
      source.match(/onAccept=\{publishCircleItSelection\}/gu),
      'the candidate review is mounted once, with one accept callback',
    ).toHaveLength(1);
    expect(
      source.match(/state\.setSelectionDirect\(selection, label\)/gu),
      'exactly one Circle It publish',
    ).toHaveLength(1);
  });
});

/**
 * CR6c — every over-canvas surface reads CR1's published inset, or it collides.
 *
 * The variable is `0px` whenever no strip is on screen, so consuming it costs a
 * desktop nothing; NOT consuming it cost the ring its acceptance. Chromium
 * proved that on 2026-09-05: at 375 x 812 the ring seat's strip covered the
 * candidate review, a touch aimed at `Use Selected Region` landed on the
 * strip's own control, and the press meant to accept the region withdrew it.
 */
describe('over-canvas surfaces and the peek inset', () => {
  it('gives the Circle It candidate review a measured bottom offset, not a fixed one', () => {
    expect(circleItHostSource).toContain(
      "const CIRCLE_IT_HOST_INSET_STYLE = { bottom: 'calc(1rem + var(--agent-canvas-reply-peek-inset, 0px))' } as const;",
    );
    expect(circleItHostSource).toContain('style={CIRCLE_IT_HOST_INSET_STYLE}');
    // The Tailwind literal it replaced would silently win over the style prop's
    // sibling properties if it came back on the same element.
    expect(
      circleItHostSource,
      'a fixed bottom offset here is what the strip collided with',
    ).not.toContain('absolute bottom-4 left-1/2');
  });
});
