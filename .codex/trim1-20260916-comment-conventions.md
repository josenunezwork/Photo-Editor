# TRIM1 — comments that are wrong, duplicated or chronicled leave; a standard and six gates stop them coming back

**Status:** planned 2026-09-16 (Fable decided and planned from the six-reader audit and its judge; Opus lanes
implement). **Base:** `26e76785` (the SHAPE2 landing, gated). **Owner instruction:** "have some opus agents
… looking for code blocks with too many comments — I'd think our codebase is oversized by the amount of
overly verbose or poorly worded/explained comments" → after the audit: "make best decision for me on
comments and push the lanes work."

## The decision, and the evidence it rests on

The audit (six read-only Opus readers over every non-test file with ≥ 100 comment lines or a run of ≥ 20,
one judge; full record in [`docs/plan/17-comment-audit-2026-09-16.md`](../docs/plan/17-comment-audit-2026-09-16.md))
found that the tree is **not** oversized by comments: 63,875 comment lines are 13.7 % of 467,633
(vendored bundle excluded); everything six readers could propose is ≈ 5,800 lines, 1.24 % of the tree,
and comments that restate the code are about six lines in 1,546 files. What it found instead is
specific: five comments that are **wrong** today (JSDoc drifted onto the wrong symbol, citations to
lines that now hold other code, a section-map reader line that says "none" where two exist), one
contract restated at up to eight sites, superseded budget arguments stacked six deep, 2,544 lines of
round-and-lane chronicle, 2,102 lines on eleven house terms the glossary never defined, and 1,821
`file:line` citations from docs into source that nothing checks.

So the round is run **for correctness and for regeneration, not for size**:

1. Every HIGH-confidence finding lands: wrong comments fixed, orphaned JSDoc moved to its declaration,
   duplicated contracts stated once, dead paths and chronicle removed where the fact already lives in
   git, PLAN.md or a `.codex` spec (cite where, in the commit message).
2. Judgement rewrites are limited to the two classes with a defined form: **module headers** over 30
   lines go to the four-part header (what the module is; the one contract a reader cannot infer; the
   fail direction; one pointer — about 24 lines), and **measurement tables** move to the spec or e2e
   file the comment already names. A lane never rewrites to hit a number; when in doubt it keeps.
3. **Fence history** (`scripts/check-bundle-budget.ts`, four constants carrying 4–6 stacked reprice
   arguments under the stated policy "a fence carries every reprice it has had") moves to
   `docs/plan/18-bundle-fence-history.md`; each constant keeps its current argument plus one lineage
   line naming that archive. AGENTS.md asks for *a* written justification, singular.
4. The **standard** (seven rules, below) goes into `AGENTS.md` under "Comment conventions", the
   **eleven glossary rows** go into `docs/GLOSSARY.md`, and **six cheap gates** ship last, on the
   fully merged tree, with two-way per-file backlogs in the `check-ui-contract` rule-13 shape.
5. No comment-density ceiling. It would reward deletion over explanation and flag the best-commented
   files in the tree (`healReadout.ts`, the `pixelOps` algorithm headers).

## Read first

`AGENTS.md` §Session hygiene, §Copy conventions (the shape the new section follows);
`docs/plan/17-comment-audit-2026-09-16.md` (the judge: §2 classes, §3 standard with verified pairs,
**§4 traps — binding**, §5 gates, §6 lanes, §7 corrections); your reader report(s) under the evidence
directory; `docs/agents/moving-files.md` §1–§2 (source-text readers, and the probe/inventory union).

## The standard (verbatim for AGENTS.md; root pastes it at closeout)

1. Say what a reader cannot infer: the mechanism, and the wrong edit it prevents.
2. Present tense, present code. Never narrate the defect the code already fixes.
3. Name the module, the ADR or the doc — never the lane, the round or a date.
4. Cite by symbol or by quoted phrase, never by line number.
5. State a contract once, at its declaration. A sibling gets one sentence and a pointer — and never a
   restatement in front of a pointer that is already there.
6. A house term is either a row in `docs/GLOSSARY.md` or spelled out on first use in the file.
7. Open work lives in PLAN.md. A comment states what is true now, and what fails if it stops being true.

## Rules for every trim lane

- **Comment-only edits.** The only code change a lane may make is moving a JSDoc block to the
  declaration it describes, or deleting a comment line. No renames, no "while I'm here" fixes.
  History labels, copy, class strings and test IDs are never inside a comment edit's blast radius —
  if they are, stop.
- **Traps are looked up before every file is opened.** The judge's §4 table, the file's readers from
  `npm run docs:source-pins -- <file>`, and a grep of `src/**/*.test.*`, `tests/**`, `scripts/**/*.test.*`
  for the file's basename. A comment phrase a test anchors on is byte-exact. A file with a
  whole-source negative regex (`agentEditCritic`, `agentCriticCalibrationV1`, `agentPlanScorecard`,
  `agentPlanEdit`, `agentTrustGraduation`, `agentBriefScopeDraft`, the eager shell's `agentLook` ban,
  the review surfaces' `swipe` ban) is edited with that test open, and the test is run after.
- **Section maps are gated** (`scripts/check-section-maps.ts`: header, terminator, entry count, entry
  titles). Never renumber, retitle or drop a banner; the "Readers that parse this file as text" clause
  is edited only to become true.
- **Never delete rationale that lives nowhere else.** A B/C deletion names the doc, spec or plan
  section that holds the fact, in the commit message. `eslint-disable … -- reason` lines are never
  deleted. `src/lib/pixelOps/*` algorithm headers and `src/lib/text/text.ts:206–235` stay.
- **Never widen a rewrite into a sweep.** "Strip the CR tag" would delete two test anchors; the
  bare-tag rule (gate 4) is the only mechanical form.
- **Verification per commit:** `npm run verify:quick`; every reader `docs:source-pins` names for each
  edited file; the trap tests for that file; `npm run docs:check` when a section map or a doc changed;
  `npm run build` once at the end (bundle unchanged — comments are not bytes; quote the line).
  `toolStatus.ts:1009–1022` is the one file where Tailwind reads class literals inside a comment —
  build proves it.
- **Report:** per finding `FIXED` / `KEPT (why)` / `MOVED (to where)`; lines removed at HIGH and at
  MEDIUM, counted with the audit's `comment-metrics.py` before and after; the readers and trap tests
  run with their last line; dated DEVIATION blockquotes where the judge or a reader was wrong.

## Lanes

### Wave 1 (parallel, two worktrees cut from the base)

- **L1 — scripts and core.** Owns `scripts/**` (not `check-section-maps.ts` itself), `supabase/**`
  (not `vendor/`), `src/{lib,engine,model,state,theme,tools,automationRuntime}/**` excluding
  `src/lib/automation/**` and `src/state/editorStore.ts`; writes `docs/plan/18-bundle-fence-history.md`
  (root indexes it). Closes judge §6 L1 (reader b6 F1–F21, reader b5 F1–F10, the 66-site "used to"
  sweep). HIGH ≈ 480, MEDIUM ≈ 1,260.
- **L3 — editor UI.** Owns `src/ui/**` excluding `src/ui/automation/**`, `src/ui/canvas/CanvasView.tsx`
  and `src/ui/canvas/hooks/useCanvasInteraction.ts`. Closes judge §6 L3 (reader b4 §3–§6): the five
  confirmed-wrong comments first. HIGH ≈ 250, MEDIUM ≈ 750.

### Wave 2 (parallel, four worktrees cut from the wave-1 merge)

- **L2 — automation library, rest.** `src/lib/automation/**` excluding `agent/`. Judge §6 L2 (reader
  b3 §1–§3, the ~69 headers). HIGH ≈ 230, MEDIUM ≈ 1,065. Six spec-cited blocks stay at their lines.
- **L4 — agent library.** `src/lib/automation/agent/**`. Judge §6 L4 (reader b2 F1–F14). HIGH ≈ 225,
  MEDIUM ≈ 470. Six whole-source negative regexes; three CR7 mutation-guard markers byte-exact.
- **L5 — automation UI.** `src/ui/automation/**` excluding `agentRun/AgentRunWorkspace.tsx`. Judge §6
  L5 (reader b1 F1, F3–F8, F11). HIGH ≈ 90, MEDIUM ≈ 490.
- **L6 — the four SHAPE2 files.** `CanvasView.tsx`, `useCanvasInteraction.ts`, `AgentRunWorkspace.tsx`,
  `editorStore.ts` only, on the landed tree. Judge §6 L6 (reader b1 F2, F4, F9; reader b4 §3–§7 for
  CanvasView). HIGH ≈ 105, MEDIUM ≈ 485. Four comment-phrase anchors; the `AgentRunRegion` occurrence
  count; both section maps.

### Wave 3 (serial, one worktree cut from the wave-2 merge)

- **LG — the gates.** New `scripts/check-comment-conventions.ts` + `npm run comments:check`
  (`scripts/README.md` row; appended to `verify`'s chain and one CI step, additive only), with a
  two-way per-file backlog per rule in the rule-13 shape and a mutation receipt per rule:
  (1) `file.ts:NNN` inside a source comment; (2) `/tmp` and `/private/tmp` paths; (3) orphaned JSDoc
  (`*/` followed by `/**` with no declaration between); (4) a bare round tag as a comment line's whole
  content; (5) present-perfect defect narration (`has been rendering|had been|it used to be|Before
  (IMP|CR|AX|UX)\d+`); (6) a glossary term used in a source comment without a row (reads
  `docs/GLOSSARY.md`). Plus, in `scripts/check-docs.ts`: (7) citations from `.codex`, `docs/adr`,
  `docs/plan` into `src|scripts|tests|supabase` resolve to existing paths (122 dangle today; a
  backlog list, ratcheted). Attempt (8), a truth check on each section map's reader line in
  `check-section-maps.ts`; if the terminator-line coupling makes it awkward, record why and stop.
  Run against the fully merged tree; the backlog maps hold what the trim left.

## Root (closeout)

Glossary rows for fence, mint, seat, seam, lease, audition, peek, speculative, plane, carrier,
quarantine (a fourth table, "Mechanical vocabulary", same five columns); `AGENTS.md` §Comment
conventions (the seven rules); PLAN.md archive rows for 17 and 18 and the round entry; CHANGELOG (one
line: the standard and the gate); the audit's evidence copied into `docs/plan/17-*`; the landing gate;
push.

## Verification (root, merged frozen tree, Node 24.20.0, worktrees retired)

`npm run verify` (now including `comments:check`), `npx vitest run --no-file-parallelism`,
`npm run test:e2e`, `npm run test:e2e:agent-run`, `npm run ui:census`, the bundle gate (unchanged
bytes), and `comment-metrics.py` before/after for the round's own number — reported, never targeted.

## Integration record (root, 2026-09-16)

**Wave 1** (L1 scripts + core, L3 editor UI) cut from `89a773d4`, merged at `83df63a6` (typecheck and
cached lint green after each); root's PLAN row for `docs/plan/18` and the FIX1 plan landed at
`9fe658e5`, the base for everything after. **Wave 2** (L2, L4, L5, L6) cut from `9fe658e5`, merged
serially at `669c3afa`, zero conflicts, every diff proven comment-only (L2 by compiling all 37 files
with `esbuild --legal-comments=none` and comparing bytes to the base; the others by a diff filter
root re-ran at merge time). Wave 3 (LG, the gates) follows once FIX1 and the easy-fix lanes are in,
on the merged tree.

What the six lanes removed, measured by the audit's own counter and never targeted:

| Lane | Bucket | Comment lines | Of which relocated | Wrong comments fixed |
| --- | --- | ---: | ---: | ---: |
| L1 | scripts + core | −781 | 586 → `docs/plan/18-bundle-fence-history.md` | 6 (incl. two stale fence numbers, a paid debt note, the UI-contract header missing rules 6 and 7, a `blendParityHarness` header whose three numbers were superseded) |
| L3 | editor UI | −26 | 0 | 5 (two drifted JSDoc, three stale citations, AppShell's section-map reader line) + 1 found (`useDialogFocusRestore`) |
| L2 | automation library, rest | −279 | 0 | 6 (two orphaned JSDoc, one deleted, a stale premise, two duplicates) |
| L4 | agent library | −101 | 0 | 3 dead `/private/tmp` cites, 35 bare `§N.N` references named |
| L5 | automation UI | −92 | 25 → `tests/e2e/cp-ui.editor-canary.spec.ts` | the history-panel pointer to the wrong module, seven present-perfect defect reports |
| L6 | the four SHAPE2 files | −104 | 0 | the drifted CR3 JSDoc, `CullModeLazy`, three concatenated paragraphs; the 8/7/7/6/6/3 duplicated invariants stated once |
| **Total** | | **−1,383** | 611 | |

Against the judge's ≈ 5,800 this is a quarter, and honestly so: the measurement rule kept every
reading whose comment named no spec or e2e file (L3, L5, L6 all reported this), the glossary rows
landing in wave 1 turned ~350 of the "jargon" lines into class G, and the header standard was applied
by reading each block rather than to a per-header target (L2: 18 headers over 30 lines → 11, with
every fail-closed rule kept). Zero non-comment lines changed across the round; every reader and trap
test passed unedited; no `eslint-disable`, banner or test anchor moved.

Root-owned follow-through landed with this record: six `.codex` citations repointed to the lines
L2's trims moved (`imp61e-provider-cliffs`, `ax4-authority-round`, `north-star-agent-experience`,
`cc8-experience-and-release-evidence`, `ux3-20260913-editor-chrome`, `rh1-consumer-audit/baseline-candidates`);
three PLAN.md open-work items recorded from comments the lanes could not close (the text-wrap parity
divergence, the `kept-typing` focus handoff, the lab council seam cassettes).

Lane DEVIATIONs accepted as written in the lanes' reports (evidence directory). The ones that
change the audit's ground truth: `comment-metrics.py`'s skip regex contained `/dist` and therefore
hid `studio/candidates/distinctness.ts` and `v2/distinctnessV2.ts` (376 comment lines) from every
census number in `docs/plan/17` (L2); reader b2's F4 overstated `agentRunComparison.ts` and its F6
fourth "definition" is a consumer-side statement (L4); reader b1's two class-A hits are wrong-edit
guards, and `PROJECT_COLOR_TAGS` has three copies, not two — FIX1 found six across the tree (L5);
the `/* ── end CR7 Cut 2 ── */` terminator is the only thing that makes its banner's "one
contiguous region" claim checkable and was restored (L6). Three lanes each saw one load-sensitive
unit test fail once under a parallel `test:fast` and pass alone (`MenuBar.test.tsx:646`,
`AgentRunWorkspace.localPlanner` clipping reading, `AgentRunWorkspace.test.tsx` elapsed meter) — none
in a file the lane changed; the landing gate runs the corpus serially.

**Wave 3 (LG)**, cut from the fully merged `a51cd66f` and audited (accept with notes):
`scripts/check-comment-conventions.ts` + `npm run comments:check`, six rules over comment text only
(a one-pass scanner keeping comment characters and dropping code and strings — the inverse of the
UI-contract blanking), each with a per-file two-way backlog and a mutation receipt; residue measured on
the merged tree: rule 1 (`file.ts:NNN` in a comment) 23 sites in 19 files, rule 2 (`/tmp` paths) 0,
rule 3 (stacked `/**` blocks) 19 in 16, rule 4 (bare round tag) 2 in 1, rule 5 (present-perfect
narration) 2 in 2, rule 6 (a Mechanical-vocabulary term without its row) 0. Two exemptions stated in
the source: any line carrying `eslint-disable`/`enable` (a gate may never demand editing a reason),
and the checker's own file. Rule 7 lives in `scripts/check-docs.ts`: 2,326 citations across 441
documents resolve to paths; 250 dangling occurrences in 71 documents backlogged (123 distinct missing
paths — the judge's 122 plus one `docs/plan/17` itself wrote). Wiring additive: the alias, ` && npm run
comments:check` appended to `verify`'s chain, one CI step after `ui:contract:check`, two README rows.

Two DEVIATIONs accepted. Rule 3 ships as strict adjacency (a closed `/**` whose very next line opens
another), not the blank-line-tolerant form the judge proposed — that form fired on sixteen ordinary
module headers followed by their first documented declaration and would teach authors to delete
headers; the strict form finds the judge's own verified orphans. Rule 8 (the section-map reader-line
truth check) is **not shipped**: the recomputation misses loop-bound readers (`source(eager)` in a
`for…of`), three gated files carry a reader whose basename the eager-shell contract forbids naming,
and the 35 existing clauses have no canonical spelling (two are prose) — canonicalising them would have
edited files another lane owned. Recorded, not forced.

## Outcome

**Landed on `main` 2026-09-16** under FIX1's gate (gated source `29dbc68f`, Node 24.20.0): `npm run
verify` exit 0 with `comments:check` clean at its end; serial Vitest **19,021 passed, 32 skipped,
1,503 files**; default Playwright **175**; Agent Run **253**; census PASS; bundle inside every fence.
The round's own number, measured never targeted: **−1,383 comment lines and 0 code lines** across six
lanes, 611 of them relocated rather than deleted; five wrong comments fixed and three more found;
every reader and trap test passed unedited; no `eslint-disable`, banner or test anchor moved.

What stops the classes regenerating, now in the tree: the seven rules in `AGENTS.md` § Comment
conventions with the `codeOnly` clause; eleven `docs/GLOSSARY.md` § Mechanical vocabulary rows (the
audit's largest comprehension tax, 2,102 lines, closed without editing one of them); six mechanical
gates with backlogs that can only fall; the docs citation-path gate. What the round declined: a
density ceiling (it would flag the best-commented files), the rule-8 truth check (unsound as
measured), and the per-header rewrite target (applied by reading, not by formula).

Carried forward: the three PLAN.md open-work items recorded from comments the lanes could not close;
the 250 dangling doc→source citations (a docs lane's sweep, now gated so the number cannot rise);
`agentBrowserProviderTurn.ts`'s spec-cited chronicle opener, which gate 5 will flag and whose citation
owner should retire; the ~120 lane-id cross-references in `studio/**` (rule 3 of the standard, a
mechanical pass once the glossary is the habit); `fuse` and `burndown` still lack glossary rows.
