# Draft: a larger model takes over at the desk; it does not only advise

Status: draft. No number: the leader gives it one.

## Context
When the small model is stuck at the desk, a larger one can go on in its place, which exists (`stronger`), or it can say the way in a few lines while the small one goes on. General advice cards had given the small model nothing (20 of 48 with and without). So the question was whether advice on this photo and this wish is worth more.

## What was built
`askDesk/trail.ts` reads four signs off what the desk said: two looks find a fault at the same place, one command stops twice for one reason, a mend made it worse, the model wants to end with nothing. `askDesk/advice.ts` then asks the larger model one question: wish, photo, numbered finds, the state that stands with at most three doubtful places enlarged, one line for each try, the page of commands. The answer is at most six lines: trouble, way, check, or "generate this", or "cannot be done". At most twice for a wish. All of it is off unless `DeskTask.advisor` is given, and nothing in the app gives it.

## What was measured, 30 December 2026
Eleven wishes that Haiku still failed at `d15a3a525e`, straight to the desk. All ways branch off from the same conversation at the same sign. Judged by one eye at 100 %, mostly without knowing which was which.

| | Haiku alone | Sonnet advises | Sonnet takes over |
|---|---|---|---|
| The four wishes finished in all three ways | 0 right | 1 right | 4 right |
| Seconds, cents, on these four | 137 s, 6 c | 117 s, 12 c | 129 s, 25 c (without the laces of a shoe 91 s, 16 c) |
| All eleven | 0 right | 1 right, 3 better but not right | not run on five, two stopped unfinished |

- The two unfinished ones, things to be taken away, had cost 39 and 30 cents and were still being sent back.
- Opus as adviser, on six of the eleven and with only the small eye looking: 1 right, a saucer taken away that nobody else managed. About 17 cents for one advice at list price.
- Advice made four wishes end sooner or more honestly: twice a bad picture that was called done became a plain no.

## Why advice is worth less
Who advises cannot try its own way. It named calls that do not exist or do not take what it gave them, and chose a part by a color that took the wrong part. The small model does it word for word. Who takes over runs it, sees the mistake and mends it.

## Decision
- The larger model takes over. The adviser stays off, and is not joined for its own sake.
- This is a direction and no proof: three better and none worse on four wishes, where six are asked for. The eleven were chosen because Haiku had failed them, so "0 right" is no rate.
- With a person's own key nothing changes: no Opus is asked there. One advice of Opus would cost about 17 cents.

## Left open
- Sonnet with Opus as adviser was not tried: the money of the trial was used up.
- Taking a thing away: whether Opus should take over there, or advise. One good result is no answer.
- The adviser tool of the provider gets the picture, too, but its advice comes back encrypted, so nobody could shorten it, log it or learn from it.
