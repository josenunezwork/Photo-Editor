# ADR 2282 — Ask on the command line has one first word for each thing a person does

Decided by the lead, 31 December 2026: the words, the narrow way for money and sending, and one price for a set. The builder decided that the output
folder must be new and how the record lies in it. It adds to [ADR 2202](2202-what-a-model-may-read-when-it-writes-a-program-for-the.md) and
[ADR 2208](2208-one-wish-one-program-and-the-program-calls-the-photo-tools.md). [The page for the command](../agents/ask-cli.md) has every word and flag.

**Why.** `npm run ask` took one wish over up to eight photos, kept no record and sent without asking. A coding agent could not use the photo library at all.

**What may now happen.**
- The first word says what to do: `look`, `line`, `guide`, `recipes`, `show`, `run`, `failed`, `keep`, `cards`, `review`. A wish has none and begins with
  `--in`. The command ends with 0 when all is good, 2 when something is to look at or left, 1 when it could not run.
- **A line from outside runs in the box.** `line` runs a program that a person or their coding agent typed, in the same closed box and with the photo
  tools of this Mac. Under kept rule 3 this is a command that somebody types, not new reach for a model inside the app. The box, its limits and what may
  leave it are unchanged.
- `guide` prints the text that the app's own writer is given, so the two cannot differ.
- A line that is a function runs over a folder, and is proposed as a recipe ([ADR 2277](2277-a-kept-line-runs-again-as-a-recipe-with-no-model-and-only-a.md)).
- A wish over 9 to 300 photos goes as a set. Before, more than eight were refused. Small copies of the photos and results, and enlarged parts of them, go
  to the person's Claude.
- `run.json` has a row for each photo, and the same command typed again makes only what is missing. No answer that was given is asked for again.
- One press of Ctrl-C stops a word. A wish then hands over the picture that is finished, as it does when its 20 minutes are over, and says that nobody finished checking it. That row
  does not count as done, so the same command looks at the picture again. Its temporary files go, however it ends. A second press ends it at once.
- `kill` and a closed window count as one press, and no model works on for a command that is gone. macOS tells a process nothing when whoever started it
  ends. So `claude` and the desk's Python are started together with a shell that waits at a pipe which only the command holds
  (`desktop/src/spawnTied.ts`): however the command ends, the pipe closes, and the shell ends them. Before, a model answered on, and cost, for nobody.
  The app starts a person's own AI commands the same way, and so does the image engine with its codex server and agy. Two of the engine's
  files, `claudeCliProcess.ts` and `codexCliProcess.ts`, belong to the pinned release and do not yet.

**Money and sending** (kept rule 2).
- A wish says first what goes and what it costs at most, and asks once on a terminal. Before, it was sent without a question: **the default is now the
  stricter one.**
- Where nobody sits at a terminal it goes on only when the command itself carries `--yes` together with `--most DOLLARS`. It never costs more than that.
- The price of a set stands in one place (`askSet/setPrice.ts`), and the app's card reads it there: about 20 cents and 3 cents a photo, never more than
  $1.40 and 3 cents a photo.

**What still may not happen.**
- `look`, `line`, `guide`, `recipes`, `show`, `run`, `failed`, `keep`, `cards` and `review` ask no model, send nothing and cost nothing. A step that needs a
  model refuses there.
- No key is read from a command, and none is repeated.
- Nothing in the folder of the photos is written. The output folder is new, or the folder of the same run; one that holds other files is refused
  untouched. No name is written over.
- What failed goes to a model by itself only when `--mend` stands in the same command. No recipe is kept without a person's word.
- Code alone judges a line, and every summary says so.

**Who else can read a person's words.** `run.json` and the folder `.ask/` hold the wish and what Claude answered, in the person's own output folder. The
page says to leave both out when the pictures are handed on.

**Not built.** `mend`, `--mend` and `--keep-as` have their words and their refusals. Until they are joined the command says so in one sentence and sends
nothing.

**What was measured.** With no model, in the real box: `look`, `line`, recipes, sets and cards on the seven sample photos, looked at by eye.

**Not proven.** No set over eight photos and no wish in front 4 has gone out through this command to a real model: its tests have stand-ins.
