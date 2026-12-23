# ADR 2049 — Draft ADR eng-secondtry: a removal's second try goes to whichever call needs it first

Status: draft (lane eng-secondtry, 2026-12-22). Amends ADR 0249 and ADR 0251.

## Decision

A turn shown as "up to 2 tries" has one extra regional slot for a paid removal (`near-miss`, `paidTurnCalls.ts`). Until
now only the near-miss call on a small leftover could take it. The second draft on a wider zone (`sendSecondPaidDraft`)
may now take it too, when the first paid patch was refused by a check or lost its comparison. A turn sends one of the
two, never both.

- The flow marks the second draft's Source as it marks the near-miss call. Unmarked calls still never see the slot.
- The slot opens only when the turn's last call brought back a picture. A timeout, a provider block or refusal, or an
  empty reply opens nothing. The empty-reply retry still uses up the slot.
- Every try reserves its own hold first. The most a turn can hold is unchanged: the first hold plus at most $0.20.
- The picture must have come back for this removal. Another layer's call, or a call refused before it was sent, opens
  nothing.
- A reply billed above its hold, delivered or refused, stops the image service for the turn. No second try follows.
- The worker's own ledger is read before a second try, never before a first call. The second try is not sent when the
  read fails or takes over 10 seconds, when an earlier call of the task is still held or its bill is only an upper bound,
  or when less than the whole hold is left in the shared allowance. Stop during the read sends nothing and stays stopped.
- A second draft that would buy the first request again is not sent. The engine plans its own crop, so a request is new
  only when what the service is told to change is new (`secondDraftRepeat.ts`): the mask on the photo for OpenAI; for
  Nano Banana 2.1 the mask too, unless both marks are box-shaped and go in words; for Nano Banana 3 the removal's target,
  which a wider zone does not change, or the mask where the person marked the area.
- The device cannot foresee every engine fallback: for a small photo or a see-through patch, Nano Banana 3 also describes a
  box in words. So the engine has the last word (`postedImageRequests.ts`). It keeps a SHA-256 of what decides the picture
  in each request posted in a run, clears the memory on a new turn (`advanceIntent`), drops it with the task, and refuses
  an automatic second try that matches any request already posted in that run, as not sent. Ordinary calls and automatic
  retries never clear anything; a person's own repeat is always sent. The hold is released and the first outcome stands.
  The hash leaves out OpenAI's `stream` and `partial_images`: they only say how the reply arrives. Gemini's body is hashed
  whole.
- The device names the person's run (`run=<id>`) and asks for repeat refusal on every automatic second try only
  (`repeats=refused`), both on the `application/json` entry in Accept, which an older engine ignores and which never asks
  for a stream. An older client that omits `run` shares one unnamed run per turn and stays as strict as before.
- After an engine restart, in-memory posted-request hashes are not remembered, so a new task on the restarted engine is
  not refused as a repeat; the on-disk spending ledger still enforces the assignment spending limit.
- Every automatic second draft is marked at one place, whichever slot is free, so it always gets the ledger read and the
  repeat check. The spend ledger picks its slot: the near-miss slot when the turn was planned with one, otherwise an
  ordinary slot. In a turn with an approved graphic the graphic's own retry slot therefore stays free for the graphic.
- A turn shown as one call has no slot and sends one call.
- The call is the same kind of request to the same recipient: a crop of the task photo and its mask. The zone's halo is
  32 px instead of 16 and is still cut by the person's marked area, people and protected parts.

## Why

The screens showed the second try, but it was never used in 16 live requests: the near-miss case did not occur, and the
two patches that were refused could not reach the slot (`docs/engine-loop/g-nearmisslive.md`).

## Trade-off

A turn whose first patch fails usually costs about $0.04 more and takes longer, and the second patch can lose too. How
often it wins live has not been measured. On Nano Banana 3, the default, a
removal the engine outlined itself never gets the second draft, because its request would be the same; the slot there
still serves the near-miss call. If it rarely does, remove the slot so the control shows one try.
