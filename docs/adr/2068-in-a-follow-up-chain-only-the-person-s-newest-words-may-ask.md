# ADR 2068 — In a follow-up chain, only the person's newest words may ask for a paid picture

- Status: accepted (decided by the engine round, 2026-12-23)

## Context

A follow-up after Keep sends the engine a goal that carries the earlier goal inside it, so a third request holds two
"Follow-up:" lines. The check that lets a request use the paid image model, and the one that allows a whole-photo call,
read the first of those lines. From the second follow-up on, older words could open a paid picture the newest request
never asked for, and a newest request that did ask was refused.

Three attempts to work out the newest words from what happened to each pass (started, retried, stopped, queued) each
left a case where older words counted again.

## Decision

One fact and one comparison (`newestRequest.ts`):

- The follow-up session keeps the last request the person typed in the chat, whatever became of it: queued, dropped by
  Stop, or in a pass that failed, was undone or was corrected. Starting, stopping, failing or retrying a pass never
  changes it.
- Every run in the chat, its first request included, may use the paid image model only when the newest request it holds
  is that same request, and that request asks for it. When they differ, or a follow-up goal comes without that record (one
  from a saved chat), no paid picture is offered and no paid call is sent; on-device work goes on. "Try a Paid Patch
  Anyway" and its price are not shown then either.

An answer to a question, a marked area and the label of "Try a Paid Patch Anyway" are not requests. Neither is asking for
the same thing once more: "try again", typed in any place, and the result bar's Try Again. It repeats the newest request
the run holds, so it may be offered a paid picture only if that request is the last one typed and asks for it. Strength
words and "undo" sent to the session are not requests; typed as a direction to a running, finished or stopped task they
are, because the task takes them as one.

- What may now happen: a newest follow-up that asks for the image model is offered it, whatever came before. Continue
  without words, an answer or a repair after a correction that asked still offers it. So do the result bar's Try Again
  and "try again" typed with Continue, under the hold those controls show; before, the words themselves were read as the
  request and did not ask for a picture.
- What may not: words from an earlier request, the first one included, never open a paid picture or a whole-photo call,
  also when "try again" runs that request once more. Typing the request again always makes it the newest.
- The record moves back only when the person withdraws a direction that is still waiting, and only when nothing was typed
  after it.

Prices, limits, holds, defaults, recipients and the consent questions are unchanged.

## What this refuses that it could allow

- **Undo, or choosing an earlier version, then "try again".** The record stays on the undone request, so the earlier paid
  request is not offered again until it is typed. A version does not know for certain which words made it: a correction or
  a line typed with Continue is not part of the goal it keeps, and Continue starts counting revisions from zero again.
- **"Try again" sent to the session after words that went to the task itself** (typed while it ran, or with Continue),
  also when those words asked for the image model: the retry runs the goal from before them. A correction sent to the
  session that made a result is what the retry runs, and the result bar's Try Again repeats the task's own newest words,
  so neither is refused for this.
- Words the task turned away, for example because they were too long, count as typed.
- Waiting words replaced by "try again" stay the last typed, also when that "try again" is then withdrawn.
- A newest request that holds a "Follow-up:" line of its own.

## Not covered

A task without a chat, such as a revision run or a replay, has no record of what was typed: its goal, or the direction
that started the run, speaks for itself, as before this change. The whole-photo consent tests rely on that. An answer that says not to use the
image model withdraws nothing. A direction queued while the photo is being prepared still leaves that run waiting until
the person presses Stop, as before; only its effect on paid pictures is settled here.
