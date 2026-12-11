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
