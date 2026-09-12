# PERF3 — Measured application performance

Owner request: take GIMPshop Web through a substantial application-performance round on 2026-09-12. Test-runner optimization is excluded. Read `AGENTS.md`, current `PLAN.md`, `.codex/hunt2-confirmed-defects.md`, and `docs/agents/e2e-discipline.md`. The current user request authorizes implementation and verification here.

## Baseline

- Repository: `/Users/josenunez/Projects/Photo Editor`; clean `main`; HEAD `9f727fbe0ea218154dfa21a0ed57f73f98aa96b0`; one initial checkout.
- Runtime: Node 26.3.0, npm 11.16.0; macOS 27.0 build 26A5416b.
- Hardware: MacBook Pro Mac17,8, Apple M5 Pro, 18 CPU cores (6 Super / 12 Performance), 64 GiB RAM.
- Initial load averages 5.41 / 6.95 / 6.29; ordinary desktop apps active. This is inventory, not quiet measurement proof. Record contention beside qualification receipts; do not terminate unrelated user applications.
- Current HUNT2 corrected interpolation is the baseline. The older incorrect gamma/straight-alpha interpolation is never an acceptable target. PERF1/PERF2 and HUNT2 fixes are already landed and require fresh attribution.

## Ownership and method

Root owns integration, this spec, PLAN, changelog and shared indexes. Independent discovery is read-only. Every implementation agent has exclusive ownership of an isolated worktree and bounded file set. Do not share node_modules with a server; use APFS clones. Root grants a single measurement lease; no simultaneous tests, builds or performance runs during measurements. Freeze production source during final browser qualification.

Investigate Content-Aware Scale, exact corrected resampling, repeated editing work with proven invalidation, and complete opening/saving/export/preview workflows. Choose measured high-impact candidates. Preserve exact output, hidden RGB, History, cancellation/publication fences, offline/privacy semantics and current bundle budgets. No generic benchmark framework.

Compare matched repeated/interleaved baseline and candidate actions through visible completion and History, separating cold/warm, helper/complete action, CPU/worker scheduling and GPU submission/completion. Record total elapsed, main-thread latency, cancellation, allocations/transfers and memory where observable; label unavailable metrics. Use representative small, large, odd, transparent, masked, multilayer and near-limit inputs.

Every correctness/work-avoidance guard needs discriminating differential or behavioral tests and deliberate mutations, expected red, byte-identical restoration and final green. Disclose equivalent/surviving mutants. Never weaken an existing test or delete an eslint-disable.

## Acceptance

Focused checks during development; required full verification and full corpus once on settled integrated source, plus relevant browser suites, privacy and unchanged bundle budgets. Repeat broad gates only when subsequent source changes or failures invalidate evidence. Commit coherent changes. Record results, rejected approaches, limitations and remaining red explicitly. No remote push or deployment is requested.

## Investigation and results

In progress. Exploratory root-only Node receipts are in `/private/tmp/photo-perf3-evidence/`. These transpile the exact source loops with equivalent dependency bindings and stage wrappers; they are kernel triage, not completed production-action qualification. The baseline worktree remains frozen at `9f727fbe`.

- Corrected resample 1000×1000 → 2048×2048: opaque warmed 167.24–169.25 ms; mixed-alpha 169.34–176.50 ms. HUNT2's 290–301 ms is not reproduced by this current harness. No comparison to the old incorrect implementation is used.
- Seam carve 1000×1000 → 800×1000: 2.00–2.56 s; 1000×750 → 800×600: 2.58–3.41 s; bounded enlarged working image 244×244 → 1000×244: 495.75–502.73 ms.
- Exact PNG 4031×3023 patterned mixed-alpha image: 3.69–4.26 s total; filtering 0.58–1.19 s; zlib 3.05–3.08 s. Noise 2048×1536: 424.59–448.86 ms, of which filtering 293.55–295.65 ms. Flat 2048×1536: 149.86–171.71 ms, filtering 106.44–107.71 ms. These deliberately different patterns expose workload sensitivity and cold/JIT effects.
- The kernel batches used one process at a time with no agent tests/builds. APFS checkout setup and ordinary desktop activity mean these exploratory values are not the final quiet/interleaved qualification.

Selected candidate implementations are exact resampler/seam computation reuse, cancellable Content-Aware Scale worker execution, and exact PNG filter work reduction. Each remains provisional until matched complete-action qualification. GPU pointwise-region effects are under bounded feasibility review; metadata scan/cursor work remains lower-priority until absolute cost warrants it.

Current-code rejection map: source-only carving cap, duplicate image dimension probes, native ZIP recompression of PNG entries, unbounded Cull cache, idle FBO retention, full clone-region readback and filter kernel main-thread execution were already fixed. Revision-only autosave/raster caching remains unsound and is not pursued. Native project archives already STORE PNG entries; the older PERF2 open-follow-up prose is stale on that point.
