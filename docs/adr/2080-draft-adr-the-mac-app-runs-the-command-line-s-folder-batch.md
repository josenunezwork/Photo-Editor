# ADR 2080 — Draft ADR: The Mac app runs the command line's folder batch in its own processes

- Status: accepted
- Date: 2026-12-23

## Context

`catalogue:release` needs Node, `vite-node`, Playwright's Chromium and the source folder. The Mac app has none of them,
and turning on Electron's RunAsNode would weaken a safety setting. A second batch written for the app would drift from
the first.

## Decision

- The app runs the release's own code, bundled. The release is one utility process of the open app and its workers are
  others; Prepare's page and the colour decoder's page are hidden windows. Four imports are answered by small stand-ins
  (`desktop/src/batchChild/`). No line of the release is copied or changed.
- A batch process may start only the bundled programs, and may open only loopback pages. Each page has an in-memory
  session of its own, no permission, and a proxy that drops every other address.
- A batch gets a short list of environment names. No provider key reaches it and the app has no way to ask for a paid
  outline. Once the quality choice is switched on, the app's release always runs with `--quality mac`, so a saved "Best
  quality" yes for the folder sends nothing either. An app batch works on this Mac only until the app can ask.
- Stop ends the release, lets its workers close their models, and ends what is left after 8 seconds. The same folders
  go on from the finished photos. A batch ends when the app quits.
- It is a proof: a developer's menu item and `--batch-proof`. The package does not carry the 144 MB bundle yet.

## Consequences

- The pictures and reasons are the command line's as long as Electron's Chromium and Node agree with Playwright's and
  the installed Node. Repeat the comparison at each Electron or Playwright update.
- The app and the command line cannot go on from each other's folder: the release's version holds the Node version.
- A `--look` with authored programs needs a Node sandbox that the app does not have, so the app does not offer `--look`.
