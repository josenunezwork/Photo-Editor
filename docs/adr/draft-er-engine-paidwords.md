# In a follow-up chain, only the person's newest words may ask for a paid picture

- Status: accepted (decided by the engine round, 2026-12-23)

## Context

A follow-up after Keep sends the engine a goal that carries the earlier goal inside it, so a third request holds two
"Follow-up:" lines. The check that lets a request use the paid image model, and the one that allows a whole-photo call,
read the first of those lines. From the second follow-up on, older words could open a paid picture the newest request
never asked for, and a newest request that did ask was refused.

## Decision

One reader, `newestPersonWords` in `src/lib/automation/generalImage/followupGoal.ts`, sits beside the only builder of
these goals. Every check that opens a paid picture from the goal's words uses it. In a chain, a later
correction, queued direction or line typed with Continue replaces the goal's words, and stays the newest request through
Stop, Continue, an answer, a repair and "try again" (`newestRequest.ts`).

The follow-up session records what the person last typed before handing it to the task. When that differs from the words
the task holds, something was lost on the way, and nothing is bought.

- What may now happen: a newest follow-up that asks for the image model is offered it, whatever came before.
- What may not: words from an earlier follow-up never open a paid picture or a whole-photo call. When the newest words
  cannot be read for certain (a person typed their own "Follow-up:" line, the goal is cut short, Stop dropped a
  queued direction no plan had read, however early it was typed, or "try again" runs a goal that later words replaced), no paid picture is offered and no paid call is sent; on-device work continues. A
  kept request with such a line stays unreadable for the rest of its chain.
- A direction the person takes back while it waits counts as never typed. New words make the request readable again.
- Continue without words after a kept correction that asked for the image model offers it again: those are still the
  person's newest words. Before this change that correction was ignored here.
- One typed "Follow-up:" line is still read: a first request that starts "Previous request:" and a reply that quotes the
  engine's whole fixed sentence before that line. The words read then come from that same newest reply.

Prices, limits, holds, defaults, recipients and the consent questions are unchanged.

## Not covered

A first request that is not a follow-up still speaks for itself after a correction or after Continue with new words, as
before this change: its words can offer a paid picture the new words did not ask for. The whole-photo consent tests rely
on that ("Make it warmer" continues a request for generated glass), so changing it needs its own decision. An answer to
a question is not a request: it neither asks for a paid picture nor withdraws one, even when it says not to use the image
model. A direction queued while the photo is being prepared still leaves that run waiting until the person presses Stop,
as before; only its effect on paid pictures is settled here.
