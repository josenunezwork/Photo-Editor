# ADR draft — The person chooses which photos a look covers, and the record remembers it

## Status

Proposed by the ps-m3-scope lane, 2026-12-17. The integrator numbers it. Guarded change: it writes rows to the
project record (ADR 0294, draft-ps-m1-recorder) and decides which photos a look run takes. Amends ADR 0294's
`left-alone-decided` event in two places, listed below.

## Context

The record's contract shaped `left-alone-decided` for a group of photos the app would name and the person would
confirm. Sorting photos into groups did not pass its bar for busy backgrounds, so no group is named in this wave.
Instead the person picks photos in the grid and leaves them out of the look. That choice must keep those photos out
of the run, out of every "new photos" or "waiting" count for that look, and out of every later run of it, until the
person brings them back. It must survive a reload and a restart.

## Decision

1. **One event per photo.** A choice writes one `left-alone-decided` row per photo: `actor: 'person'`, `refId` the
   photo, `jobId: null`, the look's id, `count` the number of photos in that one choice (held at the decoder's limit
   of 5,000), and the decision.
2. **A way back.** `decision` gains `'use-the-look'`, written by Use the Look on These Too. For each photo and look
   the newest row (highest `seq`) decides; `'leave'` means left alone. `'suggest-a-look'` is kept for the app-named
   groups of a later wave and changes nothing here. Two tabs writing opposite choices: the later row wins.
3. **`refId` may be set.** The decoder said `refId: null` for this event. It now accepts either: a person's choice
   names its photo, and a later app-named group may still write a project-level row. A row with no photo answers for
   no photo.
4. **Nothing stored changes meaning.** No writer of `left-alone-decided` had landed, so no stored row exists with the
   old shape. Other readers refuse an unknown decision as before.
5. **Where it applies.** The Looks dialog's waiting photos (`useProjectMethodCoverage`) and the project strip's and
   hub cards' new-photo offer (`useProjectWaiting`) drop each look's left-alone photos, the same way they already drop
   photos the person fixed. The suggested look's button counts and runs only the photos not left alone, and starts no
   run (and saves nothing) when every photo is left alone.
6. **Only a photo with no result.** A photo with a draft, a ready or kept result, a check waiting, or a fix cannot be
   left alone (`none → left-alone` is the only legal move into that state).
7. **Before a look exists.** The choice is held on the page (and in the tab's session storage, so a reload keeps it)
   and written under the look's id when the look is first used, once, from the strip or from Looks > Apply.
8. **A record write never blocks.** A refused write still holds for the visit; a failed or partial read shows the
   photo as waiting, which is safe because a run only makes drafts.
9. **Still the person's photos.** Exports include left-alone photos as they are. Nothing is deleted or hidden.
   Removing the project permanently removes these rows with the rest of its record.
10. **One set for every count.** The page counts a photo as left alone only while it is still in the project and still
   has no result; the band, the line, the filter, Details and Looks > Apply read that one set. Looks > Apply leaves
   those photos out of its whole-project, new and waiting scopes and says how many before it runs.

## Not decided here

No `photoLatest`, `look-scope-set` or `photoFeatures` rows are written; the events are the truth until a lane needs
an index. No photo is sorted, scored or grouped by the app.
