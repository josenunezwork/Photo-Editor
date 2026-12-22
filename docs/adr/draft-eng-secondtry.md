# Draft ADR eng-secondtry: a removal's second try goes to whichever call needs it first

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
  The worker's own ledger is read first, so a bill that arrives late counts too, and a failed read sends nothing.
- A second draft that would repeat the first request (same prompt, crop and mask, because the marked area or a protected
  part leaves no room for a wider zone) is not sent.
- A turn shown as one call has no slot and sends one call.
- The call is the same kind of request to the same recipient: a crop of the task photo and its mask. The zone's halo is
  32 px instead of 16 and is still cut by the person's marked area, people and protected parts.

## Why

The screens showed the second try, but it was never used in 16 live requests: the near-miss case did not occur, and the
two patches that were refused could not reach the slot (`docs/engine-loop/g-nearmisslive.md`).

## Trade-off

A turn whose first patch fails usually costs about $0.04 more and takes longer, and the second patch can lose too. How
often it wins live has not been measured. If it rarely does, remove the slot so the control shows one try.
