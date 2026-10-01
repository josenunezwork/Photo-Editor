# UX124 — Pre-run Region Retirement

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux119-region-preparation-retirement.md / ux122-execution-region-retirement.md.
Baseline: clean 36a3cabe in codex/agent-engine-ux. Qualified main stays
b2ddd3c1. Date: 2026-10-01. One builder owns Workspace only, then returns
ownership to root. Independent GPT-6.1 Sol engine discovery, architecture and
adversarial source designs are GO. All executable acceptance stays deferred
under “also dont test until end”.

## Evidence and bounded goal

The remaining one-argument pre-run Mark uses default true opener currentness.
Library create/add can remain held after Clear, genuine document replacement or
workspace unmount, then publish target/advice/open state and timeline. Clear
can leave the same document mounted, and pre-run Mark can have no runDocument,
so existing execution predicates and run-only document clearing are insufficient.
Another busy Mark is currently ignored after handoffBusy renders; assigning a
new token before that refusal would newly retire a valid accepted preparation.

Keep a private exact pending pre-run preparation record until its own finally.
Retire its presentation at the existing Clear/document/unmount boundaries while
preserving ignored busy presses and already-issued Library records.

## Suggested implementation and ownership

Falsify each seam before editing; record deviations here. Own only
ui/automation/agentRun/AgentRunWorkspace.tsx. No existing reader migration is
identified if the four guarded run calls and one default pre-run call stay.

1. Add a private ref for { document: EditorDocument; retired: boolean } | null
   beside region opener refs. No new public hook, outcome or callback identity.
2. Preserve existing synchronous opener refusals. For pre-run, refuse another
   admission while the exact record remains pending, require mounted ownership
   and live document equal to captured currentDocument, then install its record
   before preparation can await. Do not require idle stage or null run ID;
   valid unlocked terminal/preview intake still supports Mark.
3. Compose the supplied/default callback with pre-run record identity,
   !retired, mounted and exact live document. Run callers retain their supplied
   currentness. Fence before advisory consumption/Library work and after target
   await, before both unavailable feedback and target/advice/open publication.
   Cover every admitted path with owning try/finally. Preserve original advice,
   target helper, grant/counter semantics and busy settlement.
4. Mark the record retired at stopOrClear entry before callback-bearing work
   and controller early return; at clearRunForDocumentChange entry for direct
   callers; in the document-identity effect after transient-branch exclusions
   and genuine changed detection, before preview/recovery early returns (only
   when the record's captured document differs); and at dedicated workspace
   teardown before its other cleanup. Companion-probe cleanup may rerun for
   dependencies and must not become a retirement boundary.
5. Retirement changes only retired. Keep the slot and shared handoffBusy until
   settlement; owning finally clears only its exact record. This permanently
   retires committed A→B→A while preventing old completion from releasing a
   successor. Same-render repeat Mark is refused before a second write begins.

Preserve valid current opening/unavailable feedback and settled Mark callbacks,
already-open pause cancellation, one-argument Mark and four guarded run calls,
SECTION MAP/dependencies, user data/Undo, consent/Stop/provider boundaries,
resource accounting and fixed limits. Issued Library writes may complete;
no cancellation, rollback or broader execution authority is implied. This is
bounded preparation correction in the existing large-file seam.

## Limits

This record alone does not retire Mark when same-document Prepare/Make It starts
or the goal changes. canMakeIt ignores handoffBusy and the opener captures its
reviewed goal. Do not claim all newer foreground gestures or place retirement
in generic invalidatePreviewAuthority. Already-open pause behavior, shared
handoff ownership across other lanes and broader foreground lifetime are
separate. No automatic cleanup of saved Library records.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/hooks/useRegionPause.test.tsx src/ui/automation/agentRun/hooks/useRegionPause.reviewedRun.test.ts src/ui/automation/agentRun/hooks/useRegionPause.preRunMark.test.ts src/ui/automation/agentRun/run/AgentRunIntakeRegion.test.tsx
npm run verify:quick
npm run gate
```

Meaningful extensions remain unwritten/unrun until authorized end acceptance:

- Hold create and add separately, then Clear/Stop, committed document switch
  including same-ID and A→B→A, unmount/Strict: no obsolete open/advice/failure.
- Uninterrupted current Mark opens; current unavailable feedback remains;
  unlocked terminal/preview Mark remains valid.
- Repeat Mark in same render and after busy render, including after retirement:
  accepted preparation stays intact or retired, with one admitted write and
  busy held until settlement. A fresh Mark then opens normally.
- Preserve transient-branch exemptions, settled rung/region behavior, issued
  Library records, grant/counters, typing/readers and combined fixed fit.
- Native focus/speech, touch, timing and foreground limits remain unqualified.

No tests, quick/type/lint/docs/source checks, builds, browser/server work,
installs or gates now. Main stays unchanged until one authorized shared gate
passes on the frozen combined tree.

## Outcome

Engine discovery, architecture and adversarial designs are GO. The Workspace-only
implementation adds sixty-eight lines and removes twenty-five, including advice
calculation moved under the owning try/finally. Final independent GPT-6.1 Sol
architecture, adversarial, product/accessibility and reader actual-source reviews
are CLEAR; no required correction, reader/mock migration or new cases/fixtures.
Four guarded run calls, one default pre-run call, settled Mark callbacks and
dependency/source pins remain. No executable qualification; UX43–124 remain
local/unqualified and main unchanged.

## Continuation

Jobs discovery identifies previously queued ordinary recovery focus as a
separate presentation ownership gap: after true admission/frame scheduling,
a newer exact Review may focus/consume and return its token to null before the
old generic frame. User typing/modal focus can also be displaced. A visit/attempt
owner, committed exact-transition retirement and protected focus are under
separate UX125 implementation and actual-source review; do not infer every held read succeeds, or a cross-instance
reopen failure (production close unmounts Jobs).

Durable-state, product and adversarial source designs are GO for a separate
historical Resume saved acknowledgement, with current row narration and
returned-record routing unchanged. A private announcement event is designed to
preserve distinct explicit feedback after shortening repeated copy; DOM change
does not guarantee speech repetition. Full Context reset still needs an owner
above project-controller replacement; its positive admission interval must
not publish an old included manifest after a separately acknowledged null reset.
These are source findings/designs, with their own implementation and end
acceptance pending.

## Local commit receipt

Staged product/changelog binary-diff SHA-256:
feb1cc6d9c9cf53434d5bbe8947f1f39c7ba73afacef3ece5a254b188f955f32
(Workspace and CHANGELOG only). This is bookkeeping, not qualification.
Hooks are bypassed under the owner's testing deferral; no main integration,
publication or executable acceptance is implied.
