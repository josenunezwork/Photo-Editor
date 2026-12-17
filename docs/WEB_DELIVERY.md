# Local Web Delivery

Produce native-size web derivatives from an explicit list of approved sRGB PNGs. This local command-line workflow adds no editor/browser application graph, dependencies, provider calls or host encoders. It writes fresh private evidence, lets an operator inspect an exact subset offline, and copies only accepted variants into a client folder and ZIP.

There are two output modes:

- **Original PNG:** retain the exact source bytes when an admitted input fits its cap. Lossless artwork, including transparent artwork and hidden RGB, uses only this mode in v1.
- **Photo JPEG:** explicitly designated opaque photos exceeding their caps get up to four native-size JPEG trials using the byte-pinned Rust/WASM encoder (jpeg-js 0.4.4 when it cannot load). Policy `web-delivery-v3` writes optimised Huffman tables (same quantised data, identical decoded pixels, about 15-20% fewer bytes); v1 and v2 keep standard tables. The encoded frame must actually be 4:4:4. No crop, resampling, implicit downsampling, alpha flattening or colour conversion occurs.

Artwork that exceeds its cap stays held. Text, graphics and price cards must be designated `lossless-artwork`; content and filenames never automatically turn them into photos. A photo containing an exact protected region may also remain held. WebP, alternative codecs and lossless PNG optimization require separate qualification and are absent here.

## Ordinary repeat use

Use an installed **Node 24** on `PATH`. The installed codec bytes must match the qualification pins. All destinations must be new directories, outside input, prepared and review trees. Store working evidence privately, outside your client delivery location.

```sh
npm run web:delivery -- intake \
  --studio /absolute/finished-studio-mark-batch \
  --max-bytes 400000 --out /absolute/job-input
```

Intake runs the existing `verifyAssets`, checks this was a mark job, reads only its delivered PNG rows, calculates stable IDs and SHA-256 values, and retains the report and receipt hashes. Its manifest defaults to `photo`; each supplied mark inspection box becomes a named photo ROI. It prints `inputPin` and a private input proof. **This technical verification grants no operator or client approval.** A stale upstream batch refuses; the tool does not silently bypass its verifier.

Review `job-input/index.html` and `input.json`. Adjust caps, roles or ROIs if needed. If editing the manifest, calculate a new pin with `shasum -a 256 /absolute/job-input/input.json`. Keep the pin separately. Passing it to prepare explicitly authorizes the exact listed input file/hash, cap, role, sRGB assertion and regions for local preparation.

```sh
npm run web:delivery -- prepare \
  --manifest /absolute/job-input/input.json --input-pin INPUT_SHA256 \
  --out /absolute/job-prepared
```

Preparation defaults to **first-passing**: it attempts qualities 98, 95, 92, 88 in that order and stops only after a candidate passes every quality check and its actual byte cap. Every higher eligible rank must be evaluated. Lower ranks after that winner are explicitly **not attempted**, with no file or test status. A held photo still gets all four eligible trials. Errors abort without a completion seal.

Within that one prepare operation, the completion checker retains the initial full input admission instead of reconstructing the same upstream studio job twice. This private context binds the exact manifest path, content pin and physical file identities. Completion still rereads and hashes the manifest and every input, checks all prepared files and the canonical scope, and runs source, upstream, inventory and final-seal fences. It retains only bounded metadata, never decoded pixels. It has no CLI option, wire representation or persistent cache. Every later standalone check, review, publish or verify performs full external input admission and quality replay, including legacy v1 and current v2 artifacts. A failed or stopped prepare cannot pass its context to a retry; use a fresh output directory.

For complete diagnostic comparisons, use the same command with `--profiles all`. `--profiles first-passing` explicitly selects the default. These modes select identical outputs under the same quality rule; all-profiles retains extra lower-ranked diagnostics. Neither mode skips a rank based on an earlier candidate's size. The printed result reports the mode, actual JPEG encode count and lower ranks not attempted; source retention and source/role holds produce no JPEG encodes.

Keep the returned `scopePin` outside the prepared folder. `index.html` lists ready candidates and explicit holds. It initially loads zero images. Each trial has its own private blind A/B page with fitted, native 1:1, named-region and worst-tile views. Reveal identifies source/candidate, exact hashes, actual byte count, cap, quality measurements and rejection reasons. Native views are one image pixel per CSS pixel at browser zoom 100%; operating-system display scaling is a separate concern. Links, disclosure controls and scrollable native views work by keyboard, at mobile widths, and offline.

```sh
npm run web:delivery -- review-subset \
  --prepared /absolute/job-prepared --scope-pin SCOPE_SHA256 \
  --ids 001-mark,007-mark,010-mark --out /absolute/job-review
```

Use the exact IDs printed in the manifest, with no spaces in the comma-separated list. This creates a portable **private** proof containing only the requested rows and their trials. Keep its returned `reviewPin` separately. Open its `index.html`, inspect every accepted candidate at fitted and native size and in all regions, record your name, notes and local QA or operator decisions, then use **Save Local Decisions**. It never preselects acceptance. Reject an obvious defect even when metrics pass. Client consent is neither inferred nor recorded.

```sh
npm run web:delivery -- publish \
  --review /absolute/job-review --scope-pin SCOPE_SHA256 --review-pin REVIEW_SHA256 \
  --decisions /absolute/decisions.json --out /absolute/job-delivery

npm run web:delivery -- verify \
  --delivery /absolute/job-delivery --delivery-pin DELIVERY_SHA256
```

Retain the `deliveryPin` printed by publish. Verify with that external value, not a value newly read from a possibly changed receipt. Share only `job-delivery/public/` or `job-delivery/client.zip`. They contain exactly the accepted image variants; no source previews, HTML, notes, manifests or private receipts enter either. The ZIP is a deterministic stored archive verified byte-for-byte against its exact entries, without unbounded decompression. Keep the original source, manifest, prepared and review trees for subsequent verification.

CLI output reports actual machine seconds, per-row measurements, actual encode/decode seconds, worker peak RSS, output counts and bytes. It does not estimate designer time. A technical `ready` candidate is not a visually accepted delivery.

## Raw manifest

An independently authored raw manifest is supported through the same prepare command and retained input pin. Paths must be absolute local PNG paths without traversal. IDs and output-name stems are lowercase ASCII letters/digits/hyphens, at most 64 characters, with no extension. IDs, names and paths must be unique under Unicode normalization and case folding.

```json
{
  "version": 1,
  "kind": "web-delivery-input",
  "studio": null,
  "rows": [
    {
      "id": "portrait-01",
      "name": "portrait-web",
      "path": "/absolute/approved/portrait.png",
      "sha256": "REPLACE_WITH_64_LOWERCASE_HEX_CHARACTERS",
      "colorSpace": "srgb",
      "maxBytes": 320000,
      "role": "photo",
      "rois": [
        { "name": "Skin and eyes", "kind": "photo", "x": 337, "y": 537, "width": 380, "height": 385 },
        { "name": "Protected mark", "kind": "exact", "x": 10, "y": 10, "width": 40, "height": 20 }
      ]
    }
  ]
}
```

`rois` may be empty. Coordinates are integer source pixels. `photo` ROIs require the photo-detail floor; `exact` ROIs require every decoded straight RGBA byte to match, including RGB beneath zero alpha. The explicit `colorSpace: "srgb"` assertion is the operator's qualification of untagged sources. It does not override incompatible metadata.

The existing strict `graphicsPack` admission checks full PNG structure and CRCs: static, noninterlaced, 8-bit grayscale/RGB/palette/alpha types only, with supported palette/transparency metadata. It permits `sRGB` and `pHYs`; ICC, gamma/chromaticity/HDR profiles, orientation, APNG and unknown chunks remain held. No metadata is discarded to make a source pass. Transparent photo inputs hold; eligible lossless artwork can retain its entire admitted PNG byte-for-byte within cap. Even metadata-unqualified byte copies are deliberately held in v1.

## Frozen quality rule

Trials run at qualities **98, 95, 92, 88**, at most four true encodes and trial decodes per row. The normal mode evaluates the complete prefix through the first passing choice; `--profiles all` evaluates all eligible profiles. All attempted sizes are measured; no monotonicity assumption or early size-based exit is used. The highest numeric quality satisfying every bound wins. Verification decodes saved bytes again; it never re-encodes or chooses a different output. When the original PNG fits, there is no redundant encode.

The reference is the approved native PNG's original straight decoded pixels. RGB PSNR is `10 log10(255² / MSE)` over stored sRGB RGB sample values, with no gamma linearization or alpha weighting. Equality is the JSON string `"Infinity"`, never a nonfinite numeric value.

| Check | Frozen floor |
| --- | --- |
| Whole-image RGB PSNR | ≥38 dB |
| Every named photo ROI | ≥35 dB |
| Every exact ROI | Exact RGBA equality |
| Every nonoverlapping 16 × 16 tile, including clipped edge tiles | RGB PSNR ≥30 dB |
| Every individual channel of every tile | PSNR ≥27 dB |
| RGB PSNR on source edge pixels | ≥32 dB |
| Maximum absolute RGB sample error anywhere | ≤64 |

A source edge pixel has an absolute RGB sample difference of at least 32 from any four-connected neighbor. The edge score pools only those source pixels; an empty set scores equality. Tiles start at `(0,0)` and exhaustively cover the image. The report includes the worst RGB tile and worst channel tile. This catches local damage diluted by white backgrounds; it does not certify image quality. Chroma edges, ringing, gradients, fine textures, skin, dark detail, text and marks still require visual review.

New scopes bind `web-delivery-v3` (v2 and v1 stay verifiable), the exact numeric QC values, stored-sRGB straight-RGBA reference, exact hidden-RGB ROI rule, native geometry, 4:4:4 sampling, actual-byte cap check and search mode in their policy identity. Verification dispatches only complete recognized identities and regenerates the attempted prefix from saved bytes; missing higher trials, extra lower files or false skip records refuse. No tolerance or admission bound changes between modes.

Previously sealed `web-delivery-v1` scopes retain exhaustive replay and byte-identical proof generation. The current verifier supports their original scope, review and delivery pins without rewriting or re-signing artifacts. Review and decision schemas remain version 1. Use the ordinary `verify --delivery OLD_DIR --delivery-pin RETAINED_OLD_PIN`; never derive replacement approval from a new mode or reuse an old review pin for a new scope. The original producer at `46249775e` also remains in Git for historical verification.

The prospective qualification policy lives outside the repository in the experiment's `qualification/implementation/POLICY.md`. Its thresholds are not tuned after seeing failures. Different byte caps are different input scopes requiring a fresh reviewed manifest and prepare run.

## Bounds and refusal behavior

| Resource | Limit |
| --- | --- |
| Rows / named ROIs per row | 32 / 4 |
| Native dimensions / pixels | 8192 per side / 8,000,000 pixel ceiling; both resource checks apply |
| Aggregate native source pixels | 240 million |
| Source or encoded image buffer | 32 MiB |
| Aggregate source / private generated image bytes / client bytes | 512 MiB / 1 GiB / 512 MiB |
| Planned working set | `256 × pixels + 96 MiB`, at most 2 GiB |
| Worker V8 old-space / checked RSS | 768 MiB / 2 GiB |
| JSON / child response / child log buffers | 4 MiB (30,000 tokens; depth 8) / 256 KiB / 64 KiB |
| Row deadline / command deadline | 180 seconds / 30 minutes |

The effective per-photo maximum under **both** pixel and planned-working-set checks is **7,995,392 pixels**: `(2 GiB − 96 MiB) / 256`. The 8,000,000-pixel ceiling is independently unchanged; it does not override the tighter working-set check. No cap is raised. Passing admission does not guarantee that a pathological image completes within runtime limits.

A fresh disposable Node process handles each row; only one runs at a time. It does not retain a decoded bank. The working-set estimate is a separate admission ceiling, not an OS memory reservation; V8 has its own allocation cap and RSS is checked between synchronous codec phases. A worker failure, cap violation or timeout fails closed and cannot seal a deliverable.

Ordinary unsupported image/metadata/quality/byte-cap cases become explicit per-row holds while ready siblings remain available. Identity, structure, duplicate decoded JSON keys, unknown fields, case collisions, path escapes, symlinks, hardlinks, stale pins, counterfeit bytes/records, missing/extra files and incomplete outputs refuse. Approved source file identity and source-directory snapshots are retained; even rewriting identical source bytes invalidates the prepared scope. Original inputs are never rewritten.

A file named `STOP` in an input source directory, studio root, prepared/review/output root, or SIGINT/SIGTERM stops the command. Workers check between trials and the parent polls during synchronous encoding. `COMPLETE.json` is written last with source and finished-tree fences; failure retracts only the marker owned by that operation. A leftover folder is diagnostic evidence, never resumable. Use a fresh output after resolving the cause.

Pins are integrity bindings under the operator's separately retained scope, not identity signatures. Someone who replaces both the artifacts and all independently retained pins is outside this local trust boundary. A local QA decision must be labelled as such; it is not a customer's approval.

## Early-stop technical qualification

The local evidence is retained at `<research-root>/web-delivery-20261106/qualification/early-stop/`, separately as prospective `POLICY.md`, exact `commands.jsonl` and `pins.json`, `parity/` with independent digests and Pillow metrics, machine `.time` logs, and `visual/` with screenshots and local model QA decisions. `REPORT.md` records the measured outcome and limits. Original implementation evidence and the designated three-image human proof at `qualification/implementation/studio-review-02/` remain preserved.

On the frozen 24-photo, 400,000-byte-cap marked batch, normal prepare performs 63 encodes versus 92 with `--profiles all`. All 16 choices, native dimensions and bytes match, as do complete metrics and bytes for every common attempted file; eight photos remain held. The omitted 29 lower-ranked diagnostics account for 7,508,355 JPEG bytes and 29 comparison pages. In one serial matched pair, all-profiles took 108.17 seconds and first-passing took 100.18 seconds (7.39% less wall time), below the prospective 15% target. Combined user/system CPU fell by 8.01 seconds. This supports the measured count and disk reduction, not a general 15% speed promise or human-labor estimate. Fixed upstream/source verification, row workers and exhaustive held-row checks remain in place.

On November 6, the owner accepted the three designated shoe, sandal and toaster comparisons in the retained proof. Those selected outputs total 955,204 bytes, compared with 2,102,579 bytes for their source PNGs. The private owner-response record binds the exact proof and its three IDs. Command decisions retain their actual local QA examiner and inspection history. Every other image still needs its own visual decision before delivery.

## Same-operation admission qualification

The subsequent evidence is in `<research-root>/web-delivery-20261106/qualification/admission-reuse/`: prospective policy, source freeze, exact commands, phase timings, standalone verification and independent byte/metric comparisons. It uses the same retained 24-row manifest and first-passing mode. All 155 generated files, the complete scope, every attempted metric, all 16 selected variants and all eight holds are byte-identical to both the matched baseline and the earlier first-passing result. The scope pin is unchanged. That efficiency experiment reused existing technical evidence. The owner subsequently accepted the three designated trial comparisons described above.

One serial matched pair measured **90.74 seconds before and 71.80 seconds after** (18.94 seconds / **20.87% less complete-prepare wall time**), meeting the prospective 15% target. Full admission calls fell from two to one, with their combined time falling from 33.71 to 17.72 seconds. Combined user/system CPU fell by 22.54 seconds. The five source-fence calls remain, as do the source hashes, prepared-content checks and normal independent replay. There are no further encode-count or disk savings: both runs retain 63 JPEG trials and 88,208,246 prepared bytes.

This is a single fixed-order pair on the same local runtime, with an identical external timing hook. The prior 100.18-second result came from a different run and is not the matched baseline. Worker time also varied; the complete wall reduction cannot all be attributed to admission reuse. Peak worker RSS and peak memory footprint did not improve. No general speed, memory or human-time saving is claimed. The measurement applies to this frozen input and runtime. The subsequent three-image owner response is recorded separately from the technical measurements.
