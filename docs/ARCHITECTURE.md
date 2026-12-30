# Architecture

What to know before you change the code, in about fifteen minutes. The rules are in [AGENTS.md](../AGENTS.md), the words in
the [glossary](GLOSSARY.md), and the whole folder tree in [DIRECTORY_LAYOUT.md](DIRECTORY_LAYOUT.md). Where this page and the
code disagree, the code is right: please correct the page.

- [In short](#in-short)
- [Where to start](#where-to-start)
- [Which code may use which](#which-code-may-use-which)
- [From a click to a picture](#from-a-click-to-a-picture)
- [The document](#the-document)
- [State and Undo](#state-and-undo)
- [Drawing the picture](#drawing-the-picture)
- [Adding something](#adding-something)
- [Files in and out](#files-in-and-out)
- [What is kept on the device](#what-is-kept-on-the-device)
- [Automation Architecture](#automation-architecture)
- [Builds, loading and workers](#builds-loading-and-workers)
- [Every folder](#every-folder)
- [Checks](#checks)

## In short

Creative Gates is a photo editor that runs in the browser: React for the screens, Zustand for the state, WebGL2 for the
pixels, strict TypeScript for all of it. The standard version has no server of its own. Six decisions explain most of the code:

1. **Photos stay on the device.** Only two things can send one away: a request to a model that the person starts, and Cloud
   backup in the hosted version. Every file that opens a connection is listed under `scripts/gate/edges/network/`, and the
   page's content policy (`src/lib/security/cspPolicy.ts`) names the only addresses a page can reach.
2. **The document is plain data, the pixels are textures.** The model in `src/model/` never holds pixels. The engine keeps
   them on the graphics card, by layer id.
3. **Every edit is one named step.** A preview writes nothing. What is kept becomes one command that Undo takes back.
4. **Effects stay editable.** An adjustment is a node on a layer and is worked out again whenever the layer is drawn. Only
   painting, cropping, flattening and filters on a whole layer write pixels.
5. **Colors are linear inside and sRGB at the edges.** Layers blend in linear light at 16 bits a channel; the screen and
   exported files get sRGB.
6. **Starting is quick.** The start page loads first, the canvas, the editor's bars and panels a moment later, everything else when it is
   first used.

## Where to start

![The whole window in Pro with a mountain lake open and the numbers 1 to 7 on its parts](./screenshots/overview-window.webp)

| Part of the window | Drawn by |
| --- | --- |
| **1** Menus, Ask, Search | `src/ui/layout/MenuBar.tsx`; each menu has its file in `src/ui/layout/menuBar/` |
| **2** Settings of the tool | `src/ui/layout/ToolOptionsBar.tsx` |
| **3** Tools | `src/ui/layout/Toolbar.tsx`, from the list in `src/model/toolRegistry.ts` |
| **4** Open photos | `src/ui/layout/DocumentTabStrip.tsx` |
| **5** View bar | `src/ui/canvas/overlay/CanvasViewBar.tsx` |
| **6** Panels | `src/ui/layout/PanelDock.tsx` and the panels in `src/ui/panels/` |
| **7** Status | `src/ui/layout/StatusBar.tsx` |
| The photo and what is drawn over it | `src/ui/canvas/CanvasView.tsx`, `src/ui/canvas/overlay/`, `src/engine/` |

| I want to change | Look here first |
| --- | --- |
| An effect with sliders | `src/engine/ops/registry.ts`, then [Adding something](#adding-something) |
| A filter that runs once on a layer | `src/ui/canvas/pixelOps/wholeLayerFilterRegistry.ts`, `src/lib/pixelOps/` |
| A brush or a selection tool | `src/tools/paint/`, `src/tools/select/`, `src/ui/canvas/hooks/` |
| How layers blend | `src/engine/Compositor.ts`, `src/engine/shaders/blend.ts` |
| What opens and what is saved | `src/lib/image/`, `src/lib/project/`, `src/lib/export/` |
| Projects | `src/ui/projects/`, `src/lib/library/` |
| What Ask understands | `src/lib/automation/agent/creativePartner/intentCompiler.ts` |
| Ask's one road for photos (`takeRoad`: one program with photo tools, run in passes), and the close look at a finished picture | `src/lib/automation/askRoad/`, `src/lib/automation/askLook/` |
| The image engine | `scripts/generalImageWorker/`, `src/lib/automation/generalImage/` |
| A command for many photos | `scripts/`; what exists is in [BATCH_TOOLS.md](BATCH_TOOLS.md) |
| Colors, spacing, buttons | [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md), `src/theme/tokens.css` |
| The app's name | `src/lib/brand.ts` |

Some files are very large on purpose, because they hold one thing that does not divide well
([ADR 0068](adr/0068-deliberate-largeness.md)). The largest are `src/ui/canvas/CanvasView.tsx`, `src/state/editorStore.ts` and
`src/engine/Compositor.ts`.

## Which code may use which

Folders are sorted into layers. A file may import from its own layer and from lower ones, never upwards, and that includes
types. `scripts/gate/edges/layers.json` holds the list and `npm run edges:check` holds the code to it. From the bottom:

| Layer | Holds |
| --- | --- |
| kernel, platform, pixels | Math, colors, storage, browser features, reading and writing pictures. No screens |
| editor-core | The model, the engine, the state, the tools, text, shapes, layers, selections |
| project-data, method | Projects on the device; the shared math of product pictures; recorded steps |
| ai-core, image-engine, runs | What Ask understands, recipes, talking to models; the app's half of the image engine; long runs |
| ui-kit, editor-ui, projects-ui, ask-ui | Buttons and dialogs; the editor; start page and projects; Ask |
| app | `src/App.tsx`, `src/ui/layout/AppShell.tsx` and the hosted version, which put it all together |

`scripts/` may use everything below the screens. That is why the command line makes the same picture as the app: both
run the same code. The app never imports from `scripts/`. When something low needs something high, the high part hands it
in: the state knows the engine only as the small interface in `src/state/layerResourceBridge.ts`, and automation knows the
canvas only through `src/lib/automation/agent/canvasPort.ts`.

## From a click to a picture

**The app starts.** `src/main.tsx` reads the appearance and the build's settings before React draws anything, then mounts
`src/App.tsx`, which asks for a sign-in only in the hosted version. `src/ui/layout/AppShell.tsx` arranges the window.

**One canvas for the whole visit.** `CanvasView` and its canvas element are mounted once and never leave. `EditorStage` puts the
start page, the project page and the full-size view for picking photos beside it, drawn over it. If the canvas went away, so
would the graphics memory of every open photo.

**A brush stroke:**

1. Pointer events reach the hooks in `src/ui/canvas/hooks/`, which turn screen positions into positions on the photo and the
   layer.
2. The math in `src/tools/paint/` places the dabs. `src/engine/gpuPaint.ts` draws them into the layer's texture; until it has
   loaded, a slower way on the processor does the same.
3. The compositor redraws the part that changed.
4. When the pointer lifts, the changed squares of the layer, before and after, become one command. Undo puts the old
   squares back.

**A slider:** while it moves, the document is replaced by a preview copy and the picture is drawn from that. Letting go
makes one command. Escape puts the first value back (`src/state/effectDraft.ts`).

**A sentence in Ask:** the words become a list of operations, a smaller copy of the photo shows the draft, and Keep runs the
operations on the full photo as one command. More under [Ask](#ask).

## The document

`src/model/Document.ts` and `src/model/Layer.ts` hold what a person would call the file: size, layers, masks, selection,
guides, notes. Every change makes a new object; nothing is changed in place.

- **A layer is one record.** It is a picture, a group or an adjustment layer. Text, shapes and placed originals are picture
  layers with a source beside the pixels, so they can be edited again.
- **Two sizes.** `sourceSize` is the grid of stored pixels, `size` is how large the layer is shown. Moving, turning and
  scaling change only how it is shown. Convert between the two with `src/lib/layer/layerTransform.ts`, never by hand. A layer
  in perspective has four corners instead ([ADR 0012](adr/0012-layer-quad-transform.md)).
- **Two ways to ask for a layer.** `findLayerById` gives `undefined` when there is none, `activeLayerOf` gives `null`.
- **Adjustments** are a list of nodes (`src/model/AdjustmentNode.ts`): a type, its settings, on or off, an opacity, and
  optionally an area of the photo.
- **A selection** is a mask with soft edges, not an outline. The outline on the screen is worked out from it.
- **Tools** are declared once, in `src/model/toolRegistry.ts`: name, key, place in the toolbar, and what kind of tool it is.

## State and Undo

`src/state/editorStore.ts` is the editor's store; its parts are in `src/state/slices/`. Open photos live in
`src/state/documentTabsStore.ts` (up to 24, and only as many as fit in memory), projects in `src/state/libraryStore.ts`.

- **Two ways into History.** `executeCommand` runs a command and records it. `pushCompletedCommand` records something that
  has already happened on the canvas, such as a finished stroke. Use one of these two.
- **A command** has a label people read, a way forward and a way back, and says how much memory it keeps. History holds up
  to 2,000 steps within a memory limit that depends on the computer. Old strokes move to disk before steps are dropped.
- **Previews are marked.** They are transient render revisions: `withTransientRevision` gives the document a negative
  number, so nothing takes a preview for an edit.
- **Read little.** The document object is new on every pointer move. A component that subscribes to it draws again each
  time; one that subscribes to a number or a name does not.
- **Switching photos** puts the whole session aside, with its History, and takes the other one up. An operation that waits
  for something must check afterwards that its photo is still the one in front.

## Drawing the picture

`src/engine/Compositor.ts` goes through the visible layers from the bottom up. For each one it takes the texture, runs its
effects, applies mask, opacity and layer style, and blends the result into one 16-bit picture. The last step turns that into
sRGB for the screen or for a file.

- **Fragment shaders do the work.** Every pass fills the frame and looks up where its pixel comes from. That is how one
  shader serves moved, turned and bent layers.
- **Alpha is straight, not premultiplied.** A shader that averages neighbors must weigh them by alpha, or dark edges appear.
- **Only the changed part.** `src/engine/compositeDirtyRegion.ts` works out which squares an edit can touch. When it is not
  sure, everything is drawn ([ADR 0016](adr/0016-incremental-compositing.md)). An effect that reads its neighbors must say
  how far, in `src/engine/ops/opSpatialClass.ts`. Saying "only its own pixel" by mistake leaves old pixels on the screen.
- **Colors.** Pictures come in through their color profile and leave tagged as sRGB
  ([ADR 0017](adr/0017-color-managed-output.md)).
- **When the graphics card drops out,** the textures are gone. The editor keeps copies in memory, up to a limit, to put the
  photo back.
- **Shaders fail when they run,** not in the type check. Try a new one in the browser, on a real photo.

Some work does not suit the graphics card: filters such as Dehaze, Content-Aware Scale, the fills, Find Specks. Those
read the layer, work on the processor, mostly in a worker, write the result back and record one step.

## Adding something

**An effect with sliders**

1. Add its name to `AdjustmentOpType` in `src/model/AdjustmentNode.ts`. The type check now lists the places that need it.
2. Describe it in `src/engine/ops/registry.ts`: label, group, settings with their ranges. The menus, the Adjust panel and Ask
   read names and ranges from there.
3. Write the shader in `src/engine/shaders/ops/` and its pass in `src/engine/ops/executor.ts`.
4. Say how far it reaches in `src/engine/ops/opSpatialClass.ts`.
5. Look at it on a photo with transparent parts, inside a selection, on an adjustment layer, and after saving and opening.

**A tool**

1. One entry in `src/model/toolRegistry.ts`. Menu, tooltip, key, toolbar place and help all follow from it. Do not keep a
   second list of tools anywhere.
2. Its icon in `src/ui/layout/Toolbar.tsx`, its settings in `src/state/slices/workspaceSlice.ts` and
   `src/ui/layout/ToolOptionsBar.tsx`.
3. What the pointer does, in `src/ui/canvas/`. Respect locked layers, masks and the selection, and end in one command.
4. Try it with a real pointer. A scripted event does not prove that a drag works.

**A command** in a menu is a row in `src/ui/layout/menuBar/`; the search over all commands picks it up. Its id, its shortcut
and every saved format are promises to people: they change only with a plan for what already exists.

## Files in and out

| Way | Code |
| --- | --- |
| Open a picture (JPEG, PNG, WebP, HEIC, TIFF, camera raw and more) | `src/lib/image/open.ts` |
| The editor's own file, `.gates` (older: `.gimpshop`) | `src/lib/project/gimpshop.ts`: a ZIP with a description and the layers. The endings are in `projectFileKinds.ts` beside it |
| Photoshop and OpenRaster | `src/lib/project/photoshop.ts`, `src/lib/project/openRaster.ts` |
| A whole project, `.gatesproject` (older: `.gimpshoproj`) | `src/lib/project/projectArchive.ts` |
| Export | `src/lib/export/`: one list of formats and one set of encoders for the dialog, projects and the command line |

- **Saving over a file** and picking folders go through `src/lib/platform/fsAccess.ts`. Not every browser can do it; there it
  becomes a download.
- **Whatever comes from outside is checked before use:** picture sizes against `src/lib/platform/gpuTextureLimits.ts`,
  archives against `src/lib/platform/archiveLimits.ts`. A file that is too large is refused with a reason people can read.
- **An export reads the picture and changes nothing.** It never resizes the document and makes no History step.

## What is kept on the device

| What | Where |
| --- | --- |
| Projects, their photos, versions and saved looks | `src/lib/library/libraryDb.ts`, an IndexedDB database |
| Work not saved yet | `src/lib/platform/sessionRecovery.ts` and `src/lib/platform/tileStore.ts`, offered again after a crash |
| Preferences, presets, recent files | Local storage, always read through a function that checks it |
| Runs over many photos | `src/lib/automation/project/jobs/`, so a run can go on after a restart |

A project holds up to 5,000 photos. For each it points at the original file or keeps a copy. Stored records outlive the code
that wrote them: read them through their parser, and never delete or rewrite one because it looks wrong. A project from a
newer version of the app is left alone.

## Automation Architecture

"Automation" is everything that edits a photo without a hand on the mouse: Ask, the image engine, recorded steps, saved
looks, and the commands that work through folders. It is almost half of the code. How to use it from a program stands in
[AUTOMATION.md](AUTOMATION.md); this is how it is built.

| Folder | Task |
| --- | --- |
| `src/lib/automation/` | What an edit may be, and checking it. No screens |
| `src/automationRuntime/` | Work that takes time: start, stop, go on, finish |
| `src/ui/automation/` | Ask and the other screens |
| `src/ui/canvas/agent/` | The one place where a checked edit reaches the canvas |
| `scripts/` | The command line and the local programs beside the app |

**Four rules shape it.** Nothing changes the document without the person's own action. A model may ask for a fixed list of
typed edits and nothing else: no free commands, no scripts, no files. Everything a model sends back is treated like a file
from a stranger and parsed strictly. A photo or a sentence goes to a model only after the person chose to send it, and
within their spending limit.

### Ask

1. The panel is `src/ui/automation/agentRun/creative/partner/AskExperience.tsx`.
2. `src/lib/automation/agent/creativePartner/intentCompiler.ts` turns the sentence into operations. It runs on the device and
   without a model.
3. `src/automationRuntime/creativePartner/assignmentCoordinator.ts` leads the request through its stages, and stops an
   older one when a new one arrives.
4. `src/ui/canvas/agent/partner/creativePartnerCanvasHost.ts` draws the draft on the canvas.
5. Keep, in `src/ui/automation/agentRun/creative/partner/useAskKeep.ts`, works only while the photo is still the one the draft
   was made for. It applies the operations at full size as one step
   ([ADR 0106](adr/0106-drafts-preview-keep-applies.md)).

What the device cannot work out, a person can send to a model or to the image engine, if they have set one up.

### The image engine

For work that needs new pixels, such as taking an object out of a busy background, a separate program runs on the person's
computer: `scripts/general-image-worker.ts` with its parts in `scripts/generalImageWorker/`. The app pairs with it over a local
address (`src/lib/security/imageWorkerOrigin.ts`). A model plans the steps, tools in a closed container carry them out, and
the result comes back as a new layer. The keys stay in that program and never reach the page. The app's half is in
`src/lib/automation/generalImage/` and `src/automationRuntime/generalImage/`.

### Steps, looks and long runs

Recorded steps (`src/lib/automation/recorded/`) and recipes (`src/lib/automation/recipe/`) replay a list of typed edits. A saved
look carries steps that were tried on sample photos; after that it runs on every photo of a project without a model. Long
runs are jobs that save their place, so they can go on later. Several batch tools write down what happened to each photo in a
form other programs can read (`src/lib/run/contract/`, [run-contract.md](run-contract.md)).

### Record guards: two shared tiers, and the copies that must stay copies

"Is this a plain record?" is a question of safety when the value came from outside. There are three answers:

| Use | Guard | From |
| --- | --- | --- |
| "Can I read keys from this?" | `isRecord` | `@/lib/guards` |
| It came over a wire, and its fields are about to be read | `isPlainRecord` | `@/lib/automation/guards` |
| It will be listed, digested or written out again | `isExactDataRecord` | `@/lib/automation/guards` |

The last two accept an object without a prototype on purpose: `Object.create(null)` is how this code makes such records
itself. A few local guards are stricter and must stay so, each with its reason beside it: some files in
`src/lib/automation/project/` insist on `Object.prototype`, and `ownRecord` in
`src/lib/automation/agent/agentProtocolJson.ts` does not rely on methods that a page could have replaced. Folding them into
the shared ones would weaken them.

**An export nobody imports is usually not dead here.** Many are version names and limits of saved formats. Look for the text
of the value before you remove one.

## Builds, loading and workers

| Build | How | Difference |
| --- | --- | --- |
| Standard | `npm run build` | Works offline, needs no account, and can reach nothing but its own files and the models for finding objects, which it downloads |
| Own key | `VITE_AGENTIC_BUILD=true` | May also call a model provider with the person's own key and pair with the image engine ([ADR 0046](adr/0046-byo-key-browser-provider-transport.md)). The desktop app in `desktop/` uses this one |
| Hosted | `VITE_HOSTED_ACCESS_ENABLED=true` | Sign-in, plans and Cloud backup, no offline use. Its server code is in `supabase/`; see [HOSTED_DEPLOYMENT.md](HOSTED_DEPLOYMENT.md) |

- **What loads when.** The start page is in the first download; the canvas follows right after the first picture, and what is
  pressed before it has come waits in `src/ui/canvas/earlyCanvasActions.ts`. `src/ui/layout/lazyEditorChrome.ts` is the door
  to the editor's bars and panels. Folders that end in `-lazy` load on first use. One careless import can pull megabytes into
  the start: `node scripts/gate/boundary.mjs` finds that without a build, and `scripts/check-bundle-budget.ts` weighs the
  finished one.
- **Offline.** A service worker stores the app on the first visit. What it stores at once and what only on use is decided in
  `scripts/sw-build.ts`.
- **Workers.** Heavy work runs in a `*.worker.ts`: decoding, encoding, wand and outlines, filters, thumbnails, cutting out.
  Each has a small client that starts it, stops it and copes when it cannot start.
- **WebAssembly.** `native/` holds the Rust sources with the built files beside them. Most have a slower TypeScript version
  that takes over when the browser cannot load them.

## Every folder

Everything under `src/`. A new folder needs its place here and in [DIRECTORY_LAYOUT.md](DIRECTORY_LAYOUT.md);
`npm run docs:check` says when one is missing.

**The editor's core**

| Folder | Holds |
| --- | --- |
| `src/model/` | Document, layers, adjustments, selection, tools |
| `src/engine/` | Drawing with WebGL2: `gl/` the thin layer over the browser, `ops/` the effects, `shaders/` their programs |
| `src/state/` | The stores and History; `slices/` the parts of the editor's store |
| `src/tools/` | The math of tools: `paint/` and `select/`; cropping beside them |

**Shared code, `src/lib/`**

| Folder | Holds |
| --- | --- |
| `platform/`, `clipboard/`, `recent/` | Browser features, storage and recovery; clipboard; recent files, colors and commands |
| `align/`, `color/`, `effect/`, `fill/`, `light/`, `sky/`, `specks/`, `cables/`, `restoreOldPhoto/`, `colorOldPhoto/`, `combineGroup/`, `paintByNumbers/`, `panorama/`, `movingPicture/`, `src/lib/pixelOps/` | Photo alignment, color math, details of effects, fills, added lights, finding the sky and its moods, dust, cables and wires, restoring and coloring old photos, combining group photos, paint by numbers, joining panoramas, moving pictures, filters on a whole layer |
| `hand/` | The hand: brush strokes that a model places as data and the app draws exactly |
| `photoMap/` | The numbered parts of a photo, and what a sum over their numbers selects |
| `src/lib/layer/`, `src/lib/selection/`, `text/`, `vector/`, `badge/`, `codes/`, `design/` | Layers, selections, text, shapes, badges, QR codes and barcodes, starting designs |
| `document/`, `history/`, `command/`, `shell/` | Tabs and presets, the words of History, command search, settings and texts of the window |
| `image/`, `export/`, `src/lib/project/` | Opening, exporting, project files |
| `library/`, `src/lib/library/organization-lazy/` | Projects on the device; subsets, product lists, replacing photos |
| `marketplace/`, `segmentation/`, `referenceImages/` | Product pictures for shops, finding objects, reference pictures |
| `src/lib/run/`, `contract/`, `samples/` | What happened to each photo in a run, the format for it, and a small example |
| `security/`, `src/lib/hosted/` | Which addresses may be reached; the hosted version's client |

**Automation, `src/lib/automation/`**

| Folder | Holds |
| --- | --- |
| `core/`, `src/lib/automation/provider/` | Strict parsing, digests, limits; talking to model providers |
| `src/lib/automation/recipe/`, `recorded/`, `procedure/` | Recipes and the list of commands, recorded steps, reviewed procedures |
| `src/lib/automation/askFace/` | Ask as one place: what a person says, sees, pays and answers, and what the work behind it owes them |
| `src/lib/automation/askLive/` | What a person sees while Ask works: one stream of events for a program, a job in steps and a batch |
| `src/lib/automation/askSet/` | One sentence for a whole set of photos: one program for all, code that measures how even the set is, and what falls out by name |
| `src/lib/automation/crafts/` | Small building blocks for Ask that won their trial: the light and color of an edited example for other photos, and a pause for an engine that stays away |
| `src/lib/automation/program/` | A wish turned into a small program for the Mac app's closed box: the task, the consent, the mends |
| `src/lib/automation/programBox/` | The program box's contract and kit: the one part of `src/` that `desktop/` reads besides the bridge contract; it reaches no window, page, store or platform |
| `src/lib/automation/project/` | Plans for projects, saved looks, long runs |
| `src/lib/automation/generalImage/`, `sources/` | The app's half of the image engine, and where its new pixels come from |
| `src/lib/automation/askChain/`, `src/lib/automation/askLive/`, `src/lib/automation/cutTool/` | The picture code Ask's photo tools share (cuts, parts for an image model, close views), what a person sees while it works, and the tool that cuts a thing out and stands it somewhere else |
| `spatial/`, `studio/` | Drafts of areas; the formats of Creative Studio |
| `src/lib/automation/imagine/` | Takes over from a picture an image model drew only what was wanted; the rest stays the photo's |
| `src/lib/automation/agent/` | What a model may do and how it is checked, in the folders below |
| `brief/`, `plan/`, `creativePlanner/`, `ghost/` | The task, the plan, a model's proposals, previews of a plan |
| `capability/`, `operation/`, `trust/`, `delegation/` | What exists, what is allowed, what the person permitted, longer assignments |
| `execution/`, `local/`, `mcp/` | Carrying out an edit; working without a model; programs outside |
| `src/lib/automation/agent/layer/`, `src/lib/automation/agent/selection/`, `src/lib/automation/agent/project/`, `src/lib/automation/agent/recipe/` | Typed edits for layers, selections, projects and recipes |
| `src/lib/automation/agent/run/`, `review/` | Conversation, saved places and history; checking a result |
| `src/lib/automation/agent/creative/`, `src/lib/automation/agent/creative/regions/` | A session with several drafts, and the areas in it |
| `src/lib/automation/agent/creativePartner/` | Ask, from words to operations |
| `resources/`, `src/lib/automation/agent/creativePartner/regions/` | The memory Ask may use, and the areas it works on |
| `src/lib/automation/agent/creativePartner/series/`, `src/lib/automation/agent/creativePartner/taste/`, `src/lib/automation/agent/creativePartner/demonstration/` | Several photos at once, comparing versions, learning from an edit made by hand |

**Running it, `src/automationRuntime/`:** `src/automationRuntime/creativePartner/` for Ask, `src/automationRuntime/generalImage/`
for the image engine.

**Screens, `src/ui/`**

| Folder | Holds |
| --- | --- |
| `layout/`, `panels/`, `dialogs/`, `badges/`, `designs/` | The window, the panels, the dialogs, the Badges sheet, the New from a Design picker |
| `text-format-lazy/`, `color-comparison-lazy/` | Two parts of panels that load on first use |
| `primitives/`, `icons/`, `src/ui/hooks/` | Buttons, menus, sliders and dialogs; icons; shared hooks. Use these instead of building new ones |
| `src/ui/canvas/` | The canvas and everything that touches it |
| `src/ui/canvas/hooks/`, `overlay/`, `geometry/` | Pointer, keys and files; what is drawn over the photo; corners and handles |
| `src/ui/canvas/pixelOps/`, `snapshot/`, `segmentation-lazy/` | Filters and fills; copies of the picture; finding objects |
| `src/ui/canvas/agent/`, `src/ui/canvas/agent/partner/`, `src/ui/canvas/agent/generalImage/` | Where the edits of Ask and of the engine reach the canvas |
| `src/ui/creativeStudio/`, `src/ui/canvas/creativeStudio/` | Creative Studio and its way onto the canvas |
| `hub/`, `whatsNew/`, `manual/`, `src/ui/hosted/` | Start page, What's New, the manual in the app, sign-in and backup |
| `projects/` | The project page and the full-size view for picking photos |
| `home-lazy/`, `overview-lazy/`, `products-lazy/`, `families-lazy/` | The long list of projects, the line of steps, product data, groups of one product |
| `duplicates-lazy/`, `consistency/`, `src/ui/projects/organization-lazy/`, `project-methods-lazy/` | Copies, photos that do not match, subsets and replacing, saved looks |
| `batch-export-review-lazy/`, `destinations/` | Exporting a project |
| `src/ui/automation/`, `shared/` | Screens for everything automatic, and what they share |
| `jobs/`, `applyRecordedSteps/`, `aiTreatment/` | Runs and their results, steps on a whole project, the notice for a run from the command line |
| `agentRun/`, `workspace/` | Ask's window |
| `src/ui/automation/agentRun/provider/`, `src/ui/automation/agentRun/generalImage/` | Choosing a model; the image engine |
| `src/ui/automation/agentRun/creative/`, `references/` | Making and changing drafts; reference pictures |
| `src/ui/automation/agentRun/creative/partner/`, `host/`, `context/`, `activity/` | The conversation, its link to the canvas, what it knows, what it did |
| `area/`, `src/ui/automation/agentRun/creative/partner/regions/` | Pointing at the photo; the areas shown on it |
| `src/ui/automation/agentRun/creative/partner/series/`, `src/ui/automation/agentRun/creative/partner/taste/`, `src/ui/automation/agentRun/creative/partner/demonstration/` | Several photos, comparing, learning from an edit |

**The rest:** `assets/` and `models/` (a small model for finding objects), `theme/` (design tokens), `types/` (missing browser
types), `src/test/` (helpers for tests), `driver/` and `parts/` (a remote control for the app in tests and films, never in a
released build; see [driving-the-app.md](agents/driving-the-app.md)).

**Beside `src/`:** `scripts/` commands and checks, `native/` WebAssembly, `desktop/` the desktop app, `supabase/` the hosted
version's server, `runtime/` the image engine's container, `automation-agent-kit/` what an outside agent needs, `tests/` test
data and runners, `public/` files served as they are.

## Checks

| Command | When |
| --- | --- |
| `npm run dev` | While you work |
| `npm run verify:quick` | After each change: import rules, types, lint, and the tests your change can reach |
| `npm test -- <file>` | One test file, by name |
| `node scripts/ready.mjs --fix` | Before you stop: brings generated files up to date and says what is missing |
| `npm run gate` | On main after a landing: the full checks |

Tests stand beside the code they test. A change you can see is tried in the browser at 1440 × 900. Who lands what, and
how, is in [lanes-and-landing.md](agents/lanes-and-landing.md); why things are the way they are is in the
[decision records](adr/README.md).
