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

## Explicit preference provenance — 2026-09-06

An explicit Save Preferences action may identify the live creative session's existing Assignment even when that Assignment is ephemeral. The saved project owns the bounded event; the Assignment identifier records provenance and does not cause a new task, Assignment record, conversation or prompt to be persisted. A preference requires an actually inspected example and the exact kept settlement, command and source identities. Ordinary Keep still writes no positive preference event. Undo records its negative settlement identity even when Save is pending, so a delayed write cannot restore the revoked influence. Cleanup of an existing persisted Assignment retains its normal deletion fences.

Saved-temperature reuse borrows only the catalog-admitted recorded temperature. It does not promise to reproduce a regional composite, exposure treatment or complete photographic look. Its action and explanation must identify that property; the current photograph still goes through a fresh displayed preview and checked Keep.


## Durable Undo at capacity — 2026-09-06

Undo must revoke a comparison even when its first asynchronous Save or event append has not finished. Store a project/Assignment/settlement negative identity before allowing any later positive write for that settlement. Deleting an example does not erase that protection. Assignment deletion remains available offline through the precached Library cleanup seam; project cleanup recognizes canonical primary-key ownership even if a secondary index field is corrupt.

When the ordinary event or metadata caps cannot admit that negative identity, the delegated implementing agent accepts a bounded project memory pause. In the same transaction, replace only that project's suggestion-event and negative-settlement rows with one closed fence, retain all explicitly saved examples and Blobs, and reject future positive events for the project. Reserve space for that fence in normal metadata admission (`71 + 2 × projectId.length` UTF-8 bytes under the admitted identifier grammar, at most327 bytes per project with actual creative records), plus a fixed104-byte global lifecycle fallback, rather than relying on spare capacity after Undo. Unrelated Library projects consume no creative reservation. Never drop another project's records or claim a successful revocation without durable protection.

This is a conservative exception to retaining every derived event: it removes future suggestion influence so Undo remains truthful. It does not silently evict image examples to make a Save succeed. The UI reports that project preference memory is paused; examples remain inspectable and deletable. Project deletion or erase removes the fence. There is no automatic reopening or reuse of an old settlement identity. Tests must cover absent-first-save and delayed-append races, global metadata capacity, example deletion after revocation, and foreign-project isolation.


If even the project-specific fence cannot fit, atomically set the existing lifecycle record's fixed-size `memoryClosed` flag. This disables preference influence and positive event writes across projects without deleting any foreign event or example Blob. Examples remain explicitly inspectable, usable and deletable. Reads report preference memory paused rather than calling valid records corrupt. The global flag survives ordinary project, example and Assignment deletion; Erase resets it. The UI's neutral “Preference recording is paused” status covers either scope. The total metadata cap remains1 MiB. Capacity and rollback tests must demonstrate that unrelated project creation neither corrupts existing reads nor defeats a new revocation.
