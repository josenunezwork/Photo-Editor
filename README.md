<div align="center">

# GIMPshop Web

**A layered photo editor that runs in your browser.**

[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)](./tsconfig.json)
[![PWA](https://img.shields.io/badge/PWA-installable_·_offline-7c3aed)](#install-as-an-app-pwa)
[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e)](./LICENSE)

<a href="./docs/readme/readme-editor-layers.jpg">
  <img src="./docs/readme/readme-editor-layers.jpg" alt="The editor in the Pro workspace with a layered banner: two text layers over a product photo, the Layers panel, and the Inspector editing the photo's Color Temperature effect" width="1100" />
</a>

</div>

### See it in ninety seconds

<a href="./docs/readme/showcase.mp4">
  <img src="./docs/readme/showcase-teaser.gif" alt="Showcase teaser: Ask turns a dark headphones photo into a studio cut-out with a soft shadow, then a split wipe takes eight mismatched supplier photos to one white look" width="800" />
</a>

**[Watch the full showcase video (1:36, MP4)](./docs/readme/showcase.mp4)**: Ask and the image engine on
single messy photos, pointing at an object and saying what to change, a suggested look run across an eight-photo catalogue, and the layered editor. It is a
real, unstaged recording: every result is the app's own output from that take. The image engine planned with
Gemini 4 Hydrogen through the Antigravity CLI (`agy`). Long waits are shortened and labelled on screen. Every
photo was generated for the video with paid image generation, so no real products or brands appear.

[Full quality (2880×1800, 60 fps, about 57 MB)](https://github.com/josenunezwork/Photo-Editor/releases/download/showcase-v4/gimpshop-web-showcase-2880x1800-60fps.mp4)

GIMPshop Web is a client-side photo editor. Its image processing ports documented GIMP and GEGL
algorithms ([GIMP_ALGORITHMS.md](./GIMP_ALGORITHMS.md)): blend modes, tone and colour operations,
filters, selections and colour management. Layers are composited on the GPU with WebGL2 in linear
light. Every adjustment stays an editable node, so nothing is baked into pixels until you export.
The default build is a static site with no upload path. You can install it as an app and use it
offline.

## What it does today

### The editor

- **Layers**: raster, group, adjustment, text and vector layers, with masks, clipping, opacity,
  locks and non-destructive transforms. A WebGL2 compositor, 61 blend modes, and layer styles
  rendered on the GPU.
- **Selections**: marquee, lasso, magnetic lasso and magic wand, with add, subtract and intersect
  modes, feather, grow, shrink, Color Range, Quick Mask, saved selections, and on-device Subject,
  Background and Sky selection.
- **Adjustments and filters**: each one is a node in a per-layer effect stack that you can reorder,
  hide, fade or remove at any time.
- **Painting and retouching**: brush, pencil, eraser, bucket, gradient, clone, healing brush, smudge,
  dodge and burn, Liquify, Content-Aware Fill and Content-Aware Scale.
- **History**: undo and redo with retained GPU snapshots, named history snapshots, and crash
  recovery for open tabs.

<img src="./docs/readme/clip-recolour.gif" alt="A desk lamp photo with Ask open: one Point click on the lampshade outlines the whole lamp, arm and base included, “make it green” is typed, and the whole lamp turns green, with a Before and After divider sweeping across it. Then one brush stroke along a white sneaker outlines the whole shoe, “make this black” is typed, and the shoe turns black with its mesh and laces still visible" width="800" />

*Point at an object and say the colour: one click selects all of it, base included, and [Ask](./docs/manual/ask.md) recolours it on the device. White objects go dark and keep their texture.*

The feature counts below come from the runtime registries:

- **62 operations** — tone, colour, blur, sharpen, noise, pixel, stylize and distort.
- **8 layer styles** — drop and inner shadow, outer and inner glow, bevel and emboss, stroke, and
  colour and gradient overlay.

| | |
|---|---|
| **62** non-destructive operations across 8 categories | **61** GIMP/GEGL blend modes (40 default-linear + 21 legacy) |
| **8** Photoshop-parity layer styles + **11** style presets | **24** live-preview look presets |

<img src="./docs/readme/clip-live-slider.gif" alt="A candle photo in the Pro workspace: the pointer drags the Exposure slider in the Inspector's effect stack up and then down, and the photo brightens and darkens live as it moves" width="720" />

*Exposure is one node in the layer's effect stack: drag it and the photo follows.*

**File formats.** Open PNG, JPEG, WebP and HEIC/HEIF (phone photos, decoded on the device with
their colour profile), plus any other image type your browser can decode.
Export PNG, JPEG, WebP, TIFF (8- or 16-bit), BMP and PDF, and AVIF where the browser can encode it.
The native `.gimpshop` format keeps layers, masks, effect stacks, text and colour profiles.
Layered OpenRaster (`.ora`) and a common subset of PSD are supported for exchange, with warnings
when something cannot be kept. Camera RAW is not supported.
See [Documents and files](./docs/manual/documents-and-files.md).

### Projects

<a href="./docs/readme/readme-project-hub.jpg">
  <img src="./docs/readme/readme-project-hub.jpg" alt="The Project Hub listing eight local projects of product photos, with colour labels and photo counts" width="800" />
</a>

The app opens on the Project Hub. A project is a named collection of photos stored on this device.
No photos to hand? **Try a Sample Project** draws a small product set on the device so you can
walk the whole flow first.

- **Import** files or a whole folder into a project without opening a tab for each one.
- **Cull** in a full-screen view with star ratings, pick and reject flags, and keyboard navigation.
- **Versions**: save a version of a document and restore it, or open a copy, later.
- **Export** chosen photos, or the whole project as a portable `.gimpshoproj` archive that another
  device can import.

See [The Project Hub](./docs/manual/project-hub.md).

<a href="./docs/readme/readme-project-photos.jpg">
  <img src="./docs/readme/readme-project-photos.jpg" alt="A project holding twelve product photos with mixed backgrounds. Above the grid the page suggests a white look tried on three sample photos, before and after, with chips for size, background, room and a soft shadow" width="800" />
</a>

### Project methods: one edit for a whole catalogue

Use this to keep a product-photo catalogue consistent. Author an edit once from a few sample
photos, run it on hundreds of photos on the device, review the results, then export.

<img src="./docs/readme/clip-catalogue-look.gif" alt="A suggested look for a project of supplier photos: its Before and After sample pairs fill in on one white background, then a tap on the Soft Shadow chip updates the pairs in place" width="800" />

*A look suggested from three sample photos: tap a change and the sample pairs update before anything runs.*

- In a project, **Looks…** in the header lets you open saved looks or choose samples and save a *look*: canvas size,
  background, margin, shadow and logo handling. Run it on a selection or the whole project, review
  each result, choose **Keep**, and export the kept photos. While a look runs, the project page is
  the progress display: each tile shows whether its photo is waiting, working, ready or needs a
  check, and one status line above the grid names the next step.
- **Review** results in a Storefront Grid. **Most Different First** puts the results that differ
  from the rest of their section first (or from a result you pin as the reference) and says why,
  for example "Sits higher than the rest". **Hold the N That Differ** holds all of them in one press
  before **Keep All Ready**. **Undo the N That Differ** undoes the kept ones through each photo's own
  Undo, and **Stop** ends it after the photo in progress.

<img src="./docs/readme/clip-review-differ.gif" alt="The Sample Photos project of six product photos: Use This Look on All 6 is clicked and each tile goes from Working to Ready in turn. Review opens, Storefront Grid and Most Different First are turned on, the gift box and the mug move to the front with the lines “Has no shadow, unlike the rest” and “Shadow falls a different way from the rest”, and one press of Hold the 2 That Differ puts both on hold" width="800" />

*Run a look on the sample photos, then let review find the two results that do not match the rest and hold both in one press.*

- With the image engine connected, **Teach a Step** lets the engine write an extra on-device step
  from labelled examples. Some photos are held back as an unseen test and are never sent to the
  engine.

The same work runs from the command line. These commands work offline and make no model provider
requests:

| Command | What it does |
|---|---|
| `npm run catalogue:release -- --in DIR --out DIR` | One-command release: prepare every photo, run the method on the photos held for review, and write a report. Rerun the same command to resume. |
| `npm run catalogue:prepare` | Prepare staged images, a listing manifest and an exception list from listings, local images and one presentation spec. |
| `npm run method -- create` / `run` | Create a saved look file, or apply one to a folder of photos. |
| `npm run automation:run -- --automation FILE --in DIR --out DIR` | Repeat a recorded automation saved to a file on a folder of photos. Steps that add text or layers are held for the app. |
| `npm run catalogue:consistency` | Measure a folder and write a consistency report and contact sheet. |
| `npm run catalogue:fix` | Write corrected candidates from a consistency report. |
| `npm run catalogue:tone` | Apply an explicit tone policy to a folder. |

Originals are never changed. See [Prepare a catalogue](./docs/manual/catalogue.md),
[Compare and normalize a catalogue](./docs/manual/catalogue-consistency.md),
[Apply a saved look from the command line](./docs/manual/saved-look-cli.md) and
[Repeat a recorded automation on a folder](./docs/manual/automations.md).

### Recorded automations: record an edit once, repeat it

<img src="./docs/readme/record-automation.gif" alt="A two-mugs photo: Record, a box on one mug with more vibrance, Stop; the Automation sheet maps “skip photos with people” to a hold rule; Ask a model to check these steps sends the steps to Claude Haiku, which suggests the whole photo, and Use this applies it; the steps are tried on three photos; after Save, Run Automation… on a project approves three samples and checks the rest: two product photos ready, two photos of people held for review" width="800" />

*Record an edit once, steer it in plain words, try it on three photos, then run it on a project: products come back ready and photos of people are held for review.*

- Press **Record** in the History panel, edit the photo, then **Stop**. The **Automation** sheet lists
  each step and where it goes on a photo. A change that cannot be repeated yet is marked
  *not recorded* and left out.
- **Guide it** in plain words, for example "skip photos with people". A phrase the app cannot read is
  marked *Not understood* and ignored; **Ask a model to understand these** sends only those phrases
  and the list of rules the app knows, never the photo.
- **Ask a model to check these steps** looks at where each step goes and may suggest another place.
  A step that could go more than one way can be decided the same way. A card says who receives what
  before you send, nothing changes until you click **Use this**, and you can save without sending.
- **Try on 3 photos** shows a before and after for each photo and a reason for any step that does
  not fit. Nothing is saved.
- **Save as Automation**, or **Save to File…** to use it from the command line.
- In a project, **⋯ › Run Automation…** runs it on the whole project or a selection on this device.
  Some automations first ask you to approve up to three sample photos. Photos that need a look, such
  as a photo with a person when the automation skips people, are held and grouped by reason.
  **Export all ready** writes the ready copies to a folder or a zip; held photos are never exported,
  and nothing is saved until you export.

### Ask and the image engine

**Ask** opens beside a photo. Type a request such as "too dark" or "noir with a vignette", or
pick a suggested starting point. Ask shows a draft on the photo. Adjust it with "more" or "less",
hold **Before** or drag the before-and-after divider on the photo to compare, then choose **Keep** to apply editable operations at full size as one
undo step. By default Ask works on the device and uses no model provider.
See [Ask](./docs/manual/ask.md).

The **image engine** is optional. It handles requests that the on-device route cannot. It plans
an edit with a model, through a command-line model client or an API provider that you configure.
It then runs local image tools in a container sandbox on your machine. To try it:

```bash
npm run engine:doctor   # check what the engine needs
npm run engine          # start the engine on this machine
npm run dev:engine      # start the editor build that can connect to it
```

<img src="./docs/readme/clip-remove.gif" alt="A green mug on a wooden table with a spoon beside it: one Point click on the spoon outlines the whole spoon, “remove this” is typed, Send with photo is clicked on the card, and the engine's result shows the table with the spoon and its shadow gone and the crumbs around it still there" width="800" />

*Click the spoon, type “remove this” and send it with the photo: the engine plans the edit (here with Claude Sonnet 5.5 through `agy`), one paid image call (Nano Banana 3) fills the gap, and 0 pixels change outside it (the 52 s wait is cut).*

<img src="./docs/readme/clip-graphic.gif" alt="An amber candle jar on pink faux fur with Ask open: a logo file is attached in the Ask box, “print this logo on the front of the jar” is typed, “Let Gemini see this logo” is ticked on the Send card and Send with photo is clicked, and the result shows the logo, a ring with a leaf beside the word SPRIG, printed on the front of the glass jar" width="800" />

*Attach a logo, tick it for sending, and ask: the engine plans the print (here with Claude Sonnet 5.5 through `agy`), one paid image call prints it onto the jar, and the engine checks the print against your graphic before showing it. If the print does not match, you get the on-device placement instead (the 22 s wait is cut).*

If the engine cannot do one part of a request, it does the rest and says which part it left out
and why. A reference photo you attach and approve for sending is shown to the planner, so it
informs the plan. Paid image generation runs only when the planner judges that the edit needs new
pixels; the per-image hold, the spending limit and the Send card are unchanged.

The engine only works with the separate `agentic` build. The default and hosted builds cannot
connect to it. See [General image editing](./docs/manual/general-image-editing.md) and the
[Capability Matrix](./docs/CAPABILITY_MATRIX.md).

### Automation for coding agents

Coding agents can drive the editor as well as people. The automation surface includes:

- a `window.gimpshopAutomation` API and a DOM event bridge in the running app;
- an Agent Command inbox for tools that can only type into the page;
- a generated tool manifest and agent kit under `automation-agent-kit/`;
- command-line tools such as `npm run automation:project`, `npm run automation:agent-preflight` and
  `npm run automation:validate`.

Commands are checked against closed schemas and run the same editor actions you can run by hand.
See [Automation](./docs/AUTOMATION.md) and [Automation, recipes and batches](./docs/manual/automation-recipes.md).

### Desktop app (macOS, build it yourself)

`desktop/` holds an Electron shell around the same `agentic` editor for Apple silicon Macs. Over the
browser it adds:

- opening pictures from Finder (Open With or a double click), and dragging exported results back out
  to Finder;
- linking a folder to a project (**Import Folder as Project…**): the photos stay where they are and are
  read in place. Keep, Undo and versions never write into that folder; an edit is kept inside the app,
  and Undo goes back to the file in the folder;
- **Import from Photos…**, which copies the photos you pick from the Photos library into a project;
- the local image engine packaged inside the app, started with **Start Engine**;
- running SAM 3.1 selections on the Mac GPU, once a `desktop.json` file points at the model;
- **Watch Folder…** on a project page: new photos dropped into a folder you choose are added to the
  project and get a saved Look, and kept results are saved into a folder inside it;
- scheduling a saved Look to run on a project at a chosen time, with run progress on the Dock icon
  and a notice when the run finishes.

There is no download. You build the app on your own Mac; it is signed ad hoc only (not with a
developer identity, not notarised), has no auto-update, and is never published. The shell itself
sends nothing off the device; the engine follows the same sending rules as in the browser. See
[desktop/README.md](./desktop/README.md).

## Quick start

Requires Node 20 or later and a browser with WebGL2.

```bash
npm install
npm run dev            # Vite dev server
npm run build          # type-check and build the offline app into dist/
npm run preview        # serve the production build
npm run verify:quick   # typecheck, cached lint and the tests for your uncommitted changes
npm run gate           # landing check: pins, static checks, build, related tests, bundle checks
```

To deploy, serve `dist/` as static files. See [Deployment](./docs/DEPLOYMENT.md).

### Install as an app (PWA)

The default build ships a web manifest and a service worker. In a supporting browser, use the
browser's **Install** action. The installed app opens in its own window and works with no network
connection. A few large optional parts, such as the on-device segmentation model, download on first
use and are then cached. Open them once while online if you need them offline.
See [Offline and installing as an app](./docs/manual/performance-and-privacy.md#offline-and-installing-as-an-app).

### Feature stats

`npm run stats` prints the feature counts from the registries. `npm run docs:check` fails if this
README drifts from them.

```text
$ npm run stats
Non-destructive operations     62
Operation categories           8
Blend modes                    61 (40 default, 21 legacy)
One-click look presets         24
Layer styles                   8
Layer-style presets            11
```

## Architecture in brief

TypeScript objects hold the document model. Every change goes through a Zustand store, which
records a reversible command in the history. A canvas bridge owns all GPU resources. The WebGL2
compositor renders each visible layer bottom to top: source texture, effect stack, mask and
opacity, layer styles, then the blend into a float accumulator, and finally conversion to sRGB for
display. The UI uses React, Tailwind and Radix.

The slowest CPU work loads WebAssembly on first use: Denoise, Median filter, Retinex, Oil Paint, Total
Variation Denoise, Anisotropic Smooth, Ink Sketch, Surface Blur, Superpixel Mosaic and Match Color in the
filter worker, export resizing, and JPEG export at quality 90 or above. Each module is pinned by
SHA-256, and the JavaScript path stays as the fallback. The Healing brush stays quick with large
brushes: a 511 px dab takes about a tenth of the time it used to. Project batch export can keep each
JPEG or WebP file under a size you set. On the command line, Prepare runs
several editor sessions sized to the machine, and decodes JPEG with libjpeg-turbo when its add-on
has been built (`npm run native:jpeg-turbo`).

| Folder | Contents |
|---|---|
| `src/engine` | WebGL2 compositor, shaders and the operation registry |
| `src/model` | Document, layer, mask and selection types |
| `src/state` | Zustand store and undo history |
| `src/tools` | Paint, selection and crop algorithms |
| `src/lib` | Pure modules grouped by subject, including automation, colour, export and project code |
| `src/ui` | React panels, canvas, menus and dialogs |
| `src/automationRuntime` | The live automation bridge in the app |
| `scripts/` | Checks, the gate and the command-line pipelines ([index](./scripts/README.md)) |
| `supabase/` | The optional hosted control plane |

Read [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for the full map,
[GIMP_ALGORITHMS.md](./GIMP_ALGORITHMS.md) for the image maths, and the
[documentation router](./docs/README.md) for everything else.

## Privacy

The default build runs in the browser and works offline. It has no upload path, no analytics and
no telemetry. Apart from the app's own files, its only download is a pinned on-device segmentation
model (about 176 MB), fetched once on first use and cached. That download carries no photo or project data. Undo history, recovery
data, recents, local analytics and file handles never leave the device in any build.

**Optional hosted mode.** A separate hosted build adds passwordless sign-in with a CAPTCHA,
admission leases for a limited pool of free seats, and billing. It is not available offline. It
uploads project content only when a signed-in user turns on **Cloud backup** for one project. That
uploads the project's metadata (name, notes, colour tag, thumbnails, ratings and flags) and the
`.gimpshop` archive of each stored document to a private, owner-scoped store. It does not upload
version history or files linked from disk. See
[What leaves your device](./docs/manual/performance-and-privacy.md#what-leaves-your-device) and
[Database architecture](./docs/DATABASE_ARCHITECTURE.md).

**Optional image engine.** The engine runs only in the `agentic` build, and only when you start it
on your machine. Connecting shares nothing. Before the first request, a card names the model
service and the spending limit, and lets you choose what to send:

- **Send with photo** sends your words, metadata and photo previews to the named model provider.
- **Send only words to the planner** sends the planner your words and metadata only; an image service
  that is on still receives the photo.
- When paid image editing is on, the named image service may receive the whole photo or a crop.
  This starts enabled when a service is available, with a $2.00 starting allowance. You can turn
  it off in the request setup or in **Preferences**.

The `agentic` build can also let Ask use your own model API key, after you review the exact
recipient and what is shared. See [Ask](./docs/manual/ask.md#using-a-model) and
[General image editing](./docs/manual/general-image-editing.md).

## Contributing

Start with [AGENTS.md](./AGENTS.md), which sets the project rules and wins over other documents.
[CLAUDE.md](./CLAUDE.md) gives the read order and the verification steps. The
[documentation router](./docs/README.md) points to the right document for each subsystem. Run
`npm run verify:quick` after each change.

## License

[MIT](./LICENSE).
