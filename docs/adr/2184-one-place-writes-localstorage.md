# ADR 2184 — One place writes localStorage

Status: accepted for this lane, 29 December 2026.

## Decision

`src/lib/platform/storedList.ts` is the only file that writes `localStorage`. A store is declared once with its key and
the function that reads one entry (`storedRows`, `storedEntries`, `storedSettings`, `storedValue`); a store with rules of
its own reads, changes and writes in one step and hands the text to `storeText`.

- A change is a function of what is stored at the press, never a value this window read earlier.
- An entry this build cannot read stays stored as it was. A whole value in a form of its own is never written over.
- A refused write is told: by the caller for what a person made, else once a visit by the shared notice.
- Answers the app acts on by itself (holds, fixes, group decisions, assignments) save nothing beside a part they cannot
  read, because guessing there would release a photo.

`src/lib/platform/localStores.contract.test.ts` fails on a write anywhere else. The files that still write themselves
stand there with a reason, and the list can only become shorter than the one on the main branch.
`src/test/storedEverywhere.testing.ts` holds a row for each store; a test breaks each with a second window, a newer
version's entry and a full disk. A new store adds a row there.

## Why

Ninety files wrote the storage in their own way. Two windows that each saved two colors kept two of the four, and most
refused writes were swallowed.

## What it does not do

`localStorage` has no lock: two windows that write one key within the same few milliseconds can still lose one of the
two changes. A single preference (a width, a last choice) is the later window's.
