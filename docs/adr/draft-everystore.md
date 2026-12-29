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
- Not copied: a provider key, tests of free space. Nothing leaves the device. Erase Local Workspace empties the copy too.

## What was not done
Moving each store to records of its own. It ends the same losses, but changes about 25 stores and how they start.
