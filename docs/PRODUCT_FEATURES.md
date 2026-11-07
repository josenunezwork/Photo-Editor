# Product feature graphics

`npm run studio:features` creates secondary product gallery cards from one approved local photograph, one literal product title and exactly two designer-marked visible features. The fixed targets are landscape **1600 × 1200 px** and square **1200 × 1200 px**. Landscape uses a right detail rail; square uses a two-column footer. By default the complete original photo is uniformly fitted. An optional designer-approved hero frame can exclude only proven, exactly opaque RGB white margins; rotation, retouching, recolouring and background removal remain unavailable. These are not marketplace main images.

The producer reuses `graphicsPack` strict image admission and linear-light resampling, the existing offline Chromium/TrueType text renderer, and the checked filesystem readers. There are no provider calls, new dependencies or editor-bundle changes. All photos, font bytes, source annotations and review records remain on this machine.

The [offline Feature Annotation UI](FEATURE_ANNOTATION.md#optional-hero-layout) can author explicit
hero frames and protected areas from the original photo without typing JSON or source hashes.
Its separate scope approvals remain subject to every producer check and output review below.

## Commands

Use local Node 24 and the repository's installed dependencies and Chromium. Generated work must stay outside Git. Every destination directory must be new and its parent must already exist. Quote paths containing spaces.

```sh
npm run studio:features -- --help
npm run studio:features -- prepare --job /local/designer/job.json --out /local/work
npm run studio:features -- verify --work /local/work
npm run studio:features -- review --work /local/work \
  --digest EXACT_REVIEW_SHA256 --select C01:landscape,C01:square --out /local/approval
npm run studio:features -- publish --work /local/work \
  --approval /local/approval/approval.json --digest EXACT_APPROVAL_SHA256 --out /local/stage
npm run studio:features -- verify --work /local/work \
  --approval /local/approval/approval.json --digest EXACT_APPROVAL_SHA256 --published /local/stage
```

Open `work/proof.html` before review. Each ready target has a clickable native PNG, a 400 px display check, an annotated source and exact crop bounds, transforms and real text metrics. Both target outcomes are independent. Review requires the exact digest displayed in the proof and prints the separate approval digest required by publish; it binds the complete review and the selected subset. It never implies that the operator actually looked at the images. The operator must perform visual review.

For an intentionally partial job, add `--partial` to **prepare**. If any target is held, **review** also requires `--ack-holds`. All holds remain visible in the proof and bound to the review digest. Without both acknowledgements no subset can be approved from a job containing holds. Held targets cannot be selected.

`stage/client/` and `stage/client.zip` contain only selected full PNGs. Source images, font, job, feature evidence, private proof and plans are excluded. The stage-level `COMPLETE.json` is an operational hash receipt, outside the client package. Deliver the `client/` directory or ZIP, not the private work directory.

## Closed designer job

Paths are local absolute paths or safe paths relative to the job file; parent traversal is refused. Photos are filenames in one flat directory. Use the actual lowercase SHA-256 of each photo and font. Unknown fields are refused. Literal strings are never shortened or rewritten; wrapping preserves the original substrings. Each row needs a unique ASCII id (case-insensitive).

```json
{
  "version": 1,
  "photoRoot": "/local/photos",
  "font": {
    "path": "/local/fonts/approved.ttf",
    "sha256": "REPLACE_WITH_64_LOWERCASE_HEX_DIGITS",
    "licensed": true,
    "license": "Designer-supplied licensed font for raster output; no font redistribution"
  },
  "designer": {
    "name": "Designer name or reviewed-fixture reference",
    "attestation": "literal-visible-features-only",
    "approved": true
  },
  "typography": "editorial-v1",
  "rows": [{
    "id": "C01",
    "photo": "shoe.jpg",
    "sha256": "REPLACE_WITH_64_LOWERCASE_HEX_DIGITS",
    "title": "Low-top shoe",
    "approved": true,
    "features": [
      { "label": "Round eyelets", "verified": true,
        "anchor": { "x": 1036, "y": 1400 },
        "region": { "left": 960, "top": 1325, "right": 1120, "bottom": 1475 } },
      { "label": "Heel panel", "verified": true,
        "anchor": { "x": 1610, "y": 1530 },
        "region": { "left": 1510, "top": 1455, "right": 1720, "bottom": 1655 } }
    ]
  }]
}
```

The example coordinates require their original photo and are illustrative elsewhere. Coordinates use encoded source pixels, origin top left, half-open rectangles `[left, top, right, bottom)`. Each anchor must be inside its evidence rectangle. Regions must be disjoint, at least 24 px on each axis and at most 20% of the source area. Overlapping evidence, coincident anchors and insufficient projected marker separation are held. Only strict opaque PNG and baseline JFIF JPEG input admitted by `graphicsPack` is accepted; orientation metadata, unsupported colour interpretation and transparency are held.

### Optional explicit hero frame

A JSON row may add this single optional field. The designer chooses the rectangle in **original native pixels**, with half-open edges `[left, top, right, bottom)`. This example is authorized only for the exact C01 shoe hash shown:

```json
"heroFrame": {
  "sourceSha256": "0057a732e17b6abaa652e3c83c258c743929e663f6fe96a92ca810d4d7efa106",
  "approved": true,
  "bounds": { "left": 0, "top": 1200, "right": 1969, "bottom": 2560 }
}
```

The frame's hash must equal the row's verified original-file hash, and its explicit approval joins the row and designer approvals. All four edges must be safe integers, in bounds, with positive width and height. Both complete evidence rectangles and their anchors must remain inside. Null, malformed, mismatched, unapproved and evidence-cutting frames hold both targets; an absent field retains the full-photo behavior. Unknown frame fields, paths, thresholds or background options are refused.

Before rendering each hero, the admitted decoder's full-resolution raster is scanned outside the requested box. **Every discarded pixel must be exactly `[255,255,255,255]`**, matching the fixed white hero well. A single channel of 254, faint reflection, shadow, transparent pixel or uncertain boundary refuses that frame. No threshold, inferred subject boundary, automatic rectangle, source rewrite or broader edit authority exists. A frame that cannot meet the existing no-upscale, detail-enlargement, marker, sampling or memory limits holds the affected target. The source dimension/decode caps still apply to the complete original; framing cannot admit a larger source. The scan counts toward cumulative work and memory admission includes the retained original raster.

Only the hero uses the window. Its uniform mapping is recomputed as `output = wellOrigin + fitTranslation + (originalPoint - frameOrigin) × scale`. Original feature coordinates, detail crop calculations, literal copy and downloaded-source provenance remain unchanged. The proof shows the frame and exhaustive discarded-pixel count, source hash and exact RGBA condition; the full-source annotation adds a purple dashed frame. The manifest hash, regenerated plan, review digest and selected approval bind the frame and its proof. Changing a frame requires fresh prepare, visual review and approval. `ready` still requires the operator to inspect the larger hero and pointers at native size and 400 px.

The CSV format remains unchanged and has no framing column. Use a newly approved JSON job for explicit framing.

### Optional explicit hero keep-clear regions

A JSON row may separately request `heroKeepClear`. This restricts intentional hero overlays; it does not authorize input-image edits, infer artwork, create feature claims or choose a hero frame. The following bounds apply only to the independently approved 2000 × 2000 px source SHA shown. Any admitted photo can supply its own approved native rectangles.

```json
"heroKeepClear": {
  "sourceSha256": "fa9e84b3b23f0809e662926b4b1f193482f3bef160ac719a4f71f7996b017e78",
  "approved": true,
  "regions": [
    { "id": "C07-text-upper", "bounds": { "left": 770, "top": 905, "right": 1230, "bottom": 1180 } },
    { "id": "C07-text-lower", "bounds": { "left": 770, "top": 1470, "right": 1230, "bottom": 1710 } }
  ]
}
```

Each request needs its own exact source SHA and explicit `approved: true`, in addition to the row and designer approvals. It contains one to eight regions, each with a unique case-insensitive ASCII id (1–48 letters, digits, `_` or `-`, starting with a letter or digit) and positive, safe-integer half-open native bounds. Every rectangle must fit the verified original source and, when present, the separately approved hero frame. Missing, false, malformed, out-of-bounds, stale or unknown-field instructions hold that row's targets. Contradictory JSON keys, including escaped equivalents, are refused before output creation. A full-frame or anchor-covering protection can be structurally valid but impossible to render; it holds the target instead of clipping a protection or suppressing a feature. CSV retains its exact seven-column grammar; use JSON for this optional scope.

The original features, anchors, evidence and detail crops remain fixed. Protected rectangles and anchors use the same original-to-output mapping after optional framing and uniform fitting. The protection path tries at most 12 positions per marker (four corners and four side positions at each of two offsets) and 144 pairs. Badge centres must remain within four badge widths of their anchor. Farther alternatives, routing detours, text shrinking, feature removal and forced movement of other rows are unavailable. A candidate must clear all supplied rectangles, other feature evidence, the other badge and leader. Both leaders' full strokes must remain separated. Every target has its own result; failure to find a usable local pair produces a private hold.

Checks cover the actual integer-rounded **square badge**, including its border, white fill and contained number glyph, plus the complete 4 px leader halo and external text ink bounds. A conservative half-output-pixel guard accounts for raster centres and rounding; even boundary grazing is refused. The final raster also compares every output pixel centre mapping into each protected native box against the pristine source-placed hero before any intentional overlay. All four RGBA bytes must match exactly; no tolerance or white-overlay exception is used. This equality is relative to the existing admitted linear-light resampling, not a promise that scaled pixels equal unscaled JPEG samples. Protected-pixel comparisons count toward the existing work cap.

The private source preview adds magenta dashed protection boxes. The private proof records the exact requested scope even for held rows. Ready plans additionally record source dimensions/SHA, projected boxes, checked pixel spans, clearance/search limits and exact pixel-equality counts. The manifest, implementation fingerprint, regenerated geometry/proof, fresh review digest and selected approval bind this scope. Changing even one native coordinate requires a fresh preparation and approval; old approvals do not apply. Public packages still contain only the exact selected final PNGs.

**Omitting `heroKeepClear` uses the original renderer and marker placement.** Existing PNG pixels and native detail crops remain unchanged. This does not allow a new producer to verify an old sealed delivery: preserve the original producer, plan and approval and verify them together without re-signing. The C01 frame and C07 protections may be on different rows, as in the eight-photo qualification. There is no OCR, automatic text recognition or external-service call. The bounded supplied rectangles protect the entire artwork regions regardless of their contents; they do not turn existing packaging words into new product facts.

Instead of `rows`, the manifest can supply `rowsCsv` and `rowsCsvSha256`. The CSV has exactly these seven columns in order:

```text
id,photo,sha256,title,approved,feature1,feature2
```

`approved` accepts exactly the lowercase literal `true` or `false`. Explicit `false` keeps that row on hold; blanks, other spellings and surrounding whitespace are refused. Each feature cell is a JSON object with `label`, `verified`, `anchor` and `region` as above, escaped using ordinary CSV doubled quotes. A feature's explicit `verified: false` also holds that row. CSV cells are bounded to 256 characters by the shared parser. Headers must be seven separate fields in the exact order above; a quoted comma cannot combine two headers. Malformed CSV, unknown columns, duplicate/case-colliding ids, unsafe names and paths are refused before output creation.

JSON input must have unique decoded keys in every object. Contradictory or repeated `approved`, `verified`, coordinates or other fields are refused, including Unicode-escaped spellings of the same key. The same rule applies inside either CSV feature cell. A later `true` never overrides an earlier `false`. Ordinary whitespace and unique escaped keys remain valid. Jobs and feature cells use the existing strict `studioProof` parser with its 30,000-token and eight-level nesting limits, in addition to the existing byte/row/cell limits. Duplicate input is refused before any output directory is created, including for partial jobs.

`editorial-v1` explicitly selects the fixed typography: supplied font at 72 px landscape / 64 px square for titles, 56 px / 42 px for feature names, dark ink on a quiet neutral background. No fallback font, automatic shrinking or inferred title is accepted. Labels may wrap onto two lines in landscape; square labels use one line. Text that cannot fit at these sizes holds only that target. At 400 px display width feature type is 14 px in both formats. This is a geometric type-size statement, not an automatic human readability guarantee.

## Source detail and review boundaries

Each detail crop starts from its approved evidence rectangle, expands to include context and fits a reserved rail/footer frame. It keeps the complete evidence box visible and never upscales source pixels. Its scale must exceed the hero's by at least 1.35×, and its area cannot exceed 35% of the source. The plan exposes original integer crop bounds and the uniform original-to-output transform (`x' = scale × x + translateX`, likewise for y). Hero scale is uniform and at most 1. Numbered badges are offset from evidence with short outlined leaders; crossing leaders or interference with the other evidence are refused.

The designer supplies the facts and source markings. The program validates the instruction structure, geometry, literal text, font coverage, image format and deterministic pixel output. It cannot authenticate gemstones, establish materials, verify certifications or infer performance. A conservative list of non-visual/promotional terms is held, including “Certified diamond”; that list is not a universal semantic classifier. Never treat a syntactically accepted attestation as independent factual verification.

Inspect the title, both labels, all pointers and crops at native and 400 px widths. Inspect low-contrast paper products, lettering, tall objects and busy backgrounds. The original photograph may contain blank headroom or reflections. An explicitly approved hero frame may remove only exactly opaque white margins under the checks above; all product, reflection and other nonwhite pixels remain. More variable framing and autonomous subject trimming are outside this producer. The **240 × 180 px** stress fixture is deliberately unsupported; the CLI has no arbitrary target-size option. Earlier research fixture goals remain prospective QC.

Local keep-clear qualification lives under `product-callouts-20261106/qualification/keep-clear/` outside Git. The eight-photo job combines the separately approved C01 frame with C07's two frozen rectangles. Only the two C07 full PNGs differ from framed e86; all other 14 PNGs and every native detail crop are byte-exact. The separate no-protection preparation reproduces all 16 framed e86 PNGs and target plans exactly. The independent C07 scalar oracle reports zero channel error on all 82,228 protected output pixels. Both C07 aspects were inspected at native size and in actual 400 CSS px Chromium views; packaging words are uncovered, while the smallest source lettering retains its existing scale. The selected local release contains only C01 and C07 in both formats. This is local producer qualification, not a full repository gate or independent human product authentication. See the external `HANDOFF.md`, `PIXEL-PARITY.json`, `INDEPENDENT-C07-PIXELS.json` and command receipts for the exact producer, selected digests and machine limits.

## Integrity and limits

Prepare reads each admitted row's source once, reuses that decode for both targets and records the actual source decode count. Text rendering, PNG round-trip checks and regeneration have separate costs. The measured prepare wall time is exploratory when other local work shares resources; it is not a claimed labour saving. Human photo inspection, literal copy approval and marking precede generation.

The job is bounded to 100 rows / 200 targets, 1 MiB manifest/CSV, 32 MiB per photo, 8 MiB font, 512 MiB aggregate flat photo directory, 2 GiB generated work, and 256 MiB selected PNGs for staging/ZIP. Image dimensions, decoder memory, per-target sampling work and cumulative sampling work have additional bounds. Jobs exceeding a ceiling fail rather than quietly dropping rows. A smaller reviewed batch is required.

Symlinks, hardlinked input files, special files, path traversal, case/Unicode filename collisions, existing outputs and output-under-input directories are refused. File descriptor and pathname identities fence reads; directory snapshots surround each pass. Source/font/manifest hashes and producer fingerprints are checked again. Verification, review and publish regenerate every candidate and compare the full pixels, encoded PNG bytes, geometry, text metrics, annotated evidence and proof. A saved plan's claimed hashes are never sufficient by themselves. Changed sources, changed producers, extra files, forged plans, tampered outputs and altered approvals require a new preparation/review. Earlier sealed work is verified with its exact original reviewed producer and original inputs. Keep that producer available (the initial release is `71ef7f87d`); the new producer deliberately refuses its old fingerprint. Never rewrite an old plan, completion or approval to make it look newly signed. A fresh unframed preparation preserves the default card pixels, but has its own producer binding and review digest.

The implementation fingerprint includes the strict parser's actual `scripts/studioProof/contract.ts` bytes as well as the fixed renderer and dependency identity. Preparation completion and approval JSON use that strict parser and fatal UTF-8 decoding. Generated plans are deeper and larger than authored jobs: they retain the existing 16 MiB read limit and must match the producer's exact canonical JSON bytes **before any saved field is used**. Duplicate keys, alternate escaped spellings and noncanonical bytes fail this check; the full reconstruction check still follows. Publication completion remains an exact byte comparison against the reconstructed receipt. No receipt can choose executable code or bypass regeneration.

### Verify a prior completed delivery

Keep the original work folder, original approval and published stage, unchanged source/font/manifest files at their bound paths, and a clean checkout of the matching reviewed producer with its locked dependencies and local Chromium. The saved implementation digest is a content fingerprint, not a Git SHA and not a producer selector. Use the recorded producer SHA from the delivery's qualification/handoff to choose the checkout. Do not copy new producer modules into it or rewrite old pins. With Node 24 on `PATH`, run only verification from that checkout:

```sh
cd /local/checkouts/matching-producer
npm run studio:features -- verify --work /local/prior/work \
  --approval /local/prior/approval/approval.json \
  --digest ORIGINAL_APPROVAL_SHA256 --published /local/prior/stage
```

For the sealed initial delivery, the matching producer is `71ef7f87dc376b975bc31e57f52c948b2f15288a`; the original approval digest is `401b06518839c2f1cec0546530d1df038127b68b4c783d4dc683be4dd606595d`. Its `release-work`, `release-approval/approval.json` and `release-stage` are under `/Users/josenunez/Projects/Photo Editor Research/product-callouts-20261106/qualification/implementation/`. The nearby preliminary `final-work` has a different producer fingerprint and does not verify with that committed producer. The framed delivery uses producer `e86fed10e3c5570b4ef3f43852111e1d6e8f2630` and its separate original records under `qualification/framing/`. Preserve both histories. Verification does not issue a new approval or retrospectively repair ambiguous creator inputs.

The input-repair qualification demonstrates the initial delivery command below using an archive of the exact reviewed producer (including a matching audit of its committed source fingerprints), local Node 24 and the installed locked dependencies. It regenerates and verifies all 16 published files with the original approval. `commands/old-sealed-matching-producer.json` records success; `commands/old-new-producer-refusal.json` records the expected refusal by the repaired producer. An archive has no Git metadata, so Vite may print a Git-identification warning; it does not change verification. Run from the matching producer checkout or archive:

```sh
prior_delivery='/Users/josenunez/Projects/Photo Editor Research/product-callouts-20261106/qualification/implementation'
npm run studio:features -- verify --work "$prior_delivery/release-work" \
  --approval "$prior_delivery/release-approval/approval.json" \
  --digest 401b06518839c2f1cec0546530d1df038127b68b4c783d4dc683be4dd606595d \
  --published "$prior_delivery/release-stage"
```

A producer change requires fresh prepare, inspection, exact-digest review and selected publication before claiming a new delivery. Integrating a newer campaign renderer can change this fingerprint even if the same PNG pixels result. Such integration needs fresh product-feature QA and the campaign producer's own compatibility checks; an old approval cannot authorize a new producer. Local input-repair qualification receipts live under `product-callouts-20261106/qualification/input-repair/` outside Git.

### Campaign dependency binding

`io.ts` binds an explicit runtime source closure rooted at `productFeatures/cli.ts`, plus `package-lock.json`. It includes the completion path `campaignEditions/core/io.ts` → `producerRuntime.ts` → `renderIdentity.ts`, the actual dynamic `dataMerge/render.mjs` renderer, its font/shaping dependencies, CSV parser, image decoder and native read fences. `implementation.process.test.ts` checks the list against value imports and the existing constant-bound dynamic imports; a new reachable source requires a deliberate list update. Missing source bytes fail closed. Prepare fences and saved verification use the same implementation digest and retain full regeneration checks.

Unrelated commands, docs, tests and campaign installation tooling are outside that closure. Regular `studio:features` operates without the campaign fixed loader; this binding grants no campaign runtime authority and adds no loader override or execution hook. An installation-writer-only change needs no feature rebind. If mechanical integration changes any reachable executable source, root must repeat fresh feature qualification. The `fb58629b0` selected delivery remains bound to its original producer and approval; this producer refuses its old plan. Local rebind qualification, all-16 PNG/detail/geometry parity and fresh selected C01/C07 review records live under `product-callouts-20261106/qualification/campaign-dependency-rebind/` outside Git.

SIGINT/SIGTERM stops between bounded operations, closes the private renderer and leaves no valid completion for the unfinished operation. There is no in-place resume or overwrite option. Restart into a new output directory; incomplete folders cannot be reviewed or published. Keep the failed folder for diagnosis. A completed run is verified against current inputs before reuse.

Scoped checks:

```sh
node node_modules/typescript/bin/tsc -p scripts/productFeatures/tsconfig.json
node node_modules/eslint/bin/eslint.js scripts/productFeatures
PRODUCT_FEATURES_FONT=/absolute/licensed-font.ttf node node_modules/vitest/vitest.mjs run scripts/productFeatures/contract.test.ts scripts/productFeatures/io.test.ts scripts/productFeatures/keepClear.test.ts scripts/productFeatures/implementation.process.test.ts scripts/productFeatures/workflow.process.test.ts
```

Repository index, central plan and changelog integration remain owned by the coordinating root; this feature owns only `scripts/productFeatures/`, this document and the dedicated package script.
