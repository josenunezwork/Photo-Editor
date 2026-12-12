# ADR 0273 — Draft ADR: the desktop app ships the image engine

Status: draft (lane desk-engine-bundle, 2026-12-11). Builds on ADR 0255 (one platform seam for a desktop
shell) and ADR 0259 (the desktop app pairs with the local image engine).

## Context

The desktop app could start the engine only from a checkout named in `<userData>/desktop.json`, so a person
without a development checkout had no engine. An esbuild ESM bundle of `scripts/generalImageWorker/engine.ts`
(about 4 MB) passes the engine's own `--smoke` under Electron's `utilityProcess.fork`, with the fuses as they
are (RunAsNode off, OnlyLoadAppFromAsar on), from `Contents/Resources/engine/`, once the tracked non-test
Python helpers sit beside it.

## Decision

- **Bundled mode.** `desktop/scripts/buildEngine.mjs` builds the bundle and copies the helpers into
  `.tmp/desktop-engine`; electron-builder ships it as `Contents/Resources/engine`. When `desktop.json` is
  absent or invalid and the bundle exists, **Start Engine** forks it as a utility process
  (`serviceName` "GIMPshop Image Engine") with `--origin gimpshop://app` and nothing else.
- **utilityProcess, not a child Node.** The app has no Node binary of its own and RunAsNode is off, so
  `spawn(process.execPath)` cannot run a script. A utility process is Electron's supported way to run Node
  code out of the main process; it needs no fuse change and no new dependency.
- **Fuses unchanged.** The bundle is outside the asar (extra resources), so `OnlyLoadAppFromAsar` and asar
  integrity still cover the app code; the package script still reads every fuse back.
- **Environment allowlist.** The engine gets `HOME`, `USER`, `LOGNAME`, `LANG`, `LC_ALL`, `TMPDIR`, a system
  `PATH` and `GIMPSHOP_ENGINE_SETTINGS=<userData>/engine-settings.json`. No provider key variable is
  inherited and the owner's `~/.config/gimpshop/engine.json` is never read by the app. Keys for the app are
  a separate lane (Accounts).
- **Stop.** One `kill()` (SIGTERM to the engine's own pid; a utility process has no process group), sent once,
  never SIGKILL. The 135 s wait at quit is unchanged, so a normal stop or quit always runs the 120 s ledger
  drain. The PID file gains an optional `mode: "bundled"`; records without it (main's shape) read as before.
- **Repo mode stays.** A valid `desktop.json` still wins, unchanged: it runs the checkout through
  `scripts/engine-launch.mjs` and its key wrapper, which developers and the owner's live checks rely on.

## What a crash of the main process does

A utility process ends with the app. If the main process crashes, the engine ends with it and its drain is
lost: in-flight paid calls are not settled. This is the same as a `SIGKILL` of a repo-mode engine and is
already handled by the reservation ledger: the kernel releases the ledger's loopback lock, and the open holds
stay recorded and are counted as unconfirmed when the engine next starts
(`scripts/generalImageWorker/imageReservationLedger.ts`, `markUnconfirmed` / `markAllHeldUnconfirmed`; README
"Spending Ledger Limits"). A normal quit is not affected: the app waits for the drain.

## Consequences

- Nothing new leaves the device; the engine's recipients, caps and pairing (ADR 0259) are unchanged, and
  `engine.start` / `engine.stop` still answer a click only (ADR 0255 rule 3).
- The app grows by about 5 MB. The package smoke runs the bundled engine's `--smoke` and fails without PASS.
- Not yet covered by the bundled build: paths the engine reaches only through a checkout (the Gemini batch
  job re-runs itself with `npx vite-node`; `native/*.wasm` URLs resolve relative to the source tree).
