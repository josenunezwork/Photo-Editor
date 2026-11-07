# Editable feature projects — local working sets

Choose one to four exact approved feature-card targets and prepare their individually
editable native `.gimpshop` working files in one local command. The version 3 working-set
path uses the corrected bounded native editor from the qualified combined source. It
starts its own dedicated loopback server and closes it before completion. No editor
revision or manually started dev server is needed for this path.

Use the qualified Node 24.20.0 and npm 11.20.0 installation and installed Playwright Chromium.
The retained approval digest comes from the independent source review; computing a new
digest does not approve replacement work. Use a new destination outside Git with an
existing parent. The command supports a single target with the same grammar.

```sh
npm run studio:working-files -- --help
npm run studio:working-files -- prepare \
  --work WORK --approval APPROVAL.json --digest RETAINED_APPROVAL_SHA256 \
  --select C08:square,C01:landscape --out NEW_WORKING_SET
npm run studio:working-files -- verify \
  --work WORK --approval APPROVAL.json --digest RETAINED_APPROVAL_SHA256 \
  --select C08:square,C01:landscape --project NEW_WORKING_SET
```

The direct supervised route remains `node scripts/featureProjects/workingSet/cli.mjs`
with the same arguments. Prepare and verify through the same entry route: its provenance
is bound in the receipt. Direct `cli.ts`/`vite-node` calls and arbitrary npm lifecycle
routes refuse. The original `studio:feature-projects` alias is unchanged.

The new directory contains one archive and one private inventory per selected target,
plus a version 3 `PREPARED.json` envelope binding the exact subset. Its status is
`native-review-required`. Open each finished file and review its editable text, photos
and vector markers before delivery. Share the reviewed working archives and keep source
photographs, approval, font, environment, private inventories and QA variants private.
`verify` reconstructs the pristine prepared files. Review subsequently edited designer
files through the ordinary editor and its save/reopen workflow.

Each phase verifies the complete upstream job once, then constructs and calibrates only
the selected files sequentially. One native Chromium process serves fresh disposable
browser contexts, each closed before the next target. This isolates document state,
history, local storage and transient fonts. Source, approval, output and code fences run
before completion. The command closes its private profile, server, page contexts and
optimizer cache on success or failure; interrupted directories are incomplete and require
a new destination. A preparation error after output creation leaves `HOLD.json`; early refusals create no
output. Verification never rewrites an existing working set.

The server uses a private, read-only copy of a fixed SHA-bound local source set, including
all production editor sources, configuration and lock. Package identity preserves every
non-script field and property order, including resolution maps. Only unrelated npm scripts
may vary; the `studio:working-files` command must be exact and its pre/post hooks absent.
The private renderer package retains that ordered metadata with an empty scripts object.
The supervisor records the checked package version (`0.0.0` in this qualification) and
passes it explicitly to Vite in both supported routes. It refuses injected Node/dynamic
loader options, unsupported npm settings, dotenv files and nearer executable package
scopes. Its worker uses the checked absolute `vite-node.mjs` with the same Node binary.
The command also hashes actual installed runtime dependency files, rather than trusting package metadata or a self-reported Git
revision. Original and served source plus dependencies are checked before/after work.
The local dependency artifact is intentionally exact: an unqualified installation refuses
and needs fresh qualification. No automatic installation or dependency update occurs.
Only the same-device, CDP-confirmed Metal path and calibrated installed Arial Bold are
admitted. Network requests are restricted to the owned loopback origin; service workers
and external editor modes are disabled. SwiftShader remains held.

Limits are four distinct exact targets, at most 16 layers and 17 archive members per
file, 128 MiB compressed/expanded per archive, 8 MiB per expanded member, 1 MiB native
manifest, 4 MiB inventory and 512 MiB aggregate archives. Original producer input and
work caps remain. Duplicate, ambiguous, unapproved, missing or nonunique selections,
unsupported keep-clear heroes, changed source/geometry/font/backend, tampered native
members and partial outputs refuse. Every archive member, native sidecar, placement,
pixel resource and receipt is checked; no flattened substitute or fake sidecar is used.

C08 square retains 14 layers and C01 landscape 15, including separately editable
“Round ” and “eyelets” text. The prior strict native history and flat/native distinctions
below remain in force. Complete native export equality is never inferred from flat PNG
equality or a store-only hash. Qualification results and measured command efficiency are
retained privately under `editable-bulk-20261106/qualification/normal-entry`; the normal
CLI grammar is `editable-bulk-20261106/briefs/normal-entry-cli.txt`. Earlier source-qualified
results remain under `qualification/working-set`.

## Current npm entry qualification

The PSD integration at `1887d2297fdac2f12df0a8dc4cd0829db706541e` refreshes the
reviewed source closure to 2,935 files and 70,417,645 bytes. Fresh ordinary npm
preparation and verification passed in 42.707 and 41.542 seconds on the pinned
local runtime. The new pair retains all 29 native layer resources and the prior
pristine images exactly.

Both files passed 23 ordinary-editor gates in a fresh replay, including text,
detail and vector edits, Undo/Redo, Save As, actual Close Document and distinct-ID
reopen, and a second text revision. Complete exported images and saved resources
return exactly. Root inspected the full-size pristine and edited designs. The
historical flat/native text and marker differences below remain separately measured.

The first replay harness accidentally counted console warnings as runtime errors.
Its failure remains retained. An independently reviewed severity correction keeps
every warning separately and restores the historical runtime-error classification.
The wholly fresh pair records zero page or console errors. Canvas font-stretch
percentage and Apple metadata warnings remain documented product findings. The
original-trigger cancellation smoke exits 130 with HOLD and has 34 clean post-exit
observations. Private evidence is under psd-track-20261107/qualification/integrated-native-01
and integrated-native-02. These timings describe one local sequence.

The cleanup-qualified implementation is `df9ab0caa3b209af40f34742af38f445997cadfc`.
Its source and dependency manifests bind the exact local renderer and installed runtime.
The qualification covers C01 landscape and C08 square, with 15 and 14 editable layers.
Each normal command reconstructs the eight-source upstream job once, owns one native
Chromium process and server, and closes two isolated target contexts.

Independent ordinary-editor testing on the normal-entry implementation exercised text
edits, detail movement, vector-anchor editing, coalesced keyboard movement, Undo/Redo,
Save As and normal reopen. All 29 native floating-point and sRGB layer resource records
returned exactly, and complete exported PNGs after Undo/reopen had zero changed pixels.
The cleanup correction produced the same archive members and logical models, apart from
saved timestamps. Its actual native imports and full exports match those independent
controls exactly. The separately measured flat/native text and marker differences are
retained in the historical fidelity section below.

Early native-acquisition cancellation exposed a dependency-optimizer shutdown race.
The corrected lifecycle drains its scan, request crawl and discovered processing work
before removing the invocation directory. Three fresh independent runs used the original
native-acquisition signal trigger. Each exited with HOLD, and the owned process, profile
and run directory were absent throughout the additional five-second observation window.
The original failed residual and all preceding evidence remain preserved. All 40 focused
working-set tests passed with genuine retained inputs.

A fresh corrected pair took 44.003 seconds to prepare and 42.013 seconds to verify in the
recorded local run. These timings include owned resource cleanup and cover one sequence
on the qualified machine. The earlier matched two-single versus one-pair experiment is
recorded below. Concurrent resource ownership was checked separately. Simultaneous
native output throughput still requires qualification because the retained parallel
attempt encountered an existing fixed WebSocket-port collision.

Private evidence is retained under `editable-bulk-20261106/independent/normal-entry-final`,
`qualification/early-cancel-cleanup` and `independent/cleanup-final`. These records identify
source, approval, installed dependencies, renderer, font, output hashes and scope.

## Historical working-set measurements

On source `6f0bfb9922b295e5017b6000a9651eb14fcfda62`, the retained matched local sequence
took 70.037 seconds for C08 and C01 prepared in separate invocations, versus 39.162 seconds for both in one invocation: a 44.1% elapsed
reduction, exceeding the prospective 20% target. Both paths owned their server and used
the same exact input, source, dependencies and measured environment. Full producer
reconstructions, native Chromium launches and owned servers each decreased from two to
one. Selected construction/calibration remained two. Final two-file verification took
38.570 seconds. These are one sequence's measured wall times, not statistical throughput
or human labour estimates; the historical manually started server is excluded.
The preceding pre-supervisor sequence was 40.196 seconds for the pair versus 72.123 seconds
for two singles. Both sequences remain historical source-labeled evidence; neither is a
matched control for the current npm entry.

All native PNG members and logical structure matched both new single-file runs and the
original pilot archives. Only archive saved timestamps differ. The final set retains C08's
14 layers and C01's 15. Raw commands, source hashes, measured counts and per-member
comparisons are in the private qualification directory. Peak sampled process RSS was
similar for prepare; no peak-memory saving is claimed. Samples sum shared pages and are
not physical RAM or an editor memory-policy measurement.

The writer replayed both final archives through the ordinary corrected editor. All 29
layer resources retained exact native texture bytes and sRGB bytes through the checked
text, detail-position and vector-anchor histories. C08's title and label were exercised;
C01's existing lettering was resized and restored. Save As and normal reopen preserved
content, and full native PNG exports after Undo/reopen matched exactly. These are writer
checks, not root's independent review or permission to publish. The pristine outputs
remain pixel-identical to the pilot's native outputs, with its separately disclosed
flat/native differences unchanged.

Terminal SIGINT/SIGTERM reach a small Node supervisor. Its detached worker receives a
checked cancellation message, keeping library signal handlers from exiting before
cleanup. Shutdown drains the owned server’s dependency scan, request crawl and
discovered optimizer batches before closing Vite and removing its private source/cache
directory. A failed drain or close retains that directory and reports the cleanup error.
Cancellation never removes another invocation’s directory. Real early-acquisition and
post-first-file cancellation checks require HOLD without completion and no owned native
profile or server cache. Earlier failed cancellation trials remain in private evidence.

## Historical single-target qualification

The original `npm run studio:feature-projects` grammar and executable modules remain
unchanged. Version 2 envelopes retain their original producer/editor qualification; they
are not silently upgraded or re-signed as version 3. Replay sealed historical files from
the original qualified checkout (`6234b6f44`) with its original source work, retained
approval, dependency installation and frozen `e5c23…` editor. The newly rebound producer
cannot reconstruct older producer receipts. The historical manual-server commands,
measurements and holds below describe that original qualification only; they are not
performance baselines for the new automatic-server path.

This opt-in companion builds genuine native `.gimpshop` working files from one
explicitly selected, retained, reviewed `studio:features` target. The local
qualification covers C08 square and the designer-framed C01 landscape on the
specified Chromium/Metal editor. It does not approve new rows, publish files,
or claim automated bulk designer handoff. Root retains independent replay and
publication. The protected producer and editor internals are unchanged here.

The ordinary editor must include the separately owned vector fix at
`e5c23fea3afbaca3077632a70ce76536dc58b2fe`. Serve an immutable checkout/archive of
that revision on a dedicated loopback port with its own dependency cache. The
companion checks the served editor-store source SHA before and after work. It
never implements or compensates for the vector fix. The exact source SHA is
`146c87e5939a952ae2cc1199bf48326b08f72822d7e0a03f558a65e835413a8c`.

### Actual commands

Use Node 24, existing npm dependencies and installed Playwright Chromium.
Every destination must be new, outside Git, with an existing parent. Quote paths.
`--select` accepts exactly one `ID:square` or `ID:landscape`; comma lists are refused.

```sh
npm run studio:feature-projects -- prepare \
  --work WORK --approval APPROVAL.json --digest RETAINED_APPROVAL_SHA256 \
  --select C08:square --font-face Arial \
  --editor-sha e5c23fea3afbaca3077632a70ce76536dc58b2fe \
  --backend metal --editor-url http://127.0.0.1:PORT --out NEW_PROJECT
npm run studio:feature-projects -- verify \
  --work WORK --approval APPROVAL.json --digest RETAINED_APPROVAL_SHA256 \
  --select C08:square --font-face Arial \
  --editor-sha e5c23fea3afbaca3077632a70ce76536dc58b2fe \
  --backend metal --editor-url http://127.0.0.1:PORT --project NEW_PROJECT
```

Use `C01:landscape` in a separate invocation for the second composition. The
operator supplies the separately retained approval digest. A self-computed digest
of a replacement approval is not a human review. Each invocation regenerates and
verifies the complete protected producer work before constructing its one target.
No implicit row approval, inferred frame, batch loop or cross-job selection exists.

`prepare` writes the native archive, a private `inventory.json`, and finally
`PREPARED.json` with `native-review-required` status. Completion means construction
and integrity passed, not that a designer inspected it. `verify` reconstructs the
pristine native project and compares all archive members, pixels, sidecars,
geometry, environment and receipts. It is not a verifier for subsequent user edits.
After a successful ordinary editor replay, distribute only the selected working
archive; keep inventories, source photos, font, proofs and QA variants private.

### Editable contents and geometry

C08 has 14 native layers: three separate photo plates, seven text layers including
badge numbers, and four vector layers for background, rule and markers. C01 has
15 because the approved two-line “Round eyelets” label is represented by two
editable native text layers retaining the exact substrings, including the space.
There is no flattened reference layer covering edits. Native text uses Arial,
weight 700, and explicit normal stretch. Markers contain editable vector paths.

Photo plates are exact, pre-resampled 1:1 rasters at their approved placement.
They move independently; new source crops require original-job regeneration.
C01 reads the actual source-bound frame, repeats the producer's opaque-white
outside-frame scan, crops only the hero, and checks the original-to-canvas mapping
against the tagged plan. Both details retain their original crop coordinates.
The tested frame discards 2,362,800 exactly opaque white pixels; source product and
reflection pixels remain. No geometry is guessed from an image or target ID.

Native `heroKeepClear` targets, including C07, currently refuse explicitly. They
need separate native protected-pixel qualification. This hold preserves the
approved geometry; the companion never regenerates substitute marker positions.
Other ready targets can be prepared only within these two template grammars and
still require their own native UI and visual review. Two measured products are
not evidence for arbitrary products or an unattended designer batch.

### Font, backend and fidelity boundaries

The constructor uses the ordinary target Chromium channel with persistent private
profiles, device scale 1, and explicit WebGL flags. CDP must report the requested
renderer. The local UI runs use full Chromium in headless mode with the actual
editor UI and hardware compositor, not the headless-shell software renderer.
`metal` is the qualified local path: Chromium 149.0.7827.55, ANGLE Metal, Apple M5
Pro. The software producer continues to verify the approved flat PNG;
new native text is authored through the real editor's own rasterizer in the same
hardware configuration as its edit/replay test.

Before private font calibration, CDP identifies installed `Arial-BoldMT` as a
non-custom face for every authored original string/size, the authorized C08 trial,
and bounded glyph sentinels. Installed
and supplied faces must match every measured alpha pixel and advance without
clipping. The actual native rasterizer additionally compares installed and
supplied face RGBA exactly, including the authorized C08 “Handle wrap” QA string.
The supplied font exists only transiently in private calibration, never in an
archive. No global platform/font assumption or font redistribution is made.

The initial Metal attempt retained a HOLD because it compared native hardware
alpha with the software producer mask and found one alpha pixel differing by one
level. The corrected calibration compares both faces through the same native
renderer/backend. The approved software mask difference is separately bounded
and reported; it is not relabeled byte identity. Native history gates remain
exact source equality and exact complete export equality, without tolerance.

Local measured pristine differences from approved flat PNGs:

| Target | Text pixels / maximum channel difference | Marker edge pixels / maximum | Other pixels |
| --- | ---: | ---: | ---: |
| C08 square | 864 / 2 | 582 / 151 | 0 |
| C01 landscape | 831 / 1 | 646 / 109 | 0 |

All differences are localized to native text or marker edge footprints. Both
complete detail plates, uncovered hero pixels, and C08's printed teapot lettering
match the approved flat PNG exactly. Fitted 400 px and native-size comparisons
were visually inspected. Native marker antialias differs from the producer's
hard-edged scalar leader; these pristine differences are separate from replay.

On Metal, ordinary UI edits restore every source resource and the entire PNG
exactly through Undo/Redo/Undo and Save As → download → normal reopen → PNG export.
C08 uses “Wrapped handle” → “Handle wrap” as the explicitly authorized private QA
trial, Detail 1 X +12 and one selected marker endpoint X +6. C01 retains all copy;
its native text size changes 56 → 55 → Undo, plus the same detail and endpoint
trials. Saved QA variants are not approved client copy. Normal import remaps
document/layer IDs and asset paths; saved timestamps, active selection and viewport
also change. Comparisons remap identities and compare object structure, not JSON
property order. Sources and intended content remain exact.

`--backend swiftshader` is available only as a diagnostic control. The full
Chromium SwiftShader transfer of the Metal-authored C08 preserved source hashes,
but its post-Undo export changed 91 pixels by one displayed level; its pristine
export differed from Metal at 821 pixels by one level. It is a **strict composite
HOLD**, not a qualified delivery backend. The historical headless-SwiftShader
pilot and its hardware replay's 1,258 partial-RGB text-pixel HOLD remain preserved.
No text-history fix or general cross-backend equivalence is claimed.

### Integrity, limits and checks

The companion delegates source/font/job/review/approval verification to the
unchanged protected producer. Its separate fingerprint binds executable companion
sources. Input identity fences, source SHA, manifest SHA, original producer
fingerprint, approved PNG SHA, and approval bytes are checked before completion.
Duplicate decoded JSON keys and invalid UTF-8 approvals are refused. Generated
native manifests must have exact canonical bytes before fields are used, then
match reconstructed structure. Symlinks, hardlinks, extra files, existing outputs,
forged work and unapproved selections refuse. No in-place overwrite or resume.

One target, at most 16 layers / 17 archive members, 128 MiB compressed/expanded
archive total, 8 MiB per expanded member, 1 MiB manifest, and 4 MiB private inventory
are the native limits. Fixed template dimensions are 1200 × 1200 and 1600 × 1200.
The producer's tighter source, font, decoder, sampling, job and aggregate caps
remain in force. Work is sequential per invocation. SIGINT/SIGTERM are checked
between bounded operations and before the final receipt; failed/unfinished folders
must be retained and retried to a new destination. A private HOLD is not completion.
Browser network requests are restricted to the explicit loopback editor origin;
service workers are blocked. No provider calls, new dependencies or hosting.

Focused TypeScript, ESLint, grammar, archive parser, structural equality and real
retained-work admission tests cover this companion. Repository quick verification
still stops on the baseline app TypeScript diagnostics outside this scope; no
full repository gate or remote publication is claimed. Local receipts, actual
commands, frozen editor, pristine/edited/saved/reopened archives, screenshots and
exact pixel comparisons are under `editable-bulk-20261106/qualification/replay-qualified`
outside Git. `briefs/cli-final.txt` records the actual gold paths and commands.

The local scope is two independently editable compositions, not a measured human
labour saving. Each includes a title, two labels, three photo plates, two leaders,
four badges, four numbers, a background and a rule. Timings include full producer
reconstruction and shared-Mac load; no human authoring duration was measured.
