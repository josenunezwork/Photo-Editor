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

## 6. DEVIATION records — 2026-08-31 reconstruction

### DEVIATION 1 — the ownership list cannot admit the billed browser path

Deliverable A requires the one-use descriptor to be created by
`scripts/agent-run-live-browser-eval.ts`, consumed by `playwright.agent-live.config.ts`, serialized
as exact-title metadata, and asserted by `tests/e2e/agent-run.live-gemini.spec.ts` before navigation.
The binding ownership list includes only the wrapper; it excludes the config, live scenario, and
`scripts/agent-run-live-browser-eval.test.ts` that prove this integration. Main's current config and
scenario still trust `GIMPSHOP_AGENT_LIVE_BROWSER_EVAL=1`, and the broad package script can still set
that ambient marker.

No ownership expansion was authorized. This lane therefore restored and hardened the admission
primitive and atomic evidence publisher, but deliberately did **not** create an unused descriptor in
the wrapper or describe the live path as protected. The live-evaluation playbook and AUTOMATION
reference now say **do not run live** until those three files are explicitly brought into scope. The
2026-08-12 archive remains dated historical evidence, not current-wiring proof. No provider call was
made. This is the one acceptance item that remains blocked by the spec's own absolute boundary.

### DEVIATION 2 — offline hardening placement and test discovery

Because the live wrapper cannot be completed inside ownership, symlink/realpath containment is
implemented and tested at the owned publisher boundary, not falsely claimed in
`scripts/agent-run-live-browser-eval.ts`. The publisher validates the trusted repository and
evidence root, dated direct-child run path, symlink-free traversal, regular staged files, exact
four-frame sets, cooperative locks, device/inode identity, post-rename bytes, and owned cleanup.

The repository's `vitest.config.ts` collects `scripts/**/*.test.ts` but only one named test beneath
`tests/e2e/`; that config is also outside IMP31R ownership. The admission test therefore imports the
owned publisher test so the acceptance command and full Vitest run execute both suites without
widening global configuration. The focused receipt reports 21 tests from that owned bridge; the
publication test is not independently discoverable by the current global include list.

### DEVIATION 3 — historical evidence is immutable data, not current source

The ledger, run README, evidence manifest, three capture manifests, and twelve JPEGs were
materialized byte-for-byte from `codex/live-gemini-manual` using only `git show
codex/live-gemini-manual:<path>`. `scripts/check-docs.ts` pins the six non-frame artifact digests,
the exact evidence-tree shape, canonical JSON fields, source revision
`7750bd52b595dd39122dab9e180884cda4578072`, the seven evaluator-source attestations recorded by
that historical manifest, and every frame's dimensions, size, and digest.

The old source commit is not required to be an ancestor or even present in a depth-one/offline
checkout. Requiring a live `git show` during `docs:check` would make an immutable evidence archive
depend on ref availability, so the checker validates the retained attestation chain and pinned bytes
instead. Nothing in the archive is presented as a 2026-08-31 provider observation.

### DEVIATION 4 — the canonical atlas contains exactly twelve states

The historical manifest contains twelve canonical filenames, not thirteen; the source spec's
"~13" was approximate. IMP31R retained that exact twelve-state contract. Every JPEG under
`docs/screenshots/` was freshly promoted by the current transactional Playwright run; none was read
or copied from the historical branch. `docs:check` now rejects unknown raster files, missing manual
homes, symlink traversal, bad dimensions, and over-budget images.

Current UI adaptation was required: Export for Web now reports a 474 × 152 sample-layer capture
rather than the historical 476 × 152 state; closing Agent Run now requires the current
**Close & Discard Run** alert-dialog action; and the Agent workspace is widened to 640 CSS px before
the two teaching captures so the exact preview/consent and proposal/decision states remain legible.

### DEVIATION 5 — current product findings outside this lane

Fresh browser capture and source verification exposed product behavior that cannot be repaired under
the absolute `src/**` prohibition:

- The Agent proposal simultaneously says **Proposal Ready for Review** and **Awaiting local result.**
  (`agentConversation.ts`), a contradictory status in an otherwise valid proposal frame.
- History focus restores correctly and is announced to assistive technology, but the 112 px cached
  thumbnail becomes visibly soft when enlarged and there is no sighted "previewing history" overlay.
- Documents imported fresh into Project Detail can be labelled **Legacy snapshot** when fidelity
  metadata is absent.
- The Crop to Selection dialog copy says raster layers and masks are cropped, while the current
  runtime and manual correctly describe a document-bounds/offset operation that preserves stored
  texture data.
- The settings disclosure is still titled **Google Gemini Transfer Details** and contains Google-only
  prose; direct OpenAI BYO-key runs instead rely on the correctly recipient-derived source, arming,
  and preview-consent surfaces. The manual does not claim that the settings disclosure is generalized.

The atlas and manual describe the behavior that can be verified today; they do not represent these
source-owned findings as fixed.

### DEVIATION 6 — per-chapter manual reconciliation

Current main was the base for every chapter. Historical branch prose was a draft only. "Dropped"
below means it was not reintroduced because it duplicated newer text, described a resolved state, or
could not be proved against the current source/runtime.

| Chapter | Kept | Corrected | Dropped |
| --- | --- | --- | --- |
| `README.md` | Current 26-chapter catalog and caveats | Added Common Workflows, five-item reading order, 24-tab and `agentic`/provider privacy boundaries | Historical index ordering and blanket no-upload/provider wording |
| `accessibility.md` | Current focus, keyboard, live-region, motion, and known-gap reference | Clarified the `agentic` BYO-key artifact alongside the dev companion | Historical gaps already resolved or no longer source-provable |
| `adjustments.md` | Current 60-op stack, adjustment-layer, and serialization reference | Parameter dialogs for destructive actions, agentic provider boundary, canonical screenshot | Historical "no parameter panel" and duplicated catalog prose |
| `agent-run.md` | Current Ask/Watch/Decide/Ledger, AX briefs, recovery, consent, and authority model | Direct BYO-key sources, artifact gates, recipient/arming distinctions, and two current screenshots | Stale branch layout, provider-availability, and pre-AX consent assertions |
| `ai-and-automation.md` | Current four-lane workspace and local-region safety boundaries | Agent Run's distinct `agentic` availability cross-reference | Historical surface descriptions superseded by current Project Intent/brief flows |
| `automation-recipes.md` | Current recipe, bridge, project-batch, and Jobs contracts | Scoped the no-provider-key statement to recipes and distinguished Agent Run's `agentic` surface | Global "no browser code accepts a provider key" wording |
| `canvas-and-view.md` | Current zoom, guides, snapping, comparisons, annotations, and persistence reference | None required after source audit | Historical duplicate tours and unverified layout observations |
| `color-management.md` | Current browser conversion, embedded-profile metadata, scopes, and sampler behavior | Removed unimplemented rendering-intent and black-point-compensation settings | Claims of a runtime ICC transform/settings UI that does not exist |
| `common-workflows.md` | Outcome-first shape from the historical draft | Rewritten and reverified for 24 tabs, spot healing, text boxes/runs, partial Review inbox, local planner, `agentic` BYO key, and 474 × 152 export context | Stale recovery, Preferences, and broad inbox/provider steps not needed for the eight current workflows |
| `documents-and-files.md` | Current formats, v2 project archive, 24-tab and memory limits | None required after source audit | Historical eight-tab/v1 assumptions and duplicated format prose |
| `filters.md` | Current 60 effects and 25 photo actions | 21 parameterized action dialogs, per-action selection clipping, and `agentic` availability | "No adjustable parameters" and blanket whole-layer/selection claims |
| `history-and-undo.md` | Current 120-command model, snapshots, scrub behavior, and accounting | Canonical scrub screenshot and `agentic` availability | Historical visual claims not reproduced by the current 112 px preview path |
| `hosted-access.md` | Current sign-in, lease, billing, sign-out, deletion, and Cloud-backup boundaries | None required after source audit | Historical duplicate hosted walkthroughs |
| `layers.md` | Current layer/group/mask/clipping/style reference | Canonical Pro screenshot and `agentic` availability | Historical layout prose superseded by the current split dock |
| `overview.md` | Current first-run and workspace tour | Four Project Hub sections, explicit network routes, `agentic` exception, canonical Essentials screenshot | Three-section Hub and dev-companion-as-only-provider wording |
| `painting.md` | Current paint, fill, Quick Mask, and retouching reference | Reverified the one-click ≤32 px Spot Heal and explicit-source fallback used by Common Workflows | Historical duplicated tool catalog |
| `performance-and-privacy.md` | Current rendering, memory, PWA, recovery, hosted, and local-data contracts | 24 live tabs and distinct companion/hosted/`agentic` provider routes | Blanket browser-never-holds-a-key and dev-companion-only provider claims |
| `preferences-and-shell.md` | Current Preferences, handoff pack, contextual bar, and notifications reference | Canonical current Preferences screenshot | Historical "Done is the only reliable close" tooltip/Escape snapshot |
| `presets-and-looks.md` | Current 24 looks, auto corrections, FX/type presets, and portable snapshots | `agentic` availability clarification | Historical duplicate preset inventory |
| `project-hub.md` | Current Projects/Recents/Start/Review, Project Detail, culling, archive, and Cloud backup | Four-section rail, Review as partial read-only projection, 24 tabs, two canonical screenshots | Three-section/eight-tab and universal-review-queue claims |
| `provenance-inspector.md` | Current read-only 64-stage inspection reference | Canonical pixel-provenance screenshot | Historical duplicate inspection walkthrough |
| `reviewed-procedures.md` | Current V1/V2/V3 limits, bindings, execution, skill library, and recovery | Clarified that procedures stay provider-free even where Interactive Run has other sources | "Every provider transport is dev-server-only" wording |
| `saving-and-export.md` | Current save/project/export formats, queue, and delivery boundaries | Provider-only export-request wording and canonical 474 × 152 screenshot | Dev-companion-as-only-provider export wording |
| `selections.md` | Current mask algebra, tools, Quick Mask, saved selections, and non-spatial authority | `agentic` availability clarification | Historical duplicate selection catalog |
| `shortcuts-and-command-palette.md` | Current palette, shortcut boundaries, and command-center behavior | Published shortcut count 79 → 80, `agentic` distinction, canonical command-center screenshot | Historical row count and duplicate palette prose |
| `text-and-vector.md` | Current text/vector/rasterize paths | Point text versus boxes, wrapping/clip/auto-fit, persisted character runs/paragraph overrides | "One style, no runs, no text box, no wrapping" claims |
| `transform-and-crop.md` | Current metadata transforms, perspective limits, crop/size/flips, and agent authority | `agentic` availability clarification | Historical geometry claims superseded by current quad/crop behavior |

The source audits found no additional substantiated correction in the chapters marked "None
required". That is a bounded result: current source and targeted tests prove contracts; the fresh
atlas proves only its twelve named desktop states, not every responsive, touch, screen-reader, or
cross-browser path.

### DEVIATION 7 — mutation audit and adversarial review receipt

The guard tests were exercised against isolated, temporary clones rather than merely read as source.
Each mutation was applied alone, its named test was required to fail, and the original bytes were
restored before the next mutation:

- Changing descriptor consumption to a positional read made **consumes one exact title once from
  the wrapper-owned descriptor** fail because a second consume returned the title again.
- Removing the lexical outside-root rejection made **rejects an evidence root outside the trusted
  repository** resolve instead of rejecting.
- Removing the strict-child equality rejection made **rejects the repository root itself as an
  evidence root** resolve instead of rejecting.
- Removing the real-directory/symlink traversal checks made **refuses a symlinked evidence root
  before creating a run directory** resolve instead of rejecting.

After restoration, the isolated focused suite passed 21/21 and its working tree matched HEAD. The
final SHA-256 values are
`64ed60926f2d96d6de81974c1c04e7f4acd881e5d46a23bd0b44b54c45ae1634` for the admission primitive and
`aa218258539cd08b9fe89f7e0ef5d90476ee37c8163ba33e96c8f2d1e3cd9f93` for the publisher. The isolated
mutation and bundle-parity clones were moved to Trash after verification.

Independent adversarial review found one real containment gap: the first implementation accepted
`evidenceRoot === repositoryRoot`. Commit `c9bf7f8d` added the strict-child check and regression test.
The review then reported no remaining correctness or security finding; its only follow-up was to
clarify that concurrent publishers are excluded or failed closed, not queued.

The live wrapper/config/scenario integration could not be mutation-audited because it is the same
out-of-ownership path recorded in DEVIATION 1. This receipt therefore proves the owned one-use
primitive and publisher boundary, not the still-unwired billed entry point.

### DEVIATION 8 — the full suite caught a provider-model single-source regression

The first full serial Vitest run completed 970 files and exposed one IMP31R regression:
`scripts/check-docs.ts` repeated the historical Gemini model literal, so
`scripts/gemini-model-literal.test.ts` failed its single-registry guard. The fix did not weaken that
guard or change the historical archive. The already pinned `evidence.json` SHA-256 now carries the
historical model assertion; the checker no longer duplicates today's provider-registry literal or
imports a current default that could make a dated archive fail after a future model rename.

The focused model-literal, docs-checker, and live-admission suites then passed 30/30. The complete
serial rerun passed **969 files / 12,402 tests**, with the one existing GPU parity test skipped. This
failure and repair are retained here because the initially green focused checks were not sufficient
integration evidence.

### DEVIATION 9 — closure, bundle/PWA non-impact, and acceptance status

The final provider-free gate sweep on branch `imp31r-reland` produced:

- lint: **0 errors / 33 existing exhaustive-deps warnings**;
- typecheck and production build: clean;
- focused admission/publication: **21/21**;
- full Vitest: **969 files / 12,402 passed / 1 skipped**;
- documentation: **104 Markdown files, 12 canonical atlas frames, 12 dated evidence frames,
  45 design tokens, 47 source directories, and 16 derived count claims**;
- fresh atlas transaction: **1/1 passed in 59.0 s**, reproducing all twelve committed JPEGs without
  a post-capture diff;
- shipped Agent Run browser artifact: **7/7 passed**;
- standalone privacy inspection: passed;
- current bundle gate: entry **298.15/340.00 kB**, boot **522.67/524.00 kB**, install-precache
  **1120.14/1122.00 kB**, Agent on-demand **331.42/355.00 kB**, non-Agent on-demand
  **214.87/220.00 kB**, with shape, WASM, and install-precache guards clean;
- `git diff --check`: clean.

For a stronger non-impact proof, baseline `80e136f3` and current HEAD were built in isolated real
copies of `node_modules` with the same fixed build identity. Their **176 emitted files matched
byte-for-byte**; both sorted SHA-256 inventories reduced to
`502bd327725b69801410f58ab14639e4f349813126ea2f7949b01684fefca2aa`, and the complete bundle-gate
output was identical. The normal current-HEAD artifact was rebuilt afterward and passed the bundle
and privacy checks above.

Acceptance items 1–4 and 6–8 are complete. Item 5's owned offline tests and mutation requirements are
complete, but its billed browser-entry integration remains blocked by the absolute ownership list as
recorded in DEVIATION 1. No live/provider command was run, and this lane does not claim that path is
safe to run.
