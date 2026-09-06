# ADR 0078: Explicit Project-Local Creative Examples and Suggestion Memory

## Status

**Accepted by the delegated implementing agent, 2026-09-06.** Assigned to CC-C by `.codex/north-star-creative-continuity.md` § Execution decision record, schedule commit `e8456821`, under the user's explicit all-wave implementation and decision delegation. Product persistence remains an explicit Save Example/Save Preferences choice. Ordinary Keep does not silently enable it.

## Context and Decision

A person may inspect, save and reuse examples for an explicitly selected project without granting autonomous edits, building a global personal profile or copying whole original archives. This capability is separate from ADR 0076's ephemeral frozen correction reference. A saved example suggests a supported property; it is not a pixel-preservation or execution witness.

## Closed Records and Limits

Companion metadata identifies version, project/Assignment, example/event ID, exact candidate/template/scalars, source digest/generation, compared property, support/contradiction/revocation, idempotent settlement ID and timestamp. Reference IDs are local opaque bindings. No arbitrary conversation, prompt/output, keys, file handles, URLs, raw commands or execution token. Only properties representable by the accepted candidate catalog may influence a proposal.

Admit one external local reference per live session; at most three explicitly saved image examples per project. Persist canonical comparison previews with long edge at most **512 px**, at most **1 MiB encoded per image**, and **32 MiB total example bytes**. Metadata caps are 100 events/project, 64 KiB/project and 1 MiB total. These are additive feature caps inside existing storage admission, never permission to raise existing Library/global limits. No full-resolution original archive is duplicated. Any actual operation still resolves full source evidence afresh.

CC9 adds an object store to existing `gimpshop-library`, with atomic metadata/Blob transactions, byte accounting and versioned migration. No new database or unrelated generated-image store is repurposed. CC1 owns canonical types, CC6 derivation/UI, CC9 database/host integration. Explicit source selection admits a comparison; it triggers no provider call. Derived influence remains suggest-only and is disclosed with its originating examples.

## Invariants and Lifecycle

Save is explicit and idempotent. An uninspected alternative is not a rejection; one photograph counts once for independent-image support. Undo revokes its supporting event's future influence. Contradictory choices remain observable. Deleted/missing sources invalidate influence and cached projections; no nearest-example substitution.

Keep saved examples until deletion/project deletion; no hidden eviction. Compact oldest revoked/derived events only when provenance stays intact. Quota refusal leaves session-only state; do not falsely display Saved or remove active evidence to fit. Delete example removes its Blob and metadata atomically. Assignment deletion removes companion events and releases examples without surviving explicit project references. Project deletion/erase-local-data removes all owned records/resources. No reference-count ambiguity may preserve orphaned private bytes indefinitely.

Migration is additive; rollback disables new readers/writers without destructive database downgrade. Corrupt records refuse influence. Reload restores suggestions only, never previews, grants, autonomous jobs or execution. A 512 px preview does not prove full-resolution match. Full-sized decoded session resources are released on replacement/cancel/teardown and obey existing transient admission.

The store is client-only and excluded from cloud backup, project archives, provider requests, exports, receipts and sync by construction. Sharing a saved reference with a provider requires the existing explicit named-part consent and is not enabled merely by Save. There is no generic upload path.

## Receipts and Acceptance Evidence

Return local save/delete status, record revision, owned byte/count totals and provenance/refusal IDs, without extra user content. Receipts confer no authority. Required tests cover bounded decode, transactional failure, quota races, idempotency, Undo revocation, contradictions, same-source counting, migration/rollback, deletion races, project/Assignment removal, erase-local-data, reload corruption and zero unexpected network. Actual mounted source/provenance/save controls must be checked. Functional release does not claim learned taste quality without separate human evidence.

Rejected alternatives: automatic memory from every Keep, global profile, raw conversation retention, localStorage pixels, silent provider transmission, and a second scheduler/database. Any larger retention or influence scope requires a separately accepted change.

## Saved source identity clarification — 2026-09-06

The delegated implementing agent resolves durable source availability as follows: an explicitly saved canonical comparison PNG is an independently owned, bounded project example asset. Its validated Blob and matching admitted metadata are the source of a reloaded comparison. `sourceDigest` and `sourceGeneration` retain the originating photograph's provenance; they do not assert that the original full-resolution photograph remains open, unchanged or available. Saving does not create a full-resolution archive. The product identifies the saved example and uses only its recorded, catalog-admitted property as a suggestion.

A missing, corrupt or deleted example Blob, removed project membership, or revoked supporting event invalidates the corresponding future influence. No substituted image can repair that identity. Same-document borrowing still requires a live exact candidate/lineage witness and is not weakened by this saved-asset rule. An operation on the current photograph must independently resolve its current full-resolution source, candidate and publication proofs. This clarification makes the earlier missing-source rule concrete for the deliberately retained example asset without claiming that a 512 px preview proves full-resolution fidelity.
