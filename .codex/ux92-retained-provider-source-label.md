# UX92 — Retained Provider Source Label

Read AGENTS.md, PLAN.md, UX91 and docs/agents/spec-authoring.md first.
Start at clean e9de5bd4 in the attached agent-engine-ux worktree. Root is the
sole writer; independent GPT-6.1 Sol specialists read source. The owner defers
testing until the end: run no tests, quick/type/lint/docs/source checks,
builds, browser/server/smoke, installs or gates. Keep qualified main b2ddd3c1
unchanged and this resumed round local/unqualified.

## Evidence and goal

UX91 mirrors the existing effective source label and explicitly leaves its
transport binding outside that slice. Fresh source inspection finds the
caller mismatch. Workspace retains source/transport before dispatch, and
deriveAgentRunWorkspaceStateV1 retains draftRunSource while goalLocked.
IntakeRegion receives that source but the current providerTransportKind and
providerSourceOffered. It uses the latter two only for SourceSelector's label
and visible options. Failure clears the current route before awaiting final
local review after a confirmed mutation. During an actual pending capture,
the admitted hosted Gemini source can therefore lose its option/summary or
be labeled as companion. This is source evidence, not a runtime observation.

Keep that locked Gemini source and admitted transport visible during review.
Unlocked drafting must continue to describe currently available sources.

## Suggested design, constraints and ownership

Condition only the two existing props at Workspace's IntakeRegion mount.
Use the exact predicate goalLocked && draftRunSource === 'gemini': retain
activeProviderVariant for transport presentation and keep the Gemini option
present. Otherwise pass the current transport and offered-source flag as
before. Record justified deviations here.

1. Do not condition transport on goalLocked alone: activeProviderVariant is
   null for local/BYO runs, while a current hosted option may still be offered.
   Those runs must retain the current offered option's hosted label.
2. Leave current readiness, fresh eligibility, all other consumers of
   providerSourceOffered/providerTransportKind and exact run admission intact.
   This adds a disabled display of the retained source, never availability or
   authority. Keep terminal draft behavior, exact-route continuation guards,
   consent invalidation, provider bindings, Stop, data/Undo and accounting.
3. Preserve Selector/IntakeRegion APIs, markup, option descriptions, summary
   names/test IDs, radio choice/form ownership, fieldset locks and callbacks.
   Add no state, effect, resolver, new dependency, lazy entry or budget change.
4. Root owns Workspace's two intake prop expressions, existing hosted-source
   fixture, CHANGELOG, this spec/index, appended PLAN and UX91 disposition.
   Derived-state production, selector, intake, transport/coordinator and other
   consumers stay unchanged.

## Readers and deferred acceptance

Independent architecture, adversarial and product designs are GO for the
corrected retained-Gemini predicate. Adversarial review rejects the broader
goalLocked-only transport override before implementation because it would
relabel offered hosted options during local/BYO runs. The supported path is
failure followed by held post-mutation capture; Settings disables Recheck
during a live controller, so no in-flight Recheck gesture is claimed.

No exact prop-expression, source/SHA, summary selector or chunk-pin migration
is identified. IntakeRegion consumes these two props solely for selector
variant/option display. Other mounts/consumers remain unchanged. Existing
terminal hosted failure expects fresh Local drafting and must retain that
expectation. Existing derived-state source/transport witnesses support the
producer boundary. No editor command or authority is added.

Prepare an existing-file mounted Workspace witness that first confirms a
mutation, then rejects a hosted turn and holds the final-review capture.
Require the exact hosted summary/name/automatic note, hosted option and
unavailable detail while locked, inert source controls, retained document/
history and zero companion dispatch. Release the capture and require current
local drafting after terminal settlement. An initial-turn failure without
a mutation cannot witness this interval: the final-review helper returns
before capture. Prepare the offered-hosted option under a locked local run
and retain existing BYO and exact-route continuation fixtures. Ports may be
mocked, and the report must say which. Add no style-mirror assertion.

```sh
npm test -- src/ui/automation/agentRun/AgentRunWorkspace.hostedSource.test.tsx src/ui/automation/agentRun/AgentRunWorkspace.test.tsx src/ui/automation/agentRun/run/runDerivedState.test.ts src/ui/automation/agentRun/run/AgentRunIntakeRegion.test.tsx src/ui/automation/agentRun/run/AgentRunSourceSelector.test.tsx
npm run verify:quick
npm run gate
```

At the authorized end, inspect held hosted/companion failures after real
mutations, no-companion hosted-only builds, locked local/BYO with a separately
offered hosted route, terminal fresh drafting, exact-route continuation,
keyboard/speech, native disabled controls, narrow/zoom and unchanged consent/
Stop/Undo. Use UX42's qualified Node 24.20.0 runtime and one shared gate on
the frozen combined tree, including verify/build/unit/default and Agent Run
browser/census/budgets. Prior Agent Run headroom was 0.29 kB; combined emitted
fit remains unknown. Increase no budget. Record actual source reviews, unrun
acceptance, case counts and product/changelog fingerprint; commit locally
with hooks bypassed under the owner's deferral.

## Retained findings and limits

Separate discovery finds proposal feedback and provider consent detail naming
Gemini on OpenAI runs; a fresh recipient-copy slice must inspect the existing
providerRecipientCopy debt pin and production feedback transport before edits.
AgentDiffViewer separately declares a vertical slider while pointer/value
movement is horizontal. Retain both for separate bounded review; neither is
included here. Native timing/speech/locking/layout, actual recovery and
typing/source/docs/emitted fit remain unverified. UX43–92 remain local/
unqualified; main stays unchanged.

## Implemented outcome and source review

Only Workspace's two existing intake prop expressions change. The exact
locked-Gemini predicate retains activeProviderVariant and provider-option
display. Local/BYO and unlocked drafts receive their current route facts.
Every other consumer of the current route/offer flag remains unchanged.
Selector/IntakeRegion APIs, detailed unavailable copy, current readiness,
native fieldset lock, direct callbacks, source resolution and exact-route
continuation/admission stay intact. No state, hook, effect, dependency, lazy
entry, command, authority or resource change is introduced. No reader/pin
migration or design deviation is required; the broad condition was corrected
during design before any product edit.

The existing hosted-source fixture permits a typed CanvasActions override
while preserving its defaults. One new mounted Workspace case prepares the
real layer-property executor/store/history path: require an actual 0.5 opacity,
new document/revision and one added Undo command, explicitly consent/continue,
then reject hosted turn two. Only its post-failure snapshot is held, with a
positive entered count before retained-label assertions. The case requires
the exact hosted summary/name/automatic note/option, unavailable detail,
locked goal and disabled source fieldset, inert local-radio gesture, retained
document/history and no companion dispatch or extra hosted request. Release
requires current Local drafting, historical Hosted Settings, retained history
and actual Undo to the original object. Finally releases the held snapshot.

The existing selected-local case now enters pending local proposal review,
then requires its disabled selector to keep the separately offered Hosted
option named Hosted. This guards the rejected broader predicate. Net one
additional case in one existing fixture file is prepared; all acceptance is
unrun. Workspace, local mutation, model/history and Undo are real code paths;
provider/status, PNG capture, digest and reverted-preview ports are simulated.
This supplies no native pixels, provider failure or timing qualification.
Existing terminal-failure/current-draft and exact-route continuation cases
remain unchanged, as do BYO/selector/derived-state fixtures.

Independent GPT-6.1 Sol architecture, adversarial and product/accessibility
actual-diff source reviews are CLEAR, with no product or fixture correction.
Reviews read source and change no files. Source inspection of the real
commitDocumentChange Undo closure supports the original-object assertion.
UX91's dated disposition selects its retained limitation while keeping that
slice's product unchanged. This is source clearance, not qualification.

All tests/checks/builds/browser/installs/gates remain unrun. Actual recovery/
capture timing, hosted-only builds, native disabled control/speech/focus and
layout behavior, local/BYO regressions, Stop interactions, typing/source/docs
and fixed combined emitted fit remain unverified. UX43–92 stay local/
unqualified; qualified main remains b2ddd3c1. Wrong recipient feedback/consent
detail and wipe orientation stay separate retained findings.

## Local commit receipt

2026-09-30 follow-up: UX93 selects the retained wipe orientation finding as
a one-attribute accessibility correction. UX92 product and prepared fixture
remain unchanged. OpenAI recipient feedback/consent detail stays retained.

Staged product/changelog binary-diff SHA-256:
6d05c11cd842b2fb94055a2f701797cbcc22d4a9967e39a2a37ad617fb1d4251
(AgentRunWorkspace.tsx and CHANGELOG.md only; prepared fixture and planning
records excluded). This is bookkeeping, not qualification. Commit with hooks
bypassed for this invocation under the owner's testing deferral.
