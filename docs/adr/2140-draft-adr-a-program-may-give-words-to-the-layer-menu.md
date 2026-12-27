# ADR 2140 — Draft ADR: a program may give words to the Layer menu

Date: 2026-12-26. Status: accepted; decided in the lane `vallayer` on the owner's order that programs run the menus to the end.

## Context

A program can run every command of the menus, but it could give them only numbers, choices, yes or no, and colors. Add Text
Layer, Rename Layer and Add QR Code need words, so they opened a window and stopped there.

## Decision

There is one new kind of value, `text`. Each use has a largest length and says whether it takes one line or several.

**What it may do.** Words stand in three places only: what a text or a badge says, what a layer or a group is called, and
what a QR code holds. They are drawn or listed as text. Change Words in Photo makes such a text layer: one line of at most 120
characters, where the old words stood.

**What it may never be.** Text is never read as a path, a file, a command, a script, or an address that the app opens. A font
comes from the closed list of the app's own fonts, never from text. Layers are chosen by their number from the top, not by name.

**What is refused.** Text that is too long or blank. Control characters, new lines where one line is meant, broken halves of
letters, and the marks that turn the reading direction: with those a name could show something else than it holds.

**QR codes.** A phone opens what a code holds, so a person must be able to see it. The layer is called by it
(`QR Code: https://example.com`), and the name follows when the content is changed in the window. A link must be a web address
(`http` or `https`) without a name or password in it and without invisible characters. Network passwords and contact cards
stay with the window. The code is read back first, as in the window, and refused if it would not scan.

**Unchanged.** Who may run what. No question to a person is skipped: Ungroup refuses with the same sentences the question
shows where layers would look different. Nothing is sent, stored or downloaded for these commands.

## Consequences

Each run is one step in History, and one Undo takes it back. A new use of `text` needs a length and a line in this decision.
