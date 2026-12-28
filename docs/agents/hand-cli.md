# Retouching one photo by hand from the command line (`npm run hand`)

Run `npm --silent run hand -- guide PHOTO "WISH" --out-dir FOLDER` first. It prints the guide, writes a picture of the photo with its `seen`, and numbers the places it finds when the wish names a stain, a dark face, a missing shadow, lost color or a thin line; an everyday wish then takes one `play` and two looks. The guide text: it is the single source of truth for tools, coordinates (`seen`), fields and stopping rules. This page lists the CLI flags and sidecar rules that sit around it.

## Commands

| Command | What it does |
| --- | --- |
| `npm --silent run hand -- guide [PHOTO ["WISH"]] [--out-dir FOLDER]` | Prints the complete guide (under 800 words) with one worked example per tool, and with a photo does the first `look` as well. |
| `npm --silent run hand -- look PHOTO --find KIND [--out-dir FOLDER]` | Numbers the places of one kind: `stain`, `"dark face"`, `"missing shadow"`, `"lost color"` or `"thin line"`. A plan picks one with `{"what": KIND, "pick": NUMBER}`. |
| `npm --silent run hand -- look PHOTO [--out FILE] [--box x,y,w,h] [--draft[=FILE]] [--compare] [--at x,y ...] [--seen JSON]` | Writes a close-up of at most 1024 px and prints its `seen`. Pass `--out -` to print JSON/meter readings without writing an image. `--at` accepts up to 12 `x,y` points (or JSON `[[x,y],...]`) and reports `#rrggbb`, stops vs. photo middle, and local spread without crossing edges. When `PHOTO` has a `.hand.json` sidecar, `--draft` or `--compare` reads the untouched source automatically. |
| `npm --silent run hand -- play PHOTO PLAN.json --out RESULT [--sheet=FILE] [--paint FILE.png]` | Plays the strokes on one photo, prints one JSON report per stroke in `seen` pixels, writes `RESULT` and `RESULT.hand.json`. `PLAN.json` may be the plan itself, in single quotes. It always writes `RESULT.sheet.jpg` (or `--sheet=FILE`): the whole place and 100% (1:1) close-ups of places at risk, before beside after. `--paint` writes a transparent PNG of paint strokes. |
| `npm --silent run hand -- adjust RESULT --stroke N (--strength 0..1 \| --off \| --on \| --redo PART.json) [--sheet=FILE] [--paint FILE.png]` | Changes one stroke (1-based) and replays all strokes from the untouched source recorded in `RESULT.hand.json`. `PART.json` may be a stroke object, a partial field patch, or a one-stroke plan. |

## Formats, metadata and limits

- **Formats:** PNG, JPEG, WebP and TIFF in and out without a browser; output format follows `--out`'s extension (`"select"` outputs a transparent mask, so use `.png`, `.webp`, or `.tif`, not `.jpg`). Dimensions, color profile and EXIF camera data are preserved: wide-gamut ICC profiles are converted to sRGB on load and tagged sRGB on save, and EXIF orientation is baked into upright pixels and reset to 1.
- **Chaining:** passing a previous `RESULT` (with its `.hand.json` sidecar) as `PHOTO` to `play` appends the new strokes and replays from the untouched original so nothing degrades between rounds. If a sidecar is malformed, its original is missing, or the result file was modified externally, the command refuses rather than silently discarding prior strokes.
- **One photo per plan:** passing multiple photos, a folder, or overwriting the untouched source in place is refused with one plain sentence.
- **No accidental overwrites:** `--out`, `--sheet`, `--paint`, and `look --out` refuse to overwrite any existing file that was not made by this command (checked via `RESULT.hand.json` and file size).
- **Nothing changed:** the last line of `play` says `"ok": false` when no stroke of the plan changed anything; the result is then a copy. `"undone"` lists the strokes that gave up, and each one's `say` tells why.
- **Object finder:** `"thing"` and `"not"` require the browser app's object finder; on the command line, draw the outline with `"area": true` and `"hold": "edge"`.
- **A part of the photo's map:** `"part": 12` in place of a path works on all of that number. It too needs the browser app: `editor.select.photo-map` gives the numbers.
