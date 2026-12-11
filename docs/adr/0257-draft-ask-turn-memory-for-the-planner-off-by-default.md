# ADR 0257 — Draft: Ask turn memory for the planner (off by default)

Status: draft, needs the owner's decision before the default changes.

## Context

The planner never hears what happened earlier on the same photo: both planner request sites send `journal: []`.
A person who discards a draft and asks again gets the same plan.

## Decision (as landed)

`src/automationRuntime/generalImage/askTurnMemory.ts` keeps, in memory only, up to 8 turns per document for up to
20 documents (least recently used dropped): the goal as that turn's planner received it and one outcome word
(kept, discarded, stopped, failed; undone is reserved). With the controller option `askTurnMemory` set, planner-role
requests carry one `review` journal entry per earlier turn on the same document. The critic never gets it.
A turn is
remembered only when its planner turn is proven to have reached the provider: the call returned, or it failed with a
model receipt. This is an allowlist. Every other ending (worker status down, an admission, consent or route refusal,
the worker or client refusing the request before sending it, a transport error, a stop) is never remembered and its
text never leaves the device later. A turn the provider answered but that failed without a receipt is forgotten; that
loses context but never sends text again.

The option is OFF by default. Turning it on sends earlier text the person typed to the planner provider again, so
the default is the owner's call.

## Measured result

Offline only: with the option off, or on with nothing remembered, both request sites are byte-identical to main
(pinned digests in `generalImageProgramTask.turnMemory.test.ts`). The effect on plan quality is not measured: no
planner replay with memory exists yet, and this change made no live or paid call. Before a default-on decision,
run a planner replay of "discarded draft, ask again" cases with and without memory on the default planner.

## Open

- Undo of a Keep happens in the host; it is not recorded as `undone` yet.
- Which surfaces set the option (Ask screen, CLI live task) is not decided.
