# 0095 — Fixed Native SAM Selection

**Superseded in part by [0098](0098-sam-3-1-only-segmenter.md), 2026-11-12.** The model is now SAM 3.1, and the
selection protocol is the neutral `sam-selection-v1`; SAM 2.1 and its flags were removed. The broker, pairing,
binding and acceptance rules below still apply. The text below is kept as the record of what was decided.

## Status

Accepted for implementation under the owner's 2026-10-31 instruction to use SAM 2.1.
GIA-F is assigned 0095 in the General Image Agent program schedule. Qualification is
recorded separately in PLAN.md and `.codex/gia-sam21-selection.md`.

## Decision

The optional, agentic-only paired broker may run one fixed native SAM 2.1 Small
inference program on Apple Silicon MPS. This is a narrow extension of ADR 0090:
generated Python remains exclusively inside the existing isolated OCI runtime.
SAM is not a host interpreter fallback and accepts no programs, paths, URLs,
imports, package requests or editor commands from the browser or a model.

The operator configures an absolute Python interpreter and checkpoint at service
startup. The reviewed implementation and checkpoint are pinned; missing or changed
dependencies refuse readiness. The child uses an explicit argument vector without
a shell and a minimal environment without provider credentials. Only the fixed
program reads bounded JSON from stdin and writes bounded JSON to stdout. Abort,
deadline, malformed output and shutdown dispose of the exact owned process and
reject late output. The service serializes SAM with other image operations.

Separate `/v1/sam/status` and `/v1/sam/segment` routes reuse the broker's exact
loopback Host, configured Origin and memory-only bearer pairing. They do not alter
the closed `general-image-v3` protocol or grant autonomous planner authority.
Status is metadata only and needs neither Docker nor a model-provider call.

Requests carry an opaque request id, exact RGBA bytes with dimensions and SHA-256,
bounded normalized foreground/background points and at most one rectangle. Source
input is limited to 4,194,304 pixels and JSON to 48 MiB. The service recomputes the
digest, fixes model/encoder/dtype settings, and returns document-size alpha8 masks
with finite model confidence and identity. Confidence is not measured accuracy.
No input pixels or pairing credentials enter logs or persistent project data.

The browser independently validates the response and binds it to the exact source
document, revision, canvas generation, dimensions, bytes and request. A lazy dialog
checks readiness before reading pixels, then lets the user prompt and compare
masks. Explicit acceptance creates an ordinary selection through existing reversible
selection history. Changed source, close, cancellation or late completion cannot
publish. A SAM selection is not an opaque treatment capability or a LiteRT result.

The offline LiteRT selection path remains available. This extension adds no browser
WASM, hosted upload, external image service, file/export permission or automatic
publication. SAM 3.1 is neither downloaded nor enabled by this decision; future
backends require truthful model identity and their own qualification.

## Verification

Verify closed input/output validation, source binding, pairing rejection, process
cleanup/cancellation, unavailable runtime, real MPS masks through the broker and
browser selection/Undo. An API smoke test alone does not qualify the editor flow.
The indexed implementation spec records evidence and remaining limits.
