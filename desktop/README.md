# Creative Gates desktop shell

An Electron shell around the Creative Gates editor. It serves the same agentic web build from a private
`gimpshop://app` origin and adds a small, checked bridge for folders and the local image engine.

## Build and run locally

From the repository root, with dependencies installed (`npm ci` at the root and
`npm --prefix desktop ci`):

```sh
npm --prefix desktop run package   # web build, shell build, package, fuse check, smoke
```

The app is written to `.tmp/desktop-out/mac-arm64/Creative Gates.app`; `.tmp/` is git-ignored. The script
stops at the first step that fails and prints the fuse readout, the smoke result, the app size and
the free disk.

After the direct smoke, the package script launches the app again through LaunchServices
(`open -n -W --stdout ... --args --smoke`, the way a person starts it, macOS 13 or later) and requires
the same `{"ok":true}` line, then checks that the app has no auto-update (no `app-update.yml`, no
`electron-updater` in the asar) and that a second instance on the same data folder exits at once.

The smoke also uses the app as a person does (`src/smokeRealUse.ts`): it imports a folder of drawn photos,
makes a Look and applies it to all of them, answers Not Now to the model question, then opens the engine panel.
The package fails unless the run goes on by itself, every photo gets a result and the panel shows. A step that does not happen is named on stderr.

To run without packaging:

```sh
npm --prefix desktop run build
npm --prefix desktop start      # uses .tmp/desktop-web, built by the web build step
npm --prefix desktop run smoke  # one JSON line, exit 0 only when every check passes
```

## Unsigned builds, for this Mac only

The package is signed ad hoc (`identity: "-"`) so an arm64 Mac will launch it. It is not signed with
a developer identity, not notarised and never published and has no auto-update: there is no `publish` setting, and the
script removes tokens and signing variables from the environment. Do not copy the app to another
machine; Gatekeeper will refuse it there. The fuses are fixed in `electron-builder.yml` and read
back from the packaged app on every build.

## The window

The traffic lights sit in the page's own top row (`src/windowChrome.ts`). The shell adds the style that makes room for
them and lets the row's empty parts drag the window; the web page has no code for it. The style finds the row by
`data-editor-menu-bar` and cuts out its controls by tag and role, so a new control there must be a real button, link or
field, or carry a `tabindex`: anything else moves the window when pressed. Zen hides the lights; full screen takes their
room back. The window reopens where it was, from `window-state.json` in the app's data folder (`src/windowState.ts`).

The system menu bar shows the editor's own commands (`src/appMenu.ts`). The page sends each menu's rows as ids, words, keys
and on or off (`window.menu`); a choice goes back as one id (`window.menuCommand`), which the page runs only if its command
list has it switched on. Keys stay the page's: a row chosen by its key does nothing here. Ctrl+Tab and Ctrl+Shift+Tab are
written beside Next Photo and Previous Photo by the shell, since the page may name only keys with Cmd. Undo to Select All are the shell's own
rows and the only ones that edit text or paste, and so are Close Photo (Cmd+W) and Close Window (Shift+Cmd+W, or Cmd+W with no photo open); the page says only whether a text field has the keyboard or words are highlighted (`window.editing`).
The shell refuses rows that use the system's keys or words, and redraws the bar for at most a fifth of its time. The window is
named after the photo and the top row dims while another window is in front. The unsaved dot is the page's word and only a
picture: closing and quitting ask the page itself.

Two File rows are the shell's: New from Clipboard, which only main can do because the page may not read the clipboard, and
Close Photo. The page adds Open Recent, Share… and Show in Finder (`src/ui/layout/SystemMenuFileRows.tsx`). The Dock icon's
menu repeats the recent photos of the File menu, and a run fills a bar on the icon.

Closing or quitting with unsaved edits first stores a recovery copy of every open photo (`KEEP_EDITS_EVENT` in `src/main.ts`),
so the one sheet can say whether anything would be lost.

## Files opened from Finder

A file opened from Finder or the Dock gets a tab of its own; `src/openableFiles.ts` and `electron-builder.yml` list the same
types. The page receives its name and bytes, never its path. `opened-files.json` in the app's data folder keeps the paths of
the files Recents lists, so that Recents can open one again; a file that leaves Recents is forgotten there too.

## Files the page may use

The page may read and write only files the person dropped on it or chose in a macOS panel, and only while the app
window is the only page in its session. A second page in the default session, even a hidden one, ends file access until
it closes, so give a helper page a session of its own (`src/windowPolicy.ts`, `isAppPageAlone`). The rule matches the
values one Electron version sends. After an Electron update the smoke's `dropped-file-readable` says whether they
still hold.

Chromium itself blocks some folders and asks the shell about them. The app allows the Desktop, Documents and Downloads.
The home folder and system folders are refused with a message, as they are for a linked folder
(`applyRestrictedPickPolicy`). The smoke checks both with this Mac's own folders and reads only their names.

## The image engine

The packaged app carries the local image engine: `scripts/buildEngine.mjs` (part of
`npm --prefix desktop run build`) bundles `scripts/generalImageWorker/engine.ts` into one ES module and
copies the tracked, non-test helper files it reads beside it into `.tmp/desktop-engine` (its `.mjs` worker
is bundled too, for there is no `node_modules` beside the engine), which the app
holds as `Contents/Resources/engine` (about 5 MB: a 4 MB bundle and under 1 MB of helpers). **Start
Engine** starts it as an Electron utility process ("Creative Gates Image Engine") that ends with the app; it
never starts on its own. It sees only `HOME`, `USER`, `LOGNAME`, `LANG`, `LC_ALL`, `TMPDIR`, a system
`PATH` and `GIMPSHOP_ENGINE_SETTINGS`, which points at `engine-settings.json` in the app's data folder,
so it never reads `~/.config/gimpshop/engine.json` or an inherited provider key. Stop is one SIGTERM;
the app stays open while the engine settles its spending ledger (up to 135 s). The package smoke runs
the bundled engine's own `--smoke` and fails without its PASS line.

### Developer override: `desktop.json`

To run the engine from a checkout instead (with the key wrapper, through `scripts/engine-launch.mjs`),
create `desktop.json` in the app's data folder
(`~/Library/Application Support/GIMPshop Desktop/desktop.json` on macOS):

```json
{ "engineRepo": "/Users/dev/gimpshop", "nodePath": "/usr/local/bin/node", "autoStart": false }
```

`engineRepo` is a checkout containing `scripts/engine-launch.mjs`. A valid file always wins over the
bundled engine. With neither the file nor a bundled engine (an unpackaged `npm --prefix desktop start`),
the engine reports `not-configured` and the editor works as usual.

## Folder batches (proof, no screen yet)

The app can run the command line's `catalogue:release` itself, with no Node, browser or source folder:

```sh
npm --prefix desktop run build && npm --prefix desktop run build:batch   # .tmp/desktop-batch
npm --prefix desktop start -- --batch-proof /photos /results             # hidden, prints one JSON line
```

An unpackaged app that has the bundle also shows View > Run a Folder Batch (Developer). Choosing it again stops the
batch; the same two folders then go on from there. `src/batch/host.ts` starts the bundled release and its workers as
utility processes and opens Prepare's page as a hidden window with a session of its own. `src/batchChild/` answers the
four modules that need more than the app has: `vite-node` workers, Playwright, Vite and `import.meta.url`. The package
does not carry the bundle yet.

## The Python desk

`scripts/pydesk/` runs cells of Python for a request in one locked process, with `python/cg/` as the only package of our own.
`scripts/askHarness/pyDeskTools.ts` gives it the app's own tools. `oneGo.ts` has a model write one program for a wish, lets it stop to
look, checks the result, and has written again what crashed or what code found wrong. `ownProgram.ts` runs a program that somebody else wrote, such as a
person's own coding agent, and asks no model. `npm run ask -- python` is the door to both. Nothing in the app starts it. macOS only.

```sh
desktop/python/setup.sh   # once a Mac, for all working copies: the files that python/pinned.json names, from their makers, into the folder that python/place.txt names
npx vitest run --root desktop scripts/pydesk/pyDesk.test.ts scripts/pydesk/cgTests.test.ts scripts/pydesk/oneGo.test.ts scripts/pydesk/ownProgram.test.ts scripts/ask/askProgram.test.ts
npm --silent run ask -- python --guide # what whoever writes a program is told; desktop/python/guide.py makes it from the help of cg, and the same for a model
desktop/python/test.sh    # the tests of cg alone, four files at a time, or only the one that is named; cgTests.test.ts runs each as a test of its own
npx vite-node desktop/scripts/askHarness/pyDeskOnSample.ts # the real cut-out on a sample photo, and the times
npx vite-node desktop/scripts/askHarness/pyDeskRims.ts # the edges of three sample photos on new grounds: old ground left before and after, and the times
npx vite-node desktop/scripts/askHarness/pyDeskOneLook.ts # the seven sample photos in one look and 50 cards from a list: where the things stand, and the times
npm run desk:models       # the app's larger fill for cg.clear and its stronger cut-out model for cg.cutout: says what it would fetch, and fetches it only after a yes
npm run desk:edges        # the two networks for the fine edge of a cut-out: says what it would fetch, and fetches it only after a yes; run again, it mends a set that was harmed
```

Without that Python the tests are skipped and say so; with `PYDESK_REQUIRED=1` they fail. The long tests that need the real program box are skipped without `npm --prefix desktop ci`, but in the gate (`GATE_BASE` set) or CI on a Mac they fail and name it.

The packaged app carries the same Python (`Contents/Resources/python`, with `LICENCES.txt`) and the code of the desk (`Contents/Resources/pydesk`):
`scripts/packDeskPython.mjs` lays both down and signs every program and library before the app is signed around them. To change a version, change its line in
`python/pinned.json` (address, length, SHA-256); every Mac then makes a new Python beside the old one. The app needs an Apple chip and macOS 15, because its
libraries do. Its smoke runs a cell with every library, and tries the lock with either of its two holds taken away (`scripts/pydesk/lockTried.ts`). The packaging stops where a file of the app names whoever built it. After an install the app starts this Python once
by itself, while nobody is at the Mac (`src/warmPython.ts`), because the first start can take seconds.

Signing with a Developer ID is written for and was never tried: name it as `mac.identity` in `electron-builder.yml`, set `hardenedRuntime: true` (Electron then needs
its own exceptions, which are not written), and let `packageEnv` in `scripts/packagePlan.mjs` pass what the keychain needs.

## Native segmentation models

The same `desktop.json` can let the app run segmentation models on the Mac GPU. Each model runs as a
child process the app starts on the first segmentation request and stops after five idle minutes. Nothing is
downloaded and nothing leaves the device. Every path must be absolute:

```json
{
  "engineRepo": "/Users/dev/gimpshop",
  "modelsPython": "/Users/dev/gimpshop/.venv/bin/python",
  "isnetModel": "/Users/dev/.cache/gimpshop/models/isnet-general-use-1024-f32.tflite",
  "sam31Checkpoint": "/Users/dev/models/sam3.1/checkpoint.pt",
  "sam31CodeRoot": "/Users/dev/models/sam3.1/code"
}
```

- `modelsPython`: the Python that runs both models (the engine's own environment). Without it,
  `models.status` reports `not-configured` and the editor keeps its web models.
- `isnetModel`: the IS-Net LiteRT file. Optional; it defaults to the file the command-line runner
  caches under `~/.cache/gimpshop/models/`. The script checks its SHA-256 and length.
- `sam31Checkpoint`: the SAM 3.1 checkpoint. Optional; without it and `sam31CodeRoot`, SAM 3.1 is not
  offered. The engine's script checks the checkpoint's SHA-256.
- `sam31CodeRoot`: the folder holding the SAM 3.1 Python code the engine's script imports.

With SAM 3.1 set up, Ask finds a thing by its name (`text`, up to 120 characters, alone): the reply's `named` holds
everything the words fit, up to twelve masks, or none. `src/lib/segmentation/findNamedThing.ts` decides from them.

`models.segment` takes points and an optional pixel `box` (`x0 < x1 <= width`, `y0 < y1 <= height`,
SAM 3.1 only; IS-Net refuses a box). A SAM 3.1 reply carries the best mask as `alpha` and SAM's
alternatives (up to four) as `masks`. At the largest frame the transfer cap allows (16,384 by 8,192),
`alpha` plus four masks would be 640 MiB, over the 512 MiB cap, so a reply there carries three.
