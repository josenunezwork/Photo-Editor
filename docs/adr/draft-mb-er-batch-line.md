# Draft ADR mb-er-batch-line: a photo's line says the reason, the place and the one next step

Date: 2026-12-23

Status: Draft. Decided in lane mb-er-batch-line, under the owner's delegated decisions. Extends ADR 2029 and ADR 2045.

## Context

`run-v1` gives each photo a verdict and a code. A review page, a second pass or an agent also needs to know where on the photo
the reason applies, how the result lines up with the original, what the tool changed on purpose, and what to do next. Advice
was spread over five files with their own words, and nothing stopped a list of "send these again" from holding a photo that
may already be paid for.

## Decision

- Optional fields only. A photo can say `size`, `at` (a code with a box, a number, or both), `cleared`, `from` and `question`,
  and an output can say how the original is `placed` in it. A run can say `leftOut` and `answers`. A record from before still
  reads, and an older reader still accepts a new one.
- Boxes are in the pixels of the upright original. A box outside a photo whose `size` is known is refused.
- `placed` is on the output, not on the photo: one photo can have several pictures, each placed differently.
- `leftOut` never changes the exit code. A photo that could not be read is a `failed` line, not left out.
- `question` is an object with a name, so that it can gain fields. The name is the run answer that settles it for every photo.
- `remedies.ts` gives every reason code one next step and one kind: `free`, `person`, `sends` or `set-up`. The type refuses a
  code without one.
- A photo whose charge is not known, by its code, a note, a step or `unsureUsdMicros`, has one next step: find out. `nextStep`
  applies this before the code's own step, so nothing that reads it can offer to run or send that photo again.
- Two codes are new, for a command that sends photos with nobody at the screen: `needs-an-answer` and `engine-paused`. In the
  app both are a turn that is still open and have no verdict.

- The reason that decided comes first, everywhere: in the record, `manifest.json`, `triage.json` and the contact sheet. What
  only says that light or color was left alone never decides (the rule `catalogue:fix` already had for its exit code), so it
  comes last, is no note, and stays readable in `detail`. On 32 drawn photos 6 of 9 `look` lines had named it first.
- A logo that sits on the product or on a busy backdrop is `logo-not-removed`. It was called `backdrop-not-plain`, whose
  sentence and next step are about another problem. No code changed its meaning; one tool word moved to the code that fits.
- `npm run run:read` shows the place and the next step under each photo.

## Consequences

- `decision`, `continues` and the other reserved names stay reserved.
- `leftOut`, `answers`, `from` and `question` are in the format and no command fills them yet.
