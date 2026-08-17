# ADR 0035: Zero-Authority Creative Studio Candidates And Reviewed Publication

## Status

Accepted.

## Context

GIMPshop Web's Agent Run is intentionally a bounded local edit operator. A Creative Studio needs to compare genuinely different design directions, but model-authored coordinates, colors, text values, or hierarchy must not become an unchecked mutation channel. Nor may it retain document handles, paths, provider transcripts, credentials, or live consent.

## Decision

Creative Studio V1 is a UI-neutral, local-only contract boundary under `src/lib/automation/studio/`. It owns exact-shape parsers, canonical forms, domain-separated digests, bounded budgets, a session state machine, and injected ports only. It imports neither React, canvas presentation, nor provider transport.

`studio/index.ts` exports only the inert parser/data grammar. The editor-store publication bridge is a separate `studio/publicationHost.ts` lazy entry so opening or persisting a Studio brief does not import editor publication authority.

### Closed artifacts

The V1 grammar is limited to versioned `CreativeStudioBriefV1`, `BrandPolicyV1`, `ReferenceBoardV1`, `CreativeDirectionV1`, `DesignCandidateSpecV1`, `DesignCandidateArtifactV1`, `DesignCritiqueV1`, `StudioTaskGraphV1`, `StudioDecisionV1`, `StudioReceiptV1`, `CreativeStudioSessionV1`, and `StudioPublicationActivationV1` artifacts.

All records use exact own data keys, dense bounded arrays, finite bounded coordinates, closed enums, bounded strings, lowercase SHA-256 digests, and bounded preview dimensions/bytes. Candidate elements use only closed text-slot, palette, emphasis, and preset vocabularies; there is no `{name,value}` parameter map. A candidate spec cannot name an editor command, document/local id, target handle, path, URL, file, credential, provider transcript, raw reasoning, or consent token. Every parser-admitted artifact fits the shared canonical JSON budget and can therefore be digested without a later budget failure. A candidate is a **zero-authority render proposal**, never a mutation request.

### Isolated rendering and local critique

An injected isolated-render port may render a candidate only when the exact source digest and revision match. It returns metadata for an ephemeral preview, not branch state or image bytes for durable Studio storage. An optional read-only critique port is local-contract-only and receives exactly the parsed brief, candidate, and preview metadata. This ADR grants no provider/network transfer or role fanout; any remote disclosure requires a later ADR.

The state machine is forward-only:

```text
briefing → directions → rendering → review → selected → published
                         ↘ failed / cancelled
```

Only a review state may select a candidate. Terminal states never reopen.

### Human selection and one-use publication

After an explicit human selection represented by an accepted exact `StudioDecisionV1` while the session is in `review`, the browser may mint one opaque process-local reviewed-selection capability. It is tied to the current host generation, exact runtime source object, source digest/revision, candidate digest, and preview. A private per-source choice registry permits exactly one capability for a session generation/candidate, so a changed preview cannot produce a second approval. Parsed or persisted artifacts alone cannot mint this capability.

Only the reviewed-selection capability may mint an activation. It is consumed synchronously before any asynchronous digest work. The activation binds the brief digest, exact source digest/revision, host generation, candidate-spec digest, preview digest, decision digest, and a short expiry (at most 15 minutes).

The serialized activation is integrity-protected with a domain-separated canonical digest. Opaque capability tokens are held only in private `WeakMap`s, are consumed on every attempt before validation or await, and cannot be persisted or recreated from serialized metadata. Time comes only from a private registered monotonic clock; a plain clock object is not accepted, rollback fails closed, and expiration is `now >= expiresAt`. Consumption rechecks time and the *current* source object identity, digest, revision, and host generation after every await and immediately before the port call. A stale, tampered, expired, missing, or previously consumed capability fails closed.

The only publish port method is `publishAsNewEditableDocument`. It receives the selected candidate, artifact, activation digest, expected runtime source, and a private one-attempt materialization registrar. Its first `register` synchronously claims the commit, rechecks the exact source/history and expiry, and binds one normal new-tab document/history transaction; it cannot be split by an adapter await or recreated from a reservation. The port cannot report booleans or mint a receipt. Instead it returns only a state-owned opaque `StudioEditorPublicationWitnessTokenV1`, created by that registration/settlement pair. Reservation snapshots the authoritative editor and tab stores, including exact source document, revision, history object, savepoint metadata, all pre-existing tab sessions, activation and candidate lineage. Settlement and consumption reread those stores and prove exactly one distinct active document tab is dirty, unsaved, editable, has no saved-project destination, savepoint or backing file handle, while every prior tab's source document/revision/history/save metadata is unchanged. Casts, clones, stale reservations, reentrant settlement, or a failed/expired source proof have no `WeakMap` entry and fail closed.

Only the publication core consumes that state witness and constructs the closed receipt itself from the claimed activation/candidate lineage. A failed settlement revokes its commit and witness. Only that private, accepted, one-use witness may promote a `selected` session to `published`; the generic session transition refuses that edge. The port owner must still perform its normal exact execution, history, and revision checks. V1 never silently modifies the source document and never auto-selects a winner.

## Invariants

1. Studio artifacts have no execution authority and cannot invoke browser, filesystem, network, shell, script, or generic editor-command surfaces.
2. Exact candidate values are visible in a disposable preview before the human selection that can mint publication authority.
3. Source, brief, candidate, and preview drift invalidate publication; matching metadata alone is not a substitute for the publish port's exact object fence.
4. Selection authority is one-use, expiry-bound, local-memory-only, bound to exact runtime source identity/generation/history, and can publish only a state-proven new editable document.
5. Storage accepts only an explicit metadata-only artifact union; activations, runtime bindings, previews, consent, provider payloads, and unknown values are not persistable.
6. Stored Studio evidence is metadata/digest-only; live document objects, previews, role identities, consent, and provider material remain outside it.

## Receipt

A `StudioReceiptV1` records only the brief/source/candidate/preview/decision digests and a closed outcome. The checked publication witness carries the parsed receipt plus runtime-only proof; neither persistable receipt nor activation carries pixels, names, paths, identifiers, raw provider output, or a capability.

## Consequences

Creative Studio may grow a visual workbench and deterministic local candidate renderer without turning artifacts or model prose into editor authority. It requires a dedicated future integration to bridge the injected publication port to the existing checked executor. Remote specialist roles, provider disclosure, asset ingestion, persistent image storage, multi-user collaboration, and export destinations are intentionally not granted by this ADR.

## Evidence

`src/lib/automation/studio/contracts.test.ts` proves exact-key rejection, detachment, bounded geometry, canonical digesting, state-transition fences, activation digest verification, stale/expiry/tamper refusal, and one-use publication consumption.
