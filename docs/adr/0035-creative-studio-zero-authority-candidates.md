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
metadata is a three-field read-only TypeScript interface and is never parser-admitted
or persistable.

This is a pre-release cutover: no older Studio schema is accepted or shipped. The
public Studio entrypoint exports parsers and data types only. Publication, Canvas
materialization, storage, evidence capture, provider transfer, activation tokens, and
all mutation authority are deliberately disabled and require separate reviewed work.

## Consequences

The session grammar is forward-only and the general transition helper refuses the
`selected → published` edge. Parsing detached data does not grant execution authority.
Future integrations must use their own ADR and an exact Canvas-owned transaction.
