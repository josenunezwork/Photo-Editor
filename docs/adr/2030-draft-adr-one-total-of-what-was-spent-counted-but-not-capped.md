# ADR 2030 — Draft ADR: one total of what was spent, counted but not capped

Date: 2026-12-22

Status: Draft

## Context

The image engine keeps one careful spending record, and its $5 daily cap covers only what is in it. Writing a Look,
writing a capability, the catalogue's clean plates and paid outlines, and the evaluation tools each kept a record of
their own, or lost it when they exited. Nobody could say what was spent today.

## Decision

- Every one of those calls also adds a line to one shared file, `uncapped-spend.jsonl`, beside the engine's record: its
  hold before the call, its charge after. The lines are marked as counted, not capped.
- It is a second file on purpose. The engine locks its own record while it runs, and anything in that record uses up the
  daily cap. No cap reads the new file.
- A line holds amounts, tool, model, hashed run and call ids, and time. It never holds a key, a prompt, a folder or a
  photo name.
- Recording cannot stop or repeat a call. If it fails, stderr says so, the line goes to a fallback file, and the total
  reports it.
- `npm run spend:total` prints the total per day, tool and run, and also opens the older per-tool files.
- `wouldExceedCombinedDailyLimit` works out whether one limit over every tool would refuse a call. The answer is written
  on each hold and nothing acts on it. Enforcing it is the owner's decision.

Decided by the lane under the owner's approved Stage 0 plan.

## Consequences

No price, cap, prompt, default or consent changes. An engine on another port keeps its own record and its own daily cap;
the command adds those it finds under the current checkout. Test and stand-in engines add nothing, because the shared
file must be named for an engine that has no record on disk.
