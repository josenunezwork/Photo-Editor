# UX108 — Saved Review Destination

Read first: AGENTS.md, PLAN.md and ux107-provider-key-status.md.
Baseline: clean codex/agent-engine-ux at f6a407c6; main remains b2ddd3c1.
Date: 2026-10-01. Root is the sole writer. Independent GPT-6.1 Sol Activity
discovery and architecture establish the source sequence; architecture,
adversarial and product/accessibility actual-source reviews are CLEAR.
All executable acceptance remains deferred under the owner's
“also dont test until end”.

## Evidence and implementation

seriesReviewController.showActivity starts a saved-record refresh while
retaining cached rows. A person can open a cached row during that read;
showReview retains its selected ID and sets phase saved-review. An admitted
refresh can report unavailable, reject, or return ready records that omit
that row. It replaces/clears savedReviews while preserving the selected ID
and phase; build then returns savedReview:null.

SeriesWorkspace previously required both saved-review phase and a non-null
record to return its recovery branch. Missing record therefore rendered the
current live setup or review, despite the selected saved destination.
Execution guards remained, but the displayed identity and controls were wrong.

Own only src/ui/automation/agentRun/creative/partner/series/SeriesWorkspace.tsx
and root records. Make the saved-review branch total for that phase:

- Keep the existing heading and recovery-scope paragraph.
- Preserve the valid saved body inside a fragment: detail, contact sheet,
  result review, filter handler and inert selection/inspection callbacks.
- A null record displays existing host-copy savedSeriesMissing through its
  import-free copy leaf. It says the review is unavailable, without asserting
  that stored data was deleted. The branch exposes no current work controls.
- Preserve the existing Activity button and controller.showActivity. Selection
  clearing and another read require that explicit navigation.

No controller/state/API/schema, runtime, resource or authority change. Preserve
data, Undo, consent, Stop revocation, provider boundaries, accounting and fixed
limits. No new copy, hook, focus intervention, DOM wrapper or reader migration.
The exact saved record title is not captured; the generic recovered heading
is the same as the existing valid branch. Capturing that title and distinguishing
unreadable storage from absent/uninterpretable rows remain separate presentation
choices. Do not retain vanished outcomes as newly confirmed records.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/creative/partner/series/SeriesWorkspace.test.tsx src/ui/automation/agentRun/creative/partner/series/seriesReviewController.test.ts
npm run verify:quick
npm run gate
```

Meaningful extensions remain unwritten/unrun in the existing controlled saved
outcome fixture. At the authorized end:

1. Load valid saved A and positively witness its Activity action and recovery.
2. Return to Activity, hold the next read, and open cached A while loading.
3. Settle unavailable, reject, or return ready records without A. Retain the
   recovered heading, unavailable status and Activity return; expose no current
   setup, preparation, Keep, Put Back, Stop or inspection action. Assert no new
   runtime preparation, review, publication or cancellation dispatch.
4. Use Activity explicitly; verify navigation, selection clearing and a new
   read. A successful updated A response keeps the existing valid projection.

Inspect native focus and status speech as the selected target body disappears.
The current browser recovery journey mostly exercises the Ask host's separate
saved-review body, so its success alone cannot qualify this SeriesWorkspace
overlap. Existing names/scopes and valid saved-review assertions remain.
No tests, checks, builds, browser/server work, installs or gates ran in UX108.
Native/storage scheduling, typing/source/docs and fixed combined emitted fit
remain unverified. One shared frozen-tree gate remains deferred to the authorized
end with the qualified runtime and limits.

## Outcome and continuation

The one-file destination repair is written. Independent architecture,
adversarial and Activity product/accessibility actual-source reviews are CLEAR,
with no correction or required reader migration. UX43–108 remain local/unqualified;
qualified main remains unchanged.

Context Start Fresh is the next functional candidate from UX107. Architecture
supports exact null installation through the existing acknowledging private
seam, preserving ordinary invalidation and refusal/Stop/source/publication
guards. Product design is GO; adversarial design review continues before
implementation. The narrowed design owns the context controller, private ContextHost
and ReturnAdapter, with types forwarded through the existing derived seam:

- Admit only the existing positive five-argument tuple or exact
  (null, null, [], null, null). Preserve a non-null private Selection ticket.
- Start Fresh retires its local epoch and marks busy, keeping inclusion/ticket
  and form input while asking the current Canvas owner for acknowledgement.
  Do not call shared invalidate before attempting the clear.
- Same-live-owner acceptance clears local inclusion and shows the fresh notice;
  refusal preserves it and retry feedback, and retired completion cannot clear
  newer busy state. Private null installation uses the acknowledging host path
  and existing changed cleanup; automatic invalidation retains its stale fence.
- ReturnAdapter calls its outward action only after awaited true. Existing
  controller readers need awaited Start Fresh and positive-tuple narrowing.
  Workspace session fixtures already derive the install type, with no new member.

The real Include → Start Fresh → context-free request witness, committing/
uncertain refusal, superseded owner, Stop/source state and spent-resource
acceptance remain unwritten/unrun. Recovery after automatic invalidation and
publication-specific button availability stay separate product questions.
Jobs recovery/notice ownership, captured-direction currentness and retained
busy-series review affordances remain separately queued in UX107.

## Local commit receipt

Staged product/changelog binary-diff SHA-256:
8142eb7b7229d3bae84cc1bfc966a89f326c1e4dcf40a7c376b41df03e04aa40
(SeriesWorkspace and CHANGELOG only). This is bookkeeping, not qualification.
Commit hooks are bypassed under the testing deferral; no main integration,
publication or acceptance is implied.

## Continuation note (2026-10-01)

UX109 writes the acknowledged Start Fresh seam and existing reader migrations,
with actual-source corrections for reset busy ownership and exact refresh ticket
identity. Expanded independent continuation designs are recorded in UX109.
All executable acceptance remains deferred; this note does not qualify UX108.
