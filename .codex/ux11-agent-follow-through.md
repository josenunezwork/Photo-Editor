# UX11 — Agent request follow-through

Read `AGENTS.md`, `PLAN.md`, `docs/agents/automation-contracts.md`,
`docs/agents/e2e-discipline.md`, and `docs/agents/spec-authoring.md` first.

## Baseline and observed friction

The owner asked to continue improving the agentic experience after UX10. Start
from clean local main `fcc2eb41` (UX10's executable source `6d1264f9` passed the
complete Node 24.20.0 gate). Root works in the existing isolated preview checkout,
`/private/tmp/pe-agent-experience-20260919`, branch
`codex/agent-follow-through-20260919`. Each implementation writer gets its own
worktree and copy-on-write dependencies. No push is requested.

At 1280 × 720 the local Instant intake says to add the current document to a
Library project but supplies no route. Source inspection confirms that opening
the Project Hub hides, rather than unmounts, the Agent workspace; the existing
Projects screen owns project choice and Add Current Document. Its Start screen
owns opening or creating a document. The provider setup action already opens
and focuses the run-source disclosure; the marker callback in the workspace is
not a broken user action.

The previous review also identified a possible async semantic-region acceptance
race in `CircleItCandidateHost`: token consumption awaits, then reads the latest
acceptance callback. Reproduce before changing it. A candidate from a previous
review must never be accepted into a later review after redraw, cancellation,
document replacement, or unmount.

Root's reviewed local walkthrough additionally found that a newly prepared
exact preview and consent can land below the current viewport, while focus is
on the body. The prepared review will receive the existing protected focus handoff, with
Prepare restored only on failure. Typing and nested focus layers retain focus
and the existing Review waiting notice provides a route back. No review or
execution authority changes.

## Ownership and constraints

1. Blocker navigation: a Terra writer owns `AutopilotPanel`, its copy/tests,
   `AgentRunIntakeRegion` and tests. Root owns the dedicated next-action browser
   spec and wires the final optional action in `AgentRunWorkspace`. Known missing
   document and missing Library project states may expose a navigation-only
   action. Opening a destination must preserve the goal and Pace; it must not
   create a document/project, persist pixels, grant admission, or start a run.
2. Semantic region acceptance: architecture identifies a deterministic repro
   and the smallest ownership fence before a separate writer touches
   `CircleItCandidateHost.tsx` and its tests. Preserve exact document binding,
   token consumption and all native publication gates. A stale asynchronous
   completion must not publish or alter the newest review's status.
3. Review clarity: a Terra writer owns `AgentRunStreamRegion`,
   `AgentRunStreamPresentation`, their copy/tests and `agentBriefAttachmentDisclosure`.
   Empty references use concise factual copy; a preview without a run offers
   Discard Preview; known mechanical failures expose one recovery action row.
   Every prepared preview renders its review heading above the image.
4. Project Hub entry: a Terra writer owns `libraryStore`'s ephemeral landing
   state and tests, `ProjectHub` and its landing/fixture tests. Explicit section
   navigation consumes the fresh-boot adaptive choice; remounts preserve it.
5. Root owns `AgentRunWorkspace` composition, the goal-composer integration
   tests, the next-action browser spec, this record, indexes, PLAN, changelog,
   manual, browser judgment, serial integration, and the combined gate.
   Preview focus reuses the existing named registry and protected-decision
   notice; prerequisite actions are typed props into the intake satellite.
   These are composition changes, with no new coordinator-owned subsystem.

Use existing copy modules and theme tokens. Preserve explicit review, Stop,
provider recipient, fixed budgets, history and original/output semantics. No
new provider or generic execution authority, no paid model calls, no budget
increases, no source moves or broad coordinator refactor. Any large-file growth
follows ADR 0068's satellite/closure rule.

## Verification

Each coherent slice runs `npm run verify:quick` on Node 24.20.0 before its commit.
The runtime lives at `/Users/josenunez/Documents/Photo Editor Refactor Followups 2026-09-09/tools/node24/bin`;
prefix PATH explicitly. Defect regressions must fail against the unfixed source
or a meaningful controlled mutation. Browser runs are serialized by root,
on frozen source and the actual public paths. No edits during a browser suite.

Root verifies desktop and phone next-action navigation, preserved request and
Pace, truthful review state, and any async defect's cancellation cases. Run
`npm run gate` once on the combined frozen tree; record its final line and every
step. Integrate into local main only when green. Native VoiceOver, physical
touch and live model quality remain separate from fixture-driven verification.

## Integration findings and focused evidence

- Manual preparation's existing focus regression fails against the UX10 source:
  the review receives no focus. The fixed goal-composer suite covers successful
  review, failed capture and protected typing with a focus-only return.
- Visual review showed that nearest scrolling left the preview below the fold,
  while unrestricted start scrolling moved the outer editor. The named focus
  helper now supports a containing panel for these review requests. Unit tests
  prove outer scroll is untouched; the browser case pins outer scroll and
  requires both the heading and preview image in view.
- Review requests now carry the exact preview generation. Hard invalidation
  clears them, unrequested capture does not inherit them, and Stop's explicitly
  retained post-commit generation retains its review handoff.
- Deferred semantic acceptance regressions cover Draw Again with unmount,
  cancellation, ring/callback replacement and changing the selected candidate.
  Removing the epoch fence reproduced stale publication in all three original
  cases; changing the candidate reproduced it before the follow-up fix.
- Known mechanical failure actions are tested with intake and stream together:
  exactly one preparation, one Clear and one primary marker. The preparation's
  accessible description points to the visible retry facts.

> **DEVIATION (integration, 2026-09-19):** opening the existing Projects destination
> was assumed sufficient. The new browser test showed that ProjectHub's remount
> reran its component-local adaptive default, replacing explicit Projects with
> Start in an empty Library. The inverse direction also follows from the source.
> The Hub writer moves that one-shot choice to ephemeral Library state so explicit
> navigation wins and fresh-boot adaptation remains. No persistence, pixels or
> authority are added.

The first desktop browser attempt also reached an unsettled Ask handoff; the
new scenario now waits for the existing composer-ready signal before navigation.
This fixture correction is separate from the reproduced Project Hub defect.

The corrected next-action browser spec passes both 1280 × 720 and 390 × 720:
Start with no document; create a document explicitly; open Projects; return with
the same goal/Pace; prepare an unchecked exact preview; focus the visible heading
and image without outer-editor scroll; discard without document/History changes.
The retained-Stop focus extension also failed with unconditional request revocation
and passes when the proven retained generation keeps its handoff.

## Landing-gate investigation

The first Node 24.20.0 full gate on executable `76cfe535` passed static/build,
1,519 unit files (19,169 passed, 32 skipped), and all 175 editor browser cases.
It stopped with 260/261 Agent Run cases passing: the standing-brief queue-position
case did not show its neutral notice after the second publish click. The unchanged
full rerun produced the same result. UI census and bundle budget did not run in
either attempt. The logs are `/private/tmp/ux11-gate.log` (15m51s) and
`/private/tmp/ux11-gate-repeat.log` (15m56s).

The isolated case passed on both candidate (9.2s) and clean baseline `fcc2eb41`
(9.4s). The two-case file repeated five times passed 10/10 on candidate (22.8s)
and baseline (22.5s). These comparisons do not establish a candidate regression
or a baseline flake. Both click targets were enabled in the preserved failure
trace, while the hidden legacy composer finished its first mount and consumed
the original brief during the second pointer sequence. A missed event during
that commit is an inference, not a reproduced mechanism.

The queue-position browser case now waits for the exact first brief in the
preserved hidden composer before issuing its second publish gesture. This is a
semantic settlement signal: its goal update has already marked the composer
occupied. The neutral-position, Hub-visible and no-visible-workspace assertions
remain unchanged. Unit coverage separately pins pending-mailbox and occupied-
composer queuing. No product authority, retry, timeout or click-forcing changes
are made. Final combined qualification follows with the owner's parallel app
improvement request; this record does not claim a green landing yet.

With the explicit settlement assertion, the same two-case file repeated five
times passes 10/10 in 22.2s. The required quick gate passes typecheck and lint;
there are no unit files attributed to this browser-test/prose-only follow-up.

## Final qualification with UX12

UX11 is complete in the combined frozen source
`97b3860c4165dfaa525256a84d00368ceca4203b`. Node 24.20.0 `npm run gate` passes
all stages in 18 minutes 31 seconds: static/build checks, 1,527 unit files
(19,242 passed, 32 skipped), 184 editor browser cases, 262 Agent Run browser
cases, the five-viewport census without baseline differences, and every
unchanged bundle limit. The full Agent Run run includes the corrected standing
brief settlement assertion and both UX11 follow-through browser cases.

The receipt is `/private/tmp/ux12-gate-qualified.log` and ends in
`GATE_RESULT=GREEN`. UX12's specification records the intermediate gate
failures and their bounded test corrections. This receipt changes no executable
source; no remote push is requested or performed. Native VoiceOver, physical
touch, native browser zoom and live providers are not newly qualified.
