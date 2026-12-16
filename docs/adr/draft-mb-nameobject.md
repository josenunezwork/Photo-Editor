# Paid removal requests always name the object

- Status: proposed
- Date: 2026-12-16
- Lane: mb-nameobject

## Context

A review of 219 saved paid removal calls, from the pictures, found 210 requests that named the object and 9 that did
not. Four of the nine failed outright (three replies came back unchanged, one took a neighbour instead); no named
request came back unchanged. Two causes: a name that made the brief longer than 100 characters was replaced by "the
marked object", and a target with no text find was described with the reviewer's complaint. When the mask picture was
left out, the request also called the object "the single defect".

## Decision

- The request is plain instructions: remove the object by name, what to fill the space with, what to keep. It follows
  Google's image guide (name the object and its place, say what replaces it, say nothing else changes).
- A long name is shortened at a natural break and never replaced. With no text find, the person's own words name the
  object, then the part's label. A reviewer's note is never sent.
- Without a known surface the request says "the surface already visible around it".
- Catalogue clean plates keep their own task-class wording, byte for byte.
- A reply that hands the object back counts as a failed removal, not as a draft for the reviewer. It opens no paid call
  of its own: the host's answer and the one-retry limit decide, as for any lost draft.

## Consequences

- What is sent, to whom, consent and holds do not change; only the words do.
- An unchanged reply could reach the reviewer before. Now it can use the second draft that was already allowed.
- `nameObjectReplay.ts` rebuilds saved requests without a call; `nameObjectCompare.ts` runs the live comparison, stops
  at $3 and sends nothing without `--pay`.
- The witness route's brief (`regionalRemovalBrief`) still says "the mark" or "the removed object" for a target with no
  text find and no label. No saved call took that path.
