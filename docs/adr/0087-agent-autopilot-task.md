# 0087 — Autopilot Task Grants and Editable-Copy Output

## Status

Superseded 2026-11-13 by [ADR 0101](0101-ask-only-ai-surface.md) for the retired reviewed-run workspace and Autopilot. The text below records the earlier decision.

Accepted for implementation, 2026-09-12, under the owner's explicit request for a
one-prompt autonomous mode. Symbol AP-A is assigned 0087 by the committed
[AUTOPILOT1 program schedule](../../.codex/autopilot1-one-prompt-mode.md#architecture-and-adr-schedule).
Root reconciled the existing programs and reservations before this assignment;
siblings may not reuse it. Product runs require their own initial submit.

## Context

Reviewed Agent Run accepts broad model cognition but requires literal goal/value
proof, proposal decisions and renewed preview consent. Creative Partner's Finish
for Me prepares a narrow creative draft and requires Keep. Neither currently
delivers the requested experience: one task, delegated routine choices, a visible
editable result without further approval controls.

Autopilot is a distinct task posture. It reuses the typed Agent Run proposal,
observation, checkpoint, executor, journal and verification machinery. It does
not rename Instant or simulate a human clicking the reviewed workflow.

## Initial submit and scope

The compact intake identifies the current photo or a new default canvas, the
selected local/model source, and the fixed allowance. For a provider, it names
the configured route/provider/model and discloses sharing the submitted prompt,
existing provider-safe document metadata, and bounded current/result previews
with that recipient. It states that provider charges may apply. The existing
preview byte, dimensions, image-part and credential restrictions remain.

The Make It gesture grants one task. It covers preparing a new editable output,
choosing schema-valid creative parameters and compatible observed targets,
executing supported local operations, inspecting results, and retaining the
output automatically. It does not grant authority to another task, recipient or
document. Selecting the mode, entering a key or restoring history alone grants
nothing. Changing the goal or source requires a new initial submit.

The V1 ceilings are 24 turns, at most two provider requests per turn, 8 mutation
attempts, 12 visual observations and 6 minutes of active runtime. Request count
copy derives from the actual turn/request ceiling. Counters are spent before
their asynchronous boundary; failures do not refund them. Same-run checked
revert consumes a mutation attempt. No retry follows an uncertain commit.

## Closed authority grammar

An opaque memory-only task grant is backed by private module state. JSON,
deserialization, copied records and provider text cannot mint or revive it. It
binds the initial goal digest, run identity, execution epoch, original provenance,
exact output document identity/generation/revision, operation-policy snapshot,
source/recipient, fixed counters and expiry. It is never persisted or sent to a
provider.

Each proposal requires a derived exact-call proof tied to its tool, canonical
arguments, action identity/digest, observed output/target and live grant. The
proof may replace only the explicit goal-language/value requirement in the local
execution policy. Structural parsers, forbidden fields, enums/numeric bounds,
capability availability, target compatibility, selection/resource rules, memory
admission, locks, revision/currentness, no-op detection, checkpoints, receipts
and commit witnesses remain mandatory. Proofs cannot authorize a second or
different call. Every asynchronous continuation rechecks cancellation/currentness.

The pinned operation envelope contains inspection, non-destructive effects,
portable looks, provider-safe photo actions, layer properties, supported layer
stack/style operations, selection algebra, layer transforms, raster layer flips,
canvas sizing and whole-document geometry, text creation, layer-mask authoring,
and reverting the immediately preceding same-run change. The implementation
pins exact tools/actions within these classes. Catalog growth does not widen it.

There is no generic command, script, shell or browser capability. File open/save,
export/download, clipboard, unrelated document access, Cloud backup, publication,
account changes, payments, provider connection/setup, scheduled jobs and project
fan-out remain outside the grant. Existing manual/reviewed-local spatial
capabilities do not become autonomous merely because the model requests them.

Persisted Block remains absolute. The initial Autopilot submit temporarily
satisfies a stored Ask decision only for this live grant; it does not rewrite
the stored policy. Unreadable or invalid policy refuses admission. Ordinary
reviewed, Instant, plan and Creative Partner modes retain their current policy.

## Output and original preservation

Before model mutation, a native transition publishes a new unsaved editable tab.
With an original, independently clone its model/buffers and GPU raster/mask
resources, remapping identifiers and preserving groups, effects, clipping,
selection and working precision. No flattened PNG or Library recovery snapshot
may stand in for this copy. Without an original, use the editor's ordinary new
canvas defaults. Existing 24-tab and per-tab/aggregate byte admission applies.

The output starts with separate history and no source file handle, savepoint or
write-back destination. Copy creation uses exact transition/rollback evidence,
reverse cleanup of owned allocations and quarantine on uncertain publication.
After creation, ordinary Agent Run executes against this active output. The run
does not claim a long-lived strict isolation token: existing active-document
fences and immediate revocation on document switch, foreign edit or replacement
protect its exact execution scope. The original is not an execution target.

A successful or partially successful run retains the output tab with its own
ordinary Undo history. No final Keep or Approve is required. Returning to the
original or undoing an output edit does not change the original's history.
When preparation fails before publication, dispose only proven owned resources.
When publication is uncertain, retain and quarantine rather than retry, undo or
delete potentially published state.

## Cognition, progress and settlement

An optional request teaching field identifies Autopilot to the configured model.
It permits sensible schema-valid creative choices and asks for useful bounded
work without clarification. It is informational and cannot replace the local
grant. The reviewed request remains byte-compatible when that field is absent;
its stricter system instructions remain. Deterministic on-device support is
described truthfully and is not evidence of arbitrary model understanding.

The existing observe → propose → checked edit → fresh visual evidence loop
continues automatically inside the grant. Plans and per-step decisions must fit
the same closed envelope and remaining budget; they do not expand it. New fresh
previews remain tied to the exact output and original recipient before dispatch.
Unsupported requests become terminal information or a truthful partial outcome.
The UI never labels an unchanged or unchecked result as completed.

Progress is factual stage/tool activity, with a reachable Stop control. Stop
revokes the grant synchronously before aborting transport and invalidating the
execution epoch. It prevents all future requests and commits; an already-entered
atomic synchronous commit may settle and is reported honestly. Unmount, reload,
expiry, source/target/recipient drift and uncertainty also revoke. Recovery never
reconstructs executable authority from a receipt or job.

Settlement records the authorization basis `autopilot-initial-submit`, actual
completed/partial/stopped/unsupported/failed/uncertain outcome, bounded counters,
output identity and final local evidence. Detailed raw prompts, provider keys,
model reasoning, pixels and the live grant are excluded from durable receipts.
Autopilot settlement must not write a user Keep/taste or earned-trust claim.

## Relationship to existing decisions

This ADR narrowly adds initial-submit authority to ADRs 0004/0008 and the
goal/value proof alternatives in 0013/0021/0027/0034. It changes review cadence
for this posture only: 0010 and 0014 retain their ordinary-mode meaning, while
Autopilot honors Block and satisfies Ask through its explicit task grant.
0023/0061 gain a bounded task-recipient preview grant, and 0046 retains its
agentic-only BYO-key recipient and credential rules. 0020/0025 retain existing
default and wire ceilings; the new profile stays within them. 0026/0062 repair
does not create a refund or uncertain retry in Autopilot. 0032's stable tool
declarations remain; the selected mode's fixed teaching text is not goal-derived.
0058/0065 do not persist or graduate this grant. 0066's human edit revokes rather
than continuing it. 0070 Instant and 0080/0081 Creative Partner remain distinct.

## Required proof

- Forged, serialized, stale, replayed, expired, different-goal/recipient/output
  grants and different-call proofs cannot execute. Block and ordinary Ask remain.
- Valid model-chosen values can execute through this grant without appearing
  literally in the prompt; invalid values or unavailable tools still fail.
- Native copy preserves source pixels, masks, effects, structure, buffers,
  history, file handles and precision, including allocation/publication failures.
- One prompt and one Make It gesture produce actual checked edits/output through
  the public UI, with no Prepare, consent, Approve, review continuation or Keep.
- Stop blocks late dispatch/commit, uncertainty cannot retry, budgets do not
  reset, and model/request mode alone cannot grant execution.
- Progress and terminal states remain usable by keyboard and on narrow screens.
- Existing modes pass their unchanged behavioral/authority tests. Artifact,
  provider privacy, bundle and real-browser evidence remain separate from
  mocked-model orchestration and unrun live model quality.
