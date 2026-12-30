# ADR 2208 — One wish, one program, and the program calls the photo tools

Status: proposed, off (only in the Mac app started with `--program-box`). Lane askroad, 29 December 2026.

**What a person gets.** One sentence in Ask about the open photo, or up to eight chosen photos: things taken away, cut out, put on another ground, recolored, put together with words. They see the price before a picture is paid, what is being done while it works, and what is still doubtful as a close pair, before and now.

**Why.** Ask had two roads. One did a photo job in steps: a model chose each step, saw the result and chose the next. Over the 15 test jobs that took 21.7 questions, 84,727 tokens, 3.5 pictures and 216 seconds for each, and 3 of 15 were right. The other wrote one program and could not cut out or draw.

**Decided**
1. **One program.** The model writes it once; `cutOut` and `imagine` are commands in it like any other. The app runs it, and a model is asked again only when something is wrong, at most twice.
2. **Passes.** A program is run with stand-ins until all it asks for is known. Cut-outs come first and side by side, and cost nothing. A drawing is sent only when the pictures it goes with are real, so nothing is paid for a guess.
3. **The price first.** Before the first picture the person sees about what it costs and the most it may cost, which picture goes to Google and with which words. At most 6 pictures and 50 cents for one wish.
4. **Nothing twice.** A step is known by its tool, its words and the prints of its pictures. The next sentence about the same photos uses what was done; the engine keeps each paid reply on disk and gives it again for the same question.
5. **Only what was wanted is taken over.** From a drawn picture `imagine/` takes the changed part; kept things and the rest stay the photo's own pixels. On the open photo only the new pixels lie as one layer, and one Undo takes them away. Another size changes the canvas, too.
6. **Looked at before "Done".** The small model looks at the whole and at close pairs. What it doubts is shown at its place, with Fine and Fix This; the button then says Keep Anyway. A picture nobody looked at is named as such.
7. **Files are never saved over.** A program that saves under the name of a given file is refused with a sentence.
8. **The older road is gone** (`agentRun/chain/`, the conductor in `askChain/`): 3,612 lines out, 83 in. What it stored on a device stays on the list of stores, marked as retired, so that it can still be erased.

**Turned down.** Keeping both roads and choosing between them: two places to mend, and nobody can say which one a sentence takes. A tool that looks at every step: most of the 21.7 questions were that.

**Sent.** To the person's own Claude: the words, names and sizes, one small picture, close views of the result. To Google, only after the press under the price: the part of the photo that is drawn anew, with the words shown there. Without the image model all else still works, and the writer is told so.

**Open.** The 15 jobs were judged with drawings recorded earlier: 8 right, 4 not (a leaning thing, a bleached lid, an outline by hand, a dark rest), 3 without a drawing that fits. They have not been run with new pictures.
