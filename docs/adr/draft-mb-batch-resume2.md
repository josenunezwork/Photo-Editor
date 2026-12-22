# ADR draft — the other batch commands continue by themselves too

- Status: accepted (decided by the lane under the owner's standing delegation, 2026-12-22)
- Scope: `marketplace:batch`, `catalogue:consistency`, `catalogue:fix --report`; `catalogue:fix --remove-shared-overlay`
  for the plain rerun only. Follows ADR 0327.

## Context

A plain rerun into an existing `--out` stopped with a raw `EEXIST`. A tool that adds `--resume` only once it sees
`report.json` could never continue a run that was interrupted earlier.

## Decision

1. The same command continues the run in `--out`. `--resume` stays accepted.
2. Whether a photo is finished is decided as before, per photo: source digest, settings digest and output digests in
   `rows.ndjson`. An output without a row is made again, because its settings cannot be known.
3. `batch-settings.json` records the settings by name, so a refusal can say what differs. They are written only after
   they have been checked. A folder without the file is not refused; rule 2 covers it. A setting that only a later
   version records is not compared.
4. With different settings, `--resume` continues with the new ones and makes the affected photos again, as
   `catalogue:prepare` does. It does not keep photos of the old settings, because the report would then describe
   files it did not make.
5. For `catalogue:fix` the settings are the report's size, margin, tone and hero choices, not the report's digest. A
   report measured again after photos were added continues; photos whose targets moved are made again.
6. `--limit`, `--include-webp` and `--formats` do not count as settings: they change which photos are taken, not how
   one is made, so a preview of ten can be continued to all. `report.json` covers the photos of the latest run.
   Paths (`--mask-dir`, the SAM runtime, the folder of a custom profile) do not count either; each photo's own digest
   covers its mask and runtime. The photo folder is still bound to `--out`.
7. `--fresh` makes every photo again and deletes nothing.
8. A folder with files but no run record is refused before anything is written to it. The record is the first file a run writes, so those files are not
   from an interrupted run and could be somebody's originals.
9. The end summary counts already finished photos that still need review, also in `catalogue:prepare`.

10. A lock whose process number now belongs to a program that started after the lock was written is taken over. A
    heartbeat was rejected: it stops while the computer sleeps, and a second run could then start beside a live one.
11. In `marketplace:batch` two photos whose names differ only in letter case or extension (`Mug.png`, `mug.jpg`) get
    different output names. They shared one file on Mac and Windows disks, so one photo was lost.

## What does not change

Pixels, other file names, the report formats, exit codes, stdout of the two catalogue commands, and what is sent anywhere.

## Not covered

An update of GIMPshop that changes pixels without changing a recorded tool revision does not redo finished photos;
`--fresh` does. While a run is unfinished, `report.json` is still the one of the run before; the exit code says so.
