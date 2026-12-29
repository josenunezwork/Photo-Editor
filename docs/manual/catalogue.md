# Prepare a shop catalog

You have a folder of product photos and want shop pictures from all of them: one size, a white background, the product in
the middle, old corner logos gone. One command does it on your computer. Nothing is sent, nothing is published, and your
photos are not changed.

In the app, a [project](project-hub.md#make-a-whole-project-shop-ready) does the same with clicks. This page is for
hundreds of photos, or for a script.

## Before the first time

You need the project's files with `npm install` done, and:

- the browser that the cut-outs run in: `npx playwright install chromium`
- Python 3 with two libraries: `python3 -m pip install numpy scipy`

`npm run automation:agent-preflight -- --pipelines` shows what is there and what is missing.

## From a folder to a ZIP file

```sh
npm run catalogue:release -- --in photos --out release --dry-run    # says what it would do
npm run catalogue:release -- --in photos --out release              # makes the pictures
npm run catalogue:review -- --release release                       # makes a page to look at
npm run catalogue:package -- --release release --file shop.zip      # collects the finished ones
```

1. **Make.** The folder may hold PNG, JPEG, WebP, HEIC and camera RAW (DNG, NEF, ARW) files; add `--recursive` for folders inside it. The output
   folder must be outside the photo folder. The size is chosen from your photos (1000, 1200, 1600 or 2000 pixels square),
   so that small ones are not blown up.
2. **Look.** Open `release/review.html`. It shows every photo beside its picture and says why some were held back. Press
   **Accept** or **Reject**, then **Save answers**, and run the command that the page shows.
3. **Collect.** The ZIP holds the finished pictures and the doubtful ones you accepted, under the names of your photos.
   `--dir FOLDER` makes a folder instead. `--sku-map FILE` names them by product code; the file is a list like
   `{"mugs/front.jpg": "MUG-001-front"}`.

To put the pictures into your shop's product list, add `--products shop.csv --shop-list new.csv` to the last command. `shop.csv` is
the list you exported from Shopify; `new.csv` is a copy in which only the picture columns change, the same one that
[Shop List](project-hub.md) saves in the app. A photo finds its product by handle, product code or old picture name, and `mug-2.jpg` is
the second picture of `mug`. A name from `--sku-map` counts first, with a number too: `MUG-001-2`. Shopify takes pictures only from web addresses, so upload the files there first and add
`--picture-address` with the address of one of them; without it the list names each file, and you fill in the address. Nothing is sent, and
an existing file is never replaced.

Commands end with `0` when everything is done, `2` when some photos wait for you, and `1` when something was wrong and the
result should not be used.

## What happens to a photo

| Result | When |
| --- | --- |
| Finished | The cut-out is clean, the product fills the frame, and the checks after saving passed |
| Finished, but look at it | The product had to be shown smaller because the photo is small; the photo cuts the product off; an old logo could not be removed safely and was kept; or something like a logo stood beside the product, so check that none of it is left |
| Held back | The product could not be found or outlined, there is more than one, the photo shows a room, a person or a hand, or the photo is much too small |

The command is strict, and made for catalog photos: a plain backdrop with even light. Of photos with a styled or textured
background it holds most back. A [project](project-hub.md) in the app copes with more of those.

A held photo often has a draft on the review page. Accept it there if it is good. Where the product could not be found, the
draft shows the likeliest thing in the photo; if something else is sold, the card has the command to pick it. `release/report.json` has the reason for
each photo, and `npm run catalogue:holds -- --report release` counts them.

Files that are not photos, and formats that cannot be read, are listed and left out.

## Change how it looks

| Add | For |
| --- | --- |
| `--look FILE.look.json` | Your own size, background, margin and shadow. Save it in a project (**Looks… ▸ More ▸ Save Look to a File…**) or [make it with a command](saved-look-cli.md). It must be one that removes logos |
| `--baseline 0.92` | All products stand on the same line, here at 92% of the height (with the default 7.5% margin, tall products reach 92.5%; use a wider margin in `--look` for a higher line such as `0.85`) |
| `--no-smaller` | Never show a product smaller than the look asks for; doubtful ones are marked instead |
| `--save-brand-marks FILE`, `--brand-marks FILE` | Learn the old corner logo from a large folder and use it for small ones. One or two photos are not enough to learn it |
| `--concurrency N`, `--jobs N` | How much of the computer it may use |

To put your own new logo on the pictures, use [a look with a logo](saved-look-cli.md).

## Run it again

The same command continues an interrupted run. After you add, replace or remove photos, it makes only those again and
keeps the rest and your answers. For another look or other settings, choose a new output folder.

## Let a named reviewer look at the stuck photos

If somebody else should judge the held photos, make a folder for them, and read their answers back in:

```sh
npm run catalogue:release -- --out release --review-pack to-review
npm run catalogue:release -- --out release --answers answers.json --reviewer Ana --person
```

`0-READ-FIRST.txt` in the folder says how to answer. An accepted photo goes into the package in its own folder,
`accepted-by-Ana`. The command sends nothing, but **if you open the folder in an AI agent, the photos go to that agent's
company.** An agent can only suggest; you decide on the review page. Some known good and bad pictures are mixed in, to see
how careful the reviewer is.

## Look at a whole folder first, or compare afterwards

| Command | Tells you |
| --- | --- |
| `npm run catalogue:prepare -- audit-set --in photos` | Which photos do not match the others in background, margin, shadow or size, and what would help |
| `npm run catalogue:drift -- --release release` | Whether the finished pictures match each other |
| `npm run catalogue:compare -- --a release-1 --b release-2` | What changed between two runs |

To correct a set without the full process, see [Even out a catalog](catalogue-consistency.md).

## When an outline cannot be found

Some products cannot be outlined on your computer: glass, chrome, white on white. Three extra tries exist. Their pictures are
always drafts that you must accept.

- Show the product yourself from the command line: `npm run method -- show --out release` lists held outlines you can fix and review on `review.html`.
- A [second outline model](../OUTLINE_LOCAL_SETUP.md) on your computer.
- `--paid-outline --spend-cap 2`: sends a small copy of each such photo to Google and uses only the outline that comes
  back. **This costs money and sends photos out.** It says first how many photos and at most how much, and never goes
  over the limit in dollars that you gave.

## From a product list

`catalogue:prepare` takes a list of products instead of a folder, keeps your titles, prices and links beside the pictures,
and can make several sizes at once.

```sh
npm run catalogue:prepare -- --listings listings.json --assets photos --spec spec.json --out prepared \
  --local-only --on-error report-and-continue --dry-run
```

`listings.json` names the photos of each product. Anything else you put there is kept:

```json
{
  "listings": [
    { "id": "MUG-001", "title": "Clay mug", "price": 18, "images": [{ "path": "mugs/front.jpg" }, { "path": "mugs/side.jpg" }] }
  ]
}
```

`spec.json` says how the pictures look:

```json
{
  "version": 1,
  "background": "#ffffff",
  "shadow": "keep",
  "sizes": [{ "name": "shop", "width": 1200, "height": 1200 }],
  "format": "jpeg",
  "quality": 95,
  "framing": { "rule": "centre", "margin": 0.075 },
  "mark": null,
  "filename": "{sku}-{n}.{ext}",
  "blockingQc": ["segmentation", "drift", "halo", "fill", "centre", "background", "components"],
  "stages": { "separation": "editor", "tone": "match" }
}
```

- `margin` is the space on each side of the longest side of the product; 0.075 fills 85% of the frame.
- `shadow` is `keep`, `rebuild` or `none`. `sizes` takes up to 32, each at most 4000 pixels a side.
- `mark` puts your own small logo on, for example
  `{ "file": "logo.png", "anchor": "bottom-right", "inset": 24, "opacity": 75 }`.
- `filename` may use `{sku}`, `{listingId}`, `{n}`, `{slug}` (the title), `{size}` and `{ext}`.
- `blockingQc` lists the checks that hold a photo back when they fail.

Leave out `--dry-run` to make them. `prepared/summary.md` has the result in words, `manifest.csv` one row for each picture
for a spreadsheet, and `exceptions.json` the reasons. `--only MUG-001` makes chosen products again, `--shard 1/4` one part
of a very long list. This command ends with `0` also when photos were held, `1` when a photo failed, and `2` when it could
not run.
