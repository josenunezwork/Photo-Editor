# DT2 — The real council

Spec for the Designer Team lane that turns three frozen presets into a genuine team of designers.
Branch `dt2-real-council`. Depends on DT0 (grammar, ports), DT5 (provider transports), and reads
DT3's findings when present. Authority is fixed by **ADR 0041** and is not widened here.

## The problem, precisely

`planCreativeCouncilDirectionsV1` loops three preset ids and emits three directions whose
"rationale" is a template literal interpolating `hierarchy[0]` and `hierarchy[1]`. `verifyDirections`
then regenerates the same set locally and requires **byte identity**, so a direction that did not
come from the preset table is structurally refused. A five-role council type exists
(`art-director`, `layout-type`, `image-color`, `brand-accessibility`, `production`), a critique port
with rounds, ledger and timeouts is declared — and no implementation of that port exists anywhere in
the tree. The controller imports only the planner, the task-plan builder and the synthesiser.

So: the council is scaffolding. It is not that the directions are bad; it is that there are no
directions. "Subtle / Proposed / Strong" is not a council, and neither is
"Editorial / Warm / Quiet" when all three are the same skeleton with different vignettes.

## What DT2 builds

### 1. Authored directions (N independent calls)

Default 3, maximum 5. Each call is scoped to **one role** and returns exactly one
`CreativeDirectionV2` plus one `DesignCandidateSpecV2`. Roles carry different mandates and see
different slices of the brief — that is what makes the directions independent rather than three
samples from one prompt:

| Role | Mandate | Sees |
|---|---|---|
| `art-director` | the idea and its hierarchy | full brief, reference facts (all roles) |
| `layout-type` | grid, measure, type scale, rhythm | brief copy, grid, type steps, kit type facts |
| `image-color` | palette, treatment, image framing | reference facts, kit colour facts, look ids |
| `brand-accessibility` | conformance and legibility | kit rules, DT3 findings, contrast targets |
| `production` | deliverable fitness, safe areas, sizes | canvas, artboards, deliverable class |

The existing role-scoped reference filtering (`creativeCouncil.ts:61-66`) finally gets a consumer.

### 2. Refusal, not repair

Provider output is parsed by `parseDesignCandidateSpecV2`. Invalid output is **refused**. No
coercion, no field defaulting, no "fix it up" pass. A council where 2 of 3 calls return valid specs
produces two directions and says so — `"2 of 3 directions valid"` is an honest result, not an error
state, and not something to paper over by falling back to a preset and presenting it as authored.

One corrective re-ask per role is permitted, following the Agent Run retry-registry precedent: the
retry states *what was wrong* in closed vocabulary and re-asks. It never edits the model's output.

### 3. Distinctness is proven, not asserted

`distinctnessV2` (DT1) runs over the returned set. A set that collapses is refused with the maximal
distinct subset surfaced, exactly as V1 does. This is the specific failure the audit warned about:
three variants of one idea presented as a council. Distinctness must be *measured* before the person
is told they have choices.

### 4. Critique rounds grounded in measurement

Implement `CreativeCouncilReadOnlyCritiquePortV1` — the declared-but-absent port — as read-only
provider turns. The ordering is load-bearing and comes from the Sighted Agent research:

> **measurements first, then the image, then ask the model to reconcile them.**

A critique turn receives: the candidate's DT3 findings (numbers with units and a legend), the
rationale, and — only after those — the rendered preview. It returns a closed-vocabulary revision
request addressed to **element ids**, never prose about "the layout". The authoring role may revise
once. Maximum 2 rounds. The ledger preserves ties and dissent, as the existing synthesiser already
knows how to do.

Because findings are harness-computed and not model-writable (ADR 0041), a critique that claims a
candidate is legible can be checked against the number that says it is not. That asymmetry is the
whole reason the critique is worth running.

### 5. The preset council becomes the fallback tier

Local presets stay, demoted from "the council" to the offline / keyless / all-calls-refused
fallback. It must be *labelled* as such in the UI and in the receipt: presenting a preset direction
as an authored one would be the single most dishonest thing this program could ship.

## Authority (unchanged, restated because this is the lane that could break it)

- The council **proposes**. It cannot execute, publish, write storage, author a value, or grade.
- Colour and font arrive as references into the kit, the reference facts, or the shipped system
  table. A provider naming a hex is a refused spec, not a warning.
- Reference *facts* are text and ride freely. Reference *images* ride only under itemised ADR 0023
  consent naming each image and its role.
- Budgets are cost, not authority (ADR 0025). Spending more never widens what a proposal may say.
- Publication remains human selection → one-use activation → checked executor → **new** document.

## Non-goals

Automatic winner selection (the person always picks). Image generation. Council-authored copy
promoted without human acceptance. Any change to Agent Run's tool surface or system instruction.

## Tests

Cassette-driven end to end: a brief plus a kit plus reference facts produces three parsed,
distinct specs. Refusal matrix: invalid grammar refused; a hex colour refused; a collapsed set
refused with the subset surfaced; a role returning two specs refused. Partial success (2 of 3)
reports honestly. Critique round consumes findings before the image and emits element-id-addressed
requests. Fallback tier engages with no provider configured and is labelled. No network in any test.

## Acceptance

A real brief produces three genuinely different, model-authored, grammar-valid directions with a
receipt, in ≤ 6 provider calls, each measured by DT3 and critiqued once — and with no provider
configured, the same flow still produces the preset tier, honestly labelled.

---

## Implementation record (2026-08-18, branch `dt2-real-council`)

Written while building the lane. Everything above stands; this section pins the decisions the spec
left open and records the places its wording could not be followed literally.

### What shipped, and where

Five modules under `src/lib/automation/studio/council/`, no integration module, no UI:

| Module | What it owns |
|---|---|
| `designCouncilRoles.ts` | the five mandates, the brief/kit/reference slices, seating |
| `designCouncilReply.ts` | the closed reply grammar, harness bindings, direction records |
| `designCouncilPrompt.ts` | request assembly, and the ORDER a critique turn is shown in |
| `designCouncilRevision.ts` | the closed revision vocabulary, citation rules, preview consent |
| `designCouncilBoard.ts` | N role-scoped calls, measured distinctness, the labelled fallback |
| `designCouncilCritique.ts` | rounds, ledger, and the V1 critique-port adapter |

### The binding fields are the harness's, not the model's

A `DesignCandidateSpecV2` carries seven fields that are *identity*, not design: `version`, `kind`,
`briefDigest`, `brandKitDigest`, `referenceBoardDigest`, `source` and `directionDigest`. A model
cannot know them (they are sha-256 over local artifacts) and must not author them.

So a council reply carries a **body** — the spec minus those seven — under its own exact-shape
grammar, and the harness composes `{...bindings, ...body}` and parses the result with the *pinned*
`parseDesignCandidateSpecV2`. A body that names any binding field is **refused**, not stripped:
`readExactDataRecord` admits an exact key set, so "the model tried to author its own briefDigest" is
a refusal rather than a silent overwrite. This is not repair — nothing invalid is corrected; the
harness supplies what only the harness knows, and refuses any attempt to supply it twice.

### The direction stub carries no title — the spec's wording could not be followed literally

The spec's earlier draft of this record said the direction stub was `(role, mandate, title,
briefDigest)`. It ships as `(role, mandate, briefDigest)`, for two reasons.

**Mechanical.** `requireStructuredOutputV1` classifies a reply inside a synchronous `try`, so only a
synchronous throw earns the single corrective re-ask. A stub containing the model's title cannot be
digested before the reply is read, so the parser would have to `await` — and its rejection would
arrive *after* the retry had already been declined. The most likely failure of all, an invalid
specification, would never earn the retry the whole retry contract exists for. Everything that can
refuse now refuses synchronously; `specDigest` — a hash of an already-admitted specification, which
cannot fail — is computed afterwards by `sealDesignCouncilDirectionV2`.

**Semantic.** With the title in the stub, the corrective re-ask would bind the retried specification
to a *different* direction identity whenever the model reworded its own title, so "the same
direction, fixed" and "a different direction" would be indistinguishable. The identity of a council
direction is which role was asked what about which brief. The title rides on the record.

### Distinctness over fewer than two directions is not "distinct"

`assessDesignSetDistinctnessV2` returns `distinct: true` for a one-entry set, which is true and
proves nothing — exactly the "a number that reports success about something broken" shape this
program exists to delete. The board therefore reports four states: `distinct` (≥2 directions, every
pair measured, none collapsed), `collapsed` (maximal subset surfaced, the rest withheld with the
measured reason), `not-comparable` (fewer than two valid directions, or a metric that refused the
set; `pairsMeasured: 0`), and `not-measured` (the preset tier, whose V1 layouts the V2 metric does
not take). A single surviving direction is never reported as a distinct board, and the pair count is
checked against `n(n-1)/2` rather than trusted.

### A withheld direction keeps its specification

`withheld` carries the whole `DesignCouncilDirectionV2`, not just a digest. A refusal nobody can
re-measure is an assertion, and `verifyDesignCouncilBoardV2` re-runs the collapse over
`directions ∪ withheld` and requires the surfaced set to be exactly the subset the measurement
admitted. That check is only possible if the specification is still there. A surface renders
`directions`; `withheld` is the receipt.

### `CreativeCouncilReadOnlyCritiquePortV1` is filled by adapter, and says when it cannot answer

The declared port takes a **V1** candidate and artifact and returns a `DesignCritiqueV1` whose
`rationale` is free text — two things DT2 must not produce (there are no DT3 findings for a V1 spec,
and provider prose is the channel ADR 0041 closes). The port is implemented as an adapter over the
V2 critique turn: the caller supplies `evidenceFor(candidateDigest)`, and

- with V2 evidence, the adapter runs the real findings-first critique turn and projects the closed
  revision request into `DesignCritiqueV1` — `rationale` composed by the **harness** from the closed
  revision codes, `evidence` mapped to the closed clause vocabulary. No provider prose survives;
- without V2 evidence — or with a candidate no V1 parser can identify — it returns `null` (the
  port's own "no critique") rather than inventing an unmeasured opinion.

### A critique may not cite a measurement nobody took

The revision request is `(disposition, items[])` where each item is `(elementId, code,
evidenceMetric)`. An `elementId` the candidate does not contain is refused; a non-null
`evidenceMetric` that was not measured on that element (or on the whole composition) is refused.
That second rule is only enforceable because findings are harness-computed and not model-writable —
it is the asymmetry ADR 0041 buys, spent. `evidenceMetric: null` stays lawful, so "observed but
unmeasured" and "measured" never blur.

### Preview pixels: withheld by default, refused on a mismatched grant

Egress of a rendered preview is ADR 0023 territory and this lane does not implement image egress.
The critique turn carries a preview **descriptor** and an explicit disposition: `withheld` with no
consent, `attached` only when an itemised grant names that exact preview digest and role, and a
**refusal** when a grant names a different digest — a grant that does not match is an error, not a
reason to quietly downgrade to `withheld`. No transport in this lane attaches bytes.

### The fallback tier verifies the way its provenance permits

Two provenance arms, each verified by what it can support. `local-system-preset` is regenerable, so
it keeps V1's byte-identity check (regenerate, compare canonical JSON). `provider-authored` is not
regenerable, so it is verified structurally: the closed reply grammar, the pinned spec parser, the
harness-owned bindings, and a re-measured distinctness verdict. Loosening the preset arm to
accommodate the authored one would have deleted the only check the preset arm can actually make.

The two arms are different *types*, not one type with a flag: the preset arm has no `directions`
field at all, so a preset cannot reach a caller through a field that says a model wrote it.

### Only an empty council falls back

`no-provider` and `all-directions-refused` are the two fallback reasons. A council where two of
three roles answered returns two authored directions and says `2 of 3 directions valid` — it does
not top up from the preset table. Substituting a preset for a missing direction is the failure this
lane exists to make impossible.

### Scope not taken

No UI wiring (`src/ui/**` belongs to another lane, and the Studio controller still runs the V1
path). No image egress. No live transport binding: the council takes a turn port, and every test
drives it from a local cassette. `runCreativeCouncilCritiqueRoundV1` is left exactly as it was —
DT2's adapter plugs into it, and the V1 round driver's session/ledger machinery is untouched.
