# Batch tools: many pictures from the command line

One command for a whole folder: product photos on white, one design filled from a price list, the same picture at ten
sizes, a page on which a client picks photos. Each tool runs on this computer and never changes your originals.

You need a copy of this repository, Node 20 or newer, and `npm ci` once. Tools that draw text or run the editor also
need `npx playwright install chromium` once. `npm run data:merge -- --help` prints the full help of that tool, and so do
all the others below but the two for shelf labels (`marketplace:batch` wants `-h`).

For product photos in a project on the screen, with no commands, see [Projects](manual/project-hub.md).

## Which command

### First: which photos can go as they are

| I have | I get | Command |
| --- | --- | --- |
| A folder of photos | For each one a line that says "goes as it is", or what is wrong and what mends it. With `--straighten`, the crooked ones turned straight. [More](#what-is-wrong-with-each-photo) | `photos:check` |

### Product photos for a shop

| I have | I get | Command |
| --- | --- | --- |
| A folder of product photos as they were taken | Each product cut out, on white, one size and margin; doubtful ones held for you. [More](manual/catalogue.md) | `catalogue:release` |
| Photos already on a plain backdrop | One shape and size, the product centered, the photo's own backdrop kept | `catalogue:one-shape` |
| Photos with a shop logo in the corner | The shared corner logo removed on plain corners, everything else untouched (photos without it copied byte for byte) | `catalogue:unmark` |
| Photos and a look I want on all of them | The look on every photo, as PNG and as an editable file. [More](manual/saved-look-cli.md) | `method` |
| Photos of one product that do not match | A report of what differs, then corrected copies. [More](manual/catalogue-consistency.md) | `catalogue:consistency`, `catalogue:fix` |
| Photos that are too dark or have a color cast | Light and color corrected within limits you set | `catalogue:tone` |
| Photos for Amazon, Shopify, eBay or Walmart | Main images that follow each shop's rules | `marketplace:batch` |
| Steps I recorded in the editor | The same steps on every photo. [More](manual/automations.md) | `automation:run` |
| Photos and a wish in words, or a line of my own | The change on each photo in a new folder, a record of what came out, and each photo that failed named with why. [More](agents/ask-cli.md) | `ask` |

### What no folder command does

These need a look at each photo. A program does them one by one; [the open editor](AUTOMATION.md#a-folder-one-photo-at-a-time)
shows how.

| I want | Use |
| --- | --- |
| The edit I made on one photo, on the others too | `editor.image.learn-from-pair`, with that photo before and after |
| A photo straight that `photos:check` only calls "maybe crooked" | `editor.image.rotate-by-angle`; you say the angle |
| A cable, a tag or a stain gone | `npm run hand -- guide PHOTO "WISH"` |
| One finished picture made again | `method run --sources` into a new folder. [More](manual/saved-look-cli.md#run-it-again) |

### Sizes and files

| I have | I get | Command |
| --- | --- | --- |
| Finished pictures and a list of sizes | Every picture at every exact size, whole and on white | `graphics:prepare`, then [`graphics:pack`](GRAPHICS_PACK.md) |
| Photos that must become square, wide and tall | Crops that always keep the part you marked; never enlarged. For sizes larger than the photo, on its own plain backdrop, use `catalogue:one-shape` | `studio:crops` |
| Photos or finished pictures for a website or an upload | JPEGs at most as wide and as heavy as you say, with names that work in a web address. Also turns the PNGs of `method` and `catalogue:release` into JPEGs with the old names | `photos:web` |
| Finished PNGs that are too heavy for a web page | JPEGs of the same size under a limit in bytes, and a page to compare them before you approve | `web:delivery` |
| Camera JPEGs, some lying on their side | Upright PNGs in standard color | `studio:camera` |

### Cards and campaigns from a list

| I have | I get | Command |
| --- | --- | --- |
| One design with empty places, and a CSV | One picture for each row | `data:merge` |
| Those cards, and a photo for each product | The right photo placed in each card | `catalog:cards` |
| Those finished cards | A square, a story and a banner for each offer, a PDF list for buyers, and a ZIP for the client | `campaign:editions` |
| A new edition and the one before | A page that shows what changed, before you approve it | `campaign:compare` |
| Two published editions | Only the changed files, and a list of what to take down | `campaign:changes` |
| A list of which store gets which offer | One ZIP and one page for each store | `campaign:locations` |
| A price list | Shelf tickets with bar codes, 15 to a US Letter page | `retail:tickets` |
| Two editions of those tickets | Only the tickets to replace, and a list of those to pull | `retail:reprints` |

### Work with clients

| I have | I get | Command |
| --- | --- | --- |
| Transparent PNGs with uneven borders | Trimmed, with the same border on each | `studio:assets -- trim` |
| Photos and a logo | The logo on each photo; give a dark and a light one and it takes the one that reads | `studio:assets -- mark` |
| Photos a client has to choose from | One page that works without internet. The client sends back a small file, and you get the chosen originals | `studio:proof` |
| Photos a client wants changed | The same page, on which the client draws where and writes what | `studio:proof -- prepare --retouch` |
| Product photos with two details to point out | Gallery cards: the photo and both details enlarged | `studio:annotate`, then `studio:features` |

`retail:tickets`, `retail:reprints`, `campaign:compare`, `studio:annotate` and `web:delivery` run on **Node 24** only and
say so when they meet another version. `studio:working-files` and `studio:feature-projects` turn an approved gallery card
into an editable project, but only with the exact versions they were approved with, so they are no use for new work.

## What all of them have in common

- **A new folder for every result.** The folder you name after `--out` must not exist yet, and the folder it goes into
  must. The campaign and gallery-card tools also refuse a folder inside a Git repository. Nothing is ever written over.
- **Look first, then approve.** Tools that make cards, labels or deliveries stop after a proof page and print a long
  code. Open the page, look, and give the code to the next command. It stands for exactly what you saw: change one byte
  and it no longer fits. Keep it outside the folder if somebody else can write there.
- **Held, not guessed.** A row or a photo that does not work out is held, with the reason. Add `--allow-held` where the
  help offers it to deliver the rest.
- **The answer is in the exit code.** 0: all done. 2: finished, but some are held. 1: refused or stopped (`data:merge`
  says 3 when it was stopped). Programs that read results should use [the run files](run-contract.md).
- **The last lines count what you can use.** `catalogue:release` says how many photos `catalogue:package` takes now and how
  many wait for you; `marketplace:batch` says how many need a look and how many are held, as its page `triage.html` does.
- **What goes to a client** is in a folder named `client` or `public`, or in `client.zip`. The rest holds your file
  names and paths: keep it.
- **Nothing is uploaded.** Two commands can send picture parts to Google and cost money, and only with these options:
  `catalogue:release` with `--paid-outline` and your own `--spend-cap`, and `catalogue:fix` with `--class-cascade` or
  `--generated-clean-plate` (never more than $3 a run; `--no-paid` keeps the first one on this computer).

## From a price list to finished pictures

This is a whole run you can copy. It uses the example design that comes with the tool; give it any plain `.ttf` font you
may use.

```sh
mkdir -p ~/work
npm run data:merge -- example --font "/System/Library/Fonts/Supplemental/Arial.ttf" --out ~/work/example
npm run data:merge -- prepare --template ~/work/example/template.json --sample ~/work/example/rows.csv --out ~/work/design
```

Open `~/work/design/proof.png`. When it is right, copy the code that `prepare` printed as `approval`:

```sh
npm run data:merge -- run --design ~/work/design --approve CODE --csv ~/work/example/rows.csv --out ~/work/cards
npm run graphics:prepare -- batch ~/work/cards --size square=600x600 --size wide=900x500 --out ~/work/sizes --approved-srgb-white
npm run graphics:pack -- --manifest ~/work/sizes/manifest.json --out ~/work/delivery
```

`~/work/delivery/proof.html` shows every picture beside its original.

**With a photo on each card.** Your design needs a pure white place for the photo (the example has none); do not list it
under `prohibited`. Name each photo like the row's `id` (`001.jpg`), and give the place as left, top, width and height in
pixels. From these cards you can go on to a campaign:

```sh
npm run catalog:cards -- prepare --batch ~/work/cards --photos ~/work/photos --box 600,200,480,400 --out ~/work/plan --approved-srgb-white
npm run catalog:cards -- run --plan ~/work/plan --approve CODE --out ~/work/catalog
npm run campaign:editions -- prepare --catalog ~/work/catalog --brand "Studio Goods" --accent "#28544c" --price-label "Price" --out ~/work/edition
npm run campaign:editions -- publish --plan ~/work/edition --approve CODE --out ~/work/release
```

`~/work/release/client.zip` is what the client gets. For a campaign the CSV needs the columns `product` and `price`, or
name yours with `--product-field` and `--price-field`.

## What is wrong with each photo

```sh
npm run photos:check -- --in photos --out checked --at-least 1600 --straighten
```

It prints one line of JSON for each photo and changes no original. `checked/sheet.html` shows them all with their words.

| `answer` | Means |
| --- | --- |
| `goes as it is` | Nothing was found |
| `not as it is` | At least one fault is sure. `faults` names each, and `mend` says what to do |
| `look` | Something may be wrong, or may be meant so. Look at this one photo |

- **It finds** blurred, crooked, too dark, too bright, a tint, cut off, too small (`--at-least`, 1000 pixels unless you say
  otherwise), the same photo twice, a poster, price list or screenshot, and a damaged file.
- **`--straighten`** makes `checked/photos`. Only photos with `"sure": true` for crooked are turned, by the angle in `degrees`,
  and cropped as little as it takes. All others are copied byte for byte.
- **`cannotTell`** says what nothing in the photo shows: `level` for a round vase on plain paper, for example.
- **It does not see** a scratch, a price tag, a cable, an old background or the wrong product.
- **After a stop** or a full disk, run the same command again: finished photos are kept. The same goes for photos you changed,
  added or took out. The notes for that are in `checked-run` beside `checked`; delete that folder when you are done.
  `photos:web` and `catalogue:unmark` go on in the same way, and their `--out` holds the pictures and nothing else.

## Shelf labels

```sh
npm run retail:tickets -- prepare --csv prices.csv --font FONT.ttf --out ~/work/labels-plan
npm run retail:tickets -- run --plan ~/work/labels-plan/plan.json --approve CODE --out ~/work/labels
npm run retail:tickets -- verify --out ~/work/labels --approve CODE
```

Print `tickets.pdf` at 100%, not "fit to page", or the bar codes may not scan. When prices change, make the whole new
edition the same way and let `retail:reprints` find what to print again and what to pull from the shelf:

```sh
npm run retail:reprints -- prepare --previous ~/work/labels --previous-approve CODE --current ~/work/labels-new --current-approve CODE --font FONT.ttf --catalog "My shop" --confirm-same-catalog --out ~/work/reprints-plan
npm run retail:reprints -- publish --plan ~/work/reprints-plan/plan.json --approve CODE --out ~/work/reprints
```

## The files you write yourself

### A design for `data:merge`

A plain PNG with the text places left empty, a font, and a JSON file that says where each text goes. Start from the
example and change it.

```json
{
  "version": 1, "name": "Offer card", "width": 1200, "height": 800,
  "background": "background.png", "font": "font.ttf",
  "slots": [
    { "field": "price", "x": 72, "y": 414, "width": 700, "height": 170, "padding": 8, "fontSize": 112, "color": "#123e32" }
  ],
  "prohibited": [{ "x": 840, "y": 150, "width": 360, "height": 470 }]
}
```

- The CSV has the columns `id` and one for each slot, with the same names. `id` becomes the file name: letters, digits,
  `-` and `_`.
- Text is never shrunk, wrapped or changed. A text that does not fit, or is hard to read on its background, holds the row.
- Behind a slot the background must be one even color.
- Up to 1,000 rows, 8 slots and 2,400 pixels a side. Latin letters, digits and common signs; no emoji.

### Lists

| For | First line of the CSV | Know |
| --- | --- | --- |
| `retail:tickets` | `id,sku,product,price` | Up to 300 rows; SKU up to 10 characters |
| `campaign:locations` | `location,promotion_id` | One line for each offer in each store |
| `studio:annotate` | `id,photo,title,feature1,feature2` | Up to 8 photos. You mark the details on a page, not in the list |

### Light and color rules for `catalogue:tone`

```json
{
  "allowed": { "exposure": true, "contrast": true, "whiteBalance": true, "shadowsHighlights": true, "vibrance": false },
  "caps": { "exposure": 500, "contrast": 100, "whiteBalance": 150, "shadowsHighlights": 250, "vibrance": 0 },
  "target": { "exposure": 0.2, "whiteBalance": "neutral" },
  "holdIfUncertain": true
}
```

`caps` are the most a photo may change: exposure in thousandths of a stop, the others in thousandths. Write
`"whiteBalance": "keep-cast"` when a warm or cool tint is meant.

To give a whole folder one light, leave the file out and add `--cohere`:

```sh
npm run catalogue:tone -- --input photos --out even --assume-srgb --cohere
```

It compares the photos as the app does in a project. A photo that is too dark, too light or tinted is brought to the
others; one that is right already is copied byte for byte. The answer names each photo as `corrected` or `copied`, and
says `look` where you should look once, because it was far off or has no plain background to go by. `would-wash-out` means that
more light would have turned pale things plain white, so the photo stays a little darker than the others. `text-page` is a page
of text, which is copied and never counted among the photos. With a file of rules, or with too few photos to compare, it is
changed like the others and only named. The whole photo changes, the things in it too: when
their colors must stay as they are, use `catalogue:one-shape` or a look on white instead. With a file, its
`caps` hold here too, and a photo that needed more says so. It takes four photos or more with a plain background.

### Which part of a photo a crop must keep

`studio:crops` takes the part from a page you draw on, from masks, or from a file of boxes in pixels:

```json
{ "mug.jpg": { "left": 120, "top": 80, "right": 900, "bottom": 1040 } }
```

### Web delivery without a logo run

`web:delivery -- intake` reads a finished `studio:assets -- mark` folder. For other pictures write the list yourself:

```json
{
  "version": 1, "kind": "web-delivery-input", "studio": null,
  "rows": [{ "id": "portrait-01", "name": "portrait-web", "path": "/work/portrait.png", "sha256": "…",
             "colorSpace": "srgb", "maxBytes": 320000, "role": "photo", "rois": [] }]
}
```

`role` is `photo` (may become a JPEG) or `lossless-artwork` (stays an exact PNG or is held). `shasum -a 256 FILE` prints
the code for `sha256`, and the code of the finished list for `--input-pin`.
