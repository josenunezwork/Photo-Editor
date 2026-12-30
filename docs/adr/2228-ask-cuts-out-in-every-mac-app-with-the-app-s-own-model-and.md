# ADR 2228 — Ask cuts out in every Mac app, with the app's own model and engine, offered once a wish needs them

Decided by the lane `cutterforall`, 30 December 2026, on the owner's page of that night.

**Before.** The photo tools of the new Ask were there only where somebody had written `desktop.json` by hand (a Python with its
own packages, and the model file). In every other Mac app Ask traced edges by hand. The app's engine, through which Claude looks
at cuts and results, was off until a person found its button in Power, and off again after every start.

**Now.**
- `cutout` in `photoPorts.ts` asks the shell's model where it is set up, and otherwise the app's own, which is the same file run
  in the page's worker. On ten photos the two cuts share at least 99.7 % of their area.
- What is missing is offered in the bar when a wish first needs it, and not before: the model (176 MB, once) with a cut-out, the
  engine with a cut-out or a look. One press fetches and starts both, and the wish goes on by itself. The card of a set says the
  same above its Send button.
- Not Now goes on without the photo tools: edges are traced by hand, and the result says so. It holds until the app is opened
  again. For the model that is the one answer that Ask and the menus share already.
- A set uses the app's own model only, which runs several at once. The shell's model stays out of the sets: it answers
  a person's own editor action only (ADR 0263, kept rule 3). Where the app's own is missing, the set's card offers it.

**What may now happen.** The engine may be started from the bar and from the card of a set. As before it takes a person's own
click on a button that names it (ADR 0255, rule 3): `desktopEngineStart.start` refuses anything else.
The model's download has one more place that asks. It is the same file from the same address, with the same record of the yes.

**What still may not.** Nothing is fetched or started when the app opens, while words are typed, or when a wish is sent. No
automation, agent or MCP tool gets the engine's start or the download. The engine is not started by itself with the app.

**Open.** A wish that was looked at while the engine was off goes on without the image model, because the bar had not said that
Google may get a photo. The next wish has it.
