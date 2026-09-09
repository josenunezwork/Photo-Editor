# PAR1 — The Creative Partner parity floor: where 54 seconds actually goes

Status: ⬜ handed to Codex (`gpt-6-astra`) on 2026-09-09. Baseline: `main` at `2148011e`
(TSP5 landed). Implementer: Codex, one lane in worktree `~/.gimpshop-worktrees/par1`.
Claude plans and verifies.

> **DEVIATION (implementation, 2026-09-09): baseline ref.** The assigned clean worktree is
> `codex/par1` at `ab460edf6a85317a1125596872773c433d928a6a`, not `2148011e`.
> `ab460edf` is the documentation-only child of `2148011e`; the two parity tests and product
> code are identical. Fresh measurements below bind to `ab460edf` and record dirty-tree hashes.

## Read first

`AGENTS.md` (§ Guardrails, § Test file naming, § Session hygiene), `PLAN.md`,
`docs/agents/spec-authoring.md`, `docs/agents/verify-baseline.md`, the TSP5 entry in `PLAN.md`,
`tests/runner/README.md`, and the sibling spec `.codex/cp-metal-float-gaussian-refusal.md`
(not yet running; see § Ordering).

## Why this lane exists, and one premise already corrected

`src/ui/canvas/agent/cp11ExistingGraph.parity.browser.test.ts` is the slowest file in the corpus:
**54.3 s alone**, 68.4 s under TSP5's three-way browser concurrency. It is the tail that bounds
how fast `npm run test:parallel` can go — at six source workers the browser group span is ~70 s and
this one file is most of it.

> **DEVIATION (orchestrator, 2026-09-09):** the motivating claim for this lane was "36 cases at full
> 3 MP resolution". That is false. Line 25 reads
> `const width = input.fullSize ? 2000 : 9, height = input.fullSize ? 1500 : 5;` — the file already
> has a two-size design and **only 6 of the 36 cases are full size**. The remaining 30 run at 9×5.
> The lane's question is therefore not "shrink the cases" but "where does the time actually go",
> and the answer has two halves.

From the retained TSP5 per-case timings (serial, software renderer):

| Group | Cases | Per case | Subtotal |
|---|---:|---:|---:|
| `3MP full-size S0/S2/S3 all seven whole-photo operations` (RGBA8 false and true) | 6 | 3.4–7.2 s | ≈ 33 s |
| `preserves … through two exact Keeps/Undo/Redo` | 18 | 0.6–0.9 s | ≈ 13 s |
| `refuses … without replacing actual S3 source work` | 12 | 0.5–0.7 s | ≈ 7 s |

So ~33 s is six genuinely full-size cases and ~21 s is thirty *small* cases costing ~0.7 s each —
which for a 9×5 document is not pixel work at all but per-case setup: a fresh document, adapter,
compiler and canvas per case. Both halves are worth understanding; neither should be cut blind.

> **DEVIATION (implementation, 2026-09-09): the small-case attribution was a hypothesis.**
> Three phase profiles put 13.65–13.71 s of the thirty small cases in their initial
> `captureCreativeNativeSnapshot` calls, after document and compositor construction. Document,
> WebGL-context/compositor construction, source upload/bridge setup, and adapter admission together
> account for less than one second. The compiler is the frozen `CREATIVE_ASSIGNMENT_COMPILER_V1`
> port (`ownedGraphCompiler.ts:305`), not a compiler constructed by the fixture. Initial native
> rendering includes first-use operation/shader work; these seconds cannot be assigned wholesale
> to JavaScript fixture construction or removed by skipping an asserted native snapshot.

The sibling file `cp11MaskedRegions.parity.browser.test.ts` is the same shape: 2 full-size cases,
37.8 s on the shell and 23.3 s on native Chromium.

## Goal

Cut the parity floor with **no loss of proof**: same case identities, same assertions, same
tolerances, same refusal branches. Report the honest number reached. A 40 % reduction in the file's
solo wall time would take the browser-group span from ~70 s toward ~45 s; treat that as the target,
not a promise, and say what the graph actually allows.

Explicitly **not** a goal: deleting cases, widening tolerances, lowering a size that a case's
assertion depends on, or moving proof off the real GPU path.

## What to investigate, in order

1. **Measure before changing anything.** Get a per-case and per-phase profile of the file alone on
   quiet ground (3 samples). Separate fixture/setup cost from the work under assertion — how much of
   each small case is `createCreativePartnerCandidateAdapterV1`, document construction, canvas
   creation and page evaluation, versus the behaviour being proved? Retain the receipts.
2. **The 30 small cases.** They already run at 9×5, so ~21 s is overhead. Can the per-case fixture
   be built once per `describe` (or per parameter family) and reset between cases without sharing
   mutable state that would let one case mask another's failure? The repo's isolation culture is
   strict for good reason: if a shared fixture would make a failure order-dependent, say so and
   leave it. Prove any sharing is safe by mutation: break the behaviour each case proves and
   confirm that exact case still goes red.
3. **The 6 full-size cases.** For each, state what the 2000×1500 size actually buys. The allocation
   budget is genuinely size-dependent — `creativePreservationAllocationBudgetV1(width, height,
   storage, …)` refuses on `width * height > creativePreservationSourcePixelCapV1(path)` and
   computes bytes per pixel — so at least one case per proof path must stay at a size that
   exercises the real budget arithmetic and the streaming/tile path. Decide per case, with the
   branch cited, whether full size is load-bearing or incidental. Where several cases prove the
   same size-dependent branch with different tiers, ask whether one full-size representative plus
   small-size siblings preserves the proof; if yes, do it, if no, say why.
4. **The renderer.** This file is on the software renderer (`backend: 'shell'`) because of the
   Metal refusal documented in TSP5 and specced as CP-METAL. TSP4 measured comparable full-size
   witnesses dropping 35.2 s → 8.6 s on hardware. **Do not attempt the Metal fix here** — it is
   product work with its own spec. Quantify what it would buy this file (run the 6 full-size cases
   once with `backend: 'chromium'` to time the ones that pass, noting which refuse), and report it
   so the owner can sequence the two lanes.
5. **`cp11MaskedRegions`** gets the same treatment if the same levers apply; it is second on the
   list, not a separate program.

## Constraints

1. No case identity may change (Playwright/Vitest titles are the contract used by outcome
   comparisons). If a title must change because a size moved, that is a **deviation** to record
   with the exact before/after mapping, as TSP4 did for its LUT case.
2. Every retained assertion, tolerance, refusal branch and undo/redo exactness check stays.
3. Any fixture sharing must be proven safe by mutation, per case, with sha256-verified restores.
4. Do not change product code. Do not change `src/test/moduleBrowser.ts` backends. Do not touch
   `tests/runner/**` (a peer lane, NS1, owns it right now).
5. **One benchmark slot, shared with the concurrently running NS1 lane.** Check
   `ps aux | grep -E 'vitest|playwright|chrom|vite'` is quiet before every timed run; if a peer is
   running, wait and retry. Discard any sample taken under contention and say so.
6. Report wall time honestly: solo file time, three samples, before and after, plus the effect on
   the browser-group span if you can measure it without a full-corpus run.

## Ordering with CP-METAL

Both lanes touch `cp11ExistingGraph.parity.browser.test.ts`. PAR1 owns the **case matrix and
fixtures**; CP-METAL owns the **backend argument and any oracle the Metal fix corrects**. PAR1 is
running first, so CP-METAL rebases onto it. Do not pre-empt CP-METAL's work by changing the
backend or an oracle here.

## File ownership

`src/ui/canvas/agent/cp11ExistingGraph.parity.browser.test.ts`,
`src/ui/canvas/agent/cp11MaskedRegions.parity.browser.test.ts`, any new co-located fixture module
under `src/ui/canvas/agent/`, and this spec. Nothing else — no product code, no runner files, no
`PLAN.md`, `.codex/README.md` or `CHANGELOG.md`.

## Acceptance

```
npx vitest run --no-file-parallelism src/ui/canvas/agent/cp11ExistingGraph.parity.browser.test.ts
npx vitest run --no-file-parallelism src/ui/canvas/agent/cp11MaskedRegions.parity.browser.test.ts
npx vitest run --no-file-parallelism src/ui/canvas/agent
npm run verify
```

All cases green with identical identities and counts to the baseline (36 and 2 respectively);
three timed solo samples before and after; every mutation receipt.

## Report

The measured breakdown from step 1; the per-case verdict for the 6 full-size cases with the branch
each depends on; what fixture sharing you did or refused and why; the mutation receipts; the
hardware-renderer quantification from step 4 with the refusing cases named; before/after solo times
with three samples each; the honest percentage reached against the 40 % target; files changed;
commit SHAs.
