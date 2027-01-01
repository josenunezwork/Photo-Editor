# Draft ADR smallfinish: a run that nobody answers finishes its small photos, and lists them apart

Status: draft (2026-12-31). Adds to ADR 2058. The Look file, the project screens and the catalogue release are unchanged.

## What was wrong

`method run` holds a photo whose product needs more enlargement than the Look allows, and asks once for the whole run what to do.
In a run without a person nobody answers. The photo stays held, although nothing else is wrong with it.

## Decision

1. **Without an answer, `method run` finishes such a photo.** It is enlarged up to 1.5 times, the most any Look may allow. What is
   still too small stands smaller in a frame of the size asked for. A Look that was set below the usual 1.25 keeps its own limit.
2. **It is never a pass.** Its verdict is `look`, its picture lies under `needs-check/`, and it does not count as `written`, so no
   package holds it. Its reason is `stands-smaller` ("Finished, but it stands smaller: the product fills 52% of the frame, the
   others 85%.") or `enlarged`, when 1.5 times was enough.
3. **The report lists them apart**, with their count, in `receipt.json`, `exceptions.json`, `needs-check.html`, `run-v1` and the last
   line of the run.
4. **A person takes or refuses each** in the review that held photos already have (`--review-pack`, `--answers`).
5. **Every other hold stays.** Only a photo held for size alone is tried. The first check that refuses the fitted picture holds the
   photo, and no other size is tried to get past it. That is stricter than a person's `finish`.

## When nothing changes

- With any `--small-photos` answer. `ask` is the old way.
- With `--baseline`, `--allow-smaller` or `--catalogue-release`, which have rules of their own for size.
- In a folder that was begun before this. The same command goes on as it began; `--fresh` begins anew.
- In the app.

## Trade-offs

- The command still ends with 2 when all it has left is such photos, because a person has to look.
- `--small-photos finish` uses the Look's own limit, so its pictures are not the ones that were looked at here.
- A product that would fill under a tenth of its span is still held.
