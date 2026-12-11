# GIMPshop desktop shell

An Electron shell around the GIMPshop editor. It serves the same agentic web build from a private
`gimpshop://app` origin and adds a small, checked bridge for folders and the local image engine.

## Build and run locally

From the repository root, with dependencies installed (`npm ci` at the root and
`npm --prefix desktop ci`):

```sh
npm --prefix desktop run package   # web build, shell build, package, fuse check, smoke
```

The app is written to `.tmp/desktop-out/mac-arm64/GIMPshop.app`; `.tmp/` is git-ignored. The script
stops at the first step that fails and prints the fuse readout, the smoke result, the app size and
the free disk.

After the direct smoke, the package script launches the app again through LaunchServices
(`open -n -W --stdout ... --args --smoke`, the way a person starts it, macOS 13 or later) and requires
the same `{"ok":true}` line, then checks that the app has no auto-update (no `app-update.yml`, no
`electron-updater` in the asar) and that a second instance on the same data folder exits at once.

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

## Engine configuration

To let the desktop app start the local image engine, create `desktop.json` in the app's data folder
(`~/Library/Application Support/GIMPshop Desktop/desktop.json` on macOS):

```json
{ "engineRepo": "/Users/dev/gimpshop", "nodePath": "/usr/local/bin/node", "autoStart": false }
```

`engineRepo` is a checkout containing `scripts/engine-launch.mjs`. Without this file the engine
reports `not-configured` and the editor works as usual.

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

`models.segment` takes points and an optional pixel `box` (`x0 < x1 <= width`, `y0 < y1 <= height`,
SAM 3.1 only; IS-Net refuses a box). A SAM 3.1 reply carries the best mask as `alpha` and SAM's
alternatives (up to four) as `masks`. At the largest frame the transfer cap allows (16,384 by 8,192),
`alpha` plus four masks would be 640 MiB, over the 512 MiB cap, so a reply there carries three.
