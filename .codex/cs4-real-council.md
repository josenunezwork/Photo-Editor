# CS4 — Real council (spec, 2026-08-17)

Status: **draft for owner review — nothing here is started.**
Companion to `.codex/north-star-creative-studio.md` and `.codex/creative-studio-finish-plan.md`
(milestone CS4). Depends on CS0 and CS1 landing first. Everything below was verified by reading
`/private/tmp/gimpshop-studio-materializer-final` (branch `codex/studio-finish`); no build,
typecheck, or test was run, and no source was edited.

---

## 0. Read this before the rest: CS4 as scoped is two milestones

**The candidate grammar is open at the parser and closed at the compiler, and the closure is the
whole milestone.** `contracts.ts` already admits arbitrary bounded geometry. `candidates/compiler.ts`
then refuses everything that is not a pixel-exact reproduction of one of three hand-written presets.
Adding a provider fanout on top of that compiler produces a model that picks one of three cards —
the same product, with a network call in the middle.

So CS4 splits:

| | Scope | Provider code | Weight |
|---|---|---|---|
| **CS4a — Authored layout grammar** | A layout becomes a parsed, digested artifact instead of a whitelist entry. Distinctness metric + corpus. Preset trio re-expressed as authored layouts. Short candidate sets. | **None.** | **L** |
| **CS4b — Council provider fanout** | N role-scoped provider calls author directions + layouts. Local presets become the fallback tier. New ADR. Consent, budget, refusal, cassette canary. | Yes | **M–L** |
| **CS4c — Critique rounds live** (optional, deferrable to CS5) | Wire the already-built ledger/round/synthesis machinery to a provider critique port and surface advisory ranks and dissent in the workspace. | Yes | **M** |

CS4a is independently verifiable and ships real user-visible value on its own (the fallback trio
stops being three cards and starts being three layouts that provably differ). CS4b is meaningless
before it. **Do not attempt them in one pass.** An honest large estimate: CS4a is comparable in
blast radius to CS3a.

CS4c is separated because "several genuinely different directions to choose between" — the stated
problem — is solved by CS4a+CS4b. Critique and synthesis are the second half of a design team and
can wait without leaving the product dishonest, because the workspace does not claim they exist.

---

## 1. Goal

Today the Creative Studio's Directions stage runs `planCreativeCouncilDirectionsV1`, which loops the
frozen tuple `['editorial-hero','asymmetric-poster','minimal-quote']` and returns three fixed
strings — `Editorial Signal`, `Expressive Color`, `Quiet Precision` — with the brief interpolated
into the rationale text. Every brief on earth produces the same three layouts in the same order.
That is a control panel with three buttons on it, presented as a council. After CS4 the three
directions are authored per brief by independent, role-scoped provider calls, they must prove they
are structurally different from each other before the user is allowed to see them, and when they
cannot the product shows fewer directions and says why rather than padding the board. What changes
for the user is the difference between choosing between three presets and choosing between three
proposals: the layouts move, the photo is framed differently, the type sits in a different part of
the page, and the reason given for each is a reason about *this* brief. What does **not** change is
that nothing the model authors can touch a document — the person still selects, and the existing
checked executor still does all the work.

This milestone does not claim designer quality, and the north star's refusal to claim it stands
unchanged. A council that disagrees is not the same as a council that is right.

---

## 2. The authority position

### The rule, restated

ADR 0035 (`docs/adr/0035-creative-studio-zero-authority-candidates.md`, read in full) holds four
things CS4 must leave intact:

1. `contracts.ts` owns a closed local artifact grammar: exact own data keys, bounded dense arrays
   and strings, closed enumerations, lowercase SHA-256 digests, canonical domain-separated digests.
2. Candidate specifications are render proposals only. They cannot contain commands, document or
   layer identifiers, object handles, paths, URLs, preview bytes, provider material, credentials,
   consent, ports, or generic parameter maps. `StudioRuntimeSourceV1` is never parser-admitted or
   persistable.
3. The public entrypoint exports parsers, digest checks, and data types only. Verified:
   `src/lib/automation/studio/index.ts` re-exports `./contracts`, `./presets`, `./evidence`,
   `./evidenceLadder` and nothing else.
4. "Parsing detached data does not grant execution authority." Future integrations need their own
   ADR and an exact Canvas-owned transaction.

### What new authority CS4 grants

**None. Propose-only.** Concretely, the three properties that make that claim true and that CS4
must not weaken:

- `src/lib/automation/studio/canvasExecutor.ts` is not touched. It stays a `WeakMap` keyed on a
  frozen empty token, single-use, re-verifying `sourceObject` / `sourceHistoryObject` / `generation`
  / `sourceDigest` / `sourceRevision` plus candidate and preview digests, importable only from
  `ui/canvas/studioCandidateMaterializer`. A provider-authored candidate reaches the canvas through
  the identical token path a preset candidate uses, with no council-specific shortcut. Every input
  to `issueStudioCanvasExecutorV1` — runtime, candidate digest, preview digest — is locally computed
  from locally parsed artifacts and never read off a provider response.
- `src/lib/automation/studio/index.ts` keeps its four exports. `parseCreativeLayoutV1` is added
  (it is a parser and a data type); the compiler, render, canvasExecutor, publicationActivation and
  every provider module stay out.
- **`src/lib/automation/studio/` continues to import nothing from `src/lib/automation/provider/`.**
  Verified today by grep: zero matches. The provider client lives in a new sibling package
  `src/lib/automation/council/`, which imports studio contracts and the provider transport and is
  imported only by `src/app/creativeStudioArtifactController.ts`. The edge points one way: provider
  text in, parsed DTO out.

### The ambiguity in ADR 0035 that CS4 must resolve

ADR 0035 says candidate specs may not contain "provider material". After CS4b, `CreativeDirectionV1`
carries a provider-authored `rationale` (≤512 chars) and `CreativeLayoutV1` carries provider-authored
frame integers, and both are parser-admitted, digested, and persisted. Read literally that is a
contradiction. Read as intended — "no raw provider payloads, transcripts, opaque blobs, or
provider-supplied capability" — it is not. **The new ADR must state which reading is correct rather
than letting the milestone pass on an unexamined one.** The intended reading is the second: values
that have survived the closed grammar are Studio data regardless of who proposed them; what is
forbidden is provider material that has *not* been through the grammar.

### The new ADR

**Number: 0039** (proposed). `0035` and `0036` are taken and `0037` is currently claimed by two
competing designs; CS0 resolves that collision, and the CS4 ADR number must be confirmed after CS0,
not before. Title: *Creative Council provider authority — propose-only*.

Decision section, sketched:

- The council may dispatch N bounded, consented, text-only provider calls. Their **only** admitted
  output is a `CreativeDirectionV1` and a `CreativeLayoutV1`, both parsed by the existing
  `contracts.ts` parsers with no pre-normalization step of any kind. Malformed output is refused,
  never trimmed, rounded, clamped, defaulted, or key-stripped.
- Provider output grants no execution, publication, storage, render, or consent capability. It
  cannot name a document, layer, path, URL, port, handle, preset id, or candidate digest.
- Provider provenance is recorded on `CreativeCouncilDirectionV1`, which is a council wrapper and
  is **not** parser-admitted, so provider identity never enters a Studio artifact or a receipt.
- Values that survive the closed grammar are Studio data. Raw provider responses, call ids,
  reasoning, and correction-round enrichment are dropped at the collapse boundary and never reach a
  persisted DTO, a digest input, a receipt, or the evidence pack. (This mirrors the discipline
  `runAgentProviderTurnV1` already enforces for Agent Run.)
- One place provider prose becomes durable user-visible Studio data — `CreativeDirectionV1.rationale`
  — and the ADR says so explicitly rather than letting it pass unremarked. It is inert text bounded
  by `text()`, rendered as a React text node.
- Refusal is the default: no provider, no consent, no budget, or malformed output all land on the
  local preset tier, honestly labelled.

---

## 3. Grammar decision (the crux)

### Closed or open today: both, at different layers

**Open at the parser.** `contracts.ts:100` `element()` accepts any safe integer with
`x,y ∈ [-100_000, 100_000]` and `width,height ∈ [1, 100_000]`; `parseDesignCandidateSpecV1`
(line 101) accepts up to 32 elements with `canvasWidth/Height ∈ [1, 100_000]`. Vocabulary is closed:
`role` (5), `textSource` (4), `palette` (4), `emphasis` (3), `preset` (5), plus one cross-field rule
— `((role==='headline'||role==='body') === (textSource==='none'))` rejects.

**Closed at the compiler, and at four more places.** Verified:

1. `compiler.ts:87` `presetFor` walks the three frozen presets and accepts a spec only if the element
   count matches and every element equals `mapStudioFrameToPixelsV1(frame, w, h)` field-for-field in
   order (`matchesFrame`, line 76). Any drift ⇒ `unsupported-layout`.
2. `compiler.ts:193` `createVerifiedCandidateMaterializationRequestV1` **discards** the caller's
   `layoutFrames` and `steps` and rebuilds both from the preset table, then requires the recomputed
   digest to match. The executable plan therefore reduces to a preset id.
3. `creativeCouncil.ts:99` `verifyDirections` re-runs `planCreativeCouncilDirectionsV1` and demands
   `presetId`, `authoredBy === 'local-system-preset'`, `directionDigest`, and
   `JSON.stringify(direction)` / `JSON.stringify(evidence)` all match the locally regenerated value.
   It is called from `validateCouncilMaterialV1` (line 120) and `createCreativeCouncilTaskPlanV1`
   (line 163), both on the shipped path.
4. `compiler.ts:233` requires the three compiled `preset` ids to be all different; that set-size
   check is the entirety of what "distinctness" means today.
5. `evidenceLadder.ts:10` requires `candidate.preset === CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1[index]`
   — the three presets, in order.

So the compilable space is exactly three points per canvas size, and `verifyDirections` means a
provider today cannot even *pick* one: the menu, its order, and its prose are recomputed and
compared byte-for-byte.

### CS4 must widen the compiler. Widening only the parser changes nothing.

The widening is a new parsed artifact, not a relaxation of an existing one.

**`CreativeLayoutV1`** — kind `'creative-layout'`, registered in `PARSERS` (contracts.ts:112) so it
gets the same canonical domain-separated digest as every other artifact.

```
{ version: 'creative-studio-v1', kind: 'creative-layout',
  look: 'editorial-contrast' | 'warm-asymmetric' | 'quiet-monochrome',
  frames: readonly CreativeStudioLayoutFrameV1[] }
```

Frames are **permille** (0…10 000), the same space the presets already use, carrying the nine
`StudioDesignElementV1` fields plus `fit: 'cover' | null` and `shape: 'rectangle' | null`.

Bounds and invariants `parseCreativeLayoutV1` enforces:

- `x, y ∈ [0, 10_000]`; `width, height ∈ [1, 10_000]`; **`x + width ≤ 10_000` and
  `y + height ≤ 10_000`**. Containment is unenforced today, and `mapStudioFrameToPixelsV1`
  lines 19–22 *clamp* instead. Unclamped-by-parser plus clamped-by-mapper is exactly the silent
  repair ADR 0035 forbids. Verified: all 13 preset frames are already contained, so enforcing this
  costs nothing and makes the clamp unreachable.
- **All four coordinates are multiples of 10** (0.1%). This kills coordinate jitter as a gaming
  vector and keeps the digest space small. Note: the distinctness survey proposed multiples of **25**;
  that is wrong — `editorial-hero`'s headline `y = 680` is not a multiple of 25, so a 25-quantum
  would reject a shipped preset. Verified: every coordinate in all three presets is divisible by 10.
- **Cardinality: exactly one `image`, exactly one `headline`, exactly one `body`, exactly one
  `treatment`, and at most one `shape` — so 4 or 5 frames, never more.** This is tighter than the
  8-frame cap the grammar survey suggested, and it is deliberate: `prepareCandidate.ts:183`
  `layerId(candidateDigest, role)` keys the layer id on role alone, so two same-role frames would
  produce colliding `Layer.id` values, and `prepareCandidate.ts` finds its layers by an
  `id.endsWith('-image')` suffix match. Capping each role at one means **`prepareCandidate.ts` needs
  no change at all**, which removes an entire class of risk.
- **Canonical frame order is pinned by the parser**: `image, shape?, headline, body, treatment`.
  `prepareCandidate.ts` reorders unconditionally to `[image, shape?, headline, body]` and discards
  authored order. Pinning the order in the parser means nothing authored is silently discarded,
  rather than the renderer quietly ignoring a stacking order the model chose.
- Field-presence per role, currently only true because a human wrote the table:
  `image ⇒ fit === 'cover' && shape === null`; `shape ⇒ shape === 'rectangle' && fit === null`;
  `treatment | headline | body ⇒ fit === null && shape === null`.
- `treatment` must be full-bleed (`0, 0, 10_000, 10_000`). All three presets are.
- The five element enums stay closed and unchanged. They are the materializer's executable
  vocabulary (`prepareCandidate` switches on `role`/`textSource`/`palette`/`emphasis`;
  `frozenStudioLookV1` is total only over the three looks in `materializationMapping.LOOKS`).
  Widening them is a materializer change, not a grammar change, and is out of scope.
- Budget: a 5-frame layout is ≈ 60 canonical-JSON nodes, comfortably under
  `AUTOMATION_CORE_BUDGETS.parser.maxNodes = 1_024`. This matters because
  `canonicalCreativeStudioArtifactV1` **throws** on budget overflow (contracts.ts:113) and callers
  including `validateCouncilMaterialV1` do not wrap it — overflow is a crash path, not a refusal
  path. The 4-or-5 cap keeps it unreachable.

**`DesignCandidateSpecV1` gains `layoutDigest: StudioDigest`.** Because the parser uses
`readExactDataRecord` with an exact required-key list, this is a grammar version bump, not an
additive change; there is no back-compat obligation (ADR 0035: pre-release cutover, no older schema
is accepted).

**Compiler changes.** `presetFor(spec)` becomes `layoutFor(spec, layout)`, reusing `matchesFrame`
**verbatim** against the authored frames. This is the single most important design property in CS4a:
authoring and verification cannot drift, because verification is still recompute-the-one-mapping and
require exact equality, never a tolerance. `CompiledDesignCandidateV1.preset` becomes a discriminated
union — `{ kind: 'system-preset'; id }` | `{ kind: 'authored-layout'; layoutDigest }`.
`validateCompiledCandidatePlanV1` takes the parsed layout as an argument instead of reading the
module-global preset table. `createVerifiedCandidateMaterializationRequestV1` re-parses the layout
internally and rebuilds `layoutFrames`/`steps` from *that*, never from the caller object, preserving
"ports never receive caller objects" and the detached `{...frame}` snapshots the canonical-JSON
alias rule needs (compiler.ts:110-114). New result codes: `layout-invalid`, `layout-mismatch`,
`collapsed-direction-set`.

**Presets are re-expressed, not deleted.** `presets.ts` keeps the three records; each additionally
exposes its frames in the shape `parseCreativeLayoutV1` admits, so the fallback tier and the provider
tier converge on one compiler and one verification path. There is no second code path for presets.

**One thing the surveys were uncertain about, and the answer.** The finish plan's phrase "the
existing bounded zero-authority candidate grammar" is genuinely ambiguous between the parser grammar
and the compiler grammar. **Resolving it is step zero of CS4a**, and this spec resolves it: the
provider authors a `CreativeLayoutV1` in permille; the pixel `elements` on the candidate spec stay
locally derived by `createSystemPresetCandidateSpecV1`'s successor and are checked against the layout
by the existing exact-equality recompute. A provider never authors pixels. If it did, the
single-`frameMapping` guarantee — the property the north star names explicitly — would die.

---

## 4. Architecture

### Fanout (CS4b)

`src/lib/automation/council/councilProviderTurn.ts`, a sibling of `runAgentProviderTurnV1` and not an
extension of it. `agentProviderTurn.ts`'s tool declaration set is deliberately fixed for provider
prompt-cache stability (ADR 0032) with `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20` and only two
or three slots of slack; adding council tools there is the wrong move. The sibling reuses the shape:
`toolChoice: 'required'`, single function call per response, reject output text alongside function
calls, the same tool definitions on repair rounds, one closed rejection taxonomy with an exhaustive
corrections `Record` (so adding a code without deciding what it teaches is a compile error), and a
collapse function returning parsed-or-refused.

**N = 3.** The task framing said "three-to-five". Five is not expressible and I am not raising four
constants to get it: `CREATIVE_STUDIO_BUDGETS_V1.maxDirections = 4` and `maxCandidates = 4`
(contracts.ts:17), `CREATIVE_STUDIO_CANDIDATE_COUNT_V1 = 3` (presets.ts:8),
`CREATIVE_COUNCIL_BUDGETS_V1.maxCandidates = 3`, and `verifyDirections` /
`createCreativeCouncilTaskPlanV1` / `synthesizeCreativeCouncilV1` each hard-code the literal 3.
N = 3 requires none of them to move upward, which keeps CS4b's diff about the provider rather than
about arithmetic.

Dispatch is genuinely parallel — `Promise.all` over three calls sharing one `AbortController` — not
modelled on `runCreativeCouncilCritiqueRoundV1`'s serial nested await loop. Each call carries a
`waitForAgentRunDispatchSlot` reservation (30 ms spacing, negligible at N = 3).

### Parsing: identical path for preset and provider

The provider response is `JSON.parse`d inside a `try`, then handed straight to
`parseCreativeLayoutV1`, `parseCreativeDirectionV1`, and `parseDesignCandidateSpecV1` — **the same
functions, with nothing between parse and grammar.** No trimming, no rounding, no default-filling,
no key-stripping: `readExactDataRecord` rejects an unknown key by rejecting the whole record, which
is also the anti-smuggling gate for a `command` / `url` / `layerId` / `handle` key. The
descriptor-safe primitives in `src/lib/automation/core/exactData.ts` — which reject foreign
prototypes, symbol keys, accessor properties, and sparse arrays, and never invoke a caller getter —
are what make it safe to feed hostile JSON to the same parser a local preset uses. They are not
changed and no normalization helper is added alongside them.

`hasAuthority()` (agentProviderTurn.ts:371) is reused on the raw call arguments before collapse. It
walks to depth 5 and rejects any non-plain object it meets, so the council response must be **flat**:
`{ direction, rationale, hierarchy[], referenceDigests[], look, frames[] }` with frames as records of
scalars. That is depth 3.

### Local presets as the fallback tier

Modelled on `src/lib/automation/provider/localPlanningFailure.ts`, which CS4b reuses rather than
reinvents: a closed failure taxonomy, `transfer: 'provider-not-contacted' | 'sent-or-may-have-been-sent'`
defaulting pessimistic, and the fixed recovery policy `{ freshConsent: true, neverAutoRetry: true,
preserveCurrentPreview: true }`.

- `directionTemplate()` and `planCreativeCouncilDirectionsV1` are renamed
  `localFallbackDirectionTemplate()` / `planLocalFallbackDirectionsV1` and demoted. They are the
  fallback tier, not dead code.
- `verifyDirections` splits per provenance arm. Local arm: byte-identical regeneration equality,
  unchanged. Provider arm: `parseCreativeDirectionV1` admits it; `authoredBy === 'provider-proposal'`;
  `directionDigest === await digestCreativeStudioArtifactV1(direction)` (self-consistency, already
  the pattern at line 105); `referenceDigests ⊆` the reference board; `layoutDigest` matches the
  candidate's; and the set passes the distinctness gate. It **never** regenerates.
  Getting this split wrong is the single riskiest edit in CS4 — too loose and provider text bypasses
  validation, too tight and the preset tier loses its anti-tamper check.
- `candidateUsesOnlyDirectionPresets()` (line 89) is deleted and replaced by
  `candidate.layoutDigest === direction.layoutDigest` for both arms. It is a look-token allowlist
  keyed on `presetId`, a provider direction has no preset id to key on, and for preset-derived specs
  it is already implied by `presetFor`'s stricter field-for-field check.
- `CREATIVE_COUNCIL_PRESET_IDS_V1 = CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1` (line 21) is removed. It
  welds council direction identity to compiler preset identity.
- The tier is labelled honestly in the UI, exactly as `AgentRunWorkspace.tsx:6758` labels
  local-planner runs with `AGENT_LOCAL_PLANNER_VERSION` instead of a model id.
- Fallback is **whole-set only**: preset directions are used when there was no provider round at all
  (offline, consent declined, budget exhausted before the first call). Presets never top up a short
  provider set — see §5.

### The five roles

Today `StudioRoleV1` (contracts.ts:24) appears outside `creativeCouncil.ts` in exactly two places:
its own definition and the `role` field of `DesignCritiqueV1`. Zero UI files. Inside the council,
`scopedReferences()` (line 57) is a real per-role reference allowlist, but
`createCreativeCouncilRoleInputV1` — the whole point of which is role-scoped input — is **never
called by `runCreativeCouncilCritiqueRoundV1`**: line 207 dispatches the full unscoped brief, the
raw candidate and the raw artifact, with `role` as a bare label. The roles are decorative.

**CS4b makes three of them load-bearing on the authoring fanout.** Each of the three calls is a
different role — `art-director`, `layout-type`, `image-color` — and receives
`createCreativeCouncilRoleInputV1(role, ...)`, which already forbids pixels, branches, sources, paths
and handles (`Pick<ReferenceBoardItemV1, 'digest'|'role'|'summary'|'width'|'height'>`), plus a
role-specific instruction. `scopedReferences()` is extended into the full role-scoped projection
rather than a new one being invented. This is not decoration: without different information per call,
three identical models get three identical prompts and the disagreement is theatre.

`brand-accessibility` and `production` remain a type in CS4b and are reserved for the critique tier.
That is an honest statement, not an oversight: they are reviewer roles with nothing to author.

### Where it lands in the controller

`src/app/creativeStudioArtifactController.ts` lines ~338-356 are the only live authoring path:
`planCreativeCouncilDirectionsV1` → `createSystemPresetCandidateSpecV1({ preset: item.presetId })`
→ `createCreativeCouncilTaskPlanV1` → `compileCreativeStudioDirectionsV1` → render. CS4b inserts the
fanout before spec construction and decouples spec construction from `item.presetId`, so a provider
direction supplies its own layout. Line 411's `synthesizeCreativeCouncilV1({ candidateDigests,
critiques: [] })` — literally an empty array, which makes every candidate come back
`state: 'uncertain'`, `rank: null`, `dissent: []`, and which `CreativeStudioRoot.tsx` never reads
(verified: 0 occurrences of `synthesis`) — is CS4c's problem, not CS4b's.

---

## 5. Distinctness

### The metric

A pure local function in a new module `src/lib/automation/studio/candidates/distinctness.ts` — no
capability, no port, no provider import — over two `CreativeLayoutV1` values. **It operates on the
authored permille frames, not on the pixel `elements`.** That resolves a disagreement between the
surveys (one proposed normalized pixels, one permille): permille is canvas-independent by
construction, so the canvas-scale-invariance problem and the lossy pixel→normalized round-trip
through `mapStudioFrameToPixelsV1`'s clamping and rounding both disappear rather than being tested
around.

All rectangle work uses exact algebra (coordinate-compression sweep over ≤5 axis-aligned rects), not
rasterization, so the corpus numbers are properties of the metric and not of a grid size.

**Materiality floor.** Before any axis is computed, drop every frame whose area is < 2% of the
canvas (200 000 permille²). All 13 preset frames pass. This closes the "add a decorative crumb to
bump the inventory axis" vector.

**Three structural axes.**

- **A1 — Element inventory.** The multiset of `role` over material frames. **Boolean: A1 fires iff
  the multisets differ.** The Sørensen–Dice distance `1 − 2·|A ⊓ B| / (|A| + |B|)` is also computed
  and reported for the compare board, but it is not thresholded. Reason: under the 4-or-5 cardinality
  the only degree of freedom is presence or absence of the `shape` panel, so d1 ∈ {0, 0.111} and a
  numeric threshold would be theatre. **A1 is a one-bit axis and the spec says so plainly.** (The
  distinctness survey proposed τ1 = 0.10; with the real value 0.111 that sits 0.011 from the
  threshold and would have failed the survey's own ±0.02 margin guard. Making it boolean is the fix.)
- **A2 — Image framing.** `1 − IoU` over the `image` rect. **τ2 = 0.25** — full-bleed versus a photo
  that surrenders a quarter of the canvas.
- **A3 — Type zoning.** Union of the `headline` and `body` rects, coverage rasterized onto a 3×3
  thirds grid, L1-normalized, total variation. **τ3 = 0.35.** Quantizing to thirds makes the axis
  translation-tolerant: nudging a block inside its zone scores ≈ 0, and since a headline is typically
  70–80% of type area, τ3 = 0.35 means "the primary type block changed zone" and refuses "only the
  small block moved".

**Two reported, non-conferring axes.** A4 colour-role (area-weighted total variation over the four
palette tokens, ink-bearing roles only) and A5 look (0 or 1). Computed, shown on the compare board,
stored in the evidence pack, and **structurally incapable of conferring distinctness** — because
palette and filter chain are precisely the two dials the "Subtle/Proposed/Strong" failure mode turns.

**Two spec fields may never become axes.** Element `preset` reaches pixels nowhere (it is read only
by `matchesFrame`, the deleted council allowlist, and `evidenceLadder`), and `emphasis` reaches
pixels only via `=== 'strong'` (`prepareCandidate.ts:291`), so `normal` versus `muted` is invisible.
They are exactly the dials a provider would turn to fake variety.

**Combination rule.**

> A **pair** is DISTINCT iff at least **2 of the 3** structural axes fire.
> A **set** is DISTINCT iff **every pair** in it is distinct.

Distinctness is not transitive, so the set test is an all-pairs clique test, not "minimum pairwise
distance ≥ τ" over a scalar. An advisory scalar `D = 0.25·d1 + 0.25·d2 + 0.25·d3 + 0.15·d4 + 0.10·d5`
is emitted for the compare board and for clique tie-breaking, and **is never the gate**. Deliberately
rejected: any "…or one axis is very large" override. That is the knob that gets tuned to green later,
and this program does not hand-tune budgets to green.

### The metric's verdict on the shipped presets

I re-derived these by hand with exact algebra; they agree with the survey's raster table to three
decimals.

| pair | A1 (Dice) | A2 image | A3 type zone | axes fired | verdict |
|---|---|---|---|---|---|
| editorial-hero ↔ asymmetric-poster | 0.111 (differ) | 0.380 | 0.388 | 3/3 | DISTINCT |
| **editorial-hero ↔ minimal-quote** | **0.000 (same)** | **0.000** | 0.879 | **1/3** | **COLLAPSED** |
| asymmetric-poster ↔ minimal-quote | 0.111 (differ) | 0.380 | 0.728 | 3/3 | DISTINCT |

**The shipped preset trio fails the gate CS4 introduces, and that is the correct answer.**
`editorial-hero` and `minimal-quote` share a byte-identical image frame — `(0, 0, 10 000 × 10 000)`,
`soft-photo`, `cover` — and an identical role bag `[image, headline, body, treatment]`. Their only
structural difference is the headline/body pair sliding down and resizing. That is one composition
with the type moved and the filter changed: the audit's "Subtle/Strong" pattern, in the shipped code.

One correction to the distinctness survey: it called the two `treatment` frames "byte-identical".
They are not — the geometry is identical but the element `preset` differs (`high-contrast` versus
`minimal`). This does not change the conclusion, because element `preset` is render-inert, but the
spec records it so nobody re-derives a wrong fact from it.

**CS4a therefore includes re-skeletoning `minimal-quote`** — an inset image window with a generous
margin, or a horizon-split band — so the fallback tier can pass the standard the milestone
introduces. Shipping a fallback that fails its own gate is not an option, and neither is exempting
the fallback from the gate.

### Refusal behaviour when directions collapse

**Never repair.** Splicing provider direction A's prose onto layout B fabricates a designer's intent.
Three tiers, in order:

1. **One bounded, axis-constrained re-ask.** Compute the maximum mutually-distinct subset, then
   re-ask only for the slots that must be replaced, with the prompt carrying the structural
   signatures already taken (role bag, image rect, type-zone vector) as forbidden regions. This is a
   fresh independently-validated proposal, not a repair of a rejected one. **Capped at exactly one
   extra round.** Uncapped, it is a rejection sampler that eventually rolls a lucky set — faking with
   extra steps.
2. **Surface fewer, honestly.** If it still collapses, present only the maximal distinct subset
   (2, or 1) and name the collapse in plain language: *"Two of the three directions placed type in
   the same zone over the same full-bleed photo — only two independent directions are shown."*
3. **Whole-set preset fallback** only when there was no provider round at all.

**Presets never top up a short provider set.** Three reasons: the mixed set must pass the same gate,
and with a 3-preset pool the top-up candidate is usually the one that collapses against the surviving
provider direction, so the option is not reliably available; a stock template inside a board framed
as independent proposals makes the board's claim untrue, which is the audited failure mode one level
up; and it converts a real refusal into a full-looking board.

Clique selection is deterministic and order-independent: build the graph over the N directions,
brute-force the maximum clique (N ≤ 3, so 8 subsets), ties broken by greatest sum of pairwise `D`
then by lexicographic `candidateDigest` order. Order-independence is a property test, not a hope.

### Where the gate runs

On layouts, **before compile and before render**, so a collapsed set costs zero render budget. It is
called from the council's direction-set assembly and returns the new refusal code
`collapsed-direction-set`. The compiler's cheap identity checks (`duplicate-direction`,
`duplicate-candidate`) stay where they are so the two kinds of failure remain legible.

---

## 6. Work breakdown

### CS4a — Authored layout grammar (no provider code)

1. **Step zero: resolve the grammar ambiguity in writing.** Add the paragraph above to this spec's
   record in `PLAN.md` and confirm with the owner that "the existing bounded grammar" means the
   parser grammar plus a new authored-layout artifact, not the three-preset whitelist. Everything
   below depends on it.
2. `parseCreativeLayoutV1` + `CreativeLayoutV1` in `contracts.ts`; registered in `PARSERS`; exported
   from `studio/index.ts`. `DesignCandidateSpecV1` gains `layoutDigest`. Full negative-test matrix
   (§7) lands with it. Verifiable alone: `npm run typecheck`, `contracts.test.ts` green.
3. `distinctness.ts` + `distinctness.test.ts` + the fixture corpus. Pure module, no dependents yet.
   Verifiable alone.
4. Re-express the three presets as `CreativeLayoutV1` values and assert round-trip equality against
   `presets.ts`. **Re-skeleton `minimal-quote`** so the trio passes the gate; record the old and new
   per-axis numbers in the corpus.
5. Compiler: `layoutFor` replaces `presetFor`; `CompiledDesignCandidateV1.preset` becomes a union;
   `validateCompiledCandidatePlanV1` takes the layout as an argument;
   `createVerifiedCandidateMaterializationRequestV1` re-parses and rebuilds from the layout. New
   codes `layout-invalid`, `layout-mismatch`, `collapsed-direction-set`.
6. `evidence.ts` carries `layout` into the pack input and binds `layoutDigest` into the signed
   record (lines ~150-158 rebuild via `compileExactCreativeStudioCandidateV1` and compare
   `preset` + `JSON.stringify(layoutFrames)`; without this the pack silently stops proving what it
   proves today). `evidenceLadder.ts:10`'s index-aligned preset assertion becomes "each candidate
   re-verifies its own materialization digest and the layout digests are pairwise distinct";
   `executedCaseCount: 0` and the `provider-quality` exclusion stay.
7. Short candidate sets: relax the hard 3 **downward** to 1..3. Blast radius, all verified present:
   `CREATIVE_STUDIO_CANDIDATE_COUNT_V1`; `compiler.ts` (`wrong-candidate-count`, the 3-tuple result,
   the duplicate set-size checks); `render.ts` (3-tuple in and out — the FIFO restore contract is
   load-bearing for the single reverted canvas branch and must survive intact); `creativeCouncil.ts`
   (`candidates.length !== 3`, `directions.length !== 3`, `artifacts.length !== 3`, the
   `for (index = 0; index < 3)` critique loop, `scheduledRoles`' three-element tables,
   `synthesizeCreativeCouncilV1`'s `candidateDigests.length !== 3`, budgets `maxCandidates` /
   `maxArtifacts`); `evidenceLadder.ts` (`readDenseDataArray(candidates, 3)`);
   `creativeStudioArtifactController.ts`'s `tuple()` helper; `CreativeStudioRoot.tsx`'s
   "Generate three deterministic previews" copy. **This step is the largest single item in CS4a and
   should be treated as its own sub-milestone.**
8. Controller and workspace: authoring path builds a layout, compiles, renders; the "three
   deterministic previews" copy becomes accurate.

### CS4b — Council provider fanout

9. **ADR 0039** written and reviewed *before* any provider code. Number confirmed post-CS0.
10. `src/lib/automation/council/` created: `councilProviderTurn.ts` (closed rejection taxonomy +
    exhaustive corrections `Record` + collapse-to-parsed-or-refused), a role-scoped prompt projection
    built on `createCreativeCouncilRoleInputV1` and `scopedReferences`, and the parallel fanout.
    `inertWire()` from `hostedAgentTransport.ts:110` is copied verbatim for any council DTO that
    crosses the wire — it is a real prototype-pollution defence, not ceremony.
11. Transport decision: whether council calls ride the deployed `agent-provider-turn` Edge Function
    or a new one. The council request is not an `AgentTurnRequestV1`, so most likely a second
    function is needed; it must restate `MAX_HOSTED_AGENT_TURN_REQUEST_BYTES`,
    `MAX_HOSTED_AGENT_PROVIDER_REQUESTS_PER_TURN = 3`, and the same `runtime_config`
    `agent_turn_daily_limit` RPC rather than inventing new bounds. Server core written to
    `hostedAgentTurnCore.ts`'s constraints: no Node builtins, no `import.meta.env`, no DOM,
    key-as-argument-only, failure taxonomy a subset of `AGENT_COMPANION_FAILURE_CODES`.
12. Consent surface modelled on `agentPreviewConsent.ts`: one consent per council generation, copy
    that enumerates exactly what is sent (brief text, brand policy, reference **summaries**) and
    states explicitly that no reference images ride. No standing council grant is invented.
13. `verifyDirections` split per provenance arm; `candidateUsesOnlyDirectionPresets` deleted;
    `CREATIVE_COUNCIL_PRESET_IDS_V1` alias removed; `authoredBy` becomes the closed union;
    `validateCouncilMaterialV1`'s cross-binding extended with `layoutDigest`.
14. Fallback tier wired: refusal taxonomy, `neverAutoRetry`, fresh consent, honest label.
15. Cassette canary registered in `REPLAY_CANARIES_V1` plus its `scripts/*-canary.ts`. If the call
    uses an endpoint other than `…/models/<m>:generateContent` or `…/interactions`,
    `cassetteTransportForPath` must learn it or every recording refuses as
    `cassette-unsupported-transport` — a one-line fix and a silent trap if found during recording.
16. Bundle: confirm the council module lands in the on-demand `creative-studio-lazy` class and that
    no transport reaches a precached chunk. Run bundle-auditor before and after. **Budgets are not
    hand-tuned.**

### CS4c — Critique rounds live (optional; may defer to CS5)

17. Raise `CREATIVE_COUNCIL_BUDGETS_V1.critiqueTimeoutMs` from 5 000 deliberately (both provider
    transports use a 45 s deadline; at 5 s a provider-backed port aborts essentially every call and
    surfaces as `cancelled` with no signal that the timeout was structural).
18. Replace the serial nested await loop with a bounded-concurrency dispatch; keep the synchronous
    pre-await slot reservation (lines 203-204) and the post-await runtime re-fence (line 209)
    exactly as they are — with real network latency the re-fence becomes the primary staleness
    defence.
19. Controller calls `registerCreativeCouncilLiveSessionV1` / `openCreativeCouncilSessionLedgerV1` /
    `runCreativeCouncilCritiqueRoundV1` before synthesis, replacing `critiques: []`.
20. `CreativeStudioRoot.tsx` surfaces advisory ranks, per-role dissent, and sticky blockers. Without
    this the council stays invisible whatever the backend computes.

---

## 7. Testing

### Distinctness fixture corpus (CS4a)

`src/lib/automation/studio/candidates/__fixtures__/distinctness/`, driven by
`distinctness.test.ts`.

- **Golden numeric anchors.** The three shipped presets with per-axis distances asserted to three
  decimals, *including* the recorded fact that `editorial-hero ↔ minimal-quote` is `A1 same /
  A2 0.000`. Also the post-re-skeleton trio. Any refactor that moves a number moves a visible
  constant in a reviewed diff.
- **Known-collapsed families, one per gaming vector**, each must return COLLAPSED: *parameter-variant*
  (same skeleton, type nudged within its zone, palette and look swapped); *scale-dial* (identical
  positions, headline height ×1.5 — literally Subtle/Proposed/Strong); *decorative-crumb* (identical
  layout plus one 1%-area shape, which proves the materiality floor); *inert-token* (identical
  geometry, differing only in element `preset` and `emphasis` normal↔muted) which must score
  **exactly 0.000 on every axis** — the regression test that inert fields never became axes.
- **Known-distinct triple**: hand-built three-skeleton set (full-bleed / split-panel /
  inset-window-with-margin).
- **Documented-decision fixture**: a left-right mirrored split-panel pair scores DISTINCT under
  A2/A3. That is a judgment call, so it lives in the corpus as an explicit decision rather than an
  accident nobody noticed.
- **Invariance properties**: symmetry on every axis; identity `d(A,A) = 0` and a triple of identical
  layouts → COLLAPSED; permutation invariance of both verdict and selected clique; frame-order
  invariance within one layout.
- **Margin guard**: fail if any corpus item's A2 or A3 distance sits within ±0.02 of its threshold.
  This makes "nudge τ3 until the fixture passes" a visible test failure. (A1 is boolean and exempt.)

### Cassette strategy (CS4b) — and what it will and will not cover

`tests/cassettes/` currently contains **only `README.md`**. Verified. `run-cassette-replay-canaries`
exits 0 with `cassette-corpus-empty` plus a stderr warning; commit `60501e2` deleted the last real
cassette and `74f20f0` loosened the runner test to permit future recordings. **CS4b's cassette tests
will therefore be recorded-but-skipped in CI until the owner records against a live key, and this
spec does not claim CI provider-contract coverage it will not have.**

The real weight is carried by unit tests on two existing patterns: `agentProviderTurn.test.ts:63`'s
fake responder (`responder: async () => response`, a `call(name, args)` helper, refusals asserted
with `rejects.toThrow`) and `providerCassette.test.ts:102`'s temporary in-memory corpus. Two recorded
fanouts — one collapsed, one distinct — are driven end-to-end through parse → distinctness → compile
when the corpus exists.

### Refusal matrix

Every row is a test, and every row must produce a *closed code*, never a repaired value.

| Input | Refused at | Code |
|---|---|---|
| Response is not JSON | `JSON.parse` in `try` | `provider-output-invalid` |
| Extra key on any record (`command`, `url`, `layerId`, `handle`) | `readExactDataRecord` — whole record, never key-stripped | `provider-output-invalid` |
| Authority key at any depth ≤5 | `hasAuthority()` | `authority` |
| Frame out of `[0,10_000]`, or `x+width > 10_000` | `parseCreativeLayoutV1` | `layout-invalid` |
| Coordinate not a multiple of 10 | `parseCreativeLayoutV1` | `layout-invalid` |
| Two frames with the same role; missing image/headline/body/treatment; >5 frames | `parseCreativeLayoutV1` | `layout-invalid` |
| Wrong `fit`/`shape` for role; non-full-bleed treatment | `parseCreativeLayoutV1` | `layout-invalid` |
| `look` outside the three closed ids | `parseCreativeLayoutV1` | `layout-invalid` |
| Text role without a text source, or vice versa | `element()` cross-field rule | `invalid-input` |
| `rationale` >512 chars or containing C0/DEL | `text()` | `invalid-input` |
| `referenceDigests` not on the board | provider arm of `verifyDirections` | `invalid-input` |
| `spec.elements` ≠ recomputed `mapStudioFrameToPixelsV1` of the layout | `layoutFor`/`matchesFrame` | `layout-mismatch` |
| Directions collapse | distinctness gate, pre-compile | `collapsed-direction-set` |
| Collapse persists after one re-ask | council | surfaced short, with copy |
| Provider unavailable / consent declined / offline | transport predicate, pre-envelope | whole-set preset fallback, `neverAutoRetry` |
| Daily quota or per-turn request cap hit | server | `budget` → fallback tier |
| Source changed mid-fanout | `sourceIsCurrent` / runtime witness | `source-stale` |
| Preview over budget from an authored layout | `render.ts` | `preview-over-budget` (never a resize) |

Offline-fallback tests: with no companion and no hosted transport, the Directions stage must be
byte-identical to CS4a's behaviour — no envelope constructed, no `allowRemoteContent` claim, no
consent surface — mirroring `AgentRunWorkspace.tsx:1439`'s `providerSourceOffered` gate.

---

## 8. Acceptance criteria

CS4a:

- `parseCreativeLayoutV1` rejects every row of the refusal matrix that names it, and
  `mapStudioFrameToPixelsV1`'s clamp is provably unreachable for every parser-admitted layout (a test
  asserts it, so clamping can never become silent repair).
- The three presets round-trip through the layout artifact to byte-identical compiled plans; the
  re-skeletoned trio passes the distinctness gate; the corpus records the pre-re-skeleton failure as
  a fact.
- The margin guard passes with no threshold edited to make it pass.
- A candidate set of 1, 2, or 3 compiles, renders, and displays.
- Green: `tsc`, the full Vitest battery (currently 9 296 passing / 3 skipped across 746 files on
  `codex/studio-finish`), `docs:check`, `ui:contract:check`, `automation:artifacts:check`,
  `agent:parity:check`, `hosted:check`, production build. **Bundle gate green** — which requires CS1
  to have resolved the pre-existing +20.63 kB non-Agent on-demand overage first, without hand-tuning
  constants.

CS4b:

- ADR 0039 merged before the first line of provider code.
- `grep -r "automation/provider" src/lib/automation/studio/` returns nothing.
- `src/lib/automation/studio/index.ts` exports exactly `./contracts`, `./presets`, `./evidence`,
  `./evidenceLadder`, plus the new layout parser — and nothing else.
- `src/lib/automation/studio/canvasExecutor.ts` is unmodified in the CS4 diff. This is the cleanest
  single proof that opening the grammar granted no authority.
- Three role-scoped calls dispatch in parallel, each receiving a different
  `CreativeCouncilRoleInputV1`; a test asserts the three prompts differ.
- Every refusal-matrix row produces its closed code with no value repaired.
- With no provider available, the workspace is byte-identical to CS4a and the tier is labelled.
- Bundle gate still green; bundle-auditor before/after recorded in the PLAN.md entry.
- The cassette canary is registered and runs; CI is expected to report `cassette-corpus-empty` until
  the owner records, and the PLAN.md entry says so rather than implying coverage.

---

## 9. Cost

Per council generation, at N = 3, text-only:

| | Value |
|---|---|
| Provider turns | 3 (6 worst case, with the single bounded re-ask) |
| Server-side provider requests | ≤ 9 (≤ 18 with the re-ask), at `MAX_HOSTED_AGENT_PROVIDER_REQUESTS_PER_TURN = 3` |
| Daily quota consumed | 3 of `HOSTED_AGENT_TURN_DAILY_QUOTA_DEFAULT = 200` (6 worst case) |
| Wall clock | ~45 s (the per-turn deadline on both transports), ~90 s with the re-ask |
| Request bytes | single-digit KB per call against a 2.5 MiB ceiling |
| Output tokens | ≤ 4 096 per call, matching Agent Run's `maxOutputTokens` |

Bytes only become a real constraint if reference **images** ever ride: `AGENT_TURN_MAX_REQUEST_WIRE_BYTES_V1`
(2 621 440) and `AGENT_TURN_MAX_PREVIEW_DATA_URL_BYTES_V1` (2 097 152) are **per request**, and
nothing in the tree bounds N concurrent requests in aggregate. **CS4 therefore ships text-only
council requests** — brief, brand policy, and the bounded reference *summaries*
`ReferenceBoardItemV1` already carries. No image parts, no preview manifest, no ADR 0033 machinery.
If images are ever wanted, an aggregate-across-the-fanout budget must be added first and the consent
copy must say what rides.

Wall clock is the real user-visible cost. A 45 s Directions stage is a different interaction from an
instant one and the workspace must show progress and allow cancel; the existing `AbortSignal` plumbing
through `planCreativeCouncilDirectionsV1` and the controller already supports it.

---

## 10. Risks and open questions

**Contradictions between the four surveys, named, with the finding I believe.**

1. *"Three-to-five parallel calls."* The task framing said 3–5; the provider survey established that
   5 is not expressible without raising four independent constants, one of which
   (`CREATIVE_STUDIO_BUDGETS_V1.maxDirections = 4`) 5 would exceed outright. **I believe the provider
   survey** — I verified `maxDirections: 4`, `maxCandidates: 4` at contracts.ts:17 and
   `CREATIVE_STUDIO_CANDIDATE_COUNT_V1 = 3` at presets.ts:8 myself. CS4 ships N = 3.
2. *Preset trio geometry.* The distinctness survey called `editorial-hero`'s and `minimal-quote`'s
   `treatment` frames "byte-identical". **This is wrong** — I read both: geometry matches, element
   `preset` differs (`high-contrast` vs `minimal`). The conclusion is unaffected because element
   `preset` is render-inert. The *image* frames genuinely are byte-identical.
3. *Coordinate quantum.* The distinctness survey proposed multiples of 25. **Wrong** — I checked
   every preset coordinate; `editorial-hero`'s headline `y = 680` is not a multiple of 25 and the
   rule would reject a shipped preset. Multiples of 10 admits all 13 frames. CS4 uses 10.
4. *A1 threshold.* The distinctness survey set τ1 = 0.10 and also proposed a ±0.02 margin guard;
   the real Dice value for the distinct pairs is 0.111, a margin of 0.011, so the survey's own guard
   would have failed. **I re-derived all nine axis values by hand with exact algebra and they match
   the survey's raster table to three decimals**, so the numbers are right and the threshold is
   wrong. A1 becomes boolean.
5. *Metric domain.* One survey computes on normalized pixels, another says permille makes it
   computable. **Permille wins**: it is canvas-independent by construction, so the canvas-scale
   invariance hazard and the lossy pixel round-trip through the clamping mapper both stop existing
   rather than being tested around.
6. *Frame cap.* The grammar survey proposed ≤8 frames; the distinctness survey proposed 4–6. **CS4
   uses exactly 4 or 5 with one frame per role**, tighter than both, because that is the bound at
   which `prepareCandidate.ts` needs no change: its `layerId(digest, role)` scheme collides on two
   same-role frames and it locates layers by `id.endsWith('-role')`.
7. *Where the real closure lives.* The council survey emphasised `candidateUsesOnlyDirectionPresets`;
   the grammar survey emphasised `presetFor`. Both are true at different layers and it is not a
   contradiction: `presetFor` is the geometry lock in the compiler, and
   `candidateUsesOnlyDirectionPresets` is the council's independent, weaker look-token check.
   For preset-derived specs the latter is implied by the former, so it is deleted.

**Open questions requiring an owner decision.**

- **The text-frame font-size clamp.** `prepareCandidate.ts:199` computes
  `fontSize = max(12, round(frameHeightPx / (strong ? 3 : 4)))`. On a small source (a ~400 px-tall
  document, `minimal-quote`'s body frame) that floor is reachable **today**, before CS4. Adding a
  compile-time minimum text-frame height would make some small sources refuse where they currently
  render clamped text. That is a user-visible behaviour change and this spec does not make it
  silently — decide: enforce and refuse, or leave the clamp and document it as known lossy.
- **Transport shape.** Second Edge Function versus riding `agent-provider-turn`. I could not verify
  the deployed function source or the `runtime_config` RPC (not read in this pass), so the 200/day
  figure is the documented default and the live limit may differ.
- **CS4c's fate.** Ship with CS4b, or defer to CS5 alongside the evaluators. The machinery is built
  and tested against a fake port but **has never executed against a real provider even once**; the
  5 s `critiqueTimeoutMs` and the synchronous pre-await slot reservation under genuine concurrency
  are both unverified under real latency.

**Risks.**

- The `verifyDirections` split is the highest-consequence edit in the milestone and it is only nine
  lines, which is exactly why it will be under-reviewed. Every rejection path in `creativeCouncil.ts`
  returns a bare `null` with no coded reason, so getting it wrong fails silently and undiagnosably.
  CS4a should add coded refusals to that file before CS4b touches it.
- The 12-critique budget is exactly saturated by the current schedule (2 roles × 3 candidates ×
  2 rounds = 12 = `CREATIVE_STUDIO_BUDGETS_V1.maxCritiques`). Any change to role scheduling,
  candidate count, or round count silently trips `budget-exhausted`. This coupling is documented
  nowhere in the source; CS4a should add the comment even though CS4a does not change the schedule.
- `confidence` is derived, never reported: `creativeCouncil.ts:215` computes it from `disposition`
  and `synthesizeCreativeCouncilV1` rejects the whole synthesis if it disagrees, so
  `CreativeCouncilConfidenceV1`'s `'low'` arm is unreachable and a provider cannot express
  uncertainty. Any CS4c design assuming self-reported confidence must change both sites together.
- `text()` (contracts.ts:83) rejects C0 controls and DEL but **not** bidi overrides (U+202A–U+202E).
  Provider-authored `direction` and `rationale` render into the workspace. I did not audit the React
  render path; confirm they are text nodes and consider extending `text()`.
- I did not read `/private/tmp/gimpshop-creative-studio-integration` (a live peer session), per the
  hard rule. If it is changing `creativeCouncil.ts`, `contracts.ts`, or
  `creativeStudioArtifactController.ts` — the three files CS4 touches most — re-verify them before
  implementing.
- `.codex/north-star-creative-studio.md` and `.codex/creative-studio-finish-plan.md` do not exist in
  the materializer worktree; they were read from the primary repo. The north star describes the stack
  as `codex/creative-studio-integration` at 41 commits ahead, while the worktree is
  `codex/studio-finish` at 44, so its lane table may be one round stale relative to the code above.

**What CS4 deliberately does not do.** It does not widen the five element enums, the three looks, or
the materializer's step kinds. It does not add an element, frame, region, or colour vocabulary to
`DesignCritiqueV1` — a critique still cannot name a specific element or propose a change, and CS4c
inherits that limitation rather than fixing it. It does not send reference images. It does not touch
`canvasExecutor.ts`, publication, or storage. It does not claim designer quality, and it does not
claim CI provider-contract coverage while the cassette corpus is empty.
