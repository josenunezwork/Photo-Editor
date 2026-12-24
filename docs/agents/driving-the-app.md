# Driving the app

The driver is a small, test-only page surface that lets an agent use the real editor the way a person does:
real mouse and keyboard, a signal for "the app has settled", a few known starting states, and clean 2x frames.
`npm run app:drive` plays a JSON scenario over it. It exists for filming, screenshots and checking by hand what a
change looks like. Source and tests are the contract: [`src/driver/driverApi.ts`](../../src/driver/driverApi.ts),
[`src/driver/driverAnchors.ts`](../../src/driver/driverAnchors.ts) and [`scripts/drive/`](../../scripts/drive/).

## What it is not

- **Not an editing API.** No driver method applies an edit, runs a command, keeps or undoes. Every edit in a take is
  made with visible controls. To edit programmatically, use the automation command bridge
  (`window.gimpshopAutomation`, [AUTOMATION.md](../AUTOMATION.md)) or the CLI.
- **Not the image engine.** Ask, the engine and its paid or local model calls work as they do for a person; the
  driver adds nothing to them.
- **Not a test suite.** `app:drive` is not part of `verify`, `verify:quick`, the test scripts or CI, and there are no
  browser spec files behind it. Unit tests for the driver modules are ordinary vitest files.

## Which builds have it

| Build | Driver |
| --- | --- |
| Vite dev server (`npm run dev`) | Yes (`build.mode` is `dev`) |
| A build made with `VITE_GIMPSHOP_DRIVER=true` | Yes (`build.mode` is `driver-build`) |
| Default production build, the shared preview of one | No: no driver code, and no `__gimpshopDriver` string, is in the output |
| Hosted build, or any build with hosted access enabled | No: the install refuses at run time and logs one line |
| Packaged desktop app | No: the packaging scripts drop `VITE_GIMPSHOP_DRIVER` from the build environment |

`src/main.tsx` imports the installer only when `import.meta.env.DEV` or `VITE_GIMPSHOP_DRIVER` is `true`; a default
production build folds that condition away. The privacy and hosted dist inspectors fail on a dist that contains
`__gimpshopDriver` unless the build is a deliberate driver build (`GIMPSHOP_DRIVER_DIST=1` when inspecting it).

`VITE_AGENTIC_BUILD=true` is independent: it turns on the model features, and `build.agentic` reports it. A driver
build for filming model features sets both flags.

When the driver is installed, `window.__gimpshopDriver` is a frozen object and the document root carries
`data-gimpshop-driver="ready"`, written last. In a page without it, `app:drive` exits with code 2 and says so.

## The API

All methods are on `window.__gimpshopDriver`. `await __gimpshopDriver.ready()` first.

| Member | Does |
| --- | --- |
| `version` | Contract version (`1`). |
| `build` | `{ mode: 'dev' \| 'driver-build', agentic, sha }`. |
| `ready({ timeoutMs? })` | Resolves when the React root has children, fonts are loaded and the automation root reads `ready` (default 15 s); rejects on timeout with what was missing. |
| `errors()` | Window `error` and `unhandledrejection` events since install, oldest first, at most 200. |
| `pending()` | Snapshot of what is still in flight: automation `jobs`, project `photoPrep`, grid `thumbnails`, `lazySurfaces`, workspace `draws` (count and last time), visible `toasts`, and `models`. |
| `idle({ quietMs?, timeoutMs?, models? })` | Resolves when nothing has been pending and the workspace has not drawn for `quietMs` (default 500 ms, always at least that long); rejects on timeout (default 30 s) with the snapshot. Toasts are reported, not waited for. Listed `models` are waited on while `absent` or `downloading`. |
| `models()` | Read-only state per model (`objectFinder`, `subjectCutout`, `catalogueLook`): `absent`, `downloading`, `ready`, `failed` or `unknown`. Only a download in progress is observable today; a cached or loaded model reads `unknown`. It never starts a download. |
| `seed.sampleProject()` | Creates the built-in "Sample products" project through the path the hub button uses. |
| `seed.project({ name, files, colorLabel? })` | Creates a project from caller-supplied image files (or `'sample'`), through the same queue a dropped folder uses, then names and labels it. |
| `seed.openImage(file, { as? })` | Opens one image as a document (or a layer) through the editor's own open path. |
| `goto(screen, options?)` | Moves to `hub`, `projects`, `project` or `editor` through the store actions the navigation controls call, and resolves when that screen is mounted. Options: `projectId`, `documentId`, `workspace` (`simple` or `pro`), `ask` (`open` or `closed`; editor or a project only). |
| `photoRect()` / `photoPoint(fx, fy)` | The open photo's on-screen rect and a client point at a fraction (0 to 1) of it, computed from the view transform, never from pixels. `null` with no photo open. |
| `still({ caret?, scrollbars? })` | Adds one style element that stops transitions and animations and hides the caret (and scrollbars on request). Returns the undo. |
| `clearToasts()` | Dismisses visible toasts through their own Dismiss control. |
| `locate(anchor)` / `rect(anchor)` / `anchors()` | The first element for an anchor name, its rect, and the list of names. |

Image bytes are always supplied by the caller (`{ name, type, bytes }` with `image/png`, `image/jpeg` or
`image/webp`; raw bytes or base64). Seeding allows at most 200 files and 50 MB, and refuses names that look
held-out or contain a path separator. The driver itself never reads files, folders or storage.

## Anchors

Anchors are stable names for the controls a take needs, so a copy change does not break a script. Each maps to one
CSS selector in `driverAnchors.ts`, preferably an attribute the app already writes; otherwise the component carries
a `data-testid` named `drive-<area>-<thing>`, which changes nothing on screen. When several elements match, the first in
document order wins. A fragile anchor can only be reached through copy or a library attribute and may break when
the words change.

| Anchor | Meaning |
| --- | --- |
| `ask-composer` | The Ask text box. |
| `ask-send` | The Ask send button (disabled until there are words). |
| `ask-starter` | A starter row in Ask; the first one in the document. |
| `ask-keep-bar` | Keep on the draft bar over the photo, once Ask has a draft. |
| `ask-point-tool` | Ask Point, which marks an object. |
| `ask-brush-tool` | Ask Brush, which marks an area. |
| `editor-canvas` | The workspace the photo is drawn in. |
| `editor-document-ready` | The status bar once a photo is open. |
| `layers-panel` | The Layers panel body. |
| `layers-add` | The add-layer button in the Layers footer (absent with no photo open). |
| `history-record` | Record in History, before a recording starts. |
| `automation-sheet` | The recorded-automation sheet, once Stop opens it; found by its Name field because the sheet file is being redesigned elsewhere. Fragile: reached by accessible name or a library attribute. |
| `inspector-effects-header` | The Adjust panel row above the effects list. |
| `inspector-add` | The Add button that opens the effects picker; reached by the Radix popover attribute, which src does not write. Fragile: reached by accessible name or a library attribute. |
| `inspector-search` | Adjust panel search for filters and adjustments. Fragile: reached by accessible name or a library attribute. |
| `hub-nav` | A hub rail section button (absent in the compact rail); the first one in the document. |
| `hub-try-samples` | The hub button that opens the sample project. Fragile: reached by accessible name or a library attribute. |
| `project-grid` | The grid of project cards on the projects screen. |
| `project-card` | A project card; the first one in the document. |
| `project-detail` | The open project screen. |
| `project-detail-back` | Back from the open project. |
| `project-options` | The Project options menu trigger. |
| `catalogue-look-proposal` | The look proposal; its value says preparing, ready, starting or stuck. |
| `look-model-question` | The line that asks before the look model downloads, while nobody has answered it. |
| `automation-job` | A job row in the Automation jobs dialog; the first one in the document. |
| `automation-job-more` | More on the first job row, which holds its report and files. |
| `automation-job-files` | The report and files list inside More on a job row. |
| `automation-job-report` | The run report inside the files list. |
| `review` | The Review screen of a project run. |
| `review-grid` | The first photo grid in Review (one per section); its tiles are cards. |
| `review-card` | A result card; the first one in the document. |
| `review-card-ready` | A Ready result card. |
| `review-storefront-toggle` | The Storefront Grid toggle of the first section. |
| `review-sort-most-different` | Most different first, shown once Storefront Grid is on. |
| `review-hold` | Hold on the first Ready card of a finished run. |

## `npm run app:drive`

```bash
npm run app:drive -- --list
npm run app:drive -- project-grid --serve dev
npm run app:drive -- editor-layers --url http://127.0.0.1:<port>/ --cursor
```

`npm run app:drive -- --help` is one page with five commands to copy: a slider drag as a strip, a panel in both themes, a
menu opening, a before/after pair and the whole window at two sizes.

Pass a scenario (a name under `scripts/drive/scenarios/`, or a path to a `.json` file or a script, below) and exactly one of:

- `--serve dev`: starts a Vite dev server on a free loopback port for this run and stops it afterwards.
- `--url <url>`: an app that is already running and has the driver (a dev server or a driver build). A hostname
  other than `127.0.0.1`, `localhost` or `[::1]` is refused.

| Option | Default | Meaning |
| --- | --- | --- |
| `--before-url <url>` | none | A second running app, without your change. The same steps run there first; see [before and after](#before-and-after). |
| `--out <dir>` | `.tmp/drive/<scenario>-<time>/` | Output folder. Refused under `.artifacts/` (committed) and for held-out or fixture-photo paths. |
| `--size <w>x<h>` | `1440x900` | Viewport in CSS pixels, 320x320 to 3840x2160. |
| `--scale <n>` | `2` | Device scale factor, 1 to 3. |
| `--scheme dark\|light` | `dark` | Colour scheme. |
| `--profile <dir>` | fresh | Reuses a browser profile so cached on-device models survive. Stale service workers and shell caches are cleared first; the model cache is kept. |
| `--cursor` | when needed | Draws the pointer in every picture: the cursor the app asks for at its hotspot, else an arrow, and nothing where the app draws its own (a brush ring). It is on by itself when a step hovers, drags, films a strip or records, and for a script. Added by the tool, never by the app. |
| `--allow-host <host>` | none | Lets the app reach one more host, by exact name; repeatable. There is no wildcard. |
| `--headed` | off | Shows the browser window. |
| `--browser chrome\|chromium` | `chrome` | The installed Google Chrome, or Playwright's Chromium. |

Output in the folder: `NN-<name>.png` for each `shot` step, `frames/` and a screencast when a recording ran,
`failed.png` when a step failed, and `run.json` (schema `drive-run-v1`): per-step timings, the idle waits, shots,
marks, page and console errors, driver errors, `allowHosts`, `blockedRequests`, `blockedDetails`, `allowedRequests`,
`browserOwnBlocked`, and native dialogs it refused. The last two lines printed are `blocked hosts: ...` and `out: <folder>`.

Exit code: `0` all steps passed; `1` a step failed, the page threw, or the app tried to reach a host outside
this machine that the run does not allow; `2` bad arguments or the build has no driver.

### Before and after

`--before-url` plays the same steps against both apps, one after the other, into `before/` and `after/`, then lays the
pictures out in pairs on `before-after.png` (six pairs a sheet), photographed by the same browser. Pictures much wider
than high stand above each other. Two byte-equal files are marked identical. It refuses to pair pictures from windows of
different sizes, scales or themes and exits `1`; a part may differ in size, and each label gives its size.

### Your own script

A path ending in `.ts`, `.mts`, `.js` or `.mjs`, anywhere on this machine, is a script. Its default export gets `page`
(Playwright's page), `play` (runs one step below, with the same checks and the same `run.json`) and `outDir`:

```ts
export default async ({ page, play }) => {
  await play({ step: 'seed', seed: 'openImage', file: 'samples/scene.png' });
  await play({ step: 'goto', screen: 'editor', workspace: 'pro', ask: 'closed' });
  await play({ step: 'idle' });
  await page.getByRole('row', { name: 'scene' }).click({ button: 'right' });
  await play({ step: 'shot', name: 'row-menu', of: { role: 'menu' }, margin: 16 });
};
```

Node loads the file itself, because `vite-node` refuses a file outside the repo. So it may import its own files and Node's,
but not the app's or `scripts/drive/lib`; a script inside the repo may import the library as before.

### Network

The browser can reach this machine and nothing else. `localhost`, `*.localhost`, `127.0.0.1` and `[::1]` connect
directly, so a stand-in engine on loopback works; every other connection goes to a proxy inside the script, which
refuses it before it leaves. That covers workers, service workers and WebSockets as well as the page. An address the
app tried is listed in `run.json` under `blockedRequests` as host and path, never with its query string or headers
(host only for a bare connection), and the run exits `1`. `blockedDetails` adds the kind of request and the frame, worker
or origin that made it.

To let a host through, name it exactly: `"allowHosts": ["models.example.com"]` in the scenario, or `--allow-host`. A
redirect needs its own entry. An allowed host gets whatever the app sends it, so list only what the take needs.

Chrome makes requests of its own (updates, sign-in, Safe Browsing). They are refused too, appear under
`browserOwnBlocked` and do not fail the run. The driver tells them apart by Chromium's net log, which gives every request
its initiator: an origin for a page, frame or worker, none for Chrome. The log is complete only once the browser has
closed, so `driveScenario` closes it before judging; a script that calls `runScenario` itself passes
`settle: browser.close` for the same result. Without that, a host Chrome is not already known to use fails the run. A host
that both Chrome and the page ask for fails it too. The log holds full URLs, so it is deleted as soon as it is read.

An agent's own script gets the same block from `launchDriveBrowser`: the allow list is the argument to `emptyRunEvents`.

`DRIVE_REAL_BROWSER=1 npx vitest run "scripts/drive/lib/egress.chromium.test.ts"` proves the block in a real headless
Chromium; without the variable it is skipped.

### Scenarios shipped

| Name | Shows |
| --- | --- |
| `project-grid` | The Sample products project on its photo grid, every thumbnail painted. |
| `project-tour` | Sample products from its suggested look to its export: Use This Look, See Them Together, Keep, Export. The drawn photos need no look model, so it runs with no download and no engine. |
| `editor-layers` | A sample photo in the Pro workspace with a text layer added through the Text tool; records a screencast. |
| `example-slider-strip` | To copy: the layer opacity slider dragged, eight frames in one picture. |
| `example-panel-themes` | To copy: the Layers panel, dark and light. |
| `example-menu-open` | To copy: the Image menu opening as a strip, and its picture. |
| `example-two-sizes` | To copy: the whole window at 1440x900 and 1280x720. |
| `ask-empty` | A sample photo with Ask open on its empty state. |
| `automation-recorded` | Two edits recorded through History's record control, then Stop with the automation sheet open. |
| `failure-ask-engine-stopped` | Ask with an engine that stopped answering. Nothing is sent: the request waits for Reconnect. |
| `failure-ask-offline` | Ask offline with the engine out of reach: the engine’s panel cannot load, and Try Again opens it once back online. |
| `failure-canceled-batch` | A canceled run over a project, in Activity, with its report open. |
| `failure-canceled-look` | A canceled run of a look, in Activity, with its report open. |
| `failure-canceled-rollout` | A canceled run trying one adjustment across a project, in Activity, with its report open. |
| `failure-canceled-series` | A canceled run of a reviewed series, in Activity, with its report open. |
| `failure-canceled-steps` | A canceled run of recorded steps, in Activity, with its report open. |
| `failure-export-late-stop` | An export that finishes under the pointer on Stop Export, and one late click there: no second export starts. |
| `failure-export-stopped` | An export of many photos stopped partway, and one more click where Stop Export was. |
| `failure-linked-file-locked` | A photo linked to a file that was locked again: the browser no longer gives permission. |
| `failure-linked-file-missing` | A photo linked to a file that was moved or deleted. |
| `failure-look-sample-held` | The Looks preview on a device without the look model. Nobody presses Download. |
| `failure-no-document` | The last photo closed: the app goes back to Start, so the editor is never shown empty. |
| `failure-photo-too-large` | A photo edited until its saved copy would go over the size one photo may have. |
| `failure-project-too-large` | A folder whose photo details would go over the size one project may have. |
| `failure-psd-memory` | A PSD export that would need more memory than the limit. |
| `failure-psd-output` | A PSD export whose file would be over the size limit. |
| `failure-run-failed` | A run that failed, in Activity. |
| `failure-run-interrupted` | A run cut off by a reload, and an Ask run that a reload also stopped. |
| `failure-run-uncertain` | A run canceled while a photo was being worked on: that photo may or may not be finished. |
| `failure-storage-full` | A changed project photo saved on a device with no room left: the save and crash recovery both refuse. |

The `failure-` scenarios show what people see when something goes wrong. Each looks at its state with `views`, so read
the screenshots and the `probes` in `run.json` together. They need a dev server; the two Ask ones need `--serve dev`.

## Writing a scenario

A scenario is plain JSON: `name` (lower-case letters, digits, dashes), `description`, optional `allowHosts`, `engine` and
`limits` (below), and `steps` (1 to 400). Add `"$schema": "drive-scenario-v1"`. Unknown keys and unknown anchors are rejected before the browser starts, with the
location of the problem. `project-grid` is a complete example:

```json
{
  "$schema": "drive-scenario-v1",
  "name": "project-grid",
  "description": "The built-in Sample products project open on its photo grid.",
  "steps": [
    { "step": "seed", "seed": "sampleProject" },
    { "step": "goto", "screen": "project" },
    { "step": "wait", "anchor": "project-detail" },
    { "step": "idle", "timeoutMs": 120000 },
    { "step": "clearToasts" },
    { "step": "still" },
    { "step": "shot", "name": "project-grid" }
  ]
}
```

A pointer step (`click`, `hover`) takes exactly one target: `anchor`, `photo` (`[fx, fy]` fractions of the open
photo), `testId`, or `role` with `name` (the accessible name; `"exact": false` matches a case-insensitive part of it;
without a name, the first visible one). Roles are button, menuitem, menu, tab, slider, separator, row, region, dialog and
others; the validator lists them. Prefer an anchor; use role and name only where no anchor exists, and expect it to
need updating when copy changes.

### Step reference

| Step | Fields | Does |
| --- | --- | --- |
| `seed` | `seed`: `sampleProject`; or `project` with `name`, `files` (`"sample"` or a list of `samples/<file>`), `colorLabel?`; or `openImage` with `file`, `as?` (`document`, `layer`); or `storedRun` with `kind` (`steps`, `batch`, `look`, `rollout`, `series`, `ask`), `ending` (`canceled`, `canceled-waiting`, `canceled-uncertain`, `failed`, `interrupted`, `running`) | Creates a state through the driver's seed methods. Files are committed samples only. `storedRun` stores one automation run for the seeded project through the job store's own calls (`scripts/drive/page/`, dev server only); `ask` is only ever `interrupted`, and `running` becomes interrupted at a `reload`. |
| `goto` | `screen` (`hub`, `projects`, `project`, `editor`), `workspace?`, `ask?`, `openPhoto?` | Navigates. `project` uses the last seeded project; `openPhoto` (editor only) opens that project's first photo. |
| `idle` | `quietMs?`, `timeoutMs?`, `models?` | Waits for the app to settle (see `idle()`); fails the step on timeout. |
| `still` | `caret?`, `scrollbars?`, `off?` | Freezes transitions and hides the caret; `"off": true` undoes it. |
| `clearToasts` | none | Dismisses toasts. |
| `click` | a target, `double?`, `ms?`, `timeoutMs?`, `strip?` | Moves the real mouse to the target (scrolling it into view) and clicks. |
| `clickAgain` | none | Presses the mouse where it already is, at once: a late or second click after something changed under the pointer. |
| `hover` | a target, `ms?`, `timeoutMs?`, `strip?` | Moves the real mouse to the target. |
| `type` | `text`, `perCharMs?` | Types with the real keyboard, character by character. |
| `key` | `key`, `strip?` | One key press such as `Enter`, `Escape`, `ArrowLeft`, `t` or `Meta+a`. |
| `drag` | `photo`: 2 to 200 `[fx, fy]` points; or a target with `at?` and one of `by` (`[dx, dy]` pixels), `to` (a target with `at?`) or `slide` (0 to 1 of a slider's range); `ms?`, `steps?`, `strip?` | Presses at the first point, moves along the rest in `steps` pointer moves (default one per 16 ms), releases. `at` is where on the element, as fractions of its box. `slide` is for horizontal sliders. |
| `wait` | `anchor` or `text`, `state?` (`present` default, `absent`), `timeoutMs?` | Polls until the anchor, or any text containing these words, is on screen (or gone). Default 30 s. |
| `folder` | `name`, `files` (`samples/<file>` list) | The next folder or file picker answers with these files as real handles, so a project links to them. |
| `fault` | `fault`: `storage-full`, `offline`, `linked-file-missing`, `linked-file-locked` or `engine-stopped`; `off?` | Makes that go wrong from now on; `"off": true` undoes it. A stopped engine stays stopped, and `reload` clears the storage and linked-file faults. |
| `reload` | none | Loads the page again and waits for the driver. |
| `probe` | `name` | Records in `run.json` where focus is, each visible message (box, in view, covered, clipped), open dialogs, and what live regions announced since the last probe. |
| `views` | `name`, `only?`, `of?`, `margin?` | A screenshot and a probe at 1440x900 and 1280x720, Dark and Light, without reloading; `only` picks from `1440-dark`, `1440-light`, `1280-light` and `1280-dark`. |
| `shot` | `name`, `anchor?` or `of?`, `margin?`, `scale?` (1 or 2) | Saves a PNG at device scale. `of` cuts it to one part: a target (not `photo`) or `{ "box": [x, y, width, height] }`; `margin` adds CSS pixels around it. |
| `record` | `action`: `start` or `stop` | Starts or stops a screencast into `frames/`. A recording must stop before another starts; one still running at the end is stopped for you. |
| `mark` | `label` | Notes a label with a timestamp on the screencast clock, for cutting later. |
| `pause` | `ms` | Waits, at most 10 s. |

`strip` is `{ "name", "frames"?, "ms"?, "of"?, "margin"? }`: frames of that movement in one picture, the time under each
(8 frames by default). A drag is filmed from press to release and `ms` more (default 0); a click from its press, a key from
its press and a hover from its arrival, for `ms` (default 400). `of` is measured before and after, and the strip covers
both. The browser sends a frame only when it paints, so a moment with nothing new says `(same frame)`; under heavy load
frames are also dropped. Strips are laid out after the last step.

`"engine": "stand-in"` on the scenario starts the scripted engine (`scripts/standin/`) and opens the app connected to it;
it needs `--serve dev`. `"limits"` lowers a size limit, in bytes, for the whole take, so a small sample goes over it:
`psd-memory`, `psd-output`, `photo-record` or `project-details`. The dev server's module is rewritten on its way to the
page; the sentence on screen then names the lower limit. None of this is in `src/`, so none of it can be in a build.

There is deliberately no step that evaluates code or calls the automation bridge. If a take needs more, write a
[script](#your-own-script) rather than widening the scenario format.

A step that fails stops the run, saves `failed.png` and reports the step number. Name the thing you are waiting
for (`wait` on an anchor, then `idle`) rather than `pause`; fixed sleeps are what this tool replaces.

## 2x capture

Frames are taken at the device scale (default 2). The script launches Chromium with `--force-device-scale-factor`
because a context-level `deviceScaleFactor` alone leaves a screencast at 1x. `shot` captures at device scale, and the
screencast is requested at viewport times scale. For a clean frame: `seed`, `goto`, `wait` on the screen's anchor,
`idle`, `clearToasts`, `still`, then `shot`. On a Mac the browser gets `--use-angle=metal`, so WebGL2 runs on
the GPU without a window too; `GIMPSHOP_BROWSER_GPU=0` restores the software path. Other systems get no such flag. `gpu` in
`run.json` names what drew: if it says SwiftShader, timings and GPU-heavy features are not those of a real screen.

## Rules

- **Synthetic images only.** Use the sample products drawn in code, the committed `samples/*.png`, or images you
  generate and pass as bytes. Never point the driver at real or held-out photos; scenario seed files must be
  `samples/<name>` and the script refuses paths naming held-out data or the fixture photo folder.
- **Model features go through the normal path.** The driver never downloads a model, changes a setting, accepts a
  prompt or touches a spending, consent, recipient or credential module. If a take needs a model, the scenario
  clicks the same control a person would. The app asks before any model download, so a take that answers no
  question needs no `allowHosts`; one that presses **Download** must name the model hosts there. Any other request
  is blocked and fails the run.
- **Loopback only.** `--url` must be on this machine, and so must every request except to a host the run allows.
- **No storage or network from driver code.** It never reads or writes browser storage and never calls `fetch`;
  seeding takes bytes from the caller. A boundary test enforces this.
- **Output stays out of the repo.** Use `.tmp/` or a folder outside the checkout; never commit frames from real
  photos, and never write under `.artifacts/`.
