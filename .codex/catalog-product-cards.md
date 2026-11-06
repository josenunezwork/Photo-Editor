# Local Catalog Product Cards

Read first: `AGENTS.md`, `PLAN.md`, `docs/DATA_MERGE.md`, `docs/GRAPHICS_PACK.md`
and `docs/BULK_GRAPHICS.md`. Operator contract: [Catalog Cards](../docs/CATALOG_CARDS.md).

## Assignment and ownership

Checkout `/Users/josenunez/Projects/pe-harness-wt/astra-catalog-cards`, branch
`codex/catalog-cards-20261106`, clean baseline `6a7ec465e769f8bf05e0ed45d749284ef19c55a3`.
One implementation writer; parent performs read-only review and owns committing.
Owned: new `scripts/catalogCards/**`, additive npm alias, this spec, catalog guide,
necessary navigation/index/changelog lines. No central PLAN, source-digest-pinned
dataMerge sources, editor/UI, service/provider, dependency, commit or push changes.

## Concrete contract

Prepare freezes a finished strictly audited master batch and flat photo folder,
checks an entire original white well disjoint from text/protected rectangles,
and binds all CSV row/visible-SKU/master/photo identities and composed samples.
Run requires the exact digest and revalidates current originals, then produces
only checked cards. Verify audits frozen authoritative upstream evidence and
reconstructs every derived row, fit, byte, preview, report and proof. Self-asserted
report hashes are never authoritative. No crop/upscale, fallback, fuzzy SKU
matching, placeholders, semantic recognition or widened agent authority.

## Implementation choices and deviations

Strict upstream audit retains its existing local Chromium renderer. No editor
execution authority or browser-bundle authority is added.

- Self-contained frozen batch and photo evidence, plus exact current-original
  inventory and stable device/inode revalidation at run. Verification works with originals unavailable.
- The first three ready rows are actual full-resolution composed proof samples;
  all bindings appear before approval and all results appear in final proof.
- 200 rows including holds; 1024 entries per source directory; 32 MiB per file;
  512 MiB combined frozen evidence; 200 million aggregate card pixels; 2 GiB
  conservative disk bound; separate 1 GiB deliverables cap used consistently. The pack's fit work/memory caps remain binding.
- Freeze all photo-folder files, including unused files, to retain authoritative
  absence/ambiguity evidence. Safe ASCII filenames only; no source subdirectories.
- A source change between prepare and run rejects the entire run. It cannot be
  silently downgraded into a differently approved partial set.
- Failed work retains incomplete evidence without a READY/COMPLETE marker. Exit 1
  covers refusal and incomplete work; 0 complete and 2 explicitly allowed partial.
- Exclusive publication uses a private pending card folder and new deliverables
  folder. Each staged file is checked against a reconstructed hash and removed
  after copying; the disk bound includes one additional card. The entire final
  set is reconstructed and fenced before completion, never inferred from PNG presence.
  Final report/proof publication follows the checked card drain. An interruption
  during that drain leaves published PNGs and pending files protected, but no
  final report, final proof or COMPLETE; a retry requires a fresh folder.
- The SHA digest is unsigned. Verification cannot detect coherent total rewriting
  of evidence plus approval without an externally retained original digest.
- All input trees must stay quiescent. Descriptor/path checks and snapshots catch
  ordinary races; no claim of hostile concurrent filesystem isolation is made.

## Acceptance and retained evidence

Focused CLI qualification uses newly generated local fixtures only, through
`npm run catalog:cards`, `data:merge`, `graphics:prepare` and `graphics:pack`.
Includes complete/partial cases, exact/repeated SKUs, holds, source substitution,
proof/row/PNG/report mutation, restored positives, file-set and path/link/cap
refusals, protected/white geometry and exact outside pixels. Targeted unit/lint
and attributable TypeScript checks accompany it. No full gate is requested;
parent captures known baseline TypeScript and section-map failures independently.

Evidence root:
`/Users/josenunez/Projects/Photo Editor Research/catalog-cards-20261106/qualification/astra/implementation/`.
Final command counts, paths and check outcomes are appended after execution.

## Parent review repairs

- Fixed the confirmed real publication race: pending bytes must match the earlier
  reconstructed row hash and decoded geometry/pixels. The final delivered set,
  frozen evidence, report, proof and current original identities are checked
  before COMPLETE. Real CLI tests mutate staged and delivered cards while the
  child is running, require exit 1 and no completion marker, then restore a
  positive run. A concurrent delivery-directory collision preserves its sentinel.
- Separated the 512 MiB evidence cap from the consistent 1 GiB delivery cap. A
  metadata-only boundary test admits the reported 650,000,700-byte delivery,
  rejects it as evidence, and rejects a delivery exceeding its own cap.
- Approval now binds stable original root/file device+inode identities separately
  from copied evidence. Real file/root replacement with identical bytes refuses,
  and restoring the original inode/root succeeds. Verification without originals
  remains supported.
- Composed sample images precede hash/geometry details; final images load lazily.
  Long hashes wrap at mobile widths. All exact bindings and held reasons remain
  in the static local proof.
- Shared fixed-path recursive fences now cover standalone verification from
  its initial snapshot through final report/proof/completion checks: root,
  deliverables, evidence, evidence/batch, evidence/photos and evidence/previews.
  Run retains the same fences across the additional current-original checks.
  Late child content edits cannot rely on unchanged ancestor-directory metadata.

## Final qualification (2026-11-06)

- **60 real CLI checks passed**, retained under `implementation/catalog-OqsNXB/`:
  `commands.json` records every normal npm entry, output, status and timing;
  `RESULT.json` records the result. Complete fixture: 3/3 delivered. Partial
  fixture: 14 rows, 3 delivered, 11 held, no held PNGs. Downstream folder intake,
  graphics pack and pack verification all passed.
- Real staged substitution failed with `approved-card-bytes-mismatch`; real
  delivered substitution failed with `reconstructed-bytes-mismatch`. Both mutated
  the child run's files, returned 1 and left no COMPLETE marker. Publication
  collision returned 1 and preserved its sentinel. Restored publication and
  verification returned the intended partial exit 2.
- `npx vitest run scripts/catalogCards/compose.test.ts scripts/catalogCards/workflow.test.ts`:
  **9/9 passed**, including four deterministic late-evidence mutation regressions
  with real filesystem reads/fences and mocked reconstruction. Each restores a
  positive without requiring originals.
  `npx eslint scripts/catalogCards` and `git diff --check`: passed.
- `npm run typecheck`: 37 baseline diagnostics, identical to parent's baseline.
  `npm run typecheck:scripts`: 43 baseline diagnostics, identical to parent's
  baseline; no attributable diagnostic. `npm run docs:check` stops at the same
  existing `scripts/generalImageWorker/service.ts` section-map error.
- Six pinned dataMerge source hashes exactly match the parent's baseline;
  `data-merge-pins-final.json` records them. No dataMerge changes or full gate.
- Final engine digest:
  `1c65d30e6f5c8f35f389b3ec34b3967d6aa1dae943d2ebe8b9c03c456cf482e4`.
  Earlier `catalog-nufP10` and `catalog-YVIWPt` evidence precedes the final
  fixes and is superseded.
- `implementation/FINAL.json`, `baseline-comparison.json`, `unit-final-fences.log`,
  `lint-final-fences.log`, `tsc-app-final.log`, `tsc-scripts-final-fences.log`,
  `docs-final-fences.log` and `qualification-final-fences.log` retain the check receipts.
- `proof-browser-final.json` records local file proof checks at desktop 1100 px
  and mobile 390 px for both prepared and final proofs. All three images load,
  all 14 rows appear, no horizontal overflow/errors/network requests occur,
  images precede details and final images remain lazy-loaded. Screenshots and
  `check-proof-final.mjs` reproduce the bounded check outside the repository.

The parent closes this lane with a scoped local commit; no push or merge.
Independent root-owned fixtures and central PLAN remain untouched. Remaining limits are the documented
unsigned approval, same-renderer requirement, bounded resource caps, and absence
of whole-tree locking against a malicious concurrent filesystem writer.


## Follow-up proof and evidence qualification

The follow-up preserves the Plan and row schema while rebuilding every ready-row
thumbnail from its composed card and verifying the thumbnail and proof bytes.
Selected photo evidence contains only supported candidates for referenced valid
SKUs. The delivery-scale visibility hold records its measured counts. Native
output samples and the exported verification and seal interfaces remain intact.

The independent 35-row browser inspection exercised desktop and mobile proof and
final pages: 28 ready images, 35 row anchors, 29 collapsed details, no visible
raw JSON, no overflow, no held images, full-resolution final links, and no browser
errors or network requests. Its receipt is under the off-repository qualification
`followup-root/proof-browser.json`. The archived data-merge audit passed with its
expected partial-result exit status. Baseline comparison found the same 37 app
and 43 script type diagnostics before and after this change, outside this slice.

Focused follow-up verification passed 13 Vitest cases, catalog ESLint, and 64
real CLI checks including thumbnail tampering, missing/orphan thumbnails and a
new supported SKU conflict. The CLI receipt is under the off-repository
`qualification/followup-implementation/catalog-xHQr0m/commands.json`.

The proof reserves each thumbnail’s exact generated dimensions so the lazy-loaded
contact sheet does not shift as images arrive.

The latest normal 35-row prepare, run and verify produced 28 ready cards and
7 holds under `qualification/followup-root/plan-reviewed` and `run-reviewed`.
All 28 native PNG hashes matched the prior pilot. The latest-source browser
receipt `followup-root/proof-browser.json` and cold-load receipt
`followup-root/ux-cold-load.json` cover desktop and mobile, including a simulated
200 ms load: no layout shifts or geometry changes were observed.

The independent latest-source `mutations/tamper-receipt.json` records refusal of
swapped, altered, missing and orphan thumbnails and altered proof, followed by
successful restoration. Selected-photo changes, new supported conflicts and
newly present missing photos were refused. An unknown text-only SKU was held as
missing; unrelated notes, same-stem text and an unused PNG were excluded from
normal plan and run evidence. The 400 × 400 single-speck case held after fitting
to 128 × 128: 0 of 16,384 pixels met the contrast threshold, four were nonwhite,
and maximum deficit was 5. The genuine ABO adapter had 9,475 pixels meeting
the threshold and maximum deficit 253; all 24 real catalog photos remained ready.
An independent diagnostic that downsamples their delivered 400 × 400 wells to
128 × 128 with Lanczos found a minimum of 914 qualifying pixels; those diagnostic
counts are separate from the producer's measurements at the native delivery well.

The checked engine digest was
`81712fb1671a84bd51f936bc7be4ecbc86e922dd0d8e30707bbd44cb4ed8282b`.
Plan and Row shapes and version remain unchanged, `verify(run)` returns the
checked Plan, and `seal(plan).digest` retains its interface. Thumbnails use the
existing `previews/` directory; the parallel size adapter needs no schema change.
Independent normal preparation also held a native 128 × 128 one-black-pixel
control (1 of 16,384 qualifying, one nonwhite, maximum deficit 255) and constant
`#fefefe` (zero qualifying, 16,384 nonwhite, maximum deficit 1). The effectively
zero-alpha control is covered by the focused unit tests.

## Final publication-order correction

Owner-authorized scoped follow-up to `840471f62`: move only the two final
report/proof writes after checked PNG publication and removal of `cards.pending`.
Report format, image bytes, size intake, reconstruction, original-source fences,
exclusive writes and COMPLETE-last remain unchanged. No recovery or resume path
is added; interrupted output remains protected and requires a fresh destination.

`npx vitest run scripts/catalogCards/compose.test.ts scripts/catalogCards/workflow.test.ts`
passed **19/19**. The existing filesystem-hook style observes one delivered PNG
and two pending PNGs with no final report/proof/COMPLETE, then interrupts and
checks verification/reuse refusal and preservation. Complete and allowed-partial
successes retain exact report/proof bytes and counts. Staged/delivered mutation,
publication collision and the five existing late-evidence fence cases pass.
These tests use real filesystem operations with mocked reconstruction; the
owner's frozen SIGINT evidence and independent real-user campaign are separate.
Scoped ESLint on `workflow.ts` and `workflow.test.ts`, plus `git diff --check`,
passed. No full gates, central PLAN edits, subagents or push; the owner authorizes
this follow-up's local scoped commit.
