# Editable feature projects — bounded local qualification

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

## Actual commands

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

## Editable contents and geometry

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

## Font, backend and fidelity boundaries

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

## Integrity, limits and checks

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
