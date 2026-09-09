# RF2 — Whole-document geometry, styled text and custom Library transactions

## Read first

Read `AGENTS.md`, `PLAN.md`, ADR 0068 and the verification, bundle, e2e and
spec-authoring playbooks in `docs/agents/`. RF1's bounded implementation is
published at `fb400a86b810352b5b83571d984cd790fa0e21f1`; its final automated
qualification is recorded in [RF1](rf1-audit-implementation.md).

## Purpose and baseline

The owner requested the immediate RF1 status-documentation correction, then
the audit's broader whole-document geometry, styled-text splice, custom Library
transaction and worthwhile small selector/clone follow-ups. RF2 starts from
freshly fetched `origin/main` at `fb400a86`. The original planning checkout stays
on `codex/creative-partner-plan` at `3e291cfe`.

Current source supplies concrete reasons for the work: Scale Image clears the
selection and updates dimensions without transforming editable sidecars;
whole-document flips and quarter-turns omit selection and quad handling;
whole-string text edits do not preserve exact styled-range input intent; and
three custom Library transaction wrappers remain outside RF1's configured
transaction envelope. These are behavior and lifecycle boundaries, not targets
for line-count reduction.

Archive-result Cancel attribution and manual Chrome plus VoiceOver at 200% stay
outside this round. Their open RF1 status remains explicit. Large Agent
selection Clear, new provider or upload authority, remote database migration,
and deployment are not part of RF2.

## Ownership and sequence

Each writer works in a separate `codex/rf2-*` checkout with copied dependencies.
Root owns integration, this spec, PLAN, CHANGELOG and final qualification. Domain
helpers are implemented independently; CanvasView, editorStore and the canvas
interaction coordinator have one host integration owner. Commits merge serially.

1. Correct RF1 current status using the actual publication and final receipts.
2. Define and falsify geometry representation, text input and transaction
   contracts before the affected implementation.
3. Implement pure selection/geometry and text-splice helpers, exact UI input
   capture, custom Library lifecycle changes, and the small display selector.
4. Integrate host behavior, persistence and resources; run independent reviews
   and the affected real browser/GPU/transaction cases.
5. Freeze the integrated source and run shared acceptance; record limitations
   and publish state accurately.

## Contract decisions

- Geometry planning is revision-neutral and separates metadata/cost planning
  from selection and GPU allocation. Admission precedes allocation. Invalid
  candidate geometry refuses the entire operation before resource work.
- Selections follow document geometry: exact Float32 rearrangement for flips
  and quarter-turns, translation/clipping for canvas resize and crop, and an
  explicit sampling rule for scaling. History retains and bills exact before
  and after data. No pointer witness replaces byte evidence.
- Perspective corners preserve source-corner correspondence. Editable text and
  vectors must keep their transformed appearance after a subsequent edit,
  rerasterization and project round-trip; a temporary texture transform alone
  is insufficient. Representation details are qualified before host adoption.
- Text splices use explicit UTF-16 ranges at grapheme boundaries. Ordinary
  typing uses upstream style; paragraph-start typing uses downstream style;
  replacement inherits the first replaced character's style. Paragraph joins
  retain the left style and splits copy it. Capacity overflow refuses atomically
  rather than truncating surviving style data.
- Exact input capture retains each edit's intent, including repeated text and
  composition. A committed edit creates one reversible document command.
  Absent style fields and explicitly cleared fields remain distinct.
- Library read/modify/write and cross-store mutations stay in their existing
  transaction scope. The configured envelope owns terminal settlement, abort
  and connection closure. Success follows `oncomplete`; failures preserve the
  originating error. Optional modules keep the injected transaction port.
- The Ask display selector consumes document name/presence only; native source
  admission continues reading the current document at invocation time. No
  measured performance improvement is claimed.

## Acceptance

Each lane records exact commands, outcomes, source revisions and remaining
unknowns under the external program's `reports/` and `evidence/` directories.
Focused tests use independent value oracles and failure injection where useful.
Real browser tests qualify input ordering, multi-tab IDB and resource behavior;
synthetic composition events are not described as human IME qualification.

Shared gates are `npm run verify`, the complete serial Vitest corpus, affected
browser/GPU cases, and three-mode artifact/privacy/budget checks. Node 24.20.0
is used consistently. Existing numerical and residency guards remain binding;
no new size increase is assumed. Sources stay fixed during each gate.

## Status

Implementation is in progress. RF1 status closure and the small Ask display
selector are integrated locally; domain design, implementation and qualification
continue. This record makes no RF2 publication or completion claim.
