# ADR 0255 — Draft ADR: one platform seam for a desktop shell

Status: draft, 2026-12-10. The integrator numbers it on landing.

## Context

The owner decided on 2026-12-10 to ship a desktop app by wrapping the existing editor in Electron:
one codebase, with the React editor shared and only a small platform seam that differs. The design
was worked out under the owner's delegation. Before this change nothing in the app could learn it
runs inside a desktop shell, and the platform touch points (folder pickers, run-finish notices,
the wake lock, the engine offer) were scattered through feature code. A run-finish notice also
focused with `window.focus()`, which a desktop shell ignores while the app is in the background.

## Decision

- `src/lib/platform/host/` is the seam. `platformHost.ts` holds the `PlatformHost` interface
  (`window.focus()`, plus `background`, `folders` and `engine`, each a section or `null`), the web
  host and `getPlatformHost()`. Feature code tests a capability (`host.folders`), never a platform
  name. The web host's sections are all `null` and its focus is the same guarded `window.focus()`.
- `desktopBridgeContract.ts` imports nothing, so the desktop main process and preload compile it
  as is. It names every channel with a request parser and a response parser, the two events, the
  caps (512 MB per read or write, 1,024-character paths, depth 6, 5,000 entries) and the error
  form `{ ok: false, code }`, which never carries a stack, path or payload. Main parses every
  renderer request; the renderer parses every reply. Unknown keys, wrong types, unsafe paths
  (`..`, `.`, absolute, backslash, NUL, empty segments, over-long), non-hex ids and NaN, negative
  or fractional counts are refused on both sides.
- The preload exposes one frozen `gimpshopDesktop` global with `version`, `invoke(channel,
  request)` and `on(event, listener)`. One generic `invoke` keeps the exposed surface to a
  single checked entry point; the channel table is the typed API.
- `bootPlatformHost(mount)` in `src/main.tsx` mounts synchronously when no bridge of version 1 is
  present, which is every browser, and loads nothing. With a bridge it loads the desktop host as a
  lazy chunk, asks for `capabilities`, installs a host with only the listed sections, then mounts.
  Any failure falls back to the web host and still mounts.
- **File authority by grant only.** The bridge gives file access only to folders the person
  picked in the shell's own native folder dialog. The renderer addresses files by grant id and
  relative path and never sees an absolute path. `forget` drops a grant and never deletes files;
  `write` creates new files only.
- **Kept rule 3.** No automation, agent or MCP tool may call `folders` or `engine.start` /
  `engine.stop`; only a person's click does. Automation surfaces must not be handed these sections.
- A drift check (`platformSeam.contract.test.ts`) fails when a file outside the host folder names
  the bridge global, Electron, `ipcRenderer` or a platform flag, when feature code compares a host
  `kind`, when `desktop/` imports anything from `src/` but the bridge contract or holds UI files,
  or when a channel lacks a parser. It also fails when feature code tests the web host's identity
  (`webPlatformHost`), installs or reads a host (`installPlatformHost`, `readDesktopBridge`), tests
  the desktop origin (a `gimpshop:` protocol test, a `gimpshop://` URL, `DESKTOP_APP_ORIGIN`), or
  imports the desktop host or the contract's runtime (type imports are allowed). The check is
  name-based: a computed name such as `window['gimpshop' + 'Desktop']` evades it.
- A relative path on the bridge never contains a colon (drive letters, drive-relative `C:x`, NTFS
  streams), a backslash, NUL or another control character, a leading slash, an empty segment, a
  segment ending in a dot or space (so no `.` or `..`), or a Windows device name (`CON`, `NUL.jpg`). A file whose own name holds a colon is therefore not listed in a grant.

## What does not change

Web behaviour is unchanged: the same synchronous first render, the same service-worker block,
no new network request and no stored data. The web boot set grows by the small host module
(about 0.4 kB gzip); the contract and desktop host load only inside a desktop shell.
