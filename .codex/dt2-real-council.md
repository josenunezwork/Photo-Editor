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
