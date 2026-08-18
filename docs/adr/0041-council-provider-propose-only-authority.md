# ADR 0041: Council Provider Authority Is Propose-Only

## Status

Accepted for the Designer Team program (DT0). Implemented by DT2 (council) and DT5
(provider transports); DT0 fixes the boundary before either exists.

## Context

The Creative Studio council is deterministic local presets: three frozen layouts with
template-literal rationales, verified by regenerating the same set and requiring byte
identity. Nothing in the Studio path calls a provider. That is safe and it is also the
reason the Studio cannot produce a genuine direction.

Making the council real means letting a model author a `DesignCandidateSpecV2`. ADR 0035
already says a specification cannot mutate a document; this ADR states what a provider
may and may not do in the Studio, before any transport exists to do it.

## Decision

A council provider call is **propose-only**. It may return exactly two artifact kinds,
both parsed by closed grammars before anything else touches them:

- a `DesignCandidateSpecV2` (ADR 0040), and
- a critique addressed to element ids, drawn from a closed disposition and metric
  vocabulary.

It may do nothing else. Specifically, a council provider call:

- **executes nothing** — it cannot name a command, a document, a layer, a handle, a path,
  a URL, or a capability, because the grammar has no field that can hold one;
- **publishes nothing** — publication remains the human gesture plus one-use activation
  plus checked executor path of ADR 0037, unchanged and unreachable from provider output;
- **writes no storage** — the brand kit, reference board and taste memory (ADR 0042) are
  written by human action, never by a provider response;
- **authors no value** — colour and font arrive as references into the operator's kit,
  the operator's reference images, or the shipped system table (ADR 0040);
- **grades nothing** — evaluator findings are harness-computed and not model-writable, so
  a critique argues *about* measurements it cannot author.

**Grammar-invalid output is refused, never repaired.** A council that returns four
directions of which two parse produces two directions and an honest count. There is no
coercion pass, no field defaulting, and no retry that edits the model's output; a retry
re-asks with a corrective instruction, exactly as the Agent Run retry registry does.

**Egress is itemised.** Text — brief, brand facts, reference *facts*, evaluator findings,
legends — carries the same standing as an Agent Run turn request. Reference or preview
*images* ride only under the ADR 0023 consent pattern, with the consent copy naming each
part and its role. `ReferenceFactsV1` exists so the common case needs no image at all.

**Budgets are cost, not authority** (ADR 0025). A council spends turns, calls and tokens
against a bounded budget; spending more can never widen what a proposal may say.

## Consequences

The council can become genuinely independent — N providers, N directions, critique rounds
that argue over measured findings — without any of it touching the transaction kernel.
The worst case of a compromised or confused provider is a refused artifact or a bad
proposal that a person declines, which is the same worst case as today's preset council
producing an ugly layout.

Local presets stay in the tree as the offline, keyless and refusal fallback tier, so the
Studio still functions with no provider configured.

Because findings are not model-writable, a critique that claims a candidate is legible can
be checked against the number that says otherwise. That asymmetry is the point, and any
future change that lets a provider supply its own metrics needs a new ADR.
