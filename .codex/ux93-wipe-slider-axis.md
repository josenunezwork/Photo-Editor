# UX93 — Wipe Slider Axis

Read first: AGENTS.md, PLAN.md and ux92-retained-provider-source-label.md.

## Scope and baseline

Bounded accessibility correction for comparing an edit with its original.
Baseline: clean codex/agent-engine-ux at 011617b1. Root is the sole writer;
independent GPT-6.1 Sol architecture and product designs are GO. Qualified
main remains b2ddd3c1. The owner's “also dont test until end” defers all
tests, checks, builds, browser activity, installs and landing gates.
Root owns AgentDiffViewer.tsx, CHANGELOG.md, PLAN.md, this indexed spec and
UX92's dated disposition. All specialist reviews are read-only.

## Evidence and implementation

AgentDiffViewer.wipeFromClientX computes a percentage from clientX, the
stage's left edge and its width. The handle's left position and image
boundary move horizontally; its cursor is east/west resize. The existing
aria-orientation="vertical" describes the painted separator's shape instead
of the slider's movement. This is source evidence; native speech has not
been observed.

Change only that attribute to "horizontal". Preserve the divider, accessible
name/value text, 44px handle, focus treatment, pointer capture/cancellation,
Left/Right and Up/Down aliases, Shift steps, Home/End and 0–100 clamping.
The shared component reaches result review through AgentConversationThread
and deferred milestone review through DeferredMilestoneReview. No copy,
state, API, dependency, execution, consent, Stop, provider, resource, data or
Undo change is needed. Fixed emitted limits remain binding.

No orientation reader or source-pin migration was identified. The
touch-consent reader owns slider role and handler placement, which remain
unchanged. Other controls' orientation is outside this correction.

## Deferred acceptance

Add no fixture for this reversible attribute correction. Existing
AgentDiffViewer.test.tsx cases cover arrows, Shift, endpoints, clamping,
unrelated keys, pointer X mapping and image clipping. Existing
legible-runs-and-looks.agent-run.browser.spec.ts exercises real keyboard
comparison with unchanged history/request counts. Existing
touch-agent-run.browser.spec.ts exercises horizontal drag and endpoint
target visibility. All remain unchanged and unrun.

At the authorized end, inspect native accessibility orientation and speech,
focus visibility, both review surfaces, keyboard aliases, pointer/touch
lifecycle and endpoint target width. Existing automated cases do not prove
native assistive-technology announcements.

Deferred commands:

```sh
npm test -- src/ui/automation/agentRun/AgentDiffViewer.test.tsx src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts
npm run verify:quick
npm run gate
```

Run one shared landing gate on the frozen combined tree once authorized,
using the qualified Node runtime and unchanged budgets. Historical Agent
Run gzip headroom is 0.29kB; current combined fit is unknown.

## Outcome

The attribute correction and indexed records are written. Independent
GPT-6.1 Sol adversarial and product/accessibility actual-diff source reviews
are CLEAR. Root corrected incidental indentation before clearance; no
behavior correction or design deviation was required. Native speech/interaction, typing,
source/docs acceptance and combined emitted fit remain unverified. No
acceptance or gate ran; UX43–93 remain local/unqualified. OpenAI recipient
feedback/consent detail remains a separate retained finding.

## Local commit receipt

2026-09-30 follow-up: UX94 selects the retained OpenAI recipient disclosure
finding and the related pre-dispatch feedback status. UX93 product remains
unchanged and unqualified; no acceptance ran.

Staged product/changelog binary-diff SHA-256:
d53c5560df5530503dac190fa0d8a157141e6201f3e587919fc0788e92848253
(AgentDiffViewer.tsx and CHANGELOG.md only). Bookkeeping supplies no
qualification. Commit hooks are bypassed under the owner's testing deferral.
