# ADR 2168 — "Replace it" replaces only what the app wrote there itself

Decided 2026-12-28 by the builder of this change on the owner's order, and kept by the session that joined it; amends the
`replace` rule of ADR 0198.

## Context

`replace` wrote over any file of the planned name. A guard then listed originals it must not touch, first those of the
exporting project. Such a list always lacks one: another project, a renamed folder, a lapsed permission. Originals were lost.

## Decision

- A file that is already there is replaced only when the app can prove it wrote it there earlier and nobody changed it
  since. `mayReplaceFile` is the one rule; `writeFolderFile` cannot replace without a check, and Watch Folder uses it too.
- The proof is a receipt on this device: folder handle, file name, SHA-256 (`gimpshop-export-receipts`, erased with the
  local workspace). Watch Folder keeps the SHA-256 in its own ledger.
- Everything else, also what cannot be read or compared, stays. The new file goes beside it under a numbered name, which
  later exports replace again, and the end line names the files that stayed.
- Files without a receipt are shown by name before the export, and the person may agree to replace them. The answer holds
  for exactly the bytes they were shown. An original of any project, archived and deleted ones too, or a file opened
  lately is refused even then, and so is one that only may be an original because its namesake cannot be opened now.

## Consequences

Exports from before this version have no receipt: the first "Replace it" into such a folder asks once. A renamed export
folder counts as a new one. A file the person names in the system's own Save window is their word and is not checked.
