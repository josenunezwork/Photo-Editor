# ADR 0301 — Draft ADR: Keep Own Size and Smaller Result from the project page

Status: draft (lane ps-m4-choices). Decided by the lane under the program brief; the integrator numbers it.

## Decision

The project page's "need you" row can make drafts for its "Too small" group with Keep Own Size and Smaller
Result, with Review closed. It calls Review's own entry, `resolveNeedCheckGroupInReview`, unchanged, with the shared
jobs database, the page's source reader (a person's press, so a file permission prompt is allowed) and the browser
subject evidence. No Review file changes.

- `src/ui/projects/remember/catalogueResolveGroup.ts`: `pageChoiceOrdinals` (which rows a button counts and sends)
  and `resolveGroupOnPage` (runs the entry; never throws). Its default ports load on the press, so the module that
  shows the buttons stays light.
- `src/ui/projects/remember/recordChoice.ts`: `recordPersonChoices`, the one place a person's choice is written to
  the project record as `choice-made` with actor `person`. The record module is imported on use, never statically.
  A refused or failed write is counted out and swallowed.
- `src/ui/projects/remember/NeedYouChoices.tsx` and `needYouChoicesCopy.ts`: the two buttons, props only.

## What may now happen

- A press on the page makes drafts on this device for the photos the entry accepts. Nothing is kept; History and
  the project are untouched. The photos that got a draft leave "need you".
- A `choice-made` event is written for each photo that got a draft, and only those.

## What still may not

- No button for leaving text out, or for any reason but "Too small". No call off the device. No write to the run
  database except through the entry. No record write for a photo that got no draft, or under any actor but `person`.

## Rules

- `pageChoiceOrdinals` is never wider than Review's own buttons for the same rows: Keep Own Size needs the row to
  say `keepSizeEligible: true` (Review would otherwise decide from the look's size profile), and Smaller Result
  needs the look and the row's source size to give a smaller frame. Without the look it offers nothing.
- `resolveGroupOnPage` reports as promoted only requested photos that had no result before the press and hold one
  after, so a photo that already held a result is never counted or recorded.
