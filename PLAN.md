# Build Plan & Milestones

This is the live plan: what is open, and the rounds since 2026-09-08. Everything older is archived
verbatim under [`docs/plan/`](docs/plan/) — the index is below. Read this file top to bottom; it is
short on purpose.

## Working agreement (current)

**Claude plans and verifies, Codex implements** — in force since 2026-08-21 and recorded in
[`CLAUDE.md`](CLAUDE.md), which is the authoritative statement. The history, so nobody has to
reconstruct it from old entries:

| Period | Implementer | Where it is recorded |
|---|---|---|
| M0 – M7 (to mid-July 2026) | Codex, one milestone per handoff; Claude reviewed | archive `01` |
| Improvement phase, PT/UXP, IMP1–IMP47 (2026-07-16 → 2026-08-13) | Claude directly | archives `02`–`07` |
| 2026-08-11 agreement | Claude directly, restated | archive `07` (IMP29/IMP30) |
| 2026-08-21 → now | Codex implements; Claude writes the spec and owns verification | `CLAUDE.md` |

The owner changes implementer by preference. Follow the most recent instruction in the session; if
there is none, follow `CLAUDE.md`. Every milestone still gets a spec in `.codex/` first
(index: [`.codex/README.md`](.codex/README.md)), and milestones run serially.

## Status legend and file rules

⬜ todo · 🔵 in progress · ✅ done · ⚠️ needs rework · ⚪ closed here (the landed part is done; any
remainder is tracked elsewhere or was superseded — the entry's *Status note* says which).

- **Newest at the bottom.** Append new rounds to the end of "Recent rounds"; never prepend.
- **One entry per round**, dated in the heading, with the gate evidence in the body.
- **When "Recent rounds" grows past roughly 1,000 lines**, move the oldest closed entries into a new
  numbered archive file under `docs/plan/` and add a row to the index below.
- Older documents and specs cite sections as `PLAN.md § <name>`; those sections now live in the
  archive files below, under the same headings, so search `docs/plan/` for the heading text.
- A stale marker is a defect. When a later entry closes an earlier one, go back and change the marker,
  adding a one-line dated *Status note* under the heading.
- Live entries cite symbols or section-map numbers (`── N.`), never `file:line`. Line numbers belong
  only in dated archives and ADRs.

## Archive index

| File | Sections | What it holds |
|---|---|---|
| [Foundation milestones M0–M7](docs/plan/01-foundation-m0-m7.md) | 10 | The original build: scaffold, WebGL2 engine, layers and masks, the GEGL-style adjustment graph, paint and selection tools, import/export and history, then the correctness, polish and robustness passes that closed the project as first specified. |
| [Improvement phase I1–I30 and the hardening pass](docs/plan/02-improvement-i1-i30.md) | 34 | New filters, creative color ops, presets, layer styles, text layers, transforms, export options, and the audits between them. Ends with the resume-grade hardening pass. |
| [Improvement items I31–I199](docs/plan/03-improvement-i31-i199.md) | 169 | Clipboard and edit workflow, clone stamp, dialogs, tool-options honesty, and the long run of small editor improvements. |
| [Improvement items I200–I399](docs/plan/04-improvement-i200-i399.md) | 200 | Panels, canvas, color, history and workspace refinements, one item per entry. |
| [Improvement items I400–I489 and R6 (ship it)](docs/plan/05-improvement-i400-i489-and-r6.md) | 91 | The last of the numbered improvement items, then R6: PWA, deploy, presentation and a fresh audit. |
| [Pro tooling (PT) and UX polish (UXP)](docs/plan/06-pro-tooling-pt-and-uxp.md) | 67 | Scopes, liquify, pixel ops and the other resume-grade signature features, plus the three UXP sweeps. |
| [IMP rounds 1–47, the Project Hub, and Agent Run](docs/plan/07-imp-rounds-1-47-and-agent-run.md) | 43 | Breadth rounds, the PM-first shell, deployment, and the Agent Run harness from its first legible run through the Outcome Editor and Sighted Agent programs. Opens with the Procedure M automation milestone, which sat near the top of the old file. |
| [Creative Studio and the Designer Team](docs/plan/08-creative-studio-and-designer-team.md) | 3 | The zero-authority design surface and the DT0–DT8 program that turned it into a measured design team. |
| [IMP rounds 48–61 and Frontier-agency M1](docs/plan/09-imp-rounds-48-61-and-frontier-agency.md) | 14 | Photoshop-parity rounds (Blend If, PSD effects, Channels, Smart Objects), the enforcement and quality-debt rounds, BYO-key providers, and the agentic-weakness and carry-forward rounds. |
| [Agent-experience (AX) program](docs/plan/10-agent-experience-ax.md) | 14 | Thirty-three lanes, 2026-08-27 to 2026-08-30: the runway, the run loop, briefing and restore, repair and provenance, the budget decision, and the AX13 recovery. |
| [The UX and agent improvement sweep (2026-08-24)](docs/plan/11-ux-agent-sweep-menu.md) | 1 | The dated survey menu: 33 lanes, 75 agents, 129 proposals, 128 survivors, and the later IMP62 re-screen that now governs reuse. |
| [IMP31R, IMP62, quality and navigation rounds](docs/plan/12-imp31r-imp62-and-navigation-rounds.md) | 20 | 2026-08-31 → 2026-09-03: the IMP31R re-land, the flake diagnosis, billed live-Gemini validations, the branch-estate retirement, ADR 0068, QR1, IMP62 waves 1–4b and B1, the coherence pass, and navigation rounds 1–4. |
| [The Canvas Reply program](docs/plan/13-canvas-reply-program.md) | 35 | 2026-09-03 → 2026-09-05: the planning round, the byte runway, cr1–cr9 and their cuts, the fence reprices, the RENAME lane, the critics and calibration corpus, and the program close. |
| [APS1, TSP1–4, Creative Continuity and Creative Partner](docs/plan/14-tsp-creative-continuity-and-creative-partner.md) | 9 | 2026-09-05 → 2026-09-07: Pure Agent Run plan staging, the four test-suite performance rounds, and the Creative Continuity and Creative Partner programs from planning to delivery. |

## Open work

The entries below are the only ones not marked done. Everything else in this file and the archive
is closed.

- ✅ **RF1 — reviewed refactor implementation (2026-09-08)** — All accepted bounded implementation and automated qualification gates are complete and published to `main` at `fb400a86`. The publication receipt records 202 commits from `a9aa3359`, a successful push, and matching remote and local `main` heads. Two separate qualifications remain open: Archive-result Cancel current/baseline attribution and Chrome + VoiceOver at 200%. *Closed 2026-09-10: the owner verified both manual qualifications and reported them good. That evidence is the owner's own session, not an in-repo receipt — the marker rests on their verification, which is the only kind available for a screen-reader and live-attribution check.* No deployment is asserted. [Program](.codex/rf1-audit-implementation.md).

- ⬜ **Agent selection-mask resources (2026-09-06)** — TSP2 baseline diagnostics found selection-mask metadata without selection-derived pixel resources; repair remains separate from test optimization. [Evidence](.codex/tsp2-test-system-big-reductions.md#separate-product-follow-up).
- ⚪ **The last three open items (2026-09-01)** — LIVE1, the QR2 pilot and IMP62 waves 1, 2, 4a,
  4b and B1 landed; closed here on 2026-09-09. Anything left of IMP62 is tracked only in
  [the IMP62 re-screen](.codex/imp62-improvement-round.md). Entry archived in `docs/plan/12`.
- ⬜ **The UX and agent improvement sweep (2026-08-24)** — a menu, not a schedule. The original
  [sweep is archived](docs/plan/11-ux-agent-sweep-menu.md); draw from the
  [IMP62 re-screen](.codex/imp62-improvement-round.md) (60 still open, 4 verdicts overturned).

---

# Recent rounds (since 2026-09-08, oldest first)

## RF1 — reviewed refactor implementation (2026-09-08) ✅

*Status note (2026-09-10):* the two manual qualifications below — Archive-result Cancel
current/baseline attribution, and Chrome + VoiceOver at 200% — were **verified by the owner**
and reported good. Neither could be discharged by a lane: one needs a screen reader, the other a
live attribution judgement. The evidence is the owner's session rather than a committed receipt.

The owner authorized implementing the completed audit against landed `a9aa3359`.
All governing bounded packets are integrated; the [program](.codex/rf1-audit-implementation.md)
records their ownership, invariants, exact evidence and explicit feature deferrals.
The original planning checkout remains untouched.

The accepted implementation is published to `main` at
`fb400a86b810352b5b83571d984cd790fa0e21f1`. The publication receipt records
202 commits from `a9aa3359`, a successful push, and matching remote and local
`main` heads. This is publication evidence only; it makes no deployment claim.

Accepted scoped evidence includes the complete predecessor corpus at `3f3ad147`
(1,312 files / 16,653 tests passed; one file / 33 tests skipped), the five-case
hosted browser composite, local SQL 15/106/73 pgTAP and concurrency qualification,
and the unchanged built geometry flow at `8499664a`: offline execution, exact
pixels and History, post-edit review, real context loss/restoration and repeated
Undo/Redo. These receipts retain their exact source and external-service limits.

The source-bound c0 final gate passed `npm run verify` and all three build,
privacy, artifact, budget, residency, and mode-map checks. Its exact
source-equivalence receipt confirms that `fb400a86` changes only the Agent
Playwright assertion file; the scoped production, configuration, and Library
canary source trees are unchanged. That gate used the owner-approved BOOT cap
of 528 kB, and the Agentic-only optional aggregates remain 668/357 kB.

At clean `fb400a86`, the sanitized Node 24 serial Vitest corpus passed: 1,320
files passed, one skipped; 16,692 tests passed, 33 skipped; zero errors. The
five-case built Agent canary also passed at that head. The one-case Library
offline canary passed at `c0d0ab2`; the final source-equivalence receipt carries
that qualification to `fb400a86` without claiming rebuilt bundles are
byte-identical.

Two separate qualifications remain open. The Archive-result Cancel failed to
dismiss in an earlier trace; whether that failure predates RF1 remains
unresolved pending current/baseline attribution. The Chrome + VoiceOver check
at actual 200% zoom also remains open. Historical localhost `EPERM` and earlier
failing-corpus receipts remain historical observations; they are superseded for
automated RF1 qualification by the successful final receipts. No deployment,
live provider, or live hosted-service qualification is asserted.

## RF2 — geometry, styled text and custom Library transactions (2026-09-09) ✅

The owner authorized the [RF2 program](.codex/rf2-followup-geometry-text-library.md)
against published `fb400a86`. The immediate RF1 documentation correction is complete.
Independent worktrees isolate pure geometry planning, checked resource transforms,
styled-text splicing and native input, Library transaction lifecycle changes, and
host integration. RF2 is preserved in a separate local worktree; the original
checkout and remote `main` were at `fb400a86` at the initial local handoff.

The geometry plan preserves editable text/vector sources through the existing
affine and perspective-quad model, maps active selection coverage and document
metadata, and distinguishes source-local masks from document-grid masks. Text
splices retain explicit input ranges, paragraph split/join semantics and source
style ownership through Unicode resegmentation. The custom Library envelope
preserves transaction scope and completion-only publication; project companion
cleanup streams primary-key deletes with transaction rollback. The small Ask
display selector has no claimed performance improvement.

Implementation and automated qualification are complete. Clean `c49f3022` passed
16,824 tests across 1,336 files (33 tests and one file skipped), all 12 combined
Chromium geometry/text/Library journeys, and `npm run verify`. The corpus includes
the real WebGL resource matrix. The later budget/spec-only `831b4833` passed
standalone, hosted and agentic artifact/privacy/budget checks; its largest boot
bundle is 530.45 kB gzip under the calibrated 531 kB cap. All other numerical and
residency guards remain intact. Product sources are unchanged after `c49f3022`;
final closeout after `831b4833` changes documentation only.

On 2026-09-09, the owner subsequently raised `BOOT_GZIP_BUDGET_BYTES` to
**700 kB gzip** for development headroom. This changes the acceptance threshold
without adding shipped bytes or changing loading paths; the rationale is recorded
beside the constant. All other budgets and source-shape guards remain intact.

The durable local worktree and receipts are under
`/Users/josenunez/Documents/Photo Editor Refactor Followups 2026-09-09` on
`codex/refactor-followups-20260909`. The owner subsequently authorized direct
publication of the completed round to `origin/main`; the external
`publication-receipt.json` records the confirmed remote SHA. Publication changes
only documentation after qualification. No deployment qualification is claimed.
Native OS IME remains manually unqualified, and RF1's two separate
manual/attribution qualifications remain open.

## TSP5 — Minutes off the unit corpus: native module browsers, concurrent browser forks, six qualified source workers (2026-09-09)  ✅

**Owner ask:** *"improve test wall time, use codex gpt6 astra for implementing."* Claude measured
and specced ([spec](.codex/tsp5-source-worker-scaling-and-browser-hardware.md)); Codex
(`gpt-6-astra`, config effort) implemented in one serial lane on `codex/tsp5`, three steps, each
with its own matched full-command pair on quiet ground; Claude ran the landing gate and a
read-only Codex lane audited the runner changes.

**Result, `npm run test:parallel`, complete corpus (1,337 files; 16,824 pass / 33 skip, identical
identities at every step):**

| Stage | Wall | User + sys CPU | Max RSS |
|---|---:|---:|---:|
| Baseline, 2 source workers, headless-shell browsers | 340.36 s | 978.3 s | 1.47 GB |
| Step 1 — native Chromium (ANGLE Metal) for module-browser tests | 314.90 s | 746.0 s | 1.52 GB |
| Step 2 — three concurrent browser forks, private Vite caches | 267.34 s | 854.5 s | 1.81 GB |
| Step 3 — six qualified source threads | **190.70 s** | 916.3 s | 2.16 GB |

**149.66 s (44 %) off the parallel command; the 120 s target met, the 150 s stretch missed by the
browser/exclusive tail (≈137 s at six workers).** Eight workers measured 176.06 s and was declined
under the spec's "next step buys under 15 s" rule (6→8 saved 14.64 s). Peak sampled process-tree RSS
8.84 GB, under the 16 GB refusal line. The serial canonical command is unchanged in shape and
≈16 s faster (433 s vs 449.5 s). Worker counts are declared only in
`tests/runner/dependency-qualification.json`; `qualify.mjs` proves an N-peer handshake on Node 24
and 26; the four `VITEST_*` capacity env overrides now refuse like the CLI ones.

**Two files stay on the headless shell** (`cp11ExistingGraph.parity.browser.test.ts`,
`creativePartnerCandidateAdapter.parity.browser.test.ts`): on Metal, seven unchanged cases refuse
with the product's `proof-unavailable` — RGBA16F storage plus a gaussian-blur first draft. That is
a product refusal on the renderer Mac users have, not a test tolerance; it is handed to its own
lane (see follow-ups). No assertion, tolerance, fixture or skip changed anywhere in TSP5.

**Landing gate (Claude, serial, lane worktree at `f29820b6`):** re-gated after the blocker fix at `2ac596ec`: `verify` green (41 s) · serial
Vitest 1,336 files / 16,824 / 33 skipped, 0 failed in 425.36 s · `test:parallel` same outcomes, 191.55 s / 2.30 GB max RSS on the fixed tree — the sixteen
newly-exclusive files cost nothing measurable · default
Playwright **148/148** · Agent Run Playwright **233 passed / 1 failed**: `CP18 public Ask: no-photo
words…` — **pre-existing on `main` at `3bf451e8`** (fails 2/2 alone there; the lane has zero product
diff against `main`), bisected below. Codex read-only audit of steps 2–3: one blocker (confirmed and fixed in the lane before landing), two majors and four minors, all recorded below.

**Independent audit (Codex, read-only, five lenses) and the fix it forced.** One **blocker**,
confirmed by the orchestrator and fixed in the lane before landing as `2ac596ec`: production opens a fixed-name
`BroadcastChannel('gimpshop-creative-context-v1')` at `creativeContinuityDb.ts:126`, and two tests
that exercise it through production APIs both routed to the now-six-way concurrent source group;
`projectContextController.test.ts` asserts `published === 0` inside a 50 ms window a peer worker's
save can break. The exposure predates TSP5 (two workers could already collide); six workers make it
material, and spec constraint 3 forbade it. It was missed because the constraint said to grep test
files for `new BroadcastChannel(` — the constructor lives in the **production** module those tests
import, so a literal test-file grep could not find it. That is a spec defect, recorded as a dated
DEVIATION.

**The fix census found more than the audit did.** Told to enumerate cross-worker named resources
properly rather than take the two reported files, the lane found **19** resource-using tests. Four
use fixed-name `BroadcastChannel`s (the two context tests plus the two `AutomationPanel` mounts
already handled). The other sixteen share Node's **native `navigator.locks`** name
`gimpshop-library-tile-integrity-v1`, reached through `libraryDb.saveProject()` →
`replaceProjectWithTileIntegrity()` → `withTileIntegrityLock()`; `tileIntegrity.ts` requests it with
no browser guard, and fake-IndexedDB does not isolate a native lock. All are now exclusive, so the
one-file exclusive group grew 91 → 107 and the qualifier's routing oracle asserts every one of them.
Eleven other fixed IndexedDB names were checked and cleared (independent factories or ephemeral
stores), as were the guarded automation lock and Supabase's dependency-owned channel. Two **majors**
carried as follow-ups: ten of the 19 browser files await `chromium.launch`
before entering `try`, so a rejected launch skips `server.close()` and now strands a private cache
directory (a pre-existing lifecycle hole the private caches made visible); and the timing receipts
record only post-command `HEAD`, so they cannot bind a sample to the dirty tree that produced it —
future measurement receipts must carry tree provenance. Four minors: the positional-filter recipe
(`--reporter=default` before the filter) is now documented; the count-two Node 24 qualification
sentence is narrowed to what the receipts prove; the Canvas2D observation below; and the qualifier's
routing oracle now asserts the exclusive membership it previously omitted.

**Verified sound by the same audit** (worth not re-litigating): the browser include is exactly the
19 `*.browser.test.{ts,tsx}` files at three forks; `groupOrder` is a real barrier in Vitest 3.2.7
(source, then browsers, then 91 one-file exclusive projects); every qualified thread keeps
`--no-addons` and the native-addon guard; no refusal was removed and three were added; the N-peer
handshake is strictly stronger than the old two-peer one, with all seven original negative scenarios
still failing the whole command; `packageLockSha256` unchanged; `npm test`, the serial canonical
command, `vitest.config.ts` and `package.json` unchanged.

**Twelve dated DEVIATIONs recorded in the spec.** The ones that change future work: Vitest 3.2.7
takes fork capacity from the root config, so the exclusive group is ordered singleton projects;
CLI `--file-parallelism` overrides a project's `fileParallelism: false`; port-0 module-browser
servers shared one Vite optimizer cache until each got a private `cacheDir`; the exact
`vitest list | wc -l` counts cases (use `--filesOnly`); and one unreproduced 107-byte Canvas2D
text-oracle failure ("hashtag headline, auto-fit") during an acceptance attempt — recorded as an
open intermittent, not attributed.

**Not done, handed on:**
- **TSP5c** — CI runs `test:coverage` (which now launches native Chromium for 19 files) *before*
  the Playwright install step; the helper opt-in is an unenforced convention; the `.browser` bullet
  in AGENTS.md does not route authors to it. [Spec](.codex/tsp5c-ci-order-and-helper-guard.md).
- **CP-METAL** — the `proof-unavailable` refusal above, instrumentation-first, TSP4-LUT precedent.
  [Spec](.codex/cp-metal-float-gaussian-refusal.md).
- **CP18 regression on `main`** — the empty hub requests `recipe/toolCalls.ts` and
  `recipe/toolCatalog.ts` (agent-family on-demand chunk) before Ask opens; first red at
  `f11f1c5c` (RF1, 2026-09-08). Noted here; the owner decides the lane.

**Lesson (owner, 2026-09-09):** implementation *and* token-heavy verification (audits, review
fleets) run on Codex; Claude plans, gates and lands. The step-1 audit ran as a 63-agent Claude
workflow before that correction; the steps 2–3 audit ran as a Codex lane.

## NS1 + PAR1 — Namespaced process globals, and the parity floor measured honestly (2026-09-09)  ✅

**Owner ask,** after reading TSP5's landing entry: *"get this going with astra"* on the hardcoded
process-global names, and *"also get a lane to handle"* the parity runtime floor. Two Codex
(`gpt-6-astra`) lanes in separate worktrees with cloned `node_modules`, disjoint file ownership,
sharing one benchmark slot by an explicit quiet-check rule. Claude specced, verified and gated.

### NS1 — the resource names are the product's, so give them an identity ✅

`src/lib/platform/resourceScope.ts` registers five product-owned coordination names and exports
`scopedResourceName(base)` / `setResourceScope(scope)`. **The default scope is empty and emits the
existing names byte-for-byte**, which is the load-bearing property: a tab running the previous
release must keep coordinating with a new one across a deploy. A non-empty scope emits
`base:scope`, and registered bases contain no colon, so no scoped name can alias an unscoped one.
Names resolve at lock-request and channel-open time, not module load, and the scope lives on a
symbol-keyed realm-local global so it survives the `vi.resetModules()` calls several Library tests
make. `src/test/setup.ts` sets `vitest:<pid>:<VITEST_WORKER_ID>`; Vitest 3.2.7 increments that id
per dispatched file (`coverage.*.js`, `const workerId = ++id` in each pool's `runFiles`), so two
concurrently-executing files can never share a scope — verified by the orchestrator in the
runner source, not taken on the lane's word. [ADR 0086](docs/adr/0086-namespaced-process-coordination.md).

The lane's census went past the three names in the spec. Five are in: the tile-integrity Web Lock,
the creative-context and automation-jobs channels (all three optional optimizations with intact
fallbacks), plus the **ambient defaults** of the automation-execution and agent-taste-ledger locks —
scoped without touching their explicit names, injected managers, timeouts or fail-closed refusals.
Eleven fixed IndexedDB names stay out (persistence identity; tests already inject factories), as
does Supabase's dependency-owned auth channel. The lane declined to key the scope to
`libraryDb.databaseName`, correctly: that names one storage envelope, not every coordination
domain, and taking it would have changed production wire names.

**All sixteen routing exceptions that TSP5's `2ac596ec` added are removed** — those files run in the
concurrent source group again, proven three times over. The two `AutomationPanel` mounts and the
provider-prefix boundary stay, since they were never part of that workaround. A new test observes
the actual lock-request and channel-constructor arguments from the three original owners in an
unconfigured realm and pins the shipped literals; mutating one literal reddens it, restore is
sha256-identical. **No existing test's assertions changed.**

### PAR1 — the parity floor: target missed, question answered ✅

Solo file 55.70 → 54.39 s (**2.35 %**), sibling 24.96 → 24.70 s, complete 19-file browser group
74.16 → 69.05 s (**6.89 %**), three accepted samples each with two contended samples discarded and
disclosed. **The 40 % target was not reached and no full-corpus speedup is claimed.** What the lane
bought instead is the evidence:

- **Two hypotheses died.** The spec had already corrected "36 cases at 3 MP" (only 6 are; the file
  has had a two-size design at line 25 all along). The lane then falsified the follow-on guess that
  the thirty small cases were paying for fixture construction: document, WebGL context, compositor
  and adapter admission together cost **under one second**, while **13.69 s** sits in their first
  `captureCreativeNativeSnapshot` — first-use operation and shader work, not JavaScript.
- **All six full-size cases are load-bearing**, decided one at a time with the branch each proves:
  three source tiers × two storage precisions, pinned by the release registry, the float path
  charging 516,554,432 bytes against a 536,870,912-byte cap. Nothing to shrink.
- **Fixture sharing was tried and refused.** A shared-BrowserContext experiment kept fresh pages and
  compositors and changed nothing measurable; sharing a page or compositor would need a module, DOM,
  GL, resource and witness reset the fixture does not provide. Refusing beats a fast, order-dependent
  suite.
- **What was taken:** concurrent module-root loading and indexed-loop typed-array generation. The
  full-size buffer construction fell 1.767 → 0.113 s and imports saved 0.457 s across the matrix.
- **The Metal lever is now quantified** for the owner to sequence CP-METAL: of the six full-size
  cases, the three RGBA8 cells that pass on hardware go **13.336 → 6.421 s (51.85 %)**; the three
  float cells refuse on every hardware sample with `Prepare1: proof-unavailable`. Whole-file
  hardware performance stays unqualified until that product refusal is fixed.

### Wave gate (Claude, serial, on the tree that ships)

One gate on `501c5ab1`, serial, quiet ground: `verify` 60 s ✅ · serial Vitest **1,337 files /
16,829 passed / 33 skipped**, 428 s ✅ · `test:parallel` **184.8 s** ✅ · `test:parallel` **again
185.0 s**, identical outcomes ✅ · default Playwright **148/148**, 390 s ✅ · Agent Run Playwright
**233 passed / 1 failed**, 991 s — the failure is `CP18 public Ask: no-photo words…`, pre-existing
on `main`, bisected to `f11f1c5c` and specced as [RF3](.codex/rf3-hub-agent-run-colocation.md);
this wave has zero product diff against it.

**The parallel command is now 184.8 s, from 340.36 s at the start of the day — 45.7 % off.** NS1's
sixteen released files more than paid for themselves: 191.55 s → 184.8 s. Counts rise by exactly
one file and five tests, NS1's seam test.

**Deliberate second parallel run:** NS1 removed serialization that had been masking a race class, so
one green pass would not have been evidence. Both runs carried identical outcomes.

**Follow-ups unchanged:** [CP-METAL](.codex/cp-metal-float-gaussian-refusal.md) is now the only
measured lever left on the parity floor; [TSP5c](.codex/tsp5c-ci-order-and-helper-guard.md) and
[RF3](.codex/rf3-hub-agent-run-colocation.md) are untouched by this wave.

## RF3 — The hub's recipe contracts leave the Agent Run chunk (2026-09-09)  ✅

**Why:** the TSP5 landing gate found one red in `npm run test:e2e:agent-run` — `CP18 public Ask:
no-photo words…` — failing deterministically (3/3 and 2/2 alone on two checkouts). Claude bisected
it across `479390be..3bf451e8` in a throwaway worktree, eight single-spec runs, to **`f11f1c5c`**
(RF1, 2026-09-08), which pinned the 132 sources of the frozen `agentRunReplay` artifact into
`agent-run` to remove an emitted two-chunk cycle. Two of those 132 are reachable from the empty
hub's own boot path: `src/lib/automation/recipe/toolCalls.ts` and `toolCatalog.ts`, via
`AutomationRoot → AutomationBridge → creativeBriefPlan → jobSheets → validation → toolCalls`.

**The fix is two removed pins.** Both now emit as their own 2.7 kB gzip chunk. Moving them to
`agent-run-contracts` was considered and rejected: that name is Agent-family too, so CP18 would
still fail. `agent-run` loses exactly those two sources (433 → 431 sourcemap entries) and no
`agentRunReplay` chunk reappears, so RF1's cycle repair survives. Total emitted JavaScript grows
**694 bytes** through the extra boundary; **no budget constant changed**.

**Two of the orchestrator's premises were falsified, and the lane recorded both:**

- **The hub was never fetching the Agent graph in production.** The baseline artifact's hub static
  closure was already **37 chunks with zero Agent-family chunks**. CP18 maps *dev-server request
  paths* through the *production* chunk classifier, so what it caught was a classification error,
  not a shipped loading regression: production tree-shaking removes the hub's path to those modules
  while the dev server, which does not tree-shake, fetches them and always did. The red was real
  and the fix is right; the harm attributed to it was not. This also confirms the AR1 analysis,
  which had already rejected this commit as an explanation for the Agent suite's runtime.
- **"No non-Agent chunk statically imports `agent-run`" is false, before and after.**
  `agent-provider` and `editor-coach` do so deliberately. The spec's universal phrasing was wrong.

**Constraint 4 completed:** all 132 pinned paths audited through transpiled static imports and the
real classifier. 23 have importers outside the Agent registry (49 edges before, 50 after); only the
two removed are hub-reachable. Zero install-precached chunks statically import an on-demand chunk.

**Gate** on `1352a738`, serial, quiet ground: `verify` 41 s ✅ ·
serial Vitest **1,337 files / 16,830 passed / 33 skipped**, 431 s ✅ · `test:parallel` 185 s ✅ ·
`test:parallel` again 188 s, identical ✅ · default Playwright **148/148**, 397 s ✅ ·
**Agent Run Playwright 234 expected outcomes, 984 s ✅ — the CP18 red cleared.** *Correction
(2026-09-10, from the CI1 review): "234/234, fully green" overstated it. The suite is **233 passes
plus one authored `test.fail`** at `agent-run.browser.spec.ts:6218` — "Known defect: authoring stops
before the required turn-two consent." Playwright counts an expected failure as a pass, so a green
Agent Run suite carries one documented product defect. Every claim of 234 in this file means 233
passes plus that expected failure.*

**Owner decision left open:** measured boot is **527.68 kB**. The 700 kB cap raised on 2026-09-09
for development headroom is not needed by this change; a 531 kB cap would leave 3.32 kB. The
constant is untouched.

## CP-METAL + TSP5c + BR1 + RH1 — the Metal blur defect, CI order, browser sharding, artifact roots (2026-09-09 → 10)  ✅

**Owner asks, in sequence:** fix the process-global resource names ("get this going with astra"),
then the parity floor, then repo hygiene ("astra with subagents can handle that just fine"), then
CP-METAL ("ensure this gets done then push to main"). Four Codex (`gpt-6-astra`) lanes in separate
worktrees with cloned `node_modules`, disjoint ownership, one shared benchmark slot governed by an
explicit quiet-check rule. Claude specced, merged, resolved and gated.

### CP-METAL — a real product defect on the renderer every Mac user has ✅

TSP5 parked two parity files on the software renderer because seven RGBA16F + gaussian cases refused
with the product's own `proof-unavailable`. **It was not a test tolerance.** Instrumentation first,
per the spec: a dev-gated diagnostic named every null branch, and the answer was unambiguous.

| Backend | Opaque alpha after the horizontal gaussian pass at σ=1.25 |
|---|---|
| ANGLE Metal | `0.99951171875` (`1 − 2⁻¹¹`, one half-float step below 1) |
| SwiftShader | exactly `1` |

The proof path requires exact `1` for float storage (`nativeSourceDigest.ts`, and the same
requirement in `maskedFrameValid`), so Metal refused where SwiftShader passed. A real user on that
path saw *"The exact draft has not finished checking. Keep is unavailable."*

**Fixed in the shader, not the guard.** `blur.ts` now preserves the exact normalized identity
`sum(w × c) / sum(w) = c` for a constant premultiplied channel before unpremultiplication; varying
channels keep their existing convolution. That restores GIMP's behaviour. No tolerance, guard or
oracle was relaxed. cp11ExistingGraph went 30/6 → **36 passed** on Metal and stayed 36 on
SwiftShader; the adapter went 11/1 → **12 passed** on both. Both files are back on the native
default, a new `gaussianAlpha.parity.browser.test.ts` covers constant colours, fractional and
near-opaque alpha, transparent edges and the pyramid path, and the instrumentation was deliberately
removed with the touched files byte-identical to baseline. **Side benefit:** the serial corpus fell
431 → 403 s, because the two heaviest parity files left the software renderer.
*Declared gap, discharged 2026-09-10:* the lane opened no manual Chrome session on `main` to
watch a user hit the refusal; the **owner verified the manual path and reported it good**. The
shader fix remains proven by the dual-backend parity runs; the user-path confirmation is the
owner's.

### BR1 — the Agent Run suite, halved ✅

`workers: 1` against one dev server was the whole story. Now three isolated workers locally, one
under CI, headed and debug; the npm script is unchanged.

| Workers | Wall | CPU | Avg cores | Peak tree RSS | Outcome |
|---:|---:|---:|---:|---:|---|
| 1 | 1,030.92 s | 2,113.76 s | 2.05 | 5.60 GB | 234 expected |
| 2 | 594.49 s | 2,476.48 s | 4.17 | 10.06 GB | 234 expected |
| **3** | **473.50 s** | **2,924.20 s** | **6.18** | **12.86 GB** | **234 expected** |
| 4 | 457.38 s | 3,442.82 s | 7.53 | 15.57 GB | **rejected — two unexpected failures** |

Three consecutive qualification runs, identical outcomes. Four was declined for 3.4 % at the cost of
stability, which is the selection rule doing its job. **At three workers only 6.18 of 18 cores were
busy: the limit is file-level distribution, not the machine**, because `fullyParallel: false` keeps
cases within a file ordered. Sublinear by design, and honest about it.

### TSP5c — the CI ordering, the unenforced helper, the leaking caches ✅

Three defects from the TSP5 audits. The browser provisioning steps move to immediately before
`Unit tests + coverage`, byte-identical including cache key and conditions — and the lane **verified
from Playwright 1.61.1's own source** that `install chromium` provisions both the full build and the
headless shell, rather than assuming it. A new fail-closed contract test scans the whole tree with an
empty allowlist so a direct `chromium.launch` in a `.browser.test` file is now a red build;
mutation-audited, sha256-verified restore. All nineteen files across twenty-four launch sites route
through the helper, and a rejected launch or a failing `browser.close()` can no longer strand a
private Vite cache. `AGENTS.md`'s `.browser` bullet finally routes authors to the helper.
**Stated plainly by the lane: CI's standing status was not observed; the reorder is correct regardless.**

### RH1 — repo root hygiene, eighteen subagents, and a split verdict ✅

The orchestrator recommended against relocating `dist`; the owner directed the work to proceed with
subagents. It did, and reached a better answer than either position. Four roots moved under
`.artifacts/` (coverage, test-results, playwright-report, ai-treatment-runs) plus an additive
`clean` script. **`dist` stayed** — the literal Netlify and Cloudflare deploy contract — and so did
**`dist-agentic`**, on evidence nobody had raised: installed Rollup derives sourcemap sources
relative to the output directory, so an extra path level would change emitted `.map` bytes and
violate the no-deployed-byte-changes constraint.

It also corrected the orchestrator twice. The "108 references" figure was wrong (425 matching lines
across 67 files, most not consumers), and six of seven Playwright configs was an undercount — all
seven declare `outputDir`. The adversarial cross-check caught omitted editor exclusions, bare
deployment paths, package aliases and a wrong config count; the dedicated deploy reviewer caught
that `actions/upload-artifact@v4` excludes hidden directories by default, which would have silently
broken CI diagnostics the moment a path gained a dot. CI now sets `include-hidden-files: true`
scoped to the two diagnostic directories.

### Merging: two semantic conflicts, and one orchestrator mistake worth recording

TSP5c rewrote acquisition and teardown in all nineteen browser files while CP-METAL moved two of the
same files off the software renderer; BR1's per-worker output directories collided with RH1's new
parent. Both resolved by combining intents: TSP5c's single-owner lifecycle on CP-METAL's native
default, and BR1's per-worker directories under `.artifacts/`.

**The mistake:** the orchestrator first automated conflict resolution in a loop, which silently
dropped two CP-METAL commits including the shader fix. Caught by verifying the merged result rather
than trusting the loop, recovered from the reflog, and redone in the opposite order so there was one
conflict point instead of four. Nothing was lost; the *check* is what saved it. **Rule: never drive
a multi-commit rebase with an unattended resolver.**

`docs:check` then caught a genuine red: RH1's one-line `outputDir` change broke the SHA-256 pin on
`playwright.agent-live.config.ts`. Repinned the **current** wiring only, leaving the immutable
2026-08-12 historical pin intact, after checking all nine current pins and the historical-evidence
pin against the tree.

### Wave gate on `322e0ba6`, serial, quiet ground

`verify` 39 s ✅ · serial Vitest **1,340 files / 16,850 passed / 33 skipped**, 403 s ✅ ·
`test:parallel` **179 s** ✅ · again **179 s**, identical ✅ · default Playwright **148/148**, 406 s ✅ ·
**Agent Run Playwright 234 expected outcomes (233 passes + 1 authored `test.fail`), 483 s ✅** (from 984 s at the previous gate).

**Day's arc on the unit corpus: 340.36 s → 179 s, 47 % off, no test weakened.**
**Agent Run browser suite: 984 s → 483 s, 51 % off.** Deploy surfaces untouched: `netlify.toml`,
both deploy workflows and `vite.config.ts` are unchanged, and `dist` never moved.

### Owner decision on the gate recipe (2026-09-10)

The orchestrator was rigorous about the cost of the commands developers run and careless about the
cost of the gate it runs repeatedly: six gates in a day, each carrying a self-inflicted third corpus
run plus serial duplication. Owner's call, adopted: **one `npm run test:parallel -- --coverage`
replaces serial plus two plain parallel runs** — 266 s instead of 761 s, and it checks the 28
coverage floors that none of the day's gates verified. `AGENTS.md` § Session hygiene already blesses
that substitution. Residual risk accepted: the serial routing CI uses is then proven only by CI.

### Open, and next

- **BR2** (⬜, running) — shard the default browser suite, now the larger of the two at 406 s and
  still `workers: 1`. [Spec](.codex/br2-default-suite-sharding.md).
- **BR3** (⬜, running) — read-only investigation of the whole browser surface: boot-versus-work
  attribution, which of 78 specs genuinely need the dev server (42 deep-import source), overlap
  across the seven configs, the expensive tail, per-file case independence, and whether the 90
  recently added cases could have been cheaper.
- **CI path filter** (⬜, proposed, owner deciding) — CI on push-to-main is what gates the hosted
  production deploy, so browsers cannot simply be dropped. A path filter would skip them for
  documentation-only pushes, which are a large share of this repo's commits.
- **Sharding does not help CI.** BR1 and BR2 both hold CI to one worker, so every
  gain above is local. Improving CI needs a bigger runner or sharding across runner jobs.
  *Correction (2026-09-10, CI1): the orchestrator asserted `ubuntu-latest` has two cores. GitHub
  documents four for public repositories and two for private; unauthenticated API access to this
  repository is refused, which is consistent with private but was never confirmed, and no actual CI
  browser duration was ever observed. Do not scale local M5 timings into a CI estimate.*

## CI2 + BR2 + AC1 + TR1 — the consent fence, the second suite, the CI trigger, and the flake the new gate found (2026-09-10)  ✅

**Owner asks:** shard the default browser suite; ask Astra's opinion on whether browsers must run on
every push; fix the authored `test.fail` rather than record it as a carry; and — after the
orchestrator's merge mistake earlier in the day — **have Astra do the merge**. Four Codex
(`gpt-6-astra`) implementation lanes plus two read-only advisory lanes, integrated by a seventh.

### AC1 — the defect a green suite was concealing ✅

`agent-run.browser.spec.ts` carried `test.fail(true, 'Known defect: authoring stops before the
required turn-two consent.')`. Playwright counts an expected failure as a pass, so **a live product
defect had been riding inside every green Agent Run run**. A two-step goal committed turn one and
then stopped with `document-changed-during-action` instead of requesting turn-two consent.

The orchestrator's diagnosis was half right and the lane corrected it. The fences do compare
document object identity, and the immutable store means turn one's own commit produces a new object
— but the deeper cause is **ordering**: the authoring commit reached the identity-reset effect
*before* the awaited dispatcher reported its successor, so the fence was asked before the answer
existed. The baseline trace shows the reset first, then a successor notification after cancellation.

**Fixed by reporting the exact committed object synchronously** from
`agentLayerAuthoringExecution.ts`; the dispatcher forwards that proof instead of sampling the store
after `await`; the workspace captures reference, scalar revision and accepted-ledger identity, then
checks settlement and the ledger append. External-change, continuation, preview-authority and
consent fences are intact, and the workspace was not refactored (ADR 0068).

**The guard it could have quietly deleted is proven.** The mutation audit replaced rejection with
adoption of the current store document — the exact lazy "fix" the spec forbade — and the new
external-edit case failed on the missing `document-changed-during-action` receipt; restore was
byte-identical, then 3/3. The reentrant guard still bites at both dispatcher and workspace level.
It also found the test's previously *unreachable* tail carried an incompatible target and stale
refusal assertions, because nothing had ever executed it. ADR 0004 records the clarification.

**The milestone:** the Agent Run suite is now **235 genuine passes with zero `test.fail`**, where it
was 233 passes plus one concealed defect. The green is real rather than partly declared.

### BR2 — the second suite, 55.8 % off ✅

`playwright.config.ts` still had `workers: 1`, making the default suite the larger of the two.

| Workers | Wall | CPU | Peak tree RSS | Result |
|---:|---:|---:|---:|---|
| 1 | 392.61 s | 763.80 s | 5.75 GB | 148 passed |
| 2 | 229.50 s | 941.71 s | 9.04 GB | 148 passed |
| **3** | **191.40 s** | **1,138.66 s** | **13.28 GB** | **148 passed** |
| 4 | aborted | — | **16.65 GB** | **memory refusal** |

Median of three consecutive default runs **177.87 s against a matched 402.49 s control**, identical
148 identities, zero retries, zero flakes. Four workers was terminated at 16.6 GB and the config now
refuses above three. Each slot owns **separate plain and hosted Vite servers** with private caches —
plain ports 4179/4181/4182, hosted 4187/4188/4189 — and hosted separation was proven **in both
directions** across nine routing cases against the actually served configuration, not assumed. CI
stays at one worker; an 8-core/16 GB machine should use two. Generalising BR1's helper left the Agent
suite unchanged (234 expected outcomes, identical signatures). **The two browser suites must never
run concurrently.** One earlier intermediate candidate run timed out at `stopSharing.click()` with a
trace showing pointer interception then detachment; both control and final candidate pass that case,
and the lane retained it as an **unattributed** finding rather than calling it a known flake.

### CI2 — the trigger, after Astra rejected the orchestrator's proposal ✅

Asked for an opinion, the CI1 advisory lane **rejected the orchestrator's path filter** with the
flaw it had missed: `cancel-in-progress` is keyed by ref, so a documentation push can cancel an
in-flight code run and then deploy that untested code. It also supplied the number nobody had:
**32 documented browser catches the unit suite of the day missed** (31 product defects plus RF3's
chunk-policy bug), a historical lower bound — and found **no case where CI caught a defect after the
same tree passed both local suites**.

Implemented as its own recommendation: reuse a recent full pass **only for a pure prose delta
against a proven ancestor under 24 hours old**; anything code, scripts, workflow, dependency or
harness runs both suites; missing or ambiguous proof runs them. An allowlist of executable paths was
rejected because every newly added build input becomes a silent exemption, whereas a narrow prose
exemption makes unfamiliar paths safe by default. The decision logic is a **digest-pinned, testable
helper** (`scripts/ci-browser-proof.ts`) with 106 unit tests, replayed against **nine real commit
ranges** from this repo with correct verdicts including prose-after-cancelled-code, and all three
workflows validated by actionlint. Concurrency is now keyed by event **and** ref. **No GitHub
Actions run was observed** — stated by the lane, and still true of this repository generally.

### TR1 — the flake the new gate recipe found ✅

The owner's new recipe (one `test:parallel -- --coverage` in place of serial plus two plain runs)
**earned itself on its first run** by failing a test six gates today had passed:
`AgentRunDecisionRegion.projectLook.test.tsx` awaited the container by test-id and then read its
text, but the container renders "Checking Library space and saved versions…" first, so the assertion
read the loading state. Coverage instrumentation widens that window. Pre-existing since
`a64c2fcc` (2026-09-08) introduced the staged resolution; untouched by any lane today.

One line: await the refusal text, not the container. The sweep is why it was a lane — **1,440 test
and spec files inventoried** for the same wrong-query pattern, **no other races found**. Mutation
audit: suppressing the resolved refusal made the repaired case fail on the loading text; restore
byte-identical. The lane declined to claim a gate pass, since the race needs full-suite load to
reproduce, leaving that to the orchestrator's gate — which is the correct division.

### Integration, done by Astra at the owner's direction

After the orchestrator dropped two commits earlier in the day with an unattended rebase resolver,
the owner moved merging to Astra. It produced **14 commits, linear, zero merge commits, zero
conflicts and zero manual resolutions**, in a detached worktree so nothing wrote to `main`. Order
AC1 → CI2 → BR2, with `--empty=stop`, `--reapply-cherry-picks`, rerere disabled and no
`rebase --continue` call. It then did the thing the orchestrator had failed to do: **verified each
lane's intent at the merged tree**, sixteen checks with file and line evidence, plus a commit-count
and empty-diff confirmation per branch against its original tip. Its one reported red was the
orchestrator's own — the CI2 spec had no `.codex/README.md` row, because the lane authored that spec
— and it correctly preserved the index rather than inventing a row.

### Gate — the new recipe's first outing

On `e5ba65b3`, serial, quiet ground: `verify` 40 s ✅ · **`test:parallel -- --coverage` 1,341 files /
16,961 passed / 33 skipped, 254 s, all 28 coverage floors green** ✅ · default Playwright
**148/148, 197 s** ✅ · Agent Run Playwright **235/235, 481 s** ✅.

**16.5 minutes, against 37 this morning — and it verified the coverage floors that no earlier gate
today checked.** The browser suites carry across the TR1 re-gate on a unit-test-only change that no
Playwright config reads.

### Where the day ended

| Command | Start of day | Now | Change |
|---|---:|---:|---|
| `npm run test:parallel` (unit corpus) | 340.36 s | 179 s | −47 % |
| `npm run test:e2e` | 402.49 s | 177.87 s | −56 % |
| `npm run test:e2e:agent-run` | 1,030.92 s | 473.50 s | −54 % |
| Local landing gate | ~37 min | ~16.5 min | −55 % |

**No test was weakened to get any of it.** Every gain came from configuration nobody had tuned or
from product defects nobody had diagnosed: worker counts, a renderer, concurrency, a hardcoded
resource name, a half-float rounding error in a blur shader, and an ordering bug in the run loop.

### Open

- **BR3's levers** (⬜) — the read-only browser-surface audit ranked twelve. Its verdict:
  *"appropriately rigorous; the clock was historically underengineered and is now partly
  optimized."* The biggest remaining item is **64 recently added cases spending 497 s shipping
  exhaustive pixel witnesses through the debug protocol** instead of computing them in-page; unlike
  sharding, that keeps paying as the suite grows. It also killed two orchestrator hypotheses:
  preview-build serving qualifies for only 12 files / 53 cases (~7.7 s), and perfect case-level
  packing across the whole Agent suite is worth only 17–20 s.
- **Two other `test.fail` sites** (⬜) — `agent-run.live-gemini.spec.ts` and
  `hosted-erase-context.spec.ts`. Plausibly legitimate (the live path is admission-gated), but after
  AC1 they deserve a look rather than an assumption.
- **CI is still unobserved.** No GitHub run has been seen from this machine all day. CI2 changed that
  workflow's trigger logic on local evidence alone. An authenticated `gh` would close the largest
  remaining blind spot.
- **Housekeeping** — the lane worktrees and `codex/*` branches from today, and the 700 kB boot cap
  that measurement (527.79 kB) says could return toward 531.

## GR1 wave 1 — grade remediation: alpha, geometry, admission, privacy, release (2026-09-10) ✅

An independent read-only grading lane (`gpt-6-astra`, effort `ultra`, no tests or builds run) graded
`4f7af29d` at **B+ overall / B imaging** and returned ten findings. Spec: `.codex/gr1-grade-to-a.md`.
Wave 1 ran five lanes in parallel worktrees under file-ownership lists; all five merged with zero
conflicts.

**Shipped.** Generic effect fade and selection clipping interpolated *straight* RGBA, so an opaque
colour mixed against a transparent one leaked hidden RGB into the result; both paths now share a
premultiplied helper in `shaders/common` that returns the operands exactly at coverage 0 and 1,
preserving hidden RGB and sub-quantum alpha where no mixing occurs. The affine branch of
`selectionCoverage` recentred source-space pixels by a display-space extent, so any non-destructively
scaled layer sampled its selection at the wrong document position; it now applies the
source-to-display scale and provably agrees with the regional-blur mapping. `isLevelsMap` admitted
`null` channels (`typeof null === 'object'`) and unknown operation strings survived native-project
admission, both reaching deterministic dereferences in the executor and inspector — admission now
validates nested shapes and uses the closed op map. The diagnostic ring retained raw URLs, messages
and stacks against its own no-user-data contract; it now stores closed codes, and Recent
Notifications transfers focus into the panel on open (an adjacent Clear History state defect was
found and fixed in the same lane). Static publishing no longer builds from an unqualified ref: it
requires successful CI for the exact SHA and qualifies the emitted artifact it will deploy.

**Found while fixing, not in the grade.** `MASK_BYTES_PER_PIXEL` billed layer masks at one byte
while `ResourceManager` allocates RGBA8 — a fourfold undercount whose comment cited the *selection*
upload path. Corrected, with a consumer audit confirming no budget or admission threshold consumes
the estimate.

**Verification.** `npm run verify` exit 0. Full serial Vitest **17,043 passed / 0 failed / 33
skipped**. Playwright default **148 passed**, agent-run **235 passed**. Every new guard was
mutation-audited by the orchestrator, not the implementing lane: the affine scale (4 red), the
premultiplied mix (6 red), `isLevelsMap` (8 red), diagnostic sanitization (23 red), the mask-bytes
correction (7 red), and the new readiness-gate branch (fires when the shipped suite stops building).
All restores byte-identical by sha256. Landed by fast-forward so the gate-swept tree is what shipped.

**Deviations recorded in the spec.** Three lanes falsified planner premises: the two shader
citations were swapped; the suggested unconditional alpha guard would have destroyed data at
coverage endpoints; and the "the code is right, the doc is wrong" premise was false for the
layer-mask row. Waves 2–3 (lossy decode, Quick Mask per-tab, worker offload, architecture recon)
remain open.

## GR1 wave 2 — grade remediation: native pixel fidelity and per-tab Quick Mask (2026-09-10) ✅

Two lanes from `.codex/gr1-grade-to-a.md`, run in parallel worktrees; merged with no conflicts.

**Shipped.** Library and cloud restoration decoded native PNG samples through a premultiplied
Canvas2D round trip, so the exact PNG *writer* built to prevent alpha loss sat opposite a lossy
*reader*. The grading lane called this a structural loss path and claimed no magnitude; the lane
measured one — in Chromium 149 the old reader changed **88 of 135 RGB channels** across a 45-pixel
alpha sweep, maximum channel error **255**, with `(200,100,37,1)` restoring as `(255,0,0,1)`. Native
restoration now uses an exact non-interlaced RGBA8 decoder with no Canvas fallback; an unsupported
native profile fails explicitly rather than silently retrying through premultiplied storage.
Quick Mask joined `EditorDocumentSession`, so a document's paint destination no longer follows the
user into another tab; the lane also closed a reentrancy hole where a listener could change the
route while variant isolation was briefly released.

**Why every suite was green before.** The Library round-trip test injected `fakeDecode` and never
exercised the production decoder — the writer and the reader were each tested, and the seam between
them was not. Two tests now run the production writer → archive → production decoder → restored
layer path without codec injection, one of them in Chromium against actual uploaded texture bytes.

**Scope honestly left open.** Browser-managed fallbacks for third-party PNG profiles (palette,
grayscale, 16-bit, interlaced) still use Canvas2D; the lane reported this rather than claiming the
finding closed.

**Verification.** `npm run verify` exit 0. Full serial Vitest **17,085 passed / 0 failed**.
Playwright agent-run **235 passed**. The default suite found one real regression, attributed by
baseline (green on pre-wave-2 `main`, red on the wave-2 tree) and diagnosed by instrumentation
(`{"held":false,"calls":0}`): a spec delayed a decode by stubbing `createImageBitmap`, which the new
exact path never calls. The hazard it guards still exists via the inflate step, so the spec now
latches both decode primitives; proved non-vacuous by breaking `runExclusive` and watching it go red,
restored byte-identical. Default suite then **148 passed**. Orchestrator mutation audits: the exact
decoder (Canvas2D reintroduction turns the Chromium fidelity test red) and Quick Mask (restore-drop,
capture-false, and session-equality mutants each red). Landed by fast-forward.

## GR1 wave 3 — grade remediation: measured brush cost, and two lanes that declined (2026-09-10) ✅

Three lanes; two were explicitly permitted to conclude without changing code, and both used that
permission. That was the point of the wave.

**Brush (shipped).** Finding 10 was the only PLAUSIBLE item in the grade — the allocation and
growing-area work were confirmed, the frame impact was never measured. It was measured. On an idle
M5 Pro native rAF p95 was already 16.67 ms and stayed there, so the finding does *not* reproduce on
quiet hardware; under 4× CPU throttle it does, and late frames over 25 ms fell 278 → 93 on a 512 px
stroke over 4096×3072 and 220 → 0 on a 128 px zigzag, with encoding p95 down 40.94 → 1.78 ms and
27.25 → 0.77 ms. The lane also recorded a regression it caused — native 512 px dab generation
10.98 → 15.78 ms — rather than reporting only the wins. `bounds` remains the permanent gesture
footprint that history and full restyles use; the new `pendingBounds` carries changed-since-flush
only, and a flush fingerprint forces a full restyle whenever the paint operation changes mid-gesture.

**Architecture (declined, argued).** The grade's only architecture deduction was "some dependency
flow back from automation into editor state," unlocalized. Recon localized it to two places — a
documented brief-editor import cycle retained for a 0.56 kB bundle reason, and execution-policy
refusal checks that read live state behind an overstated purity comment — and judged both deliberate
and bounded, with no accidental editor-state mutation and no execution-authority bypass anywhere.
Recommendation accepted: keep the A− and state the coupling, rather than move private proof and
recovery semantics away from their owners to improve a letter.

**Worker (blocked, no changes).** The synchronous-kernel migration stopped at an ownership blocker:
Vite routes Worker bundles through a separate `config.worker.rollupOptions` that this repo's chunk
routing does not govern, so a Worker importing the heavy kernels would return those bytes to
install-precache against the heavy-optional-code guardrail. Unblocking needs a `vite.config.ts`
change the lane did not own. It also falsified a planner assumption — the module-browser harness can
already run native Workers and CSP permits them — and found a race the spec missed: brush input
changes GPU pixels before the gesture publishes a history revision, so document/revision identity
alone would accept a stale worker result mid-gesture. A protocol and test plan are recorded; the
migration is deferred to its own round with its own gate. `docs/manual/filters.md` remains accurate.

**Verification.** `npm run verify` exit 0. Full serial Vitest **17,096 passed / 0 failed**. Playwright
default **148 passed**. The agent-run suite failed once on an unrelated Agent Run spec
(`canvas-reply-project-rollout`, 120 s timeout on a UI control); it passes alone in 11.1 s, passed
in-suite in waves 1 and 2, and the full suite reran **235 passed** — three in-suite greens against
one red, recorded as environmental rather than attributed to this wave. Orchestrator mutation audit
of the brush guard: forcing the narrow rect, ignoring the flush fingerprint, and ignoring channel
replay each turn the lane's tests red; restores byte-identical. Landed by fast-forward.

## GR2 — the re-grade's ten confirmed findings, closed by Opus lanes (2026-09-10) ✅

The GR1 re-grade (`gpt-6-astra`, read-only, identical brief, tree at `1e26c161`) returned **B+ overall**
with ten CONFIRMED findings. Nine are closed here across nine parallel Opus lanes in isolated
worktrees under file-ownership lists; all nine merged with **zero conflicts**. Finding 2 (Worker
migration) stays deferred behind its `vite.config.ts` routing blocker and the stale-result race.

**Why a second round was needed at all.** GR1 built its lanes from the grader's `file:line`
citations, so it fixed the cited *instances* and left the defect *classes*. GR2's briefs demanded a
class sweep, and three lanes each found a further instance nobody had cited: the straight-alpha mix
also lived in `sampleBilinear` (12 call sites across ~10 shipped distort/noise ops), the UI↔library
dynamic-import hole also existed in `projectContextHandoff`, and the silent credential-failure
pattern also exists in `CreativePlannerWorkspacePanel` (reported, not yet fixed). The lesson is
recorded as `fix-the-class-not-the-citation`.

**Shipped.** Premultiplied interpolation in final adjustment-layer coverage, Tilt-Shift, and shared
bilinear resampling, with the whole engine swept and ~25 further mix sites individually judged safe
with reasons. Exact straight-alpha decode extended to PNG at every bit depth, interlaced, paletted
and `tRNS`, plus transparent WebP — colour-managed and 16-bit sources deliberately keep the
Canvas2D path, because a wrong colour transform is worse than premultiplication loss. Layer
thumbnails re-read only when a resource witness proves their source moved. ICC bytes and saved
selections entered the session memory gates. A failed provider-key Forget is no longer reported as
a deletion. The hooks-dependency lint rule enforces instead of warning. CI runs the emitted-agentic
suite. The layer picker is a real Radix menu.

**Found while fixing, not in either grade.** `extractPngProfile` inflated ICC data into a 16 MiB
fflate sentinel buffer and retained a short view over it — a 128-byte profile pinned 16,777,217
bytes, **131,072×**, verified by direct measurement. `vite.config.ts`'s `closeBundle()` fires on
vite-node shutdown, not only after a build, so the agentic privacy inspection stamped the agentic
CSP onto the standalone `dist/_headers` (reproduced 3/3, contained, pinned, root fix deferred). The
layer picker's declared `role="menu"` was *actively disabling* its own Escape handler, because
`[role="menu"]`/`[role="menuitem"]` sit in `LOCAL_SHORTCUT_BOUNDARY_SELECTOR` — a keyboard user
could Tab in and Escape did nothing.

**Six tests that could not fail.** `fakeDecode` in the Library round trip; the adjustment-mask
oracle using alpha-preserving effects; a lens-correction fixture whose gentle parameters produced
zero partially-covered pixels; a lint gate with no `--max-warnings`; a portal fence test using a
native listener a portaled node can never reach; and the agentic geometry spec, stale since
`cbc6939d` (2026-09-08) precisely because CI never ran the suite — which is finding 7 itself. Each
was replaced with a guard proven to go red.

**Verification.** `npm run verify` exit 0 · full serial Vitest **17,230 passed / 0 failed** ·
Playwright default **148** · agent-run **235** · agentic **24** (23 before: the repaired scenario's
browser half never executed under the stale helper). The default suite first went 146/2 — two
execution-gate specs latching `createImageBitmap`, which the broadened exact decode no longer calls
for their fixtures; repaired with the dual latch and proved non-vacuous by bypassing
`runExclusive` (five specs red, byte-identical restore). Orchestrator mutation audits confirmed the
forget guard, the thumbnail fail-safe, and the affine/premultiplied shader guards independently.
Landed by fast-forward.

## PERF1 — the performance dimension: heavy kernels off the main thread (2026-09-11) ✅

The GR1/GR2 grades both held Performance at B+, naming synchronous CPU kernels as the blocker and
adding two PLAUSIBLE, explicitly unmeasured concerns. Three Opus lanes; all three merged cleanly.

**Worker output routing (the unblocker).** A prior round stopped here rather than ship a guardrail
violation. Vite bundles workers through a separate `config.worker.rollupOptions.output` that this
repo never configured, and — the detail that made it dangerous — the repo config is *spread over*
Vite's defaults, so configuring fewer than all three filename kinds silently leaves the omitted one
on `assets/`. The lane reproduced the violation rather than asserting it: a throwaway worker
importing the 22 kernels shipped **14.30 kB into install-precache with the gate reporting OK**, on
2.99 kB of headroom. It also established that **worker bundles duplicate rather than relocate**, and
that a dead worker reference still emits and precaches. Reuse of `whole-layer-filters-lazy/` was
assessed first and declined (the worker pass has one filename policy for every worker in the repo,
so reuse would route a future decode or segmentation worker into the filters' directory). New
`worker-lazy/` root, registered in all four places, two independent gate arms — configured patterns
and real emitted `new Worker(...)` references — with zero budget movement.

**The migration.** `deferHeavyWork` painted a spinner across two animation frames and then ran the
kernel synchronously, so 22 filters each froze the tab for the ~2e8-iteration budget the registry
admits by design. Measured, dev build, M-series:

| Filter | Before (longest block) | After (longest gap) | Frames during |
|---|---|---|---|
| Non-local means denoise 2048² | 1747.3 ms, 1 frame | 17.9 ms | 219 |
| Anisotropic Kuwahara 4096×3072 | 857.6 ms, 1 frame | 68.0 ms | 107 |
| Total-variation denoise 2048² | 661.8 ms, 1 frame | 23.6 ms | 82 |

Cancel during a running NLM kernel settles at 213.7 ms against an 1834 ms full run, exactly once.
Cancellation is `terminate()` and a generation bump, never a message — a cancel message cannot be
read by a worker whose event loop is occupied by a synchronous kernel. The publication fence
compares the exact document **object**, captured revision, layer, compositor and bridge identity, GL
health, worker generation and `hasActiveRasterEditSession`, because the store's resource-only commit
cannot apply its exact-predecessor check after GPU mutation — the fence must prevent the upload, not
rely on rejection afterwards. A source-level test asserts no `await` exists between the fence and the
checked transaction.

**No budget was retuned.** The naive migration measured 351.79 / 351.00 kB — red by 0.79. The lane
removed duplications it had introduced (a worker-local defaults table, then 22 label/toast strings to
a main-thread catalogue, then parameters resolved at the boundary) to reach **350.47 / 351.00**, with
`whole-layer-filters-lazy` gone from the main graph and `worker-lazy` at 13.20 kB.

**The two PLAUSIBLE items, split by measurement.** The image probe was *rejected*: an `<img>` load is
3.7–49 ms against a 240–727 ms decode, ten loaded 8000×6000 images added 20 MiB RSS (the encoded
size, not rasters), and `img.decode()` never settles while hidden — Chromium parses the header and
rasterises at paint, so no pre-admission decode happens. The proposed header-parser fix was also
found to be a correctness hazard: EXIF orientations 5–8 swap dimensions, which would produce wrong
admission decisions. `open.ts` untouched. The FBO pool was *confirmed*: driving the real compositor,
10 idle document-sized framebuffers hold 240 MiB at 2048×1536 and 960 MiB at 4096×3072, and one
measured session sat at 966 MiB idle. Now bounded by 256 MiB LRU byte eviction with a 128-acquisition
reuse window, because re-creating one 4096×3072 target costs 0.63 ms and a frame needs ten — a naive
byte cap would have cost ~6 ms/frame. Steady state: 200 acquisitions over 20 composites touched 7
framebuffers and created none.

**Found by running the real app.** React 18 StrictMode's dev mount/unmount/mount left a teardown flag
set, so every filter refused with "the active document changed". No unit test would have surfaced it.

**Verification.** `npm run verify` exit 0 · full serial Vitest **17,418 passed / 0 failed** ·
Playwright default **148** · agent-run **235** · agentic **24**. 24 lane mutations (23 red, one
equivalent mutant disclosed with its both-arms neutralisation shown red) plus orchestrator audits of
the cancel-terminates guard and the FBO byte eviction; all restores byte-identical. One regression —
a stroke changing GPU pixels without advancing the revision — is proven **structurally only**;
`strokeRef` could not be driven from the automation bridge and synthetic pointer-drag is a known
blind spot. Landed by fast-forward.

**Open follow-ups.** `MANUAL_CHUNK_SOURCE_PINS` still pins `whole-layer-filters` to the registry and
its 21 kernels, but the main build no longer emits that chunk — the pins are inert and an owner may
retire them. `wholeLayerFilterActions.ts` carries a stale comment claiming the chunk is
install-precached. Parameterised photo actions still return `invoked` rather than `completed` through
`runEditorCommand`, which is why only `editor.image.equalize` could be measured end-to-end headlessly.

## PERF2 — the performance re-grade's findings, verified then implemented (2026-09-11) ✅

A single-dimension Performance re-grade of `e3eca540` held the grade at **B+** and returned ten findings.
All ten were independently verified and adversarially reviewed before any code was written (45 agents:
one reader per finding, then three refuting lenses each — is the defect real, would the fix break
correctness, is it worth doing at all). Nine survived; implementation ran as four waves of Opus lanes in
isolated worktrees under verified file-ownership lists.

**Why the verification pass mattered.** It killed one finding on merit and corrected two others. Autosave
(F3) is real but was measured at ~40 ms on a typical document and ~0.3–0.6 s only on the largest document
the recovery budget admits, fired at most once per 2.5 s after editing stops — and the fix is impossible as
specified, because **no sound "these pixels are unchanged" predicate exists in the document model**:
`bumpRevision` replaces only the wrapper, so a brush stroke leaves every `Layer` object identical while a
rename does the reverse. The authors already elide the readback everywhere they can prove it sound, and a
test pins their refusal to trust `revision`. The pass also found the grade had *overstated* the wand's
computation rate (omitting the rAF/dedupe/in-flight bounding that exists) while *undercounting* its bytes
(156 MiB claimed, ~252 MiB real).

**Measured outcomes.**

| Finding | Before | After |
|---|---|---|
| Content-aware scale enlargement (`1000²→4096×1000`) | 2.89e9 pixel visits, **40.4 s** | 4.26e7 visits, **0.53 s** |
| Idle overlay, editor untouched | 40 full-canvas clears / 40 frames | **1**, settling to 0 |
| Obsolete idle FBO set after size churn | **2,198 MiB retained indefinitely** | 255 MiB, trimmed 15 s after last use |
| Whole-layer filter Cancel clicked pre-admission | silently ignored, full cost paid | honoured; 1 readback, ~96 MB, 12 M pixel visits avoided |
| Match Color scratch at 4096×3072 | 480 MiB (ceiling 4 GiB) | **0 MiB**, at +32 % wall time |

The content-aware-scale item was a correctness-adjacent bug, not a tuning miss: the working cap derived
from source dimensions only, so an enlargement past the source's long edge reached carving at full target.
Shrinks and in-cap cases are byte-identical (13,424,000 bytes compared, 0 diffs). Match Color is recorded
honestly as a **memory fix that costs time**, chosen because an unbounded main-thread 4 GiB transient is a
crash hazard; its budget constant is isolated if the owner prefers the old trade.

**Also shipped.** Clone bounded to the stroke's cumulative dirty rect with a preview-only wand readback
cache; both one-pixel inspections bounded (the eyedropper now follows the bounded-rectangle pattern that
already existed in the sibling merged branch of the same function); scan-resistant effect-cache admission;
stroke staging released and the mask backup billed at its real format; the duplicated image-dimension probe
removed; a startup-residency inventory added to the bundle gate.

**Deliberately not built, each with a stated reason.** PNG/archive encode offload (the win is ~20 % of a
minority of a `zlibSync`-dominated save, against a byte-exact encoder the project format depends on);
sparse brush coverage (changes the paint model's data structure, and constant-opacity accumulation and undo
semantics could not be preserved); autosave incrementality (above).

**Verification.** `npm run verify` exit 0 · full serial Vitest **17,494 passed / 0 failed** · Playwright
default **148**, agent-run **235**, agentic **24**. The corpus first went 1 red: the idle-FBO retirement
deadline gave the render callback a `nowMs` parameter, breaking a source-text delimiter in a test no lane
owned that searched for the literal `const render = () => {`. Re-pinned by declaration rather than by
signature, and proved still non-vacuous. One lane disclosed three of its own mutants as **equivalent and
therefore vacuous** rather than hiding them, and documented in the source which single arm is load-bearing;
another disclosed a surviving mutant (nothing pins that `CanvasView` uses `planCarveWorking`) and named the
contract test that would close it. The overlay lane established that a naive probe measures 0.002 ms and
would have said "do nothing" — Skia discard-coalesces consecutive full clears, and only a per-iteration
flush reveals the real 0.3042 ms/frame.

**Open follow-ups.** A `.contract` pin for the `CanvasView`↔`planCarveWorking` wiring; a `CHANGELOG` entry
for the user-visible content-aware-scale trade; `pngWriter.ts`'s header claims archives store entries
uncompressed while three callers pass `{ level: 6 }`, so archives re-deflate already-deflated PNG bytes;
`wholeLayerFilterRegistry.ts:70` cites `CARVE_CAP`, now renamed `CARVE_WORKING_CAP`. Non-Agent on-demand
sits at **350.51 / 351.00 kB** — 0.49 kB of headroom for whatever lands next in that root.

## HUNT1 — a defect-class sweep, and the thirteen defects it found (2026-09-11) ✅

Rather than grade the codebase again, this round hunted the *shapes* that had actually proved real in the
GR1/GR2/PERF rounds. Ten independent lenses swept the tree blind to each other — wrong-dimension bounds,
swallowed user intent, retention without retirement, pixel math, toothless tests, doc-vs-code, error
swallowing, ordering/identity, declared-not-implemented, hot-path waste — calibrated with real examples
(the 40 s content-aware-scale cap, the Cancel that bumped a generation and ran anyway, the 131,072×
ICC retention, `typeof null === 'object'`). 21 unique candidates, adversarially reviewed by three lenses
each (is it real / can a user reach it / does it matter, defaulting to refuted when uncertain), then fixed
in thirteen mutually disjoint lanes that merged with **zero conflicts**.

**The best finding came from asking what the sweep could not see.** A critic was tasked with naming a
defect *shape* the ten lenses structurally miss, and it did: **inverse-pair asymmetry across a persistence
seam** — "the writer learned the new field, the reader never did." Every lens is single-site; here neither
site is wrong, and the defect exists only in the difference between their field sets, introduced by the
shape of a commit rather than a function. Its instance: crash recovery restored a `Document` with
`annotations === undefined`. The writer persists it (`sessionRecovery.ts` `cloneDocumentMetadata`), the
migration defaulted only `layers` and `layoutFrames`, `isStoredTiledSession` contains zero references to
`annotations` so a stale record is **admitted** rather than rejected, and `restoreTiledSession` never calls
`createDocument`, so none of its defaults apply. Eight consumers then call `.some`/`.find`/`.map`/`.filter`
on it unguarded — one optional-chaining the *document* rather than the field. Git shows the asymmetry
exactly: tiled-v2 shipped 2026-07-12; `Document.annotations` landed 2026-08-11 and that commit's entire
change to `sessionRecovery.ts` is the one writer line. **Restoring a pre-August checkpoint threw.**

The fix is the class, not the field: every omittable field is defaulted, and the new guard derives its
field list from `createDocument` **at runtime**, so a future `Document` field joins the sweep automatically
with no list to maintain. That lane also corrected this round's brief twice with evidence rather than
argument — `lutAssets` is already normalised on every load path (proved by it *passing* the totality sweep
against unfixed source while 12 siblings went red, which is what shows the sweep is not vacuously failing),
and `guides` is undefined-capable by type but unreachable because it shipped in the original writer. It
declined to default `colorSettings`, requiring it at admission instead, because inventing sRGB for a
document that had another profile is a colour-fidelity change — and wrote the resulting rule into both
files: *a field may be required only if it predates the format; anything added after must be defaulted*,
since rejecting an older checkpoint destroys it, a worse bug than the crash. Its root-cause note: the old
type asserted `annotations: Annotation[]` on data predating the field, "which is precisely why typecheck
was green over a crash."

**Also fixed.** Save Version wrote stale document metadata over freshly-captured pixels (data loss on an
explicit save, duplicated in the fallback dialog); Surface Blur bled hidden RGB from `alpha === 0`
neighbours — the fourth straight-alpha instance, narrowed by reviewers from the reporter's claim since for
0<alpha<255 the stored RGB *is* the genuine colour; selection fill read pixels before the busy yield; the
Agent Run publication map pinned every closed document; `closeBundle` fired on vite-node shutdown (the root
cause an earlier round only contained); the agent GPU budget charged effect-cache units by canvas rather
than layer pixels; region-mask refinement repainted the whole mask per pointermove; the inspector histogram
re-read the GPU every frame during effect drags; archives deflated already-deflated PNG bytes, contradicting
`pngWriter`'s own header; Quick Mask was announced as a lone radio option; and a disposed layer leaked its
`maskGenerations` entry.

**A whole GPU parity suite was proved to be doing nothing.** `lut3d.parity.test.ts` sat behind
`describe.skipIf(gl === null)` where `gl` was always null in the runner — it read as coverage and asserted
nothing, the same shape as the `fakeDecode` seam found in GR2. It now runs, which is why skips fell 33 → 32.

**Verification.** `npm run verify` exit 0 · full serial Vitest **17,574 passed / 0 failed** (+80) ·
Playwright default **148**, agentic **24**, agent-run **235**.

**Open — a genuinely intermittent spec, recorded rather than dismissed.**
`canvas-reply-project-rollout.agent-run.browser.spec.ts:340` timed out at 120 s waiting for
`Change Series Intent`. It passes alone in 11.1 s. Attribution was run rather than assumed: it also failed
once during the PERF round on a tree with none of these changes; the full suite passes on pre-fix `main`
(235) and on the fix tree when rerun (235). So one red on each of two unrelated trees, green on every
rerun — **intermittent, not caused by this round**. It is not filed as a known flake: a 120 s timeout that
only appears under suite load is either a real race in the app or a spec waiting on the wrong signal, and
it deserves its own investigation.

**Other follow-ups reported by lanes, not owned.** `resampleBilinear` (`src/lib/seamCarving.ts`)
interpolates all four channels straight with no premultiply, so oversized layers are contaminated before
Surface Blur runs — a fifth straight-alpha site. All eleven `clearRecoverySession` call sites discard its
new failure return, and `discardRecoverySessions` clears the UI list optimistically before the deletes
resolve, so a hard failure tells the user a record is gone and re-offers it next launch. A new
`DiagnosticCode` would be needed to report a failed discard.

## HUNT2 — confirmed defects with mutation-proven regressions (2026-09-12) ✅

The fresh hunt started from clean `main` at `c960b8a9`, with HUNT1 already included.
Independent read-only discovery and review covered the owner's ten defect shapes; each accepted
fix has a reachable production path, a counterexample, and a deliberately broken implementation
that makes its new guard fail. Full findings, historical writer/reader evidence, source restoration
hashes, rejected suspicions and command receipts live in
[`hunt2-confirmed-defects.md`](.codex/hunt2-confirmed-defects.md).

**Corrected behavior.** Bilinear resampling and seam insertion now interpolate linear-premultiplied
color while preserving exact source texels and hidden RGB. Recovery Discard waits for deletion and
retains failures for retry; its pending dialog exposes no ineffective Close control. Older Library
snapshots migrate missing annotations before either reader publishes them. Clear Recent Files
honors both IndexedDB and localStorage outcomes. Annotation gesture origins follow the lifetime of
their actual History commands through a WeakMap, preserving Undo after an intervening edit.
Cull uses a shared 96 MiB cache accounted by backing-buffer bytes, deduplicates loads, retires stale
requests, and handles StrictMode setup/cleanup correctly. Content-Aware Scale rechecks its exact
source after the busy yield and disposes a layer when History refuses publication.

These close HUNT1's explicit resampling and recovery-Discard follow-ups. The other automatic
`clearRecoverySession` callers were not changed without an identified false success promise.

**An additional artifact defect was reproduced at baseline.** The normal build and its existing
55 config/privacy tests were green while the separate privacy inspector rejected the worker map's
27 embedded application source bodies. The worker Rollup output now excludes sources just as the
main output does. Removing only that worker flag makes the new production-config guard fail.
Both rebuilt artifacts have 29 worker source paths and zero embedded bodies; privacy inspection
passes under their respective policies.

**Tests were tested too.** Restoring straight-channel interpolation, optimistic deletion, missing
migration, the strong annotation Map, missing cache fences or the worker omission makes the relevant
regression red. Review rejected a console-warning-only unmount oracle and a compile-breaking scale
mutation; the accepted replacements detect missing real cache disposal and a compiling identity
comparison defect. All fixed sources were restored byte-identically after mutation. No existing
test was weakened, no `eslint-disable` was deleted, and no gate budget or timeout was raised.

**Measured limits.** Ten 4096×3072 previews previously retained 480 MiB. The new settled-cache cap
is 96 MiB; the visible preview and already-started IO remain separate owners. Correct resampling
costs more: isolated 1000×1000 → 2048×2048 took about 40 ms with the old incorrect math and
290–301 ms in the warmed exact lookup implementation (409.67 ms in its first measured run).
The lookup matches all 2,852 bytes of the direct corrected comparison fixture. This is a pixel
correctness change, with no whole-operation speedup claim.

**Settled-source verification at `e195e91b`.** `npm run verify` exit 0; full serial Vitest
**17,614 passed / 0 failed, 32 skipped across 1,401 files**, 497.47 s; Playwright default
**148** (3.7 min), Agent Run **235** (7.5 min), shipped standalone **21** (1.9 min), agentic
**24** (1.6 min). Both artifact privacy checks pass. Bundle gates pass unchanged: boot
535.83/700 kB, install 1115.25/1126 kB, Agent on demand 637.14/642 kB, non-Agent on demand
350.91/351 kB gzip. The latter has only 0.09 kB headroom. Recovery also passed a real Chromium
smoke with injected IndexedDB deletion failures and a successful retry.

A worker-config edit landed on main during the first serial run despite isolated-checkout routing.
That provisional green run was discarded; the entire serial corpus was repeated on frozen source,
and all four browser suites then ran sequentially without edits. No final executed check remains
red. Existing skips and the explicitly empty/ungated provider cassette corpus remain distinct from
the completed checks; coverage instrumentation and billed live-provider evaluation were not run.
HUNT1's intermittent series-intent cases passed this full run, but their earlier mechanism remains
undiagnosed. All changes are local; no push or deployment was performed.

## PERF3 — application performance and cancellable exact scaling (2026-09-12)

Implementation and final qualification are complete. See
[the measured performance record](.codex/perf3-application-performance.md) and
[accepted receipts](.codex/perf3-evidence/manifest.json).

Exact energy reuse makes complete Node seam helper calls approximately 2.3–3.4× faster;
cooperative Content-Aware Scale turns multi-second frame stalls into bounded CPU
slices while retaining exact pixels and History. The matched 1 MP action improves
from 3.90 s to 2.38 s through stable visible completion; longest frame gap falls
from 3.34 s to 75 ms. Corrected browser resampling improves 201 → 110 ms warmed,
without using HUNT2's incorrect old pixels as a target. PNG filter work is reduced
exactly, but full save/export gains are workload-dependent and smaller.

Cancellation, document/resource/epoch fences, byte accounting and exact History
publication are tested with mutations. The old CAS +1-revision confirmation bug is
fixed; retained witness receipts cannot pin retired command pixels. Real browser
cases cover odd/small/large/enlarged/shrunk inputs and inputs near the 16,384-pixel
dimension limit (not a newly qualified 512 MiB retained-byte ceiling), masked layers,
Undo/Redo, cancellation, Escape ownership, narrow layout and reduced motion.

No test-runner optimization, resolution/quality reduction, unsafe pixel cache,
budget increase, new WASM, provider transport or upload authority is introduced.
A shared CAS worker was rejected at the unchanged bundle gate. Atomic readback,
DP, recovery transfers and compression remain explicit bottlenecks.

Final executable source `c462b17d` remained byte-identical across all required gates:
`npm run verify` passed; coverage **17,658 passed, 32 existing skips / 1,404 files**,
with every unchanged floor satisfied; hosted functions **76/76**; browser suites
default **148**, Agent Run **235**, shipped standalone **21**, agentic **24**.
Both artifact privacy checks and all bundle/shape/WASM/install-precache guards pass.
Final gzip budgets: entry **209.54/340**, boot **537.46/700**, install
**1116.92/1126**, Agent **637.11/642**, non-Agent **350.94/351 kB**. The last
mechanical cleanup removes redundant worker-reachable wrappers, resolving the
prior 4-byte overrun without changing routing, pixels or a budget.

Cassette commands explicitly replayed no provider corpus; no live-provider or
deployment proof is claimed. Dedicated CAS VoiceOver, 200% zoom, coarsened-clock
latency and the 512 MiB retained-byte ceiling were not newly qualified. Earlier
failed attempts, corrected mutation-test gaps and surviving exploratory mutants
are retained in the performance record. No final executed gate remains red.
All delivery is local on `main`; no push or deployment was requested or performed.
