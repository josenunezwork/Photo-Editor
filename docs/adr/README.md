# Architecture decision records

One file per decision. Each record is the authority for its own status, scope and acceptance
history. There is no list of records here on purpose: every lane would edit it. Print it instead:

```sh
node scripts/adr-drafts.mjs --index               # every record
node scripts/adr-drafts.mjs --index 0219          # one number
node scripts/adr-drafts.mjs --index mask undo     # records whose title or file name has both words
```

## Writing a record

Write `docs/adr/draft-<lane>.md` with a `# ` title. At landing, `scripts/adr-drafts.mjs` renames it
to the landing day and its title, such as `2026-12-22-land-first.md`, and rewrites links to it. Do
not give it a number or a date in the file name yourself. Cite a dated record by its path.

Records written before that change are numbered (`0219-….md`) and keep their names, so "ADR 0219"
means the file that starts with 0219. No new numbers are given out.

## Why there are gaps in the numbering

Missing numbers (0019, 0047–0055, 0059, 0063–0064) were reserved or proposed in program
schedules, but no corresponding record was minted. The decision or deferral is recorded where it
was made: 0019 was only a placeholder in an IMP21 specification; the IMP61 archive records why
0047 was not minted beside ADR 0026; AX8 declined 0059 (cost disclosure counts, never currency);
AX14 found 0063 unnecessary; and AX10 left 0064 (goal composition) unminted. A gap is an
intentional historical or scheduling outcome, not a lost file. Do not reuse its number.

0260 was a first camera RAW draft, reverted and landed again as 0262. Numbers 0089 and 0331–0339
also have no file; no reason is recorded here.
