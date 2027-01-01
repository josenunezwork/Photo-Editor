# Creative Gates — what no check can hold for you

Mechanical rules live in checks: run `npm run verify:quick` after each change. Landings run fast
checks before merge and the full `npm run gate` on main after; changes touching spending, consent,
recipients, credentials, what leaves the device, deleting data, hosted code or a changed default keep
the full gate before merge and land one at a time (docs/adr/0219-draft-adr-land-first-verify-on-main.md). A red check means fix the change, never the check, test or
budget (except a test of the kinds § Tests says not to write: delete it). Playbooks: docs/agents/README.md. Batch image work: read automation-agent-kit/AGENT_RULES.md
in full first.

## Kept without exception
1. Nothing changes the document without the person's own action on it. A preview writes no
   History; one Keep is one History command; one Undo removes it.
2. On-device work uploads nothing. A photo or words go to a provider only by the person's
   explicit, visible choice, within their spending limit. Analytics, recents, history, recovery
   data and file handles never leave the device.
3. A model may not do more than a person may. The automation surface is closed and typed: no generic
   command-string, shell, browser, file or script authority. New agent authority or any consent-model
   change writes its ADR in the same change, saying what may now happen and what still may not.
4. Credentials never ship in a bundle, never reach browser code as `VITE_*`, never appear in logs
   or committed files.
5. Adjustments stay non-destructive nodes; only paint, crop and flatten write pixels, via History.
6. A command id, shortcut or saved format changes only as a deliberate migration.
7. A failing consent, budget, provider-absence, witness or quarantine test means your change is
   wrong. Never delete an `eslint-disable` comment (or its reason) to make lint pass.
8. Render in linear-light RGBA16F; no canvas-2D compositing or filters (`GIMP_ALGORITHMS.md`).

## Owner's word only
Pushing; deleting a person's stored data; changing what leaves the device by default; spending money.
The image service default is in ADR 0181 (docs/adr/0181-paid-image-generation-default.md).
Hosted, Supabase, billing and Cloud-backup work: read docs/DATABASE_ARCHITECTURE.md and
docs/HOSTED_DEPLOYMENT.md first.

## How decisions are made
- A draft previews; Keep applies at full size (ADR 0106). An engine result is keepable on
  arrival; a model's self-review is advice, not a gate (ADR 0107).
- Decide, record, continue: if an older rule blocks the better product and is not a kept rule,
  decide, write `docs/adr/draft-<lane>.md` in the same change saying who decided, and go on.
- A limit or a doubt in the engine ends no wish. With a person there, do it and tell the doubt; in a folder run, set that
  photo aside with the reason and go on with the others. Safety, privacy, money and an empty result still stop.
- A new limit (a cap, a threshold, a refusal) needs a written reason, a date and three unlike cases that show the need.
  Both are defaults: where one stands in the way of a better result, say so and change it.
- Both uses are first-class: one photo with Ask at the screen, and agents batch-processing
  catalogues from the command line. A screen change must not break or slow the batch path.
- A change to how a photo looks is judged on real photographs of 12 MP or more.
- Every user pays boot bytes: before spending them ask "can a user reach this yet?". Never exempt
  a feature category from a budget.

## How to work
- A lane owns a path from trigger to result; edit what lies on it and say so.
- Fix the class, not the citation: sweep the pattern's other users.
- Proof scales with risk: for the subjects in § Tests, a test that fails without the change; break-and-restore for guards on
  consent, spending, recipients, credentials, document publication and stored data; a real-browser
  look with real mouse and keyboard at 1440×900 (and 1280×720 if layout changed) for anything a
  person sees. Don't measure what the change could not affect.
- Before blaming anyone for a failure, reproduce it alone and at baseline in a throwaway worktree.
- Treat every claim in a spec or brief as a hypothesis; record deviations in the spec.
- In the large hot files make small edits and never reformat.
- Write no comment unless it stops a wrong edit that code, types and tests would not. No history, dates or numbers of decisions.
- Copy says things the way a person would. Delete destroys; Remove detaches.
- When a pin or menu diff appears, ask whether you meant to change identity or danger class.
- Plans, work orders, specs, reports and pictures of a check stay in `.tmp/`, never in git. A page goes into `docs/` only
  when somebody who uses the app or changes its code will look it up; first see whether one sentence on an existing page does.
- Lanes report their decisions; the integrator numbers ADRs and writes CHANGELOG [Unreleased]
  (what a person would notice) and PLAN.
- One writer per checkout; parallel work gets its own worktree; copy (never symlink) node_modules.
  In a shared tree never `git stash`, `git checkout -- <file>`, `git restore`, `git reset --hard` or `git add -A`;
  never rewrite `baseline-green-*`, `release-*` or `gate-green` tags.

## Names
- Name a thing with the word a person sees on screen (Adjust, Look, Bookmark, Filter). One concept, one word: a new
  word replaces the old one in the same change, and `docs/GLOSSARY.md` names the old word as not to be used.
- Name a file for what it holds: a component file for its component, a hook file for its hook. A file that only
  re-exports says so (`lazy…`, `index`); no file is named for something that lives elsewhere.
- Pick the name a new reader would type first, unique enough that one `git grep` finds the thing and only it: no bare
  common word (`open`, `current`, `workspace`), no `utils`, `helpers`, `parts` or `misc`, no history (`new`, `v2`, a lane name).
- A function that changes something, waits or throws starts with a verb; a boolean reads `is`, `has` or `can`; pairs
  match (`load`/`save`, `open`/`close`, `add`/`remove`).
- A rename is one concept per commit, moved with `git mv`, with its symbol, docs and glossary row; command ids,
  shortcuts, saved formats, storage keys, routes, public flags and looked-up `data-*` ids never change with it.

## Checks, lists and large files
- `node scripts/ready.mjs --fix` says in seconds what would stop a landing, and repairs the pins and size records it
  can. Run it while you work, not after a failed landing.
- Start-up code never imports a module that loads later, not even for one word or constant: put the shared piece in a
  small file both may import (`scripts/gate/boundary.mjs` names the import).
- No new hand-kept list, count or order: derive it, or let the compiler name the places to change, as `NOTICE_KINDS` and
  the store's slices do. A new check is static, takes under 10 seconds and names a real failure it would have caught.
- New logic for a file near its size record goes into a file of its own. Two lanes may share a large file by region:
  `node scripts/gate/lane-overlap.mjs <branch> <branch>` says whether they merge.
- A part few people open goes into a `menu-rare-*` chunk (`scripts/chunk-policy.ts`): it is stored soon after start-up
  instead of with the offline install, which has a ceiling.

## Tests
- Test what would lose work, money, privacy or trust if it broke: spending, consent and what leaves the device,
  credentials and security boundaries, stored data and file formats, Keep and Undo, saved and exported pixels,
  image maths, engine protocol checks, bundle budgets, and any non-trivial algorithm. Each fixed bug gets one
  regression test.
- Do not test wording, labels, class names, layout, DOM structure or menu order; do not scan source files for strings
  or imports unless a kept rule or a budget needs it; do not repeat a shared helper's test at each call site.
- A brittle test that a product change breaks is deleted, not updated. Prefer a case in an existing file to a new file.
- A test file takes under 3 s and asserts no real time: use small inputs, fake timers or counts. A longer timeout is no fix.
- When a promise needs the real cost (a whole pipeline or CLI run, full-size photos, a memory ceiling, every ordering), put
  only those cases in `<name>.heavy.test.ts(x)` beside the fast file; ordinary, related and fast runs leave them out.
- `npm run test:heavy` runs them all: nightly and in `gate:full` before a release. A landing runs
  `npm run test:heavy -- --changed <base>`: the heavy files that changed, or that cover a changed file.

## Before you stop
Run `node scripts/ready.mjs --fix` before saying a branch is ready; it must exit 0.
`verify:quick` is green, or you say plainly that it is not. Everything you started is stopped.
Report what changed (file:line), what you saw, what the code contradicted, what is undone, and
what you did not verify.
