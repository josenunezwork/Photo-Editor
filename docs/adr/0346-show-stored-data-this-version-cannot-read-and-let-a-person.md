# ADR 0346 — Show stored data this version cannot read, and let a person remove a look or collection of it

- Status: draft
- Date: 2026-12-22

## Context

Rows from a newer build, or damaged ones, were kept but hidden. One unreadable photo record kept its whole project shut. One
unreadable look stopped every new look in the project from saving. One unreadable collection held one of the project's two
places. Nothing on screen said why, and nothing could be done about it.

## Decision

- **An unreadable row is never rewritten.** It is not repaired, converted, trimmed or deleted unless the person removes it.
- **A project with unreadable photos opens for reading.** The loaded project carries `unreadablePhotos` (position and name)
  beside the readable `documents`. The project page shows a notice and one tile for each. Opening, exporting and backing up the
  readable photos work.
- **Every change to that project's row is refused.** All photos of a project live in one `projects` row, so adding, editing,
  rating, renaming, archiving or deleting would rewrite the unreadable photo too. `projectRowForWrite` and
  `isWritableProjectRow` throw `ProjectFromNewerVersionError` before any write, and the record guard refuses to store an object
  that carries `unreadablePhotos`. Permanent deletion is refused as well.
- **Rows of their own still work.** Looks, deleted looks and collections are separate rows and can still be saved and removed.
- **A project whose own row cannot be read stays closed** and is named in the Projects list, with the same advice.
- **One unreadable look no longer blocks other looks.** A save writes only its own rows; the unreadable row is not touched, and
  it still counts toward the look limit. A save of the same look is still refused, because its history cannot be checked.
  A library in which every look is unreadable now loads as ready with those looks named, instead of as corrupt.
- **Removing an unreadable look** moves only its unreadable rows to Recently deleted, as stored. Readable versions stay. Restore
  puts the rows back unless the look's saved versions changed in between. Delete Permanently is the step that is for good.
- **Removing an unreadable collection** is for good: collections have no Recently deleted. Only that collection's rows go, under
  its lock, after checking again that it still cannot be read.
- **A backup says what it lacks.** Unreadable photos are listed among the photos left out, and unreadable looks are counted.
  They are not copied into the file, because this version cannot check what they hold.
- **The command-line look list** gives `unreadableLooks` and prints a line with the count.

## Consequences

- A person can get their readable photos out before updating, but cannot edit in that project until every photo can be read.
  Storing each photo in its own row would lift this; it needs a migration and is not part of this decision.
- Prepared-photo caches of a partly readable project are not pruned, so an unreadable photo keeps its prepared data.
