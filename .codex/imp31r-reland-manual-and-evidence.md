# IMP31R — re-land the lost IMP31 lane: manual truth pass, screenshot atlas, live-Gemini hardening

## 1. Context — why this lane exists

IMP31 finished on 2026-08-12 on two branches — `codex/manual-screenshots` (manual rewrite +
screenshot atlas) and `codex/live-gemini-manual` (its strict descendant, adding live-Gemini
evaluation hardening and a reviewed evidence ledger) — and **was never merged**. `PLAN.md` jumps
from IMP30 to IMP32 with no entry; no drop decision exists anywhere. The loss was found on
2026-08-31 by a full-fleet triage of `git branch --no-merged main` (blob-level audit + adversarial
verification), which confirmed: none of the lane's added files exist anywhere in main's history,
no renamed equivalents exist (`docsScreenshotManualHomes`, `common-workflows`,
`agent-run-live-admission` — zero hits on main), and main's docs/manual has evolved independently
for 19 days since.

**Consequence:** the 2026-08-12 branch content cannot be merged or copied blind. Docs must be
re-verified against the current product; screenshots must be re-captured from the current UI.
Only the historical evidence artifacts land as-is, because they record an evaluation that
actually happened on that date.

## 2. Source material (read-only)

Read branch content with `git show codex/live-gemini-manual:<path>` (it contains everything in
`codex/manual-screenshots` plus the Gemini work). **Never check out, merge, rebase, or
cherry-pick either branch.** They are 19 days stale; wholesale application would delete newer
main work (the same class of error cost a consent-surface regression in the AX13 recovery —
see PLAN.md "AX13 recovery" entry).

Key branch paths:
- `.codex/imp31-detail-refinement.md` — the original spec; its second section
  ("Manual truth and workflow pass", ~559 lines) describes the verification method chapter by
  chapter. Main's copy of this file lacks that section.
- `docs/manual/*` — rewritten chapters + new `common-workflows.md` + README chapter map.
- `docs/screenshots/*` — expanded atlas (~13 canonical captures), rewritten README capture
  contract; `scripts/docs-screenshot-manifest.ts` (`docsScreenshotManualHomes`).
- `scripts/agent-run-live-admission.ts` + `.test.ts` — one-use admission tokens.
- `scripts/agent-run-live-browser-eval.ts` — admission wiring, symlink/realpath rejection,
  fail-loud containment (main's copy has none of this).
- `tests/e2e/live-gemini-evidence-publication.ts` + `.test.ts`.
- `tests/e2e/docs-screenshots.spec.ts` (branch: 515 lines; main: 91), `playwright.docs.config.ts`,
  `tests/e2e/helpers.ts`, `scripts/check-docs.ts` (expanded enforcement).
- `docs/evidence/agent-run-live-gemini-ledger.md` +
  `docs/evidence/live-gemini/2026-08-12-evaluation/` (capture.json + reviewed JPEGs).
- `docs/agents/agent-run-live-gemini-evaluation.md`, `docs/agents/e2e-discipline.md` deltas.

## 3. Deliverables

**A. Live-Gemini admission hardening (code, adapted to current main).** Port
`agent-run-live-admission.ts` + test; integrate one-use admission tokens, symlink/realpath
rejection, and fail-loud containment into the current `scripts/agent-run-live-browser-eval.ts`.
Port `live-gemini-evidence-publication.ts` + test, adapted to current e2e helpers and project
names. **No live provider calls anywhere in this lane** — everything must verify offline.

**B. Evidence ledger (historical, as-is).** Land `docs/evidence/agent-run-live-gemini-ledger.md`
and the `docs/evidence/live-gemini/2026-08-12-evaluation/` tree byte-for-byte from the branch.
It records a reviewed evaluation performed on 2026-08-12 against that day's build — the ledger
and its README must say so explicitly (add a dated provenance note if the branch copy lacks
one). Land `docs/agents/agent-run-live-gemini-evaluation.md` adapted to the script as it lands
in (A). These are docs-tree artifacts; the app bundle and PWA precache are untouched — assert
this in your deviation record by showing the bundle gate output unchanged.

**C. Manual truth pass (re-verified, not copied).** For each chapter the branch rewrote, and for
the new `docs/manual/common-workflows.md`: take the branch text as the *draft*, then verify every
behavioral claim against the **current** product (source code is authority; run the app where
needed). The product has since gained AX1–AX33 (agent briefs, ghost runs, review inbox, standing
project briefs, local reference descriptions, segment-scoped consent…) — claims touching Agent
Run, Project Hub, or Jobs are the likeliest to have drifted. Update the manual README chapter
map. Record per-chapter in the deviation log: kept / corrected / dropped, with the reason.

**D. Screenshot atlas re-captured.** Port `scripts/docs-screenshot-manifest.ts`, the
`docs-screenshots.spec.ts` expansion, `playwright.docs.config.ts` and `check-docs.ts` changes —
adapted to current main. Then **re-capture every atlas screenshot from the current UI** via
`npm run docs:screenshots`. Do not copy a single JPEG from the branch into `docs/screenshots/`
(the branch UI is 19 days stale). The atlas README's capture contract must match what the spec
actually enforces.

**E. Records.** Add a `PLAN.md` entry: "IMP31R" — stating the original lane's loss, what was
re-landed vs re-done, and the gate sweep. Append your DEVIATION records to this spec file. No
CHANGELOG entry (docs/scripts only — per the CHANGELOG's own policy line). Bring the "Manual
truth and workflow pass" section of `.codex/imp31-detail-refinement.md` over from the branch,
marked as the historical method record.

## 4. File ownership (binding)

You may create/edit ONLY:
- `docs/manual/**`, `docs/screenshots/**`, `docs/evidence/**`
- `docs/agents/agent-run-live-gemini-evaluation.md`, `docs/agents/e2e-discipline.md`
- `docs/AUTOMATION.md`, `docs/ARCHITECTURE.md`, `docs/CAPABILITY_MATRIX.md`, `README.md` —
  only sections that reference the manual, atlas, or live evaluation
- `scripts/agent-run-live-admission.ts`, `scripts/agent-run-live-admission.test.ts`,
  `scripts/agent-run-live-browser-eval.ts`, `scripts/docs-screenshot-manifest.ts`,
  `scripts/check-docs.ts`
- `tests/e2e/docs-screenshots.spec.ts`, `tests/e2e/live-gemini-evidence-publication.ts`,
  `tests/e2e/live-gemini-evidence-publication.test.ts`, `tests/e2e/helpers.ts`,
  `playwright.docs.config.ts`
- `PLAN.md`, `.codex/imp31r-reland-manual-and-evidence.md`, `.codex/imp31-detail-refinement.md`

**Everything else is out of bounds — in particular all of `src/**`.** This is a docs+scripts
lane; if you believe a `src/` change is required, STOP and record why in the deviation log
instead of making it.

## 5. Acceptance

1. `npm run lint` — 0 errors (warnings stay at the existing exhaustive-deps backlog; never
   delete an `eslint-disable`).
2. `npm run typecheck` and `npm run build` — clean; bundle gate numbers unchanged (docs lane).
3. `npm run docs:check` — green, now also enforcing the expanded atlas/manifest.
4. `npm run docs:screenshots` — captures succeed against the current UI; committed JPEGs are
   from this run, none from the branch.
5. `npx vitest run scripts/agent-run-live-admission.test.ts
   tests/e2e/live-gemini-evidence-publication.test.ts` — green; admission tests must fail if the
   one-use/symlink/containment guards are individually removed (they will be mutation-audited).
6. Full `npx vitest run` — no regressions.
7. Every behavioral claim in the landed manual text is true of current main.
8. Work committed in logical commits on branch `imp31r-reland`; deviation records appended here.
