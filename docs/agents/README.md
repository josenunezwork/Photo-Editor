# Agent playbooks

These maintained, tool-neutral playbooks explain repository-specific checks that recur in
implementation and review work. Read the relevant playbook before changing its boundary; source
and ADRs remain the contract.

[AGENTS.md](../../AGENTS.md) is the whole rule set; these notes are reference, not required reading.

| File | What it is | Who reads it | When to read it |
| --- | --- | --- | --- |
| [lanes-and-landing.md](lanes-and-landing.md) | What a lane does and runs, what the integrator does, the look over the merged app, and where each check lives | Every contributor and agent | Before starting a branch or combining several |
| [general-image-runtime-tools.md](general-image-runtime-tools.md) | Operating guidance for the optional image runtime and its qualified local tools | Image-task operators and evaluators | When choosing or qualifying native, segmentation, Python and image-service operations |
| [general-image-tool-discovery.md](general-image-tool-discovery.md) | Request-bound discovery, prerequisites and composition limits for image tools | Automation implementers and reviewers | Before changing planner tool descriptions or interpreting advertised capabilities |
| [compat-corpus.md](compat-corpus.md) | File-format compatibility corpus and the open/export bench over the real project import path | Contributors changing import, decode, or export | Before changing which files a project imports or how they decode, and when reading the compatibility score |
| [formats-loop.md](formats-loop.md) | File-format open loop: the generated formats corpus, its harness and scorer, and the lazy HEIC/HEIF and TIFF decoders | Contributors changing which image formats open or how they decode | Before adding a format or decoder, and when reading the formats score |
| [speed-benchmark.md](speed-benchmark.md) | `npm run bench:speed`: seven wall-clock steps from cold start to CLI batch, their start and end events, the baseline and its noise floor | Contributors and reviewers of speed work | Before claiming or reviewing a speed change |
| [driving-the-app.md](driving-the-app.md) | The test-only driver (`window.__gimpshopDriver`), its anchors, and `npm run app:drive` scenarios for filming and checking the real UI | Agents and contributors who film, screenshot or hand-check the app | Before scripting a take or a UI check; not for edits, which use the automation bridge or the CLI |
| [walking-the-editor.md](walking-the-editor.md) | `npm run app:walk`: a random walk through the editor that writes down the shortest steps to whatever breaks, and the night run | Agents looking for faults nobody has met | After a group of changes to the editor, or to repeat a fault a walk found; not as a gate |
| [scripted-real-run.md](scripted-real-run.md) | `npm run flow:group`: the held-photo group flow in the real page against the stand-in engine (`npm run standin:engine`), and the five numbers it prints | Agents and integrators checking the group flow | Before landing a change to the group offer, card, set controller or engine client, and when reading a flow report |
| [BATCH_TOOLS.md](../BATCH_TOOLS.md) | Every command for a folder of pictures: cut out on white, one size, one light, sizes for the web | Programs with a job on files | For any wish about several photos, or a white ground at an exact size |
| [AUTOMATION.md](../AUTOMATION.md) | Every menu command in an open editor, from a script: find it, read it, run it | Programs with a job on one photo that strokes cannot do | To move a thing, blur behind it, cut it out, or repeat a before and after |
| [hand-cli.md](hand-cli.md) | `npm run hand`: CLI flags, formats, metadata preservation, sidecar replay and limits for retouching one photo by hand | Terminal AI programs and contributors using or changing `scripts/hand/` | When calling `npm run hand` beyond `guide`, or changing CLI flags and I/O |
| [ask-cli.md](ask-cli.md) | `npm run ask`: the words after `ask` and their flags, the record of a run, the three states and the exit codes, and what needs a yes because it sends or spends | Terminal AI programs and contributors using or changing `desktop/scripts/ask/` | For a wish about product photos from the command line, a line of your own, or a kept recipe on a folder; and before changing a word, a flag or the record |
