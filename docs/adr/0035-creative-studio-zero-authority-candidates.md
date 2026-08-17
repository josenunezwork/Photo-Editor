# ADR 0035: Zero-Authority Creative Studio Data Grammar

## Status

Accepted for the pre-release V1 grammar.

## Decision

`src/lib/automation/studio/contracts.ts` owns a closed, local-only artifact grammar:
briefs, brand policy, references, directions, candidate specifications and preview
metadata, critiques, task graphs, decisions, receipts, and sessions. Every admitted
record has exact own data keys, bounded dense arrays and strings, closed enumerations,
lowercase SHA-256 digests, and a canonical domain-separated digest.

Candidate specifications are render proposals only. They cannot contain commands,
document or layer identifiers, object handles, paths, URLs, preview bytes, provider
material, credentials, consent, ports, or generic parameter maps. Runtime source
metadata additionally carries opaque history and replacement-epoch witnesses; it is
never parser-admitted or persistable.

This is a pre-release cutover: no older Studio schema is accepted or shipped. The
public Studio entrypoint exports parsers, digest checks, and data types only. A
capability-free publication *record* may be parsed and its session transition may be
validated, but Canvas materialization, storage, evidence capture, provider transfer,
activation tokens, and all mutation authority remain deliberately absent and require
separate reviewed work.

## Consequences

The session grammar is forward-only. Its `selected → published` edge requires a
canonical, capability-free receipt whose brief/source/generation/candidate lineage
matches the selected session and whose canonical digest equals the stored receipt
digest. The receipt binds the materialization, preview, evidence, and decision
digests, fixes materializer/mapping versions, declares only
`new-unsaved-editable-tab`, and records revision `1`; it contains no tab/document
identity, handle, or path. Parsing detached data does not grant execution authority.
Future integrations must still use their own ADR and an exact Canvas-owned transaction.
