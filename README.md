<p><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/readme/title-dark.webp"><img src="./docs/readme/title-light.webp" alt="Creative Gates. Say what you want. The photo changes."></picture></p>

<p align="center"><picture>
<source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="./docs/readme/still-wish-dark.webp">
<source media="(prefers-reduced-motion: reduce)" srcset="./docs/readme/still-wish-light.webp">
<source media="(prefers-color-scheme: dark)" srcset="./docs/readme/film-wish-dark.webp">
<img src="./docs/readme/film-wish-light.webp" alt="A golden retriever runs along a beach at sunset, and a person walks far behind it. Under the photo a wish is typed: Take the person at the back out of the picture, and use the free space on that side for the headline Long walks, happy dogs. The person fades away, and the headline stands in the sky.">
</picture></p>

<p align="center">A photo editor with layers, for the browser and the Mac. Free and open source.<br><a href="#run-it">Run it</a> · <a href="./docs/manual/README.md">Manual</a></p>

## Your wish is my command

That is Ask. One photo, one sentence:

The walker is gone, and the headline stands where there was room for it. The dog did not change by a single pixel.

This is a real wish, typed on the command line of a Mac. Claude wrote a small Python program for it, and the program ran on the Mac. It took 2 minutes and 11 seconds; the film leaves out the wait.

Ask still makes mistakes. Look at every result, large, before you use it.

Smaller wishes need no Claude. In the app, click a thing, say “make it blue”, and your own computer does it. [What you can say](./docs/manual/ask.md#what-you-can-say)

## A whole folder

Product photos come back on one background, at one size, on one line.

<p><picture>
<source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="./docs/readme/still-set-dark.webp">
<source media="(prefers-reduced-motion: reduce)" srcset="./docs/readme/still-set-light.webp">
<source media="(prefers-color-scheme: dark)" srcset="./docs/readme/film-set-dark.webp">
<img src="./docs/readme/film-set-light.webp" alt="Six product photos of different shapes and colors: a mug, a backpack, a bowl, a lamp, a vase and a shoe. One after the other they change to the same pale background and the same size. At the end coral frames mark two to look at: the bowl for its light, the shoe for its edge.">
</picture></p>

Claude Code wrote a program of three lines for this. The program ran for 2 minutes and 25 seconds, and while it ran nothing left the computer. Claude Code itself gets your words, and any photo that it opens. The program used the stronger of two cut-out models, which `npm run desk:models` [fetches once](./desktop/README.md#the-python-desk). What the code doubts is named, with the reason, and waits for you: here the bowl, lit from the other side, and the edge of the shoe.

In the app, [Make Shop-Ready](./docs/manual/project-hub.md#make-a-whole-project-shop-ready) puts a project on white with one click. It is strict, and leaves a photo as it was when it is not sure of it.

## Ask in the Mac app

Your photo stays large, and the result stands in its place. Hold **Before** to see the photo as it was. Nothing changes until you press **Keep**, and one Undo takes it back. **Edit by Hand** brings the panels.

<p><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/readme/ask-photo-dark.webp"><img src="./docs/readme/ask-photo-light.webp" alt="The dog on the beach fills the editor, with the headline in the sky and the person gone. Under the photo a bar says what was done, with Before, Say More and Keep. The panels are away; a button says Edit by Hand."></picture></p>

Several photos lie on one sheet. Those to look at are marked, and wait until you accept them, have them made again or leave them out.

<p><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/readme/ask-folder-dark.webp"><img src="./docs/readme/ask-folder-light.webp" alt="Six product photos on one sheet in the editor. Four have a check mark. The bowl and the shoe have a red frame and the words Please look. Above them: 2 wait for you, Save 4 Files."></picture></p>

These two pictures show the app with the results of the command-line runs above laid in. The app cannot run Python programs yet, so its own results can differ. A wish like these goes to your own Claude.

## Files with layers

Give it a card in layers and a list, and get a card for each row. The words stay text in the Photoshop file, so you can still change them.

<p><img src="./docs/readme/cards.webp" alt="Three cards made from one layered file: Clay bowl, $32. Linen lamp, $95. Speckled mug, $24."></p>

[What a Photoshop file keeps](./docs/manual/saving-and-export.md#files-with-layers)

## A full editor, too

Layers, masks, curves, text, brushes, selections and filters are all there to use by hand. [See what each tool does](./docs/manual/README.md)

<p><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/readme/editor-dark.webp"><img src="./docs/readme/editor-light.webp" alt="A picture of a glowing lamp with the words Good evening, open in the editor. On the right are its five layers, Title, Lamp, Shadow, Light and Wall, and the settings of the text."></picture></p>

## Run it

You need [Node](https://nodejs.org) 20 or later and a browser with WebGL2. There is no ready-made download yet: copy this repository with the **Code** button, then run this in its folder.

```bash
npm install
npm run dev
```

Open the address it prints. **Start** has sample photos to try.

More: [the Mac app](./desktop/README.md) · [offline use](./docs/manual/performance-and-privacy.md#offline-and-installing-as-an-app) · [hosting it](./docs/DEPLOYMENT.md)

## With your coding agent

Open this folder in Claude Code or Codex and say what you need. [Five guides](./.claude/skills) tell it how; point Codex to them. Or type the commands yourself, after `npm --prefix desktop ci`, once.

This does much the same in one command, with the smaller cut-out model: look at the heel of the shoe. It costs nothing:

```bash
mkdir photos
cp src/ui/hub/samples/sample-product-*.jpg photos
npm run ask -- line \
  "photos.same({ground: '#f4f1ec', size: [1200, 1200], fills: 0.7, foot: 0.85})" \
  --front 4 --in photos --out set
```

The cards need no model either, but a list and a card file of yours. [How to make them](./.claude/skills/creative-gates-catalog/SKILL.md)

A wish needs a Mac and your own Claude. Run `sh desktop/python/setup.sh` once first. The command tells you what is sent and what it can cost, and waits for your yes:

```bash
npm run ask -- python --out out \
  --in src/ui/hub/samples/sample-photo-dog.jpg \
  --say "Take the person at the back out"
```

Your originals are never changed. [Every command](./docs/agents/ask-cli.md)

## What works where

| | Browser | Mac app | Command line |
|---|---|---|---|
| The full editor | Yes | Yes | |
| Color, light, crop, size, and marked or cut-out edits | Yes | Yes | |
| Clean cut-outs, finding things by name, and taking things away | Needs the Mac app (optional **Use Simpler Cut-Out** in the browser) | Yes | Yes, on a Mac |
| Wishes of several steps, layouts, and lists | Not yet in the browser (Ask says so) | Yes, with your own Claude (without Python programs yet) | Yes, on a Mac |
| A folder in one look | Color, light, and crop | Yes, or as you ask Claude | Any color and size |

On opaque cut-outs in a browser with WebAssembly, **Use Simpler Cut-Out** waits until you press it, then runs a smaller model on your device (a one-time download if not cached) without sending your photo. Edges can be rougher than the Mac app.

## What leaves your computer

Nothing, until you start it. Opening, editing, projects and export send nothing. There is no account, no tracking and no advertising.

- **A wish to Claude** sends your words, the names of files and layers, small pictures of your photo and, for a closer look, places in it at full size. You are told first.
- **It goes to** your own Claude account, or to the other AI command that the app names. On a Claude plan, Claude's own program adds your account's e-mail address and number, a number for your Mac, and its system.
- **The image engine**, only once you have set it up, sends your words and the photo, or a part of it, to the services on its card, after you press **Send**. It has a spending limit.
- **Downloads** of larger parts come once, when you first need them. They carry nothing about your photos.
- **A coding agent** sees the pictures that it opens, so they go to its maker.

[The full list](./docs/manual/performance-and-privacy.md#what-leaves-your-device). Someone who hosts the app can add [a sign-in and a cloud backup](./docs/manual/hosted-access.md): they send the host your e-mail address, that you are active, and the projects that you back up.

## Contributing

Start with [AGENTS.md](./AGENTS.md) and the [map of the code](./docs/ARCHITECTURE.md). The image math follows [GIMP and GEGL](./GIMP_ALGORITHMS.md).

The photos on this page were made with an image model: no real products, people or shops. [MIT license](./LICENSE).
