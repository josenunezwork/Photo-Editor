# A second copy of every localStorage value is on the disk at once

- Status: accepted. Decided by lane everystore for the owner, 28 December 2026.

## Why
Chromium writes localStorage to the disk about five seconds late. In the running app all 21 stores tried (looks, recipes,
styles, presets, colors, talks, notes) said "saved" and were empty after the browser was killed one second later.

## Decision
- `src/lib/platform/localStorageCopy.ts` copies each `gimpshop:` and `gimpshop.` value into the IndexedDB database
  `gimpshop-local-storage-copy`, one record per key with a number. At the next start a copy with a higher number than
  localStorage is put back. localStorage stays what the app reads; no key, format or old value changes.
- It listens at `Storage.prototype.setItem` and `removeItem`. Some seventy files write their own keys, and a store added
  tomorrow must not be able to forget it.
- When two windows saved in the same moment, the rows of both are kept. Panel layouts are not put together.
- What is deleted is written down with a number: an emptied key keeps its number, a deleted row is kept as a fingerprint
  (at most 500 a key), and the higher number wins in every window. When two windows clash, a deletion wins.
- Erase Local Workspace empties the copy and leaves one number in it. A value at or below that number is erased, also when
  a killed browser brings it back. A window opened before the erase stores nothing until it is reloaded.
- Not copied: a provider key, a token, tests of free space, and a yes to a download or to paid work. A yes taken back is
  copied, so that it stays taken back; a yes given in the last seconds before a crash is asked for again.
- Nothing leaves the device.

## What was not done
Moving each store to records of its own. It ends the same losses, but changes about 25 stores and how they start.
