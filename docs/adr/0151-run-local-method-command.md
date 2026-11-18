# ADR 0151 — `run-local-method`: a saved method runs locally from automation and the command line

Status: Accepted — decided by the planning session under the owner's delegation, 2026-11-17 (METH1 lane 6).

## Decision

The automation surface gains `run-local-method`, classified `sideEffect: 'none'` (MCP `read-only`). It accepts one
frozen v6 local method (`.codex/meth1-project-methods.md`) and caller-supplied normalized pixels, and returns detached
result bytes or "needs a check" entries. It holds no document, History, store, Library, download, network or provider
port. The caller-supplied identity, revision and decoder fields are provenance only; they grant nothing.

The command line gains `npm run method -- run --method FILE --in DIR --out NEW_DIR`. Its invariants: inputs are opened
read-only and their hashes are re-checked after the run; the destination must be new and disjoint from the input;
files are created exclusively and never overwritten; each written file is read back and hashed; one photo's failure
does not stop the others; every run leaves a JSON receipt (per-photo result or needs-check, output hashes).

## Reason

The owner drives the editor from the command line across many product photos as well as at the screen. A method the
engine wrote once on samples should run on every photo at no provider cost, with the same bytes from the browser and
the CLI, without giving automation any new power to change a project or send anything off the device.

## Consequences

A `run-` command name no longer implies a mutating command; classification stays the explicit table, with unknown
commands treated as mutating. The browser path and the CLI decode with different decoders, so native archives can
differ in metadata although rendered results match on normalized input. Publishing method results into a project is
lane 5's Job and Keep, not this command.

## Amendment (2026-11-17)

`--resume` may re-enter an existing destination when the run's bindings match (method digest, parameters, source
hashes) and every output already written reads back with its recorded hash; files stay write-once and nothing is
overwritten. A journal (`rows.ndjson`) is flushed after each photo. Results that fail a check are kept as review drafts
under `needs-check/<product>/`, never in the accepted output. Decided by the planning session under the owner's
delegation.

### Resume binding amendment (2026-11-17)

A run's bindings also record the local method implementation digest, the native SAM 3.1 checkpoint and backend, the
IS-Net model pin, and whether each subject route was enabled. A resume whose recorded identities differ, or whose
`run.json` predates them, is refused before any row is read or worker started, naming what changed; the fix is a fresh
`--out` destination without `--resume`. A non-empty destination with no `run.json` is refused. Each worker checks its
own settings against the binding before every photo. So one run never mixes subject-admission rules across photos.
