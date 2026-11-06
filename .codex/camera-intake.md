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

## Appearance continuation — separate opt-in contract

Predecessor: `f6eaf87d7`, kept off main by the integration owner. Its frozen
Claude review completed before source edits. It found literal patch debris in
CAMERA_INTAKE.md (removed) and an opaque unsafe-filename folder abort (reproduced,
kept fail-closed and documented). The proposed original-EXIF eligibility concern
was ruled out by the unchanged consumer: its container inspector rejects EXIF.

This continuation adds `appearance-prepare`, `appearance-publish` and
`appearance-verify` to the existing npm entry. The early stable grammar is in
external `briefs/appearance-cli.txt`. Root owns source; independent Sol review
and Luna verification have read-only implementation boundaries. No branch reset,
upstream consumer change, dependency, config/UI edit, push or full gate is allowed.

> **DEVIATION (separate appearance contract):** The original exact pipeline stays
> intact. Appearance permits a locally reviewed, native-dimension opaque SDR
> sRGB capture through pinned Chromium. It does not claim exact source RGB or
> hardware-display equivalence. Only an explicit approval artifact over the
> actual prepared image can authorize publication. Preparation alone cannot.

The browser is an appearance renderer, never an admission oracle. A checked-in
entropy-only TypeScript parser proves complete supported baseline/progressive
scan structure and consumption before capture. The profile parser admits only
bounded understood matrix/TRC RGB/XYZ structures; it never identifies profiles by
software names, description text, fixture IDs or source/profile hash whitelists.
The initial demonstrated white conventions are D50 and v2 native D65 with D50 PCS
colorants. Separate adaptation matrices, LUTs and unknown operative tags hold.
Uncalibrated EXIF requires admitted ICC; R98 contradictions hold. The strict
`readExif` wrapper returns the same original schema and policy. Only the explicit
appearance reader can separate a disjoint, fully validated inert IFD1 JPEG.

Fixed worker code uses the installed pinned Chromium public pipe launcher.
Only bounded image bytes/dimensions enter the blank offline page. No generated
program, shell string, socket listener, network, proxy or provider authority is
introduced. The worker environment is a closed OS-variable subset, preventing
Selenium/inspector/Node-hook redirects. Parent ownership combines the launcher's
bounded private DEBUG PID record with independent CDP confirmation before decode.
Both process groups have deadlines and verified teardown; IPC disconnection also
stops the worker. This POSIX teardown is qualified on macOS and supported on Linux;
Windows is an explicit prerequisite hold. Independent process tests stop a real
Chromium process and test both parent watchdog and parent-connection disappearance.

Shareable metadata uses opaque photo IDs and categorical evidence. Private source
paths, names and identities remain in operator.json; rights records remain in the
frozen external corpus. The report binds original/profile hashes, native dimensions,
format/transform, executable/worker hashes, Playwright/browser identity and actual
candidate pixels/PNG bytes. Approval enumerates every candidate, initially held;
unknown/omitted/duplicate/stale/widened approvals fail. Publication fresh-verifies
preparation, then copies approved PNGs byte-identically into a new empty folder.
Fresh verification reconstructs preparation from unchanged originals, including
renderer identity, and checks all inventories and approval bindings.

### Prospective gates and qualification evidence

External evidence remains under `camera-intake-20261106/qualification/appearance`.
The 26+106+9 untouched licensed originals are separate from the 20 synthetic
controls and all stripped/renamed diagnostic derivatives. Count new acceptance
against actual unchanged `graphicsPack/decodeSource`, not a new eligibility
approximation. No release is authorized without at least one new original from
the initial 26 and at least five new licensed originals overall, full native
Pillow/LittleCMS comparison, visual inspection, explicit operator appearance
approval, and normal downstream proof/mark verification.

Measured preflight: initial 26 => 11 candidates (9 already eligible,
2 new), 15 holds; remaining 106 => 43 already eligible, 0 new, 63 holds; separate
nine => 7 new candidates, 2 holds for unsupported scan-selector headers. Total:
141 real originals, 61 preflight candidates, 52 already eligible, 9 new, 80 holds.
Actual capture and independent comparison cover all 18 initial/alternate
candidates; the other 43 already-eligible files received census checks only. The
unknown APP markers/private tags on the two explicitly protected initial inputs
remain held. The initial ICC positive uses an RGB matrix/TRC profile with the
qualified v2 native-D65 convention; no recognized-name bypass exists.

All 20 synthetic controls retain their explicit-policy decisions: eight
orientation candidates, twelve holds. They count as zero new real photographs.
The old strict real and synthetic sealed outputs freshly verify unchanged.
Independent Pillow 11.3.0 / LittleCMS 2.17 native comparison reports all prepared
candidates within one RGB value and identical dimensions. Actual newly accepted
visual pairs were inspected, including texture, portrait, product, food, interior,
landscape and matrix-profile object photography. This is separate from approval.

Independent review caught and corrected thumbnail range aliasing, contradictory
R98 evidence, unused DC refinement selectors, insufficient adaptation-matrix
qualification, Playwright's separate browser process group, inherited Selenium
routing, parent-disconnection cleanup, cross-channel PID-registration ordering,
and coercible non-string approval tokens. Checkbox and native-link accessible
names include the opaque photo identity.
Regression tests cover those boundaries. A direct fixed-worker test demonstrates
that Chromium accepts duplicate EXIF while production admission refuses it before
launch, proving browser success is not an authority shortcut.

The ordinary downstream proof/mark commands and their fresh verifiers accepted
all 18 prepared candidate PNGs, including all nine new real sources. This proves
candidate compatibility, not release. Explicit operator approval remains pending;
zero real images have been published through this opt-in workflow. The all-hold
decision file was exercised against the actual prepared output and refused
publication before creating its destination.

Focused qualification covers 98 distinct tests across camera intake, the unchanged
JPEG consumer, client-proof pipeline and asset pipeline. Scoped camera TypeScript
closure and lint pass. Repository quick-check output is byte-identical to the
predecessor baseline failure; all 43 script-typecheck diagnostics also match its
baseline. No broad gate or push was run. Guard-removal checks make both malformed
approval-token and incomplete-progressive-scan tests fail before restoring the guards.

Approval, publication and downstream receipts are recorded externally;
this specification does not itself grant appearance approval. The integration
owner still owns indexes, PLAN/changelog, the combined landing gate and release.
