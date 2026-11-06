# Local Camera Intake

Read AGENTS.md, PLAN.md and CLAUDE.md first. Baseline: `5246cfcaa` in the
`codex/studio-camera-20261106` worktree. This lane owns only new
`scripts/cameraIntake/**`, `docs/CAMERA_INTAKE.md`, this specification, and the
single additive `studio:camera` npm command. The integration owner owns indexes,
PLAN, changelog and publication. No native bundle or pinned producer changes.

## Contract

Normalize an explicitly selected flat local JPEG folder to plain opaque sRGB
PNG, preserving exact straight decoded RGB under integer EXIF orientations 1–8.
No resampling, JPEG re-encoding, external calls, original writes or basename
rewrites. Caller sRGB assertion applies only to otherwise untagged RGB. Embedded
ICC, conflicting colour/orientation evidence, unsupported metadata and formats
remain categorical holds. Strict mode preflights known holds before rendering;
partial mode is explicit and zero deliveries cannot complete.

## Design and limits

Separate bounded JPEG container/EXIF admission, integer pixel permutation and
folder workflow. Reuse the existing strict graphicsPack decoder, native PNG
writer/reader, and bounded studioAssets/graphicsPack file helpers unchanged.
Only explicitly understood noncolour metadata may be stripped before strict
admission. No metadata-name heuristic proves a colour space. Receipts bind every
candidate and delivered file; a fresh verification reconstructs artifacts from
unchanged originals. Private operator paths stay outside shareable report,
gallery and PNGs. Attribution remains in original rights records keyed by source
hash, never in exported pixels.

## Qualification

Focused tests and external QA over independently frozen 26 licensed real images
and 20 synthetic controls. Compare every delivered pixel using a separately
implemented geometric oracle over the same decoder on original JPEGs. Separately
inspect Pillow/ImageIO orientation, dimensions and appearance, all eight
asymmetric orientations, real Openverse objects, refusal partitions, malformed
metadata/header/ICC, source/copy integrity, privacy of actual stderr/report, and
normal downstream proof/watermark commands with actual normalized originals.
Run verify:quick, scoped lint/typechecks and focused suites; no full gate/push.
Keep all originals/fixture/QA outside Git. Scoped commit required. External
briefs/cli.txt records usable commands before implementation.

## Implementation and qualification record — 2026-11-06

The lane uses a standard Astra implementation with independent Sol source review
and Luna external QA. Model-family resolution matched the session catalog.
JPEG/EXIF admission, integer geometry, folder planning, production, verification
and gallery rendering are separate bounded modules. No pinned source, upstream
test or app-bundle file changed. The additive npm entry is `studio:camera`.

> **DEVIATION (implementation, 2026-11-06):** The frozen fixture's simplified
> marker summaries omit additional unsupported APP markers on the real rotated
> source. `real-001` has a nonconforming EXIF ImageUniqueID count and
> APP4/APP5/APP11; `real-002` has unknown TIFF tags. Neither
> can be safely admitted by discarding that evidence. Real newly admitted count
> is therefore **0**, separate from nine already eligible real sources. The eight
> synthetic orientation controls are newly admitted; all remaining sources are
> explicit holds. APP13 and restart-coded JPEGs remain unqualified and held.

External qualification resides in the requested
`camera-intake-20261106/qualification/implementation` research folder, with
`independent-qa/` and `reviewer/` receipts. Original files, fixtures, source rights
records and generated PNGs remain outside Git. The early command brief is
`camera-intake-20261106/briefs/cli.txt`.

- Frozen population: 26 licensed real sources, 20 independent synthetic controls.
  Real: nine delivered/already eligible, 17 held, zero newly admitted. Synthetic:
  eight delivered/newly admitted, 12 held. All eight orientations are covered.
- Exact independent geometry: original-source `jpeg-js` RGB passed through
  Pillow built-in transpose enums, independently decoded output PNGs; all
  70,646,954 pixels across 17 outputs match, with zero channel differences.
  Production does not reuse the reference geometry implementation.
- Separate Pillow EXIF-transpose appearance/dimension and macOS ImageIO checks,
  actual reference/output contact sheets, all 26 native corpus source identities,
  frozen fixture hashes, metadata absence and actual stderr/shared report privacy
  are independently checked. Held originals have private reference previews;
  malformed data that Pillow refuses has an explicit refusal tile.
- Ordinary studio proof prepare/verify and collect/verify consume the actual
  normalized originals. All 17 approved copies match those originals byte for
  byte. A strict command on copied orientation controls completes 8/8, with
  copied JPEG identity preserved. Full mixed-corpus strict runs refuse before
  rendering; partial runs deliver only the admitted subsets.
- Focused tests cover malformed EXIF/header/ICC, colour refusal, caller option
  partition, the precise no-JFIF EXIF envelope, all eight asymmetric mappings,
  downstream PNG limits, marker/sampling bounds, empty-image partial handling,
  source identity, links, output collisions and path separation. Three guards
  were deliberately mutated (orientation 6, ICC refusal, final PNG admission);
  each mutation fails its regression suite and is restored byte-identically.

The independent reviewer reported no remaining blocker after the final fixes.
Repository-wide `verify:quick` is not green at the supplied frozen baseline:
its app typecheck reports 37 unrelated General Image diagnostics; the scripts
project separately reports 43. Both exact commands reproduce byte-identical
diagnostic logs in a clean sparse checkout of `5246cfcaa` with APFS-cloned
dependencies. The camera-only dependency closure typechecks,
scoped lint and focused tests pass. Full landing gate and ordered publication
remain integration-owner work; this lane does not push or edit indexes.

Final offline Chromium gallery checks load all 26/20 entry cards and all 9/8
actual previews with zero page errors or external requests. Final PNG names and
hashes match the independent geometry oracle's outputs byte-identically.

Final focused run: **79 tests across six files pass** (24 camera tests plus the
unchanged JPEG admission, studio assets and studio proof suites). Scoped ESLint,
camera dependency-closure TypeScript and `git diff --check` pass. The three
mutation receipts and exact baseline diagnostic comparisons remain external.

Integration handoff: add this spec to `.codex/README.md`, route
`docs/CAMERA_INTAKE.md` from the documentation index, register the new script
family in `scripts/README.md`, and record the bounded result in PLAN/changelog as
appropriate. Those indexes were explicitly outside this lane's ownership.
