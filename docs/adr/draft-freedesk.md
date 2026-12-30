# Draft: hard requests are worked on at a desk that the model leads

Status: draft, off by default. No number: the leader gives it one.

## Context
The new Ask writes one program for a request, runs it in the program box and looks at the result. That is quick and cheap, and right for most requests. For fine cuts, a new color on one part, or something that is taken away, one program is too few: a person would look, try, measure and mend. The same models did clearly better at such requests when they were free to work that way outside the app.

## Decision
- A hard request goes to the desk (`src/lib/automation/askDesk/`). The model leads one conversation with four tools: `run` a program, `look` at a picture, `finish`, `ask` one question. No list of steps is forced on it.
- Who goes there (`whoGoes.ts`): what is plainly hard by its words, at once; everything else after the one-program road refused it or left a doubt, with what that found. Easy requests stay on the road, unchanged in price and speed.
- Who leads: the larger model (Sonnet). The strongest one (Opus) goes on where the first is stuck: sent back twice, given up, or a fault still there after half of the time. The small model does not lead, for it did no better at the desk than on the road (1 of 20 hard requests).
- In the app everything goes through the engine's one door (`chain/ask`) and the person's own signed-in `claude`: one question at a time, told again as blocks that only grow at the end, so that the provider reads the old ones from its memory.
- Programs run in the same box behind the same walls: no network, no files of the person beyond the given ones. What a program keeps by name stays for the next one, also when it stops with a mistake. A mask belongs to the picture it was made of, and says so when that one is gone or another one by now.
- Limits are steps, minutes and money, not a number of programs. The card names them before anything is sent: up to 40 steps and 8 minutes, more use of the plan, no other money. When they run out, or the person stops, the best state is given and what is open is said. Nothing that was finished is lost to a later, unchecked state or a broken answer.
- What is handed in is checked by scripts (empty, untouched, size, name, count) and looked at by somebody who did not make it, first the small model, then once the larger one. What that one says is a hint to look there again, never an order.
- Free facts stand beside what was asked for, one line each and only when something is found (`facts.ts`): colors and softness of a place, a rim that misses its edge, a slip far from the work, another way when the same one failed twice. Each can be switched off.
- Pictures from earlier in the conversation are taken out of it as it grows.

## Consequences
- A hard request takes one to five and a half minutes and counts 0.2 to 2 dollars by the command's own reckoning; on a plan nobody pays that, but it uses the plan.
- Whoever changes a command of the kit changes it for both ways: the desk reads the same guide.
- The desk stays off with the rest of the new Ask until a blind comparison on requests nobody used shows it clearly ahead of the road.
