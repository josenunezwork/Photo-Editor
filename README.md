<div align="center">

<img src="./public/icon.svg" alt="The sign of Creative Gates: a moon of small white arches and one coral door" width="56" />

# Creative Gates

**Say what you want and get finished pictures: one photo, or a whole folder.**

A photo editor with layers. In the browser you get the whole editor. The Mac app has it too, and there Ask can also work with Claude.

[Try it](#run-it) · [A whole folder](#a-whole-folder-one-look) · [The editor](#the-full-editor) · [Command line](#from-the-command-line-and-with-a-coding-agent) · [Privacy](#your-photos-stay-with-you) · [Manual](./docs/manual/README.md)

<p><img src="./docs/readme/hero-said.webp" alt="Two wishes and what came of them. “We have this shoe in coral, navy and olive. Show all three next to each other on one sheet, with the name of the color under each”: one photo of a coral shoe becomes a sheet with three shoes. “Take the person at the back out of the picture, and use the free space on that side for the headline Long walks, happy dogs”: a dog runs on a beach, the walker behind it is gone, and the headline stands in the sky." width="1000" /></p>

</div>

Both are real requests, made with `npm run ask` on a Mac and replayed here without the wait: 77 seconds for the shoes,
2 min 11 s for the dog. Claude wrote a program for each, and it ran on the Mac. These are good results; some wishes still
go wrong. In the Mac app, this way of Ask is not switched on yet.

All photos here were made with an image model: no real people, products or shops. Most are
[the samples that come with the app](./src/ui/hub/samples), and their files say so. In the clips below, waits are cut and
some parts play faster.

## One sentence, one picture

Click a thing and say what should happen to it. This is done on your own computer, and nothing changes until you press
**Keep**. [What you can say](./docs/manual/ask.md#what-you-can-say)

<p><img src="./docs/readme/clip-recolour.webp" alt="A coral knit running shoe in the editor. One click outlines it, “make it blue” is typed in Ask, and a blue draft appears. A divider is dragged across to compare before and after, then Keep is pressed. The knit, the laces and the white sole stay as they were." width="800" loading="lazy" /></p>

For harder wishes the Mac app asks Claude, with your own plan or API key. Claude writes a program, and the program runs
closed off on your Mac. You are told first who gets what.

This part is new and still makes mistakes. Look at a result before you keep it.

## A whole folder, one look

**With one button.** [Make Shop-Ready](./docs/manual/project-hub.md#make-a-whole-project-shop-ready) puts every product
of a project on white, at one size, with a soft shadow. It runs on your computer. A photo it is unsure about stays as
it was, with the reason.

It is made for products on a plain background, and it is strict: of 24 test photos that we gave it, it finished 9 and left
15 as they were. Some edges come out a little rough, so look at the results large. The clip shows four easy ones and one
that it left.

<p><img src="./docs/readme/clip-shop-ready.webp" alt="A project of five product photos on green, gray, pink, white and blue backgrounds. Make Shop-Ready is chosen in the project menu, and one by one a coral shoe, a clay bowl, a lamp and a vase appear on white, centered in squares. A white sneaker is left as it was, and the reason is given: parts of the product look just like the background. Show Before switches to the originals and back." width="800" loading="lazy" /></p>

**With one sentence**, in the Mac app, with Claude. For example: "Make them all look alike: the same light gray
background, the same size and the same soft shadow." A photo that looks wrong is set apart with the reason, and you choose
which results to keep.

**With one command**, without any model: [see it below](#from-the-command-line-and-with-a-coding-agent).

Or edit one photo and [give the edit to the others](./docs/manual/adjustments.md#the-same-on-other-photos), or
[record your steps](./docs/manual/automations.md) and repeat them.

## Layered files

Give it a layered Photoshop file and a list, and get a card for each row, in every size you name. No model is asked.

<p><img src="./docs/readme/clip-cards.webp" alt="One command fills a layered card file from a list. Five product photos become five cards, each with its name and price: speckled mug, navy backpack, clay bowl, linen lamp, ribbed vase." width="800" loading="lazy" /></p>

The words on a card stay text. Open its Photoshop file in the editor, type another title, and save it to your
projects.

<p><img src="./docs/readme/clip-layers.webp" alt="A card made as a Photoshop file is open in the editor: a photo of a lamp, the title Linen lamp and the price $95, each on a layer of its own. The title is chosen, Evening lamp is typed in its place, in the same type and at the same spot, and the card is saved to Projects." width="800" loading="lazy" /></p>

Save a layered picture as a Photoshop file, and your words stay text there, too, in most fonts: also struck-out prices,
underlined words and text in a box. Words on a curve, turned or scaled become a picture, and you are told before you
save. [What a Photoshop file keeps](./docs/manual/saving-and-export.md#files-with-layers)

In the editor, [Same in Another Size](./docs/manual/transform-and-crop.md#the-same-picture-in-other-sizes) turns one
design into a square, a story and a banner.

<p><img src="./docs/readme/clip-sizes.webp" alt="A yellow poster with the words Pack light beside a navy backpack is open in the editor. In the Same in Another Size dialog, Square, Story and Banner are chosen. Each opens in its own tab, rearranged to fit; in the tall Story the words stand above the backpack." width="800" loading="lazy" /></p>

## The full editor

Layers, masks, curves, text, brushes, selections and filters, in the browser or the Mac app. Here
[Put Behind](./docs/manual/layers.md#put-a-layer-behind-something-in-the-photo) sets a word behind a shoe; it stays text.

<p><img src="./docs/readme/clip-behind.webp" alt="A photo of a floating coral running shoe with the word VITAL in huge white letters across it. A right-click on the word, Put Behind, one press on the shoe, and the letters stand behind the shoe. The word is then dragged up a little and stays behind it." width="800" loading="lazy" /></p>

[Select Subject](./docs/manual/selections.md#subject-background-and-sky) and the Hair Brush cut out a portrait with
curly hair.

<p><img src="./docs/readme/clip-cutout.webp" alt="A portrait of a woman with long curly hair in front of a terracotta wall. Select Subject finds her, the Hair Brush is painted along the outer curls, a brush mends the sleeve and takes the last shadow of the wall away, and the backdrop turns white, pink and then sand. Close up, single curls stand out against the sand." width="800" loading="lazy" /></p>

The [Healing Brush](./docs/manual/painting.md#take-something-away) takes scratches out of an old print. (We scratched it
ourselves.)

<p><img src="./docs/readme/clip-heal.webp" alt="A faded, scratched print of a woman with a bicycle by the sea. The Healing Brush is drawn along the scratches and a crease, and they disappear. Auto Color then takes the yellow cast away. Before shows the damaged print once more, then the healed one returns." width="800" loading="lazy" /></p>

| | |
|---|---|
| **Opens** | PNG, JPEG, WebP, GIF, BMP, AVIF, TIFF, HEIC, SVG, PSD, OpenRaster, and camera RAW from DNG, NEF and ARW files |
| **Saves** | A project file with every layer, or PNG, JPEG, WebP, AVIF, TIFF, BMP, PDF, SVG, PSD, OpenRaster ([what each keeps](./docs/manual/documents-and-files.md)) |
| **Has** | 63 operations that leave the photo untouched, 61 blend modes, 8 layer styles, 24 looks (`npm run stats` counts them) |
| **Also** | [Panorama](./docs/manual/documents-and-files.md#start-with-an-empty-canvas), [merged exposures](./docs/manual/layers.md#merge-layers), [Content-Aware Fill](./docs/manual/painting.md#take-something-away), [skin](./docs/manual/filters.md#clean-up), [every filter shown on your photo](./docs/manual/filters.md#see-them-all-on-your-own-photo) |

[Watch the editor for a minute](./docs/readme/showcase.mp4) (1:08).

## From the command line, and with a coding agent

`npm run ask` does this kind of work on files. Your originals are never changed, and results go into a folder of their
own. A wish in words says first what is sent and what it can cost, and waits for your yes. The other commands here ask no
model, send nothing and cost nothing.

| You want | Type |
|---|---|
| A wish in words, by your Claude (on a Mac) | `npm run ask -- python --in dog.jpg --out out --say "Take the person at the back out"` |
| A folder on one ground, at one size | `npm run ask -- line "photos.same({ground: '#f4f1ec', size: [1200, 1200], fills: 0.7, foot: 0.85})" --front 4 --in photos --out set` |
| To look through a run, yes or no | `npm run ask -- review --out set` |
| Cards from a layered file and a list | `npm run ask -- cards card.psd --list list.csv --photos set --out cards --sizes 1:1,story` |
| To run a Python program of your own on photos (on a Mac) | `npm run ask -- python --run program.py --in photos --out out` |

Here is the second line of the table. The six photos took 54 seconds. Five came out as good and one to look at, because
the shoe leans.

<p><img src="./docs/readme/clip-folder.webp" alt="One command is typed. Six product photos on colored grounds, a backpack, a bowl, a lamp, a mug, a vase and a shoe, come back on one light ground, at one size and on one foot line." width="800" loading="lazy" /></p>

Each photo comes out as good, to look at, or left alone, with the reason. "Good" means that code found no fault; nobody
has looked yet.

A product that its photo cuts off does not stop a folder: `line` leaves it at that edge, names
it as the one to look at, and the others stay good.
In a Python program, `cg.each` makes the other photos and names the one that failed. `line`, recipes and price cards go on
in the same way past a photo that cannot be opened. A line that takes photos by their place, such as `photos[2]`, stops
instead, so that it never changes another photo than you mean.

**Ctrl-C** stops a wish and keeps the picture that is finished by then. The command says that nobody finished checking it.

**With Claude Code or Codex:** open this folder and ask for what you need. The agent writes the steps itself, and the
commands above run them without asking another model. Five written guides tell it how:
[changing photos](./.claude/skills/creative-gates-ask/SKILL.md),
[one change to one photo](./.claude/skills/creative-gates-line/SKILL.md),
[a folder to one look](./.claude/skills/creative-gates-one-look/SKILL.md),
[a catalog from a list](./.claude/skills/creative-gates-catalog/SKILL.md) and
[a Python program](./.claude/skills/creative-gates-python/SKILL.md). Claude Code finds them by itself; point Codex to
them. Your agent sees the pictures it opens, so they go to its maker.

[Every command and option](./docs/agents/ask-cli.md)

## Your photos stay with you

Opening, editing, projects and export send nothing. There is no account, no tracking and no advertising. Something leaves
your computer only when you start it:

- **Ask with Claude** (Mac app and `--say`) sends your words, file and layer names, small pictures of your photo and, for
  a closer look, places in it at full size. They go to your own Claude account, or to the other AI command that the line
  at the box names, and you are told first. On a Claude plan, Claude's own program adds your account's e-mail address and
  number, a number for your Mac and its system.
- **The image engine**, only once you have set it up, sends your words and the photo or a part of it to the services
  named on its card, after you press **Send**. It has a spending limit.
- **Downloads**, such as the part that finds objects, come once, when you first use what needs them. The app asks before
  some of the large ones. They carry nothing about your photos.

[The full list](./docs/manual/performance-and-privacy.md#what-leaves-your-device). Whoever hosts the app can build it with
a sign-in and an optional cloud backup; [this is what that version sends](./docs/manual/hosted-access.md).

## Run it

You need [Node](https://nodejs.org) 20 or later and a browser with WebGL2. There is no ready-made download yet.
Copy this repository to your computer (the **Code** button at the top of its page), then run this in its folder:

```bash
npm install
npm run dev
```

Open the address that it prints. **Start** has sample photos to try.

| If you want | Do this |
|---|---|
| The Mac app, for this Mac (Apple chip, macOS 15 or later) | `npm --prefix desktop ci`, then `npm --prefix desktop run package` ([more](./desktop/README.md)) |
| `npm run ask` | `npm --prefix desktop ci`; for `ask -- python` also `sh desktop/python/setup.sh`, once, about 80 MB |
| To use it offline | `npm run build`, `npm run preview`, open it and leave it open for a minute; **Install** in your browser gives it its own window ([more](./docs/manual/performance-and-privacy.md#offline-and-installing-as-an-app)) |
| To host it | Serve `dist/` with the headers in `public/_headers` ([more](./docs/DEPLOYMENT.md)) |
| The image engine | `npm run engine:doctor` says what is missing ([more](./docs/manual/general-image-editing.md)) |

## Contributing

Start with [AGENTS.md](./AGENTS.md), the rules for people and agents, and the [map of the code](./docs/ARCHITECTURE.md).
Run `npm run verify:quick` after each change. The image math follows documented GIMP and GEGL algorithms
([GIMP_ALGORITHMS.md](./GIMP_ALGORITHMS.md)).

[MIT license](./LICENSE).
