# ADR 0297 — Draft ADR: measure review drafts at full size before calling them ready

Status: draft (lane ps-m1-fullsize, 2026-12-17). Decided by the lane under the owner's delegation of product and
architecture choices; the integrator numbers it.

## Context

A run with review drafts (`ProjectMethodScope.reviewDrafts`) makes each photo at review size and leaves the
full-size checks to Keep (ADR 0106). A draft could therefore look ready and still be refused at Keep with
"The full-size result needs a check". The person learned that only after pressing Keep.

## Decision

After such a run finishes, the project page runs a full-size pass in the background
(`src/ui/projects/project-methods-lazy/projectMethodFullSizePass.ts`, started by
`src/ui/projects/catalogue-flow/useProjectFullSizePass.ts`).

- It walks the ready drafts in run order, one photo at a time, and materializes each with Keep's own function
  in one batch-pool worker. Where there is no worker it measures nothing: Keep falls back to the main thread
  because the person pressed Keep and is waiting, but the pass would freeze a page nobody asked to wait on, so
  those drafts are left to Keep (they read as not measured once the walk ends). It accepts a result only by
  Keep's own test: same candidate id, same plan digest, no deferred raster, native pixels present, and
  `validateMethodCandidate`.
- A passed draft is counted and its pixels dropped at once. The pass holds no full-size picture between photos
  and writes no pixels anywhere.
- A draft whose full-size checks fail is moved to "need you" through the same storage write a refused Keep makes
  (`recordMethodRasterFailure`, same reason text), under the same photo write lock and after the same
  "photo unchanged" check. Any answer but `updated` means another writer won and the pass counts nothing.
  A draft the pass moved to "need you" is not measured again when the walk restarts; one made again (a new
  payload digest, after a Review choice) is.
- An unavailable result, a thrown error, a refused lock or a changed photo counts nothing; the draft is tried
  again on the next start. Once the walk has ended, such a draft no longer reads as still working: the hook names
  it as not measured, and Keep All offers it, because Keep measures every photo for itself. It is never called
  ready or measured. (Before, it read as working forever and Keep All never offered it.)
- The pass waits while a look run is live, while Keep All is running, or while the page is hidden, and gives up a
  photo in flight as soon as one of those starts (its worker is ended, so its memory is free for Keep). That photo
  is not counted as failed; it is measured again once the machine is free. The page can also pause the pass for
  full-size work the pass cannot see, such as Review open for a hand Keep (`paused`).
- A run whose saved look changed since it ran (a rename aside) is not measured: Keep would refuse its drafts as
  made with an earlier look, so measuring them would spend the time and call them ready. The page says so
  (`lookChanged`), from the saved looks it already reads, with the same rule Keep applies.
- Only drafts that passed count as ready; the rest show as still working while the walk runs. Keep is unchanged:
  it still materializes and checks for itself, and keeping one photo by hand works at any time.

The pass and its ports load with `import()` into the first-use project-methods chunk. The hook the page imports
statically stays outside that folder. The command-line batch path does not import either file.

## Cost

Measuring is Keep's work done early, so a kept photo is materialized twice: once by the pass, once by Keep.
Handing the measured picture to Keep is left to a later change. Measured with the opt-in bench in
`projectMethodFullSizePass.test.ts` (`GIMPSHOP_FULLSIZE_BENCH=1`), which runs Keep's materialize on the main
thread (the pass itself uses a worker) on the lane's development machine: 50 drafts at 1536×1536 took 12.5 s,
about 250 ms a photo. That is a synthetic sample photo, so real photos with more work in the look will take
longer.

## What still may not happen

The pass never marks a draft ready without measuring it, never publishes, never changes what a draft is or what
Keep and Undo do, and never runs during a live look run or a Keep All.
