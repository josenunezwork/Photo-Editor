<div align="center">

# GIMPshop Web

**A layered photo editor that runs in your browser.**

[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)](./tsconfig.json)
[![PWA](https://img.shields.io/badge/PWA-installable_·_offline-7c3aed)](#install-as-an-app-pwa)
[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e)](./LICENSE)

<a href="./docs/readme/readme-editor-layers.jpg">
  <img src="./docs/readme/readme-editor-layers.jpg" alt="The editor with the sunset sample photo, a Golden Hour headline and a smaller line under it as text layers, three layers in the Layers panel, and Color Temperature open in the Adjust panel with its Cool to Warm color pad" width="1100" />
</a>

</div>

### See it in ninety seconds

https://github.com/user-attachments/assets/0d5494b2-9239-41b7-a23e-de38794226a8

**[Open the video file (1:33, MP4)](./docs/readme/showcase.mp4)**: a new project is started; in the sample project a suggested look is tried on three photos,
adjusted, run on all six and reviewed; one click and one sentence recolor a mug; Free Transform, looks and Levels
in the layered editor; and a recorded automation that is saved, run on a project, checked and exported. It is a real recording
of the app: every result is its own output from that take, on this device. Sped-up parts are labeled on
screen, and the on-device models were loaded before filming. The photos are the app's built-in samples, so no real products or brands appear. The player above and the
full-quality file below still show the previous edition, filmed before the current icons and controls.

[Full quality (2880×1800, 60 fps, about 23 MB)](https://github.com/josenunezwork/Photo-Editor/releases/download/showcase-v4/gimpshop-web-showcase-2880x1800-60fps.mp4)

GIMPshop Web is a client-side photo editor. Its image processing ports documented GIMP and GEGL
algorithms ([GIMP_ALGORITHMS.md](./GIMP_ALGORITHMS.md)): blend modes, tone and color operations,
filters, selections and color management. Layers are composited on the GPU with WebGL2 in linear
light. Every adjustment stays an editable node, so nothing is baked into pixels until you export.
The default build is a static site with no upload path. You can install it as an app and use it
offline.

## What it does today

### The editor

- **Layers**: raster, group, adjustment, text and vector layers, with masks, clipping, opacity,
  locks and non-destructive transforms. A WebGL2 compositor, 61 blend modes, and layer styles
  rendered on the GPU.
- **Selections**: marquee, lasso, magnetic lasso, magic wand and quick selection, with add, subtract and intersect
  modes, feather, grow, shrink, Color Range, Quick Mask, saved selections, and on-device Subject,
  Background and (experimental) Sky selection.
- **Adjustments and filters**: each adjustment and Filter-menu effect is a node in a per-layer effect
  stack that you can reorder, hide, fade or remove at any time. The photo filters in the Image menu,
  such as **Denoise…**, change the layer's pixels in one undo step. Most of them stay inside a
  selection, and Denoise works on the full-size photo.
- **Painting and retouching**: brush, pencil, eraser, bucket, gradient, clone, healing brush, smudge,
  dodge and burn, Liquify, Content-Aware Fill and Smooth Fill at full size, and Content-Aware Scale.
- **History**: undo and redo with retained GPU snapshots, named history snapshots, and crash
  recovery for open tabs.

<img src="./docs/readme/clip-recolour.gif" alt="A recolor in Ask on the sample Ceramic mug: one click on the photo outlines the mug, “make it green” is typed and sent, the green mug appears as a draft with Before, Discard and Keep, a divider is dragged across it to compare before and after, and Keep is pressed" width="800" />

*One click marks the mug, one sentence changes its color, on this device ([Ask](./docs/manual/ask.md)). Brush marks a smaller part.*

The feature counts below come from the runtime registries:

- **63 operations** — tone, color, blur, sharpen, noise, pixel, stylize and distort.
- **8 layer styles** — drop and inner shadow, outer and inner glow, bevel and emboss, stroke, and
  color and gradient overlay.

| | |
|---|---|
| **63** non-destructive operations across 8 categories | **61** GIMP/GEGL blend modes (40 default-linear + 21 legacy) |
| **8** Photoshop-parity layer styles + **11** style presets | **24** live-preview look presets |

<img src="./docs/readme/clip-live-slider.gif" alt="The sunset sample photo in the editor: the Exposure slider in the Adjust panel is dragged up, down and back to zero, and the photo brightens and darkens as the pointer moves" width="720" />

*Exposure is one node in the layer's effect stack: drag it and the photo follows.*

**File formats.** Open PNG, JPEG, WebP, GIF, BMP, AVIF, TIFF, HEIC/HEIF (phone photos,
decoded on the device with their color profile) and camera RAW (DNG, NEF and ARW). An animated image opens as its first frame.
Export PNG, JPEG, WebP, TIFF (8- or 16-bit), BMP and PDF, and AVIF where the browser can encode it.
The native `.gimpshop` format keeps layers, masks, effect stacks, text and color profiles.
Layered OpenRaster (`.ora`) and a common subset of PSD are supported for exchange, with warnings
when something cannot be kept.
See [Documents and files](./docs/manual/documents-and-files.md).

### Projects

<a href="./docs/readme/readme-project-hub.jpg">
  <img src="./docs/readme/readme-project-hub.jpg" alt="The Projects screen with eight projects as mosaics of sample photos, six of them with color labels" width="800" />
</a>

The app opens on the Project Hub. A project is a named collection of photos stored on this device.
The first save asks the browser to keep that storage; a browser can refuse, and may then clear
projects when space runs low.
No photos to hand? **Try a Sample Project** draws a small product set on the device so you can
walk the whole flow first.

- **Import** files or a whole folder into a project without opening a tab for each one.
- **Cull** in a full-screen view with star ratings, pick and reject flags, and keyboard navigation.
- **Versions**: save a version of a document and restore it, or open a copy, later.
- **Export** chosen photos, or the whole project as a portable `.gimpshoproj` archive that another
  device can import.

See [The Project Hub](./docs/manual/project-hub.md).

<a href="./docs/readme/readme-project-photos.jpg">
  <img src="./docs/readme/readme-project-photos.jpg" alt="The Sample products project: a suggested look with Before and After pictures of a honey jar, a mug and a can, its size, background and room choices, and the six photos below" width="800" />
</a>

### Project methods: one edit for a whole catalog

Use this to keep a product-photo catalog consistent. Author an edit once from a few sample
photos, run it on hundreds of photos on the device, review the results, then export.

<img src="./docs/readme/clip-catalogue-look.gif" alt="A suggested look: the After pictures of a honey jar, a mug and a can fill in on a white background, then Adjust opens, Light gray is chosen and the three After pictures update" width="800" />

*A look suggested from three sample photos: tap a change and the sample pairs update before anything runs.*

- In a project, **Looks…** in the header lets you open saved looks or choose samples and save a *look*: canvas size,
  background, margin, shadow and logo handling. Run it on a selection or the whole project, review
  each result, choose **Keep**, and export the kept photos. While a look runs, the project page is
  the progress display: each tile shows whether its photo is waiting, working, ready or needs a
  check, and one status line above the grid names the next step.
- **Review** results in a Storefront Grid. **Most Different First** puts the results that differ
  from the rest of their section first (or from a result you pin as the reference) and says why,
  for example "Sits higher than the rest". **Set Aside the N That Differ** sets all of them aside in one press
  before **Keep All Ready**. **Undo the N That Differ** undoes the kept ones through each photo's own
  Undo, and **Stop** ends it after the photo in progress.

<img src="./docs/readme/clip-review-differ.gif" alt="The Sample products project of six product photos: Use This Look on All 6 is clicked and the tiles turn from Working to Ready. In Review Results, Storefront Grid and Most Different First are turned on, the gift box and the mug move to the front with the lines “Has no shadow, unlike the rest” and “Shadow falls a different way from the rest”, and one press of Set Aside the 2 That Differ sets both aside" width="800" />

*Run a look on the sample photos, then let review find the two results that do not match the rest and set both aside in one press.*

- With the image engine connected, **Teach a Step** lets the engine write an extra on-device step
  from labeled examples. Some photos are held back as an unseen test and are never sent to the
  engine.

The same work runs from the command line. These commands work offline and make no model provider
requests, except `catalogue:fix --class-cascade` (unless you add `--no-paid`) and
`catalogue:release --paid-outline`:

| Command | What it does |
|---|---|
| `npm run catalogue:release -- --in DIR --out DIR` | One-command release: prepare every photo, run the method on the photos held for review, and write a report. Rerun the same command to resume. |
| `npm run catalogue:prepare` | Prepare staged images, a listing manifest and an exception list from listings, local images and one presentation spec. |
| `npm run method -- create` / `run` | Create a saved look file, or apply one to a folder of photos. |
| `npm run automation:run -- --automation FILE --in DIR --out DIR` | Repeat a recorded automation saved to a file on a folder of photos. Steps that add text or layers are held for the app. |
| `npm run catalogue:consistency` | Measure a folder and write a consistency report and contact sheet. |
| `npm run catalogue:fix` | Write corrected candidates from a consistency report. |
| `npm run catalogue:one-shape` | Give every photo one shape and size, keeping its own backdrop. |
| `npm run catalogue:tone` | Apply an explicit tone policy to a folder. |

Originals are never changed. See [Prepare a catalog](./docs/manual/catalogue.md),
[Compare and normalize a catalog](./docs/manual/catalogue-consistency.md),
[Apply a saved look from the command line](./docs/manual/saved-look-cli.md) and
[Repeat a recorded automation on a folder](./docs/manual/automations.md).

### Recorded automations: record an edit once, repeat it

<img src="./docs/readme/record-automation.gif" alt="Recording an automation: a sample photo of a bottle is opened, Record is pressed, and brightness and contrast are raised. Stop shows the edit as one step on the whole photo. It is named Brighter products, saved and run on the project: three samples are previewed and approved, then the other three photos are checked and exported, ending on “Exported 3 photos as a zip.”" width="800" />

*Record an edit once, save it, approve it on three photos of a project, then run it on the rest. Everything here ran on this device.*

- Press **Record** in the History panel, edit the photo, then **Stop**. The **Automation** sheet lists
  each step and where it goes on a photo. A change that cannot be repeated yet is marked
  *not recorded* and left out.
- **Guide it** in plain words, for example "skip photos with people". A phrase the app cannot read is
  marked *Not understood* and ignored.
- **Ask a model** opens two cards. **What do these mean?** sends only the phrases marked *Not
  understood* and the list of rules the app knows, never the photo. **Check places** looks at where
  each step goes and may suggest another place; a step that could go more than one way can be decided
  the same way. A card says who receives what before you send, nothing changes until you click
  **Use this**, and you can save without sending.
- **Try on** shows a before and after for up to 3 photos you choose, and a reason for any step that
  does not fit. Nothing is saved.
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
npm run engine:setup-fill  # optional: build the sandbox with the local fill model (downloads about 204 MB)
npm run engine          # start the engine on this machine
npm run dev:engine      # start the editor build that can connect to it
```

<img src="./docs/readme/clip-remove.gif" alt="A mug on a wooden table: one Point click outlines only the spoon, “remove the spoon” is typed, the photo is sent on the Send card, and the draft shows the spoon gone with a note that the engine flagged a leftover shadow to check" width="800" />

*One Point click on the spoon, type “remove the spoon” and send it with the photo: the engine plans the edit (here with Claude Sonnet 5.5 through the Claude CLI), one paid image call (Nano Banana 3) fills the gap, and 0 pixels change outside it. The engine flagged a leftover shadow, so it asks you to check it before Keep (the wait is cut).*

<img src="./docs/readme/clip-graphic.gif" alt="An amber candle jar on pink faux fur: the jar is outlined with one Point click, “print this logo on the front of the jar” is typed, a logo file is attached and ticked on the Send card, and the result shows the logo, a ring with a leaf beside the word HANDMADE, printed on the jar, with Graphic size and placement sliders to fine-tune it" width="800" />

*Attach a logo, tick it for sending, and ask: the engine plans the print (here with Claude Sonnet 5.5 through the Claude CLI), places the logo on the jar on this device, and shows it ready to keep with Graphic size and placement sliders to fine-tune it (the wait is cut).*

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
- scheduling a saved Look to run on a project at a chosen time while the app is open;
- the progress of any project run: the Dock icon shows how many photos are left, or how many need you,
  the menu bar shows the count done, and a notice tells you when a run ends while the window is hidden.

There is no download. You build the app on your own Mac; it is signed ad hoc only (not with a
developer identity, not notarized), has no auto-update, and is never published. The shell itself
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

To deploy, serve `dist/` as static files from a host that applies `public/_headers`. A
site that already runs a build from before 2026-12-16 takes two releases, in order, and must never
roll back past the first. See [Deployment](./docs/DEPLOYMENT.md).

### Install as an app (PWA)

The default build ships a web manifest and a service worker. In a supporting browser, use the
browser's **Install** action. The installed app opens in its own window. After one online visit,
autosave, crash recovery, saving, export and the main tools work with no network connection; larger
everyday parts, such as Ask, finish downloading in the background soon after. The on-device models
for cut-outs, Point and enlarging download the first time you use them (looks that cut out the product, and Ask's Point and Brush, ask first)
and are then kept, so use each once while online if you need it offline.
See [Offline and installing as an app](./docs/manual/performance-and-privacy.md#offline-and-installing-as-an-app).

### Feature stats

`npm run stats` prints the feature counts from the registries. `npm run docs:check` fails if this
README drifts from them.

```text
$ npm run stats
Non-destructive operations     63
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
brushes. Project batch export can keep each
JPEG or WebP file under a size you set. On the command line, Prepare runs
several editor sessions sized to the machine, and decodes JPEG with libjpeg-turbo when its add-on
has been built (`npm run native:jpeg-turbo`).

| Folder | Contents |
|---|---|
| `src/engine` | WebGL2 compositor, shaders and the operation registry |
| `src/model` | Document, layer, mask and selection types |
| `src/state` | Zustand store and undo history |
| `src/tools` | Paint, selection and crop algorithms |
| `src/lib` | Pure modules grouped by subject, including automation, color, export and project code |
| `src/ui` | React panels, canvas, menus and dialogs |
| `src/automationRuntime` | The live automation bridge in the app |
| `scripts/` | Checks, the gate and the command-line pipelines ([index](./scripts/README.md)) |
| `supabase/` | The optional hosted control plane |

Read [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for the full map,
[GIMP_ALGORITHMS.md](./GIMP_ALGORITHMS.md) for the image maths, and the
[documentation router](./docs/README.md) for everything else.

## Privacy

The default build runs in the browser and works offline. It has no upload path, no analytics and
no telemetry. Apart from the app's own files, its only downloads are pinned on-device segmentation
models, one for cut-outs and one for Ask's Point and Brush marks. Each is fetched
only after you press Download for it, then cached.
They carry no photo or project data. Undo history, recovery
data, recents, local analytics and file handles never leave the device in any build.

**Optional hosted mode.** A separate hosted build adds passwordless sign-in with a CAPTCHA,
admission leases for a limited pool of free seats, and billing. It is not available offline. It
uploads project content only when a signed-in user turns on **Cloud backup** for one project. That
uploads the project's metadata (name, notes, color tag, thumbnails, ratings and flags) and the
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
- When paid image editing is on, the named image service may receive the whole photo or a crop,
  with a short instruction; for a removal it names the object and up to three things beside it.
  This starts enabled when a service is available, with a $2.00 starting allowance. You can turn
  it off in the request setup or in **Preferences**.

If you shared previews earlier in this tab, opening the engine panel gives the current photo to the engine on this
computer, so it is ready when you send. Nothing goes to an online service until you press **Send**. The engine keeps
the photo in memory until newer photos replace it or the engine stops.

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
