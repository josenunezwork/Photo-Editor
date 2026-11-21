# ASK6 — uncluttered Ask

READ FIRST: `AGENTS.md`, `PLAN.md` (Open work, "Simpler UI programme"), then `.codex/ask1-first-screen.md` …
`.codex/ask4-engine-experience.md` (with its ASK5 addendum) and
[ADR 0097](../docs/adr/0097-engine-connection-for-the-tab.md). Lanes touching `src/ui/automation` also read
`docs/agents/automation-contracts.md`.

Owner direction, 2026-11-12: Ask and the image engine feel cluttered; do the six changes below, in parallel lanes.

## Why

Measured in the running app (development build, sample document, Ask open, 1440×900):

- Nine elements sit above the request box before a first request: title, "This Photo", a full-width **Show Editor
  Panels** button, **More Options**, a status sentence, the engine pitch with **Set Up the Engine**, a picture of
  the photo that is on the canvas beside it, **Advanced Details**, and the seven-layer notice with **Flatten Image**.
- The Ask region mounts 47 buttons, 24 inputs and 9 disclosures.
- The engine's setup is 392 words and 11 inputs. It has a second request box, says "No photo selected" under a
  header that says "This Photo", and explains sharing twice (**What Is Shared**, **Sharing and Allowance**).
- A running or finished request shows its result twice (over the photo, and in the panel's compare view) and stacks
  spend, recovery, outcome, progress, an attempt strip and a Details disclosure with about eight more blocks
  (`GeneralImageTaskPanel.tsx`, the task-view render).
- Three names for one assistant reach the user: Ask, Image Engine, Agent Run (the panel flashes "Loading Agent Run…").

## Goal

A person opens Ask, sees a box and a few starting points, types, and gets the result on the photo. Everything else
is one step away, said once. Reach this as closely as the existing rules allow and report what you could not reach.

## The six changes and their lanes

Four lanes, because changes 2–4 are the same file. Each lane works only in its own worktree and its own files.

| Lane | Changes | Owns |
| --- | --- | --- |
| **A — first screen** | 1, and 5 inside Ask | `src/ui/automation/agentRun/creative/**` |
| **B — setup** | 2, 3, 4 | `generalImage/GeneralImageSetup.tsx`, `generalImageSetupCopy.ts`, `generalImageSessionSetup.ts`, `GeneralImageTaskEntry.tsx`, `GeneralImageTaskHost.tsx`, their other setup-only helpers, and in `GeneralImageTaskPanel.tsx` only the state, handlers and render of the before-a-task (idle/setup) view |
| **C — running and result** | 6 | In `GeneralImageTaskPanel.tsx` only the render of a started task (question, progress, result, Details); `GeneralImageProgress`, `GeneralImageCompareView`, `GeneralImageCanvasResult`, `GeneralImageCanvasProgress`, `GeneralImageActionBar`, `generalImageCopy.ts`, `generalImageActionCopy.ts`, `generalImageCanvasResultCopy.ts` |
| **D — names and exits** | 5 outside Ask and the engine panel | `src/ui/layout/AppShell.tsx` (the lazy-load label only), `agentRun/run/AgentRunDeferredSurface.tsx`, the command registry and its generated artifacts, `docs/GLOSSARY.md` |

All paths under `generalImage/` are `src/ui/automation/agentRun/generalImage/`. Each lane also owns the unit tests
beside its files. B and C share `GeneralImageTaskPanel.tsx`: stay inside your region so the two branches merge by
line; do not reformat, reorder imports or rewrap lines you are not changing.

### 1. The box is the panel (A)

Before a first request Ask shows: its header, a short row of starting points, the request box and its send button.
Nothing else is visible without an action.

- **Show Editor Panels** becomes an icon button in the header with the same accessible name and behaviour.
- The picture of the photo is not shown while the canvas is visible beside Ask. Keep it where Ask covers the canvas
  (narrow layouts), if that is how the layout behaves today.
- Blockers answer a request; they do not precede it. The many-layers notice with **Flatten Image**, and the engine
  not being connected, appear in the conversation area after the person sends (their words are kept in the box or
  shown as the pending request), each with its one button. A blocker that makes every request impossible may show
  one quiet line under the box.
- **Clear Unsent Words** shows only when the box has text.
- At most one collapsed disclosure remains (**More Options**), below the box. **Advanced Details** folds into it.

### 2. No setup page (B)

- With a connection kept for the tab, or a token offered by the engine's own link (ADR 0097), connect without
  showing a form. Do not weaken ADR 0097: no connection without the engine's token, no probing of ports.
- Without one, show a single status line: a dot, "The engine is not running", the command to start it
  (`npm run engine`) and that the link it prints opens Ask connected; a small **Enter Address** control reveals the
  address field as the fallback.
- When the request arrives from Ask's box there is no second request box.
- The photo is the open photo. "No photo selected / Use Current Photo" goes; the send or start click is the
  explicit capture action. ASK5 recorded "photo capture stays an explicit action" as an existing rule: find its
  source (ADR, test or comment). If the rule forbids capture on the start click, keep one capture control and say so
  in your report rather than breaking the rule.

### 3. Options on the box (B)

Reference, mask and selection become a compact row of attach controls beside the request (accessible names kept),
each opening its existing control. The spending limit and pace keep their defaults and move into one collapsed
**Limits** row. No option changes its default or its meaning.

### 4. Consent once (B)

One sentence says what leaves the computer and one remembered toggle per existing checkbox follows it. The full
wording sits behind a **What Is Shared** disclosure, and each fact is stated once. Every fact the two current
sections state must remain reachable; what is shared, when, and every default stay exactly as they are. If an ADR
pins wording, keep the pinned wording inside the disclosure and name the ADR in your report.

### 5. One name (A, D; B and C inside their files)

The person sees **Ask**. Preferred words: *request* (not task or assignment), *engine* (not worker), *attempt*
(not candidate), *spending limit* (not allowance or reservation), *previews of your photo* (not visual evidence or
computed maps). Do not rename identifiers, protocol fields, persisted keys, test ids or command ids.

- D: the lazy-load labels say "Loading Ask…" when Ask is what is opening. The command palette offers the
  routes that now sit inside the panel — the older Agent Run workspace, **Edit a Collection**, **Methods Used** —
  each with the guard its button has today. Adding a command follows `docs/agents/spec-authoring.md` §4 (parity
  tier and rationale in `agentCommandParityDecisions.ts`) and the regenerate-never-hand-edit rule. If a route
  cannot be reached from a command without code in another lane's files, add nothing for it and report the exact
  function you would need exported.
- A and B keep their in-panel exits (inside the one collapsed disclosure) this round. The orchestrator removes them
  at integration once D's commands are proven.
- Retiring Agent Run or the on-device route is not part of this round.

### 6. The result lives on the photo (C)

- While a request runs, the panel shows the current stage in plain language, elapsed time, and **Stop**.
  The closed **Details** disclosure holds exact spending, allowances, and receipts.
- When a result is ready and the layer over the photo is mounted, the panel does not repeat the before/after
  compare: it shows the plain headline and **Details**. **Keep**, **Try Again** and **Discard** stay reachable by
  keyboard and by assistive technology exactly as now. Where the layer over the photo cannot mount, the panel keeps
  its compare and actions.
- The attempt strip shows only when there is more than one attempt.
- Spend, recovery detail, methods, region status, review basis, the ledger, diagnostics, local findings and the
  timeline all live inside the one **Details** disclosure. A failure, a refusal with its next step, and a question
  that needs an answer are never hidden inside it.
- `canKeepGeneralImageSelection` and every rule about what may be kept are unchanged.

## Constraints for every lane

1. Presentation and routing only. No change to the worker protocol (`general-image-v13`), what is sent to a model or
   service, consent defaults, spending defaults, persisted records, or the standalone build's lack of an engine
   (ADR 0046, ADR 0090).
2. Work only in your worktree; `pwd` before the first edit. Do not start a dev server or any Playwright run. Do not
   run the complete unit corpus or `npm run gate`.
3. Do not edit `PLAN.md`, the changelog, `.codex/**`, `tests/e2e/**`, or
   `scripts/featureProjects/workingSet/editor-source.json`. The orchestrator owns those.
4. Do not delete an `eslint-disable` comment, weaken a test, or delete a test whose behaviour still exists. A test
   that pins removed presentation is rewritten to pin the new presentation.
5. Treat every claim in this spec as a hypothesis (spec-then-falsify). Where the code disagrees, build what is true
   and put the deviation in your report with file:line.
6. Commit on your lane branch with explicit paths (`git add <path>…`, never `git add -A`). Commit only after
   `npm run verify:quick` is green and the unit tests beside your files pass.

## Acceptance (each lane)

`npm run verify:quick` green; focused `npx vitest run <your test files>` green; one or more commits on the lane
branch. The orchestrator then merges A, C, B, D in that order, removes the in-panel exits, re-pins the working set,
updates the browser specs the lanes name, checks the merged tree in the browser, and runs `npm run gate` once.

## Report (each lane)

Commits; what changed for each numbered item; every deviation with file:line; counts before and after for your
surface where you can measure them in a unit test (visible buttons, inputs, disclosures, words); every
`tests/e2e/**` file that pins a string, role or test id you changed (grep, do not edit); anything left undone and
why.
