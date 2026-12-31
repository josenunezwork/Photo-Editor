# ADR 2292 — What the box refuses to save, and what the host refuses to believe

Found and built by the lane that reviewed the kit and the lane that attacked the box, and joined by the lead, 31 December 2026. It holds for every program in the
closed box, under both fronts.

**Why.** The box tells its host by files what stays for the next program (`~kept/`) and what a set still needs (`~plan/`). A program could save under such a name, and
the host believed it. A forged value of 300 MB held the app still for 22 seconds and a forged plan for 14. A forged brand, project or line state was taken in.

**What the box refuses.** No program saves under `~kept/` or `~plan/`, however the name is written (`kit/folder.ts`). A program cannot reach the older commands through
the inside of a line or of a layered file.

**What the host refuses.** It does not trust the box to have refused. Before it reads a letter it holds each such file to the forms the kit gives them
(`programBox/boxOwnNames.ts`): the kind, the name and the size. A kept value has 2 MB at most, a plan 8 MB. A state of a line must be one. Names that the host alone lays
there, such as `~brand` and `~project`, are never taken from a program.

**What may now happen.** Nothing new: a program may do less than before.

**What still may not happen.** A new name of the kit under these two folders is refused until it is added to `boxOwnNames.ts`.

**What was measured.** With the check of the host taken out, six small forgeries get through again; with it none of the attacks does
([ADR 2294](2294-front-4-is-attacked-in-the-real-box-and-each-attack-must-be.md)).

**Known and left open.**
- Under front 4 a program can read the box's own list of what is kept: names and keys of the same request. No harm was found.
- A state of a line in the right form with false content reaches later programs of the same request.
- A person's own folder called `~kept` or `~plan` would be taken for the host's. That was read in the code and not run.
