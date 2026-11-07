# Private offline feature annotation

`studio:annotate` turns a small labelled CSV and a supplied licensed font into a private,
self-contained browser proof. A designer draws two evidence boxes and places two anchors per
photo, confirms the literal visible facts, and downloads a resumable draft. Collection validates
the entire return and produces the existing Product Features job. It never runs the producer,
selects outputs, issues a producer approval, publishes, or calls a provider.

This command is separate from the production editor bundle. Use Node **24** and the existing npm
installation. No new packages, accounts, server, browser storage or online resource are needed.
Keep all generated artifacts outside Git. Each output directory must be new and have an existing
parent. Interrupted directories are not resumable; retain them for diagnosis and use a new name.

## Operator commands

```sh
npm run studio:annotate -- prepare \
  --photos '/local/photos' \
  --rows '/local/example-eight.csv' \
  --font '/local/supplied.ttf' \
  --font-license 'Owner-supplied licensed font; raster output only' \
  --designer 'Designer name' \
  --out '/local/new-annotation-proof'

npm run studio:annotate -- verify --proof '/local/new-annotation-proof'

npm run studio:annotate -- collect \
  --proof '/local/new-annotation-proof' \
  --draft '/local/downloaded-feature-draft.json' \
  --out '/local/new-feature-job'

npm run studio:features -- prepare \
  --job '/local/new-feature-job/job.json' \
  --out '/local/new-feature-work'
```

Each command accepts exactly the options shown, once each. `--help` prints the grammar. There
are no hidden passthrough flags or positional arguments. Input hashes are computed by the CLI;
the operator supplies filenames and literal copy, never photo hashes or JSON geometry.

The authoring CSV is UTF-8 with this exact header and one to eight rows:

```csv
id,photo,title,feature1,feature2
C01,sku-001.jpg,Low-top shoe,Round eyelets,Heel panel
C02,sku-005.jpg,Floor chair,Back panels,Round base
C03,sku-008.jpg,Round table,Slatted top,Curved leg
C04,sku-013.jpg,Open container,Embossed lid,Lid hinge
C05,sku-014.jpg,Drop earrings,Faceted centre,Oval loop
C06,sku-017.jpg,Table lamp,Tapered shade,Block base
C07,sku-021.jpg,Pump bottle,Pump top,Leaf graphic
C08,sku-024.jpg,Handled teapot,Wrapped handle,Curved spout
```

CSV quoting follows the existing data-merge parser. IDs are unique, ASCII, 1–48 characters,
starting with an alphanumeric character and otherwise using alphanumerics, `_` or `-`. Photo
names are safe flat PNG/JPEG basenames, unique under case/Unicode folding. A CSV cell cannot
choose a directory or URL. Titles have at most 100 characters and labels at most 48. The supplied
font must pass the existing static TrueType and glyph-coverage admission. Supply the actual
licence statement; it is recorded and displayed, not inferred or verified as a legal entitlement.
The font is not embedded in the proof or redistributed.

## Browser workflow

Open the printed `file:` URL directly. The page contains checked PNG previews and a fixed inline
runtime, so it works offline. The initial workspace puts the full framed photo in **Fit** on both
desktop and phone, including source whitespace and reflections. Fit uses the available width and
height, with no horizontal or vertical stage scrolling. Product, feature, marking tools and zoom
controls sit immediately above it; the next action appears below it. Progress stays in the compact
header. Save, Load, Finish and the single current save-state readout are in the facts panel beside
the photo on desktop and below it on phone. Long instructions, source dimensions, keyboard nudge
targets and numeric corrections are under the keyboard-accessible **Details** disclosure.

Start in **Pan**. Choose a product and active feature, choose **Mark Box**, and drag around the visible detail. Choose **Place Anchor** and click or tap inside that
box. The numbered mark stays on the photo; a detail preview appears only after its box exists.
Native coordinates are available in **Details · Help and Pixel Corrections**.
Repeat for the second feature. Confirm each label individually, then confirm the product title,
photo identity and both literal facts. The final named attestation is a separate affirmative step.

**Save Draft** works before completion, including a box awaiting an anchor, unchecked
confirmations, unfinished text, pending numeric corrections and selected product/feature. It
exports all intended products. After reloading or reopening the file, use **Load Draft**, inspect
the replacement prompt, and explicitly replace the tab's current work. A malformed, stale or
wrongly bound import leaves current work intact. An asynchronous file read cannot silently
replace edits: replacement always requires a separate decision after validation. There is no
localStorage, autosave or File System Access dependency. “Download requested” does not certify
that the browser persisted a file; check Downloads before closing. The readout changes to
**Unsaved changes** after edits, **Download requested** after a download,
and **Draft loaded** after explicit import. It never claims disk persistence. The unsaved-change
prompt is only a reminder.

**Finish Marking** requires every product, every feature and the named attestation. It downloads
the same draft schema with its finished state. Save an ordinary draft when work is incomplete;
collection refuses partial returns instead of silently making a subset.

All controls work with Tab/Shift+Tab and keyboard activation. **Add Centered Box and Anchor**
provides a keyboard starting point. Choose a nudge target and focus the photo: arrow keys move the
box and anchor, resize its right/bottom edges, or move the anchor. Shift changes the step from one
to ten native pixels. **Native Pixel Corrections** offers labelled fields and an explicit Apply
button as a fallback. Invalid edits retain the last valid geometry and explain the refusal.
Failed fact/product/final checkboxes stay unchecked; their single live feedback region moves beside the attempted control,
receives focus and scrolls into view if needed. Finish and import errors use the same nearby
feedback. No confirmation is inferred from valid geometry or a checkbox attempt.
Typing does not rebuild the focused field. Pending corrections are preserved but must be applied
or reset before confirmation. **Reset This Feature** clears its marks and confirmation.

Fit, native zoom, 2× preview zoom, scroll and orientation changes preserve stored geometry.
**Native Pixels** displays one original pixel per CSS pixel; **Zoom Preview 2×** displays two CSS
pixels per preview pixel. Both retain scroll/pan. Returning to Fit clears both stage scroll offsets.
A resize cancels any pending gesture and returns the tool to Pan before fitting the new viewport;
choose Mark Box or Place Anchor again to resume drawing.
Touch scroll/pinch remains available in Pan. Only active marking sets `touch-action:none`.
Secondary pointers are ignored. Box and anchor gestures commit on pointer-up; pointer cancellation,
lost capture, page/viewport scroll or resize cancel a pending gesture. Escape cancels and returns
to Pan. A start in white padding is refused with “Mark inside the photo”; it is never clamped into
a convincing mark. A box started inside may end outside, visibly clipped to the source boundary.

Changing title, label, geometry or pending corrections clears the applicable feature/product and
final confirmations. Confirmations bind edition, source, preview, exact current text and geometry.
They are cross-field assertions, not signatures: an operator can edit a return and construct matching
assertions. The tool cannot authenticate a person, prove that a gesture occurred, or prove that
someone inspected a photograph. QA author confirmations are not customer decisions.

## Coordinates and the handoff

The host admits and decodes one original at a time through the unchanged strict image path. EXIF,
unsupported colour metadata, animation and transparent photographs are refused. It neither rotates
axes nor asks the browser to decode the original differently. A square preview is at most 960 px
per side and at most half the longest source side. Its uniform scale is
`min(previewSide / sourceWidth, previewSide / sourceHeight)`. Placement uses the existing
`planFit` integer translations. Linear-light preview rendering, PNG encoding and pixel checking
reuse the existing modules.

The dashed frame shows the actual placed photo support, including white source pixels. The SVG
`getScreenCTM()` describes the painted image content, including CSS letterboxing, zoom and scroll.
A small rational inversion combines that matrix with the fixed host placement and the exact
source/preview size ratio before rounding native edges. This avoids an inverse-matrix floating-point
error expanding an exact integer boundary by one pixel. Device pixel ratio is never multiplied into this mapping. Left/top box edges round
down; right/bottom round up. Anchors identify the pixel containing the point (`floor`) and render
at that pixel's centre. Native boxes are half-open; right and bottom are exclusive. Browser
pointer coordinates are interpreted as their observed decimal values and rounded outward; use the native readout/correction fields when
an exact boundary is required.

The existing producer's constraints remain authoritative: integer coordinates, internal anchors,
at least 24 px per evidence side, at most 20% of source area, disjoint boxes and separated markers.
The shared incomplete-state validator reports these before confirmation; collection additionally
calls the unchanged `parseRow` and `parseJob`. Valid marks can still yield downstream layout,
text-fitting, projected-marker, crop or readability holds.

Preparation writes `manifest.json`, one bound PNG per row, `index.html`, and `COMPLETE.json` last.
The manifest binds a random edition, exact original CSV bytes/hash and rows, source hashes/lengths/
native dimensions, preview hashes/lengths/dimensions/placement, font identity/licence, designer, and
fixed authoring/consumer dependency identities. Verification and collection reconstruct the
manifest, previews and HTML, check an exact inventory, and re-read sources/font/CSV around the
operation. A changed implementation requires a fresh edition for new work; it does not authorize
rewriting an existing draft’s edition, digest or confirmations. Duplicate JSON keys, extra keys,
wrong editions/rows/sources/previews, changed dimensions/transforms, forged confirmation flags,
unsafe text/paths, missing anchors and incomplete finished states fail closed. These are local
integrity bindings, not a signature against an attacker replacing every trusted input and seal.

### Existing editions and the matching generator

An existing saved draft remains usable with its **original generated HTML proof and matching
generator**, with the original source/font/CSV files intact. The standalone HTML already embeds
its runtime. Do not replace its HTML with a freshly generated page or edit its manifest. New Fit
proofs refuse an old-edition import with an explanation and preserve current work; the CLI refuses
a proof whose implementation fingerprint differs. There is no automatic migration or re-signing.

The initial `qualification/implementation/proof-v1` and its `browser-v1` drafts were generated by
commit `f21aeb6b850154387c0d2a374de3d05c17ffc152`. To finish that work, reopen that proof, Load Draft,
then collect using an isolated checkout of that exact commit with its matching dependencies and
Node 24. The original `astra-feature-annotate` worktree was used to verify and collect the untouched
old finished draft during Fit qualification. Its edition and assertions were preserved. For another
proof, retain its actual generator revision and dependency set; this commit is not a universal
legacy reader. A stale-proof CLI refusal’s “re-prepare” instruction means fresh authoring in a new
edition, not rebinding an older draft. Use the matching generator when continuing existing work.

Collection writes only:

- `job.json`: the ordinary version-1 `editorial-v1` producer job, with factual designer flags
  derived from the explicit completed assertions.
- `overlay.html`: a regenerated private overlay and native-coordinate readout.
- `annotation-receipt.json`: input/implementation bindings, native geometry and authority limits.
- `COMPLETE.json`: the authoring-handoff inventory and hashes, written last.

The job, drafts, source photos, font, annotation proof and overlay remain private. Inspect the
handoff overlay, then use the ordinary producer's prepare, native/400 px proof review, exact target
selection, publication and verification. Only its selected final PNG package is deliverable. No
producer `approval.json`, output capability, review digest or client ZIP is minted here. This edition collects feature boxes and anchors. To specify an exact-white hero frame or protect lettering from callouts, use the separate optional fields in the [Product Feature Graphics job](PRODUCT_FEATURES.md).

## Bounds, costs and qualification

Limits: 64 KiB CSV; 1 MiB draft/manifest; 1–8 products, two features each; 32 MiB per photo;
16 million source pixels; 256 MiB aggregate selected originals; 8 MiB supplied static font;
32 MiB aggregate PNG previews; 64 MiB self-contained HTML. Existing decode/resample work and memory
limits also apply. Reads use the existing no-symlink, single-link, bounded descriptor/path identity
fences. New outputs are disjoint from input/proof roots, outside Git, exclusively created and never
automatically cleaned up. The source photo directory is flat; unrelated entries must still pass
its metadata/file-size admission.

There is **no provider charge**. Cost is local CPU time, transient decode/render memory, disk for
private previews/HTML/receipts, and designer attention. Collection regenerates the checked previews,
so its cost is more than JSON parsing. Ordinary producer rendering is a separate cost. The command
reports measured machine elapsed milliseconds for prepare/collect; those are not human authoring
times or speedup claims.

Focused checks (Node 24; no full landing gate):

```sh
npx tsc --noEmit -p scripts/featureAnnotate/tsconfig.json
npx eslint scripts/featureAnnotate --no-cache
PRODUCT_FEATURES_FONT='/local/supplied.ttf' npx vitest run scripts/featureAnnotate --maxWorkers=1
```

The font variable enables the real host workflow tests and is never committed. Browser tests launch
local Chromium against `file:` pages with networking offline. They exercise painted-image mapping,
letterboxing, native/fit/zoom, DPR2 touch, orientation, clipping/padding, keyboard steps, cancelled
anchors, pending text/caret, reload/import and a delayed file-read replacement race. Contract and
host tests cover tampering, partial completion, inventory, source/font substitutions, links,
interruption, no overwrite and fresh retry. No production editor gate is implied by these tests.

The actual eight-shot qualification artifacts live outside Git under
`Photo Editor Research/feature-markup-20261106/qualification/implementation/`. They distinguish
machine-dispatched trusted browser input, machine setup scrolls, QA factual assertions, separate
producer subset review, and customer decisions (none). Native reference geometry is declared
before replay; no coordinates or photo hashes are typed into the authoring controls. Exact gesture
counts and machine elapsed times belong in those receipts. No human completion time is measured.
Central README/script indexes and release notes remain the integrating root's responsibility.

The Fit follow-up evidence is in `qualification/fit-first/` under that same research root.
`proof-02/index.html` is the new eight-photo demonstration; `viewport-02/` contains plain current
viewport screenshots (1440 × 900 and DPR2 390 × 844), all-eight frame/overflow measurements and
nearby invalid-product feedback. Desktop C01 begins at y=175.98 px and ends at y=798.98 px; phone
C01 begins at y=221.19 px and ends at y=589.19 px. Headers measure 40.80 px and 38 px. Both show
the whole shoe and reflection, with zero stage overflow. The PNG bytes, native dimensions and
source placement match the prior proof for all eight products. No source was cropped or altered.
`browser-02/` retains actual exported drafts, genuine C01 mouse and C04 touch plus keyboard
marking, unfinished reload/import, and a fresh completed eight-row return. `geometry-02/` records
30 rational-oracle cases across Fit/native/2×, letterboxing, phone and landscape phone.
`QUALIFICATION.md` in that directory records the final commands, downstream exact selection and
legacy workflow evidence. These are local machine-driven browser checks, not a human timing study
or release approval. Root owns publication and the central indexes.
