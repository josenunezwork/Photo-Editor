# General Image — Timely Steering

Read AGENTS.md and PLAN.md first. This record replaces the stale 2026-10-26 Codex series
(`aae7d198a`, `423c34997`, `9c2fa9d2b`, `712a3fa79`, `dfac82414`, `72c0fa28c`, `7cd7aeaaa`,
`cc509f148`). Those commits were read for intent only and reimplemented on the current controller,
which now contains image-variants batch revocation inside `steer()`; none was cherry-picked.

## Defects addressed

- `steer()` returned `started` from result phases without proof that `correct()` admitted the
  direction. An expired deadline or exhausted model-call budget therefore produced a false start.
- Queued/replacement directions on active or held tasks were accepted after the deadline but before
  the deadline timer callback ran.
- `correct()` had no model-call budget guard, so an exhausted task could start another worker status
  check with no possible model request.
- The refusal copy (`Direction cannot be queued at this boundary.`) stated no reason.
- Explicit Continue Assignment kept the earlier local refusal, masking later status and errors.

## Accepted behavior

- Result phases (`ready`, `partial`, `unsupported`, `needs-input`) still route through `correct()`.
  `steer()` reports `started` only when that synchronous admission advances `intentRevision`;
  otherwise it reports `refused`. `correct()` keeps its existing deadline expiry and now refuses at
  `modelCalls >= maxModelCalls` before arming criteria or advancing intent.
- Queue routes (running, held, or an active/held/pending image-variants batch) refuse — before any
  queue, coalesce, `pendingDirection`, `imageVariantsPending`, journal or `revokeImageVariants`
  side effect — when `now() >= deadline`, when an idle variants resume would hit the model-call
  limit, or when the variants batch identity (task or intent epoch) no longer matches the view.
  These refusals never abort the task signal, cancel the worker, release a hold, or clear an
  existing pending direction or in-flight revocation; expiry stays with the deadline timer or the
  next admission that checks the deadline.
- Active queueing at the model-call limit keeps its existing queued last-call semantics.
- Admitted variants steering is unchanged: queue/coalesce the newest direction, keep
  `imageVariantsPending`, send one revoke per control, and advance intent only on exact drain ack.
- The panel names the refusal factually from controller state: time limit reached, all model calls
  used, or a general changed-state refusal. The draft stays in the composer. Continue Assignment
  clears the local refusal after its preconditions and before dispatch, never after completion.
- ActionBar renders one held/normal direction button (held keeps `type="button"`, its guarded
  `onClick`, independent disabled rule and empty Resume; other states keep form submit ownership)
  and one shared Stop element in its two mutually exclusive positions. The panel replaces its full
  non-idle phase inventory with `phase !== 'idle'` and shares the current-acceptance predicate.

## Evidence status

Unit, panel, ActionBar and Agentic browser cases were written but not run this round (owner forbade
test, typecheck, lint, build and browser execution). No variants-revocation unit fixture exists yet;
the variants refusal ordering is established by source reading only.
