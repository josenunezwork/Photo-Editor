# ADR 0075: Counted Keyless Project-Look Rollout After a Kept Canary

## Status

The legacy reviewed-run workspace described here is retired as of 2026-11-13 under [ADR 0101](0101-ask-only-ai-surface.md). This note does not supersede shared contracts or other retained workflows.

**Status: Accepted (2026-09-03)** by the Canvas Reply orchestrator under delegated authority.

The number is assigned, not chosen by scanning this directory: 0075 belongs to the cr9 lane in the
Canvas Reply program's ADR schedule (`.codex/north-star-canvas-reply.md` § 5), confirmed by that
document's § 11 item 9, which fixes the mint order as … ADR 0073 (cr7) → 0074 (cr8) → this record.

The body below is the `### ADR draft` of `.codex/cr9-do-this-to-the-rest.md` § 2, minted very
nearly verbatim. One clause is changed, and the change is directed rather than editorial. The
draft flagged its own **ADR 0008** supersession as exceeding the identity the schedule assigned to
0075 and referred it to the owner under § 14.3. The owner answered in
`.codex/north-star-canvas-reply.md` § 11.20 item 3: *approved with its ADR 0008 clause narrowed,
not struck*. Decision 8's ADR 0008 paragraph below is that narrowing, and it admits exactly one
kind of Library write and nothing else.

**Narrowly supersedes:** ADR 0028 § "No auto-enqueue" and ADR 0030's batch-lane sentence.

**Amends:** ADR 0060 Decision 3 and ADR 0058.

**Narrows one prohibition in:** ADR 0008 — see Decision 8.

**Does not amend:** ADR 0036 (nothing here writes through a File System Access handle), ADR 0010
(whose explicit / session-only / revocable grant form this record follows rather than changes), or
ADR 0008's Adaptive Batch V1 export-only statement.

## Context

ADR 0060 Decision 3 makes a canary's approval evidence for only that canary, and ADR 0058 makes an
Assignment a durable correlation record with no execution authority. ADR 0028 lets a settled run
mint a recipe draft but deliberately never enqueue it. Those rules prevent accidental
cross-document authority. They also force a person who has just kept a local, deterministic look
through a second five-lane review even when the exact Assignment scope, exact recipe values, and a
reversible Library boundary can be shown together.

## Decision

The existing decision is **narrowed, counted, and made revocable; it is not deleted**.

1. **Narrow.** The exception exists only when all of these remain true at grant and before every
   target: the canary run source is `local-planner`; the canary result was explicitly kept; every
   goal clause was served; `mintAgentRunRecipeV1` proves every committed mutation; every replay
   step is a closed, whole-image, node-derivable `minted-effect-add` or `minted-adjustment-add`
   with `scope: 'document'`; the source Assignment parses with `executionAuthority: 'none'` and
   exact project scope; target order is exact; each executable target is a local snapshot-backed
   Library ref, not open in another editor tab and not in a Cloud-backup-enabled project; and the
   total canary-plus-rollout scope is at most 24.
2. **Count.** Keeping the canary grants nothing beyond the canary. A second direct press on the
   labelled **Do this to the other N** button creates one memory-only grant bound to the exact run
   id/source, kept-canary witness, Assignment id/digest, project id/currentness chain, ordered
   target ids, recipe digest, and displayed N. One target claim spends one count. Excluded,
   ineligible, skipped, and unstarted targets are named separately; none can be smuggled into N.
3. **Revoke.** The grant expires after 30 minutes and is cleared on Ask Before Each, Stop, canary
   undo/rewind, run/source/Assignment/project/recipe/target drift, mutation uncertainty, component
   unmount, tab close, or reload. Pause, interruption, or reload parks remaining work; a Jobs item,
   Assignment, receipt, version pointer, or prior Keep cannot revive the grant.
4. **Durability before autonomy.** Before any mutation on a target, the awaited target-explicit
   AX21 wrapper must atomically reserve that ref's current Library head as one new version without
   eviction. It must refuse when the ref already has five versions, exact editable capacity is
   unavailable, the expected head/currentness changed, or the ref is ineligible. Refusal records a
   skip and performs no target mutation. `pushProjectDocumentVersion` is forbidden on this path.
5. **One internal output.** The locally minted executable recipe appends one internal terminal
   `library-version` output. It installs the exact edited snapshot as the Library head only when
   the pre-run version reservation and expected head still match. It requests no download, writes
   no file handle, and is absent from public recipe/provider/import/procedure grammars.
6. **Metadata is evidence, never authority.** The new job kind and every item carry literal
   `executionAuthority: 'none'`. Items may retain bounded ids, digests, timestamps, version ids,
   head tile ids, state, skip reason, and the CR8 critic receipt. They retain no image/pixel bytes,
   provider data, goal text, credential, grant object, or consent proof. Separate Jobs, Library,
   and tile commits are reconciled by exact ids and never described as atomic.
7. **Review remains human.** Rehearsal is approximate, local, advisory, ≤ 192 px, and never grants
   execution. Morning Review's critic receipt only orders unsure items first. **Keep Result** is a
   no-op on Library pixels; **Put Back Saved Version** is a labelled human button that atomically
   swaps the recorded pre-run version into head and keeps the outgoing batch head as the new
   alternate. Restore refuses while the document is open in an editor tab or currentness is stale.
8. **Existing lanes remain, and ADR 0008's prohibition is narrowed by exactly one write kind.**
   Provider seats and any ineligible/mixed/spatial/layer-target run keep ADR 0028's current
   save-and-open flow and every existing consent. Imported recipes and provider plans still cannot
   carry minted steps or `library-version`. Ordinary `project-batch-v1`, Adaptive Batch V1,
   filesystem write-back, and all destructive/spatial classes are unchanged.

   ADR 0008 is also the record that admits "no … project-file/Library write"
   ([`0008-graduated-agent-authority.md`](0008-graduated-agent-authority.md)), and this path needs
   exactly that write. Per the owner's § 11.20 item 3 decision, that prohibition is **narrowed to
   admit one kind of Library write and nothing else**:

   > the non-evicting, per-target Library **version** minted under an explicit counted grant on the
   > **keyless** seat, through CR4's capacity-safe primitive, refusing at capacity — plus the head
   > replacement that same reservation was minted for.

   Everything else ADR 0008 forbids stays forbidden, and is restated here so no later reader can
   widen it by inference: **no project-file writes, no deletes, no rotation or eviction of any
   saved version, no provider-seat Library writer, and no general Project L authority.** This is
   not a licence to write to the Library; it is a licence for one counted, reversible, per-photo
   restore point and the edit it exists to protect.

## Rejection and rollback

Deleting the second gesture, persisting the grant, using one canary Keep as standing consent,
silently evicting a version, flattening an editable source, or continuing after reload are
rejected. Disable the CR9 admission flag and every run falls back to ADR 0028; retained Library
heads and versions remain ordinary local data.

## Consequences

- One safety version per executed target consumes a version slot, and five is the cap. A project
  whose photos are already near the cap will see honest per-photo skips rather than a rotation.
  Retention and deletion of an automatically minted safety version remain an owner-facing policy
  question; nothing here deletes one.
- Three stores — Jobs, Library metadata, and the tile store — commit separately. The item receipt's
  four states plus exact ids are the reconciliation, and an ambiguous state is marked uncertain and
  stopped rather than replayed.
- A rollout is a foreground, tab-open activity. Sleep or reload parks it, and the copy says so.
- Cloud-backup projects are refused in V1: the current upload selection does not prove a changed
  head tile is republished, and a later hosted lane must prove that protocol before this path opens
  to them.

## Alternatives considered

- **One restore point per batch instead of per target.** Cheaper in slots, but it makes per-photo
  Put Back impossible, which is the whole promise of the morning after. Rejected in § 11.20 item 1.
- **24 additional targets rather than 23.** ADR 0060's ceiling is 24 reviewed photos in total, and
  the canary is one of the photos the person's decision covers. Counting it inside the 24 keeps one
  number meaning one thing. Rejected in § 11.20 item 2.
- **Adding `library-version` to `AutomationRecipeStep`.** It would hand a durable Library writer to
  every provider, import and custom-recipe authoring path. Rejected in the spec's § 1B.

## References

- `.codex/cr9-do-this-to-the-rest.md` §§ 1–3, 10, 11 — the evidence, the design, and the mutation
  script that proves version-first admission.
- `.codex/north-star-canvas-reply.md` § 5 (the ADR schedule), § 11 item 9 (the mint order), and
  § 11.20 (the four owner decisions this record carries).
- [`0028-settled-run-to-jobs-bridge.md`](0028-settled-run-to-jobs-bridge.md),
  [`0030-mint-only-recipe-steps.md`](0030-mint-only-recipe-steps.md),
  [`0058-agent-assignment-record.md`](0058-agent-assignment-record.md),
  [`0060-per-document-interactive-review.md`](0060-per-document-interactive-review.md),
  [`0008-graduated-agent-authority.md`](0008-graduated-agent-authority.md),
  [`0010-session-operation-allowlists.md`](0010-session-operation-allowlists.md).
