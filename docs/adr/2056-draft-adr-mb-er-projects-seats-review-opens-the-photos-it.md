# ADR 2056 — Draft ADR mb-er-projects-seats: Review opens the photos it names, and Quick Look shows the result

Status: draft (lane mb-er-projects-seats, 2026-12-23), decided by the engine round's manager under the owner's delegation.
Replaces what commit 160c8562ab (2026-12-17) made the project page's Review do. No earlier record covers it.

## Context

On the project page, "12 need you … Review" moved focus to the first button of the "Needs you" lines, which was
usually on screen already, so the press looked like it did nothing. When the line named an older run it still went to
the newest run's button. Quick Look on a Ready photo showed the untouched original with no label, and B did nothing.

## Decision

- **Five named openings** (`src/ui/projects/page-frame/pageSeats.tsx`) are the way to open something on a project
  page: `openReviewDesk`, `openRunFolder`, `openSetResults`, `askAbout`, `runLookOn`. The page and Ask use them. What
  stands behind one can change without its callers. Each returns whether something opened. `openSetResults` has nothing
  behind it yet and opens nothing, like any seat of a project that is not on screen.
- **Review opens Full Review on the photos of the run it names.** Closing it returns to the button pressed.
- **While that run is still going**, Full Review shows progress and no photos, so the page opens its first "Needs you"
  line instead and shows those photos there.
- **Quick Look shows the unkept result the photo's tile shows**, marked "After · not kept yet". The small draft comes
  first and the same result at full size follows; Actual Size waits for the full size, and
  stepping to the next photo at Actual Size comes back to the same place. B shows the stored photo. When
  the draft cannot be read, the stored photo shows as before. Nothing is written.
- The page's own full-size measuring waits while Quick Look prepares a photo at full size, as it does for the walk.
- **The check strip is removed.** No page had mounted it since 160c8562ab. Its keys (O, L, A, U) worked nowhere, so the
  shortcut sheet no longer lists "Checking photos". The "Needs you" lines carry the same choices.

## Known gaps

- `catalogueCheckKeys.ts` and `useCatalogueCheckDraft.ts` stay, unused: `vite.config.ts` pins them to a chunk by path and
  the pin has to go in the same change. `src/index.css` still holds the strip's `.cq-check-*` rules.
- `docs/manual/shortcuts-and-command-palette.md` still lists "Checking photos", and `docs/manual/project-hub.md` does not
  say what Quick Look shows for a Ready photo.
- `useCatalogueCheckQueue` keeps `decide`, `decideGroup` and `pointCutout`, which only the strip called.
