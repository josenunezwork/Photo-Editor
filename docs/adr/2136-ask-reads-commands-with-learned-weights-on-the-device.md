# ADR 2136 — Ask reads commands with learned weights, on the device

Date: 2026-12-26. Decided by the lane `cmdlearn`, on the owner's order that a person gets by saying it whatever the app can do by a command.

## Context
Ask found a command by the words in its tables. On 300 sentences nobody had tuned for, 112 led to the right button, and most of the others used no word of any table. Tables written by hand never end.

## Decision
- A small reader with learned weights stands beside the tables. It turns the typed words into one of a closed list: the commands of the catalog, or a kind of "no command" (a question, small talk, a new picture, light and color, a follow-up, something the app cannot do).
- It sees the typed words and nothing else: no photo, no layer names, no history. It keeps nothing beyond the open window and sends nothing.
- It runs nothing. Its answer is a button in Ask, as before; the person presses it. A command that cannot run now is shown with its reason, as before.
- When it is unsure it offers two or three buttons or stays quiet. A wish for a new picture keeps its Send card, unless the words clearly mean a job the app does here for free. The paid card can therefore open less often, never more often.
- The weights are one file of this app (`src/lib/command/learned/commandReader.bin`), fetched when Ask opens and never at start-up, and stored for offline use with the rest of Ask. Without the file Ask works as it did.
- The sentences it learned from are in `scripts/command-reader/sentences`, written for this purpose. No person's words are collected; since 27 December the way real people talk is taken from a public dataset, without their sentences (see below). `npx vite-node scripts/command-reader/train.ts` makes the same file from the same sentences.

## Consequences
A new command needs sentences; `commandSentences.test.ts` names the ones without. After sentences change, the file has to be trained again. The thresholds are set on sentences held back from training, and `scripts/ask-exam` is the proof.

## Amended 2026-12-27 (lane `cmdlearn3`)
- A wish about light or color is no longer a kind of "no command". Of 500 such sentences Ask drafted 79 by itself and answered the others with nothing or a question back; they are taught as the command that does the job. What Ask drafts itself it still drafts: the reader is only asked about the rest.
- "How do I save it for my son" and "where is the crop tool" get the button when the reader is sure. A question for knowledge stays without one.
- `sentences/voices-*.txt` hold what forty invented people would say, written by a small language model that was told the wish and never the name of the command. A sentence stayed only when a second reading, without its label, chose the same command (in `voices-2.txt`, pairs that are easily confused: the same or a close relative). `voices-3.txt` holds questions and remarks that want nothing. `voices-moved.txt` holds the older sentences that were taught as "no command" by mistake.
- Told as a situation ("the thing you cut out seems to float in the air"), a wish taught the reader far more than told as a function ("give it a shadow on the ground").
- What it brought, on 237 sentences nobody had read before counting: 91 right instead of 69, 75 without any answer instead of 120, but also 38 wrong instead of 26. The new wrong ones are mostly everyday words, places and follow-ups. Some wishes for a new picture ("put it in space") now get a button for something else.

## Amended 2026-12-27 (lane `cmdlearn4`)
- A sentence that two readers understand differently is taught to both commands, half and half (`# id or other-id` in `sentences/voices-unsure*.txt`). The reader learns to be unsure there, where before it was sure of one of the two.
- The weights are the middle of the last five training rounds. Where a single round ends is partly chance; the middle gave no worse count on any list and fewer wrong buttons on two of them.
- When Ask is not sure of the whole wish, it no longer offers a button for one piece of it. On the 1,252 sentences open for work this took away 24 wrong buttons and 12 right ones.
- How sure the reader must be differs by the kind of command (`SURE_OF`): 0.65 for tools, crop choices, filters and files, 0.8 for the rest. A second button needs at least 0.12 of the first one's share; a stricter limit took more right buttons than wrong ones.
- Where the paid card would open though next to nothing speaks for a new picture, up to three of the nearest free buttons stand instead.
- What it brought, on 239 sentences by twelve new invented people, counted once: 120 right, 15 in part, 85 without an answer, 19 wrong. Of the wishes a tool can do, 16 would still open the paid card; with the earlier weights 25 did, but 2 of the 16 are new.

## Amended 2026-12-27 (lane `cmdlearn5`)
- "Take the lamp out" is answered with "Click the lamp" and one click on the photo, not with a grayed Content-Aware Fill. The click finds the thing and fills it on this device, one step of Undo for each; several things named are one click each. Creases, specks, light and shadow stay with the tools made for them.
- Before the paid card opens, the reader is asked for the nearest job once more, with a lower bar (`noCardFirst` 0.35). It gives way only where a new picture is likelier than any job.
- Words the reader hears as talk or a question, with less than 0.1 for a new picture, do not open the paid card or the engine by themselves. The engine chosen by a press still takes them.
- A button found for one scrap of a message needs at least 0.02 in the whole of it, and a message the reader knows as one job (0.9) is not cut at its "and".
- A second button stands beside the first from 0.05 on: two to choose from are better than one that may be wrong.
- What it brought, on 240 sentences by twelve new invented people, counted once: 111 right, 32 in part, 80 without an answer, 17 wrong, where the version before had 110, 32, 80 and 18. Of the wishes a tool can do, 12 instead of 19 still open the paid card. New voices gain from fewer paid cards, not from more right buttons.

## Amended 2026-12-27 (lane `cmdlearn6`)
- Of 80 wishes without an answer, the right command stood first in 45 and second or third in 21. The reader knew; the rules around it did not listen. So the rules changed, not the sentences.
- All the words of a message count together. Before, the clause the reader was surest of spoke for the whole; it is often sure of the wrong thing. At 7 wrong buttons in 100 messages that way allowed 340 right ones of 918, all the words together 515.
- Up to three buttons stand when the likeliest commands *together* hold enough (`LIMITS.row`), instead of one that has to be sure alone. `SURE_OF` is gone. In a message of seven words or fewer doubt is real and the bar is 0.8; from 18 words on it is mostly the story around the wish, and 0.4 is enough.
- A question for the way ("where is the zoom out thing") is a wish. Other questions and refusals ("should I crop it") get a button only when the reader is almost certain (0.88).
- Ask asks which part comes first only when two parts of a message name two different jobs, not at every comma.
- Where the reader clearly means another command than the tables do, its button stands first.
- The bar before the paid card is lower (`noCard` 0.4): free buttons to choose from come before it more often.
- Tried and left out, because no list gained: a table of 67 ideas for 3,245 words, made by a language model; the strongest piece of a message, in reading and in training; leaving out clauses that are only talk; training with real talk around the wishes; three or four parts instead of two. In training half of the places are left out each time instead of 0.4, which was a little better on every list.
- Counted once on 240 sentences by new voices, sealed before the work (right / in part / nothing / wrong): 124 / 29 / 70 / 17 before, 128 / 41 / 53 / 18 now. The goal there was 135 right, and it was not reached. The paid card stood before 2 wishes a free tool can do, 4 before. The first list of 300: 219 / 46 / 22 / 13. The exam's own list: 1313 / 39 / 22 / 28; nine of the wrong ones are the names of the new one-press looks ("Make It Brighter"), which Ask drafts itself instead of showing their button.

## Amended 2026-12-27 (lane `realvoices`)
- The sentences so far were made up by a language model, and more of them gained nothing. The owner allowed one public dataset, RealEdit: photo wishes that people posted in a forum. 12,000 of them were sorted by a small language model, each twice; the 8,998 on which both readings agree were used, and 194 of 200 looked at were right. Sexual wishes, mockery, false papers, the dead and the seriously ill were left out first.
- No sentence of a person is in this repository. `realFrames.txt` holds only frames that at least three people used, with gaps for the things ("remove the {person} in the background"), and words and pairs that at least five used. `realFrames.ts` fills the gaps from lists of our own, anew in every round.
- What it brought, on 200 real wishes from another part of the dataset, counted once, same reader: 146 right and 8 wrong, where the same training without the frames has 118 and 16. On the lists of invented people nothing changed beyond what any new training changes (about three sentences either way). Trained again on the joined main: 148 right and 9 wrong, where main's file has 120 and 14. The exam's own list: 1314 right and 19 wrong (1317 and 16 before); the first list of 300: 218 and 19 (212 and 16 before), above the 14 wrong that were allowed there, as is main's file.
- Tried and not taken: what people put before and after a wish ("can someone please", "thanks in advance") and three times the weight for frames. It gave 157 right and 9 wrong on the same 200, but more wrong buttons on the two older lists than was allowed. The real sentences themselves gave 159 and 9, so the frames lose little.
- Real people write longer than our sentences (15 words, ours 10), address a person instead of a program, name whom the photo shows and what it is for, and say "photoshop" and "edit out" for removing.
