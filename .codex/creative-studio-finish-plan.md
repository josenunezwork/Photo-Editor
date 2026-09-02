# Creative Studio — finishing plan (DRAFT, 2026-08-17)

Status: **⚠️ partially executed — CS0 and CS3a shipped (see PLAN.md § CS0 / § CS3a-1); CS1, CS2,
CS3b/c, CS5–CS7 and the CS4 question below remain unbuilt.** The milestone table further down still
shows the original plan; trust PLAN.md for what landed.
Companion to `.codex/north-star-creative-studio.md` (description of built work). This file is the
plan for the unbuilt remainder. Each milestone below still gets its own `.codex/<id>-<slug>.md`
spec before implementation, per `CLAUDE.md`. Serial, one milestone at a time.

## Where the program actually stands (verified 2026-08-17)

Built and green on `codex/studio-finish` (unit battery 9,296 pass): Gate 0 contracts + ADRs +
lazy bundle segment; Tracks 1 (intake/brand/references/decisions), 4 (spatial/retouch),
5 (candidate engine) largely complete; Track 2 partial (evidence pack + QA, missing evaluators);
Track 7 partial (5-stage workspace, no delivery matrix); Track 8 partial (evidence ladder, no
blinded review). Track 6's council is deterministic local presets — scaffolding, not a team.
Track 3 (designer substrate) essentially unbuilt beyond layout frames + bounded text.

**Live conflict discovered during recon:** peer session `photo-editor-e6` is actively implementing
publication in `/private/tmp/gimpshop-creative-studio-integration` (~20 dirty files) under a NEW
`docs/adr/0037-creative-studio-local-publication.md` — human-only "Create Editable Document"
action on the canvas actions context, WeakMap-retained prepared state, zero-await mutation tail,
rollback/quarantine, capability-free receipt. Meanwhile `codex/studio-finish` carries the
*other* ADR 0037 (`0037-creative-studio-reviewed-publication.md`) and the integrated-but-inert
activation/authority/witness/storage/preparation chain. Two designs, one ADR number, two branches
diverged 3-vs-2 commits from a common base.

## Milestones

### CS0 — Publication reconciliation (BLOCKING; do first)

The two publication designs must become one before any other Studio work lands.

- Wait for (or coordinate with) `photo-editor-e6` to commit its in-flight work. Do not touch its
  worktree; never `git add -A` anywhere in this repo's worktrees.
- Then reconcile `codex/studio-finish` (3 commits: capability boundary; authority+storage+
  preparation; brief intake) with `codex/creative-studio-integration` (2 commits + the peer's
  publication wiring) into one branch.
- **RESOLVED 2026-08-17 by recon, verified directly.** The peer's **local-publication** design is
  canonical. The hypothesis was right about the winner and wrong about the margin: this is not
  "wired beats unwired", it is "reachable beats **unreachable by construction**".

  `codex/studio-finish`'s publication chain cannot succeed and never could.
  `mintStudioCanvasPostconditionCapabilityV1` (`publicationAuthority.ts:205-208`) is literally
  `void reservation; return null;`. The `postconditions` WeakMap is declared at line 66 and read at
  line 212 and **never written anywhere in the tree**. `publicationAuthority.test.ts` asserts the
  null twice (`:43`, `:51`), pinning the incompleteness in place. So the receipt capability, the
  persistence ledger, and `completeReservedStudioPublicationV1` are unreachable, not merely
  uncalled. The parallel activation chain is logically completable but has **zero** callers and
  **zero** tests, and `studioCandidateMaterializer.ts` — the "Canvas materializer" its ADR
  describes — is a two-line re-export shim. All verified by direct read.

  Two claims in this repo's own history do not survive that check. Commit `5824152` says durable
  rows "carry an HMAC tag"; `studioStorageIntegrity.ts` has **zero importers**, so no row carries
  one. And the north star lists "nothing calls the publication chain" as *the next real step* — the
  peer has since built the caller, so that item is closed by someone else's work, not pending.

  **Disposition:** delete the entire finish publication chain (13 files) rather than port it. Three
  capability-free support modules survive underneath the peer's design — durable storage, storage
  integrity, and brief intake — because they import only contracts/evidence/idb/exactData and never
  the authority lattice. They stay unwired **by design**, and PLAN.md must record them as
  inert-by-design so a later reader does not rediscover them as mystery dead code.

  Rule applied: *the caller is canonical; a chain with no caller is not a design, it is a draft.*
  `preparePublication.ts` is deleted rather than ported — the peer's `STUDIO_PREPARATION_LIMITS_V1`
  has five enforced fields against finish's looser three-field subset. `documentFileHandleRegistry`
  is deleted too: its only importer is a file being deleted, and the peer uses Canvas-owned handle
  maps instead, so keeping it would keep orphan code.

- **Merge is mechanically clean.** `git diff --name-only` gives 20 files for finish and 46 for
  integration against their shared base `bab6445`, and `comm -12` over the sorted lists is **empty**
  — the committed sides are strictly disjoint. `contracts.ts` is the only file in contention, and
  only against the peer's *uncommitted* copy. Its resolution is not textual: take the peer's
  docstring **and** delete finish's two orphan token interfaces in the same commit.
- Resolve the ADR number collision: one design keeps 0037, the other is renumbered or marked
  superseded in its header. Update `north-star-creative-studio.md` to match.
- Decide the coordinator's fate (`codex/studio-candidates`): rework against the chosen
  orchestration or delete the lane. It cannot compile as-is and must not linger unresolved.

Exit: one branch, one ADR 0037, unit battery green, docs:check green.

### CS1 — Land the stack on main

- **Bundle gate: RESOLVED by the peer's `b27d39d`, measured not assumed.** Three throwaway
  worktrees were built and gated (node_modules symlinked, no install), then removed:

  | tree | install-precached (≤1115) | non-Agent on-demand | gate |
  |---|---|---|---|
  | `bab6445` shared baseline | 1115.04 ❌ +0.04 | 340.63 / 320 ❌ +20.63 | RED |
  | `8edb492` studio-finish | 1115.06 ❌ +0.06 | 340.63 / 320 ❌ +20.63 | RED |
  | `b27d39d` integration | **1110.06 ✅** −5.00 | **201.13 / 220 ✅** −139.50 | **GREEN** |

  The important part is *how* it went green: `b27d39d` **tightened** the fences rather than relaxing
  them. `NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES` went 320 → **220** kB and the WASM fences went
  38,500/11,800 → **19,100/5,850** kB, each with a written justification citing the measured
  baseline. That is the honest fix the plan asked for, arrived at independently. No constant was
  touched by this analysis. The LiteRT retune contingency is therefore **not needed**.

- **Browser suite: attributed to `92f6bf2`, repair in flight.** 21 failures reproduced (not 23),
  bisected in 5 steps. `92f6bf2` made `AgentWorkspaceShell` the Agent Run mount, flipping the ledger
  from inline to a portalled, collapsed-by-default drawer; workspace-scoped locators cannot cross a
  portal boundary. Spec bug, not product defect — see the ⚠️ section in `PLAN.md` for the full
  attribution, including the correction that IMP47's 81/0 record was **true when written** and
  `92f6bf2` simply landed five hours later uncovered. Independently attributable, so it does not
  block the merge, but it is being repaired on `codex/cs1-browser-suite-repair` first.
- Run the full battery on the reconciled branch: tsc, Vitest, docs:check, ui:contract:check,
  automation:artifacts:check, agent:parity:check, hosted:check, privacy-dist, production build,
  **both** Chromium browser suites, and the Agent Run e2e project.
- Merge to `main`. PLAN.md: Creative Studio entry stays 🔵 (program continues) with a ✅ sub-entry
  for "V1 local slice landed".

Exit: `main` carries the Studio, all gates green, worktree fleet pruned to live lanes only.

### CS2 — Deliver stage live (vertical slice v0)

- Wire the Deliver stage to the chosen publication path: review → one-use selected intent →
  checked canvas transaction → **new** editable document tab. The permanently-disabled button and
  "Nothing has been sent or changed" copy are replaced by the honest live flow.
- e2e (chromium, real inputs): full walk Brief → References → Directions → Refine → Deliver
  produces a new tab; source tab unchanged; plus the refusal matrix — double activation, stale
  source revision, closed review, forged intent object.
- Receipt surfaced in the UI as a capability-free fact (per the ADR: no persistence this slice).

Exit: a person can actually get a document out of the Studio. This is the first moment the
program does what its name says.

### CS3 — Designer substrate (Track 3; the quality multiplier)

The largest remaining investment. Four serial sub-milestones, each spec-first; later ones can be
re-scoped after earlier ones ship. All non-destructive; no canvas2d.

- **CS3a — Rich text runs.** `TextContent` grows per-run styling (font family/size/weight/style/
  color/tracking per run, not per layer). Model + text renderer + PropertiesPanel editing +
  project-file round-trip + migration for existing one-style documents. This single item removes
  the "one string, one style" ceiling the audit called out.
- **CS3b — Wrapping and autofit.** Real paragraph wrap inside text boxes; min/max autofit with
  honest overflow states (today's `overflow: 'auto-fit'` is a blunt instrument).
- **CS3c — Baseline grid and guides.** Document-level baseline grid + snap; Studio candidates and
  evaluators can then reference real grid facts instead of implied ones.
- **CS3d — Artboards.** Multiple artboards per document. This is a `Document` model change with a
  long blast radius (compositor, export, save format, tabs). Spec must decide artboards-vs-
  documents honestly; if the cost is disproportionate, CS6's delivery matrix falls back to
  per-size re-render and artboards defer to their own program.

Components/constraints (the audit's furthest reach) are explicitly **out of this plan** —
recorded as deferred, not silently dropped.

### CS4 — Real council (Track 6)

Turn the preset council into genuinely independent directions without widening authority.

- N independent provider calls, each producing one direction + candidate spec **in the existing
  bounded grammar**; all validation, compilation, and rendering stay local and zero-authority.
  Provider output that fails the grammar is refused, not repaired.
- Local presets remain as the offline/refusal fallback — the current council becomes the fallback
  tier, not dead code.
- Distinctness is proven, not asserted: a spec-space distance check rejects three-variants-of-one-
  idea, the exact failure mode the audit warned about ("Subtle/Proposed/Strong" is not a council).
- Reuses Agent Run's consent/budget/receipt machinery for the provider calls; cassette-based
  tests; a new ADR for council provider authority (propose-only; no execution, no publication).

### CS5 — Evaluators and the evaluation lab (Tracks 2 + 8)

- Merge or port `codex/studio-evidence` (evidence/{builder,qa,rubric,types} split, evaluation
  corpus, runnable ladder script) once CS0/CS1 remove the concurrent-writer conflict.
- Add the missing evaluators: alignment, rhythm/spacing, safe-area, brand-palette conformance.
  Each is a pure local function over the rendered candidate + spec; wired into the evidence pack.
- Blinded human review: a documented protocol + an export path that produces de-identified
  candidate sheets. Explicitly human-run; the program keeps refusing to claim designer quality
  until this has actually happened with outside professionals.

### CS6 — Delivery matrix (Track 7 completion)

- Poster + two social-size adaptations from one selected direction; per-size re-render through
  the existing candidate engine (or artboards if CS3d shipped); production manifest listing every
  deliverable with digests.
- Acceptance = the plan's original vertical slice: brief in, three genuinely distinct directions,
  one refined, delivered as a poster and two social adaptations, all editable documents.

### CS7 — Gate 0 stragglers (small, schedulable anytime after CS1)

- Remove the 2 expected-failure markers in `tests/e2e/agent-run.live-gemini.spec.ts` by making
  live Plan Mode actually pass, not by deleting the assertions.

## Order and rough weight

| Milestone | Weight | Depends on |
|---|---|---|
| CS0 reconciliation | S–M (mostly judgment) | peer session committing |
| CS1 land on main | M (dominated by browser-suite triage) | CS0 |
| CS2 deliver live | M | CS0/CS1 |
| CS3a text runs | L | CS1 |
| CS3b wrap/autofit | M | CS3a |
| CS3c baseline grid | M | CS3a |
| CS3d artboards | XL (or defer) | CS3c |
| CS4 real council | L | CS1 |
| CS5 evaluators + lab | M | CS1 (evidence lane), CS2 (corpus) |
| CS6 delivery matrix | M–L | CS2, ideally CS3d |
| CS7 live-spec markers | S | CS1 |

CS3a and CS4 are the two highest-leverage items after the slice is live: text runs remove the
biggest visible quality ceiling, and a real council is the difference between a control panel
and the product the plan described.

## Standing constraints (unchanged)

No backend/server/Electron/native deps. No canvas2d compositing. Non-destructive adjustments
only. Authority changes are ADR-first. Bundle budgets are never hand-tuned to green. Specs
before implementation, serial milestones, Claude implements directly. Never `git add -A` in any
worktree of this repo — peers write to the same tree.
