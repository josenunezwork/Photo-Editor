# ADR 0287 — What works offline the first time, decided file by file

## Status

Proposed. Decided by the mb-offline lane under the owner's delegation of product and architecture choices. Amends
ADR 0146 (install carries the save path) and the first-use rule in
`scripts/sw-build.ts` ("a root dropped from install is runtime-cached on first use"), which it replaces for anything a
person needs while offline. Keeps the service worker's digest rule from this morning: a stored file is only ever the
exact bytes the build shipped.

## Context

The installed app was opened online, then used offline. Editing a photo then reported "Crash recovery could not save"
and "Autosave failed", the selection outline "could not load", the Magic Wand could not select, and saving to a project
failed. Each of these runs in a worker or a lazy part that the build placed under an on-demand root, and the install set
left every on-demand root out unless a rule named it. The rule assumed each part is stored "on first use", which is
true only for a person who first uses it online. Recovery is used first, by definition, when something has gone wrong.

Nothing decided this per file. A new worker landed in `worker-lazy/` and was left out of the install by default, so
the same fault came back with each one.

## Decision

**Every file the offline build ships has a written decision** in `scripts/offline-plan.ts`, with what a person cannot
do offline without it:

- **install**: stored before the app reports itself installed. Anything that protects work (autosave, recovery, save,
  open, export) and small tools used every day: the recovery, autosave-tile, export and JPEG encoders, the Export
  dialog, the selection outline, Magic Wand, Intelligent Scissors, layer merge, the brush, the Text tool, the
  save-conflict, close-review and saved-version dialogs.
- **background**: stored by the worker once the page has been idle for ten seconds, into the same cache under the same
  digest test (`GIMPSHOP_WARM` in `public/sw.js`, asked by `src/lib/platform/offlineWarm.ts`). Larger everyday tools:
  Ask, HEIC and Photoshop opening, project Methods and their workers, marketplace batches, project thumbnails, Exposure
  Fusion and Focus Stack, the filters that rewrite a layer's pixels with their windows, Replace Contents, Duplicate,
  and every optional dialog. Nothing is fetched under data saver or on a 2G link. A cut-off or wrong download fails the
  digest test and is not kept; a file that failed is asked for again when the browser comes back online, and on the
  next visit. A full disk stops the run without touching the build in use.
- **online-once**: fetched the first time it is used, and kept. The on-device segmentation model (about 15 MB), its
  runtime (2.8 MB; one of three variants per device), the upscaling model and the workers that only run them; the
  performance panel; the desktop shell's host, which the web app never loads.
- **unused**: link-preview images, the runtime's licence text, and the icons and web manifest the browser reads itself.

Paths are matched without their content hash. A `root/*` decision covers a root that holds one feature. `worker-lazy/`,
`segmentation-lazy/` and the `assets/` exceptions are decided file by file, because a new name there is a new feature.

**The bundle check fails an undecided file.** `readServiceWorkerStampErrors` in `scripts/check-bundle-budget.ts` now
also runs `offlineDecisionErrors`, which fails, with the file and the line to add:

- a shipped file with no decision;
- a file decided install that the install manifest leaves out;
- a file decided otherwise that the manifest lists;
- a file that statically imports one decided later than itself (an installed worker that imports a background chunk
  cannot start offline). This found that Ask's main chunk imports the segmentation host, and that Methods import the
  segmentation math; both are background, and the model stays online-once.

The existing install guards still apply to everything installed through one predicate
(`isInstallPrecachedImageDecodeAssetPath`): its static-import boundary and its rule that an installed file must be
reachable from installed code. That second rule moved the area-mask and refinement workers and the canvas-extension
chunk to background: only Ask and the refinement panel reach them.

**People's work comes first.** Optional files (the background set, and anything beyond the install set that an update
could copy) use only room that is clearly spare, and give it back:

- The background download starts only when files are missing and a 40 MB test write into Cache Storage succeeds; the
  test entry is deleted at once. `navigator.storage.estimate()` is not used: it has reported gigabytes free with
  megabytes left. A refused test is noted in this build's cache and not repeated for a day; the next version tests
  again. Its 40 MB is held for the moment of one write, once a day at most.
- Storage filling up during the download deletes every background file again and notes the refusal.
- An update copies the required (install) files an earlier build stored first, downloads the rest, and only then,
  if the same test passes, copies the optional files a person had, the segmentation model included. Without the room
  they stay behind and come back with a connection. Nothing of the old build is deleted before the new one is whole.

An update still downloads only what changed. The page is never copied; its own rule decides it.

## Cost

Install grows by 164 kB of gzip JavaScript (1,882 kB to 2,046 kB of 2,500 kB, as the bundle check counts it) plus the
20 kB JPEG encoder WebAssembly. The background set is about 4.7 MB gzip, fetched once per device and, after that, only
for files a deploy changed; under data saver or a 2G connection it is not fetched at all. The online-once set is about
36 MB gzip, as before, paid only by a person who uses those features.

## What a person sees offline

Everything in install and background works offline from the first use, once the background download has finished.
For the online-once features the existing first-use download copy applies (Point: "Preparing Point (once)"; HEIC
"needs an internet connection the first time" now applies only before the background download has run). Select
Subject and the other subject cutouts do not: offline, before their model is stored, they wait on "Selecting subject…"
until cancelled, because the LiteRT worker bootstrap (createLiteRtWorker.ts) drops a failed module import instead of
reporting it, so the request never settles.

## Not decided here

- One notice, shown when the browser goes offline, naming the online-once features not yet stored. Today each feature
  says it in its own words when it fails, except the subject cutouts above.
- The subject cutouts refusing offline: the bootstrap reports a failed import to the page, the client rejects, and
  Select Subject says it needs a connection once.
- A size cap per background file. Today the bundle check's first-use closure ceiling (1,500 kB) bounds it.
- Giving optional files back when a save, autosave or recovery copy is refused for space, then trying once more. No one
  place recognises that refusal: the pixels are written by several separate `readwrite` transactions in
  `src/lib/platform/tileStore.ts`, the project records by `createIndexedDbEnvelope().transact` in
  `src/lib/platform/indexedDb.ts`, and each caller (project save, recovery, drafts) classifies the error itself with
  `isQuotaExceededError`. Doing it once means routing those two write paths through one helper that, on a refusal,
  asks the worker to delete the background files and retries the write once.
