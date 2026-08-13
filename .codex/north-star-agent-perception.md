# North star: the Sighted Agent (IMP43–47)

**Thesis.** The best research photo-editing agent (JarvisArt, NeurIPS 2025) ships open-loop because
each render costs a Lightroom invocation. This app renders in milliseconds on WebGL. A per-action
measure→feed-back loop is our structural advantage — and today we throw it away: the harness
computes verdicts, signed shortfalls, and diff heatmaps *and shows none of them to the model*.
This program closes the loop, opens the model's eyes, and makes every refusal teach.

Grounded in five research lanes (2026-08-13): a file:line perception-pipeline map, a model's-seat
prompt/tool audit, and three cited surveys (VLM mechanics, SOTA harnesses, editing-agent prior
art). Load-bearing principles distilled below; do not re-derive them.

## Research principles (binding for all lanes)

1. **Measure, don't perceive.** VLMs cannot read absolute colors, subtle exposure deltas, or exact
   positions off pixels (ColorBench; Q-Bench+; BlindTest). Every scalar the model needs arrives as
   text with stated units; images are for gestalt and artifact-spotting.
2. **Deltas, not absolutes**; per-zone (shadows/mids/highlights) beats global; before→after deltas
   cancel scene bias.
3. **Errors must teach the retry** (Anthropic tool guidance; SWE-agent +3pp from corrective
   validation). A rejection without a corrective instruction is a harness bug.
4. **Feedback-grounded reflection only** (ICLR'24 negative result): never prompt bare
   self-critique; always anchor to a measured outcome. Predicted-vs-actual is the loop.
5. **Sequential labeled images, never collages** (VOILA ~40% drop); before/after as two labeled
   parts + an amplified diff heatmap as a third; subtle deltas are *never* left to unaided vision.
6. **Full frame + labeled 1:1 crops** — detail beyond ~1–3 MP effective is invisible (V*/SEAL);
   zoom is the human editor's first move and needs an analogue.
7. **Stable IDs / marks over prose or raw coordinates** for regions (Set-of-Marks; grounding is
   the top GUI-agent failure). When coordinates are unavoidable, state the mapping explicitly.
8. **Cache-stable prompt layout**: immutable system prefix, append-only body, *stable tool
   declarations* — mask/ignore rather than add-and-remove per turn (Manus; also fixes the
   taught-but-undeclared contradiction).
9. **Judge off the agent's tool surface** (METR reward-hacking): the harness measures on channels
   the model cannot write to. Already true here — keep it that way; feedback fields are
   harness-computed numbers, never model-writable.
10. **Ordinal questions, expectation-bias mitigation**: verify prompts present measurements first,
    then the image, and ask the model to reconcile numbers with pixels (VLMs-are-Biased).

## The defect list being fixed (from the two repo audits)

- **D1 (critical)** Keyword-gated tool declarations: "fix the white balance", "make the subject
  pop", "brighten just the sky" → zero mutation tools declared; system text teaches ~18 tools
  every turn regardless; `revert_last_agent_change` almost never declared though taught as the
  recovery move. (`agentProviderTurn.ts:459–568`)
- **D2 (critical)** Rejected call = run-fatal; retry registry covers exactly one mistake (Gaussian
  alias); a malformed *optional narration* field kills an otherwise-valid call.
- **D3 (high)** Policy refusals collapse to `no-safe-action`/`validation-failed`; the ~20 closed
  `*_goal_unproven` codes never reach the model; two strikes end the run.
- **D4 (high)** ADR 0026's signed shortfall — built "so a provider can adjust a parameter" — is
  deliberately dropped at `AgentRunWorkspace.tsx:3912–3916`; repair re-attempts are blind guesses.
- **D5 (high)** The expectation grammar the model is graded against appears in no provider-visible
  string; a model cannot author it except by accident, which disables the repair loop.
- **D6 (high)** Numeric before/after destroyed on mutation (`readResults` wiped at :3674); no
  before/after image pair; diff heatmap human-only; preview ≤768px `detail:'low'`, presence
  invisible in JSON.
- **D7 (med)** All metrics are unitless bp integers with no legend anywhere.
- **D8 (med)** Instruction contradictions: plan steps "2–4" vs "2–8"; `manage_selection` copy
  denies ops the schema offers; accepted `apply_photo_action` journals as `gimpshop.apply_recipe`.
- **D9 (med)** No fallback ranking for qualitative goals ("warm this up") → guesswork between
  looks, photo actions, refusal.
- **D10 (med)** `request_export` requires 10 invented values; schema nits (handle-regex drift
  across tools, `resize_canvas` missing `required`, ±360,000° rotation bounds, enum ids with no
  descriptions).
- **D11 (med)** `inspect_rect` only declared when the goal literally says "rect"; rect coords must
  be derived from a 768px preview with the scale mapping never stated.
- **G-list** (perception gaps): no histogram (p01/p50/p99 can't tell bimodal from flat), no WB
  estimate, no saturation stats, no selection coverage, no effect *parameters* in documentGraph,
  journal rows carry no arguments, `get_status` returns nothing new.

## Invariants that MUST survive (verbatim)

- **"A value the operator never typed can never execute."** Nothing here supersedes it. All new
  model-facing feedback is harness-computed, closed-vocabulary, numeric — never a value channel.
  Qualitative goals route through **shipped preset values + operator plan approval** (ADR 0021
  channel), never invented parameters.
- Tighten-only policy (ADR 0014); consent per preview generation or plan grant (ADR 0023) —
  extended, not weakened; cost/authority budget split (ADR 0025); refund only on proven revert
  (ADR 0026); vendored hosted core regenerated never hand-edited; system-instruction bytes stable
  *within a run*; exact-shape readers — every new optional field is admitted via `optional: [...]`
  in EVERY reader with a parity test (three prior regressions prove this); bundle gates (agent
  chunk on-demand ≤300 kB, currently 241 kB; entry/boot/precached unchanged).

## Pinned wire contract (all lanes code against this)

All new turn-request fields are OPTIONAL additive keys admitted by `parseAgentTurnRequestV1` (no
version-string bump — precedent: receipt `unservedClauses`, insights `rewind`/`outcome`). Shapes:

```
outcomeFeedback?: {                    // present on the turn after an expectation evaluation
  verdict: 'pass' | 'fail' | 'unverifiable',
  assertions: [{ metric, comparator, targetLoBp, targetHiBp,
                 beforeBp, afterBp, deltaBp, pass: boolean }],   // dense, ≤6
  aggregateDistanceBp: int,
  shortfall: [{ metric, comparator, observedBp, targetLoBp, targetHiBp,
                shortfallBp: int /* signed */ }],                 // dense, ≤6, may be empty-absent
}
policyFeedback?: {                     // present on the turn after a policy rejection
  tool: <canonical tool name>, code: <closed policy code from agentExecutionPolicy>,
  hint: <closed per-code teaching string id, resolved harness-side>   // NO free text
}
baselineReadResults?: [ ... ]          // same shape as readResults, ≤4 — the pre-mutation
                                       // inspections, preserved instead of wiped
observation.previewManifest?: {        // states what image parts ride this request, in order
  parts: [{ role: 'current'|'before'|'after'|'diff'|'crop', width, height }],
  document: { width, height },         // the coordinate mapping, stated
  cropRect?: { x, y, width, height },  // document-space rect of a 'crop' part
}
```

New inspection metrics (closed additions to the `inspect_image` metric enum, all bp ints):
`luminance-histogram` (16 bins), `zone-stats` (shadows/mids/highlights: mean, clippedLo/Hi),
`white-balance` (gray-world r/g and b/g ratios as bp of 2.0, larger = warmer/cooler stated in
legend), `saturation` (meanChroma, p95Chroma, gamutClipped), `selection-coverage`
(coverageOfBoundsBp, coverageOfDocumentBp). Checkpoint-diff gains `mean-delta-e` + `p95-delta-e`
(CIEDE2000 on the bounded sample, validated against Sharma's test vectors). Expectation metric
vocabulary gains ids ONLY where honestly verifiable: zone means, mean-delta-e, white-balance
ratios. `documentGraph` layers gain `effectParams` (closed per-effect bounded scalar record —
what `manage_effect` update needs to "match the observed stack") and the summary's selection gains
`coverageBps`.

Preview: `MAX_PREVIEW_EDGE` 768 → **1024**; provider image detail `'low'` → `'high'`
(Gemini `media_resolution: high`); verify turns may carry up to **3 parts** (before, after, diff)
+ manifest; `request_agent_review` gains optional `rect` → a 1:1 crop part (reuses
`captureCompositeRectSample`-style bounded capture; crop still ≤1024 edge, ≤1 MiB). `select_rect`
and `get_status` leave the declaration set (parsers remain for wire compat);
`transform_raster_layer` folds into `transform_layer` declarations the same way.

Tool declarations become a **fixed, goal-independent set** (cache-stable, matches taught set):
raise `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1` 14 → 20 with a measured rationale comment; the
keyword families die. Every declared tool is taught; every taught tool is declared.

## Lanes

**Phase A — foundation (one agent, worktree, branch `imp43-foundation`), blocks everything:**
ADR 0031 (model-facing outcome/policy feedback + baseline persistence — explicitly amends the
"deliberately NOT threaded" decision with the safety argument: closed, numeric, harness-computed,
grants no authority); ADR 0032 (stable declarations, consolidation, cap raise); ADR 0033
(multi-image verify + crop + previewManifest; extends ADR 0023 consent copy to name what rides).
Implement: protocol optional fields + EVERY-reader admission + parity tests; inspection metric
expansion (+ CIEDE2000 with Sharma vectors); documentGraph effectParams; observation summary
coverage. Full gates in-lane.

**Phase B — four parallel agents from A's tip:**
- **B1 `imp44-provider-surface`**: agentProviderTurn.ts system-instruction rewrite (bp/units
  legend, journal legend, expectation grammar VERBATIM with one example, fallback ranking
  look→photo-action→needs-user-input, contradiction fixes D8, before/after labeling convention,
  measurements-first verify question); fixed declaration set (D1); schema hygiene (D10: unified
  handle regex, required arrays, sane rotation bounds, export defaults via optional params with
  documented defaults, photo-action enum descriptions); retry-registry expansion (D2): corrective
  instruction per closed rejection family, narration failure → strip-and-accept (never
  call-fatal), one corrective dispatch round (≤3/turn budget already allows); journal identity
  fix (apply_photo_action journals as itself). Regenerate vendored hosted core.
- **B2 `imp45-loop-workspace`** (serial: canvas half then workspace half, one agent): CanvasView/
  compositor capture — 1024 preview, rect-crop preview encode, diff-heatmap PNG for provider,
  histogram/zone/WB/saturation/coverage sampling; then AgentRunWorkspace wiring — thread
  outcomeFeedback + policyFeedback + baselineReadResults into next-turn request, preserve (don't
  wipe) pre-mutation reads as baseline, assemble multi-part verify previews + manifest, consent
  copy update, policy-rejection grace turn (3 strikes with feedback, not 2 blind).
- **B3 `imp46-qualitative-goals`**: ADR 0034 — provider/plan steps may reference **shipped lexicon
  preset ids** (system-shipped values, shown concretely in the plan card, executed only through
  the ADR 0021 approvedPlanStep channel after operator approval). Wires the local planner's
  lexicon defaults as the audited value source for qualitative provider goals. The invariant is
  routed through, never superseded.
- **B4 `imp47-docs-e2e`**: manual + capability matrix + interface docs for everything above; e2e
  locator updates; one full browser-env e2e run of both agent projects (also clears the
  release-blocking debt from IMP34/41).

**Phase C — orchestrator:** merge train A → B1 → B2 → B3 → B4, full gates on merged tree,
PLAN.md/CHANGELOG closeout, push to main. Fleet rules: one worktree per lane, no stash, exhaustive
`Record` completions belong to the union change, every new optional field admitted in EVERY reader
with parity tests.

**Recorded follow-ups (not this program):** offline eval suite as multi-turn edit sequences
scored on adherence-capped rubrics (EdiVal/ImgEdit pattern) using reviewer accept/reject logs;
2–3 candidate edit-stack variants at review (Luminar pattern); SoM-marked annotated preview copy;
per-op "what the numbers do" self-knowledge notes (AgenticIR pattern).
