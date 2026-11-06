# Supplied Mark Visibility

Opt in when a designer supplies dark and light PNG variants and identifies the
whole native regions that matter, such as the symbol and wordmark. At the approved
position and opacity, Studio Assets chooses the qualifying original or holds the
photo with the measurements and a reason. Everything runs locally with the same
zero-provider-call, zero-provider-spend reporting as other Studio Assets jobs.

```sh
npm run studio:assets -- mark --input PHOTOS --logo DARK.png --light-logo LIGHT.png --critical-regions '[{"name":"symbol","x":4,"y":4,"width":60,"height":56},{"name":"wordmark","x":78,"y":12,"width":82,"height":44}]' --min-visibility 1.6 --anchor bottom-right --inset 24 --opacity 65 --out NEW --assume-srgb
npm run studio:assets -- verify --out NEW
```

Use Node 24 and physical paths. The three flags `--light-logo`,
`--critical-regions` and `--min-visibility` are required together. `--logo` is the
dark candidate. Supplying the files authorizes both exact originals for the local
job. There is no artwork hash allowlist: hashes bind what the operator supplied.
The tool cannot establish that two images represent the same brand; the designer
owns that judgment. Both files must have exactly equal dimensions and every alpha
byte must match, including outside the critical regions. Hidden RGB under alpha
zero is ignored. Native geometry, position, alpha and requested opacity are never
changed to improve a score. There is no upscaling, generated or recoloured art.

Critical regions are an inline JSON array of 1–8 nonoverlapping, half-open
rectangles in logo coordinates. Each has exactly `name`, `x`, `y`, `width` and
`height`. Names are unique, start with an ASCII letter and contain up to 48 ASCII
letters, digits, underscores or hyphens. Coordinates are nonnegative integers;
dimensions are positive integers; every rectangle must fit the logo. Touching
edges are allowed. Specify whole critical content, not isolated favorable dots.
Malformed geometry or mismatched artwork aborts the job before output creation.

The requested ratio must be finite, greater than 1 and no greater than 21. There
is no implicit threshold. The qualified watermark recipe uses **65% opacity and
1.6:1**. Other requested opacities retain the existing 1–100% domain but are not
covered by that qualification. Low opacity can legitimately leave both candidates
below the requested minimum. A translucent source photograph is always held;
the tool never invents a white, black or checkerboard production backdrop.

## Measurement and decision

For each candidate and each whole critical region:

1. Include every pixel whose original logo alpha is at least 230, before opacity.
   Require at least 128 such core pixels per region. Sparse or translucent support
   holds, even if a small fragment has excellent contrast.
2. Use the existing linear-light sRGB source-over rule at the approved location.
   Round the final sRGB channels once to their actual output bytes.
3. Linearize the quantized result and original backdrop, calculate luminance with
   weights 0.2126, 0.7152 and 0.0722, then calculate
   `(max(Yresult, Ysource) + 0.05) / (min(Yresult, Ysource) + 0.05)`.
4. Sort all core ratios in the region. Take the nearest-rank 10th percentile at
   zero-based index `ceil(0.1 × count) − 1`. Each region must reach the requested
   minimum. The candidate score is its worst region.

The existing visible-byte-change floor remains mandatory. The higher eligible
candidate wins; if both are eligible and their absolute score difference is at
most 0.03, the photo holds as `contrast-tie`. No eligible candidate produces
`both-below-minimum`; insufficient core membership produces
`insufficient-core-support`. A regionally passing candidate that fails the legacy
coverage floor produces `insufficient-visible-change`, with that distinct guidance.
The proof gives corrective actions and all available
regional scores, support counts, candidate filenames and SHA-256 identities.
A source or placement hold has no contrast measurements because none are justified.

This measures native regional luminance contrast against the source. It is **not
an accessibility assessment or general legibility guarantee**. It does not test
letter recognition, spatial detail, product clearance, semantic logo identity or
visibility after resizing. A lower-tail statistic tolerates isolated outliers;
it can miss a tiny important stroke within an otherwise passing rectangle. Human
native-size review remains necessary. Select appropriate whole regions and
inspect the native proof before release.

## Records, completion and limits

`receipt.json` adds `report.rows[].visibility` only for opt-in rows that were
measured or reached a native placement/source hold. It includes the fixed rule,
requested minimum, placement, both `candidates`, per-region `corePixels`,
`p10Ratio` and `passes`, each candidate's worst `score`, eligibility and reason,
and `selectedArtwork: {variant, name, sha256}` or null. A held row publishes no
production image. Strict jobs with any hold have no `COMPLETE.json`.
`--allow-held` permits an explicit nonempty subset; zero delivered still fails.
Do not distribute an incomplete folder.

Verification reopens and checks both supplied originals and the full photo set,
recomputes scores and selection, and verifies exact generated pixels, proof,
receipt and completion binding. Changed unchosen artwork also invalidates a job.
Legacy mark/trim plans, receipts and output bytes retain their original format
and method; this mode uses `studio-assets-v2-mark-visibility-linear-native`.

Existing [Studio Assets bounds](STUDIO_ASSETS.md#bounds-and-validation) apply.
Both logos count toward byte/pixel limits. Two candidate scans, disjoint region
sorting and source checks reserve additional work before rendering. Only one photo
and one selected output are processed at a time, with logo-sized score buffers;
there is no folder-wide pixel cache. Both logos remain capped at one million
pixels. No resource or safety cap is raised for this mode.
