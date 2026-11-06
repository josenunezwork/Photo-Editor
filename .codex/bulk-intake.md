# Bulk graphics manifest intake

## Frozen plan — 2026-11-06

READ FIRST: `AGENTS.md`, `CLAUDE.md`, `PLAN.md`, and
`docs/agents/spec-authoring.md`. Base: `acda64a609c362ff0a0e3c5819718aeb7a43bb28`,
branch `codex/bulk-intake-20261106`, initially clean. Astra implements this lane.

The operator currently has to author one graphics-pack asset row and SHA per
source. This lane prepares that strict manifest from one approved folder or the
exact deliverable set returned by the data-merge audit. It creates no images.

Ownership: `scripts/graphicsIntake/**`, the additive `graphics:prepare` package
script, `docs/BULK_GRAPHICS.md`, and this spec only. Producer worktrees remain
read-only. Central indexes, PLAN and changelog belong to the integration owner;
the user's narrower ownership overrides the usual lane indexing instructions.
No dependencies, provider calls, pushes, rebases or merges.

### Implementation contract

1. `folder ROOT` or `batch ROOT`, repeated `--size NAME=WIDTHxHEIGHT`, `--out NEW`,
   and required `--approved-srgb-white`. This explicitly asserts the originals
   are visually approved sRGB and opaque white output canvases are approved.
   Technical validation never supplies that assertion. `--allow-held` is a
   separate batch-only opt-in; unfinished runs and orphans always refuse.
2. Reuse `graphicsPack/contract.ts` for limits, strict parsing and output names,
   `files.ts` for bounded reads and exclusive output, `decode.ts` for source
   inspection and `render.ts`'s pure fit planner only. No rendering or copied
   verifier. One flat folder, no recursive discovery, links or traversal.
3. Batch imports the real `dataMerge/producer.mjs` `audit(dir)` API. At plan
   freeze it returns `completed`, `held`, `unfinished`, `exceptions`, `orphans`,
   `verifiedFiles`, `providerCalls`, `providerSpend`. Consume only verifiedFiles;
   validate counts and safe exact names. Snapshot bounded directory identities
   before audit and after hashing to refuse any intervening mutation. The
   upstream audit itself recomputes image proofs; intake adds no renderer.
4. Keep all inputs unchanged; create one fresh output directory containing only
   `manifest.json` and `review.txt`. Record manifest digest, source hashes,
   named target sizes, exact planned work/output names, skipped files, operator
   assertions and upstream counts/exceptions. Pack independently rejects a
   replaced source through the manifest's existing SHA binding.
5. Cap source count at 200, inputs at 32 MiB each and 512 MiB aggregate, directory
   entries at 4096, targets at 32 and planned outputs at 1000, also applying the
   pack's dimensions, work, memory, manifest and output disk caps. Refuse
   normalized/case collisions and unsafe identifiers, including output paths.

### Staged integration and qualification

Both producers are active on the same base. Production imports must refer to
their final same-checkout paths, with no worktree fallback or copied code. This
commit must land after both producers. Qualification may copy only required
producer files into a private temporary clone outside this repo, never commit
them, and retain their exact hashes. Their eventual committed sources must be
compared and the normal CLI flows replayed after the true merges.

At first inspection the data-merge producer SHA-256 was
`fb161300a28f04fd14c21c2b2ad2d3d179ee056b04480a76600a0a2dc56fd2d5`;
its CLI was `772926c6fdfea8136d1ee4ec818ccdbde9667d26700578df2ffdad478b92debf`.
These are candidate contracts, not frozen merged verification. If audit changes,
record an explicit contract note here and requalify the adapter.

Acceptance: focused parser/filesystem tests; two independent folders, duplicate
names, Unicode, symlink/hardlink/traversal, unsupported/skipped files, stale or
tampered batch proofs, unfinished/default held refusal and opted-in held subset;
real CLI intake to raw pack in the private integration clone; replace-source
pack refusal; a deliberately broken intake guard must fail its test and then be
restored byte-for-byte. Run `verify:quick` and focused suites against compatible
producer sources. Retain command output, times, paths and source hashes under
`/Users/josenunez/Projects/Photo Editor Research/bulk-production-20261106/intake`.
No private images or fonts enter Git. One scoped commit and closing receipt.

The integration owner retains full frozen-tree `npm run gate`, index updates,
source comparison against both actual producer commits, and replay of the real
batch-audit and pack smoke. Lane candidate evidence is not merged-tree proof.

## Implementation receipt — 2026-11-06

Implemented by Astra in the assigned worktree. The sole package change is
`graphics:prepare`; no dependency, producer source, root index, PLAN or changelog
was changed. `scripts/graphicsIntake/qualification.mjs` is a repeatable real-CLI
qualification harness, invoked manually with an external evidence directory and
a licensed local TTF. Its generated inputs and copied font stay outside Git.

The CLI has both folder and checked-batch paths, mandatory explicit visual/sRGB/
white-canvas assertion, held-subset opt-in, audit exception propagation,
deterministic strict manifests and two-file exclusive publication. The guide
contains one folder command and the complete spreadsheet → prepare → approve
design → data-merge run/audit → intake → pack/verify example. Intake reuses the
pack's inspector and pure fit planner, and delegates batch verification to the
actual upstream API; it adds no image renderer or verifier.

> **Contract note (2026-11-06):** The active data-merge producer changed its
> review HTML while qualification ran. Its audit result shape stayed unchanged,
> but the producer's source digest necessarily changed. The private clone was
> refreshed and all real flows were rerun with new runs/receipts. No adapter
> workaround was added. The tested final producer SHA-256 is
> `947e46f1bbb6bcd3a362e35d1db303629f3a2ad7a5280525f1a703307e7e05ec`,
> data-merge CLI is
> `3b55d3167d4f5c5a4a476bd81654b225cf49572a7693a2f4a6622896f26398d4`,
> and pack contract is
> `1b39d4bda7bb302b4532726ad28c20e2b573dd1e70265fc7afa5bcfaebbf4454`.
> These remain unmerged candidate-source hashes, not producer commit IDs.

Independent Sol review found one case-insensitive filesystem containment gap.
Output-parent ancestry now compares directory device/inode identities; a
differently cased alias cannot publish inside the source root. The added
regression executes on this Mac. Follow-up review closed the finding with no
remaining findings. Luna independently reproduced the base TypeScript failures.

### Qualification evidence

Proof directory:
`/Users/josenunez/Projects/Photo Editor Research/bulk-production-20261106/intake/qualification-hxgdjv2m`.
Private clone: `/private/tmp/bulk-intake-integration-1n9fa8t_`.
Only the required compatible producer modules and pack entry point were copied
there; none entered this commit. `candidate-sources-refreshed.json` records all
16 copied source hashes and paths; `intake-sources-final.json` records intake
source hashes. Final checks ran at **17:34–17:35 UTC** on 2026-11-06.

| Check | Result / elapsed |
| --- | --- |
| `vitest run scripts/graphicsIntake/main.test.ts` | 7 passed; 0.72 s command wall time |
| Focused ESLint, `scripts/graphicsIntake` | Passed; 0.35 s |
| Complete intake TypeScript import graph, private `tsconfig.intake-qualification.json` | Passed; 0.42 s |
| Real CLI qualification harness | 22 asserted commands passed; 14.22 s |
| Additional three-size campaign: 3 sources × 600×600, 900×500, 600×400 | Intake 1.03 s; raw pack 1.45 s; independent verify 0.38 s; **9/9 outputs**, 0 withheld, 444,358 output bytes |
| Explicit-approval guard mutation | Test failed as required (exit 1); source restored byte-identically; all 7 tests passed again |

The focused tests cover two folders with repeated basenames, Unicode-safe paths,
mixed unsupported entries, nonrecursive discovery, hardlinks/symlinks, unsafe and
traversal paths, output reuse/case aliases, Unicode identifier collisions,
duplicate targets, source/planned limits, invalid images, upscaling and a source
mutation during intake. Real CLI evidence covers strict raw-pack compatibility,
independent pack verification, replaced-source withholding, checked batch-only
selection, skipped background, default held refusal, explicit held subset,
orphan proof PNG refusal, stale producer identity, dangerous tampered receipt
filename, unfinished refusal despite opt-in, tampered output refusal and
restored upstream audit. All deliberately edited fixture bytes were restored.

Final flow artifacts are under `flows-aT8Cyk/` in the proof directory, including
the nine-output `campaign-three-sizes-pack`. See `commands.json`, `RESULT.json`,
`three-size-smoke.json`, `final-checks.json`, `focused-restored-final.log` and
`mutation-final-receipt.json`. The restored mutated source SHA-256 is
`18ec6b3de45a1e1c6cf3417e2e40d33a9bfd256b16c3d728a3e5aeeeee8dc739`.
Synthetic qualification images exercise the assertion flag; this receipt does
not claim human visual approval of production images.

### Remaining integration gate and baseline limits

`npm run verify:quick` was attempted in both this lane and the compatible private
candidate. It stops at the existing application typecheck failures. The clean
`acda64a609c362ff0a0e3c5819718aeb7a43bb28` archive reproduced **37 app** and **43
scripts** diagnostics; the candidate's corresponding diagnostic sets match
exactly, with **zero additional diagnostics** and none in either graphics module.
Baseline app typecheck took 3.22 s; scripts 10.51 s. Full logs and comparison live
in the sibling proof directory `baseline-acda64a609c362ff-20261106/attribution.txt`.
The fast gate is therefore **not green**; only the focused intake graph is green.
No unrelated base failures were edited or hidden.

The integration owner must:

1. Integrate both actual producer commits before this commit; preserve the
   additive package script. This branch on the original base intentionally does
   not contain the sibling imports. It is a complete staged implementation,
   not a standalone deliverable on `acda64a60` without those producers.
2. Compare actual merged producer sources to the retained candidate hashes,
   recheck the audit result shape and exact checked-file semantics, then run
   `node scripts/graphicsIntake/qualification.mjs EVIDENCE_DIR LOCAL_STATIC_TTF`
   on the frozen merged tree. Any producer digest change requires newly produced
   fixture runs; old receipts are expected to refuse. Repeat the three-size smoke
   or equivalent normal CLI preparation/raw-pack/verification.
3. Add the central `.codex/README.md`, `docs/README.md`, `scripts/README.md`, PLAN
   and changelog entries as appropriate. They are intentionally outside this
   lane's ownership; the lane makes no `docs:check` green claim.
4. Resolve the base type errors in their owning work, then run `verify:quick`
   and the required combined frozen-tree `npm run gate`, including doc/index
   checks. This lane did not run or claim the full application/browser gate.

No push, rebase, merge, model/API spending or changes to either active producer
worktree occurred.

**Post-qualification producer drift, observed 17:36:55 UTC:** the still-active
pack worktree changed `decode.ts` to import a new `jpegAdmission.ts`; the
data-merge worktree changed `core.mjs` (CSV handling/content-hold classification)
and `font.mjs` (content-hold errors). Those newer producer bytes were not in the
qualified candidate. `closeout.json` records the tested/current hashes. The
frozen integration replay must include the new JPEG dependency and the complete
coherent data-merge source set; do not transplant individual changed files into
the qualified candidate or reuse its old source-bound batch receipts. No intake
API adaptation was inferred from these moving, uncommitted snapshots.

## Output-parent follow-up — 2026-11-06

Frozen review `integration-20261106/bulk-intake-ddafeda84-claude.txt` identified
that output-parent enumeration also inherited the source's 4096-entry cap.
`outputPath` now streams the parent with `opendir`, retaining no list or set and
throwing at the first NFKC/case-folded match; async-iterator exit closes the
directory. Source enumeration and its cap, directory identity/ancestry checks,
non-symlink checks and exclusive publication are unchanged. The normal guide's
commands and output paths remain unchanged.

Two added regressions exercise actual filesystem preparation beside 4097 other
parent entries; exact, case, NFKC and dangling-symlink collisions still refuse
and existing bytes remain intact. Exactly 4096 source entries are admitted by
enumeration; 4097 refuse before publication. Existing source-collision,
201-image cap, symlink, hardlink and directory-alias tests also remain green.

Evidence:
`/Users/josenunez/Projects/Photo Editor Research/bulk-production-20261106/intake/output-parent-followup-ugq9tpmi`.
The private scratch tree `/private/tmp/bulk-intake-output-parent-rtzv6rxz` uses
an archive of `ddafeda842b8df97b32720557b351baa3eb4cd81` and the previously
qualified producer snapshot; `context.json` records copied source hashes.
The new large-parent test fails on the original implementation with
`directory-entry-limit`. The restored final suite passes **9/9** (1.53 s command
wall time); focused intake TypeScript (0.45 s) and ESLint (0.40 s) pass. Removing
output-name folding or the source cap independently makes the corresponding
regression fail; each mutation is restored byte-identically before the final run.
See `commands.json`, `mutation-receipt.json` and the accompanying logs.

`verify:quick` remains **not green**: the lane and baseline/fixed scratch runs
all stop at the same 37 application TypeScript diagnostics; the baseline and
fixed output is identical (`baseline-comparison.json`). No unrelated failures
were changed. No producer API changes, integrated CLI replay, paid/model calls,
pushes or merges occurred. Final-producer workflow replay remains with the
integration owner as requested.

## Mixed-folder partial preparation — 2026-11-06

Base: `60721ee6c`, clean; preserve the streamed output-parent repair. Ownership
remains the intake scripts, guide and this spec. Producer worktrees and central
integration files remain outside this lane. One local commit, no push or merge.

Strict preparation remains the default. Deliberate `--allow-held` also works in
folder mode, retaining every selected asset and target in the Cartesian manifest.
Only exact ordinary fit refusals (`upscale-required`,
`projected-frame-below-one-pixel`) and bounded PNG metadata refusals may become
predicted withheld rows. PNG metadata is considered only after the producer has
validated the IHDR dimensions and the intake has read and hashed bounded bytes.
JPEG early metadata refusals can precede dimension validation and remain fatal.
Unclassified surfaced errors, all resource limits, file/identity/path
failures and upstream audit failures remain fatal. Batch unfinished/orphan/tamper
failures remain fatal even with the flag. No rendering or metadata repair is added.
Inspection stops at the first recognized metadata refusal, so later chunks and
decoded pixels remain unexamined, including any later defects. This is a bounded
prediction of withholding for every target, never complete-container validation.

Preparation reports total planned, eligible and predicted withheld counts plus
each withheld source, target, output and exact reason. It returns exit 2 if any
upstream hold or predicted withheld pair exists. Eligibility is a preparation
prediction, never creative approval or proof that a rendered output passes.
Pack keeps its full-row reports, hash rechecks and image verification unchanged.

Acceptance: normal `npm run graphics:prepare` and `npm run graphics:pack` commands
over two control PNGs (64 × 64 and 300 × 300) and 32 × 32 / 128 × 128 targets;
four persisted rows, three emitted PNGs, one explicit no-upscale hold and no PNG
at the withheld name. Verify the pack, original hashes, strict default and hard
errors under the opt-in. Exercise metadata withholding and hash replacement.
Use a private integration snapshot with complete compatible actual producer
sources and record their commit IDs/hashes. Update focused tests and the normal
qualification harness; run the focused suite, lint, TypeScript and verify:quick.

### Mixed-folder implementation and qualification receipt

Implemented additive `--allow-held` for folder mode and for downstream pairs in
an audited completed batch subset. The manifest schema is unchanged: every
selected asset, its original-byte SHA and every target remain present. Both
stdout and `review.txt` separate total planned, eligible and predicted withheld
counts; every hold identifies source, target, output name and exact reason.
Exit 2 covers either predicted pair holds or upstream held CSV rows. Strict
default, all independent safety/resource gates and `paths.ts` remain unchanged.

> **Review clarification (2026-11-06):** The producer's PNG inspector stops at
> recognized metadata before scanning the remaining container. The initial
> wording that all invalid containers remain fatal was too broad. The final
> contract above and guide explicitly say later chunks/pixels are unexamined;
> every such source/target stays withheld with the full original hash. A test
> covers an absent PNG tail. No new parser or metadata stripping was introduced.
> Independent Sol review closed this documentation finding with no remaining
> findings after checking the tests and the mandatory independent hard gates.

Private integration staging:
`/Users/josenunez/Projects/Photo Editor Research/bulk-production-20261106/intake/staging`.
It contains this lane plus coherent **committed** producer snapshots:
pack `1a3bbf36d41d20b37465cd81fc17d6de30d5e238` and data-merge
`3b587d2288da1a7572d6df639bb8ce4ef796a538`. Their exact normal package commands
were added only to staging. `STAGING-BASELINE.md` and
`producer-copies.sha256.txt` beside staging record the setup and 23 copied file
hashes. Both live sibling worktrees also had uncommitted changes; none were
modified or mixed into these coherent committed snapshots. The named
`bulk-production-integration` worktree remained at `acda64a60` without producer
commands, so this private staging supplies the compatible CLI evidence.

Evidence directory (outside Git):
`/Users/josenunez/Projects/Photo Editor Research/bulk-production-20261106/intake/evidence`.

| Check | Result |
| --- | --- |
| Final `npx vitest run scripts/graphicsIntake/main.test.ts` | 26 passed; 2.08 s after restoration |
| Pack files/images/pipeline suites against committed producer | 32 passed |
| Data-merge core/production suites with the approved local font | 18 passed |
| Focused intake ESLint and complete intake TypeScript import graph | Passed |
| Updated `qualification.mjs` using normal npm commands | 33 asserted commands passed |
| Fit-refusal allowlist deliberately made permissive in staging | Both hard-error regressions failed as required; restored byte-identically |
| `npm run verify:quick` in lane and staged candidate | Not green: same 37 app TypeScript diagnostics as baseline |

`flows-22ezgS/commands.json` records every real command, exit and elapsed time;
`RESULT.json` records qualification completion. The normal mixed-folder flow
used two nonuniform control PNGs (64 × 64 and 300 × 300) and targets 32 × 32 /
128 × 128. Strict preparation returned 1. Opted-in preparation returned 2
(0.464 s), pack returned 2 (0.557 s), and independent pack verification returned
2 (0.468 s). The persisted report is **4 planned, 3 passed, 1 withheld**; the
64 × 64 → 128 × 128 pair is `upscale-required`, its output is null, its planned
PNG does not exist, and verification checks exactly three delivery outputs.
Both originals remain byte-identical, including after the deliberate source
replacement test was restored. Mixed report SHA-256:
`27b0d0347b2e0c5a696d33f42f1c3a74b8737a217019973c97bd2e75e508868f`.

The real metadata flow preserves four planned rows, emits two eligible outputs
and withholds both targets for a gamma-tagged original. Its manifest retains
the original metadata bytes' SHA. Other command evidence covers source hash
replacement, symlink/output collision, orphan, unfinished, tampered receipt,
tampered run and tampered deliverable refusal with the opt-in. Focused tests
also retain byte/dimension/name/source-tree/output-parent boundaries with and
without the opt-in and keep work/memory/unknown fit errors, read failures and all-held
Cartesian row/disk limits fatal. Preparation and synthetic qualification confer
no creative approval; the operator/producer still owns actual image approval.

The broader fast gate remains blocked by the unchanged application baseline;
its diagnostic set is identical, and the intake import graph is independently
green. Actual combined-tree replay and the full landing gate remain with the
integration owner, including qualification of the siblings' newer changes.
No producer edits, geometry/pixel changes, uploads, provider calls, push or merge.
