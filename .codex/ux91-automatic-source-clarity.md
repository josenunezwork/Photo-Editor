# UX91 — Automatic Source Clarity

Read AGENTS.md, PLAN.md, UX90 and docs/agents/spec-authoring.md first.
Start at clean f6bfd8a1 in the attached agent-engine-ux worktree. Root is
the sole writer; independent GPT-6.1 Sol specialists read source. The owner
defers testing until the end: run no tests, quick/type/lint/docs/source checks,
builds, browser/server/smoke, installs or gates. Keep qualified main b2ddd3c1
unchanged and this resumed round local/unqualified.

## Evidence and goal

UX89/90 retain the automatic source prose for fresh review. The existing
sentence describes the conditional local fallback rule accurately for an
unlocked draft. A ready Gemini summary alone does not prove a defect.
Independent review initially recommends no correctness change on that basis.

The retained-source boundary supplies the narrower motivation:
resolveAgentRunSourceV1 resolves auto from current readiness, while
deriveAgentRunWorkspaceStateV1 keeps draftRunSource on the active source when
goalLocked. AgentRunIntakeRegion passes that source as effective, separately
from current companionReady. A provider failure updates readiness before
awaiting final local review/preview capture, so a live selector can still show
Gemini while the old note explains local fallback. Runs do not switch sources.
This is source evidence of possible presentation ambiguity, not observed UI.

Make the automatic-choice note name the same source as its summary, without
claiming availability, a switch, or a new provider-recipient guarantee.

## Suggested design, constraints and ownership

Add agentRunAutomaticSourceSentence(effectiveLabel) to existing
workspace/copy.ts. For a nonempty label return “Chosen automatically:
{effectiveLabel}.”; for an empty label return “Chosen automatically.”. Use
the already computed effectiveLabel under the unchanged automatic-note
condition in AgentRunSourceSelector. Record justified deviations here.

1. Preserve showCompanion && choice === 'auto', summary/name/test IDs,
   option descriptions, locality/key/recipient/review detail and readiness.
2. Preserve radios checked from retained choice, including none checked for
   auto, native form ownership, direct callbacks and disabled fieldset.
3. Add no state, hook, effect, resolver, transport, caller or source lock change.
   Keep consent/Stop, data/Undo, provider boundaries, accounting and fixed limits.
4. Root owns run/AgentRunSourceSelector.tsx, workspace/copy.ts, the existing
   selector and derived-state fixtures, CHANGELOG, this spec/index, appended
   PLAN and UX90's retained-finding disposition. Coordinators, resolver,
   derived-state production, callers and other readers stay unchanged.

## Readers and prepared acceptance

Independent GPT-6.1 Sol architecture, adversarial and product designs support
this bounded clarity change. The adversarial review retains its distinction:
the old conditional sentence is valid as a general fallback rule. No current
ready-state bug is inferred solely from the old words.

Three existing note queries read /chosen automatically/i; retain that prefix.
No exact old-sentence reader or source/SHA migration is identified. Summary
names, IntakeRegion mount/order and live-evaluator disclosure selectors stay
unchanged. Copy is already reachable in both host graphs. No new dependency,
lazy entry, editor command or authority is introduced. The source-selector
comment inventory remains unchanged. A separate radio-name candidate is
rejected: CreativePlanner owns a separate native form and already prepares
a surrounding-radio isolation witness; change neither name nor form.

Extend the existing companion presentation into local/Gemini rows across
companion and hosted variants. Require the actual expected summary label,
that label in the note as well as exact helper copy, no checked auto radio
and zero choice callbacks.
Rerender each with readiness flipped and the fieldset locked, preserving the
same effective source and note. Prepare a separate empty-visible-label seam
with neutral fallback and no invented browser provider. That defensive input
is not a production auto-to-BYO route: the unchanged resolver never selects
a browser provider automatically. Extend the existing pure derived-state
source-lock case to require retained Gemini while unavailable and retained
local source while readiness would resolve a fresh draft to Gemini. Keep
existing explicit/keyless absence, positive choice gesture, BYO privacy/locking,
resolver and native form-owner
fixtures unchanged and unrun. No style-mirror assertion or new fixture file.

```sh
npm test -- src/ui/automation/agentRun/run/AgentRunSourceSelector.test.tsx src/ui/automation/agentRun/run/runDerivedState.test.ts src/lib/automation/agent/local/agentLocalPlanner.test.ts src/ui/automation/agentRun/creative/planner/CreativePlannerWorkspacePanel.test.tsx
npm run verify:quick
npm run gate
```

At the authorized end, inspect actual local/Gemini automatic states and held
readiness transitions across companion/hosted variants, explicit selection,
BYO privacy and unchanged consent, native keyboard/speech/locking, narrow/
zoom wrapping and both callers' native form ownership. Use UX42's qualified
Node 24.20.0 runtime and one shared gate on the frozen combined tree, covering
verify/build/unit/default and Agent Run browser/census/budgets. Prior Agent Run
headroom was 0.29 kB; combined emitted fit remains unknown. Increase no budget.
Record reviews, unrun acceptance, actual case counts and the staged product/
changelog fingerprint; commit locally with hooks bypassed under the deferral.

## Limits

This note mirrors the current summary label; it does not repair or expand the
summary's source/transport binding. Normal production auto sources have a
visible local/Gemini label. Renderer fixtures and pure snapshots do not prove
an actual Workspace provider failure or native interaction. Speech, wrapping,
keyboard/source transitions, typing/source/docs and emitted fit stay unverified.
UX43–91 remain local/unqualified; qualified main stays unchanged.

## Implemented outcome

One helper in the existing copy module supplies the note from the same
effectiveLabel as the current summary. The empty-label sentence remains
neutral. The automatic mount condition, summary/name, options and detailed
provider/locality/key/review copy, native radios/form ownership, checked choice,
fieldset lock and direct callbacks stay intact. No state, resolver, source
locking, caller, execution, consent/Stop or resource change is added. Both
host graphs already reach the copy module; no new dependency or lazy entry
is introduced. No source/SHA/chunk migration or design deviation is needed.

The existing companion case becomes four companion/hosted local/Gemini rows.
Each requires the independently expected summary and label contained in the
note, exact helper copy, unchecked auto radios and zero callbacks. Rerender
flips readiness while retaining effective source and locking the fieldset;
the same note/summary and unchanged choice remain asserted. A separate
defensive empty-label case requires neutral note, empty summary, no hidden
browser-provider option/recipient and zero callbacks. Net four additional
cases are prepared in the existing selector file. The existing pure source-
lock case now requires unavailable retained Gemini and ready retained local;
no case is added there. All remain unrun. Renderer props/pure snapshots do
not qualify actual Workspace failure timing or native behavior.

Source-review refinements strengthen the note's independent label assertion
before/after readiness changes and rename one existing fixture comment to
“automatic-choice note”. Neither adds a case or changes product behavior;
comment counts remain unchanged. UX90's dated disposition selects its
retained finding while keeping its policy product unchanged.

Independent GPT-6.1 Sol architecture, adversarial and product/accessibility
actual-diff source reviews are CLEAR. No product correction is required;
the two fixture refinements above are applied. Reviews read source and
change no files. This is source clearance, not qualification.

All prepared and retained acceptance stays unrun. Actual Workspace failure/
readiness timing, native speech/keyboard/locking/form ownership, narrow/zoom
layout, typing/source/docs policies and fixed combined emitted fit remain
unverified. No test, check, build, browser, install or gate ran. Qualified main
stays b2ddd3c1; UX43–91 stay local/unqualified.

## Local commit receipt

Staged product/changelog binary-diff SHA-256:
5e63451be67aede50b44813f0da9a6f373142e265b6ad9ed5447e80b83721192
(run/AgentRunSourceSelector.tsx, workspace/copy.ts and CHANGELOG.md only;
prepared fixtures and planning records excluded). This is bookkeeping, not
qualification. Commit with hooks bypassed for this invocation under the
owner's testing deferral.

> **Follow-up disposition (2026-09-30):** UX92 selects the transport-binding
> limitation retained here. Fresh caller review finds that current offered
> route facts can remove or relabel a hosted source while its admitted run
> remains locked during final review. UX92 conditions only the two intake
> presentation props on a locked Gemini source, preserving current availability
> elsewhere and fresh drafting after terminal settlement. UX91's product is
> unchanged. Both slices remain local/unqualified with acceptance deferred.
