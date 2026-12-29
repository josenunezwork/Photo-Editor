# ADR 2183 — What a crash takes back from localStorage is made again from a diary

- Status: accepted. Decided by lanes everystore, storelast and storediary for the owner, 29 December 2026.

## Why
Chromium writes localStorage to the disk about five seconds late. In the running app all 21 stores tried (looks, recipes,
styles, presets, colors, talks, notes) said "saved" and were empty after the browser was killed one second later.

A first design kept a numbered copy of each key and corrected localStorage while windows were open. It had to guess whose
write it saw, and beside a window of an older version it lost and brought back rows in three rounds of mending.

## Decision
- `src/lib/platform/storageDiary.ts` writes each change of a `gimpshop:` or `gimpshop.` key into the IndexedDB database
  `gimpshop-local-storage-copy`: a number, the value before and the value after. The last number lies in localStorage
  beside the values. The disk gets localStorage in order, so at a start that number says which changes were lost. Only the
  first window makes them again. localStorage stays what the app reads; no key, format or old value changes.
- While a window is open, nothing but the number is written to localStorage. What windows show each other is unchanged.
- Every change goes in through one function, `write`. It is called from `Storage.prototype.setItem` and `removeItem`: some
  seventy files write their own keys, and a store added tomorrow must not be able to forget it.
- One entry for each change, sorted by number. A folded entry would leave a state on the disk unknown, and a window can
  store later than it wrote.
- Numbers are never below the clock. A diary that cannot be read at a start then holds none that is higher.
- A start that cannot read the diary says nothing, since nothing was refused yet, and tries again at the next one. The first
  change that cannot be stored is told, whatever the browser calls the error: a full disk has no name of its own.
- Entries older than an hour go. Above 4 million characters (4 to 8 MB) the oldest go too, but never the last one of a key.
- Erase Local Workspace leaves one entry, that everything was erased. A killed browser that brings the values back erases
  them again. When a start has once found the number and the next one does not, an older version erased the workspace.
- Not kept: a provider key, a token, tests of free space, and a yes to a download or to paid work. A yes taken back is kept,
  so that it stays taken back; a yes given in the last seconds before a crash is asked for again.
- Nothing leaves the device.

## What it gives up
- When two windows save within some 10 ms, the later one wins, as without the diary.
- A window that never heard of an erase can store again, as without the diary.
- The text of a deleted row stays in the diary for up to an hour, and longer until the next change or start.
- After more than 4 million characters within an hour, beside a window of an older version, a crash can take what that
  window saved in between.

## What was not done
Moving each store to records of its own. It ends the same losses, but changes about 25 stores and how they start.
