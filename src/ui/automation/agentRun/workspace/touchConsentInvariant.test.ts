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

const HERE = import.meta.dirname ?? __dirname;
const AUTOMATION_ROOT = join(HERE, '..', '..');

/**
 * Blank comment prose, preserving line structure: block-comment interiors and
 * whole-line `//` comments become spaces; code — string literals included —
 * is untouched.
 */
function blankComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//gu, (block) => block.replace(/[^\n]/gu, ' '))
    .replace(/^[ \t]*\/\/.*$/gmu, (line) => line.replace(/./gu, ' '));
}

function reviewSurface(relativePath: string): string {
  return blankComments(readFileSync(join(AUTOMATION_ROOT, relativePath), 'utf8'));
}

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
  'agentRun/AgentConversationThread.tsx': ['onChange=', 'onClick='],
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
  'agentRun/workspace/AgentWorkspaceShell.tsx': [
    'onClick=',
    'onClose=',
    'onOpenChange=',
    'onRequestSheetMode=',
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
};

describe('the touch-consent invariant (clause 1: no gesture vocabulary)', () => {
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
    const source = blankComments(readFileSync(join(AUTOMATION_ROOT, REGION), 'utf8'));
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
    const owner = source.slice(
      source.indexOf('export interface AgentWorkspaceRunHistoryPeekOwnerV1'),
      source.indexOf('export type AgentWorkspacePeekRegistration'),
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
    expect(shell).toContain('const peekRequested = sheetPresentation && peekOwner !== null;');
    expect(
      shell.match(/agentWorkspacePeekOwnerV1\(/gu),
      'one precedence call site, so no handler can pick a different owner',
    ).toHaveLength(1);
  });
});
