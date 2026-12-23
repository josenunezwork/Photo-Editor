# Only the person's newest words may ask for a paid picture

- Status: accepted (decided by the engine round, 2026-12-23)

## Context

A follow-up after Keep sends the engine a goal that carries the earlier goal inside it, so a third request holds two
"Follow-up:" lines. The check that lets a request use the paid image model, and the one that allows a whole-photo call,
read the first of those lines. From the second follow-up on, older words could open a paid picture the newest request
never asked for, and a newest request that did ask was refused.

## Decision

One reader, `newestPersonWords` in `src/lib/automation/generalImage/followupGoal.ts`, sits beside the only builder of
these goals. Every check that opens a paid picture from the goal's words uses it.

- What may now happen: a newest follow-up that asks for the image model is offered it, whatever came before.
- What may not: words from an earlier follow-up never open a paid picture or a whole-photo call. When the newest words
  cannot be read for certain (a person typed their own "Follow-up:" line, or the goal is cut short), no paid picture is
  offered and no paid call is sent; on-device work continues.

Prices, limits, holds, defaults, recipients and the consent questions are unchanged.

## Not covered

Continue after Stop or Keep on the same task keeps the original goal and adds the new words as a direction. The first
check there still reads the original goal.
