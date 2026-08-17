# ADR 0037: Creative Studio Reviewed Publication Capability

## Status

Accepted for the V1 Canvas materialization boundary.

## Decision

Creative Studio's portable grammar remains zero-authority. A selected candidate
can cross into the editor only through the non-exported
`publicationAuthority.ts` boundary. It creates null-prototype opaque grant,
reservation, receipt, and persistence-attempt objects, and stores every useful
field exclusively in process-local `WeakMap`s. JSON, cloning, structural
imitation, a recovered receipt record, or a replayed capability therefore carry
no authority.

The grant issuer descriptor-snapshots all caller-owned records, synchronously
claims the request before its first await, and then verifies the selected
session, accepted decision, canonical candidate/compiler plan, artifact,
evidence pack, source binding, source/history object identities, generation,
replacement epoch, and materializer/mapping versions. A source image digest is
framed as `u32be(width) || u32be(height) || top-left sRGB straight-alpha RGBA8`
under a dedicated domain. Compiler layout frames are its closed built-in
geometry; `Document.layoutFrames` is never an input.

The Canvas materializer alone may reserve a grant. After it has synchronously
published the exact postcondition (one fresh dirty, unsaved editable tab at
revision 1, with the source unchanged), its narrow Canvas issuer converts that
reservation and the exact receipt fact into a receipt capability. That receipt
permits one persistence attempt at a time and at most three attempts. Success,
semantic conflict, and exhausted retries spend it; a retryable failure returns
it to ready state without authorizing a new materialization.

## Invariants

- Neither parser-admitted data nor `studio/index.ts` grants publication.
- Claiming is one-use and happens before asynchronous work; concurrent callers
  cannot both reserve or complete a grant.
- The runtime witness includes document object, history object, source digest
  and revision, generation, and replacement epoch, preventing source ABA.
- There is no callback, generic publication port, editor command, manifest row,
  handle, path, or provider authority in this design.
- Quarantine recovery is reload/operator-only initially. It cannot reissue a
  saved grant or silently continue a partially materialized publication.

## Consequences

The authority is intentionally process-local and non-durable. Durable Studio
storage stores only the capability-free selected/published records and must use
the receipt capability only during its bounded persistence attempt. The
materializer transaction and storage CAS are separately tested integration
boundaries; this ADR does not authorize an editor mutation by itself.
