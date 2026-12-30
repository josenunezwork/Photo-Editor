# Draft: hard requests are worked on at a desk that the model leads

Status: draft, off by default. No number: the leader gives it one.

## Context
The new Ask writes one program for a request, runs it in the program box and looks at the result. That is quick and cheap, and right for most requests. For fine cuts, a new color on one part, or something that is taken away, one program is too few: a person would look, try, measure and mend. The same models did clearly better at such requests when they were free to work that way outside the app.

## Decision
- A hard request may go to the desk (`src/lib/automation/askDesk/`). The model leads one conversation with four tools: `run` a program, `look` at a picture, `finish`, `ask` one question. No list of steps is forced on it.
- Programs run in the same box behind the same walls: no network, no files of the person beyond the given ones. What a program keeps by name stays for the next one, also when it stops with a mistake. Nothing kept leaves the device but the views the model asks for, under the consent that already covers looks at the result.
- Money and time are the limits, not a number of programs. The card names the most it can cost before anything is sent. When they run out, the best state is given and what is open is said.
- What is handed in is checked by scripts (empty, untouched, size, name, count) and looked at once by somebody who did not make it. What that one says is a hint to look there again, never an order: it is wrong in about one of six doubts.
- Pictures from earlier in the conversation are taken out of it as it grows, so that a step late in the work costs about as much as an early one.
- Easy requests stay on the road of one program, unchanged in price and speed.

## Consequences
- More turns and more time for hard requests: one to four minutes and one to five cents with the small model.
- Whoever changes a command of the kit changes it for both ways: the desk reads the same guide.
- The desk is not part of any default until a blind comparison on requests nobody used shows it clearly ahead of the road.
