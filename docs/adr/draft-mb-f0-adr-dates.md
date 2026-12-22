# ADR draft — Decision records are named by date, and their index is printed

Status: Accepted 2026-12-22. Stage 0 of the foundations plan.

## Context

Lanes already wrote unnumbered drafts, but the lander gave each one the next number and added a row to
`docs/adr/README.md`. The number was a counter and the table was a file that every lane shared. On 22 December that
caused four number clashes, and the table conflicted in 15 of the merges that the process review replayed.

## Decision

1. At landing a draft becomes `docs/adr/<landing day>-<title>.md`. If that name is taken, the lane's name is added.
   No number is read or given out.
2. No list of records is committed. `node scripts/adr-drafts.mjs --index [words]` prints it from the files.
   `docs:check` no longer asks for a row per record.
3. Numbered records keep their file names and headings, so every "ADR 0219" and every link still works.
4. Lanes still write `docs/adr/draft-<lane>.md`, and the lander still runs `node scripts/adr-drafts.mjs`.

## What this costs

- A dated record has no short number to say aloud. Cite it by its path.
- The notes some rows carried ("amends 0102") are gone from the list. The records name the same relations themselves.
- A record that is reverted and landed again gets the date of its second landing.
