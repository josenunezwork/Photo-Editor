# Draft ADR — the Mac app gives project work one memory budget from the Mac's real RAM

- Status: draft (decided by lane limits-mem under the owner's rule of 2026-12-23 that web limits do not limit the Mac app)
- Changes: the 1.5 GiB pool ceiling and the 384 MiB queue in `projectMethodBatchPool.ts`, in the Mac app only

## Context

A Look run was held by two browser numbers: 1.5 GiB for photos in a worker and 384 MiB for results that wait to be
stored. Either one alone keeps 12 MP photos at one at a time, on any Mac. The 1.5 GiB was half of 3 GiB, the largest total
the test of 2026-12-10 tried, not a limit it found.

Measured on 2026-12-23 in a separate Electron 45.7 window (64 GB Mac, hidden, own data folder): workers and page together
hold about 14.5 GiB of array buffers. At 14 GiB the workers still had theirs, but the page's next 256 MiB failed. Nothing
crashed; the allocation throws.

## Decision

1. In the Mac app, working photos and waiting results share one budget: an eighth of the Mac's RAM, at most 6 GiB. With the
   estimates as they were, 12 MP photos then run 2 at once with 16 GB, 4 with 32 GB and 6 with 48 GB or more.
2. A browser, a Mac under 16 GB, and the app before it knows its RAM keep the old numbers exactly.
3. More photos start only while the window can still hold what they may need. The run asks the allocator, because no page
   API reports what workers hold.
4. A failed allocation does not always surface: a worker can answer with a hold or a plainer outline. So a photo made
   beside others is made again alone when it failed, or when the window was short of space while it was made.
5. Review's prepared photos, Keep All and the full-size check keep their own limits. Review works beside a run, and the
   others need their own measurements.

## Evidence

Twelve synthetic 4032x3024 photos with a 2000x2000 Look, through the product's own run, workers and database in Electron:

| Stand-in RAM | At once | Run |
|---|---|---|
| none (browser), 8 GB | 1 | 11.7 s, 11.6 s (main: 11.3 to 13.3 s) |
| 16 GB | 2 | 6.5 s |
| 32 GB | 4 | 3.2 to 4.3 s in 11 runs |

Every stored result was the same in all runs, also with 9 to 13.75 GiB taken by the page. When the page took all but
60 MiB six times during the run, the same code without rule 4 lost 9 of 12 photos. With it all 12 came out the same,
in 6.6 s.

## Consequences

- Six at once was checked by its arithmetic only, not in Electron, and no run used a real 8 or 16 GB Mac.
- The look for a shortage runs ten times a second and takes under 1 ms. A shortage that begins and ends between two looks
  can still go unseen.
