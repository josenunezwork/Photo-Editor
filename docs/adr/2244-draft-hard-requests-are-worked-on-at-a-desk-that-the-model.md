# ADR 2244 — Draft: hard requests are worked on at a desk that the model leads

Status: draft, off by default. No number: the leader gives it one.

## Context
The new Ask writes one program for a request, runs it in the program box and looks at the result. That is quick and cheap, and right for most requests. For fine cuts, a new color on one part, or something that is taken away, one program is too few: a person would look, try, measure and mend. The same models did clearly better at such requests when they were free to work that way outside the app.

## Decision
- A hard request goes to the desk (`src/lib/automation/askDesk/`). The model leads one conversation with four tools: `run` a program, `look` at a picture, `finish`, `ask` one question. No list of steps is forced on it.
- Who goes there (`whoGoes.ts`): what is plainly hard by its words, at once; everything else as soon as the one-program road refuses it, leaves a doubt, has a cut-out refused, or wants a picture that costs money, with what that found. A small writer does not mend a refused mask: a trial by others on 24 fresh requests won one of them that way. Easy requests stay on the road, unchanged in price and speed.
- Who leads: the larger model (Sonnet). The strongest one (Opus) goes on where the first is stuck: sent back twice, given up, or a fault still there after half of the time. The small model does not lead, for it did no better at the desk than on the road (1 of 20 hard requests).
- In the app everything goes through the engine's one door (`chain/ask`) and the person's own signed-in `claude`: one question at a time, told again as blocks that only grow at the end, so that the provider reads the old ones from its memory.
- Programs run in the same box behind the same walls: no network, no files of the person beyond the given ones. What a program keeps by name stays for the next one, also when it stops with a mistake. A mask belongs to the picture it was made of, and says so when that one is gone or another one by now.
- What is kept is a line (`kit/photoChain.ts`), not a bare picture: `kept('result').light(-0.2)` goes on from it with its thing, its newest outline and how it was moved. A state has a key, the photo and each step with all it was given. The next program takes from memory what was kept, and what the one slow step (`away`) left; every other step is worked out again, for writing each state down took longer than that (`kit/lineKept.ts`, `linesLeft.ts`, at most 400 MB). Own code in a line has no key by its steps and gets one by its pixels.
- Code holds the thing against the photo at the hand-over: one that became taller or wider without being asked for comes back as a fault (`sidesNow.ts`).
- The desk can begin with what an earlier wish left on it (`before`). Only the test runner hands that in so far: the app has to say first when it no longer holds (Undo, another or a changed photo, a second window).
- Limits are steps, minutes and money, not a number of programs. The card names them before anything is sent: up to 40 steps and 8 minutes, more use of the plan, no other money. When they run out, or the person stops, the best state is given and what is open is said. Nothing that was finished is lost to a later, unchecked state or a broken answer.
- Whether a picture has to be generated is for the model that leads to say, after its own look, and only then is a price shown. The English patterns are a shortcut for plain words, never the last word.
- Without the cut-out model the desk goes on: Not Now is an answer there, not a new start, and it holds at the desk until the app is closed.
- What is handed in is checked by scripts (empty, untouched, size, name, count) and looked at by somebody who did not make it, first the small model, then once the larger one. What that one says is a hint to look there again, never an order.
- A later state takes the place of the one that stands only when two looks, one with each of them first, call it better, or when it does what was missing (`better.ts`). It can be switched off.
- When a later state is worse, the one that stands is laid back on the desk under a name of its own (`handed1`), and the model hears so and goes on from there (`wayBack.ts`). Handed in as it is, it ends the work without another look; the model is told of that only after the second worse try, for after the first the small model always ended there. Nothing ends by itself after worse tries: in 14 saved runs that would have saved 287 s and lost two pictures that came out better. A card with all states and wishes after each step was counted against 25 saved runs and not built: it would have saved about 1 % of the time, 6 % at the most.
- A look can be asked for with raised contrast: faint patches of a filling are not seen without it.
- Free facts stand beside what was asked for, one line each and only when something is found (`facts.ts`): colors and softness of a place, a rim that misses its edge, a slip far from the work, another way when the same one failed twice. Each can be switched off.
- Pictures from earlier in the conversation are taken out of it as it grows.

## Consequences
- A hard request takes one to five and a half minutes and counts 0.2 to 2 dollars by the command's own reckoning; on a plan nobody pays that, but it uses the plan.
- Whoever changes a command of the kit changes it for both ways: the desk reads the same guide.
- The parts of the desk are loaded only when they are needed. `kit/outline.ts` has to lie with the box's question, or three of these parts wait for each other and the new Ask does not start; `scripts/check-chunk-evaluation.ts --whole-manifest` finds that, the bundle guard does not.
- The desk stays off with the rest of the new Ask until a blind comparison on requests nobody used shows it clearly ahead of the road.
