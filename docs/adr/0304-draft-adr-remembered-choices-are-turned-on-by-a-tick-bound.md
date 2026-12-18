# ADR 0304 — Draft ADR: remembered choices are turned on by a tick, bound at run start, and used only for drafts

Status: draft (lane ps-m4-remember, 2026-12-17). Decided by the lane under the owner's delegation of product and
architecture choices; the integrator numbers it.

## Context

The project record already stores remembered choices (`record/rememberedFix.ts`) and write-once run bindings
(`RunBindingV1` in `record/recordStores.ts`), but nothing turned a choice on, wrote a binding, or used one. A person
who answers "Too small" with Keep Own Size or Smaller Result on every run had to answer it again on the next run.

## Decision

Three pieces, each with one job:

- `src/lib/automation/project/record/applyRememberedFixes.ts` holds the rules, pure, every read and write through
  ports. It imports only `record/` and `context/` modules, so it stays in the `project-record` chunk.
- `src/ui/projects/remember/rememberRuntime.ts` gives the real ports (the jobs database, the record, Review's own
  group entry, the saved group decisions and the Fix ledger).
- `src/ui/projects/useRememberedChoices.ts` is the page hook. It has no static import of `record/` or `remember/`
  values; it reaches both with `import()`.

Rules:

- **Turning on.** Only a person's tick turns a choice on; the function has no actor argument and every write is
  the person's. Only Keep Own Size and Smaller Result can be on, and only for a reason the never-adjust table
  allows (today: "Too small", `source-enlargement-required`). Leaving text out, Use Originals, Leave Out,
  check-first, settings and photo-scoped choices are never remembered here. A forgotten choice keeps its id; the
  next one of the same kind takes a new id.
- **Binding.** A run is bound once, when a person starts it, to the choices that are on for its look at that
  moment. Only a run that stays on the device is bound here (`startedBy: 'person'`, `leavesDevice: false`,
  `spendCeilingMicros: 0`), because those are the only limits this code can state truthfully. Every other run,
  including a watched folder or a schedule, has no binding and uses no remembered choice. A binding is never
  overwritten; when one exists, it rules. `confirmedThisRun` is always false.
- **Using.** After a run succeeds, for each bound choice that is still on now and still allowed by the table
  (checked again at use, never trusted from the binding): photos of the run that need the person for exactly that
  one reason, minus every photo with a kept result in any run, minus photos the person already decided, minus
  photos already marked for this run. Each photo is marked in the record (`choice-made`, actor `remembered`)
  before its draft is made through Review's own entry; a photo whose mark cannot be written stays needing the
  person. Photos are read without a permission prompt. Nothing is kept. Use Originals and Leave Out are never
  done by the app. Running it twice writes nothing the second time; a photo another tab promoted first is counted
  as skipped and never retried in a loop.

## Consequences

- The person's own answer comes back as a draft with a caption; Keep is still theirs.
- A run nobody started gets no remembered choice until a later change can bind it with true limits.
- The applier runs while the project page is open. Running it from the jobs coordinator, so it also works with
  the page closed, is left to a later change.
- The ledger (offers, ask-again lines, which results carry a choice) is a port with an empty default until the
  ledger module is mounted.
