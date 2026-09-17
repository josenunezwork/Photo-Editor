# FIX1 — CI back to green, fence headroom, the source-text idiom, the dependency backlog, and four standing defects

**Status:** planned 2026-09-16 (Fable decided and planned from the SHAPE2/TRIM1 evidence; Opus lanes implement
through one Workflow, each lane audited by a second Opus agent before root merges). **Base:** the TRIM1
wave-1 merge on `main` (root records the sha in the integration record). **Owner instruction:** "what else
should we tackle that looks problematic" → "tackle all in lanes with opus workflows … use as many opus
agents as needed."

## What is wrong, measured (2026-09-16)

- **G1 CI is red on `main` and has been for weeks, for shifting reasons.** The last three CI runs
  (`bd4abf59`, `4026b9a8`, `89a773d4`) all failed. At `89a773d4`: `build-and-test` dies in the
  **Type-check** step — `tsc --noEmit` exits 134 with `FATAL ERROR: Ineffective mark-compacts near heap
  limit — JavaScript heap out of memory` at ≈ 2,035 MB after 72 s (Node 24 on `ubuntu-latest`); locally
  the same program passes because this Mac's default heap is 4,396 MB. `tsconfig.json` includes `src`
  (source and its colocated tests, ≈ 880k lines with `tests/`); `tsconfig.scripts.json` covers
  `scripts`, `tests`, `experiments`. `hosted-database` fails in **Run hosted control-plane pgTAP suite**:
  `supabase/tests/project_sync.test.sql:531–532` does `delete from storage.objects …` to simulate exact
  Storage absence, and the current `ghcr.io/supabase/pg_prove:3.36` image's storage schema now refuses
  it — `storage.protect_delete(): Direct deletion from storage tables is not allowed. Use the Storage API
  instead.` — so all 50 subtests pass and the file exits 3 ("No plan found"). Neither `supabase` nor
  `docker` is installed on this Mac; the pgTAP fix is proven by dispatching CI on the lane's branch
  (`workflow_dispatch` is enabled; root pushes the branch and dispatches). The Linux UI-census baseline
  UX9 was waiting on has never been produced because `build-and-test` never reaches it.
  > **Measured by lane CI (2026-09-16, cold, `tsconfig.tsbuildinfo` removed each run).** `npm run
  > typecheck`: peak RSS 2.93 GB; `--max-old-space-size` 2048 and 2560 fail (exit 134), 2816 and 3072
  > pass; shipped ceiling 4096 on the Type-check step only. `typecheck:scripts`: peak 1.25 GB, passes at
  > 1536 — no ceiling added. The split option: 1,437 of the 2,880 `src` files in the program (49.9 %) are
  > colocated tests; a tests-free `src` project peaks 1.69 GB and passes at 1536, but those tests then
  > join `tsconfig.scripts.json` and push it past its 1.25 GB — not applied. The pgTAP fix's expected
  > signal is `project_sync.test.sql .. ok` and roughly 178 tests, not 156 (156 was the aborted total).

- **G2 Three bundle fences have almost no headroom** (Node 24 gate at `26e76785`): non-Agent on-demand
  **346.27 / 351 kB** (0.73 kB), install-precached **1110.73 / 1126** (15.3), Agent Run on-demand
  **629.72 / 642** (12.3); entry 207.28 / 340 and boot 541.30 / 700 have room. Constants:
  `scripts/check-bundle-budget.ts:180/320/364/522/783`. AGENTS.md: constants change only with written
  justification; never exempt a category; dormant code gets no boot bytes.
- **G3 The source-text scanner idiom is the repo's hidden coupling.** 51 test files read source files
  as text; ten assertions ban words across a whole module's source *including comments*
  (`agentEditCritic.test.ts:472,480`, `review/agentCriticCalibrationV1.test.ts:54`,
  `plan/agentPlanScorecard.test.ts:239`, `plan/agentPlanEdit.test.ts:246`,
  `trust/agentTrustGraduation.test.ts:671–678`, `brief/agentBriefScopeDraft.test.ts:166`,
  `look/agentLookBoundary.contract.test.ts:109–112`, `workspace/touchConsentInvariant.test.ts:370,630`,
  `run/AgentRunHeaderControls.test.tsx:78`); `npm run docs:source-pins` recognises only
  `readFile`/`readFileSync` with a static path literal (`scripts/list-source-pins.ts:628,996,1021`) and
  undercounted SHAPE2's reader sets by 2–11× (33 vs 53, 14 vs 38, 13 vs 38, 1 vs 11). Root's
  closure-ports measurement (`deps.py`) is a scratch script the lanes had to correct (comment words,
  property accesses, shadowed locals scored as ports).
- **G4 AgentRunWorkspace grew ≈ 5,000 lines in two weeks** and every component seam measured 39–52
  residual ports (ADR 0068 §2, SHAPE2 addendum). No rule governs where its next feature lands.
- **G5 The dependency backlog**: 87 `eslint-disable` in non-test `src`, of which **74** are
  `react-hooks/exhaustive-deps` — `hooks/useDocumentIO.ts` 23, `CanvasView.tsx` 18,
  `useCanvasInteraction.ts` 4, `editor-coach-lazy/useEditorGuardController.ts` 4, `AgentLookController.tsx`
  3, `AgentRunWorkspace.tsx` 3, then ones and twos. Also 114 `as unknown as` and 178 non-null `!`.
- **G6 Six copies of the project colour-tag list**: `src/ui/projects/projectColor.ts:30` (exported),
  `src/ui/projects/ProjectDetail.tsx:165`, `src/ui/automation/shared/librarySummaries.ts:26`
  (`AUTOMATION_PROJECT_COLOR_TAGS`, "mirrors"), `src/lib/hosted/projectSync.ts:29`,
  `src/lib/library/libraryDb.ts:136` (a Set), `src/lib/project/projectArchive.ts:76` (a Set). Nothing
  keeps them equal; `src/lib` may not import `src/ui` (`eslintLayering.lint.test.ts`), so the canonical
  home is `src/model/` or `src/lib/`.
- **G7 TSP2's product follow-up is still open** (`.codex/tsp2-test-system-big-reductions.md` § Separate
  product follow-up): `executeAgentManageLayerMaskV1` commits add-mask-from-selection *metadata* without
  the native editor's resource allocation, selection upload and resource-history work, so the agent's
  mask has no readable selection-derived pixels. The repair needs real selection/black-mask pixels,
  exact undo/redo resources and the existing authority checks — the native path is the store's
  `addLayerMask` plus the canvas gateway.
- **G8 The series-intent browser intermittency is unattributed** (PLAN.md "Open work"; HUNT1 recorded a
  timeout that also occurred on an earlier tree; HUNT2 passed the cases without finding the mechanism).
  The specs: `tests/e2e/creative-series.agent-run.browser.spec.ts`, `cp-series-review.agent-run.browser.spec.ts`,
  `cp-host-series-mount.agent-run.browser.spec.ts` (Agent Run config).
- **G9 The vendored bundle** `supabase/functions/agent-provider-turn/vendor/hosted_agent_turn_core.mjs`
  (21,206 lines) and its `.d.ts` are imported by `logic.ts` and `vendor.test.ts`; no script in
  `package.json`, `scripts/` or a README names how they are produced.
- **G10 `src/lib/text/text.ts:206–235`** records a deliberate parity divergence between two wrap modes
  (pre-CS3a) as "a recorded pre-existing bug", owned by a future CS3b, with no PLAN item. Not a lane's
  code change: root adds the PLAN item.

## Decisions

1. **CI first.** Heap for the two Type-check steps via `NODE_OPTIONS` on the step (additive; the runner
   has 7 GB), and the pgTAP teardown goes through the storage image's sanctioned path (the
   `storage.protect_delete` bypass or the Storage API function the image provides — the lane reads the
   image's migration source, never disables the trigger globally). A `tsconfig` split that keeps tests
   out of `typecheck` is reported as an option with its measured heap, not applied.
2. **Fence headroom is bought with bytes, not moved.** The bundle lane attributes the three tight
   fences and lands every byte reduction it can prove (duplicate dependency, dead export, a chunk that
   should be lazier); if the non-Agent on-demand fence still has < 5 kB after that, it writes the
   reprice justification in the AGENTS.md form and leaves the constant for the owner.
3. **Negative source regexes match code, not comments.** One helper strips comments before those ten
   assertions run, each proven in both directions. The inventory learns the helper forms tests actually
   use, and the closure-ports measurement becomes a script with a README row and a test.
4. **A growth rule for the ADR 0068 files**: a new feature in one of the seven lands as a satellite
   (a hook, region or slice under 12 ports, measured with the script) or records its price in the ADR
   addendum first — ADR 0068 §4.6, one AGENTS.md bullet.
5. **The dependency backlog is burned down where the fix is provable**, file-owned, with the four
   SHAPE2 files in a second wave after TRIM1 lands. A disable that is intentional keeps its `-- reason`.
6. **One colour-tag list.** Canonical in `src/model/projectColorTags.ts`, every copy imports it or a
   test asserts equality where an import would cross a layer.
7. **The TSP2 mask defect gets its product repair**, with a test that reads the mask pixels back.
8. **The series-intent flake gets a verifier**, following `docs/agents/verify-baseline.md`.
9. **The vendored bundle gets provenance**: a build script or a documented origin plus a digest pin.

## Lanes (wave 1 in parallel through the Workflow; each audited before merge)

Every lane: its own worktree cut from the base; commits per item with explicit `git add`; `npm run
verify:quick` per commit; the focused suites it names; one Playwright file at most on its own band;
never a full suite; report in the preamble's format. Ownership is strict; a needed change elsewhere is
`CROSS-LANE`.

- **CI** — `.github/workflows/ci.yml`, `supabase/tests/*.sql`. Proof: `NODE_OPTIONS=--max-old-space-size=2048
  npm run typecheck` reproduces the OOM locally, the chosen setting passes; the pgTAP change is derived
  from the storage image's own migration source and proven by root's CI dispatch on the branch.
- **BUNDLE** — `vite.config.ts`, `scripts/check-bundle-budget.ts` (comment/justification only unless a
  reduction lands), lazy-import sites it evicts (listed). Proof: the gate line before/after on Node 24
  (`npx -y -p node@24.20.0 …`), attribution per `docs/agents/bundle-audit.md`.
- **NARROW** — the ten test files in G3 and a new `src/test/sourceText.ts` helper. Proof: two-direction
  receipts (a banned token in code → still red; the same token in a comment → now green).
- **SCAN** — `scripts/list-source-pins.ts` (+ test), new `scripts/measure-closure-ports.ts` (+ test,
  `scripts/README.md` row), ADR 0068 §4.6, one AGENTS.md § Conventions bullet. Proof: the inventory now
  names the SHAPE2 readers it missed (re-run `docs:source-pins` on the four files and compare with the
  probe counts in the SHAPE2 spec); the ports script reproduces SHAPE2's accepted numbers.
- **DEPS-A** — every file with an `exhaustive-deps` disable except the four SHAPE2 files and
  `useDocumentIO.ts`'s callers in CanvasView. Proof: per disable, `FIXED` (dep added, behaviour proven
  unchanged by an existing or new test) / `REF` (the IMP61D ref pattern, commented) / `KEPT` (with its
  reason). Count before/after.
- **SMALL** — G6 (canonical list + six adoptions or equality tests) and G9 (provenance). Proof: a test
  that fails when any copy drifts; `vendor.test.ts` still green; a digest pin with its regeneration
  command.
- **MASK** — G7: `src/lib/automation/agent/layer/**` mask execution, the canvas gateway
  (`src/ui/canvas/hooks/useAgentCanvasGateway.ts`) if the resource path lives there, their tests. Proof:
  a test that adds a mask from a nontrivial selection through the agent path and reads back non-uniform
  mask pixels; undo/redo restore the exact resources; the existing authority tests unedited.
- **FLAKE** — G8: `tests/e2e/*series*.spec.ts` and `tests/e2e/helpers/**` if the mechanism is
  test-side. Proof: seeded repeated runs on band 5700 through `playwright.agent.config.ts`, three-way
  attribution per the playbook; a fix only for a test-side mechanism, otherwise a mechanism report.

### Wave 2 (after TRIM1 wave 2 and FIX1 wave 1 merge)

- **DEPS-B** — the `exhaustive-deps` disables in `CanvasView.tsx`, `useCanvasInteraction.ts`,
  `AgentRunWorkspace.tsx`, `useDocumentIO.ts`.

## Root

Push each lane branch that CI must prove and dispatch CI on it; merge serially; the PLAN item for G10;
PLAN rows; CHANGELOG lines the lanes owe; the landing gate; push.

## Integration record (root, 2026-09-16)

**Base** `9fe658e5` (the TRIM1 wave-1 merge plus this spec). **Wave 1** ran as one Workflow of eight
Opus lanes in manual worktrees, each followed by an Opus auditor with a structured verdict: eight
accepts (six with notes), zero rejects, zero ownership violations beyond one authorized cross-lane
edit. Merged serially with typecheck and cached lint after each — CI, BUNDLE, NARROW, SCAN, DEPSA
clean; SMALL with one hand-resolved conflict in `librarySummaries.ts` (its colour-tag copy left while
trim lane L5 was rewriting the comment that described it — the import won); MASK squash-merged at
`748be708` because a duplicated agent process had split the repair into two commits one second apart
(root's own fault: answering the lane's ruling request by message while it was still running forked
it; recorded as `[[workflow-lane-sendmessage-fork]]` and in the lanes' briefs as "return with
`needs-ruling` instead"). FLAKE shipped no code by design.

What each lane found, against the spec's ground truth:

- **CI** — the OOM reproduced at 2048 and 2560 MB and passed at 2816; the step got 4096. The pgTAP
  bypass is the storage project's own `storage.allow_delete_query` GUC (`0055-prevent-direct-deletes.sql`),
  `set local`-scoped around the one delete; proven locally on an ephemeral PostgreSQL 15 with the
  trigger reconstructed. G1's third item was false: the census already fails open without a platform
  baseline and already uploads its report. Root pushed `fix1/CI` and dispatched CI on it
  (run 35139293215).
- **BUNDLE** — attribution on Node 24: non-Agent 346.23 / 351, install 1110.54 / 1126, Agent 629.71 /
  642. No reduction provable (no duplicate dependency; nothing dev-only ships; terser passes and ecma
  targets within churn; splitting relocates). Wrote the reprice justification; the owner took it
  (`7f7c8964`: 351 → 356 kB, argument on the constant, superseded arguments to `docs/plan/18` § 4).
- **NARROW** — the ten named assertions were fifteen sites in nine files; `src/test/sourceText.ts`
  `codeOnly()` ported from the UI-contract blanking (the scripts import crossed a layer); sixteen
  two-direction receipts. The look boundary's two positive `toEqual` lists still read raw text.
- **SCAN** — the inventory now resolves loop and array-callback frames, one-hop reader helpers,
  `readdir` roots and computed anchors: CanvasView 33 → 48 (probe 47), editorStore 1 → 15,
  useCanvasInteraction and AgentRunWorkspace to the probe's counts. `measure-closure-ports.ts`
  reproduces SHAPE2's accepted numbers. ADR 0068 §4 rule 6 (the satellite rule), one AGENTS.md bullet,
  one moving-files.md sentence.
- **DEPSA** — 26 directives in 16 files, not the ~30 the spec estimated: 4 dead directives removed
  (proven unused with `--report-unused-disable-directives` on the base), 1 REF, 2 FIXED, 19 KEPT with
  their mechanism stated; the last reason-less directive in the repo is in AgentRunWorkspace, handed
  to DEPS-B.
- **SMALL** — six copies became `src/model/projectColorTags.ts` (five imports; `projectSync` keeps a
  migration-shaped copy under an equality test). G9 was false: the bundle's own banner, `deno.json`'s
  `bundle:agent-provider-turn` task, ADR 0029 and `docs/HOSTED_DEPLOYMENT.md` all name its origin —
  what was missing was the digest pin, now `scripts/check-vendor-bundle-digest.ts` (Deno's
  `--allow-read` kept it out of `vendor.test.ts`).
- **MASK** — the repair reads back left 32 / right 0 on an 8×8 left-half selection; undo frees the
  plane, redo restores the same bytes; three receipts. The benchmark harness had been executing
  layer-mask tasks in a mode the native editor refuses — it now seeds a bridge, the scoreboard
  constant unchanged.
- **FLAKE** — HUNT1's case is `canvas-reply-project-rollout.agent-run.browser.spec.ts`, not the three
  "series" specs the spec named. Reproduced 8 times in 60 runs; attributed to the product: the
  mount-time companion route probe writes the single shared `statusCode` 600–850 ms after
  `result-kept`, and `keptCanaryWitnessV1` is derived from it, so `rolloutGateOpen` goes idle. Its
  probe left ten CPU spinners running for an hour; root killed them.

**Wave 2a (FLAKEFIX)**, cut from `d0e1e6a0`: a regression case red on the base
(`expected 'companion-unavailable' to be 'result-kept'`), one guarded writer inside `checkCompanion`
with a frozen kept-code list read by both the guard and the witness, no dependency array changed,
72 of 72 browser repetitions green under the same CPU load that failed 3 of 12 before. Auditor:
accept with four low notes carried as follow-ups — no test reads the witness for a revoking code;
the guard also holds `source-changed-recapture-required` after a Keep; a manual "Recheck Connection"
after a Keep no longer shows `checking-companion` in the run status; the new module-level mock of
`ApplyRunToProject` covers all 51 cases in that test file.

**The easy-fix hunt** (owner: "for the next 30 minutes use more opus agents to look for easy to fix
stuff, propose to you, then they fix if you agree"): ten read-only finders, one dimension each,
returned 92 proposals with file:line, fix, verify and an absence list; root approved 63 and deferred
29 (22 in files a running lane owned, 6 design or larger refactors, 1 for root); four fixer lanes
with auditors shipped 59 (three deviations recorded, one deferred to DEPS-B). Decisions and the
proposal set: evidence directory `fix1/hunt-decisions.md`, `fix1/hunt-proposals.json`. Merged
serially at `a51cd66f` with FLAKEFIX; 139 files, +1,283 / −999.

**Wave 3** on `a51cd66f`, both audited (accept with notes). **DEPS-B**: CanvasView 17 → 5 directives
(six document-tab compatibility facades that were object literals rebuilt every render now live in one
`useRef` for the mount — the one accepted hook-sequence addition), useDocumentIO 23 → 1 (all 23 shared
one mechanism, the facade ports, so 22 dependency arrays now list them and the last keeps its
directive with the reason), useCanvasInteraction 4 KEPT (one intentional identity key, reasons stated),
AgentRunWorkspace 2 KEPT with the repo's last reason-less directive now carrying its sentence,
editorStore 0; EH3 fixed in a different shape than the finder proposed (the returned-error branch's
premise was false: publishing a null session made the admission effect race — the fix reaches the
error screen through the gate's own state). **LG** is recorded in the TRIM1 spec. Merged at
`29dbc68f`; `comments:check` clean on the merged tree.

**Wave 3b (CI2)**: the capacity step's real cause was older than the key-name change — `supabase
status -o env` prints `NAME="value"` (godotenv `Marshal`), never `export`, so the step's `eval` created
shell variables the npm child never saw; it could not have passed on any CLI version. `set -a … set +a`
around the eval, and the harness accepts the CLI's `PUBLISHABLE_KEY`/`SECRET_KEY` beside the deprecated
`ANON_KEY`/`SERVICE_ROLE_KEY` (six-case test; `docs/HOSTED_DEPLOYMENT.md` lines repointed by root).
**Wave 3c (CI3)**: CI run 35139293215 on `fix1/CI` — the first in weeks past type-check — ran the
corpus for 66 minutes and failed five cases only, all Linux-runner conditions: a census test reading a
platform baseline Linux has not produced yet, one whole-tree contract test at vitest's 30 s default
under coverage, the AI-treatment runner's dev server not binding within 180 s, and the two 3-megapixel
mask qualifications timing out at 180 s on two cores. Lane CI3 (audited, accept): four of the five were test-side — the census refusal now holds on a
platform with no baseline (the run refuses and the file stays absent), the contract walk and the two
3-megapixel qualifications carry ceilings sized from measurements (13.6 s under coverage → 180 s;
14.4 s and 9.2 s → 900 s, the heaviest sibling's), the expected fail-closed throw in
`agentRunCoreContext.test.tsx` is spied like its sibling — and **one was a defect the runner exposed**:
with `CI` set, Vite colourizes its banner even on a pipe, the escape codes split the URL between host
and port, and `scripts/ai-treatment-run.ts`'s readiness match never saw the port it had claimed, so
the wait burned its whole budget. Fixed by stripping styling before the match, with a regression case
on the fake child and an end-to-end receipt (600 s FAIL → 36 of 36 in 10 s under `CI=1`).

**Wave 3d (CI4) and the Linux verdicts**: the first green corpus on Linux (run 35139293215) ended
with vitest's worker RPC timing out (`[vitest-worker]: Timeout calling "onTaskUpdate"`) after every
test had passed — vitest 3.2.7 hard-codes that timeout at 60 s with no knob, and the `default`
reporter's per-task rendering on a two-core runner races the main thread's RPC service. Lane CI4
(audited, accept) pins the reporter selection in `tests/runner/ci-reporters.ts`: `['dot',
'github-actions']` under `CI`, the untouched local default otherwise, with a test per direction.
Root judged the class by re-dispatch: the pre-CI4 tree reproduced the timeout on both its Linux runs
(35139293215, 35155061752; the second at 67 minutes under coverage), and the first tree carrying CI4
(35158990221, at `382c2a87`) passed the unit step — and the next (35164234638, at `e025f7dd`) failed on the same lost ack with all 1,511 files green and the coverage report written in two seconds, so the pin reduced the stall and did not remove it: the 60 s block is on the main thread during the run. Lane CI5 (`scripts/ci-unit-gate.ts`) makes the gate decide from vitest's JSON report and the threshold lines: a lost `onTaskUpdate` ack is accepted only when every file passed and the thresholds held, and is announced; anything else keeps the child's exit. The second re-dispatch also surfaced one Linux-only
flake with 19,027 green: `AgentRunWorkspace.localPlanner.test.tsx` captured a critic-voice node by
one query and its region by a later one, and the CR8 section re-mounts when its two readings settle;
fixed on main at `b1f0a4f2` by reading the voice within the region on one DOM snapshot (the same
assertions; passes alone before and after). Lesson for the class: never `contains()` a node captured
earlier against a container queried later.

## Outcome

**Landed on `main` 2026-09-16.** Gated source `29dbc68f` (every wave through DEPS-B and LG), Node
24.20.0, worktrees retired: `npm run verify` exit 0 (ending in `comments:check`); serial Vitest
**19,021 passed, 32 skipped, 1,503 files**; default Playwright **175 passed**; Agent Run Playwright
**253 passed**, the rollout story included; UI census PASS; bundle entry 207.49 / 340, boot 542.98 /
700, install-precached 1112.46 / 1126, Agent Run on-demand 630.22 / 642, non-Agent on-demand 346.36 /
356 kB gzip — boot +1.68 kB against SHAPE2's landing (the dependency lane's ref facades and the mask
repair's resource path; no fence moved except the owner's reprice). CI2 and CI3 merged after the gate
with their own scoped checks (they touch CI, a Supabase harness and test files, not `src/`); the first
green CI run on `main` is the proof this round was for, and its census report is what produces the
Linux baseline.

What the round changed for a user: an agent's selection mask has real pixels; a kept result keeps its
rollout gate; custom brush tips load and Library thumbnails downsize in the built app; a damaged
project manifest and a failed project write are named instead of swallowed; five controls have
accessible names and two more meet the contrast floor; Photoshop font names cannot break the CSS the
editor hands out. What it changed for the next contributor: CI reports type errors instead of dying;
the reader inventory and the ports script measure what SHAPE2 had to measure by hand; ADR 0068 §4.6
says where a new feature in the seven big files lands; the negative bans stop firing on comments;
every kept `exhaustive-deps` disable says why.

**Not newly qualified.** Native VoiceOver, Safari, physical touch, OS-level zoom, live providers, the
hosted control plane against a real Supabase project. CI on `main` reaches its browser steps on Linux only when the lost-ack stall does not fire (run 35158990221 passed the unit step; 35164234638 did not, with every file green) — CI5 closes that. Carried forward: the Linux census baseline; the
four low notes on the flake fix; the section-map reader-line check; `[::1]` in the capacity harness's
local-host list; the 29 deferred hunt proposals; the two 3-megapixel qualifications CI3 sized at 900 s for the
runner (a real perf tier for qualification-grade tests would be the honest home).
