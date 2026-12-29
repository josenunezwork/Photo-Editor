# ADR 2169 — What is open or running takes Undo, before any older step

- Status: accepted
- Date: 2026-12-28
- Decided by: the coordinator, on the owner's delegation

## Decision

Undo (⌘Z, Edit ▸ Undo, the History panel) takes back the newest thing on the photo, and never an older step without a word.
Two more things are reported to `src/lib/shell/canvasDraftUndo.ts`, which puts everything on one clock:

- **A running job** (a filter, a fill, Content-Aware Scale, a selection being found). Undo stops it. There is nothing to redo.
  A job that cannot be stopped, or already writes its result, keeps the press and says so in one sentence.
- **Ask's draft, and Ask while it reads.** Undo discards the draft or stops the request. Redo is Bring Back, for as long as
  Ask offers that. The draft that comes back after the Undo of a Keep is a step only once it is there: until then the next
  Undo takes the older step, because nobody asked for that draft.

This replaces two rules: that the step before a running job went and took the job with it, and that Undo did nothing in Ask's
box while a draft stood open.

## What stays

An edit made after a draft is newer and goes first. A job still ends by itself when its photo changes in any other way.
A picture that an outside service is still making is not a running job here: stopping it can cost money, so only its own Stop does.
