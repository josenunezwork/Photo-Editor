/**
 * AX33 — the touch-consent invariant over the review surfaces.
 *
 * The invariant, stated once and pinned here at the source level:
 *
 *   A gesture may never resolve a decision. Keep, Undo, Approve, Decline,
 *   Revert and Stop are reachable only by a press on a labelled
 *   `type="button"` control that carries the action in its accessible name.
 *   No swipe, fling, long-press, drag, or double-tap on any review surface
 *   keeps, undoes, approves, declines, reverts, or stops anything — at any
 *   width, on any pointer type.
 *
 * This invariant is deliberately ADR-less: it GRANTS nothing and moves no
 * capability, it only forbids a cheaper consent gesture. The affirmative
 * position it rests on is already written in source — an automatic or
 * ambient resolution of a pending review "is deleting a human decision
 * point", which `AgentRunWorkspace.tsx` (the ADR 0026 repair-offer comment,
 * near its `agent-run-repair-offer` mount) names "new agent authority that
 * needs its own ADR". A lane that finds itself wanting swipe-to-approve,
 * tap-and-hold-to-keep, or any gesture that resolves a proposal without a
 * labelled press must therefore STOP and escalate for an ADR, never weaken
 * this file.
 *
 * The scan is a source-text guard in the house style of
 * `containerQueryLayout.test.ts` and the shipped copy-policy scanners: the
 * likeliest place a banned pattern appears in prose is the comment explaining
 * why it is banned, so comment interiors are blanked (structure-preserving)
 * before any assertion runs. Reimplemented locally on purpose — test files
 * must not import from `scripts/`.
 *
 * This file is deliberately a `.test.ts`: the region-membership scanner
 * (`src/test/agentRunRegionMembership.ts`) walks every NON-test `.ts`/`.tsx`
 * in the extracted Agent Run workspace/topic universe, so a production-
 * suffixed file quoting a component name here would become a phantom "owner"
 * of that mount.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { codeOnly } from '@/test/sourceText';

const HERE = import.meta.dirname ?? __dirname;
const AUTOMATION_ROOT = join(HERE, '..', '..');

/**
 * A review surface's code, comments blanked ({@link codeOnly}).
 *
 * Every scan here bans a gesture verb or a decision callback. A comment saying
 * why a swipe is refused is the explanation, not the gesture, so the bans read
 * code only — string literals included, since a handler name in a string is
 * still a wiring.
 */
function reviewSurface(relativePath: string): string {
  return codeOnly(readFileSync(join(AUTOMATION_ROOT, relativePath), 'utf8'));
}

/*
 * CR8c-wire — the first scanned surface outside `src/ui/automation`.
 *
 * The Guard is a review surface by the invariant's own sentence: it renders a
 * measured reading about a committed edit and, once its calibration is
 * approved, one control that applies an adjustment. It simply does not live in
 * the Agent Run tree, because a hand edit outside any run is an editor event.
 * The path stays `../`-relative to the same root as every other entry so one
 * key format keeps naming one file.
 */
const uiSurface = reviewSurface;

/** Every review surface the invariant covers, keyed by repo-relative name. */
const REVIEW_SURFACES: readonly (readonly [string, string])[] = [
  [
    'agentRun/workspace/DeferredMilestoneReview.tsx',
    reviewSurface('agentRun/workspace/DeferredMilestoneReview.tsx'),
  ],
  [
    'agentRun/AgentConversationThread.tsx',
    reviewSurface('agentRun/AgentConversationThread.tsx'),
  ],
  [
    'agentRun/run/AgentRunDecisionPresentation.tsx',
    reviewSurface('agentRun/run/AgentRunDecisionPresentation.tsx'),
  ],
  [
    'agentRun/plan/PlanReviewCard.tsx',
    reviewSurface('agentRun/plan/PlanReviewCard.tsx'),
  ],
  [
    'agentRun/repair/AgentRepairOfferCard.tsx',
    reviewSurface('agentRun/repair/AgentRepairOfferCard.tsx'),
  ],
  [
    'agentRun/AgentDiffViewer.tsx',
    reviewSurface('agentRun/AgentDiffViewer.tsx'),
  ],
  // CR1 — the on-canvas chip host and the shell that presents it on a phone.
  // The peek strip is exactly where a swipe-to-approve would be tempting, so
  // both are scanned from the moment they exist. The strip's approval control
  // is peek-only; clause 4 below holds it there.
  [
    'agentRun/proposal/AgentCanvasReplyControls.tsx',
    reviewSurface('agentRun/proposal/AgentCanvasReplyControls.tsx'),
  ],
  [
    'agentRun/workspace/AgentWorkspaceShell.tsx',
    reviewSurface('agentRun/workspace/AgentWorkspaceShell.tsx'),
  ],
  // CR4-peek — the peek substrate itself. It decides WHO may ask for the strip
  // that carries `Keep` and the Instant exit, so a verb smuggled onto a
  // registration would be a decision surface nobody scanned. Clause 9 holds it
  // to identity only.
  [
    'agentRun/workspace/AgentWorkspacePeekContext.tsx',
    reviewSurface('agentRun/workspace/AgentWorkspacePeekContext.tsx'),
  ],
  // CR4 — the run-history frame group. It renders no DOM of its own, but it
  // supplies the callbacks the shared host invokes on selection, so it is
  // exactly where a "release the drag to rewind" shortcut would be written.
  [
    'agentRun/run/AgentInstantRunHistoryFrames.tsx',
    reviewSurface('agentRun/run/AgentInstantRunHistoryFrames.tsx'),
  ],
  /*
    The RENAME lane's exhaustiveness pass (2026-09-04, north-star § 11 item 11).

    The five below were review surfaces before this program started or became
    ones during it, and none of them was scanned. The set is now what the
    invariant's own sentence claims it is — "any review surface" — rather than
    the surfaces successive lanes happened to name:

    - `AgentRunStreamRegion.tsx` renders the preview CONSENT CHECKBOX itself
      (`agent-run-interactive-s-consent`) and the primary action beside it. It
      is the most consent-bearing file on the surface and the scan had never
      read it; clause 10 holds it, and holds CR4's one suppression condition.
    - `AgentRunIntakeRegion.tsx`'s Make It seat is, on the proven keyless
      seat, CR4 Half A's `Run Instantly` (OAS M6 decision 18 folded the
      posture radio into the one pace): the gesture IS the consent for a
      four-edit window (ADR 0070). A swipe here would buy more unreviewed
      authority than a swipe anywhere else in the product; clause 11 reads the
      intake region's seat directly.
    - `AgentProposalStrengthRail.tsx` is cr3b's rail and AX33 § 3.5's ONE
      declared narrowing (ADR 0069). A carve-out that lives only in the file's
      own doc comment is a carve-out nothing bounds; clause 12 bounds it.
    - `PlanStepBoard.tsx` is the file `PlanReviewCard`'s own handler
      justification points at — "a labelled checkbox/radio press inside
      `PlanStepBoard.tsx`" — a claim the scan made about a file it did not
      read; clause 13.
    - `CentaurTurnCard.tsx` (ADR 0066) resolves four decisions by press, one of
      which ends a run's ability to undo itself.
  */
  [
    'agentRun/run/AgentRunStreamRegion.tsx',
    reviewSurface('agentRun/run/AgentRunStreamRegion.tsx'),
  ],
  [
    'agentRun/proposal/AgentProposalStrengthRail.tsx',
    reviewSurface('agentRun/proposal/AgentProposalStrengthRail.tsx'),
  ],
  [
    'agentRun/plan/PlanStepBoard.tsx',
    reviewSurface('agentRun/plan/PlanStepBoard.tsx'),
  ],
  [
    'agentRun/workspace/CentaurTurnCard.tsx',
    reviewSurface('agentRun/workspace/CentaurTurnCard.tsx'),
  ],
  // CR7 — the reviewed-region review strip. It is the consent boundary for a
  // three-command composite that writes a duplicate, a pixel mask and an
  // effect, so "the pointer-up that finished the ring accepted it" is the
  // single most tempting shortcut in the feature. ADR 0073 already refuses it
  // in words ("Pointer-up stages; a labelled action accepts"); clause 14
  // refuses it in source.
  [
    'agentRun/workspace/CircleItReviewStrip.tsx',
    reviewSurface('agentRun/workspace/CircleItReviewStrip.tsx'),
  ],
  // CR8 — the critics' `Frame suggestions` region, which renders INSIDE CR1's
  // chip host and is the first surface in this program whose whole purpose is
  // to say something about a pending decision. A voice is copy: it may point
  // at a frame the registering lane already published and call that lane's own
  // callback, and it may do nothing else. Clause 15 holds it there — the file
  // names no program verb at all, and the one control's label is built by the
  // shared copy helper rather than assembled here.
  [
    'agentRun/workspace/CriticFrameVoices.tsx',
    reviewSurface('agentRun/workspace/CriticFrameVoices.tsx'),
  ],
  // CR8 Cut B — the editor-side Guard composite (north-star §11.37). It is the
  // one surface in this program that speaks about an edit a person made with
  // their own hand, and the one whose actionable control would COMMIT an
  // adjustment rather than select somebody else's already-registered frame. It
  // is scanned from the moment its publisher lands, which is the moment it can
  // first appear on screen; clause 16 holds the line to copy and the offer to a
  // labelled press.
  [
    '../canvas/editor-coach-lazy/EditorGuardLine.tsx',
    uiSurface('../canvas/editor-coach-lazy/EditorGuardLine.tsx'),
  ],
  ['agentRun/creative/partner/AskCanvasStatus.tsx', reviewSurface('agentRun/creative/partner/AskCanvasStatus.tsx')],
  ['agentRun/creative/partner/useAskKeep.ts', reviewSurface('agentRun/creative/partner/useAskKeep.ts')],
  ['agentRun/creative/partner/AskDecisionSlot.tsx', reviewSurface('agentRun/creative/partner/AskDecisionSlot.tsx')],
] as const;

const surface = (name: string): string => {
  const found = REVIEW_SURFACES.find(([path]) => path === name);
  expect(found, `${name} is a scanned review surface`).toBeDefined();
  return (found as readonly [string, string])[1];
};

/**
 * The handler vocabulary each surface may use. Everything here is either a
 * labelled press (`onClick`), a labelled form change (`onChange`), or — for
 * the diff viewer's wipe divider only — the slider's own keyboard and
 * pointer contract. Nothing on this list can resolve a decision from a
 * swipe, fling, long-press, or double-tap.
 */
const ALLOWED_HANDLERS: Readonly<Record<string, readonly string[]>> = {
  'agentRun/workspace/DeferredMilestoneReview.tsx': ['onClick='],
  // Composition events keep authored feedback separate from decision presses.
  // The key handler only prevents activation while the IME owns the key.
  'agentRun/AgentConversationThread.tsx': [
    'onChange=', 'onClick=', 'onCompositionStart=', 'onCompositionEnd=', 'onKeyDown=',
  ],
  'agentRun/run/AgentRunDecisionPresentation.tsx': ['onChange=', 'onClick='],
  // AX26: `onEditChange=` is a pass-through prop to `<PlanStepBoard>`, the
  // same change-shaped callback family as `onChange=` — it forwards a
  // tighten-only edit object built by `agentPlanEdit.ts`'s own builders from
  // a labelled checkbox/radio press inside `PlanStepBoard.tsx`, never from a
  // touch, swipe, or long-press.
  'agentRun/plan/PlanReviewCard.tsx': [
    'onChange=',
    'onClick=',
    'onEditChange=',
  ],
  'agentRun/repair/AgentRepairOfferCard.tsx': ['onClick='],
  // CR1: `onKeyDown=` is the listbox's arrow/Enter/Escape contract and the
  // strip's Escape return; `onPointerEnter=` only *auditions* a frame — it
  // changes which frame is displayed and can never commit one.
  //
  // CR4-host adds the trigger's press-and-hold AUDITION, which is why a
  // pointer vocabulary appears on a review surface for the second time (the
  // first is the diff viewer's wipe divider). Every entry below either starts
  // a display (`onPointerDown=`, the held `onKeyDown=`) or ends one
  // (`onPointerUp=`, `onPointerCancel=`, `onLostPointerCapture=`, `onKeyUp=`,
  // `onBlur=`); `onBlur=` additionally tells a group its action control lost
  // focus. None of them can reach a commit, an approval, or a reversal —
  // clause 6 pins that at the source level, because "a captured release
  // resolves no decision" (AX33 §3.5) is exactly the property a later hold
  // could quietly take away.
  'agentRun/proposal/AgentCanvasReplyControls.tsx': [
    'onBlur=',
    'onClick=',
    'onKeyDown=',
    'onKeyUp=',
    'onLostPointerCapture=',
    'onPointerCancel=',
    'onPointerDown=',
    'onPointerEnter=',
    'onPointerUp=',
  ],
  // `onClose=`/`onOpenChange=` are the confirm dialog's own props, and
  // `onRequestSheetMode=` is a presentation request, not a decision: it can
  // change modality and nothing else.
  'agentRun/creative/partner/AskCanvasStatus.tsx': ['onClick='],
  'agentRun/creative/partner/AskDecisionSlot.tsx': ['onClick='],
  'agentRun/workspace/AgentWorkspaceShell.tsx': [
    'onClick=',
    'onClose=',
    'onLegacy=',
    'onOpenChange=',
    'onRequestSheetMode=',
    // ADR 0087 — the Autopilot "View Output" callback the shell has carried since
    // the Autopilot round; a press callback like `onClose=`, not gesture vocabulary.
    'onViewAutopilotOutput=',
  ],
  // CR4: the frame group binds NO JSX handler at all — it returns null and
  // hands descriptors to CR1's host. The empty list is the assertion.
  'agentRun/run/AgentInstantRunHistoryFrames.tsx': [],
  // CR4-peek: the peek contract is types and one pure precedence rule. It
  // renders nothing, so it binds nothing.
  'agentRun/workspace/AgentWorkspacePeekContext.tsx': [],
  'agentRun/AgentDiffViewer.tsx': [
    'onChange=',
    'onClick=',
    'onKeyDown=',
    'onLostPointerCapture=',
    'onPointerCancel=',
    'onPointerDown=',
    'onPointerMove=',
    'onPointerUp=',
  ],
  // The consent checkbox is an `onChange=` on a labelled `<input>`; the primary
  // action and the companion re-check are `onClick=`. `onClear=`,
  // `onContinue=` and `onPrepare=` are pass-through props to child components
  // that own their own labelled buttons — the same shape as PlanReviewCard's
  // `onEditChange=` — and none of them is a DOM handler on this file.
  'agentRun/run/AgentRunStreamRegion.tsx': [
    'onChange=',
    'onClear=',
    'onClick=',
    'onContinue=',
    'onPrepare=',
  ],
  // AX33 § 3.5's ONE declared narrowing (ADR 0069), and the only file in this
  // set allowed to resolve anything from a pointer. The pointer vocabulary is
  // the hand-rolled slider's own; `onClick=` is the "Reset usual strength"
  // button, which applies nothing. Clause 12 bounds what a release may reach.
  'agentRun/proposal/AgentProposalStrengthRail.tsx': [
    'onClick=',
    'onKeyDown=',
    'onPointerCancel=',
    'onPointerDown=',
    'onPointerMove=',
    'onPointerUp=',
  ],
  // AX26's tighten-only edits: labelled checkboxes and radios, nothing else.
  'agentRun/plan/PlanStepBoard.tsx': ['onChange='],
  // ADR 0066: four labelled buttons and no other event of any kind.
  'agentRun/workspace/CentaurTurnCard.tsx': ['onClick='],
  // CR7: three labelled buttons, plus `onKeyDown=` for Escape only — which
  // cancels, and by clause 14 can never reach the apply callback.
  'agentRun/workspace/CircleItReviewStrip.tsx': ['onClick=', 'onKeyDown='],
  // CR8: one labelled button. `onFocus=`, `onPointerEnter=` and `onPointerDown=`
  // only AUDITION — they change which already-registered frame the canvas is
  // showing — and `onPointerDown=` additionally records that this press is the
  // one that created the audition, so a first touch on a surface a finger has
  // never hovered cannot also resolve it. `onFocus=` appears on a review
  // surface for the first time here, and it is the focus twin § 5.1 requires of
  // every hover: it displays, and clause 15 proves it can reach nothing else.
  'agentRun/workspace/CriticFrameVoices.tsx': [
    'onClick=',
    'onFocus=',
    'onPointerDown=',
    'onPointerEnter=',
  ],
  // CR8 Cut B: one labelled button, and a pointer/focus vocabulary that can
  // only start or end a DISPLAY. `onFocus=` and `onPointerEnter=` stage the
  // candidate; `onPointerDown=` additionally records that this touch created
  // the audition, so a first tap cannot also resolve it; `onBlur=` and
  // `onPointerLeave=` return the committed canvas when focus and pointer have
  // both left the composite; `onKeyDown=` is Escape only. Clause 16 proves
  // none of them can reach the commit.
  '../canvas/editor-coach-lazy/EditorGuardLine.tsx': [
    'onBlur=',
    'onClick=',
    'onFocus=',
    'onKeyDown=',
    'onPointerDown=',
    'onPointerEnter=',
    'onPointerLeave=',
  ],
};

describe('the touch-consent invariant (clause 1: no gesture vocabulary)', () => {
  it('limits conversation feedback keyboard handlers to IME refusal', () => {
    const thread = reviewSurface('agentRun/AgentConversationThread.tsx');
    const handlers = [...thread.matchAll(/onKeyDown=\{([^\n]+?)\} type=/gu)].map(match => match[1]);
    expect(handlers).toHaveLength(3);
    for (const handler of handlers) {
      expect(handler).toBe('(event) => { if (event.nativeEvent.isComposing || event.keyCode === 229) event.preventDefault(); }');
    }
  });
  it.each(REVIEW_SURFACES)(
    '%s binds no touch, double-tap, or swipe handler',
    (_name, source) => {
      for (const banned of [
        'onTouchStart',
        'onTouchEnd',
        'onTouchMove',
        'onTouchCancel',
        'onDoubleClick',
      ])
        expect(source, `${banned} is a gesture, not a press`).not.toContain(
          banned,
        );
      expect(source).not.toMatch(/swipe/iu);
    },
  );

  it.each(REVIEW_SURFACES)(
    '%s uses only its declared press/change/slider handler vocabulary',
    (name, source) => {
      const handlers = [
        ...new Set(source.match(/\bon[A-Z][A-Za-z]*=/gu) ?? []),
      ].sort();
      for (const handler of handlers)
        expect(
          ALLOWED_HANDLERS[name],
          `${handler} in ${name} is outside the declared press vocabulary`,
        ).toContain(handler);
    },
  );
});

describe('the touch-consent invariant (clause 2: Keep/Undo are presses)', () => {
  it('resolves each deferred card only through onClick on its labelled buttons', () => {
    const source = surface('agentRun/workspace/DeferredMilestoneReview.tsx');
    // The per-card consent pair binds through the local single-card wrappers,
    // and — asserted above — onClick is the ONLY JSX handler attribute in the
    // file, so no other event can reach `onKeep`/`onUndo`. The batch bar's
    // "Keep All Passed" and the two-press batch undo route through the same
    // vocabulary.
    expect(source).toContain('onClick={() => singleKeep(card)}');
    expect(source).toContain('onClick={() => singleUndo(card)}');
    expect(source).toContain('onClick={keepAllPassed}');
    expect(source).toContain('onClick={confirmBatchUndo}');
  });
});

describe('the touch-consent invariant (clause 3: pointer handlers live on the divider only)', () => {
  it('gives AgentDiffViewer exactly one onPointerDown, owned by the wipe slider', () => {
    const source = surface('agentRun/AgentDiffViewer.tsx');
    // The AX33 restructure lifted the 44px handle out of the overflow-hidden
    // stage; this pin keeps that restructure from ever arming the image stage
    // itself with a pointer handler (a tap-to-position stage would let an
    // accidental brush move the divider the Keep/Undo evidence rests on).
    expect(source.match(/onPointerDown=/gu)).toHaveLength(1);
    expect(source).toContain('role="slider"');
  });
});

describe('the touch-consent invariant (clause 4: the canvas chip host adds no second Approve)', () => {
  it('gates the strip\u2019s primary action on effective peek', () => {
    const source = surface('agentRun/proposal/AgentCanvasReplyControls.tsx');
    // Orchestrator ruling, 2026-09-03: on the desktop column this host is the
    // chip trigger and its listbox (spec \u00a75.2) and nothing else, because the
    // review card beside it already carries the one approval control. The
    // three-control strip \u2014 primary, `Back to Review`, optional third \u2014 is
    // the phone-peek form only (\u00a74.3), where the review column has left the
    // accessibility tree and something must stand in for it.
    //
    // The behavioural proof is in `AgentCanvasReplyControls.test.tsx`; this is
    // the source-level lock, because a duplicated consent control is the kind
    // of regression that reads as a harmless layout tidy in a diff.
    expect(
      source.match(/onClick=\{primaryAction\.onActivate\}/gu),
      'exactly one control may invoke the caller-supplied primary action',
    ).toHaveLength(1);
    expect(source.match(/data-agent-canvas-reply-primary="true"/gu)).toHaveLength(1);

    const gate = source.indexOf('{peekActive ? (');
    const primary = source.indexOf('data-agent-canvas-reply-primary="true"');
    const back = source.indexOf('data-agent-canvas-reply-back="true"');
    const desktopOnlyDetail = source.indexOf('{peekActive ? null : (');
    expect(gate, 'the strip is rendered behind an effective-peek gate').toBeGreaterThan(-1);
    expect(desktopOnlyDetail, 'the desktop twin keeps its own sentence').toBeGreaterThan(-1);
    for (const control of [primary, back]) {
      expect(control).toBeGreaterThan(gate);
      expect(control).toBeLessThan(desktopOnlyDetail);
    }
  });
});

describe('coarse-pointer target floors on the review disclosures', () => {
  // AX33's §3.6.1: both "Measurement details" disclosures sit in the decision
  // path but are reachable in e2e only through the repair/fail states, so the
  // 44px floor is pinned at source level here (the e2e sweep measures the
  // states it drives; this holds the floor in the ones it does not).
  it.each([
    ['agentRun/run/AgentRunDecisionPresentation.tsx'],
    ['agentRun/repair/AgentRepairOfferCard.tsx'],
  ])('%s keeps its summary trigger at the min-h-11 house floor', (name) => {
    const source = surface(name);
    expect(source).toMatch(
      /<summary className="focus-ring min-h-11 cursor-pointer content-center /u,
    );
    expect(source).not.toMatch(/<summary className="focus-ring cursor-pointer /u);
  });
});

describe('the touch-consent invariant (clause 5: run-history frames select, never execute)', () => {
  const FRAMES = 'agentRun/run/AgentInstantRunHistoryFrames.tsx';

  it('routes every frame\u2019s onCommit through the one select-only path', () => {
    const source = surface(FRAMES);
    // CR4 §3.8: this group lives inside a SHARED host whose other callers
    // legitimately commit on selection. The safety of the gesture is therefore
    // a property of these callbacks, not of the host, and it has to be pinned
    // where it is written. A drag release, an arrow key, Enter, Space, or a tap
    // all arrive here as `onCommit`; every one of them may only record a
    // target index.
    const commits = source.match(/onCommit: [^\n]*/gu) ?? [];
    expect(commits.length).toBeGreaterThan(0);
    for (const commit of commits)
      expect(commit, 'onCommit may only call the local select path').toMatch(
        /^onCommit: \(\) => \{ select\([A-Za-z0-9]+\); \},$/u,
      );
    expect(
      source.match(/const select = \(checkpointIndex: number\): void => \{/gu),
      'exactly one selection path, so no frame can behave differently from its neighbours',
    ).toHaveLength(1);
  });

  it('holds to compare and confirms in two presses, and never mixes the two', () => {
    const source = surface(FRAMES);
    // The hold shows the checkpoint and every end restores current pixels.
    // Neither callback can select, arm, or confirm anything.
    expect(source).toContain('onHoldStart: () => { audition(0); },');
    expect(source).toContain('onHoldEnd: () => { onReleaseCheckpoint(); },');

    // The group's ONE reversal route: a labelled press that arms, and a
    // second labelled press that answers. `onInvoke` reaches exactly one
    // function, and that function cannot confirm while it is unarmed.
    const invokes = source.match(/onInvoke: [^\n]*/gu) ?? [];
    expect(invokes).toHaveLength(1);
    expect(invokes[0]).toBe('onInvoke: () => { confirmOrArm(); },');
    expect(source.match(/const confirmOrArm = \(\): void => \{/gu)).toHaveLength(1);
    expect(source.match(/onConfirmRewind\(/gu), 'one confirmed call site').toHaveLength(1);
    expect(source).toContain(`    if (unavailable || target === null) return;
    if (!armed) {
      onArmRewind();
      return;
    }
    onConfirmRewind(target);`);
  });

  it('names no rewind-execution entry point and binds no pointer or touch handler', () => {
    const source = surface(FRAMES);
    for (const banned of [
      'admitAgentRunLiveRewindStep',
      'settleAgentRunLiveRewind',
      'planAgentRunLiveRewind',
      'executeRewind',
      'onExecuteRewind',
      'onUndo',
      'onPointer',
      'onTouch',
    ])
      expect(source, `${banned} would let a gesture resolve a reversal`).not.toContain(banned);
    expect(source.match(/\bon[A-Z][A-Za-z]*=/gu) ?? [], 'the group binds no JSX handler').toEqual([]);
  });
});

describe('the touch-consent invariant (clause 6: the hold auditions, the action is a press)', () => {
  const HOST = 'agentRun/proposal/AgentCanvasReplyControls.tsx';

  it('gives every pointer and key release path one destination: ending the display', () => {
    const source = surface(HOST);
    // The hold's whole vocabulary, listed. A future edit that points one of
    // these at a commit, an approval, or a reversal has to change a line here.
    for (const binding of [
      'onLostPointerCapture={endHold}',
      'onPointerCancel={endHold}',
      'onPointerUp={endHold}',
      'onPointerDown={onTriggerPointerDown}',
      'onKeyDown={onTriggerKeyDown}',
      'onKeyUp={onTriggerKeyUp}',
      'onBlur={onTriggerBlur}',
    ])
      expect(source, `${binding} is the trigger's declared hold wiring`).toContain(binding);
    // One place shows a held frame, one place stops showing it.
    expect(source.match(/onHoldStart\(/gu), 'exactly one audition site').toHaveLength(1);
    expect(source.match(/\.onHoldEnd\(\)/gu), 'exactly one release site').toHaveLength(1);
  });

  it('keeps the hold and the commit on opposite sides of the file', () => {
    const source = surface(HOST);
    // No line may both run a hold callback and resolve something. This is the
    // AX33 §3.5 clause in its narrowest testable form: a press that is merely
    // held can display a frame and can do nothing else.
    for (const line of source.split('\n')) {
      if (!/onHoldStart\(|onHoldEnd\(/u.test(line)) continue;
      for (const resolving of ['onCommit', 'onInvoke', 'onActivate', 'setOpen'])
        expect(line, `a hold callback shares a line with ${resolving}`).not.toContain(resolving);
    }
    // The commit itself refuses a frame the caller marked unselectable, so a
    // boundary is enforced by the host rather than by the caller's own
    // callback — a refusal after the press reads as a broken control.
    expect(source).toContain('if (frame === undefined || frame.disabled === true) return;');
  });

  it('reaches a group action only through a labelled button press', () => {
    const source = surface(HOST);
    expect(
      source.match(/onInvoke\(/gu),
      'exactly one control may invoke a group action',
    ).toHaveLength(1);
    expect(source).toContain(`onClick={() => {
                if (frame === undefined || action.disabled === true) return;
                action.onInvoke(frame);
              }}`);
    expect(source.match(/data-agent-canvas-reply-group-action="true"/gu)).toHaveLength(1);
    // The action is in the accessible name, the group is its context, and the
    // control is a real button — not a captured release, not a menu item.
    expect(source).toContain('aria-label={`${action.label} — ${group.label}`}');
  });
});

describe('the touch-consent invariant (clause 7: the return control needs a review)', () => {
  const HOST = 'agentRun/proposal/AgentCanvasReplyControls.tsx';

  it('renders the fixed second control only when the caller supplied a return', () => {
    const source = surface(HOST);
    // CR4-mount (north-star §11.21): when the run-history group is the only
    // group in the host, nothing is pending and `Back to Review` would return
    // to nowhere. Making it conditional is the whole change — so the condition
    // is pinned here, beside the peek gate that keeps the primary off desktop.
    // The behavioural proof is in `AgentCanvasReplyControls.test.tsx`.
    expect(source).toContain('{onReturnToReview === null ? null : (');
    expect(
      source.match(/onClick=\{onReturnToReview\}/gu),
      'exactly one control returns to the review',
    ).toHaveLength(1);
    // And the key that means the same thing declines to act, rather than
    // preventing default over a handler that does not exist.
    expect(source).toContain(
      "if (event.key !== 'Escape' || open || onReturnToReview === null) return;",
    );
  });
});

describe('the touch-consent invariant (clause 8: the Instant Keep is a labelled press)', () => {
  const REGION = 'agentRun/run/AgentRunDecisionRegion.tsx';

  it('reaches the run-history Keep only through the host’s one primary slot', () => {
    // CR4-mount (north-star §11.21) adds a decision surface: `Keep` settles an
    // Instant window's marks and closes it. It is not a new control — it is a
    // label and a callback handed to the shared host's ONE `primaryAction`
    // slot, which clause 4 already pins to a single `onClick` behind the
    // effective-peek gate. The region is scanned here rather than added to
    // `REVIEW_SURFACES` because it binds no DOM handler at all: every `on…=`
    // in it is a prop passed to a child that owns the control.
    const source = codeOnly(readFileSync(join(AUTOMATION_ROOT, REGION), 'utf8'));
    for (const banned of [
      'onTouchStart',
      'onTouchEnd',
      'onTouchMove',
      'onTouchCancel',
      'onDoubleClick',
      'onPointerDown',
      'onPointerUp',
      'onPointerMove',
      'onClick=',
    ])
      expect(source, `${banned} would put a decision on the region itself`).not.toContain(banned);
    expect(source).not.toMatch(/swipe/iu);

    // The Keep arrives as a label and a callback, in the slot whose whole
    // purpose is to be filled by a caller, and nowhere else.
    expect(
      source.match(/primaryAction=\{/gu),
      'both host seats fill the same one primary slot',
    ).toHaveLength(2);
    expect(source).toContain(
      'primaryAction={{ label: AGENT_CANVAS_REPLY_VERB_KEEP_COPY, onActivate: keep }}',
    );
    // And the run-history seat's `keep` can only be the one the workspace
    // supplied: the rule function returns it, it is never reconstructed here.
    expect(source.match(/onActivate: keep\b/gu), 'one Keep call site').toHaveLength(1);
  });
});

describe('the touch-consent invariant (clause 9: the second peek owner asks, it never acts)', () => {
  const CONTEXT = 'agentRun/workspace/AgentWorkspacePeekContext.tsx';
  const SHELL = 'agentRun/workspace/AgentWorkspaceShell.tsx';

  it('gives the run-history owner identity and nothing else', () => {
    const source = surface(CONTEXT);
    // CR4-peek (north-star §11.22) makes clause 8's `Keep` reachable for the
    // first time: before it, the run-history seat could not enter peek, so the
    // strip's primary rendered nowhere. That makes the registration itself a
    // consent-adjacent surface, and the guard is that it carries no verb — the
    // window's one settlement path stays the host's single `primaryAction`
    // slot, which clauses 4 and 8 already hold to one labelled press.
    // CR6c added two owner kinds below this one, so the slice ends at the next
    // declaration rather than at the union: the run-history owner's claim is
    // about the run-history owner, and reading its successors' members would
    // make this clause pass or fail for the wrong file.
    const owner = source.slice(
      source.indexOf('export interface AgentWorkspaceRunHistoryPeekOwnerV1'),
      source.indexOf('export interface AgentWorkspaceLookMarksPeekOwnerV1'),
    );
    expect(owner, 'the run-history owner is a declared interface').toContain("readonly kind: 'run-history';");
    for (const verb of ['keep', 'approve', 'settle', 'undo', 'rewind', 'exit', 'returnToReview'])
      expect(owner, `a \`${verb}\` member here would be a second route to a decision`)
        .not.toMatch(new RegExp('readonly\\s+' + verb, 'iu'));
    // Nor a callback of any other name: identity and a boolean, full stop.
    expect(owner).not.toContain('=>');
  });

  it('derives the strip owner from state, never from an event', () => {
    const shell = surface(SHELL);
    // The Shell asks for peek because an owner is registered, not because
    // anything was pressed, held, or swiped. Clause 1 already pins that its
    // whole handler vocabulary is `onClick`/`onClose`/`onOpenChange`/
    // `onRequestSheetMode`; this pins that none of them decides the owner.
    expect(shell).toContain('const peekOwner = agentWorkspacePeekOwnerV1(peekRegistrations);');
    expect(shell).toContain('const peekRequested = (sheetPresentation || manualPresentation) && peekOwner !== null;');
    expect(
      shell.match(/agentWorkspacePeekOwnerV1\(/gu),
      'one precedence call site, so no handler can pick a different owner',
    ).toHaveLength(1);
  });
});

describe('the touch-consent invariant (clause 10: the consent checkbox has one seat rule)', () => {
  const STREAM = 'agentRun/run/AgentRunStreamRegion.tsx';

  it('declares the preview consent once and suppresses it on exactly one condition', () => {
    const source = surface(STREAM);
    // The checkbox is the surface's oldest and most load-bearing consent
    // control, and until this clause the scan had never read the file it lives
    // in. Clause 1 above now holds its whole handler vocabulary; this holds its
    // identity and the ONE state that may hide it.
    expect(
      source.match(/data-testid="agent-run-interactive-s-consent"/gu),
      'one consent checkbox, so there is one thing to tick',
    ).toHaveLength(1);

    // CR4's seat split, at source level: the checkbox and its detail sentence
    // are omitted for an ADMITTED Instant child and for nothing else. Both
    // suppressions read the same prop, and the prop is computed by the caller
    // as "a live grant that is not yet exhausted" — so an exhausted window
    // hands the ordinary consent surface straight back (§ 3.5).
    expect(
      source.match(/\{admittedInstantChild \? null : \(/gu),
      'the checkbox and its detail line share one suppression condition',
    ).toHaveLength(2);
    // And nothing else in this file may decide to hide a consent control:
    // every other mention is the prop's own declaration and default.
    expect(source.match(/admittedInstantChild/gu)).toHaveLength(4);
  });
});

describe('the touch-consent invariant (clause 11: Instant is spent by a labelled press)', () => {
  const INTAKE = 'agentRun/run/AgentRunIntakeRegion.tsx';

  it('separates choosing the pace from spending it, and both are presses', () => {
    const source = reviewSurface(INTAKE);
    // ADR 0070: on the proven keyless seat the Make It press IS the consent
    // for a four-edit window, which makes it the most consequential press in
    // the product to reach by accident. Choosing the pace grants nothing —
    // that is the separation, and the pace is a radio inside the composer,
    // reached through one `onPaceChange` — and the grant is bought by ONE
    // labelled `type="button"`, the same seat every other rung presses.
    expect(
      source.match(/onPaceChange=\{oneIntake \? oneIntake\.setPace : undefined\}/gu),
      'the pace reaches the composer through one handler and nothing more',
    ).toHaveLength(1);
    expect(
      source.match(/onClick=\{oneIntake\.makeIt\}/gu),
      'exactly one control spends the pace',
    ).toHaveLength(1);
    expect(source).toContain('data-testid="agent-run-make-it"');
    // The seat carries the action in its accessible name, and both labels
    // are the copy modules', so a rename cannot quietly make the gesture
    // ambiguous: Make It, or Saving Restore Point… while admission is in
    // flight.
    expect(source).toContain('AUTOPILOT_COPY.makeIt');
    expect(source).toContain('AGENT_INSTANT_ADMISSION_PENDING_COPY');
    // And no second Instant gesture survives anywhere on the seat.
    expect(source).not.toContain('onRunInstantly');
    expect(source).not.toContain('agent-instant-run"');
  });
});

describe('the touch-consent invariant (clause 12: the ONE narrowing, bounded)', () => {
  const RAIL = 'agentRun/proposal/AgentProposalStrengthRail.tsx';

  it('resolves a release from exactly three routes, all of them declared', () => {
    const source = surface(RAIL);
    // AX33 § 3.5 has one declared narrowing (ADR 0069) and this is it: a
    // pointerup from a pointer this rail CAPTURED, `Enter` while the slider
    // holds focus, and the phone strip's labelled `Apply <N>%` twin. A
    // carve-out written only in a doc comment is a carve-out nothing bounds,
    // so the count is pinned here — a fourth route has to change this line.
    expect(
      source.match(/releaseStrength\(\)/gu),
      'three authorized routes to a release, and no fourth',
    ).toHaveLength(3);

    // The load-bearing half of the narrowing: an UNCAPTURED pointerup resolves
    // nothing, because the gesture must have started inside the 44 px lane.
    // Every pointer handler on this rail opens with the same guard — move, up
    // and cancel — so a pointer the rail never captured reaches none of them.
    expect(
      source.match(/if \(capturedPointerRef\.current !== event\.pointerId\) return;/gu),
      'move, up and cancel are each gated on this rail having captured the pointer',
    ).toHaveLength(3);
    // And the release itself is reached only after that guard has consumed the
    // capture, so one press can resolve at most once.
    expect(source).toContain(`    capturedPointerRef.current = null;
    void releaseStrength();`);
    // Capture is taken at pointer-DOWN, so a press that wanders off the lane is
    // still this rail's to cancel rather than something else's to resolve.
    expect(source).toContain('lane.setPointerCapture(event.pointerId);');
    // Keep, Undo, Approve, Decline, Revert and Stop are not reachable from this
    // surface at all — the narrowing widens `approve` and nothing else.
    for (const verb of ['onKeep', 'onUndo', 'onApprove', 'onDecline', 'onRevert', 'onStop'])
      expect(source, `${verb} would take the narrowing past the one act it names`)
        .not.toContain(verb);
  });
});

describe('the touch-consent invariant (clause 13: the plan board edits by labelled control)', () => {
  const BOARD = 'agentRun/plan/PlanStepBoard.tsx';

  it('binds every change to a checkbox or a radio, which is what PlanReviewCard claims', () => {
    const source = surface(BOARD);
    // `PlanReviewCard`'s own handler justification above points at this file —
    // "a tighten-only edit object built from a labelled checkbox/radio press
    // inside `PlanStepBoard.tsx`" — and the scan had never read it, so the
    // claim rested on nothing. Every `onChange=` here sits on an `<input>` of
    // one of those two types, and clause 1 already pins that `onChange=` is the
    // file's whole vocabulary.
    const changes = source.match(/onChange=/gu) ?? [];
    expect(changes.length).toBeGreaterThan(0);
    const inputs = source.match(/type="(?:checkbox|radio)"/gu) ?? [];
    expect(
      inputs.length,
      'every change on this board belongs to a checkbox or a radio',
    ).toBeGreaterThanOrEqual(changes.length);
  });
});

describe('the touch-consent invariant (clause 14: the held key auditions, and is wired)', () => {
  const HOOK = 'agentRun/hooks/useAgentRunKeyboard.ts';
  const WORKSPACE = 'agentRun/AgentRunWorkspace.tsx';

  const read = (name: string): string =>
    codeOnly(readFileSync(join(AUTOMATION_ROOT, name), 'utf8'));

  it('gives the held key one destination on the press and one on the release', () => {
    const source = read(HOOK);
    // CR4-hold (north-star § 11.26). Backslash is the only HELD binding on
    // this surface, and a held key is the cheapest gesture in the product —
    // no target, no travel, no press to aim. So the two things it may reach
    // are pinned here: show a saved point, and stop showing it.
    expect(
      source.match(/handlers\.onCompareRunCheckpoint\?\.\(\)/gu),
      'exactly one audition site for the press',
    ).toHaveLength(1);
    expect(
      source.match(/releaseRef\.current\?\.\(\)/gu),
      'exactly one restore site, shared by keyup, blur, visibility loss and unmount',
    ).toHaveLength(1);
    // The release is guarded by the held flag, which is what makes every one
    // of those four paths end a hold exactly ONCE — a second restore would
    // tear down a display some other caller had since put up.
    expect(source).toContain(`    if (!holdingRef.current) return;
    holdingRef.current = false;
    releaseRef.current?.();`);
    expect(
      source.match(/holdingRef\.current = true/gu),
      'one place arms the hold, and it is the resolved press',
    ).toHaveLength(1);
    expect(source).toContain("if (action === 'compare-run-checkpoint') holdingRef.current = true;");
    // And nothing decision-shaped is reachable from the release path.
    for (const verb of ['onApproveProposal', 'onRequestRevision', 'onStopRun'])
      expect(
        source.slice(source.indexOf('const release = useCallback')),
        `${verb} must not be reachable from a key release`,
      ).not.toContain(verb);
  });

  it('keeps the workspace supplying the hold rather than declaring it dormant', () => {
    const source = read(WORKSPACE);
    /*
      The RENAME lane measured this exact absence: the gate, both handlers and
      the `onKeyUp` binding were all missing, so the keystroke resolved to
      nothing and Half B's binding was dead code that every unit test agreed
      was correct. Only the supply site can prove otherwise, and only the
      browser scenario can prove it end to end
      (`tests/e2e/instant-local.agent-run.browser.spec.ts`); this is the cheap
      guard that fails first if the seam is dropped again.
    */
    expect(source).toContain('runCheckpointComparisonAvailable: instantGrant !== null,');
    expect(source).toContain('onCompareRunCheckpoint: auditionInstantCheckpoint,');
    expect(source).toContain('onReleaseRunCheckpoint: releaseInstantComparison,');
    expect(
      source.match(/onKeyUp=\{keyboard\.onKeyUp\}/gu),
      'the release half is bound, once, on the surface root',
    ).toHaveLength(1);
    expect(
      source.match(/onKeyDown=\{keyboard\.onKeyDown\}/gu),
      'and on the same element as the press',
    ).toHaveLength(1);
    // The key and the chip share ONE audition port and ONE restore, so the
    // two holds can never show different things or leave different residue.
    expect(source).toContain('onAuditionCheckpoint={auditionInstantCheckpoint}');
    expect(source).toContain('onReleaseCheckpoint={releaseInstantComparison}');
  });
});

/**
 * Clause 14 — CR7's reviewed-region strip (ADR 0073).
 *
 * The composite this strip approves is three native commands that duplicate a
 * layer, upload a pixel mask, and append an effect. ADR 0073's "Human region"
 * paragraph says a pointer-up stages and a labelled action accepts; this reads
 * the file and holds it to that, so the sentence cannot become decorative.
 */
describe('the touch-consent invariant (clause 14: the reviewed-region strip)', () => {
  const strip = surface('agentRun/workspace/CircleItReviewStrip.tsx');

  it('reaches the apply callback from exactly one labelled press', () => {
    // `onApply` appears in the props type, the destructure, and one onClick.
    // Anything more is a second route to a three-command mutation.
    expect(strip.match(/onApply/gu)).toHaveLength(3);
    expect(strip).toContain('onClick={onApply}');
  });

  it('gives Escape the cancel path and never the apply path', () => {
    const keyDown = strip.slice(strip.indexOf('onKeyDown={'), strip.indexOf('}}', strip.indexOf('onKeyDown={')));
    expect(keyDown).toContain("event.key !== 'Escape'");
    expect(keyDown).toContain('cancel()');
    expect(keyDown).not.toContain('onApply');
  });

  it('binds no hold, capture, or release vocabulary at all', () => {
    for (const banned of [
      'onPointerDown',
      'onPointerUp',
      'onPointerCancel',
      'onLostPointerCapture',
      'setPointerCapture',
      'onKeyUp',
      'setTimeout',
    ]) {
      expect(strip, `${banned} has no place on this surface`).not.toContain(banned);
    }
  });

  it('keeps every control a 44 px labelled button', () => {
    const buttons = strip.match(/type="button"/gu) ?? [];
    expect(buttons.length).toBeGreaterThanOrEqual(3);
    // One 44 px floor per rendered control, the unavailable state included — in
    // either spelling Tailwind renders identically (`min-h-11` is the 44 px step).
    expect((strip.match(/min-h-(?:\[44px\]|11)(?![\w-])/gu) ?? []).length).toBe(buttons.length);
  });
});

/**
 * CR8's readings live in a region of their own, beside CR1's listbox, and the
 * program's one temptation here is obvious: a sentence that has just told the
 * operator their highlights are clipping is exactly where a "Fix it" would
 * feel helpful. ADR 0074 answers it in words — a voice narrates and never
 * acts, and tapping one may only select a frame the owning lane has already
 * published. This reads the file and holds it to that.
 */
describe('the touch-consent invariant (clause 15: a voice is copy)', () => {
  const voices = surface('agentRun/workspace/CriticFrameVoices.tsx');

  it('names no program verb anywhere in its code', () => {
    // The one control that commits says so in its accessible name, and that
    // name is built by `copy.ts`'s shared helper — the verb belongs to the copy
    // module, not to a critic. A verb appearing in THIS file means a reading
    // grew an action, or a second label was assembled beside the shared one.
    for (const verb of [
      'Approve',
      'Apply',
      'Keep',
      'Undo',
      'Revert',
      'Decline',
      'Restore',
      'Rewind',
      'Stop',
    ])
      expect(voices, `${verb} is an action, and a reading is not one`)
        .not.toContain(verb);
  });

  it('renders the measured sentence as text, and the commit label only on the button', () => {
    // The reading paragraph's only child is the formatted voice. Interpolating
    // anything else there — a verb, a second label, a call to action — breaks
    // this, which is the mutation the lane's verification runs.
    expect(voices).toMatch(
      /data-critic-code=\{row\.code\}[\s\S]*?>\s*\{sentence\}\s*<\/p>/u,
    );
    // Both uses of the committing name are inside the one button element.
    const open = voices.indexOf('<button');
    const close = voices.indexOf('</button>');
    expect(open).toBeGreaterThan(-1);
    expect(close).toBeGreaterThan(open);
    const uses = [...voices.matchAll(/agentCriticFrameSuggestionNameV1\(/gu)];
    expect(uses).toHaveLength(2);
    for (const use of uses) {
      expect(use.index).toBeGreaterThan(open);
      expect(use.index).toBeLessThan(close);
    }
  });

  it('reaches an owning lane\u2019s commit through exactly one call, and never a run-history frame', () => {
    // `onCommit` appears twice: the structural member this component requires
    // of a frame descriptor, and the ONE call. A third occurrence is a second
    // route to somebody else's decision.
    expect(voices.match(/onCommit/gu)).toHaveLength(2);
    expect(voices).toContain('descriptor.onCommit();');
    // CR4's history frames carry a select-only commit whose meaning is "record
    // a rewind target", so CR8 renders them no control at all: the guard is in
    // the alternative selection AND in the render, and neither may go.
    expect(voices.match(/'run-history'/gu)?.length).toBeGreaterThanOrEqual(2);
  });

  it('adds no role of its own to CR1\u2019s chip host', () => {
    // § 3.2: CR8 changes none of the host's semantics. A button nested in a
    // `role="option"` is neither a real option nor a real button, which is why
    // the suggestions region is a sibling of the listbox and not inside it.
    for (const banned of ['role="option"', 'role="listbox"', 'role="alert"', 'aria-invalid'])
      expect(voices, `${banned} belongs to CR1's host, not to a reading`)
        .not.toContain(banned);
    expect(voices).toContain('aria-label={AGENT_CRITIC_FRAME_SUGGESTIONS_REGION_COPY}');
  });
});

describe('the touch-consent invariant (clause 16: the Guard line is copy)', () => {
  const GUARD = '../canvas/editor-coach-lazy/EditorGuardLine.tsx';
  const guard = surface(GUARD);

  /**
   * The copy module's own names, removed before the verb scan below.
   *
   * The one committing control is called `Approve <command label>`, and that
   * string is built by `EditorGuardLine.copy.ts` from the SHIPPED command's own
   * History label — so the identifier that calls it necessarily carries the
   * verb. Stripping exactly that identifier is what lets the scan ask the real
   * question: does a verb appear anywhere in this file that the copy module did
   * not author?
   */
  const GUARD_COPY_CALLS: readonly string[] = ['editorGuardApproveLabelV1'];

  it('is one labelled composite, and never an interruption', () => {
    // §5.2: a labelled focus-within group. `role="alert"` would interrupt a
    // screen-reader user mid-task for an advisory measurement about an edit
    // they made on purpose, and a second live region would break §5.3's
    // "the persistent count stays at five".
    expect(guard).toContain('role="group"');
    expect(guard).toContain('aria-label="Guard"');
    for (const banned of [
      'role="alert"',
      'role="listbox"',
      'role="option"',
      'aria-live',
      'aria-invalid',
    ])
      expect(guard, `${banned} does not belong on an advisory measurement`)
        .not.toContain(banned);
  });

  it('renders the status line as copy, and names no program verb of its own', () => {
    // The status paragraph interpolates the copy module and nothing else. A
    // verb, a second label, or a call to action written here would be the
    // Guard editorialising over a measurement it did not author — and it is
    // the mutation this lane runs.
    expect(guard).toMatch(
      /<p className=\{STATUS_CLASS\}>\s*\{offer\?\.staged \? editorGuardStagedLineV1\(offer\.commandLabel\) : props\.statusText\}\s*<\/p>/u,
    );
    const authored = GUARD_COPY_CALLS.reduce(
      (source, call) => source.split(call).join(''),
      guard,
    );
    for (const verb of [
      'Approve',
      'Apply',
      'Keep',
      'Undo',
      'Revert',
      'Decline',
      'Restore',
      'Rewind',
      'Stop',
      'Preview',
    ])
      expect(authored, `${verb} is the copy module's word, not this file's`)
        .not.toContain(verb);
  });

  it('reaches the commit only through the labelled press, and auditions everywhere else', () => {
    // Every pointer and focus path lands on `stage`, which displays a
    // candidate and can do nothing else; the ONE call to the caller's commit
    // sits behind the click handler's staged check. `AGENT_CRITIC_GUARD_
    // OFFERS_ENABLED_V1` ships false, so no control renders at all in this
    // build — which is exactly why the shape is pinned here rather than left
    // to the first release that turns offers on.
    expect(guard).toContain('onFocus={stage}');
    expect(guard).toContain('onPointerEnter={stage}');
    expect(guard).toContain('onPointerDown={approvePointerDown}');
    expect(guard).toContain('onClick={approveClick}');
    expect(guard.match(/props\.onCommit\?\.\(\)/gu), 'exactly one commit call')
      .toHaveLength(1);
    // A touch that has not yet staged auditions and returns; a click with no
    // prior hover or focus stages instead of committing. Both refusals are
    // load-bearing: without them one synthetic activation would apply an
    // adjustment nobody had seen.
    expect(guard).toContain(`    if (touchAuditionRef.current) {
      touchAuditionRef.current = false;
      return;
    }
    if (!offer?.staged) {`);
  });
});

describe('the touch-consent invariant (clause 17: the post-edit marks seat has one verb)', () => {
  const CONTEXT = 'agentRun/workspace/AgentWorkspacePeekContext.tsx';
  const WORKSPACE = 'agentRun/AgentRunWorkspace.tsx';

  /*
    CR6c (north-star §11.32). Clause 9 holds the run-history owner to identity
    alone, and its reason is that the window's settlement already reaches the
    strip through the shared chip host's ONE `primaryAction` slot. The post-edit
    marks seat has no chip host — the marks are pins on the photograph, not
    frames in a listbox — so its settlement has to live on the registration.

    That makes the registration a consent-adjacent surface for the second time
    in this program, and the guard is arithmetic rather than prose: exactly one
    function member, named `settle`, and in the workspace exactly one binding
    for it, to the retirement every other route already uses. A second
    settlement path — a `keep` that also resolves a review, an `undo`, a second
    `presentTransientCanvasMarks({kind:'clear'})` site — turns this red.
  */
  it('gives the look-marks owner identity and exactly one verb', () => {
    const source = surface(CONTEXT);
    const owner = source.slice(
      source.indexOf('export interface AgentWorkspaceLookMarksPeekOwnerV1'),
      source.indexOf('export interface AgentWorkspaceRingAssistPeekOwnerV1'),
    );
    expect(owner, 'the look-marks owner is a declared interface')
      .toContain("readonly kind: 'look-marks';");
    expect(owner.match(/=>/gu), 'exactly one callback member').toHaveLength(1);
    expect(owner).toContain('readonly settle: () => void;');
    // And it is the retirement verb, never a decision one. `Keep` is the
    // strip's LABEL — the post-commit verdict from § 4's verb table — but the
    // registration may not carry a second route to any of these.
    for (const verb of ['approve', 'keep', 'undo', 'revert', 'rewind', 'stop', 'apply'])
      expect(owner, `a \`${verb}\` member here would be a second decision route`)
        .not.toMatch(new RegExp('readonly\\s+' + verb, 'iu'));
  });

  it('gives the ring-assist owner identity and nothing else', () => {
    const source = surface(CONTEXT);
    const owner = source.slice(
      source.indexOf('export interface AgentWorkspaceRingAssistPeekOwnerV1'),
      source.indexOf('export interface AgentWorkspaceCreativeSessionPeekOwnerV1'),
    );
    expect(owner).toContain("readonly kind: 'ring-assist';");
    // cr7 § 3.4: `Use Selected Region` on the canvas's own candidate review is
    // the ring's single acceptance. Nothing here may become a second one.
    expect(owner).not.toContain('=>');
  });

  it('gives the creative-session owner identity and no execution verb', () => {
    const source = surface(CONTEXT);
    const owner = source.slice(
      source.indexOf('export interface AgentWorkspaceCreativeSessionPeekOwnerV1'),
      source.indexOf('export type AgentWorkspacePeekRegistration'),
    );
    expect(owner).toContain("readonly kind: 'creative-session';");
    expect(owner).toContain('extends AgentWorkspacePeekOwnerIdentityV1');
    expect(owner).not.toContain('=>');
    for (const verb of ['approve', 'keep', 'undo', 'revert', 'rewind', 'stop', 'apply'])
      expect(owner, `a ${verb} member would make the peek registration an execution route`)
        .not.toMatch(new RegExp('readonly\\s+' + verb, 'iu'));
  });

  it('pins the precedence order as data, and consults nothing else', () => {
    const source = surface(CONTEXT);
    expect(source).toContain(`const AGENT_WORKSPACE_PEEK_OWNER_PRECEDENCE_V1: readonly AgentWorkspacePeekOwnerKind[] = [
  'canvas-reply',
  'creative-partner',
  'creative-session',
  'run-history',
  'look-marks',
  'ring-assist',
];`);
    // One table, one reader. A second precedence expression anywhere would let
    // a handler pick a different owner than the Shell rendered for.
    expect(
      source.match(/AGENT_WORKSPACE_PEEK_OWNER_PRECEDENCE_V1/gu),
      'the table is declared once and read once',
    ).toHaveLength(2);
  });

  it('routes the seat’s Keep to the one existing retirement, and to nothing else', () => {
    // Scanned directly rather than added to `REVIEW_SURFACES`: the run loop is
    // a 12,000-line file whose handler vocabulary belongs to a dozen surfaces
    // it composes, and clause 1's whole-file ban is a claim about a component,
    // not about a coordinator. What is asserted here is this seat's own shape.
    const workspace = codeOnly(readFileSync(join(AUTOMATION_ROOT, WORKSPACE), 'utf8'));
    expect(workspace).toContain('settle: clearHotspotMarks,');
    // The strip's primary is that same callback, by identity: no wrapper, no
    // second effect, nothing chained behind it.
    expect(workspace).toContain('onClick={clearHotspotMarks}');
    // And the retirement itself stays the ONE place that clears the marks.
    expect(
      workspace.match(/presentTransientCanvasMarks\(\{\n {6}kind: 'clear',/gu),
      'exactly one marks-clear call site in the workspace',
    ).toHaveLength(1);
    // The seat's controls are labelled presses. No gesture vocabulary reaches
    // the strip at all — the pins on the photograph are the only pointer
    // surface this feature has, and they live in the canvas overlay.
    const strip = workspace.slice(
      workspace.indexOf('data-agent-look-marks-strip="true"'),
      workspace.indexOf('lookMarksPeekHost,\n              )'),
    );
    expect(strip.length, 'the strip is found in source').toBeGreaterThan(0);
    for (const banned of [
      'onTouchStart',
      'onTouchEnd',
      'onDoubleClick',
      'onPointerDown',
      'onPointerUp',
      'onPointerMove',
      'onKeyDown',
    ])
      expect(strip, `${banned} would put a gesture on the seat`).not.toContain(banned);
    expect(strip.match(/type="button"/gu), 'both controls are buttons').toHaveLength(2);
  });
});

/*
  CR8-evidence (north-star § 11.36) — the two seats cr8a-feed refused.

  A reading about a COMMITTED history state and a reading about a Look audition
  are the two places in this program where a measurement sits beside a control
  that reverses or applies something: the run-history group's own
  `Rewind to This Point…`, and Look's `Approve`. Clause 15 already holds the
  voices themselves to copy; this clause holds their two new SUPPLIERS to the
  same rule, because a supplier is where a reading would first acquire a reason
  to act — a history record that offered itself as an alternative, or a Look
  measurement that restaged the correction it was measuring.

  Neither file is added to `REVIEW_SURFACES`: the frames module is already
  there, and the Look surfaces have their own boundary contract. What is new
  here is the shape of what they publish.
*/
describe('the touch-consent invariant (clause 18: a reading supplies, it never acts)', () => {
  const frames = reviewSurface('agentRun/run/AgentInstantRunHistoryFrames.tsx');
  const controller = reviewSurface('agentRun/look/AgentLookController.tsx');
  const findings = reviewSurface('agentRun/look/AgentLookFindings.tsx');
  const workspace = reviewSurface('agentRun/AgentRunWorkspace.tsx');

  it('publishes every history reading as a history state, and no other kind', () => {
    const start = frames.indexOf('export function agentInstantRunHistoryFrameMeasurementsV1(');
    expect(start).toBeGreaterThan(-1);
    const body = frames.slice(start, frames.indexOf('\n}', start));
    // `run-history` is what the critic surface reads to refuse a frame both an
    // alternative and a control (clause 15's own third case). A record that
    // published any other `kind` would put a button under a committed state.
    expect(body).toContain("kind: 'run-history' as const");
    for (const other of ["'shipped-scale'", "'shipped-preset'", "'human-handle'"])
      expect(body, `${other} would make a committed state offerable`).not.toContain(other);
    // The projection is data. It reaches no callback of the group's at all.
    for (const callback of ['onCommit', 'onAudition', 'onInvoke', 'onConfirmRewind'])
      expect(body, `${callback} is an action, and a reading is not one`)
        .not.toContain(callback);
  });

  it('binds the history readings to the marked command, in one place', () => {
    // The pairing fence is called exactly once, at the mark — the one boundary
    // where the mutation checkpoint and the commit witness have proven whose
    // edit this was. A second call site would be a reading attached somewhere
    // that proof does not hold.
    expect(workspace.match(/agentInstantRunHistoryReadingV1\(/gu)).toHaveLength(1);
    const start = workspace.indexOf('agentInstantRunHistoryReadingV1({');
    const mark = workspace.lastIndexOf('const markInstantCommand = useCallback(', start);
    expect(mark).toBeGreaterThan(-1);
    expect(mark).toBeLessThan(start);
  });

  it('gives the Look measurement no route to a stage, a commit, or a preview', () => {
    const start = controller.indexOf('const measureAuditionedFrame = useCallback(');
    expect(start).toBeGreaterThan(-1);
    const body = controller.slice(start, controller.indexOf('\n  }, [previewOwnerToken]);', start));
    for (const name of [
      'stageAgentLookFixV1',
      'commitAgentLookFixV1',
      'previewTransientDocument',
      'presentMarks',
      'setStaged',
      'setStatus',
      'onApprove',
    ])
      expect({ name, reachable: body.includes(name) }).toEqual({ name, reachable: false });
    // Its one publication is the readings state, and nothing else.
    expect(body.match(/set[A-Z][A-Za-z]*\(/gu)).toEqual(['setLookFrameMeasurements(']);
  });

  it('names no program verb in either supplier’s published record', () => {
    /*
      Clause 15's rule, applied where the two new records are BUILT. A reading
      is a measurement, and the moment one of these bodies spells a verb it has
      either grown a label of its own or started assembling a call to action
      beside the copy module's — which is how a reading becomes an offer
      without any control being added anywhere.
    */
    const bodies = [
      ['the history projection', (() => {
        const start = frames.indexOf('export function agentInstantRunHistoryFrameMeasurementsV1(');
        return frames.slice(start, frames.indexOf('\n}', start));
      })()],
      ['the Look measurement', (() => {
        const start = controller.indexOf('const measureAuditionedFrame = useCallback(');
        return controller.slice(start, controller.indexOf('\n  }, [previewOwnerToken]);', start));
      })()],
    ] as const;
    for (const [name, body] of bodies)
      for (const verb of [
        'Approve',
        'Apply',
        'Keep',
        'Undo',
        'Revert',
        'Decline',
        'Restore',
        'Rewind',
        'Stop',
      ])
        expect(body, `${verb} is an action, and ${name} publishes a reading`)
          .not.toContain(verb);
  });

  it('forwards the Look readings to the one host and reads them nowhere else', () => {
    // Four mentions: the prop type, the destructure, and the two halves of the
    // single optional spread onto CR1's host. A fifth would be this component
    // deciding something from a measurement it is only meant to carry.
    expect(findings.match(/frameMeasurements/gu)).toHaveLength(4);
    expect(findings).toContain(
      '{...(frameMeasurements === undefined ? {} : { frameMeasurements })}',
    );
  });
});


describe('Creative Partner retains one labelled Keep and identity-only peek', () => {
  it('returns to legacy through presentation state and adds no action to the peek owner', () => {
    expect(surface('agentRun/workspace/AgentWorkspaceShell.tsx')).toContain("onLegacy={() => setSurface('legacy')}");
    const context = surface('agentRun/workspace/AgentWorkspacePeekContext.tsx');
    const owner = context.slice(context.indexOf('export interface AgentWorkspaceCreativePartnerPeekOwnerV1'), context.indexOf('export type AgentWorkspacePeekRegistration'));
    expect(owner).toContain("readonly kind: 'creative-partner';");
    expect(owner).not.toContain('=>');
    expect(owner.match(/readonly\s+\w+/gu)).toEqual(['readonly kind']);
  });
  it('keeps publication in the decision button and exposes no Keep in the status portal', () => {
    const status = surface('agentRun/creative/partner/AskCanvasStatus.tsx');
    const decision = surface('agentRun/creative/partner/AskDecisionSlot.tsx');
    expect(status).not.toContain('onKeep');
    expect(status).toContain('onClick={onRequestReview}');
    expect(decision.match(/onClick=\{keep\}/gu)).toHaveLength(1);
    const keep = surface('agentRun/creative/partner/useAskKeep.ts');
    expect(keep.match(/onKeep\(review\)/gu)).toHaveLength(1);
    expect(keep).toContain('if (!canKeep || !review || pendingRef.current === review.reviewId) return;');
    expect(keep).toContain('const result = onKeep(review);');
    for (const code of [status, decision]) expect(code).not.toMatch(/on(?:Touch|Pointer|DoubleClick|Drag)\w*=/u);
  });
});
