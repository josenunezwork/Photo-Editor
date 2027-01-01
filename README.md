<div align="center">

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="./docs/readme/intro-still.webp" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/readme/intro-light.svg" />
  <img src="./docs/readme/intro.svg" alt="The app's own icons, each turning into what it does. A brush paints a mountain lake, a crop frame closes around it, sliders turn day into dusk, a headline slips behind the peak, a lasso runs around a red shoe, “make it blue” colors it, and a grid of products goes onto white." width="1000" />
</picture>

# Creative Gates

**A full photo editor with layers. It runs in your browser, on your own device.**

[Watch the video (1:10)](./docs/readme/showcase.mp4) · [Run it](#run-it) · [Manual](./docs/manual/README.md) · [Privacy](#privacy)

<p><a href="./docs/readme/showcase.mp4"><img src="./docs/readme/hero.webp" alt="Thirteen seconds of the app: a headline behind a mountain, looks tried on the photo, a scratched old print restored, a woman's curls cut out onto teal, a red shoe turned blue with one sentence, one poster in three shapes, and eight products on white." width="1000" /></a></p>

</div>

Open a photo and work on it with layers, masks, text, brushes and filters. As it comes, there is no
account and no upload, and it works offline.

It is becoming a workshop. You fix one picture by hand, by clicking on a thing, or by saying what
you want. The app does the same to a whole shop's worth of photos and shows you the doubtful ones.

Everything below was filmed in the real app. The newest part, [In the works](#in-the-works), is only
in the Mac app. The results were made on the computer itself; only the two image engine clips and the
clips under In the works used online models. Waits are cut, and some parts play faster. The photos
were made for this page, so no real people, products or brands appear.

## Edit in layers

Photos, words, shapes and adjustments each have their own layer. Here a headline goes behind a shoe:
right-click, [Put Behind](./docs/manual/layers.md#put-a-layer-behind-something-in-the-photo), press
the shoe. The words stay live text, and you can still move them.

<p><img src="./docs/readme/clip-behind.webp" alt="A photo of a floating coral running shoe with the word VITAL in huge white letters across it. A right-click on the word, Put Behind, one press on the shoe, and the letters stand behind the shoe. The word is then dragged up a little and stays behind it." width="800" loading="lazy" /></p>
<br>

## Color, looks and filters

Point at a [look](./docs/manual/presets-and-looks.md#put-a-look-on) to see it on your photo. Every
look is made of adjustments you can open and change.

<p><img src="./docs/readme/clip-looks.webp" alt="A mountain lake at dawn in the photo editor. As the pointer passes over the looks in the right panel, the photo turns cool, then black and white, then teal and orange. Two sliders follow: Balance swings it from icy to warm, Vibrance makes the sunrise glow." width="800" loading="lazy" /></p>
<br>

[All Filters](./docs/manual/filters.md#see-them-all-on-your-own-photo) shows what each filter would
do to your photo before you choose one. Glow, the one picked here, stays live: turn it up, switch it
off, switch it back on.

<p><img src="./docs/readme/clip-filters.webp" alt="The All Filters window shows a photo of a rainy neon street once per filter: glow, halftone, light leak, sketch, kaleidoscope, pixel art. The pointer picks Glow, drags Strength up until the signs shine, then switches the filter off and on with its eye in the Adjust panel." width="800" loading="lazy" /></p>
<br>

## Portraits

[Smooth Skin](./docs/manual/filters.md#clean-up) finds the skin by itself and evens out blotches and
shine. Pores, lashes and lips stay, so it still looks like skin. (The portrait is made up, and we
added the blemishes.)

<p><img src="./docs/readme/clip-smooth-skin.webp" alt="A portrait at 100% in the editor. Smooth Skin is chosen from the Filter menu; the Smoothing slider goes from 0 to full and back to about 70%. A Before and After divider passes over the face: small spots and uneven patches fade, while lashes, lips and curls stay sharp." width="800" loading="lazy" /></p>
<br>

## Repair and cut out

The [Healing Brush](./docs/manual/painting.md#take-something-away) takes out scratches and creases,
and Auto Color brings the faded colors back. (We scratched this print ourselves.)

<p><img src="./docs/readme/clip-heal.webp" alt="A faded, scratched print of a woman with a bicycle by the sea. The Healing Brush is drawn along the scratches and a crease, and they disappear. Auto Color brings back the blue sky and the red dress. Before shows the damaged print once more, then the healed one returns." width="800" loading="lazy" /></p>
<br>

Draw loosely around a passer-by and press
[Content-Aware Fill](./docs/manual/painting.md#take-something-away). The background is rebuilt on
your own computer.

<p><img src="./docs/readme/clip-remove-person.webp" alt="A golden retriever runs along a beach at sunset, with a person walking far behind. A loose lasso is drawn around the walker, Content-Aware Fill is pressed, and the walker is gone: sea, sand and horizon run on. A divider then wipes from before to after." width="800" loading="lazy" /></p>
<br>

[Select Subject](./docs/manual/selections.md#subject-background-and-sky) finds the person, the Hair
Brush picks up the curls, a brush mends the sleeve, and a new backdrop goes in. The cut-out stays
editable as a layer mask.

<p><img src="./docs/readme/clip-cutout.webp" alt="A portrait of a woman with long curly hair in front of a terracotta wall. Select Subject finds her, the Hair Brush is painted along the outer curls, the sleeve is mended with a brush, and the backdrop turns white, blue and then deep teal. Close up, single curls stand out against the teal." width="800" loading="lazy" /></p>
<br>

## Several shots, one photo

[Photographic Merge](./docs/manual/layers.md#merge-layers) makes one photo out of dark, normal
and bright shots. A shot that does not belong is named and left out, and a slider goes from Natural
to Strong.

<p><img src="./docs/readme/clip-exposures.webp" alt="A mountain lake whose sky is burnt white, with four shots in the Layers panel: normal, bright, dark, and a mug of coffee. In Photographic Merge the coffee shot is named and left out, and Tone balance goes from Natural to Strong. After Keep, the sky is rosy and blue. The new layer is switched off and on to compare." width="800" loading="lazy" /></p>
<br>

[Panorama](./docs/manual/documents-and-files.md#start-with-an-empty-canvas) joins overlapping shots and keeps
walls and shelves straight. (For these two clips, the computer made the shots out of one picture
each.)

<p><img src="./docs/readme/clip-panorama.webp" alt="Three upright shots of a living room with a green sofa. In the left and right shots the painting and the walls lean. The shots are selected, Panorama is chosen, and they become one wide photo in which the painting, the table, the lamp and the wall stand straight." width="800" loading="lazy" /></p>
<br>

## One design, every size

[Same in Another Size](./docs/manual/transform-and-crop.md#the-same-picture-in-other-sizes) turns
one design into a square, a story and a banner. Each opens in its own tab, and the text can still be
edited.

<p><img src="./docs/readme/clip-sizes.webp" alt="A yellow poster with the words Pack light beside a navy backpack is open in the editor. In the Same in Another Size dialog, Square, Story and Banner are chosen. Each opens in its own tab, rearranged to fit; in the tall Story the words stand above the backpack." width="800" loading="lazy" /></p>
<br>

## Say what you want

Click the shoe and tell [Ask](./docs/manual/ask.md) what you want. The draft is made on your device,
and nothing changes until you press Keep.

<p><img src="./docs/readme/clip-recolour.webp" alt="A coral knit running shoe in the editor. One click outlines it, “make it blue” is typed in Ask, and a blue draft appears. A divider is dragged across to compare before and after, then Keep is pressed. The knit, the laces and the white sole stay as they were." width="800" loading="lazy" /></p>
<br>

## Projects

A [project](./docs/manual/project-hub.md) keeps a set of photos together on your device. Its card
shows the photos inside, how many there are and what is left to do.

<p><img src="./docs/readme/readme-project-hub.jpg" alt="The Projects screen with ten projects in two rows, among them Spring collection, Weekend in the mountains, Cafe menu and Portraits, each with a cover made of its own photos and a color label." width="800" loading="lazy" /></p>
<br>

Open it to rate the photos, follow them from added to delivered, go back to an earlier version of
one, and export them all at once.

<p><img src="./docs/readme/readme-project-photos.jpg" alt="The project Spring collection with eight product photos in two rows: a coral running shoe, a speckled mug, a navy backpack, a clay mug, a white sneaker, a blue candle, headphones and a ribbed vase. Above them are the steps from Added to Delivered." width="800" loading="lazy" /></p>
<br>

Edit one photo, then [give the edit](./docs/manual/adjustments.md#the-same-on-other-photos) to the
rest of the project. One Undo takes it back from all of them.

<p><img src="./docs/readme/clip-one-edit.webp" alt="A photo of a mountain lake turns black and white with one click on a look. Edit, Give This Edit to… lists the project's seven other photos. They turn black and white one after another, then the project page shows all eight in the same style." width="800" loading="lazy" /></p>
<br>

## Project methods: one look for every photo

[Make Shop-Ready](./docs/manual/project-hub.md#make-a-whole-project-shop-ready) puts every product
in a project on white with a soft shadow, on your own device. Photos it is unsure about stay as they
are, and it says why. It works on
[a single photo](./docs/manual/common-workflows.md#make-a-product-photo-ready-for-a-shop) too.

<p><img src="./docs/readme/clip-shop-ready.webp" alt="A project of eight product photos on gray, beige, blue and green backgrounds. Make Shop-Ready is chosen in the project menu, and one by one the products appear on white, centered in squares. Show Before switches to the originals and back. The project then shows all eight on white." width="800" loading="lazy" /></p>
<br>

## Recorded automations: do it once, repeat it

Press Record, edit one photo, save the steps. Approve three samples, and the app repeats the edit on
[every photo in the project](./docs/manual/automations.md#repeat-it-on-a-project). It can also run
[on a folder, from the command line](./docs/manual/automations.md#repeat-it-on-a-folder-from-the-command-line).

<p><img src="./docs/readme/record-automation.webp" alt="A project of eight product photos. One photo, a yellow cushion, is opened and Record is pressed; the edit makes it black and white with more contrast. The edit is named, saved and run on the project: three samples are approved, then all eight photos show before and after, ready to export." width="800" loading="lazy" /></p>
<br>

## The image engine

Some edits need a model. The [image engine](./docs/manual/general-image-editing.md) is optional: it
runs on your computer, plans the edit with a model you choose, and shows you the result to keep or
drop. Before the first request, a card names the service, what it receives and the spending limit.

Here it takes a spoon and its shadow off a table. Claude Sonnet 5.6 planned it, and Gemini painted it
in one $0.04 image call. The engine itself points out a small smudge to check.

<p><img src="./docs/readme/clip-engine-remove.webp" alt="A mug of coffee on a wooden table. A brush stroke marks the spoon beside it and the spoon's shadow, “remove the spoon and its shadow” is typed, the photo is sent on the Send card, and the spoon is gone. The engine notes a small dark smudge left in the wood." width="800" loading="lazy" /></p>
<br>

Attach a logo and say where it goes. Claude Sonnet 5.6 planned this one too. The logo was printed on
the computer itself, with no paid image call.

<p><img src="./docs/readme/clip-engine-logo.webp" alt="A white sneaker in front of a plain cardboard box. One click outlines the box, a logo file is attached, “print this logo on the front of the box lid” is typed, and the logo, a ring with a leaf beside the word HANDMADE, appears printed on the lid, clear of the shoe." width="800" loading="lazy" /></p>
<br>

## The whole editor

Words behind a mountain, one curves layer for the dusk, and the photo underneath still untouched.

<p><img src="./docs/readme/readme-editor-layers.jpg" alt="The editor in dark mode with a mountain lake at dusk. The white headline STILLWATER stands behind the peak. The Layers panel lists the headline's group, a line of text, a curves layer named Dusk and the photo; below it, the curve lies over a colored histogram." width="800" loading="lazy" /></p>

- **Select** with marquee, lasso, magic wand, quick selection, a color range, or the whole subject.
- **Paint and retouch** with brushes, gradients, clone, smudge, dodge and burn, and Liquify.
- **Undo** step by step, with bookmarks. If the tab closes before you save, a recovery copy waits.
- **Open** PNG, JPEG, WebP, GIF, BMP, AVIF, TIFF, HEIC, SVG, PSD, OpenRaster, and camera RAW from
  DNG, NEF and ARW files.
- **Save** a project file that keeps every layer, or export PNG, JPEG, WebP, AVIF, TIFF, BMP, PDF,
  SVG, PSD or OpenRaster. See [what each format keeps](./docs/manual/documents-and-files.md).

## In the works

A stronger [Ask](./docs/manual/ask.md) is new, on from the start and only in the Mac app, and it still
makes mistakes, so look at the results before you press Keep. It needs your Claude plan or a Claude
API key. Without one Ask works as before, and you can switch the new one off in Preferences, under
Ask, as [New Ask](./docs/manual/preferences-and-shell.md).

Claude, with your own sign-in, writes a program for your wish, and the program runs closed off
on your Mac. Ask says who gets your words and pictures before you send them. No paid image
model was used in these clips.

One sentence takes a mug off the kitchen table and puts it on a new ground:

<p><img src="./docs/readme/clip-ask-one-photo.webp" alt="A mug of coffee with a spoon on a wooden kitchen table, open in the Mac app. “Put the mug on a plain pale blue ground with a soft shadow, without the table and the spoon” is typed in Ask. After a cut in the wait, the same mug stands on pale blue with a soft shadow, and Keep is pressed." width="800" loading="lazy" /></p>
<br>

One sentence gives a set of product photos the same look. The photo whose edge went wrong is set
apart, with the reason, and is not kept with the others. (Three photos that Ask did badly on in a
first try were exchanged before this one was filmed.)

<p><img src="./docs/readme/clip-ask-one-look.webp" alt="A project of twelve product photos on different backgrounds. One sentence asks for the same light gray ground, size and soft shadow. A card says what goes to Claude, and Send is pressed. The products come back alike. A candle that stood on fur has a ragged edge: it is set apart as Needs a look, and the others are kept." width="800" loading="lazy" /></p>
<br>

One sentence numbers a whole project, and one Undo takes it all back:

<p><img src="./docs/readme/clip-ask-number.webp" alt="A project of twelve product photos. One sentence asks for numbers from 1 to 12 in round white badges. The numbers appear in the top left corners, and Keep puts them into the project. Then Undo Keep is chosen in the Edit menu, and all the badges are gone again." width="800" loading="lazy" /></p>
<br>

## Run it

You need Node 20 or later and a browser with WebGL2. Clone this repository, run these two commands,
and open the address the second one prints:

```bash
npm install
npm run dev
```

`npm run build` makes the finished app in `dist/`, and `npm run preview` serves it.

| If you want to | Do this |
|---|---|
| [Install it and work offline](./docs/manual/performance-and-privacy.md#offline-and-installing-as-an-app) | Open the built app and choose **Install** in your browser |
| [Host it yourself](./docs/DEPLOYMENT.md) | Serve `dist/` as static files with the headers in `public/_headers` |
| [Build the Mac app](./desktop/README.md) | `npm --prefix desktop ci`, then `npm --prefix desktop run package` |
| [Use the image engine](./docs/manual/automation-recipes.md#optional-general-image-task) | `npm run engine:doctor` says what is missing, then `npm run engine` and `npm run dev:engine` |
| [Prepare a folder of product photos](./docs/manual/catalogue.md) | `npm run catalogue:release -- --in DIR --out DIR` |
| [Repeat an automation on a folder](./docs/manual/automations.md) | `npm run automation:run -- --automation FILE --in DIR --out DIR` |
| [Let a coding agent drive it](./docs/AUTOMATION.md) | Give it the [agent kit](./automation-agent-kit/README.md) |

## Privacy

The standard build has no account, no upload, no analytics and no telemetry. Apart from its own
files it can download two models, one for cut-outs and one for clicking on things. Each comes only
after you press Download, and the request carries nothing about your photos.

In the Mac app, Ask can send your words, the names of your files and layers, small pictures of your
photo and places in it at full size to an AI account of your own. It first says who gets what, and
nothing goes out before you press. What your Mac can do by itself stays there.

Two things are optional, and each is a separate build:

- **The image engine** sends your words to the model service named on its card, and the photo too,
  unless you choose to send only words. An image service that is on can receive the photo either way.
  It starts switched on once you have set it up, with a $2.00 allowance; you can switch it off on the
  card or in **Preferences**.
- **The hosted build** adds sign-in and billing. It uploads a project only after you turn on
  **Cloud backup** for that project.

The full list is in [What leaves your device](./docs/manual/performance-and-privacy.md#what-leaves-your-device).

## Numbers

A WebGL2 compositor, 61 blend modes, and layer styles drawn on the GPU. The image math follows
documented GIMP and GEGL algorithms ([GIMP_ALGORITHMS.md](./GIMP_ALGORITHMS.md)).

- **63** non-destructive operations across 8 categories
- **61** GIMP/GEGL blend modes (40 default-linear + 21 legacy)
- **8** Photoshop-parity layer styles + **11** style presets
- **24** live-preview look presets

<details>
<summary>What is counted, and how</summary>

- **63 operations** — tone, color, blur, sharpen, noise, pixel, stylize and distort.
- **8 layer styles** — drop and inner shadow, outer and inner glow, bevel and emboss, stroke, and
  color and gradient overlay.

`npm run stats` counts them in the code. `npm run docs:check` fails when this page is out of date.

```text
$ npm run stats
Non-destructive operations     63
Operation categories           8
Blend modes                    61 (40 default, 21 legacy)
One-click look presets         24
Layer styles                   8
Layer-style presets            11
```

</details>

## Contributing

Start with [AGENTS.md](./AGENTS.md); it is the whole rule set. The
[architecture map](./docs/ARCHITECTURE.md) shows where things live, and the
[documentation index](./docs/README.md) leads to the rest. Run `npm run verify:quick` after each
change.

[MIT license](./LICENSE).
