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

/** Every review surface the invariant covers, keyed by repo-relative name. */
const REVIEW_SURFACES: readonly (readonly [string, string])[] = [
  ['agentRun/AgentDiffViewer.tsx', reviewSurface('agentRun/AgentDiffViewer.tsx')],
  ['agentRun/workspace/AgentWorkspaceShell.tsx', reviewSurface('agentRun/workspace/AgentWorkspaceShell.tsx')],
  ['agentRun/workspace/AgentWorkspacePeekContext.tsx', reviewSurface('agentRun/workspace/AgentWorkspacePeekContext.tsx')],
  ['../canvas/editor-coach-lazy/EditorGuardLine.tsx', reviewSurface('../canvas/editor-coach-lazy/EditorGuardLine.tsx')],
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
  'agentRun/creative/partner/AskCanvasStatus.tsx': ['onClick='],
  'agentRun/creative/partner/AskDecisionSlot.tsx': ['onClick='],
  'agentRun/workspace/AgentWorkspaceShell.tsx': ['onClose=', 'onRequestSheetMode='],
  'agentRun/workspace/AgentWorkspacePeekContext.tsx': [],
  'agentRun/AgentDiffViewer.tsx': ['onChange=', 'onClick=', 'onKeyDown=', 'onLostPointerCapture=', 'onPointerCancel=', 'onPointerDown=', 'onPointerMove=', 'onPointerUp='],
  '../canvas/editor-coach-lazy/EditorGuardLine.tsx': ['onBlur=', 'onClick=', 'onFocus=', 'onKeyDown=', 'onPointerDown=', 'onPointerEnter=', 'onPointerLeave='],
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
describe('Creative Partner retains one labelled Keep and identity-only peek', () => {
  it('returns to legacy through presentation state and adds no action to the peek owner', () => {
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
