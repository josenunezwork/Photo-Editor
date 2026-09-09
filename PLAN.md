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

- 🔵 **RF1 — reviewed refactor implementation (2026-09-08)** — All accepted bounded implementation and automated qualification gates are complete and published to `main` at `fb400a86`. The publication receipt records 202 commits from `a9aa3359`, a successful push, and matching remote and local `main` heads. Two separate qualifications remain open: Archive-result Cancel current/baseline attribution and Chrome + VoiceOver at 200%. No deployment is asserted. [Program](.codex/rf1-audit-implementation.md).

- ⬜ **Agent selection-mask resources (2026-09-06)** — TSP2 baseline diagnostics found selection-mask metadata without selection-derived pixel resources; repair remains separate from test optimization. [Evidence](.codex/tsp2-test-system-big-reductions.md#separate-product-follow-up).
- ⚪ **The last three open items (2026-09-01)** — LIVE1, the QR2 pilot and IMP62 waves 1, 2, 4a,
  4b and B1 landed; closed here on 2026-09-09. Anything left of IMP62 is tracked only in
  [the IMP62 re-screen](.codex/imp62-improvement-round.md). Entry archived in `docs/plan/12`.
- ⬜ **The UX and agent improvement sweep (2026-08-24)** — a menu, not a schedule. The original
  [sweep is archived](docs/plan/11-ux-agent-sweep-menu.md); draw from the
  [IMP62 re-screen](.codex/imp62-improvement-round.md) (60 still open, 4 verdicts overturned).

---

# Recent rounds (since 2026-09-08, oldest first)

## RF1 — reviewed refactor implementation (2026-09-08) 🔵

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
