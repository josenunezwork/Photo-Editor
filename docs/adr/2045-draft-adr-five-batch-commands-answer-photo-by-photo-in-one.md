# ADR 2045 — Draft ADR — Five batch commands answer photo by photo in one form, and keep every picture they replace

Date: 2026-12-22

Status: Draft

Decided by: lane f0-run-tools, on the foundations plan (Stage 0, lane 9) and an independent data-safety review.

## Context

Each batch command has its own report, words and exit codes. `run-v1` (docs/run-contract.md) fixed one form, and nothing
wrote it. While wiring it, we found that running a command again with other settings overwrote earlier pictures, and in
one case deleted them.

## Decision

- `catalogue:one-shape`, `catalogue:consistency`, `catalogue:fix --report`, `marketplace:batch` and `method run` also write
  `<out>/run-v1/`. Their own reports, pictures and exit codes stay as they were. If the record cannot be written, that is
  said on standard error and the command's own result stands.
- `--exit-codes run-v1` is a choice for each call. A finished record decides the code only when the command itself ends
  with 0 or 2; a crash after the record is a run that did not finish.
- When a command says that it broke on a photo, the answer is `failed`, whatever the error text says.
- A picture is never overwritten or deleted by a later run. The new bytes are written first, then a copy of the old ones
  goes to `.replaced-outputs/`, and only then does the new file take the place. A link anywhere on the way is refused. The
  photo a replaced picture belongs to is taken from the journal, by name and content, because a name can pass to another
  photo. Contact sheets, previews and other report files are still written over.
- `npm run run:read -- <out>` shows a run and the photos that need a person.

## Not done: named follow-up `run-tools-2`

`studio:crops`, `catalogue:tone`, `catalogue:release` and `automation:run` do not write `run-v1` yet. Nothing in them
changed. What the next lane needs to know:

- `studio:crops` seals its folders, so its inventory must ignore `run-v1`, and any edit there invalidates prepared jobs.
- `catalogue:tone` takes only a new folder and has no lock.
- `catalogue:release` can end with code 1 and a report: that record must end as stopped. Released rows marked for a
  person's review are `look`. With `--recursive` it needs one record at the root of the tree.
- `automation:run` needs an empty folder and never throws, so it must report its own end.

## Two more follow-ups, found by the final review

- `run-tools-3`, already on main before this change: in `method run`, a photo that hit a full disk becomes `needs-check`
  with no files, and running the same command again never makes it again; only `--fresh` does. Storage errors should be
  retryable: `retryMethodHold` and the catch in `publishPhoto`, both in `scripts/catalogue/methodRun.ts`.
- `run-tools-4`: when a run is killed just after `withdrawPictures` moved a picture from `images/` to `held/`, the next run
  leaves the file in `held/`, but no `replaced` list names it. The picture is safe; only the record misses it.

## Changing the default exit codes later

The shared codes become the default only when all nine commands have them, the owner's own tool passes
`--exit-codes run-v1` or reads `run.json`, and one release has said so in its notes. A command's old codes then stay
available as `--exit-codes own` for one more release.

## Consequences

- Each photo is read once more before the run, to record what the run set out to do.
- An output folder grows when settings change. Only the person deletes `.replaced-outputs`.
- `marketplaceBatch/pipeline.ts` is part of the separation cache's identity, so cached cutouts of `catalogue:prepare` are
  made once more. The Look digest is unchanged.
