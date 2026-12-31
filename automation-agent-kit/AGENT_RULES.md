# Rules for coding agents doing batch image work

Read this file whole before a batch. It is the short, agent-neutral entry to this
repository, including when a CLI truncates AGENTS.md. For implementation work,
read AGENTS.md in full in chunks. This kit is generated; never edit it by hand.

## Choose the path

Use the installed offline pipelines under scripts/ for unattended local files.
Start with npm run automation:agent-preflight. Read scripts/README.md for the
available commands and the linked pipeline document before constructing inputs.
To learn which photos of a folder can go as they are, and which are blurred, crooked,
dark, cut off, too small or no photo at all, run npm run photos:check -- --in DIR.
For a catalog release, follow docs/manual/catalogue.md. Run
npm run catalogue:release -- --in DIR --out DIR [--look FILE]. This runs Prepare
first, then Method with logos: remove and --catalogue-release on the exact
original paths held in Prepare's manifest, using the saved --sources list.
It writes report.json: released output paths, remaining holds grouped by reason
(including room-scene and source-too-small), and advisories on released photos:
“logo kept: removal unsafe”, or “the photo cuts the product off at the …”. Look at
those pictures before you use them. Each photo is counted once at the route that releases it.
A qualifying logo refusal retries once from the original with the keep policy.
A verified retained logo must be native size with the original corner, inset and
ink to release. Rerun the same command to verify and resume; keep originals and
Look unchanged. Exit 0 means all released, 2 means completed with holds to review,
and 1 means an invalid or incomplete run. Start with
npm run catalogue:release -- --help. Without --look, the fallback square size on
white is derived from the folder (the largest of 1000, 1200, 1600, or 2000 px no
longer than the 25th-percentile long edge of the originals); a supplied on-device
Look must use logos: remove. Use --dry-run to preview without writing, --recursive
for nested folders, or audit-set to inspect a folder first. Saved-Look and recorded
automation batches also run via npm run method and npm run automation:run. Advanced
listing/spec jobs can still run Prepare and the held-source Method handoff separately.

Held photos go to the person. Only if the owner asked you in this session to look at
them, add --review-pack NEW_DIR and read its 0-READ-FIRST.txt: opening that folder sends
the photos to your provider. Answer under your own name with --answers FILE --reviewer
NAME --owner-said "WORDS". Your picks are suggestions; a person accepts. If the output
names a page with the first accepts, tell the owner where it is. Never use
--person or catalogue:review --accept, never write a file for catalogue:review --answers
yourself, and never call such a photo Ready.

A photo that npm run method -- run holds for its outline can be shown to the tool, as a person
does in the app. The same rule holds: only if the owner asked you. npm run method -- show
--out RUN lists them. Add --photo PATH --pictures DIR, look at numbered.jpg and name the frame
that holds the whole product with --number N, or give --box in percent. Look at the draft; correct it
at most twice with --add or --remove. --finish makes the picture. Then look afresh, best twice and
in new words: is anything of the product missing, is anything left that is not the product, is the
edge clean all the way round? Say what you see with --keep. When in doubt
use --leave "WHY": a photo left to the person costs a minute, a wrong one costs their trust.

- Optional catalog correction: one folder per product to measured report.json and an HTML
  contact sheet. Run npm run catalogue:consistency -- --input DIR --out NEW_DIR.
  Then npm run catalogue:fix -- --report NEW_DIR/report.json --out OTHER_NEW_DIR
  writes deterministic local PNG candidates and an exact manifest. Read
  docs/manual/catalogue-consistency.md for target size/margins, source hashes,
  withheld corrections and exit 0/2/1. The commands run offline. Profiled CMYK JPEGs
  use local Python 3 with Pillow and LittleCMS.
- graphics:pack: approved local PNG/JPEG masters to exact sizes on white, full
  frame, no crop/upscale. Read docs/GRAPHICS_PACK.md for the manifest and limits.
- marketplace:batch: product segmentation, layout and marketplace checks. Read
  its script documentation; this changes product framing, not just image size.
- graphics:prepare and the other scripts/README.md pipelines: use their own
  input, review and verification contracts; do not silently normalize inputs.

For a wish about product photos that is said in words, a new background, a size,
a color, light, words or a logo, use npm run ask and read docs/agents/ask-cli.md.
npm --silent run ask -- guide prints how to look at a photo and how to write a
line of the photo library. npm run ask -- look --in PHOTO --out-dir DIR shows the
photo as a line counts its places, and npm run ask -- line "LINE" --in PHOTO --out NEW_DIR
runs your line in the closed box of the app. These, and recipes, show, run and
failed, ask no model, send nothing and cost nothing. Read NEW_DIR/run.json: a row
a photo, good, check or left. Never call a photo right whose row says check; say
what the row says. Exit 0 means all good, 2 some to look at or left, 1 it could
not run. Only if the owner asked you in this session: --say, which sends their
words and small pictures to their Claude, mend, --with key, and --yes together
with --most DOLLARS. Never write a recipe file or run.json by hand.

For an open editor, use the closed command surface from
src/lib/automation/recipe/commandManifest.ts. The generated discovery copy is
manifest/gimpshop-automation-tools.json; manifest/agent-capabilities.json picks
commands. Follow playbook/agent-playbook.md and validation/commands.md. There is
no generic shell/script authority inside that surface. CLI pipelines are a
separate, explicitly requested local-file path, not extra browser authority.

## Keep these promises

- On-device processing uploads nothing. Do not upload images, project files or
  words to a provider without the person's explicit visible choice and spending
  limit. Do not call a paid model/image service unless explicitly asked. A coding
  CLI's own authorized model session does not authorize an image service call.
  If a command asks how photos should be finished, never answer for the person:
  ask them. A run you start uses the answer they saved for that folder as it is.
  Add --paid-outline only when they asked for it in this session.
- Nothing changes an editor document without the person's action on that change.
  Previews write no History; one Keep is one History command with exact Undo.
  Adjustments remain non-destructive nodes. Never bypass publication checks.
- Credentials never ship or log. Preserve command ids, shortcuts and formats.
- Report and continue past independent refused items when the pipeline supports
  partial results. Record each failure, preserve inputs, and never label a partial
  batch complete. Stop dependent work on an invalid plan or uncertain side effect.
- Use deterministic output names and parameters, stable asset/target ids, sorted
  inputs and original-byte SHA-256 bindings. Reuse originals, not derivatives.
  Compare image bytes separately from time/path-bearing reports. Do not promise
  that reports containing timestamps are byte-identical.
- Never scrape panel DOM for results or use fixed-delay sleeps for readiness.
  Wait on resolved return values, events or a polled predicate with a deadline.
- Work only in the requested directory and output root. Do not modify the source
  repository, install packages, commit, push, delete stored data or start a server
  for a pipeline job. Stop every process you start before returning. No subagents
  are needed for the small headless recipe.

## Outputs and exit status

Use an existing private output parent and fresh child directories. Preserve
originals and prior runs. graphics:pack refuses even an empty existing destination;
write its input plan beside the destination, then use --out <output-root>/pack.
It saves manifest.json, report.json, proof.html, PNGs and completion/verification
receipts. Run its --verify command and check planned/completed/withheld counts.
A shell success alone is not proof all items succeeded.

Exit codes are command-specific: automation:validate uses 0 valid / 1 invalid;
graphics:pack uses 0 complete / 2 verified partial / 1 invalid or corrupt;
marketplace:batch uses 0 completed report (inspect per-image verdicts) / 2 usage or
fatal failure. Preflight uses 0 when at least one CLI can report a valid version,
1 when neither can; Node/pointer problems are advisory with remedies, not claims
of pipeline readiness. The headless supervisor returns the CLI code, 124 on its
timeout, 127 on launch failure, and terminates its process group on exit.
Capture stdout, stderr, wall time and exit status. Antigravity quota exhaustion
is nonzero with AGY_ERROR and status RESOURCE_EXHAUSTED on stderr; retain and
report that failure, never claim output equality when one run produced nothing.
