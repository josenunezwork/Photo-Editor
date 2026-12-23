# ADR 2048 — Draft: package order, network doors and giant files are held by a check

Status: draft (lane cx/mb-f0-edges, Stage 0 of the foundations plan). Decided by the lane under the owner's delegation.

Context: imports between folders had one lint rule, nothing noticed a new network call or key name, and the largest files
grew without limit. A reviewer had to see each of these.

Decision: `npm run edges:check` (`scripts/gate/edges/edges.mjs`) compares the whole tree with records of today's state.
It runs in `verify:quick` and the gate. The eslint rule `edges/structure` runs the same code per file, so a landing, which
lints only changed files, meets it before merge.

- **Order.** `layers.json` puts every folder of `src/` in one of 14 ordered layers, and `scripts/` in `tools` or
  `research`. A file imports its own layer or lower. Scripts use `src/` only up to `runs` (batch jobs), never the screens;
  tools never import research; `src/` never imports `scripts/`.
- **Type-only imports count.** A type that points up still ties the two folders together. The record keeps the kind, so a
  recorded type import may not become a runtime one.
- **Network doors.** `fetch`, sockets, beacons, Node network modules, provider packages, provider hosts and provider key
  names appear only in the files under `network/`. So do any other outside address in a string (an image, script, link or
  import), leaving the page (`window.open`, `location`), and calls on the hosted client. Each line has a gate, one of the
  names in `network.json` that say what must be true before anything is sent, and a reason. A new door needs a review of
  what leaves the device, then its own line, written by hand.
- **Reasons are kept by hand.** `--shrink` and `--record` copy each gate and reason unchanged and only drop uses that are
  gone. Neither adds a file or a use, so after a merge with main the check names each new door and someone writes its line.
- **Size.** A file over 2,000 lines may pass its recorded size by at most 20 lines, so a small fix lands; a new
  file gets the same 20 over 2,000. The record never rises, so the 20 lines are shared by all later landings. The record follows once a
  file is 100 lines smaller; the slack keeps two lanes that each trim a little from meeting in the record.
- **Records only shrink.** Import and size records may not grow against main, by total, so a moved file can carry its
  lines along. `npm run edges:check -- --shrink` removes what is no longer needed, and `-- --record`
  re-records the tree; once main has records it writes nothing if they would grow. When the commit the branch left main at
  cannot be found, the check fails rather than pass unmeasured.

Added on main between the first record and landing: ten wrong-way imports in seven files. The check was not on main yet, so
they are recorded as existing debt like the rest. None comes from this lane.

- `src/lib/library/projectLeftovers.ts` ->
  `src/lib/automation/project/jobs/batchResultPreviews.ts` (dynamic),
  `src/lib/automation/project/jobs/database.ts` (dynamic),
  `src/lib/automation/generalImage/programMemoryStorage.ts` (value)
- `src/ui/layout/ScheduledRunsSeat.tsx` ->
  `src/ui/projects/scheduledRunStart.ts` (dynamic)
- `src/lib/shell/askSetFixRequest.ts` ->
  `src/lib/automation/agent/creativePartner/setRequestCompiler.ts` (type),
  `src/lib/automation/agent/creativePartner/measuredPhotoCorrection.ts` (value)
- `src/lib/automation/recorded/recordedCompile.ts` ->
  `src/lib/automation/generalImage/cpuAdjustmentOps.ts` (value)
- `src/lib/automation/recorded/recordedFromHistory.ts` ->
  `src/lib/automation/recipe/lookArea.ts` (value)
- `src/lib/platform/archiveLimits.ts` ->
  `src/lib/image/colorProfile.ts` (value)
- `src/ui/projects/catalogue-check-lazy/consistencySession.ts` ->
  `src/lib/hosted/localPrivacy.ts` (value)

Follow-up: move the shared parts of these ten down a layer and drop their rows, `projectLeftovers.ts` and `archiveLimits.ts`
first.

`src/lib/run/`, a new folder on main, is placed in `kernel`, the lowest layer: its files import only each other.

Limits: this finds a door opened in the ordinary way; it blocks nothing. For the web build the real enforcement is the content
security policy (`src/lib/security/cspPolicy.ts`), which limits requests, images, scripts, workers, frames and forms. It does
not limit where the page may navigate, so that is a recorded use here. Scripts, the engine and the desktop's main process
have no such policy. Known gaps:

- An address, module name or member name held in a variable: `image.src = url`, `import(url)`, `new Worker(url)`,
  `const w = window; w[name]`. Also code held in a string.
- Child processes. The planner and judge command-line tools (`claude`, `codex`, `agy`) started by the engine, the evaluation
  scripts and the desktop app send prompts and pictures to their vendors, and `curl` would not be seen either.
- Libraries that fetch what they are given: `@litertjs/core`, `@jsquash/jpeg`, `libheif-js` and `@supabase/supabase-js`.
  Their call sites are listed today, but only because those files also hold a door this check knows.
- Tests, fixtures, held-out files, Python, `supabase/` and vendored files in `public/` are not read.
- A gate is a reviewed claim, not a proof: nothing tests that the code still asks before it sends.
