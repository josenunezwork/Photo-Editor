# Catalogue conductor qualification

The implementation stays on `cx/catalogue` in the assigned worktree. No main or sibling checkout
was edited, and no push was made. The conductor adds no dependency, provider request or spending.

## Full survey set

The actual `npm run catalogue:prepare` command processed the supplied `cx-clisurvey/listings.json`
with the survey scratchpad as `--assets`, a white/centre 800 × 800 PNG policy, 7.5% longest-axis
margin, and the supplied native North Shop mark at bottom-right, 24 px inset and 75% opacity.
`segmentation` and `drift` were the configured blocking QC rules for this timing run.

- Wall time: **57.09343574999366 seconds**, measured around the entire npm subprocess.
- Exit: **0**, under `--on-error report-and-continue`.
- 20 listings, 25 unique source-image rows, 24 candidate outputs, 646,173 final PNG bytes.
- 19 exception records: 18 non-pass QC findings plus the corrupt PNG. Three enlargement failures
  and one enlargement warning were advisory under this explicit blocking policy; they were retained.
- Row wall times: marketplace 44.456 s; graphics 6.053 s; mark 5.411 s; format 0.004 s; tone none.
  The remaining wall time includes preflight, hashing, snapshots, reports and CLI startup.
- Shipped set summary: matte-defined background identical; layout policy identical; fill-longest
  median 0.85; centre medians/MADs zero; 11 groundline outliers. This is before marking/JPEG.

This uses a smaller intermediate marketplace square than the survey's 2048 px profile, so its
57.09 s is not a controlled speed comparison with the survey's summed 124.42 s stage measurements.
The set includes a 4000 × 3000 synthetic source. All images are procedural; the assigned checkout
has no `tests/fixtures/photos/`. No real-photo appearance qualification is claimed.

Raw local receipts are retained under `node_modules/.cache/catalogue-qualification/`: `full20.log`,
`full20-timing.json`, `full-spec.json`, and `full20/` with all immutable source/mark snapshots,
stage reports/proofs, candidates, manifest, CSV, exceptions, summary and consistency results.
They are ignored verification artifacts rather than source files to merge.

## Browser observation

A private agentic Vite server ran on 127.0.0.1:12600. The Playwright script is in the required
`cx-catalogue/browser.mjs` scratchpad. Chromium used a 1440 × 900 viewport and opened a produced
candidate through the shipped `openImageDataUrl` API, then displayed all 24 candidates and the
shipped studio mark proof. Screenshots and `browser.json` are retained in the same local receipt
directory. No page errors occurred. The request recorder listed one device-local `blob:` URL;
no external HTTP request was observed. The Vite server was stopped and its port checked closed.

All candidates have the requested square framing and common bottom-right mark placement. The
first mark proof reports x=636, y=736, native size 140 × 40 at the requested inset/opacity.
Visible problems remain: clutter around SKU-003/008/013/018, blue retained inside SKU-002's handle,
sale badges, SKU-009's watermark, and SKU-017's title/picture mismatch. These are neither repaired
nor approved by this conductor. Exact sizing and a background metric do not establish shop quality.

## Focused verification

The final scoped run passed **13 tests in four files in 26.19 seconds**; its six-listing integration
and retry test took 24.211 seconds. The tests cover closed schema and intermediate limits, filename
collisions, 500-listing planning, stable IDs and image order, sharding, resume/only, shared metadata
snapshots, source/output preservation, corruption, blocking versus advisory QC, JPEG encoding,
target-specific failure continuation, final-byte determinism across two runs, damaged-output
recovery and missing-backend preflight. The six-listing process test includes seven valid images
and one corrupt PNG and completes two full runs plus selective/recovery checks in under a minute.

The existing-candidate overwrite guard was deliberately replaced with a write in the test fixture
path: the storage regression failed as expected. The guard was restored and the storage tests
passed. Target-continuation coverage also injects a pre-existing prepare destination, preserves its
exception, and confirms that a subsequent eligible size completes. An initial test used a target
smaller than its source and was corrected to request a genuine upscale hold; no stage guard changed.

App `npm run typecheck`, repository lint, docs and comment checks, and `npm run pins` pass. A scoped
strict TypeScript project for catalogue and its imported graph also passes. Mechanical pins update
the working-set source revision and remove two absent `.DS_Store` inventory entries; no editor
source changed. `git diff --check` is clean.

The full scripts-and-tests companion typecheck remains blocked by the pre-existing error at
`tests/e2e/inspector-review.editor-canary.spec.ts:89`: `CanaryStatus.structure` lacks `groupCount`.
The exact repair is to add `groupCount: number` to the `CanaryStatus.structure` type in
`tests/e2e/helpers.ts`, matching the existing runtime status contract. That unrelated inspector
test surface was left unchanged. No editor Playwright spec pins this new filesystem CLI; its actual
process test and the required browser artifact inspection provide the scoped evidence. No full
unit corpus, full Playwright suite, gate, census, deployment or push was run.

## Remaining limits

Only white backgrounds and centred framing ship. Tone stays unchanged with `none`; portable
separation and measured tone adapters have typed local stage hooks but are not implemented here.
Semantic badge/watermark/title checks, real-photo quality, post-mark/JPEG appearance checks,
cross-platform reproducibility, hundreds-image throughput and automatic concurrent-shard merging
remain unverified or unimplemented as stated in the manual. Candidate preparation never grants
Keep, document publication, shop approval, a remote recipient or a paid fallback.

## Source consistency and correction qualification

The consistency extension runs against six anonymous real product sets (22 images, including
three 16 MP photographs). Inputs and outputs remain under the worktree's untracked `.artifacts/`;
no original photograph or source identity is committed. The target is white, 1200 × 1200 px,
7.5% minimum margins. Provider requests and provider cost are zero.

| Set | Images | Report flags | Corrected candidates | Withheld outputs |
| --- | ---: | ---: | ---: | ---: |
| 01 | 3 | 18 | 0 | 3 |
| 02 | 4 | 13 | 1 | 3 |
| 03 | 3 | 13 | 2 | 1 |
| 04 | 4 | 17 | 0 | 4 |
| 05 | 5 | 20 | 0 | 5 |
| 06 | 3 | 12 | 0 | 3 |
| Total | 22 | 93 | 3 | 19 |

Six measurable size/framing flags disappear on the three candidates. One candidate retains a
subject-position flag after resampling translucent source alpha; that remaining flag is recorded
in the manifest and is not counted as repaired. Unknown colour-reference
flags are not counted as repaired. All three outputs use supplied source alpha and retain
explicit white-balance limitations; the fix exits 2 for partial work. The 19 uncertain cutouts
receive no output. This establishes conservative partial processing, not unattended photographic
acceptance of all 22 images.

Initial numerical admission allowed four additional heuristic candidates. Visual inspection
found hard shadow remnants and damaged pale edges. The extension now withholds shadow/reflection
and uncertain colour-line warnings. The original 16 MP photo and its rejected candidate were
also inspected at detail scale. No 16 MP correction is claimed visually accepted. Existing
marketplace heuristics are reused without changing their shared behaviour.

| Measurement over all 22 image attempts | Report | Fix |
| --- | ---: | ---: |
| Worker time, total | 72.689 s | 67.600 s |
| Worker time, mean per image | 3.304 s | 3.073 s |
| Process time including launch/IPC, total | 97.662 s | 86.725 s |
| Process time including launch/IPC, mean per image | 4.439 s | 3.942 s |
| Maximum worker peak RSS | 1148.77 MiB | 1135.16 MiB |
| Median worker peak RSS | 368.55 MiB | 438.02 MiB |

These are one-run measurements on a shared busy machine, not isolated throughput benchmarks.
Per-image numbers are in each `performance.json`. A complete second six-set fix produces
byte-identical PNGs for all three outputs and a byte-identical manifest. Runtime reports vary.

The HTML contact sheet receives real Chromium mouse clicks and keyboard activation at 1440 × 900
and 1280 × 720: 22 rows, three before/after pairs, no horizontal overflow, no page errors and
no external HTTP requests. The final outputs retain their product detail at contact-sheet size;
this is not a comprehensive colour-fidelity or semantic-product validation.

Pipeline proofs include synthetic set statistics, deterministic bytes, fixed size/white/frame
placement, reference-based casts, exposure bounds, pale-detail preservation, source alpha,
uncertain cutout withholding, corruption continuation, source hashes, symlinks and output
isolation. Removing either the source-hash preflight or the output-isolation guard makes its
process test fail; both guards are restored and the seven new tests pass again.

The changed catalogue/agent-kit scope passes 30 tests across nine files; the final consistency
changes pass seven tests across two files. No editor Playwright spec pins these CLI additions;
the contact sheet is inspected through a private Vite server and a single browser script.
No full unit corpus, full browser suite, census or gate runs in this qualification.

The production build succeeds on Node v26.12.1 / zlib 1.2.12, but the bundle check fails:
Agent Run is 375.54 kB gzip against 375.00 kB. An untouched baseline build at
`6e4cf755c94a3b1ab483ea09f0e3aca0478a767d` fails identically. All 11 Agent-family emitted JavaScript
chunks are byte-identical between baseline and this change. Agent-kit documentation is absent
from those chunks. The budget is not raised; shared integration still needs to remove at least
0.54 kB from that family and rerun the checker. This lane is not fully green while that check fails.
