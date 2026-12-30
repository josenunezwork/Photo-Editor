# ADR 2211 — A person sees Ask work while it works

Status: accepted (lane askshow, 29 December 2026). Behind the Mac app's program switch, off by default.

- **One stream of events** (`src/lib/automation/askLive/askLiveEvents.ts`) for a small program, a job in steps and a batch.
  Whoever works sends an event when the thing has happened, never before and never by a clock: no percent, no typing effect.
- **The photo is the stage.** A layer lights up only when the program names it and exactly one shown layer has that name.
  What the program is going to do is read out of its text (`programSteps.ts`) and called a plan; it is never ticked off,
  because a program may leave a branch out. Nothing in the words that are sent to the model changed.
- **The Mac app hands an answer on in pieces** (`ai.wrote`), only for an `ai.run` that asks for `pieces`, only to the app's own
  page, and only while that run lives. Claude's command is started with `--include-partial-messages` for it. The whole answer
  still comes at the end, and only that one is ever run or kept. Codex and Antigravity give nothing before the end.
- **Stop, and a run that fails, give back what was there**: the last result, its layers and the person's answer.

What still may not happen: a piece is never run, stored or logged, and no new caller may ask a model.
