# IMP31R merge plan — how `imp31r-reland` lands on main without losing anything

Status: ✅ **executed 2026-08-31** — retained as the merge-protocol record, not a live runbook.
The repair round ran, was re-audited, and IMP31R merged (PLAN.md § "IMP31R"). Sections 2–3 read as
future tense because they were written before the merge; they describe what was done.
Owner of this plan: Claude (orchestrator). Implementer of repairs: Codex lane.

## 1. What is being merged, and what is already known-good

Branch `imp31r-reland`, branched from main at `80e136f3`. Round 1 (8 commits, `eb2720ca..b374ec37`)
delivered four things, three of which are **orchestrator-verified sound and must not be
re-litigated by later rounds**:

- **Admission + publication guard modules** — mutation-audited: perms, expiry, exact-keys,
  repo-containment, and the 3-guard symlink layer each go red when neutralised. (One gap stays
  open by design here and is deferred to IMP31RC: the unlinked-file property has no test.)
- **The 12-image screenshot atlas** — blob-hash-proven fresh: every JPEG differs from both stale
  2026-08-12 branches AND from main. Captured 2026-08-31 from the current UI.
- **The dated evidence archive** — 18 files byte-identical to `codex/live-gemini-manual`
  (blob-hash-proven), landing as explicitly dated 2026-08-12 history.

The fourth deliverable — the **manual truth pass** — failed audit (39 confirmed defects:
1 blocker, 16 major, 22 minor) and is what the IMP31R-b repair round is fixing. The findings
live only at the session scratchpad (`imp31r-findings.md`); the repair round must ADD a summary
of the audit outcome (39 defects, severity split) to the branch's PLAN.md IMP31R entry (~11015),
which currently carries only the lane's own self-report.

## 2. Merge gate — ALL of these before any merge

1. **Repair round complete**: receipt shows `produced_work=yes`, clean tree, new commits only
   (no amend/rebase of `eb2720ca..b374ec37`).
2. **Re-audit passes.** Protocol, run by the orchestrator, not the lane:
   a. **All 39 findings re-checked by their own evidence commands** — each finding in
      `imp31r-findings.md` carries a reproducible command; re-run it and require the fixed
      outcome. Mechanical, scriptable, no judgment.
   b. **Fresh adversarial sampling** of chapters the repair round touched — a NEW audit pass
      (different agents, same refute-then-confirm shape) over at least `filters.md`,
      `agent-run.md`, `accessibility.md`, plus 3 chapters chosen by largest diff. Round 2 fixing
      the known 39 while introducing new errors is the expected failure mode; sampling catches it.
   c. **Self-contradiction scan**: for every behavioural topic that appears twice in one chapter
      (selection semantics, consent scoping, counts), the two statements must agree.
   d. **No overclaim scan** on evidence/atlas docs: no landed document may describe a stronger
      check than the landed tooling performs (findings [2][17][18][21][22][33]–[37] class — numbering per imp31r-findings.md).
3. **Gates green in the lane worktree**: lint 0 errors / 33-warning baseline · typecheck · build
   with unchanged bundle-gate numbers (docs lane — entry 298.15/340, boot 522.67/524,
   precache 1120.14/1122, agent 331.42/355, non-agent 214.87/220 — the lane's own recorded sweep) · `docs:check` ·
   `docs:screenshots` · full `vitest run`.
4. **Flake discipline**: the suite currently carries a pre-existing intermittent failure
   (1-in-3 full runs, not attributable to this lane — zero `src/**` in its diff). A single red
   full-suite run does NOT block the merge **if and only if** an immediate re-run is green AND
   the failing test's file is untouched by the branch. Record the failing test's identity in
   PLAN.md this time; hunting it is a separate task for the `verifier` agent, not this lane.

## 3. Merge mechanics

1. Confirm main still at `80e136f3` (`git log --oneline -1 main`). Nothing else may land on main
   between the gate and the merge — this session's shared-tree rule applies (no concurrent
   writers; check `git status` in the primary checkout is clean first).
2. **Fast-forward only**: `git merge --ff-only imp31r-reland` from the primary checkout. The
   gate-swept tree is exactly what ships (IMP61 rule). If main has moved: STOP, re-audit the
   drift (whose commit? does it touch lane-owned files?), rebase the lane in its own worktree,
   re-run gates there, then FF. Never resolve a merge on main directly.
3. Post-merge on main: re-run `npm run docs:check` and `npx vitest run` once as a paranoia pass
   (symlinked-node_modules worktree ≠ primary checkout; cheap insurance against environment
   drift), then update the PLAN.md IMP31R entry status to ✅.
4. Retire the lane: `git worktree remove ~/.gimpshop-worktrees/imp31r-reland` (branch ref stays,
   per the owner's standing keep-refs preference), archive the receipts dir into
   `~/.gimpshop-worktrees/imp31r-receipts/` (already outside the repo).

## 4. If the repair round fails re-audit

Do NOT iterate a third blind round. Escalation ladder:
1. Round 3 is **scoped per-file**: only chapters with confirmed defects, one chapter per
   handoff, each with its findings inlined — small, verifiable units.
2. If a chapter fails twice, Claude rewrites that chapter directly (docs are within the
   orchestrator's competence; the implementer agreement covers code, and the owner's standing
   priority is a truthful manual over process purity — record the deviation in PLAN.md).
3. The sound deliverables (guards/atlas/evidence) must not be held hostage: if the manual pass
   stalls past round 3, split the branch — cherry-pick the guard/atlas/evidence commits onto a
   clean branch, merge that, and leave the manual chapters as an explicit ⚠ PLAN.md debt.

## 5. What must NOT happen

- No merge while any confirmed finding is open or unverified.
- No `--no-ff` merge that hides which tree was gate-swept.
- No amending/rebasing round-1 commits (the audit trail references their hashes).
- No deletion of `codex/live-gemini-manual` until after the merge is verified on main — it is
  the sole byte-identity source for the 18-file evidence archive. `codex/manual-screenshots`
  holds no evidence files; keep it through the merge only as one of the two stale-2026-08-12
  comparison baselines for the atlas-freshness proof, retirable afterwards.
