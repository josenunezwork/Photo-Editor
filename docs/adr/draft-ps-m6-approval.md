# ADR draft — One approval per group sends project photos to the image engine, first one before the rest

## Status

Proposed by the ps-m6-approval lane, 2026-12-17. The integrator numbers it. Guarded change: it decides when photos
may be sent to the image engine and how a group's sends stop. This lane adds the rule as pure logic
(`src/lib/automation/project/groupEngine/`); it sends nothing itself. The driver and the card that use it are
separate changes.

## Context

Ask can already send a set of project photos to the image engine after one "Send These Photos" for the whole set.
When the person has kept an engine-made fix on one photo and other photos of the same run still need them for the
same reason, the app may offer to try the same request on those photos. Sending a group needs a consent rule that is
narrower than a set-wide press: the person must see exactly which photos, who receives them, what is sent and the
most it can cost, and a bad request must not run through the whole group before anyone looks.

## Decision

1. **One approval per group per run.** The person approves one named group once. The approval is a value held in
   memory by the page that asked for it: it is never stored, never recorded as an event and never remembered as a
   choice. Closing the set, a reload or a new run starts with no approval. Nothing that runs without the person
   (a watched folder, a schedule, a remembered choice) can find or reuse one. It is made only by a direct call from
   the card's Approve button; it always says it was made by the person, and there is no way to say otherwise.
2. **What the approval is tied to.** A SHA-256 digest over: the project and run, the person's own request words,
   the member photos (each photo's id and its head identity when it was named; listing order does not matter), the
   recipients exactly as the prompt shows them, both "what is sent" choices (previews, whole photos), the spending
   limit and the connection's consent key. Before each send the caller compares the current facts with the approved
   ones. Any difference voids the approval and names the first one, in this order: run, words, members, recipients,
   what is sent, limit (lowered included), connection. One allowance: a member already sent under this approval may
   change its head (keeping its result moves it) without voiding the rest. A photo added later is a member change: it
   is never sent under an earlier approval.
3. **Refused before it is offered.** No approval is made for an empty group, more than 256 photos, a photo listed
   twice, no recipient, no positive whole-number limit, no consent key or no request words.
4. **The first before the rest.** One member is sent alone first. The person sees its result and must press to
   release the rest; nothing else is sent until they do. The first member is a fixed pick from the run id (the
   project record's spot-check order over the members sorted by id). It is not the first in line, not chosen by a
   model and makes no claim that the photo is typical or the hardest one.
5. **The rest two at a time, and the stop rule.** After release the rest go out in batches of two; the next batch
   starts only when both outcomes of the last one are in. The run stops, and sends nothing more, when two results in
   a row fail (outcomes are counted in the order they arrive), when the first one fails, when the person says a
   result is not right or stops the run, or when the approval no longer holds. With at most two in flight, no third
   send can start after a second failure in a row. Outcomes that arrive after a stop change nothing.
6. **What did not change.** No default changes: what leaves the device, the recipients, the spending limit, per-call
   holds and the existing consent prompt are the ones the engine set already uses. The limit shown as "the most it
   can cost" is that existing limit, not a new allowance.

## Consequences

- A group is slower than a plain engine set (batches of two, a pause after the first). That is the price of the
  stop rule being exact.
- "Ask again" after a stop is a new approval; nothing carries over.
- What still may not happen: a send without a current approval, a send of a photo that was not named in it, a send
  after the run stopped, or an approval stored anywhere.
