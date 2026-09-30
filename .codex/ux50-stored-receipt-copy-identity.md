# UX50 — Stored Receipt Copy Identity

Read AGENTS.md, PLAN.md and UX47–UX49. Reuse the attached agent-engine-ux
worktree at clean local d8fec4f7. Root is the sole writer; independent GPT-6.1
Sol specialists own read-only design and review. The owner continues tasteful
UI/UX until Stop and says not to test until the end. Defer all tests, quick,
type/lint/docs checks, builds, browsers, servers, smoke, installs and gates.
Keep qualified primary main b2ddd3c1 unchanged; this slice stays local.

## Source evidence and accepted scope

AgentRunHistoryPanel uses one copyBusy boolean to prevent another clipboard
request while its current Copy is pending. Navigation remains available. Copy A,
return to the list and open B: B also says Copying Run Receipt even though only
A's receipt is being copied. This path is established by source inspection;
there is no rendered reproduction during this deferred-testing round.

Track the copied entry id as pending presentation instead of a boolean.
All entries remain disabled for Copy until that native request settles, but the
label distinguishes the visible entry's pending Copy from another receipt's
pending Copy. Use module-owned idle, copying and copying-another labels; the
other-entry label must not imply that B has been queued or will copy automatically.

Keep the existing state-derived admission and disabled rule, retaining pending
identity across navigation, Download, refresh and store replacement. The original
request clears it in the existing mounted finally. Preserve the
existing action-generation/selected-id feedback fences and per-gesture canonical
JSON, Download filename/cleanup, native clipboard helper and fallback. Change no
storage, deletion, comparison, replay, goal handoff, focus, History, Undo, consent,
Stop, provider or resource authority. This component is outside ADR 0068's large
file set; no new hook or execution entry point is needed.

## Ownership and deferred acceptance

Root owns the panel's Copy state/handler/label seam, a sibling receipt-label copy
module, the existing History fixture, changelog, this spec/index and PLAN.
Architecture design and adversarial source review are independent and read-only.

Prepare held Copy assertions for A → Back → B, both resolve and reject. B must
state that another receipt is being copied, retain disabled Copy, allow its
explicit Download and produce no B clipboard write or stale A feedback. After A
settles, B's idle action returns and its next explicit Copy uses B's exact JSON.
Returning to A while it is pending should show its own copying label. Preserve
the global lock across refresh/store replacement and unmount behavior. All
native keyboard/focus/announcements, clipboard fallback, existing History seams
and emitted bundle acceptance remain deferred until the owner authorizes testing.

All acceptance is unrun. The last qualified Agent Run headroom was only 0.29 kB;
no current fit or runtime qualification is claimed.

## Architecture design

Independent source design is GO. Stored entry ids are stable: append refuses an
existing id, while list decodes fresh entry objects and sibling-ledger updates
leave receipts intact. Compare by id so Refresh does not mislabel the same stored
receipt as another one. Copy has one private native button call site; retain its
existing state admission rather than add a programmatic lock or new ref without
an observed caller. Keep the current hook position, feedback guards and handlers.
Known source readers pin replay's lazy import and existing feedback wording;
those definitions remain unchanged. Dynamic reader/behavior qualification is
deferred and no runtime reproduction is claimed.

## Local candidate and source reviews

The existing Copy state now holds the pending entry id. It retains the prior
global disabled/admission rule, native handler and mounted release. A sibling
copy module owns all three idle/own/another labels. No new ref or hook is added.

Prepared resolve/reject assertions navigate between A and B, attempt disabled B
Copy, return to A, request B Download, settle A and explicitly copy distinct B
JSON. The Refresh fixture waits for a newly visible outcome card from the
same-id/same-receipt clone and two list reads before asserting the own-Copy label.
This supplies an observable replacement witness; all assertions remain unrun.

Independent architecture, product and adversarial source reviews are CLEAR.
They traced storage id semantics, the unchanged feedback/admission/focus seams,
known source readers and the held fixtures. No tests, checks, builds, browsers,
servers, installs or gates ran. Native behavior and emitted bundle fit remain
deferred; this local candidate is unqualified.

Product, fixture, copy module and changelog staged diff SHA-256:
b43fb0d03a1e75146cd5f5e4b19a34aa533f7c6346f787d26f7edf698e3c6552.
