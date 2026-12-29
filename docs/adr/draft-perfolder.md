# ADR draft — "Changed" is counted against the folder that was picked

Decided 2026-12-29 by the builder of this change on the owner's order; amends point 5 of ADR 0307 and builds on ADR 2168.

## Context

One project went to two folders, a shop and a sale. "Changed since last export" and the reused file names went by the
last export, whichever folder it went to. After a sale export the shop's folder kept old photos while the page said "No
changes since", and "Replace it" wrote "(2)" files there, because the newest name of a photo came from the other folder.

## Decision

- **No folder number is stored.** The folder's receipts (ADR 2168: folder handle, file name, SHA-256, on this device only)
  already say what the app wrote where. An `exported` row belongs to a folder when a receipt there holds its name and digest.
  Nothing about folders enters the project record, so nothing about them can travel with it.
- Where a name has no receipt, the file is read and compared by size and SHA-256. A renamed, moved or copied folder is so
  known by what lies in it, and so are exports from before receipts. A name alone never counts.
- After the folder is picked, names are reused from that folder only. For "Changed", the app compares each photo that lies
  there with the photo now. If the folder needs other photos than the chosen ones, or is not known, it asks. A photo that was
  never there is named only if it came to the project after the folder was last written, or goes out for the first time; for the
  others the window says how many of the chosen photos never went there, and offers the chosen ones as they are.
- A photo that is not there though it was in the project may have been left out on purpose, or an export stopped before it.
  Nobody can tell, so the window says how many there are and adds them only when the person ticks it. "Up to date" stands
  only when there is none. A folder that holds a part on purpose is therefore asked about at each export of changed photos.
- Unchanged photos have the same bytes in every folder, so equal bytes do not say when a folder was written. The receipts
  now also store the time of each file and of the folder's first receipt, on this device only.
- With nothing changed since the last export, the project's band names the last written folder that is out of date. It
  adds "Earlier folders not compared" when an old row does not say what was written, or when an export to a folder from
  before the receipts holds a photo changed since.
- `contentKey` of an `exported` row now also stands for photos without exactly one kept result (edited by hand, originals): a
  digest of the photo's head under a domain of its own, where it was null. Without it nobody could say whether such a photo
  in an older folder is still current. The delivery ledger goes by the same head.

## Consequences

- Stored shape is unchanged. An older version reads the new rows; it computes no key for such photos, so for it they stay
  "changed" as before. Rows an older version wrote have a null key: once the photo has gone elsewhere since, the app says it
  cannot tell and offers the photo too.
- Picking a folder without receipts reads the files that have a name and size this project wrote. That takes longer there.
- "Replace it" still asks before it replaces files in a renamed folder: what may be overwritten is ADR 2168's rule alone.
- After a rename the band can still name the old folder. It opens no folder to look, because that would ask for access.
