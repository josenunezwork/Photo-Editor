# ADR 0035: Zero-Authority Creative Studio Candidates And Reviewed Publication

## Status

Accepted.

## Context

GIMPshop Web's Agent Run is intentionally a bounded local edit operator. A Creative Studio needs to compare genuinely different design directions, but model-authored coordinates, colors, text values, or hierarchy must not become an unchecked mutation channel. Nor may it retain document handles, paths, provider transcripts, credentials, or live consent.

## Decision

Creative Studio V1 is a UI-neutral, local-only contract boundary under `src/lib/automation/studio/`. It owns exact-shape parsers, canonical forms, domain-separated digests, bounded budgets, a session state machine, and injected ports only. It imports neither React, canvas presentation, nor provider transport.

### Closed artifacts

The V1 grammar is limited to versioned `CreativeStudioBriefV1`, `BrandPolicyV1`, `ReferenceBoardV1`, `CreativeDirectionV1`, `DesignCandidateSpecV1`, `DesignCandidateArtifactV1`, `DesignCritiqueV1`, `StudioTaskGraphV1`, `StudioDecisionV1`, `StudioReceiptV1`, `CreativeStudioSessionV1`, and `StudioPublicationActivationV1` artifacts.

All records use exact own data keys, dense bounded arrays, finite bounded coordinates, closed enums, bounded strings, lowercase SHA-256 digests, and bounded preview dimensions/bytes. A candidate spec may describe design elements but cannot name an editor command, document/local id, target handle, path, file, credential, provider transcript, raw reasoning, or consent token. A candidate is therefore a **zero-authority render proposal**, never a mutation request.

`StudioEvidencePackV1` is also a closed metadata-only artifact. It binds exact
source, brief, candidate, image, scene, colour, and QA metadata digests. Capture
bytes are used only for local domain-separated image hashing and are discarded;
the capture budget is not an outbound-wire budget or a network authorization.
Every nested input is descriptor-read, detached, and deeply frozen before the
first asynchronous digest. Partial measurements produce `unmeasurable`, never a
global pass. Evidence is advisory and cannot rank, select, publish, or mutate.

### Isolated rendering and local critique

An injected isolated-render port may render a candidate only when the exact source digest and revision match. It returns metadata for an ephemeral preview, not branch state or image bytes for durable Studio storage. An optional read-only critique port is local-contract-only and receives exactly the parsed brief, candidate, and preview metadata. This ADR grants no provider/network transfer or role fanout; any remote disclosure requires a later ADR.

The state machine is forward-only:

```text
briefing → directions → rendering → review → selected → published
                         ↘ failed / cancelled
```

Only a review state may select a candidate. Terminal states never reopen.

### Human selection and one-use publication

After an explicit human selection, the browser may mint one opaque, in-memory activation bound to the brief digest, exact source digest/revision, candidate-spec digest, preview digest, and a short expiry (at most 15 minutes).

The serialized activation is integrity-protected with a domain-separated canonical digest. Its opaque token is held only in a private `WeakMap`, is consumed before the injected publish call, and cannot be persisted or recreated from serialized metadata. Consumption rechecks expiry and the *current* source digest/revision. A stale, tampered, expired, missing, or previously consumed activation fails closed.

The only publish port method is `publishAsNewEditableDocument`. It receives the selected candidate, artifact, and activation digest; it does not receive a generic command, target handle, or destination path. The port owner must still perform its normal exact execution, history, and revision checks. V1 never silently modifies the source document and never auto-selects a winner.

## Invariants

1. Studio artifacts have no execution authority and cannot invoke browser, filesystem, network, shell, script, or generic editor-command surfaces.
2. Exact candidate values are visible in a disposable preview before the human selection that can mint publication authority.
3. Source, brief, candidate, and preview drift invalidate publication; matching metadata alone is not a substitute for the publish port's exact object fence.
4. Selection authority is one-use, expiry-bound, local-memory-only, and can publish only a new editable document.
5. Stored Studio evidence is metadata/digest-only; live document objects, previews, role identities, consent, and provider material remain outside it.

## Receipt

A `StudioReceiptV1` records only the brief/source/candidate/preview/decision digests and a closed outcome. The publish port returns a receipt digest. Neither receipt carries pixels, names, paths, identifiers, raw provider output, or an activation capability.

## Consequences

Creative Studio may grow a visual workbench and deterministic local candidate renderer without turning artifacts or model prose into editor authority. It requires a dedicated future integration to bridge the injected publication port to the existing checked executor. Remote specialist roles, provider disclosure, asset ingestion, persistent image storage, multi-user collaboration, and export destinations are intentionally not granted by this ADR.

## Evidence

`src/lib/automation/studio/contracts.test.ts` proves exact-key rejection, detachment, bounded geometry, canonical digesting, state-transition fences, activation digest verification, stale/expiry/tamper refusal, and one-use publication consumption.
