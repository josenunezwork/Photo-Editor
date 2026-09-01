# LIVE1 — repair the Gaussian Blur live scenario (it asserts a removed capability)

Status: ⚠️ implemented and merged 2026-09-01; **its stated mechanism was then falsified by the
billed acceptance run** — see the outcome note at the end. The scenario repair itself stands (the
old assertion was unrunnable); blur live-validation is reclassified as multi-turn work. One small lane. **Reverses the framing this item carried since 2026-08-31** —
it was never an evidence-boundary decision.

## The finding

The blur scenario's two billed failures were read as "the one-POST evidence fuse blocks a
legitimate second turn." Investigation says otherwise on both horns:

1. **The test asserts a capability the product deliberately removed.** The goal is *"Add Gaussian
   Blur to the active layer with radius 2 pixels"* and it expects `params: { stdDevX: 2, stdDevY: 2 }`.
   Since `45a82526` (2026-08-17) **no declared tool can carry that value** — `manage_effect`'s
   declaration is lifecycle-only and `validateProviderEffectLifecycleV1` rejects any `params` key.
   The narrowing is deliberate and pinned (`agentProviderTurn.test.ts:82-105`), with the reason in
   an adjacent comment: *"Gemini rejects its larger structural variants"* (`agentToolSurface.ts:76-79`).
   The goal is **not expressible in one declared call**, so the model takes a non-mutating turn
   first and the run loop posts again — the second POST is an ordinary continuation turn
   (`AgentRunWorkspace.tsx:3603`, exit at `:4909-4923`), not an observation or verification message.
2. **Widening the fuse would not make it pass.** A param-free add yields the registry defaults
   1.5/1.5, not 2 — so fuse work would spend billed dispatches to reach a *different* red.

Two further facts that settle the design question regardless:

- **The fuse is a spend bound, not a mutation bound.** It is body-blind by design
  (`agent-run.live-gemini.spec.ts:36-41`). Composed with the companion's per-request cap
  (`LOCAL_AGENT_LIVE_EVAL_MAX_DISPATCHES = 2`) and the in-test header assertion, one POST yields a
  closed arithmetic ceiling: **at most 2 upstream dispatches billed per ledger row**. That is what
  makes each row's cost statement checkable. Admitting a second POST doubles the ceiling *and*
  breaks the accounting — `upstreamGeminiDispatches` is captured by a handler that **overwrites**
  per response (`:209-218`), so with N posts the ledger's dispatch column silently stops being a total.
- **The one-mutation claim never rested on the fuse.** It rests on the receipt score plus store-level
  witnesses (`history 0→1`, `revision 1→2`, the exact `Manage Agent Effect` label, an undo/redo
  exact-restore round trip). Those survive any fuse width.
- Widening the spec fuse alone would not even work: the companion refuses a second POST for the
  same scenario with 403 (`local-ai-companion-plugin.ts:2052-2069`), whose comment records
  one-turn-per-scenario as design intent. "Widen the fuse" actually means "relax the shipped
  harness's server-side spend containment."

## Decision

**Rewrite the scenario to a single-turn goal. Do not touch the fuse, the companion admission, or
the dispatch ceiling.**

## Work

1. `tests/e2e/agent-run.live-gemini.spec.ts` — change the goal (~:489) from
   *"Add Gaussian Blur to the active layer with radius 2 pixels."* to a parameter-free effect add
   (*"Add a Gaussian Blur effect to the active layer."*), and change the expectations (~:511-523,
   ~:558-570) from `{ stdDevX: 2, stdDevY: 2 }` to the registry defaults `{ stdDevX: 1.5, stdDevY: 1.5 }`
   — read the registry for the authoritative values rather than trusting this spec.
2. Rename the test title to what it now claims. **The title is the admission token**, so
   `LIVE_BROWSER_EVALUATION_TEST_TITLES` in `scripts/agent-run-live-browser-eval.ts` must change in
   the **same commit**, and `check-docs.ts`'s pinned source hashes for both files updated with it.
3. Keep unchanged: the scenario id `gaussian-blur-2` (an admission token in `LiveScenario` and
   `LOCAL_AGENT_LIVE_EVAL_SCENARIOS`), the one-POST fuse, the ≤2-dispatch header assertion, the
   receipt score, the undo/redo exact-restore witness.
4. Prefer importing the default values from the op registry over hardcoding 1.5 — the failure being
   repaired is precisely a hardcoded expectation drifting from the product (same class as QR1b).

## Ownership

`tests/e2e/agent-run.live-gemini.spec.ts` · `scripts/agent-run-live-browser-eval.ts` (titles only) ·
`scripts/check-docs.ts` (the two source pins) · `.codex/live1-blur-scenario-repair.md` · PLAN.md.
No product code. No companion or fuse change.

## Acceptance

1. Offline: `npx vitest run` green; a bare `playwright test --config=playwright.agent-live.config.ts`
   still resolves to **No tests found** (fail-closed intact).
2. `npm run lint` 0/0 · typecheck · `docs:check` green with updated pins.
3. **One billed run** (owner-attended) of the renamed scenario passes, with the ledger's
   ≤2-dispatch bound intact. Record it as a dated ledger entry alongside the flip and opacity rows.
4. The ledger's existing 2026-08-31 blur entry is **corrected, not deleted** — it currently
   attributes the failure to the fuse; it should attribute it to the stale assertion, with this
   spec cited. Dated evidence is immutable; wrong *analysis* of it is not.

## Sequenced follow-ups (separate, non-billed lanes — do not fold in)

- **Fix `agentProviderTurn.ts:125`** — the instruction still tells the model effect parameters are
  *"intentionally absent"* while `agentDocumentGraph.ts:317-344` sends `effectParams`. This is the
  improvement round's rank-2 item and is the instruction most likely inducing the inspect-first
  turn. See `.codex/imp62-improvement-round.md` lane A2.
- **Add a provider-grammar parity pin** so a stubbed green-suite proposal
  (`agent-run.browser.spec.ts:5568`) cannot carry argument shapes
  `validateProviderEffectLifecycleV1` would reject. That gate would have caught this drift for free
  in August, unbilled.
- Only after those: if genuine multi-turn behavior is worth billing, design it as its **own**
  scenario id with its own explicit spend budget — never by loosening the one-POST fuse on the
  existing three.

> **DEVIATION (implementation, 2026-09-01):** The committed draft's Ownership section includes
> `PLAN.md` and omits the ledger, while its Acceptance section requests the full Vitest suite,
> Playwright, and a billed run. The direct owner brief and scratchpad supersede those points with
> an absolute five-file boundary that includes
> `docs/evidence/agent-run-live-gemini-ledger.md`, reserves `PLAN.md` for the orchestrator, and
> forbids full Vitest, Playwright, and billed execution in this lane. Implementation therefore
> touched only those five files.

> **DEVIATION (verification, 2026-09-01):** The focused
> `scripts/agent-run-live-browser-eval.test.ts` suite transitively launches Playwright for
> provider-free discovery, so the direct Playwright prohibition also excludes that Vitest file.
> The current source and ledger SHA pins were mutation-proved with `npm run docs:check`, and exact
> title linkage was separately mutation-proved with a provider-free source consistency check.
> Neither substitutes for the committed Playwright-backed admission pin: that mutation audit, the
> bare fail-closed check, the full suite, and the billed acceptance remain explicitly delegated to
> the orchestrator.

> **DEVIATION (scope blocker, 2026-09-01):** The final consumer scan found that
> `docs/agents/agent-run-live-gemini-evaluation.md:7,88,104,158` still carries the superseded
> fuse-boundary diagnosis, retired exact-title admission token, and 2 px oracle. Its Gaussian Blur
> command will fail wrapper admission after this lane lands, so that playbook must be corrected
> before the owner-attended acceptance run. `PLAN.md:11200-11208` likewise retains the superseded
> diagnosis. Both files are outside the scratchpad's absolute ownership, and `PLAN.md` is expressly
> reserved for the orchestrator, so this lane stopped at the boundary and changed neither. The
> orchestrator must update both records after integration and before the billed run.

## Outcome (2026-09-01, orchestrator) — the mechanism was wrong; the repair still stands

One billed acceptance run of the repaired scenario, against a main that **already carried the A2
instruction fix**, failed at the identical point: the run never reaches `paused`, so the agent
still takes a second companion turn for an effect-add.

**Falsified:** that the unrepresentable `radius 2 pixels` parameter (or the false "effect
parameters are intentionally absent" teaching) was what forced the extra turn. This spec labelled
the turn-1 tool as *"inference, not evidence"*; the inference was tested and is wrong.

**Still true, and why the repair was worth landing anyway:** the previous scenario asserted
`stdDev = 2`, a value no declared tool can carry since `45a82526`, so it could never have passed
as written and every future billed attempt would have burned dispatches to reach a stale red.
Widening the fuse would not have fixed that. The scenario is now internally consistent, and the
fuse, companion admission, and ≤2-dispatch ceiling were never touched.

**Reclassified:** an effect-add is apparently genuine multi-turn behaviour for this model. Proving
it live needs a **new scenario id with an explicit multi-turn spend budget** — the shape the
investigation ranked as option (7), "correct long-term, out of scope now." Do not reach it by
loosening the one-POST fuse on the three single-turn scenarios. Not attempted; no further
dispatches spent.

