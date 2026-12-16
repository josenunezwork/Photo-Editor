# ADR 0281 — A newer model or one model's price change no longer stops the engine

## Status

Proposed. Decided by the lane under the owner's delegation, 2026-12-16. Amends
[0156](0156-every-provider-call-on-the-latest-model.md); its defaults and its rule that an unpriced model is never
called stand.

## Context

Two checks stopped people who bring their own key, with nothing wrong on their side.

- **A newer model in the provider's list.** The Gemini planner, the Gemini image service, the OpenAI planner and the
  OpenAI method and capability authors all refused to run. This happened on 2026-12-08: Nano Banana 3 was listed and
  every default Gemini image call was refused until the default moved. The check was there so that a model without a
  reviewed price was never billed, and so that a stale default was noticed.
- **One date for all Gemini planner prices.** Every Gemini planner and critic turn would have been refused from
  2027-01-01, because 3.8 Flash doubles that day. Carbon, the default, does not change then.

## Decision

**The reviewed model keeps running while the provider lists it.** A newer one is named to the person on the engine's
ready line and is never called. If the reviewed model is gone and a newer one is listed, the engine refuses. The
recipient never changes. An OpenAI key whose list ends at an older priced Sol runs that one, as before.

**Each Gemini model has its own price periods.** A configuration is refused only when it names a model with no reviewed
price for that day. A price with no announced end is trusted until a review date, 2027-04-01, so a rise Google does not
announce in advance is not missed for long. In the last 21 days the worker warns at start that prices need a check; from
the date it does not call that model until the prices have been read again. OpenAI and image prices have no such date.

**A reply from another model is the last call to that model.** Google sends a retired name to its successor, and only the
named model has a price here. The first reply that names another model keeps its whole hold, as before, and the engine
then sends nothing more to that model until the worker restarts. The person reads why. This covers the Gemini planner,
critic, sample choice and image calls. A redirected image is never shown, and no other provider takes its place.

| Model | Price per million tokens (input / output) | Holds |
| --- | --- | --- |
| `gemini-4-carbon` | $4 / $20 | through 2027-01-11 |
| `gemini-4-carbon` | $4 / $20, cache writes $5 | from 2027-01-12, check before 2027-04-01 |
| `gemini-3.8-flash` | $0.75 / $3.75 | through 2026-12-31 |
| `gemini-3.8-flash` | $1.50 / $7.50 | from 2027-01-01, check before 2027-04-01 |
| `gemini-4-argon` | $4 / $20 | through 2026-12-14; shut down 2026-12-15 |

**The ceiling is the highest announced price, from today.** The worker pins its policy, ceilings included, until it
restarts. A ceiling that followed the calendar would stop a running worker on the day, and would hold too little for a
call in flight at midnight. Finished calls settle at the price in force. Gemini does not report cache writes, so from
2027-01-12 all input settles at the write rate.

| Ceiling per call | Before | After |
| --- | --- | --- |
| Carbon, every route | $0.420 | $0.484 |
| 3.8 Flash | $0.079 | $0.158 |
| Argon | $0.420 | $0.420, refused from 2026-12-15 |

OpenAI and image ceilings do not change.

## What may still not happen

No unpriced or expired model is called. No hold, limit or consent is lower than before. Nothing switches to another
model or provider on its own.

## Evidence (read 2026-12-16, no keys, no generation)

- https://aistudio.google.com/docs/pricing: the Carbon and Flash rows above. Argon is no longer listed.
- https://aistudio.google.com/docs/caching: cache writes on all Gemini 4 models cost 1.25 times the input rate from
  2027-01-12. Eligible input is written unless a request opts out. Gemini 3 and earlier do not change.
- https://aistudio.google.com/docs/deprecations: Argon shut down on 2026-12-15 and its requests go to Carbon.

## Consequences

**A Gemini batch paused before this update cannot be resumed after it.** The ceiling is part of the batch's saved
settings, and the new one differs. Finished photos stay; the rest need a new batch.

Letting such a batch go on is possible but not small, because its saved settings are also bound into its receipts. The
proposal: when provider, models and limits match and only ceilings rose, show the new ceiling and ask. On a yes, add a
record of the change to the batch, use the new ceiling for photos not yet sent, and leave earlier receipts as they are.
The person's own limit does not move, and the batch stops when what is left of it cannot cover one call.

Opting out of cache writes would bring Carbon's ceiling
back to $0.42; that changes the request and was left for later.
