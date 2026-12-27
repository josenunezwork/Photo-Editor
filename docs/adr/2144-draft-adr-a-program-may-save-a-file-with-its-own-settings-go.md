# ADR 2144 — Draft ADR: a program may save a file with its own settings, go to another open photo, and select the sky

Date: 2026-12-26. Status: accepted; decided in the lane `agentexam3` on the owner's order that programs run several steps to the end.

## Context

A program could finish an edit but not hand it over: Export opened a window that only a person can fill in. With several
photos open it could work on the one in front only, and could not even see that there are others.

## Decision

**Export takes values** (`editor.file.export-as`): format, name, width, quality, a largest size in kilobytes, and what the file
says about the photo. Left out, the place where the photo was taken stays out of the file, as in the window. The answer names
the file, its size and the quality it got.

**Open Documents takes a number** (`editor.window.open-documents`): the place of an open photo in the row of tabs. The status lists
the open photos by number and name.

**Select Sky takes a mode** (`editor.select.sky`). It selects what the app takes for the sky, as Select Subject does for the subject; the
window, where a person can mend the outline first, stays as it is. A selection changes no pixel and is one step of Undo. The
Sky command already used the same finder without a person.

**Status names more.** `history.latestSteps` holds the names of the last 20 steps, and every layer in `layers` the names of its
adjustments. Both stay on this computer: they are taken out, like the list of layers, before a status goes to an online provider.

**Unchanged.** Export still needs `confirmed: true`, which only a person's yes allows, and the file goes where every export goes.
Nothing is overwritten, opened, closed or sent. A photo is brought to the front as by a click on its tab; it is no step in History.

**What it may not be.** The name is only a name: one with a folder in it is refused. What was approved is the photo as it is at that
moment; if it changes meanwhile, nothing is saved. The names of the open photos stay on the device: they are taken out of the
status before any of it goes to a provider.
