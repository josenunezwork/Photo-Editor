# Product graphics and native editing (2026-11-06–08)

Moved word for word from [PLAN.md](../../PLAN.md) on 2026-12-24. Only relative links are rebased for this
directory. Status words, revisions and limits describe the dated checkout each entry names.

## Retail shelf tickets (2026-11-06)

**Retail shelf tickets (2026-11-06).** The [retail ticket workflow](../RETAIL_TICKETS.md)
produces US Letter sheets with 15 cut cards per page. It preserves each product,
price and internal SKU literally and encodes the SKU as ordinary Code 128.
A 69-row price list yielded 60 tickets and nine explicit holds. A separate
16-ticket list exercised a partly filled last page. An independent digital
reader decoded all 76 tickets at both 300 and 600 dpi after rasterizing the
published PDFs. Physical printer, scanner and point-of-sale testing remains open.

The [replacement ticket workflow](../RETAIL_REPRINTS.md) compared 60 previously
approved cards with a revised 61-card assortment. Four cards fit on one sheet,
compared with five sheets for the full revised assortment. Two old cards went on
the separate withdrawal list. A conflicting SKU required manual review. A pure
reorder produced zero cards or withdrawals. An internal SKU rename also produced
zero cards or withdrawals and explicitly requested a manager’s review.

## Protected photo crops (2026-11-06)

**Protected photo crops.** The local crop workflow uses marked areas, an optional focal point and an explicit margin to produce requested image sizes. Native-coordinate corrections apply together. Each finished crop receives a separate visual decision. [Operator guide](../PHOTO_CROPS.md).

## Reviewing a revised campaign (2026-11-06)

**Reviewing a revised campaign.** The offline comparison shows new or changed images, price changes, holds and buyer-sheet moves before the operator approves the new edition. [Campaign Review Changes](../CAMPAIGN_REVIEW_CHANGES.md).

## Campaign editions and client revisions (2026-11-06)

**Campaign editions and client revisions (2026-11-06).** The [campaign edition workflow](../CAMPAIGN_EDITIONS.md)
produced 180 square, story and banner graphics and a ten-page buyer line sheet from
60 eligible promotions in a 64-row catalog. A revision produced 183 graphics and
eleven pages from 61 eligible rows. Each edition took about 178 seconds of local
command time before operator review time. Independently checked images matched the
approved photos and their reviewed output bytes across both deliveries. The
[revision delivery](../CAMPAIGN_CHANGES.md) included 13 artifacts and listed three
withdrawals. It omitted 171 identical images and reduced a 59.22 MB ZIP to 4.88 MB.
In the isolated 180-image render, verified photo reuse reduced wall time from
77.0 to 42.7 seconds with identical PNG bytes.

The [store packet workflow](../CAMPAIGN_LOCATIONS.md) routed 180 approved PNG assignments
to six sample outlets in about 37 seconds across prepare, review, publish and verify,
excluding operator time. The six ZIPs contained 165 distinct images across stores.
Nine held channel assignments stayed in the private review. A second routing exercise
kept ready graphics available for offers with a held story. An independent check
compared every delivered PNG, price and proof link across both exercises.

## Studio batch production (2026-11-06)

**Studio batch production (2026-11-06).** [Studio Assets](../STUDIO_ASSETS.md)
trimmed and padded 15 transparent originals while preserving faint alpha and hidden
RGB inside retained crops. A second job applied supplied artwork to 24 photos.
With the [regional visibility option](../STUDIO_MARK_VISIBILITY.md), the operator
supplied both logo variants and identified the symbol and lettering once. The
engine kept the dark mark on 23 photos and chose the light mark on the dark
product. On that photo, the lower regional contrast score rose from 1.68 to
10.99 at the same size, position and opacity. All 24 saved images matched an
independent pixel calculation. In separate controls a disappearing wordmark
changed the choice, and weak or effectively tied options were held for review. The
[client selects workflow](../CLIENT_SELECTS.md) let a reviewer return six
approvals, six revisions, six rejections and six undecided photos from a 24-photo
offline proof. The collector copied the six approved originals byte-for-byte and
preserved the notes. Its standalone share file is 12.49 MB, down from 21.85 MB
of shareable files with the same lossless photo previews.

The optional [retouch proof](../CLIENT_RETOUCH.md) returned eight photos for
revision from a 24-photo trial. The client marked 12 specific regions and wrote
eight whole-photo notes. The private worklist ties each instruction to its source
photo and maps the marked regions to original pixels. The collector also returned
the six approved originals byte-for-byte. The trial used offline Chromium on
desktop and at a phone viewport with touch emulation.

## Local camera intake (2026-11-06)

**Local camera intake (2026-11-06).** The [camera workflow](../CAMERA_INTAKE.md)
normalizes supported JPEGs and offers selective native-resolution appearance
review. Of 132 catalog and studio sources, 54 passed, including two previously
held originals. Seven of nine additional photographs also passed. Across these
61 candidates an independent Pillow and LittleCMS reference matched 60 exactly
and one within a single RGB level. Simulated QA decisions exercised the full
corpus. Separate local operator review published the nine newly eligible photos.
On the 11-candidate review the initial page requested zero full-size PNGs, down
from 22 files totaling 53.95 MB. Opening a photo fetched its two native views.

## Bulk product catalogs (2026-11-06)

**Bulk product catalogs (2026-11-06).** The [catalog workflow](../CATALOG_CARDS.md)
places an approved SKU photo into each promotion’s audited master. Operators see a
contact sheet of all eligible cards and the reasons for any holds before approval.
The 35-promotion qualification produced 28 cards using 24 licensed photos, two
image controls and two repeat-SKU offers. All seven planned exceptions were held.
Verified size intake and export delivered all 56 square and mobile variants. The
five commands took 88.0 seconds from existing audited text masters, excluding
operator review and independent QA. The scope is one full-frame photo on an opaque
white rectangle and exact SKU binding to operator-approved originals.

## Bulk campaign production (2026-11-06)

**Bulk campaign production (2026-11-06).** The [local operator workflow](../BULK_GRAPHICS.md)
turns approved designs and CSV rows into named deliveries. The combined run produced 92
retail cards from 100 rows, withheld the eight planned exceptions and exported all 276
size variants. Independent OCR read all 552 prices and offer codes exactly at delivery
resolution. The five local commands took 80.2 seconds in total on the qualification
Mac, excluding operator review and independent QA. A separate 24-photo run delivered all
72 requested sizes. Current scope is single-line supported Latin text on a checked backing
with a pinned static font, and full-frame, opaque white PNG size packs. Browser/Ask
dispatch, subject-aware cropping and transparent delivery canvases remain open.

### Product feature graphics (2026-11-06)

[Product Feature Graphics](../PRODUCT_FEATURES.md) turns eight real catalog photos and sixteen designer-marked details into sixteen secondary listing cards. The designer can approve an exact-white margin crop and protect original packaging text from callouts. In the bottle trial, both layouts preserved every one of the 82,228 sampled pixels in the two protected regions. The fourteen other card files matched the previous framed edition byte for byte. Each delivery includes only the selected full-size PNGs.

### Reuse approved artwork in campaign revisions (2026-11-06)

A 64-row catalog revision took 117.3 seconds to prepare with a full render and 89.4 seconds with the approved previous edition on the qualified local installation. The engine reused 171 PNGs and rendered 12. Independent comparison found identical bytes for all 183 PNGs and identical text and rendered pixels on all eleven buyer-sheet pages. Nine channel outputs remained held. These timings cover preparation on this machine. Review and publication take additional time. [Workflow and runtime requirements](../CAMPAIGN_EDITIONS.md#optional-exact-png-reuse).

### Mark product details directly on source photos (2026-11-06)

[Feature Annotation](../FEATURE_ANNOTATION.md) lets a designer mark two visible details on each photo, save a partial draft and collect the finished job. An eight-photo trial used mouse, touch and keyboard input, with all 96 native coordinate values matching independent calculations from the recorded inputs. The finished job produced sixteen listing cards. On desktop and phone the entire source photo and shoe reflection were visible on entry.

### Native-size web delivery (2026-11-06)

[Local Web Delivery](../WEB_DELIVERY.md) prepares bounded JPEG trials for designated photos and retains eligible PNG artwork exactly. It checks actual file size, full-image and local detail measures, protected regions and native dimensions before individual visual decisions. A 24-photo marked batch produced sixteen ready choices and eight explicit holds. The owner accepted the designated shoe, sandal and toaster comparisons. Their selected files total 955,204 bytes against 2,102,579 source bytes. Local QA inspection records retain their original examiner.

Stopping after the highest passing quality avoided 29 lower-ranked encodes and 7,508,355 diagnostic bytes. Reusing input admission within a single preparation operation reduced one matched local run from 90.74 to 71.80 seconds. Independent comparison found all 155 generated files byte-identical, including every selected output and quality measurement. Standalone verification performs fresh admission. These timings cover one fixed-order pair on the qualified local runtime. The experiment records memory separately. Human labor savings remain unmeasured.

### Protect packaging and adjust the hero frame during marking (2026-11-06)

[Feature Annotation](../FEATURE_ANNOTATION.md) now includes an optional hero frame and protected packaging areas in the same offline marking workflow. Saved partial drafts retain pending corrections. The source-bound return carries reviewed native geometry into Product Feature Graphics.

The eight-photo trial produced sixteen cards. Independent checks found all sixteen PNGs and thirty-two detail assets equal to the canonical outputs, with zero changes across 82,228 protected packaging pixels. A delayed disclosure event exposed a keyboard targeting defect during qualification. The corrected handler passed sixteen independent trusted-input repetitions across desktop and phone, including seven occurrences of the original event ordering. Closing the disclosure also cancelled an active pointer gesture safely. The integrated focused suites passed 201 tests.

### Reuse protected framing for new crop sizes (2026-11-06)

[Protected Photo Crops](../PHOTO_CROPS.md) can seed a new job from validated historical framing when source hashes, native dimensions and orientation match uniquely. Imported marks begin as drafts. Fresh source grants and output decisions bind the new sizes. Reordered photos retain their matching marks, while new, changed or ambiguous photos stay unseeded. Historical version-1 jobs are the supported starting point.

The independent camera trial held all twelve outputs before fresh grants. It then delivered nine selected crops and retained three impossible banner holds. Every finished crop matched an independent full-pixel reference exactly. The comparison images had one channel differing by one code value within the fixed tolerance. Missing or changed history, changed sources and stale selections were refused. The integrated focused suites passed 48 tests. Reuse removed eleven drawing or field-edit actions and five tool-mode clicks in the recorded cold-versus-reuse sequence, retaining three fresh source grants and each finished output review. These are automation action counts.

### Editable native feature-card working sets (2026-11-06)

[Editable Feature Projects](../FEATURE_PROJECTS.md) prepares one to four exact selected feature cards as native working files through `npm run studio:working-files`. A single supervised command verifies the upstream job once and owns its renderer, browser and isolated per-file contexts. The qualified pair contains15layers in C01 landscape and14 in C08 square, including separately editable text, photo plates and vector markers. Each output carries `native-review-required` for the designer's final inspection.

Independent ordinary-editor tests covered text and detail edits, selected vector movement, coalesced keyboard input, Undo/Redo, Save As and normal reopen. All29 native floating-point and sRGB layer resource records returned exactly. Complete exported images had zero changed pixels after Undo/reopen. The corrected working-set package preserves every archive image member and logical model from that independent pair, apart from saved timestamps. Native text and marker rendering retain the explicitly measured differences from the approved flat cards.

An early-cancellation trial exposed a Vite optimizer write racing removal of the private source/cache directory. The corrected lifecycle drains scan, request and dependency-processing work before closing and removing its owned resources. Three independent repetitions of the original acquisition-triggered SIGTERM each exited130 with HOLD. All101 post-exit observations across three five-second windows were clean. The original failure and residual remain preserved. All40 genuine-input working-set tests passed, and25 focused unit tests passed on the integrated tree. The final integrated ordinary npm verification succeeded in43.810seconds and preserved the prepared package.

The earlier same-runtime comparison prepared the pair in39.162seconds versus70.037seconds for two separate invocations. That experiment reduced upstream reconstructions, browser launches and owned servers from two to one while retaining both constructions. The current corrected implementation has separate timing receipts. Qualification is local to the pinned Node24, dependencies, Chromium/Metal and font environment. Concurrent native output still needs qualification after an existing fixed WebSocket-port collision. The independent cleanup correction and output-reuse proof cover the current renderer. Future browser-source changes require fresh source-closure qualification. The app and script TypeScript diagnostics recorded at this native-workflow milestone are resolved in the combined qualification below.

### Browser image-size production and combined qualification (2026-11-06)

[Prepare Image Sizes](../IMAGE_SIZE_PACK.md) brings local named-size production into File and the Project Hub. Supported baseline JPEG and opaque RGB/RGBA PNG files become white-padded PNGs with full source framing. Full HD landscape and portrait are supported. The operator can select all current ready results, remove individual files, inspect Fit or Native views when needed and download the exact selection.

The final frozen combined source is `31228344f085541867d3b98a49b4905bb4e3e969`. The retained 43-photo cohort yielded 129 exact small-size matches to the ordinary CLI. Independent full-size qualification compared six real photographs at five sizes and found all 30 PNGs byte-identical, totaling 14,580,015 bytes. All six above-cap controls were held. Its nine-file selected ZIP reopened exactly. These checks use local image processing with no model request.

Independent ordinary UI runs at 1440 × 900 and 390 × 844 produced 15 ready and 12 held outcomes from nine mixed inputs. Each delivered the exact selected 14 PNGs, totaling 3,555,285 image bytes, before any inspection visit. Eight fixed Fit cases and ten dynamic-resize observations kept the whole image visible. Keyboard selection, validation recovery, processing Stop, completion focus and source/target revocation passed. A separate phone observation confirmed reachable Stop during actual ZIP computation and enabled controls after settlement. Earlier OPFS delivery uses a substituted picker. Real user-chosen external-folder persistence remains open.

The combined browser-source closure contains 2,934 files and 70,406,642 bytes. Fresh native prepare and pristine verify passed in 45.955 and 45.962 seconds. Both editable feature-card archives passed 23 ordinary editor gates. All 29 native F16/RGBA layer records, saved baseline members and semantic sidecars returned exactly, with zero changed exported pixels after Undo and reopen. The original-trigger cancellation smoke exited 130 with HOLD and stayed clean for 33 post-exit observations. All 25 focused lifecycle units passed. Historical native text/marker differences from flat cards remain measured separately, and the package carries `native-review-required`.

Both application and scripts type checks now pass, as does the import-boundary check. The final focused integration suites passed 187 tests. All three ordinary builds pass. Standalone and hosted bundle checks pass with the measured lazy non-Agent allocation. Agentic's non-Agent family also fits, while its inherited Agent-family aggregate remains 105,160 gzip bytes above its separate limit. Seven inherited lint errors, the service section-map check, six inherited UI-contract findings and the prior collision-list test failure remain open. Focused image production and delivery qualification is recorded separately from these repository-wide gates.

Fresh read-only reviews, failed harness attempts, source-preservation records, output comparisons and root visual inspection are retained under `image-size-pack-20261106/qualification/integrated-release` and `editable-bulk-20261106/independent/combined-final` in Photo Editor Research. Publication follows the qualified source through a documentation and test-comment-only release commit.

### Image variant review reservations (2026-11-07)

The host retains the validated working-review binding for reservation accounting
while the provider receives sanitized evidence. An authenticated fake-provider
trial now accepts two distinct candidates and reaches the exact selected output
within its prefunded review and selector holds. All 51 independent service and
registry tests pass, along with both TypeScript gates. The repair fixture also
checks illegal support registration and escape against a valid activation.

The frozen runtime0a2447993af1c64063a9e66277b76087256866b5 passed fresh paired
native preparation, pristine verification and ordinary Save As/reopen/export.
All29 native resource witnesses and saved layer members match prior controls.
Four full exported PNGs have zero changed pixels. Browser source, dependencies
and lifecycle identity support retaining the earlier full edit/history/cancel
proof. Current Chrome bytes are pinned, while historical binary hashes were
unavailable. Fresh read-only Claude source review approved the implementation.
These tests establish reservation, execution and native persistence behavior.
Actual finished-image quality and model routing remain separate qualification
tracks. Private receipts are under variant-review-holds-20261106.

### Layered PSD import and native persistence (2026-11-07)

The bounded source at `1887d2297fdac2f12df0a8dc4cd0829db706541e` adds editable
non-clipped RGB8 composite Levels, complete layer-specific import warnings in
Recent notifications, canonical persisted-mask hydration and deterministic
optional compositor sampler bindings. Composite-only import retains its merged
pixels and identifies omitted adjustments. Supported native projects keep their
layer structure and ordinary editing/history controls.

The pouch baseline changed 536,901 composite pixels after reopening because its
mask reversed vertically. The corrected six-case mask trial completes twelve
exact native cycles, including a legacy archive. Library and recovery checks also
pass. The Branding PSD's black-canvas feedback failure is reproduced on the old
source and corrected. Branding, pouch and an additional bottle design now render
at full size and complete six exact native cycles. All 162 saved raster-member
instances and eight supported mask instances pass independent byte inspection.
Their appearance fidelity remains partial, including background, disc texture,
label and reflection differences from creator-saved references.

The corrected Levels trial covers six analytical positives, one real eligible
design and three explicit negatives. Ordinary Gamma editing, Undo/Redo and ten
save-close-open cycles pass. The hoodie still has major appearance loss, and the
retro design retains material text-effect and shape differences. Their complete
warning lists are inspectable. These are prescribed editor trials. The separate
three-case Terra CLI understanding study supports inspection only. Model-directed
editing, smart-object replacement and a default-model promotion remain open.

Root's final combined focused suites pass 166 tests and both TypeScript gates.
The combined GPU run passes 50 cases. Fresh native working-set preparation and
verification take 42.707 and 41.542 seconds. The two feature cards pass 23 ordinary
UI gates each and retain all 29 native layer resources, saved members and full
exported pixels exactly. Root inspected the full-size pristine and edited cards.
The original-trigger cancellation smoke exits 130 with HOLD and retains 34 clean
post-exit observations. The refreshed source closure contains 2,935 files and
70,417,645 bytes.

All three builds and their mode inspectors pass. Standalone and hosted bundle
checks pass. Agentic's Agent Run aggregate exceeds its budget by 105.15 kB gzip.
Seven lint errors, one documentation section-map failure, six UI-contract findings
and four comment findings match the e94 baseline exactly, with zero new findings.
Changed-file lint, import boundaries, agent parity and automation checks pass.
The native replay records existing Canvas font-stretch percentage and Apple
metadata warnings separately from its zero page/console errors.

Failed fixture, UI-layout and runner attempts remain preserved. The ten-case
Levels runner failed final relative-path bookkeeping after its completed case
checks. Separate verifier/root identity audits pass. The first integrated native
runner accidentally classified warnings as errors. Its failure remains retained,
and an independently reviewed severity-only correction precedes the wholly fresh
passing pair. Source files, source PSDs, licenses and detailed artifacts remain
private under psd-track-20261107 in Photo Editor Research.

Whole-job folder candidate 6b9c45b86 remains private. Its 72-output OPFS and disk
adapter trials match the CLI, with corrected phone controls. A real external-folder
trial is held at the Chrome extension file-upload permission, before source
selection. This source slice excludes that candidate. The next authorized round
targets marketplace image quality, bounded task admission, ordinary correction
and return to the same batch, and exact selected export. Image generation may use
OpenAI as a fallback for Gemini limits under existing authority and capacity.
Planning, reasoning and harness control continue through Codex CLI.

### Native editing release candidate (2026-11-08)

The first release candidate combines exact native text history, completed-publication
recovery, per-layer Smart Object preview export warnings and worker cleanup. It
keeps the later marketplace correction and broader PSD compatibility work separate.

Task Stop claims its generation before notifying subscribers, so reentrant or
throwing observers cannot restart teardown. Startup preserves a queued direction
through reference preparation. Critic inspection checks the allowance on the actual
request, including a repaired request, before collecting more evidence; exhausted
review retains the prior useful candidate and an accurate limitation. Fringe
diagnostics distinguish permission from a real object edge. The menu dependency
and Python wrapper repairs preserve existing behavior and program-space limits.

The consolidated focused run passes all 769 tests across 44 complete files,
including every file that failed the first full release gate. Fixtures now exercise
the existing reconciliation, deadline, capability and crop contracts. Exact call
accounting, preservation and cancellation checks remain; native Base64 behavior is
tested in Chromium and fallback decoding in Node. This evidence does not establish
downloaded-PSD font compatibility or growth beyond cropped text sources.

Wide Start screens place the two batch launchers side by side, preserving their
44 px targets and narrow-screen stack. This keeps Create a Project fully visible
at 1280 × 560. The five-context census passes without changing its baseline;
both phone Start captures remain byte-identical to the preceding run. Related
verification passes 157 tests, and the fresh build stays within every existing
bundle budget.

Fresh native preparation and verification on 727809a72 take 50.225 and 50.066
seconds. The landscape and square cards complete all 46 ordinary UI checks,
including separate text, detail and marker edits, Undo/Redo, and saved-project
reopen. Their combined UI trial takes 91.481 seconds and closes its owned server,
browser profiles and temporary source copy naturally. Original inputs and all
tracked source files remain unchanged. The preceding full gate passed 25,556
unit tests and 496 browser tests before exposing the now-corrected Start clipping.

### Layered native editing integration (2026-11-08)

The published release combines scene-preserving Replace Contents with clipping-aware
layer insertion, stable compositor sampling, and eligible point-text growth and
Fit. These changes aim to keep surrounding layers, native history, text anchors,
and visible compositions intact during ordinary revisions. Embedded-original
retention and native-v7 archive work are outside this candidate. The combined candidate passed quick verification (10,591 tests, 19 existing
skips), 27 supplemental browser tests and 14 real-input process checks. The
working-set trial completed 46 ordinary UI checks, 29 resource checks and 16
exact attributed PNG comparisons. Point-text review covered 44 images,
including 20 glyph oracles and a native second edit with Undo. Replacement
preserved the
scene and native reopen; its first run stopped during a second revision with the
Inspector open, and a separate continuation completed that revision with exact
Undo/Redo. Independent visual review accepted both prescribed raster replacements
and the restored prior artwork, including the surrounding scene and texture. The
published 37062 release passed its full gate: 25,640 unit tests, 105 skips,
214 default and 282 Agent browser tests, five viewport checks, bundle budgets
and a dev boot. GitHub Actions budget limits block remote CI and deployment;
this is not a code-test failure. The continuation does not change the earlier
run’s failure or establish embedded-child or Photoshop fidelity.

### Native original-source retention integration (2026-11-08)

The candidate retains supported embedded Photoshop originals as inert provenance
in native version 7 archives and bounds replacement verification memory. Editing
a preview does not edit the embedded child; older builds may not open version 7.
Quick verification passed 14,407 tests across 1,009 files with 51 skips; the
source-pin check passed 15 real-input tests without skips. A default build took
23.179 seconds and passed unchanged bundle budgets (boot 645.82 kB, install
1458.28 kB). An earlier caller run with explicit false environment flags failed
and remains a diagnostic; it did not require a product fix.

A bag trial retained a 359,568-byte original with one binding through two edits,
Undo/Redo and two version 7 reopens; 13 attributed PNG comparisons were exact.
The previously refused 1,238 × 2,124 pouch replacement completed two edits,
Undo/Redo and initial/final reopens in a 218.835-second verification workflow.
Its 877,049-byte original had two bindings. The recorded document estimate was
386,752,289 bytes and retained history grew from zero to 105,180,480 and then
210,360,960 bytes; the 1 GiB limit was unchanged. These figures are neither a
peak-memory measurement nor isolated operation latency. Saved archive and
mechanics and prescribed reflection visual review passed. The flat-color
reflections remove mirrored print and are not finished client artwork.

A wedding composition passed two preservation cycles in 36.381 seconds, with a
708,353-byte original, one binding and 16 independently exact archive RGBA
resources. The first harness run failed on fresh style IDs; the retained second
run normalized only those IDs and included negative controls. Its gray block was
an opaque fixture under an existing overlay, not a useful client revision. These
trials do not establish embedded-child editing, independent Photoshop fidelity,
model-directed task success or broad memory capacity.

The owner paused the improvement goal and explicitly approved this release using
the completed focused verification. The full gate was interrupted during unit
testing; its partial results are retained and are not a full-gate pass. The
actual `npm run dev` boot returned HTTP 200, then closed its owned process and
port cleanly. The release closeout changes documentation only after the tested
source; further improvement work remains paused.
