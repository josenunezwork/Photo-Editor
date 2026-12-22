# ADR 0205 — Local receipts of project exports in Recents

Status — Draft. Decided in lane cx/pmreceipt under the owner's delegation; the integrator numbers it.

## Decision

Each project export attempt leaves one local receipt, shown under "Project exports" at the top of
Recents (above recent files, and also when there are no recent files). Selecting a row opens that
project; it never starts another export.

A receipt holds only scalars: a random receipt id, the project id and `createdAt`, the time, the
delivery kind (`downloads`, `zip` or `folder`), the total, requested, failed and not-exported counts,
and the terminal outcome the export returned (`completed`, `stopped`, or `unconfirmed` when no
outcome came back). It holds no photo, file or folder name, path, handle, error text, provider
detail, scope text or project name; the name is read from the Library when the list is shown.

**Retention:** the newest 50 attempts, in `localStorage` under `gimpshop.projectExportActivity.v1`
in a versioned envelope. There is no time-based expiry. Erasing local workspace data removes it
with the other `gimpshop.` keys. A record with any field outside the schema, an invalid count or a
wrong envelope version is dropped, never repaired. Absent data reads as an empty list.

**A running export** also keeps one record of the same scalars in `gimpshop.projectExportsInFlight.v1` (at most 50,
erased with the other `gimpshop.` keys). It is taken away when the export ends in any way. If the tab closes first,
the next page to read Activity files it as an `interrupted` receipt. A Web Lock held by the exporting tab tells the
two apart; without Web Locks nothing is recorded. A list stored by a newer version of the app is never overwritten.

The receipt is written once per attempt when the export settles, before the view's departure
check, so leaving the project during an export still records what was actually requested. It does
not change what the export returns, stops or shows.

## Why

The export result lived in component state and disappeared when the person left the project, so a
finished ZIP or folder export had no trace outside Downloads. Fifty scalar records is enough to
cover a working session across several projects, costs a few kilobytes, and needs no cleanup path
of its own.

## Consequences

- Kept rule 2: the receipts stay on the device. Cloud backup, project archives, analytics and CSV
  exports do not read this key.
- Labels stay honest. Only a completed attempt with every photo requested and nothing failed or left
  out reads as plain delivery ("ZIP sent to Downloads · 3 photos"); partial, failed, stopped and unconfirmed
  attempts name their state and keep their counts. A receipt shows the request, not that the files
  still exist or reached anyone.
- A receipt whose project was deleted, or whose id now belongs to a project with a different
  `createdAt`, is shown without an Open action.
