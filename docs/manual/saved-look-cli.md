# Run a saved look on a folder

A look says how a product photo should be: size, background, room around the product, shadow, logo. Save one in the app, or
make one with a command, and run it on a whole folder from the terminal. It works on your computer, sends nothing, and
never changes your photos.

For plain white catalog pictures, [`catalogue:release`](catalogue.md) is simpler. Use this page when you want exactly one
look: another background, your own logo, or files you can still edit in the app.

You need the project's files with `npm install` done. Keep the word `--silent` in the commands below; without it npm adds
lines of its own to the answer.

## 1. Get a look file

**From the app:** in a project, **Looks… ▸ Saved Looks ▸ More ▸ Save Look to a File…**. **Project options ▸ Copy the
Command…** shows these steps too, with the command to copy.
A look that matches lighting to a photo of its project leaves that part out of the file, and says so.

**With a command:**

```sh
npm --silent run method -- create --file studio.look.json --name "Shop studio" \
  --size 1000x1000 --background "#ffffff" --margin 0.12 --shadow keep
```

| Add | For |
| --- | --- |
| `--shadow keep`, `remove` or `add` | The shadow under the product. `keep` leaves out a shadow it cannot keep cleanly and says for how many photos; `add` gives every product a light, soft one |
| `--remove-logo` | Take away an old corner logo that the photos share. When they share none, a photo that shows no logo goes through, and one that seems to show one is held |
| `--replace-logo new-logo.png` | Take away the old one and put yours in; `--logo-corner bottom-right`, `--logo-width 0.16` and `--logo-inset 0.02` place it |
| `--reference-photo FILE` | Match brightness and white balance to this photo of the same product |
| `--max-enlargement 1.25` | The most a small product may be enlarged |
| `--when-too-small keep-size` | Leave a small product at its own size instead of holding the photo back |

Save the logo as a PNG with a transparent background, at most 1024 pixels a side. Empty space around it is cut away.

## 2. Run it

```sh
npm --silent run method -- run --method studio.look.json --in photos --out result --dry-run
npm --silent run method -- run --method studio.look.json --in photos --out result
```

It reads PNG, JPEG, WebP, HEIC and DNG, also in folders inside the folder. The output folder must be a new one outside the
photos. The first run may download the part that finds products (176 MB, once).

You get, for each photo, a PNG and a `.gates` file that opens in the app with its layers, and:

| File | What is in it |
| --- | --- |
| `receipt.json` | Every photo with `pass` (use it), `look` (made, but check it) or `held` (do not use it), and the reason |
| `needs-check.html` | The held photos, to look at |
| `needs-check/` | Drafts of held photos, and finished pictures that wait for a look |

It holds back whatever it cannot do cleanly. With a styled or textured background that can be most of the photos.

Add `--proof-sheet sheet.pdf` for one before-and-after sheet of everything. The command ends with `0` when all photos were
made, `2` when some need a check, and `1` when it could not run.

### Photos that are too small

The product is enlarged up to 1.5 times. If that is not enough, it stands smaller in the frame than asked. Such a photo is finished
but not a `pass`: it is listed apart as `look`, with how much of the frame it fills and how far it was enlarged, its picture is in `needs-check/`, and
no package holds it until somebody accepts it with `--review-pack` and `--answers` (see [Hand it over](#3-hand-it-over)). With
`--baseline`, `--allow-smaller` or `--catalogue-release`, and in a folder begun with an older version, such a photo is held.

`--small-photos` decides about all of them at once:

| Answer | Result |
| --- | --- |
| `ask` | They are held, and no picture is made |
| `finish` | The size you asked for, with the product smaller in the frame |
| `larger` | Enlarged up to 1.5 times. It can look softer |
| `keep-size` | The size you asked for, with the product as large as it is in the photo |

### Run it again

The same command continues an interrupted run and makes only what is missing or changed. If the look or an option changed,
it says so and stops; `--resume` makes the photos again with the new settings, `--fresh` makes everything again. A picture
that is replaced is kept in `.replaced-outputs`. **Ctrl+C** finishes the photos in hand and stops.

**One photo again.** `--sources a.jpg,b.jpg` runs only those photos. Give it a new output folder: the other pictures stay as they are,
and you put the new picture in the place of the old one yourself. The same look makes the same picture, so change something first,
such as the shadow. For an edge that is not right, open the photo's `.gates` file in the app and mend it there.

## 3. Hand it over

**Named by product code**, as one ZIP file:

```sh
npm --silent run method -- package --in photos --out result --file shop.zip --sku-map codes.json
```

`codes.json` gives each photo its name, such as `{"mugs/front.jpg": "MUG-001-front"}`. With `--require-target-size 1000x1000`
the ZIP is made only if every picture has that size.

**As a project in the app**, to check and correct by hand:

```sh
npm --silent run method -- review-project --in photos --out result --file review.gatesproject --name "Shop review"
```

Open the file with **File ▸ Open…** and search for "Needs check".

**To somebody else for judging:** `--review-pack` and `--answers` work as in
[Prepare a shop catalog](catalogue.md#let-a-named-reviewer-look-at-the-stuck-photos), with `method run --out result`.

If a photo is held because the product was not found, a program can show the product, as you do in the app with Show the
Product. `method show --out result` lists these photos and `method -- --help` names each step. The finished picture goes into
`result/shown-products`, under the name of who took it. It is never Ready, and an agent's picture waits for your yes: write a
review folder as above and answer with `--person`. The command sends nothing, but the program that looks at the pictures does.

## Old logos and captions

An old corner logo is learned from the photos themselves: at least three different photos must show it. For a folder with
only one or two, learn it once from a larger folder and use it again:

```sh
npm --silent run method -- run --method studio.look.json --in all-mugs --out mugs --save-brand-marks marks.json
npm --silent run method -- run --method studio.look.json --in one-mug --out one --brand-marks marks.json
```

Lines of text beside the product, such as "lid sold separately", are left out when the same text stands in several photos.
`--keep-captions` holds those photos back instead. To choose which texts go, make a list, look at it, and approve the
numbers you want gone:

```sh
npm --silent run method -- margin-marks --in photos --out found.json --contact-sheet found.html
npm --silent run method -- margin-marks --in photos --out approved.json --contact-sheet approved.html --approve-ids ID,ID
npm --silent run method -- create --file no-captions.look.json --name "No captions" --size 1000x1000 \
  --leave-out-margin-marks approved.json
```

Read them before you approve: a caption can say something a buyer must know.

## Different looks for different folders

A look has one logo. For several brands, run each folder with its own look, then pack them together: write
`{"mugs": "mugs-result", "lamps": "lamps-result"}` into `runs.json` and give `--runs runs.json` instead of `--out` to
`package` or `review-project`.

## When something is not right

| You see | What to do |
| --- | --- |
| The look is out of date | The app changed how looks work. `method upgrade --in old.look.json --out new.look.json --sample some-photos` renews it and tries it on a few photos; compare them before a large run |
| Many photos held: product not found | A [second outline model](../OUTLINE_LOCAL_SETUP.md) can try again. Its pictures are drafts to look at |
| Held because text lies on the product | `--escalate --image-cost-micros 500000` lists what the [image engine](general-image-editing.md) could try, at most half a dollar a photo. It sends nothing |
| A photo made the program stop | It is tried once more, then held. After five in a row the run ends; start it again |

`npm --silent run method -- --help` lists every option. A program that starts these commands reads the result in the form
that all batch tools share: [Reading a run](../run-contract.md).
