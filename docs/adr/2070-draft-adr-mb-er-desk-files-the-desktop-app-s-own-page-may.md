# ADR 2070 — Draft ADR mb-er-desk-files: the desktop app's own page may use the files a person gives it

Status: draft (lane mb-er-desk-files, 2026-12-23), decided by the engine round's manager under the owner's delegation.
Adds to ADR 0255.

## Context

In the desktop app, photos dropped on the window appeared and then could not be opened. A dropped folder, Choose
Photos, photos kept from an earlier visit and Save Photos to Folder were refused as well. The browser build does all
of them. The shell's permission rule expected values that Electron does not send, and its test used the same values.

Electron asks twice, in different shapes (recorded from Electron 45.7.0, Chrome 156):

| Question | Window | Address | Main frame | Page address |
| --- | --- | --- | --- | --- |
| Request: may this page open a folder? | the app window | none | `true` | `gimpshop://app/index.html` |
| Check: may this file be read, or written? | none (`null`) | `gimpshop://app/` | `false` | none |

The rule wanted the second in the shape of the first. Every read and every write of a file asks the second question.

## Decision

**One shape of check is granted, and only that one:** permission `fileSystem`, no window, `gimpshop://app/` letter for
letter, main frame `false`, no page address, reading or writing. Any other shape is refused, so an Electron update that
changes the values closes file access. It cannot open it wider.

**The shell finds out for itself what Electron does not say.** A check does not name the window that asks. So a check is
granted only while the app window shows the app's address and no other page shares its session (`isAppPageAlone`).
With a second page there, all are refused, the app's own included. A hidden helper page must have a session of its own.
Developer tools are the one exception.

**Requests keep their rule:** the app window, its main frame, the app's address.

**What stops a frame is not this rule.** Chromium lets a frame of another address read a file dropped on it without
asking the shell (it may not write). The navigation guard and the page's headers each keep such a frame from loading. A
framed copy of the app itself is stopped by the headers alone (`frame-ancestors 'none'`, `X-Frame-Options: DENY`), and a
test now holds those lines.

**The smoke drops a real file.** `dropped-file-readable` and `second-page-stops-file-access` run in the packaged app and
packaging stops without them. A unit test with values someone made up passed for thirteen days while the app was broken.

## Consequences

- Writing cannot be refused in the check and left to the request: Chromium then refuses Save Photos to Folder too. A
  file that was only dropped can therefore be written by the app's page without a question. In a browser the person is asked.
- Checks for notices and for copying stay refused, as they always were in the real app. Copying asks by request, which
  is granted, and notices go through the shell's own section.
- A later window for batches, or any page in the default session, ends file access in the app until it is given its own
  session.
