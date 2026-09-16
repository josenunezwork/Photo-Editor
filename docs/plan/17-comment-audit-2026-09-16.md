# Comment audit — judgement (2026-09-16)

Read-only audit of comment density and quality across the non-test tree at `2522b130`: six Opus readers (one per directory bucket, taxonomy A–G) and one Opus judge. Root planned it under `.codex/trim1-20260916-comment-conventions.md`; the six reader reports stayed in the session evidence directory. Every number carries its source: **[bN]** = reader report, **[J]** = the judge's own count or read.

Inputs: the six reader reports, `metrics.tsv`, and my own spot-reads of the tree. Every number
below carries its source: **[bN]** = reader report, **[J]** = my own count or read.

---

## 1. Verdict on the hypothesis

**Corrected baseline.** Excluding the vendored esbuild bundle
(`supabase/functions/agent-provider-turn/vendor/hosted_agent_turn_core.mjs`, 21,206 lines), the
non-test tree is **1,546 files, 467,633 lines, 63,875 comment lines = 13.66 % of lines, 17.32 per
100 code lines, 2,544 round/lane/ADR-tagged** [J, from `metrics.tsv`]. Root's pre-reader figures
(13.1 % / 16.5 per 100) included the vendored bundle and therefore *understate* density slightly.
The six bucket totals reconcile to the file exactly: 13,445 + 11,944 + 9,305 + 10,425 + 14,312 +
4,444 = 63,875 [J].

**Removable, reconciled across the six reports.**

| | Readers as written | My reconciliation | Why |
| --- | ---: | ---: | --- |
| HIGH (A, D, E, B-with-a-cited-home) | 1,486 | **≈ 1,400** | b3's 330 includes ~160 lines of "header opening paragraph" rewriting, which is judgement, not deletion — ~100 moved to MEDIUM [b3 §4]; b1's F2 cluster is *larger* than reported (below), +10 |
| MEDIUM (C and F rewrites) | 4,900 | **≈ 4,400** | b3's 1,420 and b1's 700 are extrapolations from a per-header target and a read sample, not per-block reads; haircut 25 % and 20 % respectively [b3 §4, b1 totals] |
| **Total** | **6,386** | **≈ 5,800** | |

Of the ≈ 5,800, **≈ 600 is relocation, not removal** — b6 F4/F5 move ~446 lines of fence-reprice
history into a new `docs/plan/17-*.md` and parts of b3 §2 move receipts into `docs/agents/`. Those
lines leave `src/` and `scripts/` but stay in the repository [b6 F4, F5; b3 §2].

**As a share:** 5,800 / 63,875 = **9.1 % of comment lines**; 5,800 / 467,633 = **1.24 % of all
lines**. HIGH alone is 2.2 % of comment lines and **0.30 % of the tree** [J].

**What the six mechanical class-A scans found.** Every bucket ran one. `src/ui/automation`: 2 hits
in 298 files [b1]. `src/lib/automation/agent`: 3 in 267, all of them `// CR7_MUTATION_GUARD_*`
markers a perl script greps — class G [b2]. `src/lib/automation` rest: 12 candidates, 8 legitimate
[b3]. `src/ui` non-automation: **0** at a 60 % overlap threshold, 33 at 45 % and every one adds a
unit, a call or an invariant [b4]. `src/**` core: 4, all `// top-left`-style corner labels on
coordinate tuples [b5]. `scripts`/`supabase`: 10 candidates, **0 real** [b6]. Across 1,546 files,
real "the comment restates the code" is **about six lines** — 0.009 % of comment lines.
Class D rot is also near-empty where it was looked for mechanically: 0 of 590 backtick-cited
symbols and 0 of ~180 cited paths dangle in b5; 0 of 668 in b1.

**Where the mass actually is.** 19,227 comment lines (30.1 %) sit in runs of ≥ 8 consecutive
comment lines; 11,510 (18.0 %) in runs ≥ 12; 6,437 (10.1 %) in runs ≥ 20 [J]. That is the fat, and
it is **module headers and rationale essays**, not redundancy. It concentrates in two places:
`src/lib/automation/studio/**` — 65 files, 12,863 code, **4,469 comment lines = 34.7 per 100, 48 %
of its bucket's comments on 21 % of its code** [J, confirming b3 §0] — and
`scripts/check-bundle-budget.ts`, **1,377 comment lines against 1,206 code (114 per 100)**, the
worst ratio in the repository [J/b6]. Next worst by ratio: `scripts/sw-build.ts` 186/173,
`src/lib/automation/guards.ts` 42/12 (350 per 100), `studio/lab/labTextMetrics.ts` 182/156.

> **Is the codebase oversized by comments? No.** Every comment finding six readers could produce,
> taken at its most aggressive and including ~600 lines that only move to `docs/`, is 1.24 % of the
> tree; the class the hypothesis names — comments that restate the code — is six lines in 1,546
> files.
>
> **Are comments poorly worded? Partly, and in three specific ways, not in general.** The tree runs
> on eleven house terms `docs/GLOSSARY.md` does not define, carrying **2,102 comment lines** [J];
> **2,544 comment lines** name a round or lane rather than a module or an ADR [J]; and the pointer
> layer has rotted in both directions — **1,821 distinct `file:line` citations** from `.codex`,
> `docs/adr` and `docs/plan` into source, **122 of whose 612 target paths no longer exist**, and
> nothing gates any of them [J].

---

## 2. The defect classes that are real, ranked by lines × confidence

### C1 — Measurement narrative kept beside the rule it produced · ≈ 1,900 lines · MEDIUM

**Mechanism:** the house standard rewards receipts, so a lane that measured something writes the
measurement where it measured — and the receipt outlives the decision. Verified examples:
`scripts/check-bundle-budget.ts:181–312` (five superseded BOOT arguments above a sixth) [b6 F4];
`src/lib/shell/agentWorkspaceLayout.ts:41–50` — *"Measured in Chromium at 1440 px wide on
2026-09-07: 540 px of viewport height fits with…"* [J verified]; `studio/lab/labTextMetrics.ts:1–31`
[b3 §3.1]; `AskWorkspaceFrame.tsx:4–34` (a viewport table plus `775 = 109 + 248 + 221 + 96 + 101`)
[b1 F7]; `overlay/transientCanvasMarkPainters.ts:273–308` (a 2026-09-05 Chromium session) [b4 §6].
**Fix shape:** keep the constant and the rule in the source; the table moves to the spec that
commissioned it or the e2e file that re-measures it, which the comment usually already names.

### C2 — Module headers grown past their job · ≈ 1,400 lines · MEDIUM

**Mechanism:** a header has no stated ceiling, and each lane that touches a module adds its
paragraph. 34 headers ≥ 30 lines carry 1,393 lines in `agent/` alone [b2]; ~69 headers averaging 24
lines carry 1,651 in `lib/automation` rest [b3]. Verified: `src/lib/automation/guards.ts:3–27` — 42
comment lines guarding **12 lines of code**, narrating "23 private copies", "six different
semantics", "`Object.create(null)` appears 214 times", "the boot budget had 0.78 kB of headroom" [J
verified]; `provider/agentBrowserProviderTurn.ts:1–41` (six paragraphs restating ADR 0046) [b3 §3.3];
`run/agentRunHistoryStore.ts:21–71` [b2 F1]. **Fix shape:** a header standard — what the module is,
the one contract a reader cannot infer, the fail direction, and a pointer. Target ~24 lines.

### C3 — One contract restated across siblings · ≈ 700 lines · HIGH

**Mechanism:** a lane writing module N+1 copies the precedent's header instead of pointing at it,
and often writes the restatement *in front of* a pointer that is already there
(`chunk-policy.ts:294–301` says "Same reasoning as the DT0 and AX3 reservations above" and then
restates them [b6 F10]). Verified: `AgentRunWorkspace.tsx` — `// …Refunds are run-scoped,` at
**2714, 3199, 4809, 6576, 9057, 9124, 9682, 12139** (8 sites), `// ADR 0024 amendment: the run
record is cleared, so its remainder is too.` at **7 sites**, `// IMP15 lane F: run identity
cleared…` at **6**, `// ADR 0034: preset resolutions are part of the run record too.` at **5** [J
verified — b1 F2 counted 6/6/5/5, undercount]; `scripts/check-bundle-budget.ts:900–907` is
**byte-identical** to `:976–983` (`diff` empty) [J verified]; `agentExecutionPolicy.ts:1608–1610`
is byte-identical to `:1617–1619` on the adjacent sibling function [J verified]. **Fix shape:**
state it once on the declaration (a JSDoc on `resetRepairState`, on `setStage`), delete the call-site
copies.

### C4 — "What it used to be" openers and round/lane chronicle · ≈ 450 removable · HIGH

**Mechanism:** the round is the unit of work, so it becomes the unit of writing; git, PLAN.md and
`.codex/` already hold it. 66 sites in `src/**` core open a JSDoc with the defect that motivated the
code [b5 F10]; 54 lines of it in `src/ui` non-automation [b4 §0]. Verified:
`src/model/Layer.ts:1354–1360` — *"Before IMP56 this lookup was written out by hand 186 times…59 of
them inside `editorStore.ts` alone…IMP55 measured a 13-way split of `recipes.ts` at +2.06 kB gzip…
the boot budget had 0.78 kB of headroom"*, all four numbers already in
`.codex/imp56-convention-becomes-enforcement.md:161–162` and
`docs/plan/09-*.md:898–900` [J verified]; `MenuBar.tsx:2004–2024` ("This used to be
`openAutomationPanel(true)`, which meant clicking Agent Run silently rewrote the whole app") [b4 §4];
`toolStatus.ts:1001–1008` ("the shipped screenshot reads `Mem 52 MBayer:`") [b5 F4]. Note the
**counter-rule**: the bare tag is often only a prefix on load-bearing text, and two tags are *test
anchors* (§4) — a blanket sweep goes red.

### C5 — Superseded reprice arguments kept in place · ≈ 446 lines · OWNER DECISION

**Mechanism:** `scripts/check-bundle-budget.ts:369` states the policy that generates it — *"a fence
carries every reprice it has had."* Four budget constants now carry 4, 4, 6 and 5 stacked arguments;
`ON_DEMAND_JS_GZIP_BUDGET_BYTES` alone carries six (300→355→430→487→637→642) [b6 F5]. `AGENTS.md:626`
requires written justification for *a* change, singular and present tense. **Fix shape:** keep the
current argument plus one lineage line; the rest to `docs/plan/17-bundle-fence-history.md`, indexed
like 01–16. **This is not a lane's edit** — it changes a stated policy and needs the owner.

### C6 — Stale `file:line` citations and orphaned JSDoc · ≈ 120 lines · HIGH (highest correctness value)

**Mechanism:** nothing gates a line number in either direction, and a JSDoc block drifts upward when
a declaration is inserted beneath it. Verified orphans (found by scanning for `*/` immediately
followed by `/**`): `src/lib/library/libraryDb.ts:1052–1098` — two stacked blocks attaching to
`type LibraryVersionActionsModule` at `:1099`, while the function they describe is
`pushProjectDocumentVersionIfCapacityV1` at `:1113`, and only the second block is surfaced by
tooling [J verified]; `src/lib/automation/recipe/editorCommands.ts:254–263` describing
`EDITOR_COMMAND_PARAMETERS_V1` at `:280` [J verified];
`src/lib/automation/provider/geminiNodeTransport.ts:122–125` — a thought-privacy block sitting above
`resolveGeminiApiKey`, about which it is **false**; it describes `class GeminiReplayVault` at `:49`,
which has no doc at all [J verified]; `src/ui/canvas/CanvasView.tsx:2686–2697` (CR3 block;
`registerCanvasEdgeOverlay` at `:2725` undocumented) [J verified]; `AppShell.tsx:212–217` and
`:226–231` [b4 §3.1]. Verified stale citations: `AppShell.tsx:1875–1877` cites
`useCanvasInteraction.ts:4529` for an `event.defaultPrevented` honour — `:4529` is a
`[data-canvas-guide-id]` hit-test — and `:4720` for the Move-tool nudge, which is the text-tool
branch [J verified]; `CanvasView.tsx:1698` says *"(see `CullModeLazy`)"*, a symbol that exists
nowhere in the tree except that comment [J verified]. **Fix shape:** move the block to its
declaration; cite by symbol or quoted phrase, never by line.

### C7 — Undefined house vocabulary · 0 removable lines · the largest comprehension tax

**Mechanism:** the glossary is a subsystem artifact (automation records, editor/shell terms,
directory homonyms); the mechanical vocabulary the code is *written in* was never added.
`docs/GLOSSARY.md` defines Witness, Checkpoint, Ghost plan, Trust dial, Local planner, Proposal,
Consent, Approval, Receipt, Exact preview, Canary, Companion, Look [J verified, 76 lines]. It does
not define, with repo-wide non-test comment-line counts [J]:

| fence | mint | seat | seam | lease | audition | peek | speculative | plane | carrier | quarantine |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 504 | 383 | 276 | 247 | 246 | 128 | 108 | 84 | 55 | 47 | 24 |

**2,102 comment lines over eleven terms.** (b1's larger figures — seat 366, peek 285 — are
occurrences including code, bucket-local.) **Fix shape: eleven glossary rows, not two thousand
rewrites.** Every reader reached this conclusion independently [b1 F10, b2 F12, b3 §2, b4 §7, b5].

---

## 3. The house comment standard (paste-ready under an AGENTS.md "Comment conventions" heading)

Each positive and negative is quoted verbatim from the tree at `2522b130` and verified by me.

**1. Say what a reader cannot infer: the mechanism, and the wrong edit it prevents.**
✅ `src/ui/canvas/hooks/useCanvasInteraction.ts:6031` — `// BUBBLE PHASE IS LOAD-BEARING — do not add
`true` or `{ capture: true }`.` …*"every slider in the app would start moving the active layer — with
no type error, no failing test and no console warning"*.
❌ `src/lib/automation/studio/lab/labBlindReview.ts:110–111` — *"A panel that discusses converges, and
a converged panel of five is a panel of one."* → *"Reviewers do not confer: a panel that discusses
converges, and five converged scores carry the information of one."*

**2. Present tense, present code. Never narrate the defect the code already fixes.**
✅ `src/lib/automation/project/jobs/database.ts:130–134` — *"A durable wall-clock deadline can appear
arbitrarily far in the future when the system clock moves backward. Do not immediately fence the
recorded owner… A dead owner can then block origin-wide claims for at most this additional
interval."*
❌ `src/ui/automation/agentRun/workspace/GoalComposer.tsx:214–216` — *"…so this verdict **has been
rendering as an ordinary grey box**."* → *"An opacity modifier on a bare `var(--token)` colour emits
no CSS (`check-ui-contract` rule 5). The refusal rides the left border and the icon."*

**3. Name the module, the ADR or the doc — never the lane, the round or a date.**
✅ `src/ui/canvas/CanvasView.tsx:868–869` — *"Mirrored locally (the canonical `isProjectArchiveFile`
lives in `project/projectArchive.ts`)…"*
❌ `src/model/Layer.ts:1354–1357` — *"Before IMP56 this lookup was written out by hand 186 times…
IMP55 measured a 13-way split of `recipes.ts` at **+2.06 kB gzip**…"* → *"Lives in `Layer.ts` rather
than a new module because a module boundary costs install-time bytes the boot budget does not have;
see `.codex/imp56-convention-becomes-enforcement.md` § 'no module created'."*

**4. Cite by symbol or by quoted phrase, never by line number.**
✅ `src/lib/shell/healReadout.ts:14–16` — *"`healReadout.test.ts` imports both sides and asserts they
are equal, so the copy cannot drift."*
❌ `src/ui/layout/AppShell.tsx:1875–1877` — *"…which the canvas's window-level keydown honours
(`event.defaultPrevented`, useCanvasInteraction.ts:4529)… so they fell through to the Move-tool
nudge at :4720"* → *"…honours (the `event.defaultPrevented` guards in `useCanvasInteraction`'s
global-key hook)… so they fell through to the Move-tool nudge."*

**5. State a contract once, at its declaration. A sibling gets one sentence and a pointer — and
never a restatement in front of a pointer that is already there.**
✅ `scripts/check-bundle-budget.ts:1152` — *"`scripts/sw-build.ts` does the filtering; this gate
proves it stayed done."*
❌ `src/lib/automation/agent/agentExecutionPolicy.ts:1617–1619`, byte-identical to `:1608–1610` nine
lines above on the adjacent sibling — *"Inspection is never spatial authority: a selection is a
bounded read scope only, and no goal language can turn it into a treatment."* → delete the second
copy; the two functions are adjacent and the first states it.

**6. A house term is either a row in `docs/GLOSSARY.md` or spelled out on first use in the file.**
✅ `src/lib/shell/healReadout.ts:1` — *"Heal's two painted limits, mirrored for the pure readout
modules."*
❌ `src/ui/canvas/CanvasView.tsx:6010` — *"The offer half's two ports, refused at the seam."* → *"The
Guard's two offer-side callbacks. Both refuse: staging a candidate needs cr1's one canvas slot, and
the Guard holds no owner token for it."*

**7. Open work lives in PLAN.md. A comment states what is true now, and what fails if it stops being
true.**
✅ `supabase/functions/agent-provider-turn/logic.ts:9–15` — *"Until that migration is applied, the RPC
is absent and every turn fails closed with 503 — the function can never dispatch unmetered provider
calls."*
❌ `scripts/check-bundle-budget.ts:280–293` — *"OUTSTANDING DEBT against this reprice… **No user can
reach any of it.** Its only consumer, AX15b…is deferred"* — paid on 2026-08-30
(`docs/plan/10-agent-experience-ax.md:801`) → *"The +0.77 kB of AX15a persistence this reprice paid
for became reachable when AX15b shipped (docs/plan/10-agent-experience-ax.md § AX15b, 2026-08-30)."*

---

## 4. Load-bearing traps a trim lane must be handed

Two rules govern the whole table: **match by phrase, never by line**, and **a rewriter can go red by
ADDING a word** — six modules carry negative regexes over their *whole source, comments included*.

> **2026-09-16, after FIX1 lane NARROW:** the negative bans in the `agentEditCritic`, `agentPlanScorecard`,
> `agentCriticCalibrationV1`, `agentPlanEdit`, `agentTrustGraduation`, `agentBriefScopeDraft`, the review
> surfaces' `swipe`, the `AgentRunHeaderControls` colour-class, and the eager-shell half of the
> `agentLookBoundary` rows now read `codeOnly(source)` (`src/test/sourceText.ts`): comments are exempt,
> code is still banned. The two positive `toEqual` lists in `agentLookBoundary.contract.test.ts` (:64–65,
> :107/:120) still read raw text — `agentLookEntry` and `look/AgentLookController` in a comment there
> still fail them; `agentLook`, `AgentLook` and `AgentLookController` are free.

| File(s) | Pin | What it pins | Rule |
| --- | --- | --- | --- |
| `src/ui/automation/AgentOutputWorkspace.tsx:108` | `src/ui/automation/shared/qr1ExhaustiveDeps.behavior.test.ts:43` | the literal `// A new route is a new human-review boundary.` as a `sourceRegion` startMarker [J verified] | byte-exact; rewording throws `Missing start marker` |
| `src/ui/canvas/CanvasView.tsx:2214` | `transientResourcePlaneWiring.contract.test.ts:30` — `source.indexOf('CR1 — ends the active speculative frame')` [J verified] | the **round tag itself** | a blanket "strip `CR1 —`" sweep goes red |
| `CanvasView.tsx:2248`, `:6346`, `:6491` | `transientResourcePlaneWiring.contract.test.ts:103`, `transientDocumentPreviewWiring.contract.test.ts:247`, `CanvasView.agentLook.test.tsx`, `agentDocumentGeometry.gateway.test.ts:18` [b4 §2.1] | four comment phrases | phrase-exact |
| `AppShell.tsx`, `MenuBar.tsx`, `CanvasView.tsx` (**whole source**) | `agentLookBoundary.contract.test.ts:109–112` — `eagerSource.includes('agentLook') === false`, same for `'AgentLook'` [J verified] | the *absence* of a string | never write `agentLook` in a comment in these three files |
| `agent/agentEditCritic.ts` (whole source) | `agentEditCritic.test.ts:472,480` — bans `Math.random|Date.now|new Date|fetch(|localStorage|…` and case-insensitively `keepReviewedResult|…|dispatch` [J verified] | absence | the word **`dispatch`** may never appear, in any case |
| `agent/plan/agentPlanScorecard.ts` (whole source) | `agentPlanScorecard.test.ts:239` — `not.toMatch(/price\|token\|quota\|usd/iu)` [J verified] | absence | "the opaque **token**" in a comment turns it red |
| `agent/review/agentCriticCalibrationV1.ts` | `agentCriticCalibrationV1.test.ts:54` (`localStorage|…|location|URLSearchParams|fetch(`); the test's own `:19–25` documents the trap [b2 G] | absence | the header is hand-worded around the ban — **do not "improve" it** |
| `agent/plan/agentPlanEdit.ts`; `agent/trust/agentTrustGraduation.ts`; `agent/brief/agentBriefScopeDraft.ts` | `agentPlanEdit.test.ts:246–248`; `agentTrustGraduation.test.ts:671–678`; `agentBriefScopeDraft.test.ts:166–169` [b2 G] | absence of named APIs | adding a word |
| `agentRun/workspace/**` review surfaces | `touchConsentInvariant.test.ts:370,630` — `not.toMatch(/swipe/iu)` [b1 G4] | absence | a comment explaining why a swipe is refused fails it |
| `agentRun/AgentRunWorkspace.tsx` region mounts | `AgentRunWorkspace.regions.test.ts:37–41` counts `<AgentRunRegion` occurrences, exactly 1 per mount [b1 G4] | occurrence count | a JSX-shaped mention in a comment double-counts |
| `agentRun/run/AgentRunHeaderControls.tsx` | `AgentRunHeaderControls.test.tsx:78` — `not.toMatch(/text-(?:accent\|danger\|…)/u)` [b1 G4] | absence | naming a colour class in a comment goes red |
| `local/agentReviewedRegionAdjustmentCapability.ts:243`, `layer/agentReviewedSelectionMaskExecution.ts:224`, `local/agentCircleItNounPreflight.ts:118` | `.codex/cr7-circle-it.md:900–916` perl scripts match `(// MARKER\n\s*)if (`; `.codex/cc2-regions-and-preservation.md:60` cites by file:line [b2 G] | `// CR7_MUTATION_GUARD_*` markers | byte-exact **including the newline and indentation that follow** |
| `agent/trust/agentInstantSession.ts:104–112` | its own stated rule [b2 G] | two exact spellings that must not be restated anywhere in the file, comments included | never paraphrase the rule into a second copy |
| **25 files ≥ 1,500 lines** under `src/` + `scripts/` | `scripts/check-section-maps.ts` [J read in full] | the literal header `// SECTION MAP (ADR 0068 — deliberately large; do not split for size)`, the terminator matched by `/^\s*\/\/ Search for "── N\." to jump\./u`, entry count == banner count, **and entry title == banner title** | never renumber, retitle or drop; the "Readers that parse this file as text:" clause rides on the *gated terminator line* — keep the prefix byte-exact |
| 10 more `src/ui/**` files | `agentRun/workspace/copy.policy.test.ts` anchors on `// ── 1.` [b4 §2.1] | banner text | phrase-exact |
| `scripts/check-bundle-budget.ts` | `MenuBar.commandPaletteBoundary.test.ts:7` — `not.toContain` on **code** strings [b6] | code only | comments are free, but the file must stay > 1,500 lines or the SECTION MAP requirement flips |
| `src/lib/shell/toolStatus.ts:1009–1022` | `toolStatus.test.ts` re-parses the width out of the class; **Tailwind's scanner reads source** [b5 F4] | literal class text inside the comment | the comment text is build input |
| 6 spec-cited comment blocks: `agentBrowserProviderTurn.ts:113`, `:288`; `benchmarkBaselineRow.ts:47`; `designCouncilBoard.ts:110–114`; `tasteMemory.ts:1–24`; `labBlindReview.ts:53`, `:599–606` | `.codex/imp61e-provider-cliffs.md`, `.codex/rh1-consumer-audit/baseline-candidates.txt`, `.codex/north-star-agent-experience.md`, `.codex/ax4-authority-round.md`, `.codex/cr5-the-fan.md`, `.codex/cc8-*`, `.codex/ux3-*` [b3 §5] | comment blocks cited by line | any edit **above** these lines shifts the citation |
| 59 (`src/ui`) + 8 (`lib/automation`) `eslint-disable … -- reason` | CLAUDE.md | the reason after `--` | never delete, even a verbatim duplicate |
| `src/lib/text/text.ts:206–235`; ~15 `src/lib/pixelOps/*` headers | none | a known-defect record with no PLAN item; the **only** record of retinex/NLM/Perona/XDoG/Kuwahara (`GIMP_ALGORITHMS.md` covers none) [b5] | do not cut to hit a number |

**Ungated citations.** `docs/adr`, `.codex` and `docs/plan` contain **1,821 distinct `file:line`
citations** into `src/`, `scripts/`, `tests/`, `supabase/` (2,270 occurrences: `.codex` 2,204,
`docs/adr` 63, `docs/plan` 3), across **612 distinct target files**, of which **122 paths no longer
exist at all** [J]. `scripts/list-source-pins.ts` (`assertSourcePinTargetsExist`) verifies declared
pin *paths* only — **no gate checks a line number** [b2, b6].

**ADR 0068's "policy document" citations have drifted.** `docs/adr/0068-deliberate-largeness.md:113`
calls `src/ui/automation/AgentRunWorkspace.tsx` — **a path that no longer exists**; the file is at
`src/ui/automation/agentRun/AgentRunWorkspace.tsx` — *"a **policy document**: ADRs and lane specs
cite its comment blocks by line as binding written positions (e.g. :5135–5144 blocks auto-revert
authority)"*. At `:5135–5144` today: the `observedDocumentGeneration` / `buildAgentDocumentGraphV1`
block. The auto-revert text (*"deleting a human decision point is new agent authority that needs its
own ADR"*) is at **`:7762–7765`** [J verified]. Likewise `docs/adr/0058-*.md:49` cites
`AgentRunWorkspace.tsx:7108-7110` for *"This is intentionally metadata-only"*; that text is at
**`:11826–11827`** and `:7108–7110` is a `checkpointDiffImage` call [J verified]. **311 distinct
bare-filename `AgentRunWorkspace.tsx:NNN` citations exist** across the three doc roots [J].

---

## 5. Gates that would stop the classes regenerating

**Cheap — one regex each:**

1. **Ban `<file>.ts:<line>` inside a source comment** (allow the bare filename, and `§N.N` when the
   document is named on the same line) — an arm of `scripts/check-docs.ts`. Retires C6's source half;
   3 of the 5 line citations in `src/ui` non-automation had already rotted [b4 §3.2].
2. **Ban `/tmp` and `/private/tmp` paths in source comments** — same script. Three live hits, all
   pointing at a directory that does not exist [J verified].
3. **Orphaned-JSDoc arm**: fail when a `*/` is followed by a `/**` with no declaration between them.
   Found 5 real defects across three buckets in this audit [b3, b4, b5].
4. **Ban a bare round tag as a comment line's entire content** —
   `/^\s*\/\/\s*(IMP|AX|CR|CC|DT|UX|GR|R)\d+[a-z]?( lane [A-Z])?\s*$/`. Catches b1 F4's 12 lines and
   the class; **must not** be widened to strip inline tag prefixes, two of which are test anchors (§4).
5. **`check-ui-contract` rule: present-perfect defect narration** in comments
   (`has been rendering|had been rendering|it used to be|Before IMP\d+`). This is the single gate that
   stops class C4; it would flag the 66 "used to" openers [b5 F10] and the five GoalComposer-class
   sites [b1 F1]. Tuning the allow-list is judgement; the regex is not.
6. **`assertSourcePinTargetsExist` extended to resolve `.codex` → `src`/`scripts` *paths***: 122
   dangling paths today [J]. Cheap.

**Judgement:**

7. **Section-map truth check on the "Readers that parse this file as text:" line** — recompute the
   reader set by scanning for `readFileSync(… <basename>)` and `source('<path>')` and compare against
   the declared list, inside `scripts/check-section-maps.ts`. Already wrong in
   `src/ui/layout/AppShell.tsx:89` (*"Readers that parse this file as text: none."* — two exist, one
   of them the `agentLook` negative regex) [J verified], and it is the exact line a future mover
   consults. Mechanically awkward because the clause rides on the gated terminator line.
8. **AGENTS.md rule, "name the module or the ADR, not the lane"** under a new *Comment conventions*
   heading (§3). Not gateable beyond rule 4 above; it is the standard a reviewer applies.
9. **Eleven `docs/GLOSSARY.md` rows** (fence, mint, seat, seam, lease, audition, peek, speculative,
   plane, carrier, quarantine) plus a `docs:check` arm that fails when a listed term appears in a
   source comment and has no row. The rows are the fix; the arm keeps the list honest.
10. **Do NOT ship a per-directory comment-density ceiling** [proposed by b3 §8]. It rewards deletion
    over explanation and would flag `src/lib/shell/healReadout.ts` (17 comment lines on 7 code — a
    calibration positive) and the `pixelOps` algorithm headers, which are the sole record of their
    algorithms.

---

## 6. The work, bucketed into lanes by file ownership

Six lanes, five workable now. **HARD CONSTRAINT honoured:** every finding in
`src/ui/canvas/CanvasView.tsx`, `src/ui/canvas/hooks/useCanvasInteraction.ts`,
`src/ui/automation/agentRun/AgentRunWorkspace.tsx` and `src/state/editorStore.ts` is in **L6 only**.

| Lane | Owns | Closes | HIGH | MED | Traps from §4 |
| --- | --- | --- | ---: | ---: | --- |
| **L1 `scripts` + core** | `scripts/**`, `supabase/**` (not `vendor/`), and `src/{lib,engine,model,state,theme,tools,automationRuntime}/**` **excluding** `src/lib/automation/**` and `src/state/editorStore.ts` | b6 F1–F21 (check-bundle-budget `:280–293`, `:900–907`≡`:976–983`, `:127/1219/1447`, `:62–95`, `:131–174`; chunk-policy `:269–283`,`:294–324`,`:276–278`; sw-build `:71–130`,`:182–270`; check-ui-contract `:10–61` rules 6/7 missing; ui-census `:5–11`,`:409`); b5 F1–F10 (libraryDb `:1052–1098`, agentWorkspaceLayout `:41–67`, Layer `:1351–1389`, toolStatus `:998–1040`, copyFormat `:1–14`, Compositor `:2070–2079`, gimpshop `:84–101`, blendParityHarness `:1–63`, agentRunDocumentWitness `:9–40`, the 66-site "used to" sweep) | **480** | **1,260** | check-bundle-budget + toolStatus SECTION MAPs; toolStatus `:1009–1022` Tailwind-literal; `text.ts:206–235` and `pixelOps/*` = do not cut; 139 `.codex` pins into check-bundle-budget (already stale) |
| **L2 `lib/automation` ex-agent** | `src/lib/automation/**` **excluding** `agent/` | b3 §1 (editorCommands `:254–263`, geminiNodeTransport `:122–125`, aiTreatmentCompanion `:118–122`, labCouncilSeam `:1–40`, labCorpus `:13–21`, designCouncilCritique `:5–7`); §2 (guards `:3–27`, bridge `:243–281`, benchmarkBaselineRow `:21–48`, recipeValidation/recipeTypes `:1`); §3 (the ~69-header standard, headed by labTextMetrics, labBlindReview, agentBrowserProviderTurn, reflowV2, designCouncilBoard/Reply, labRaster) | **230** | **1,065** | the 6 spec-cited blocks; 3 SECTION MAPs (`jobs/database.ts`, `jobs/coordinator.ts`, `procedure/agentProcedureV3.ts`); 8 `eslint-disable` reasons |
| **L3 `ui` non-automation** | `src/ui/**` **excluding** `automation/`, `canvas/CanvasView.tsx`, `canvas/hooks/useCanvasInteraction.ts` | b4 §3.1 (AppShell `:212–217`, `:226–231`), §3.2 (AppShell `:1873–1881`, ProjectHub `:58–62`, Slider `:38–47`), §3.3 (AppShell `:89`), §4 (MenuBar `:2004–2024`,`:2638–2641`,`:3788–3791`,`:213/611/712/3991`; AppShell `:151–161`,`:636–643`; editor-coach-lazy ×4), §6 (transientCanvasMarkPainters `:188–215`,`:230–249`,`:273–308`; canvasCornerSeats `:1–42`,`:104–140`; useDialogFocusRestore; EditorChromeSkeleton; StatusBar; exportBatchCopy) | **250** | **750** | 9 gated SECTION MAPs + `// ── 1.` anchors in 10 files; **never write `agentLook` in AppShell.tsx or MenuBar.tsx**; 59 `eslint-disable` reasons |
| **L4 `lib/automation/agent`** | `src/lib/automation/agent/**` | b2 F1–F14 (agentRunHistoryStore `:21–71`,`:161–215`,`:296–316`; the three-times history-reader contract; the six store preambles; agentProposalStrengthRelease; agentExecutionPolicy `:1617–1619`; agentLocalPlanner `:34–43`; the three `/private/tmp` cites; agentCommandParityDecisions `:13–18`; the 77 bare `§N.N` refs; the purity boilerplate in eight wordings) | **225** | **470** | **six whole-source negative regexes** (agentEditCritic, agentCriticCalibrationV1, agentPlanScorecard, agentPlanEdit, agentTrustGraduation, agentBriefScopeDraft); 3 CR7 mutation-guard markers; agentExecutionPolicy's 10 banners; 272 `file:line` pins into the bucket |
| **L5 `ui/automation` ex-ARW** | `src/ui/automation/**` **excluding** `agentRun/AgentRunWorkspace.tsx` | b1 F1 (the 8-site Tailwind/contrast cluster, minus its ARW sites), F3 (AgentRunHistoryPanel `:104–118`), F4 (lane tags outside ARW), F5 (reviewedProcedureArrays `:1–44`), F6 (focusHandoff `:84–105`), F7 (AskWorkspaceFrame/AskHeader), F8 (librarySummaries `:22–25`,`:45–50`), F11 | **90** | **490** | `AgentOutputWorkspace.tsx:108` byte-exact marker; 7 SECTION MAPs; `swipe` and colour-class negative regexes |
| **L6 — after SHAPE2 lands** | `CanvasView.tsx`, `useCanvasInteraction.ts`, `AgentRunWorkspace.tsx`, `editorStore.ts` **only** | b1 F2 (the 8/7/6/5-site teardown cluster), F4 (ARW `:570`,`:745`,`:751`), F9 (`:9502–9515`, `:12800–12812`); b4 §3.1 (CanvasView `:2686–2697`), §3.3 (`:1697–1698`, `:432–441`), §4 (`:7553–7590`, `:1244–1262`, `:8594–8605`, `:8540–8547`, `:8805`), §5 (4 interface↔implementation pairs), §6 (7 C blocks), §7 (5 wording fixes) | **105** | **485** | `CanvasView.tsx:2214/:2248/:6346/:6491` anchors; the `agentLook` absence regex; `AgentRunRegion` occurrence count; both SECTION MAPs incl. CanvasView's ADR 0068 §2 addendum at `:425–428`; **311 bare `AgentRunWorkspace.tsx:NNN` citations, already drifted** |

**Ranked by value: L1, L2, L3, L4, L5, L6.**

**Run L1 and L3 first.** L1 owns the single worst file in the repository by ratio
(`check-bundle-budget.ts`, 1,377 comment lines on 1,206 code) *and* every class-D orphan I verified
in core (`libraryDb.ts`, `Layer.ts`, `toolStatus.ts`); it also surfaces the one item that needs an
owner decision before any other lane can act on the same pattern — the fence-history relocation (C5,
~446 lines), so starting it first unblocks the rest. L3 closes five confirmed *wrong* comments,
including `AppShell.tsx:89` — the section-map line a future mover consults before moving code out of
AppShell, wrong today, and the SHAPE2 rounds will consult it. Both lanes carry HIGH-confidence,
individually verified findings rather than extrapolated header targets, so they exercise the §3
standard on safe ground before L2 applies it to ~69 headers at once.

---

## 7. What the readers got wrong or double-counted

1. **b3 §8: "`R107` (`project/jobs/database.ts:1831`) is defined nowhere — not `docs/`, not
   `.codex/`, not `PLAN.md`" is false for `.codex/`.** `.codex/cp-execution-ledger.md:201` defines it
   (*"CP15 R107 (a mid-batch cancel can lose the race with its runner on the shipped artifact)"*),
   `:209` closes it, `:217` assigns the lane [J verified]. The finding survives only in its weaker
   form: R107 is a lane id, resolvable in one ledger and nowhere else.
2. **b1 G3's path is wrong.** The pin is at `src/ui/automation/shared/qr1ExhaustiveDeps.behavior.test.ts:43`,
   not `.../agentRun/shared/...`. The pin itself is real and byte-exact [J verified].
3. **b1 F2 undercounts.** `Refunds are run-scoped` appears at **8** sites, not 6 (add `:9682`,
   `:12139`); `ADR 0024 amendment…` at **7** (add `:12128`); `IMP15 lane F…` at **6** including a
   variant at `:6571`; `ADR 0034: preset resolutions…` at **5** [J verified]. The cluster is ~55
   lines, not 43. Corrected upward in §1.
4. **b1 F1 overstates the gate's carve-out.** `check-ui-contract.test.ts:167–170` is a *generic*
   "skips comment prose, so the defect stays documentable" case with illustrative strings; it does not
   quote the eight comments. Removing them does not shrink any carve-out surface [J verified].
5. **b1 F10's jargon counts are occurrences, not comment lines, and bucket-local.** Repo-wide
   comment-line counts are in §2 C7 [J]; e.g. *seat* is 276 comment lines repo-wide, not 366.
6. **b3 §0's studio table is slightly off.** 65 non-test files / 12,863 code / 4,469 comment =
   **34.7 per 100 and 48.0 % of the bucket's comments** [J], against b3's 41 / 11,750 / 4,363 / 37.1 /
   47 %. Direction and conclusion unchanged.
7. **Relocation counted as removal.** b6's "~750 (16 %)" and parts of b3 §4 include lines that move to
   `docs/plan/` or `docs/agents/` rather than disappearing (~600 repo-wide). Reconciled in §1.
8. **No reader flagged that ADR 0068's *path*, not only its line, has drifted:**
   `src/ui/automation/AgentRunWorkspace.tsx` does not exist [J verified].
9. **No double counting found between buckets.** The six bucket comment totals sum exactly to 63,875,
   the buckets partition the tree by directory, and the only cross-bucket pair (b4's
   `EditorChromeSkeleton.tsx` ↔ `AppShell.test.tsx` 52 × 38 story) is counted on one side only [J].

---

## 8. Follow-ups that are not comment problems

- `R107` resolves only in `.codex/cp-execution-ledger.md` — like every lane id used as a
  cross-reference; none is in `docs/GLOSSARY.md`.
- `PROJECT_COLOR_TAGS` is duplicated in `src/ui/automation/shared/librarySummaries.ts` with nothing
  keeping the two lists in step.
- `src/lib/text/text.ts:206–235` is a bug ticket living in a JSDoc, with no PLAN item behind it.
- `src/ui/layout/AppShell.tsx:89`'s section-map "Readers that parse this file as text: **none**" is
  false and ungated — two readers exist, one of them a negative whole-source regex.
- Three source comments cite `/private/tmp/cp-claude-evidence/...`, which does not exist; the durable
  receipts are at `experiments/cp10/receipts/`.
- `registerCanvasEdgeOverlay` (`CanvasView.tsx:2725`) and `isolateAgentWorkspaceModalBackground`
  (`AppShell.tsx:246`) are undocumented because their JSDoc drifted upward.
- 122 of 612 source paths cited by `.codex`/`docs/adr`/`docs/plan` no longer exist.
- `docs/GLOSSARY.md` has no row for eleven terms carrying 2,102 comment lines.
- `scripts/check-bundle-budget.ts:369` states a compounding policy ("a fence carries every reprice it
  has had") with no ceiling; the fence-history home is an owner decision.
- `CanvasActionsContext.tsx:265`/`:282` use the `// ── … ──` banner form in a 729-line file the
  section-map gate does not check, so it reads as gated and is not.
- `+2.06 kB gzip` appears in four places and the copy-sweep census in three; a `docs/` measurements
  table that source cites would end the class.
- `comment-metrics.py` counts the vendored esbuild bundle; exclude vendored bundles before the next
  measurement.
