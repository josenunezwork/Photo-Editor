# Even out a catalog

Your pictures are good one by one, but side by side they do not match: one product is larger, one stands lower, one
background is gray. These commands measure a folder, show what differs, and write corrected copies. They run on your
computer, send nothing, and never change your photos.

- In the app, a project does this with **Check Consistency**; see [Projects](project-hub.md#find-the-photos-that-do-not-match).
- To make a whole catalog from raw photos, start with [Prepare a shop catalog](catalogue.md) instead.

## Measure, look, correct

```sh
npm run catalogue:consistency -- --input photos --out review
npm run catalogue:fix -- --report review/report.json --out fixed
```

1. The first command measures every photo. Open `review/contact-sheet.html`: it shows the photos with what differs.
2. The second writes corrected PNG files to `fixed/images`. `fixed/contact-sheet.html` shows each one before and after.

It reads PNG and JPEG; `--formats all` adds WebP, HEIC and DNG. The size is 1200 × 1200 with 7.5% room around the
product, unless you say otherwise: `--width 1600 --height 2000 --margin 0.1`. `--hero FILE` takes size, room and
background from one picture you like. Add `--dry-run` to see which files it would read.

Photos of one product belong together when they are in one folder or have names like `MUG_1.jpg` and `MUG_2.jpg`. Light and
white balance are compared only among those, so a dark product is not made lighter to match a pale one.

### What it compares and corrects

| Compared | Differs when |
| --- | --- |
| Background color | It is not white, by more than 3 of 255 steps |
| Even background | It has a visible gradient or stains |
| Size of the product | It fills the frame 4% more or less than it should |
| Position | It is more than 2.5% off the middle |
| Shape and pixel size | They are not the ones you asked for |
| White balance and brightness | They differ from the other photos of the same product |

The correction makes the background white, puts the product in the middle at the right size, and matches brightness by at
most half a stop. A soft shadow stays. It leaves out a step it is not sure about and says so.

### Pass, look or held

Every photo ends with one word in `manifest.json` and on the sheet:

- **pass**: finished. Still, look at the sheet once; the computer cannot judge taste.
- **look**: made, but something was left out or is in doubt. Check it.
- **held**: do not use it. A part of the product is missing, old background is left, or lettering got ragged.

A command ends with `0` when nothing needs you, `2` when some photos do, and `1` when it could not run. The same command
again continues an interrupted run and makes only what changed. `--resume` goes on with other settings, `--fresh` makes
everything again; a picture that is replaced, or whose photo you took out of the folder, is kept in `.replaced-outputs`.

## Never change light or color

`--keep-tone` leaves brightness and color of the product as they are, whatever the file names say:

```sh
npm run catalogue:consistency -- --input photos --out review --keep-tone
```

The background still becomes white. If a part of the product has the same gray as the backdrop, it can be whitened too;
such photos are marked **look**.

## One shape with the photo's own backdrop

When you do not want a white background, only the same shape and size:

```sh
npm run catalogue:one-shape -- --input photos --out one-shape --width 1200 --height 1200 --margin 0.075 --format jpeg
```

Nothing is cut out, and light and color stay. The product is centered with the same room around it. Where the new shape
needs more backdrop, a plain one is continued. Photos with a room or a pattern behind the product, or a product that
touches the edge, are **held** and get no picture. `one-shape/triage.html` shows before and after.

## Take a shared logo off the corner

When a folder of photos shares a shop logo in one corner and you want to remove only that logo, keeping every photo's
size, file type and background as they are:

```sh
npm run catalogue:unmark -- --in photos --out clean
```

Add `--corner bottom-right` (or `bottom-left`, `top-right`, `top-left`) to check only one corner. A mark counts only
when at least three photos share it. Photos without it are copied byte for byte; photos where the corner around the logo
is not plain or touches the product are held with a reason.

## Say which photos may be compared

When names and folders do not tell which photos show the same product, give a list with `--comparable-views views.json`:

```json
{
  "schema": "catalogue-comparable-views-v1",
  "labels": [
    { "path": "a.jpg", "view": "front", "finish": "painted", "sourceSha256": "64 characters from: shasum -a 256 a.jpg" }
  ]
}
```

Photos with the same `view` and `finish` are compared. When a file changes, its line no longer counts until you renew it.

## Repeated translucent text

For photos that all carry the same see-through lettering, such as an old watermark of your own shop. It learns the lettering
from the whole set and takes it off each photo:

```sh
npm run catalogue:fix -- --input photos --out clean --remove-shared-overlay \
  --text-census census.json --text-artwork label-a
```

`census.json` says for each photo where the lettering stands, from 0 to 1 across and down (left, top, right, bottom):

```json
[
  {
    "sourceName": "a.jpg", "sha256": "64 characters from: shasum -a 256 a.jpg", "pixelSize": [1600, 1200],
    "marks": { "label-a": { "box": [0.55, 0.8, 0.95, 0.92] } }, "productHandles": ["mug-1"]
  }
]
```

A photo where it is not sure is copied as it was. Look at the edges of the letters at full size before you use a result.

Two options go further. `--cohort-mask-engine IMAGE` also tries the [image engine](general-image-editing.md) on your
computer. `--class-cascade` can, as its last try, send a small part of a photo to Google to have it redrawn. **That costs
money and sends out a piece of the photo**: at most the amount in `--spend-cap` (3 dollars if you do not say), and
`--no-paid` keeps everything on your computer.

## See also

- A program that starts these commands reads the result in one form for all of them: [Reading a run](../run-contract.md).
- Correct light and color by rules you set: [`catalogue:tone`](../BATCH_TOOLS.md#light-and-color-rules-for-cataloguetone).
