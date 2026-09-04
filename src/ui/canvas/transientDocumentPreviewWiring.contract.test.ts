import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import type { AgentCanvasReplyFrameGroup } from '@/ui/automation/agentRun/proposal/AgentCanvasReplyControls';
import {
  agentInstantCanvasReplyHostV1,
  type AgentRunCanvasReplyPresentation,
} from '@/ui/automation/agentRun/run/AgentRunDecisionRegion';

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

  it('adds the neutral seam and gains no new agent-library edge', () => {
    expect(importSpecifiers).toContain('@/lib/shell/transientDocumentPreview');

    // CanvasView already carried these nine agent-library modules before CR1
    // (canvas capability, image inspection, colour range and colour
    // difference, the pixel-rect contract, checkpoint diff and its image
    // sibling, raster transform, handle resolution, and the exact resource
    // command), some through both a static and a dynamic edge. The CR1
    // boundary is that it gains none: the seam is agent-agnostic and the
    // proposal mapper stays in the on-demand graph. This is a pinned
    // inventory, so a tenth module reds this guard.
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
      '@/lib/automation/agent/execution/agentCanvasCapability',
      '@/lib/automation/agent/execution/agentExactResourceCommand',
      '@/lib/automation/agent/selection/agentColorRangeSelection',
    ]);
    expect(importSpecifiers).not.toContain('@/lib/automation/agent/review/agentProposalPreviewDocument');

    for (const specifier of importSpecifiers) {
      expect(specifier, 'the eager Canvas must not import the automation runtime').not.toMatch(
        /^@\/automationRuntime\//u,
      );
      // Agent Run UI specifically: the shared editor-command registry under
      // `ui/automation/shared` is a pre-existing cross-lane surface and is not
      // what this boundary is about.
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
    expect(source).toContain("export const CANVAS_PEEK_INSET_VARIABLE = '--agent-canvas-reply-peek-inset';");
    expect(source).toContain('style={CANVAS_BOTTOM_INSET_STYLE}');
    expect(source).toContain('CANVAS_BOTTOM_STACKED_INSET_STYLE');
    // The inset is a measured variable, never a hard-coded strip height.
    expect(source).not.toContain('72px');
    // The separately-owned notification trigger reads the same variable, so a
    // rename here cannot silently leave the bell under the strip.
    expect(notificationCenterSource).toContain('--agent-canvas-reply-peek-inset');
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

  it('treats the two human-owned views as outranking the speculative frame, not as peers', () => {
    const action = source.slice(
      source.indexOf('const previewTransientDocument = useCallback('),
      source.indexOf("return { code: 'shown', leaseToken };"),
    );
    // History scrub and Before/After refuse admission outright rather than
    // being cleared: they are the person's own view of different pixels.
    expect(action).toContain("return { code: 'occupied' };");
    // Every other exclusive occupant yields through its own cleanup path.
    for (const marker of ['clearEffectSoloPreview(false)', 'clearLookPresetPreview()', 'layerBlendPreviewRef.current = null'] as const) {
      expect(action).toContain(marker);
    }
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
 */
const CHIP_HOST_OCCUPANT_MATRIX = [
  {
    id: 'pending review with a canvas frame',
    owner: 'cr1 / cr2b',
    canvasReply: PROPOSAL_REPLY,
    instantFrameGroup: RUN_HISTORY_GROUP,
    instantKeep: KEEP,
    occupant: 'canvas-reply',
  },
  {
    id: 'pending review, no Instant window',
    owner: 'cr1',
    canvasReply: PROPOSAL_REPLY,
    instantFrameGroup: null,
    instantKeep: null,
    occupant: 'canvas-reply',
  },
  {
    id: 'admitted window, edits witnessed, nothing pending',
    owner: 'cr4-mount',
    canvasReply: null,
    instantFrameGroup: RUN_HISTORY_GROUP,
    instantKeep: KEEP,
    occupant: 'instant-run-history',
  },
  {
    id: 'admitted window, zero witnessed edits',
    owner: 'cr4-mount',
    canvasReply: null,
    instantFrameGroup: null,
    instantKeep: KEEP,
    occupant: null,
  },
  {
    id: 'run history without a proven keyless seat or a live grant',
    owner: 'cr4-mount',
    canvasReply: null,
    instantFrameGroup: RUN_HISTORY_GROUP,
    instantKeep: null,
    occupant: null,
  },
  {
    id: 'no review and no Instant window',
    owner: '—',
    canvasReply: null,
    instantFrameGroup: null,
    instantKeep: null,
    occupant: null,
  },
] as const;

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
