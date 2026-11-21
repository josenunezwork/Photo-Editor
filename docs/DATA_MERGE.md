# CSV Data Merge

Produce price, location, offer, card or badge graphics from one reviewed local
PNG design. Each CSV row fills deliberately named text slots. The local command
checks every field, writes only passing PNGs, and reports held rows with their
field and reason. It never changes an editor document, source PNG, source CSV,
font or history, and makes no service calls.

This is a supported **local production CLI**, separate from the Automation panel's
JSON variant queue. The editor build gains no bytes. It uses this checkout's
existing Node, Playwright Chromium and `pngjs` facilities; it adds no dependency.
Use a development checkout with dependencies and Playwright Chromium already
installed (`npm ci` and `npx playwright install chromium` are the existing setup commands;
setup may download packages, production does not). Node 24 is recommended.

## Start with a real design

The starter composes an original Evergreen Market card with permanent brand art
and three variable fields: `store`, `offer`, `price`. Supply a static TrueType font
that you are licensed to use locally. No font is bundled or downloaded. For
example, on a Mac with the installed Arial face:

```sh
npm run data:merge -- example \
  --font '/System/Library/Fonts/Supplemental/Arial.ttf' \
  --out '/absolute/existing-parent/market-example'

npm run data:merge -- prepare \
  --template '/absolute/existing-parent/market-example/template.json' \
  --sample '/absolute/existing-parent/market-example/rows.csv' \
  --out '/absolute/existing-parent/market-design'
```

All output directories must be **new**, with an existing parent. Existing files or
directories are never overwritten. On Windows use an installed `.ttf` path and
ordinary double-quoted paths. The commands do not depend on a shell script.

`prepare` snapshots the background, template and font, checks the first sample
row and creates `proof.png` and `proof.json`. Open the PNG at native size. Check
brand artwork, spelling, hierarchy, spacing and the intended font. Inspect the
proof's literal strings. This is a draft until you choose to approve it.

The command prints an `approval` SHA256. Copy that value into the production
command **after reviewing the proof**. It approves those exact design bytes,
slots, color, geometry, font, sample content, proof PNG bytes, source digest and
renderer environment, for literal text substitution:

```sh
npm run data:merge -- run \
  --design '/absolute/existing-parent/market-design' \
  --approve 'COPY_THE_PRINTED_APPROVAL_SHA256_HERE' \
  --csv '/absolute/existing-parent/market-example/rows.csv' \
  --out '/absolute/existing-parent/market-run-01'

npm run data:merge -- audit --out '/absolute/existing-parent/market-run-01'
```

`run` snapshots the current CSV once. Changing an input during capture is refused;
after capture the run uses only that snapshot. Editing a prepared background,
font, template, proof PNG or proof JSON invalidates the approval. Source, browser,
OS version, architecture or behavior changes require a new proof. The sample is
re-rendered and compared before production or audit. Version-1 prepared packages
are incompatible and receive a re-prepare instruction. Prepare and review a new design to
change any of them. Editing the CSV does not change design authority: only its
literal slot strings and row IDs are admitted.

## CSV fields and names

The starter CSV is UTF-8 (optional BOM), comma-delimited, with standard doubled
quotes inside quoted cells. CRLF and LF are accepted. Trailing physically empty
lines are ignored; interior blank lines, quoted empty records and comma-only
records remain records and are checked. Headers must be exactly
`id,store,offer,price`, in any order, without repeated headers or extra columns.
Every slot is required. Quotes, commas, money strings and leading zeroes are
preserved; there is no numeric conversion or formula evaluation:

```csv
id,store,offer,price
001,Marché du Canal,"Fresh finds, every day",$12.50
002,Café Central,"Weekend special — save 20%","€08,90"
003,"Jo's ""Corner""",Local favourites,£9.95
```

IDs must be 1–48 ASCII letters, digits, underscores or hyphens, beginning with a
letter or digit. Windows device names, path syntax and non-ASCII IDs are held.
Duplicate IDs (case-insensitive, with Unicode compatibility normalization for
duplicate detection) hold every involved row. No row silently replaces another.
A passing ID `001` on data row 1 maps explicitly to `row-0001-001.png`; receipt,
report and audit preserve the original ID and row ordinal. File naming never
uses a template expression or content field. An ID that is unsafe has no output
filename. Source CSV strings beginning with `=`, `$`, braces or markup remain
literal text if their characters fit the admitted repertoire.

## Use your own approved artwork

Export an opaque, noninterlaced 8-bit RGB/RGBA **plain sRGB PNG** with the variable
areas empty. Permanent brand text, photographs, gradients, painted illustration
and texture remain frozen pixels. The CLI does not redraw them. PNGs with ICC,
EXIF, textual, palette or other unsupported chunks are refused rather than
silently changing color interpretation. Re-export a plain sRGB copy for this
workflow; retain your editable source separately. Accepted `sRGB`, `gAMA` and
`pHYs` chunks are CRC-checked and preserved byte-for-byte in proof/output PNGs;
this preserves declared pixel density but is not print/CMYK certification.

Copy the starter `template.json` and change its design properties. It has a closed
version-1 schema:

```json
{
  "version": 1,
  "name": "Counter Offer",
  "width": 1200,
  "height": 800,
  "background": "background.png",
  "font": "font.ttf",
  "slots": [
    { "field": "store", "x": 72, "y": 210, "width": 700, "height": 76,
      "padding": 8, "fontSize": 40, "color": "#123e32" },
    { "field": "price", "x": 72, "y": 414, "width": 700, "height": 170,
      "padding": 8, "fontSize": 112, "color": "#123e32" }
  ],
  "prohibited": [{ "x": 840, "y": 150, "width": 360, "height": 470 }]
}
```

Asset paths are local files explicitly selected by the template author, resolved
relative to the template file. They never come from CSV. The prepared package
copies them to fixed names. A slot binds one lowercase field name to one padded
rectangle, fixed integer font size and opaque RGB color. All slots are required,
inside the image, at least 8 px apart, and disjoint from prohibited artwork.
The whole outside-slot background is protected, even without prohibited rectangles.
There are no image slots, arbitrary SVG, expressions, recipes, URLs, styles from
CSV or native editor command execution.

## Typography, contrast and fit

This release supports a single local **static TrueType outline font** with a
Windows Unicode BMP format-4 cmap. All browser-eligible Unicode maps must be
identical format-4 maps; competing formats or mappings are refused, including
otherwise legitimate fonts with format-12 maps. Variable, color, SVG, collection
and AAT substitution (`morx`/`mort`) fonts are outside this narrow contract.
No font is silently replaced or rewritten. Font bytes and SHA256 are frozen.

The renderer loads exactly one custom FontFace and waits for readiness. Chromium's
`CSS.getPlatformFontsForNode` must report exactly one custom face for the full
string and each distinct visible character at its actual size. Receipts retain
family, PostScript name, glyph count and `isCustomFont` evidence. A missing face,
platform fallback or ambiguous mapping refuses the field. Each nonspace glyph
also needs actual raster ink with at least one coverage byte of 128 or greater;
nonzero font metrics and contour headers alone do not qualify invisible glyphs.

Admitted content is printable ASCII, U+00A1–U+017F excluding soft hyphen, en/em
dash, curly single/double quotes and euro, subject to the selected font's coverage.
Precomposed accents such as `é` are accepted; decomposed combining marks, emoji,
Arabic, CJK, bidirectional controls, tabs and newlines hold the row. The CSV parser
preserves multiline fields, but this renderer explicitly refuses them. It never
normalizes, evaluates or rewrites literal content.

Measure and paint use one **complete native string**, normal kerning, fixed font
size, left-to-right direction and English language. There is no character-by-
character painting, wrapping, shrinking, clamping or truncation. The independent
`AVATAR` comparator verifies both a real kerning difference and exact equality
with native whole-string geometry and pixels.

To prevent a contextual substitution from erasing a currency mark while still
using the pinned face, admission proves that no GSUB substitution can apply to
the actual nominal glyph set. It checks Latin and both default-script tags,
English/default language roots and every referenced feature, with bounded table
reads and coverage expansion. Potential ligatures and other substitutions are
held as `unsupported-font-shaping`; it never disables them and quietly renders
a different style. This intentionally refuses some legitimate OpenType fonts
or strings. Native kerning remains active. General rich shaping, multiple fonts
and arbitrary editor style parity are outside this release.

Every variable slot must have a **verified uniform opaque background** throughout
its declared rectangle. Its foreground color needs a relative-luminance contrast
ratio of **at least 4.5:1** against that background at full coverage, at every font
size. Antialiasing coverage mixes RGB in linear light using the project's sRGB
transfer functions; 128/255 white coverage over black encodes as sRGB **188**.
Mixed backing inside a slot is held, including a same-color patch hiding just a
single digit or currency mark. An entirely invisible or low-contrast field is
held. Art, texture, gradients and muted colors **outside** the variable slots
remain unrestricted and byte-preserved. Use a uniform field panel or another
workflow for typography over mixed artwork; the CLI does not claim per-glyph
mixed-background qualification.

Fit uses complete string advance, native line metrics and actual ink, reserving
a conservative raster fringe. An unclipped scratch surface proves the full ink
stays within the actual padded slot; it does not reject safe hinting fringe only
because a metric prediction differed. Insufficient width or line height holds
the entire row. Emitted PNGs are decoded and compared with the full expected
raster, and all outside-slot pixels must equal the frozen background.

Receipts bind literal strings, nominal glyph IDs, platform-font evidence, glyph
visibility, contrast, line/ink geometry, mask hash and output hash. These are
mechanical fit, identity and contrast checks. They do not prove that arbitrary
custom glyph artwork semantically depicts the intended letters, certify
readability at every delivery size, or grant creative approval. The operator
still reviews spelling, hierarchy, spacing, color and design quality.

## Review, cancellation and recovery

Open `review.html` in the run directory for completed/held/unfinished counts and
row/field exceptions. It contains only escaped local report content and file
links. Every completed PNG has a `receipt-NNNN.json`. Inspect representative
outputs and the widest/longest successful text at native size; machine fit does
not judge emphasis, tone or aesthetic hierarchy. Fix CSV exceptions or redesign
slots, then run into a **new** directory. No output is erased to make a rerun pass.

Ctrl-C or SIGTERM stops between checks/publications. Already published, receipt-
backed files remain valid; the summary marks the rest unfinished. Browser crashes,
CDP/JavaScript failures and timeouts are infrastructure failures, never data
holds. Each renderer operation has a 15-second deadline and disconnect fence;
close is bounded to 5 seconds. PNG publication
uses an exclusive hard link from a fully written temporary file, so it cannot
replace an existing destination. Use a local filesystem supporting hard links.
A forced kill or disk error can leave a `.pending` file or a PNG without its
receipt. Such an orphan is **not a delivery**. `audit` recomputes fit and pixels
from the frozen inputs, verifies receipts and every delivered file, and lists
orphans and unfinished rows. Do not distribute orphans. If the process failed
before `run.json` was written, there are no deliveries and that directory is not
an auditable run; start a new directory.

Prepare, run and audit require the same producer source digest, Chromium version,
operating-system release, architecture, launch flags and behavior fingerprint.
The exact reviewed sample PNG and field proofs must also replay identically. Cross-platform filenames are portable; bit-identical glyph
rendering across different Chromium/platform versions is not promised. Retain
this checkout/environment alongside archived production. Source edits invalidate
old proofs rather than silently blessing a different renderer. Run recovery
replays into a new directory; it does not resume by mutating old output.

Exit codes: **0** all rows completed, **2** held rows, **3** unfinished/cancelled/
failed run or audit orphans, **1** refusal or invalid proof. `summary.json` records
actual wall seconds, bytes and seconds per emitted output. Provider calls and
provider spend are both zero. CLI progress and receipts contain business content;
keep the output folder private as you would the source CSV.

Limits: 1000 rows; 8 variable fields; 256 characters per CSV cell; 1 MiB CSV;
64 KB template; 8 MiB font; 20 MiB PNG; 2400 px maximum side and 4 million decoded
pixels; 16 prohibited rectangles; 8–192 px integer font sizes; 4–64 px padding;
2 million scratch pixels per field, 8192 × 512 maximum scratch dimensions;
1 MiB per sample/row proof (including per-character font evidence);
1 million charged GSUB reads/expanded entries per field; 512 MiB emitted PNGs per run. Rows run serially; at most eight bounded masks, the frozen background and bounded row encode/decode
buffers are retained, independently of row count. No queued image bank
or unbounded output archive is held in memory.

## Focused qualification

```sh
node --test scripts/dataMerge/core.checks.mjs
DATA_MERGE_TEST_ROOT='/existing/evidence/directory' \
DATA_MERGE_TEST_FONT='/licensed/local/font.ttf' \
node --test --test-concurrency=1 scripts/dataMerge/production.checks.mjs scripts/dataMerge/render.checks.mjs
```

The production checks launch one Chromium at a time. They exercise real font
loading, clipped/unsupported holds, frozen input and receipt tampering, decoded
outputs, repeated byte identity, cancellation, failed publication, exclusive
naming and preservation of source inputs. See the
[design and qualification record](../.codex/bulk-data-merge.md) for the retained
original and repair 100-row runs, mutation evidence, timing and limitations.
The original isolated-character qualification is superseded by the repair evidence. This slice does not claim
a new editor UI, broad app gate, print/CMYK certification or paid-service proof.

For the optional 100-row independent qualification, use the same two environment
variables with `node scripts/dataMerge/qualify.mjs`. It additionally requires an
already installed Python 3 with Pillow to cross-check PNG decoding. Neither is
used by `data:merge` production. All generated evidence stays below the supplied
root; each qualification creates a new uniquely named directory.

Private adversarial font fixtures can be supplied through `DATA_MERGE_FONT_CASES`,
a JSON array of `{ "name": "safe-label", "font": "/local/font.ttf",
"kind": "cmap" }` entries for the focused renderer checks. `kind` is one of
`cmap`, `invisible` or `substitution`. These are test inputs only; production has no fixture-specific behavior.
Keep derived fonts and their source/license credits outside Git.
