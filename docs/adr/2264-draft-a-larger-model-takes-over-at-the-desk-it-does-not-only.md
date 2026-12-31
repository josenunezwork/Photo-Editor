# ADR 2264 — Draft: a larger model takes over at the desk; it does not only advise

Status: draft. No number: the leader gives it one.

## Context
When whoever leads at the desk is stuck, a larger model can go on in its place, which exists (`stronger`), or it can say the way in a few lines while the first one goes on. General advice cards had given the small model nothing (20 of 48 with and without). So two questions: is advice on this photo and this wish worth more than that, and when should the larger one come, with what in hand?

## What was built, all of it off
- `askDesk/trail.ts` reads four signs off what the desk said: two looks find a fault at the same place, this photo refuses one command twice for one reason, a mend made it worse, the model wants to end with nothing. A slip in a program (a wrong name, a mask where a picture belongs) is no sign: the next program nearly always has it right.
- `DeskTask.isEarly`: `stronger` goes on at the first sign, not only after two send-backs. In the app the work also ends after a mend that gained nothing, with the faults named; with `isEarly` the larger one has its turn before that, or it would never come for the very wishes it is for.
- `DeskTask.isBriefed` with `askDesk/standing.ts`: `stronger` gets a page in place of the conversation. On it: photo, finds and wish; the state that stands, under its name, with at most three doubtful places enlarged; one line for each try and why it did not hold; what lies ready. If the larger one cannot be had, the first one goes on with its own conversation.
- `DeskTask.advisor` with `askDesk/advice.ts`: the same page, and only a few lines come back.

Nothing in the app gives any of the three.

## Is the sign right?
38 saved runs that Haiku led, whose results somebody looked at. A sign came in 31 of them. In 21 the result was not right in the end: the sign was right. In 10 Haiku got it right alone: too early. Of the 7 without a sign, 5 went well.

| Sign | right | too early |
|---|---|---|
| wants to end with nothing | 3 | 0 |
| a mend made it worse | 6 | 1 |
| the photo refuses one command twice | 3 | 1 |
| two looks, the same place | 9 | 8 |

Too early costs what the larger one costs, 9 to 19 cents with Sonnet. Too late costs time: after the sign Haiku worked on for 65 seconds on average, for nothing. `isEarly` comes before today's rule in 4 of the 31 only, by 61 to 153 seconds. The weak sign is weak because of the eyes: in those 8 they named faults that nobody sees at 100 %.

## Haiku stuck, Sonnet larger
Round one, eleven wishes that Haiku failed at `d15a3a525e`; four of them finished in all three ways: Haiku alone 0 right, Sonnet advises 1, Sonnet takes over 4. Seconds and cents: 137 and 6, 117 and 12, 129 and 25. Haiku does advice word for word and cannot tell when it is off.

Round two, the page against the conversation, for Sonnet taking over: three wishes, all right both ways. Sonnet's own part cost 19 against 9, 15 against 12 and 15 against 11 cents, for it looked longer before it began. So Sonnet goes on in the conversation. The red laces of a shoe were not finished with the page: the money was used up.

## Sonnet stuck, Opus larger
Only over the signed-in command, never over a key. Sonnet seldom fails now: led from the start, on C4 or newer, it got five of eight hard wishes right and one nearly. Two were left, both things to be taken away; one of them it got right in another run. At the same step of the same conversation, looked at blind:

| | Sonnet alone | Opus advises | Opus takes over, with the page |
|---|---|---|---|
| Title off a photo, blossoms behind it | wrong: the branches are wiped away | right | right |
| Saucer away from under a candle | wrong: a rest of its shadow, a lighter band | right when the words are carried out as they stand; there was no money left to let Sonnet do it | right |
| After the sign, at list price | | title 27 cents | 29 and 35 cents, 27 and 52 seconds |

So the saucer was no chance: Opus got it by advice in round one and by its own hand in round two. Both times that it took over it began from Sonnet's better state and changed only what was wrong in it.

The eyes had no money left at the end of these runs either. The last states were made again from the saved programs, without a model, and judged by one person's eye alone.

## Does the adviser still name calls that do not exist?
Not once it has the front of the lines (`ff82afbbc3`): three advices on two wishes, every name in them exists. Both wishes failed all the same, for four reasons:
- Haiku begins its programs with `const photo = await readPicture(…)`, which hides the `photo` that the lines hang on. The advised call was "not a function".
- `part` was given a line as its place, which it does not take. At the desk `found[1]` is not the line that the front promises, either: it has no `part`.
- Written as the front allows it, `photo.find(found[1]).without(…).part('#a5c3d3')`, the advised way still takes the white knit along with the pale blue sole. The advice was wrong, and who only advises does not see that.
- Outlines by hand, as advised for four bottles in a hand, are beyond Haiku.

## Decision
- The larger model takes over. The adviser stays off and is not joined: under Haiku it is worse, under Sonnet it is as good and costs the same, and a tie is no reason for a second way.
- Where Sonnet leads and Opus stands behind it, as in the app with a signed-in Claude: `isEarly` and `isBriefed` beside `stronger: 'lead'`.
- Where Haiku leads and Sonnet stands behind it: `isEarly` alone.
- With a person's own key nothing changes: no Opus is asked there.
- It is a direction and no proof: two wishes on the one rung, four on the other, where six better and none worse are asked for.

## Left open
- Haiku first and Sonnet from the sign on, against Sonnet from the start: not measured against each other. A sign came in four of five hard wishes, so Haiku saves little there.
- For Opus, the page against the whole conversation: only the page was tried.
- The adviser tool of the provider gets the picture, too, but its advice comes back encrypted, so nobody could shorten it, log it or learn from it.
