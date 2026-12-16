# ADR draft: A newer model or one model's price change no longer stops the engine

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
price for that day. A price with no announced end has no end date here, as for OpenAI.

| Model | Price per million tokens (input / output) | Holds |
| --- | --- | --- |
| `gemini-4-carbon` | $4 / $20 | until 2027-01-12 |
| `gemini-4-carbon` | $4 / $20, cache writes $5 | from 2027-01-12 |
| `gemini-3.8-flash` | $0.75 / $3.75 | through 2026-12-31 |
| `gemini-3.8-flash` | $1.50 / $7.50 | from 2027-01-01 |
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

A price that rises without an announced date is no longer caught by an expiry. The notice of a newer model and the
price review at each model change are what prompt a new reading. Opting out of cache writes would bring Carbon's ceiling
back to $0.42; that changes the request and was left for later.
