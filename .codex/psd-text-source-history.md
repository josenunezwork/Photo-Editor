# PSD text source history

Read `AGENTS.md` and `PLAN.md` before work. This bounded slice is owned by the
`psd-text-history-20261107` worktree, based on `c1a01978f0425206bcff18258cedf8d41da55516`.
Root owns integration, changelog, final native browser qualification and the
combined build gates. Other worktrees retain ownership of the PSD codec, text
font admission and independent corpus trials.

## Observed baseline and record sequence

A focused test writes a supported Photoshop PSD with editable `Title` text and
its 2 × 1 cached raster source, imports it through `parsePhotoshopBuffer`, edits
the text and exercises Undo using a stateful checked resource bridge. On `c1`,
Undo rerenders old text and replaces `[80,110,140,255,84,114,144,255]` with
`[37,37,37,37,37,37,37,37]`. The exact failing output is retained privately at
`psd-track-20261107/qualification/text-history-01/baseline.log`.

This record was added after the reproduction and initial implementation began,
at root's direction. It records the actual order and the still-pending gates.

## Bounded change

1. Ordinary edits to existing text retain an exact native before-source copy,
   install an edited raster rendered once, and replay that retained result for
   Redo. Undo uses the checked native restore. Resource and model state publish
   as one history command, with stale-owner and failed-install behavior honest.
2. Cover content, splice, selected-run formatting, text preset, center, fit width
   and fit bounds entry points. Avoid new editor command or agent authority.
3. Preserve masks and source geometry. The checked copy retains the source color
   texture only, and same-size replacement preserves the existing mask object.
   Budget retained RGBA16F source plus RGBA8 edited bytes and temporary copy,
   verification and staging costs before allocation.
4. Checked refusal must not fall through to unchecked painting. Retain backups
   until the command leaves history permanently, then release them exactly once.
   Do not coalesce a resource-backed command using an earlier model without the
   corresponding retained source.
5. PSD text admission, native font acquisition, growing a cropped source, and
   different-size geometry or mask rebasing remain outside this slice. Long copy
   in a cropped source can still clip. When notification or owner substitution
   makes publication uncertain, keep the editing draft available and report the
   uncertainty.

The suggested design is a shared source-history helper used by the existing
store command publisher, following the native vector-history transaction. Any
change to this approach requires a deviation note with the observed reason.

## Acceptance and reporting

Run the source-backed regression against the failing baseline and candidate.
Use stateful bridge tests for all seven entry points, resource-copy and install
refusals, owner changes, replay failures and retry, disposal and memory charging.
Run the focused text tests, both typechecks, changed-file lint and import checks.
Prepare an actual GPU test with native float values, low alpha and a live mask,
then run only when root grants the exclusive browser slot. Root must run the
repository landing gates on the combined tree, including complete unit corpus,
Playwright suites, automation and docs checks, builds and fixed bundle budgets.

Report exact source and test identities, baseline and candidate outcome, resource
and mask behavior, timing where measured, remaining unsupported text/geometry,
and any unrun browser or landing gate. Successful source tests alone do not
establish visual PSD compatibility or a completed model-directed edit.

## Implementation and current evidence

The shared transaction retains a checked native source before editing and an
owned, tightly sized RGBA8 edited raster for Redo. A replacement preserves the
live mask, while an install-only bridge stages a fresh source and restores it
through the checked interface. The 12-byte-per-pixel retained charge covers the
RGBA16F source and edited bytes. Initial working admission reserves 84 bytes per
pixel for checked replacement or 124 for staged installation. Undo and Redo
resolve the current bridge and charge their temporary work. Commands created
with no bridge retain their earlier model-only replay behavior when a bridge is
attached later.

A focused browser test imported an ag-psd-written editable `Title` with a mask,
then exercised real RGBA16F copy, low-alpha pixels, a protected sibling, mask
identity, native-byte Undo/Redo and history disposal. Attempt 01 passed before a
small subsequent admission-refusal handling change, so it is diagnostic evidence
only. Repeat it on the final frozen source. The outer capture shell hit zsh's
read-only `status` variable after the successful test. Source hashes were checked
in a separate command immediately afterward, with no intervening edits.

The focused store, splice, run-style, slice and copy tests passed, including the
source-backed regression, seven text ports, refusal/retry, owner substitution,
subscriber exception, memory admission and history retirement. Both typechecks,
changed-file lint and import lint passed. `verify:quick` reached cached lint
and stopped on seven diagnostics in files unchanged from the `c1` base. Its
`test:fast` step therefore did not run. `docs:check` stopped on the inherited
missing section-map marker in `scripts/generalImageWorker/service.ts`.
Full shared-store corpus, final-source GPU repeat, review, combined build/bundle
and landing gates remain root-coordinated qualification work.

## Replay publication follow-up

Independent review reproduced a cursor defect on commit `4b58692b7`: a subscriber
throwing after an Undo or Redo model publication left the model and native pixels
at their destination while the history cursor remained at its source. Two focused
regressions failed on that commit; the private `replay-baseline-01` receipt retains
the output.

The initial witness-only repair reconciled those notification failures but also
incorrectly accepted a resource callback that directly substituted the destination
document and threw before the native publisher ran. A per-direction witness now
requires the exact native document publisher to have completed that publication.
It is reset before each resource mutation. Undo/Redo still propagate resource
failures and retain their source cursor when that publication has not occurred.
Post-publication native pixel verification against arbitrary subscriber resource
mutation is not established by this document identity witness and remains a
separate resource-replay qualification boundary.

## Frozen repair qualification

At `d80f67538fbce729fc1dc07a563ee9efc2594476`, the focused text suites pass
363 tests and both typechecks. Independent review reran the 25 source-history
cases and approved the bounded replay repair. Native GPU attempt 03 passes on
that exact source in 1.895 seconds, including the synthetic PSD, native float,
low-alpha and live-mask checks. Source hashes match before and after, and the
owned browser and server close. The private receipt is
`qualification/text-history-01/gpu-attempt-03.receipt.json` under the PSD track.

The combined quality worktree includes the separately reviewed worker and browser
static-check fixes. Its first `verify:quick` passes both typechecks and lint.
The changed-file test selection contains only documentation at this point, so it
discovers zero tests. Complete combined unit and browser qualification remains
pending. Downloaded PSD text and font compatibility require separate evidence.
