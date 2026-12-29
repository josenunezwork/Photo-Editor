# ADR 2182 — One Watch Folder record per project

- Status: Accepted. Decided by the lane watchrecord on 28 December 2026.

## Context

Watch Folder keeps a record of what it did with each photo in the results folder. It did not say whose record it was. A
second project on the same folder read the first one's record, took every photo for one the person had removed, and got
none. Two projects at once wrote over each other's record.

## Decision

- The record is version 2 and names its project: id and time of creation. The first project on a folder has
  `.gimpshop-hotfolder.json`; every further one has its own file beside it, named by the project. A new first record is
  only created, never written over, so two projects starting together cannot both take it.
- A version 1 record goes on, and becomes version 2 with its next save, when it names a photo of this project or no
  photo at all. Otherwise it is another project's: it stays as it is.
- A build from before refuses a version 2 record as damaged and runs nothing.
- `done` entries also hold the version their file was written from and the versions before it. A later Keep writes the
  file again, only while nobody changed it. Undo and restored versions write nothing. Entries without these fields (from
  before) take the version they find as their start and write nothing until the next Keep, except when the photo got a
  newer version after its file was written: kept again between the update and the first Resume, it is written then.
- A result found lying there without a record (the app stopped between the two) is taken as done only when no other
  project's record names it. Two projects never share a file, also when their results are the same: one's next Keep
  would replace the other's. So one project at a time writes a result and its record, per results folder and in memory
  (the app has one window), and a result whose record did not fit on the disk stays its project's.
- An emptied record is damaged, like one cut in half: watching pauses and says which file.

## Consequences

- Somebody who goes back to an older build has to move the record out and start the folder over.
- Of two projects that had shared one version 1 record, only the one it names goes on; the other starts a new one.
- A project whose photos were all removed before the change counts as new to the folder and gets them again, once.
