# CP19 native browser upgrade and compatible rollback experiment

This experiment builds the unmodified standalone application at a candidate revision and at the
compatible rollback `24a74ead`. The candidate defaults to the tree the script runs in (override
with `CP19_CANDIDATE_SHA`). The observations below are tied to their recorded revisions; they do
not establish current compatibility. The rollback is schema-five compatible; a schema-four binary
must fail with `VersionError`. The separately bundled `fixtureProbe.ts` is test-only and is never
included in either application artifact.

Run `node experiments/cp19-rollback/build-fixtures.mjs`, then `npx playwright test --config experiments/cp19-rollback/playwright.cp19-rollback.config.ts --list` and the same command without `--list`. `CP19_SKIP_APP_BUILD=1` rebuilds only the probe bundles. The artifact matrix is a separate pair: `node experiments/cp19-rollback/build-final-artifacts.mjs`, then `npx playwright test --config experiments/cp19-rollback/playwright.cp19-artifacts.config.ts`. Strict TypeScript for the whole experiment is `npx tsc -p experiments/cp19-rollback`; lint is `npx eslint experiments/cp19-rollback`. Both application artifacts are served serially at one origin, with Chromium service workers blocked solely to force the selected artifact rather than a previously installed cache. Each build's actual SHA is recorded in the evidence. Coordinate the browser slot with the other native verification lanes.

The browser seeds native IndexedDB Library/Jobs version-four stores and two editable 2×2 native snapshots (head plus distinct saved history) in the unchanged tile database. It checks legacy project, example, memory-event and historical Jobs records through upgrade, writes a current named direction and canonical idle series record through candidate production APIs, reloads, and then boots the older compatible application. Rollback inspection and collection must retain unknown new series envelopes without activating them. Future context remains stored and returns an explicit refusal. The actual rollback project UI opens the retained saved-history snapshot.

Evidence is written to `/private/tmp/cp19-rollback-evidence`: full structured data/digests, actual artifact SHAs, browser version, request/write observations, runner results, and Hub/native-history screenshots. Source/probe inspection is distinguished from public UI actions. No providers are called, no project content leaves localhost, and no production files are edited.

## Observed qualification — 2026-09-06

Passed one serial Chromium 149.0.7827.55 scenario, zero retries, 1.9 s test / 2.4 s runner. Both standalone `npm run build` runs passed on Node 26.3.0. Experiment ESLint, strict TypeScript checking, collection and diff checking passed. One initial runner setup attempt exited before launching Chromium because its server command used a repository-relative path from the configuration directory; the final configuration uses its own directory correctly.

- Candidate: `389e96d82a559df8117fe2cebbcebc5fed13986d`.
- Compatible rollback: `24a74ead3361953b44a6df21ce806674430cd5dc`.
- Native Library and Jobs versions advanced 4 → 5; tile database remained version 2. Both old version-four openers returned `VersionError` afterward.
- Native project head and historical snapshot remained editable, with distinct composite digests preserved across candidate save/reload and rollback boot. All native tile-store content retained digest `33480fc30928bef5c68549b787e9a1b723978b49149c7e7a887d612522890465` in this run. Project version records, legacy example/PNG, memory event, and historical Jobs records were retained.
- Candidate production APIs saved an example, named direction and canonical idle series preparation record. Reopening did not advance its work counters, create jobs or append execution events.
- Rollback reported the newer series envelope as one unknown record: `writesEnabled: false`, `influenceEnabled: false`, `overLimit: null`. Its entire row survived both initial boot and explicit inert garbage collection. This proves conservative retention, not understanding of the new `revision` field.
- An explicitly injected future context payload remained byte-for-byte present and returned `{ code: 'refused', reason: 'corrupt-store' }`; legacy example reads remained ready. This is the production storage API's truthful unavailable disposition, not a claim that an unavailable-context message was mounted in the old app UI.
- Initial rollback boot had no user action or mutation probe before readonly inspection. Observed cross-origin requests and browser POST/write requests were both zero; all retained job/series data stayed unchanged. After that check, real project UI clicks opened the saved historical snapshot in the native editor. The reviewed screenshot shows the four colored pixels and its native layer.

The full structured receipt and screenshots are local at `/private/tmp/cp19-rollback-evidence`. These native IndexedDB fixtures use synthetic tiny photos and intentionally inert historical Jobs records. They qualify storage fidelity and native reopening, not photographic quality, performance, execution of a legacy queued job, every historical schema variant, mounted context UX, or service-worker rollback behavior. Service workers were blocked to force loading each selected unmodified artifact at the same origin. No complete release or Node 24 qualification is implied by this bounded run.

## Observed qualification — 2026-09-07 (candidate `c1358b64`)

Re-run on the gate tree `0a9a1677` with this experiment's own commits on top. The candidate is now
the tree under review rather than a revision frozen into `build-fixtures.mjs`; the rollback target
stays the documented compatible build `24a74ead`. Node 24.20.0, Chromium 149.0.7827.55, one worker,
zero retries. Root's serialized final gate had finished before any build started; no build here
overlapped another.

### Artifact matrix

Four artifacts built into `/private/tmp/cp19-final-artifacts-output` and served at 4239–4242. The
fourth is the Agent-disabled configuration (`GIMPSHOP_AGENT_RUNS=0`), standalone in every other
respect so the flag is the only attributable difference. Hosted configuration is synthetic and its
browser services are locally route-controlled; no hosted service and no provider was contacted.

| Artifact | privacy inspection | key-shaped literals | provider endpoint strings | install precache | Ask |
|---|---|---|---|---|---|
| standalone | passed (standalone policy) | 0 of 203 emitted files | 0 | 78 URLs, no `agent-lazy/` | Hub + editor, model route disabled |
| hosted | passed (hosted policy) | 0 of 209 | 0 | none (kill-switch worker) | Hub + editor, model route disabled |
| agentic | passed (agentic policy) | 0 of 203 | 3 (`_headers`, `index.html`, one `agent-lazy` chunk) | 78 URLs, no `agent-lazy/` | Hub + editor, model route enabled |
| Agent-disabled | passed (standalone policy) | 0 of 199 | 0 | 78 URLs | absent everywhere |

The credential grep reads `KEY_SHAPED_LITERAL` and `PROVIDER_BROWSER_TRANSPORT` out of
`scripts/inspect-client-privacy-dist.ts` at run time rather than transcribing them, so the scan
cannot drift away from the rule the build enforces. `npm run privacy:inspect:dist` (standalone,
Agent-disabled, and hosted policies) and `npm run agentic:inspect:dist` were additionally run by
hand against these four directories: all four passed.

Nine browser cases passed in 30.3 s. Ask opens from both the top-bar shortcut and the Hub in all
three Agent-enabled artifacts, with no document or History change across either opening and zero
provider egress. The agentic artifact's BYO-key disclosure reports "No key stored" and an empty
`providerKeys` store until the operator saves a key through the shipped write-only field, after
which it reports one stored key and the field reads back empty. The Agent-disabled artifact has no
Hub Ask control, no top-bar shortcut and no `editor.window.agent-run` in the command catalog, while
`editor.window.creative-studio` and the whole project route stay available.

### Offline outcomes (standalone artifact, real service worker)

- **Warm.** With the on-demand Ask segment already fetched, an offline reload boots the shell,
  reopens the sample document and opens Ask with its provider boundary intact.
- **Cold.** With the segment never fetched, an offline Ask open stops inside
  `AskWorkspaceLoadBoundary`: "Ask Could Not Load" with no retry or reload control, no escalation to
  the app-wide preload boundary, and the editor, its seven-layer document and an unsaved flip all
  still present and unchanged. Back to Editor is focused and returns without loss. This mirrors the
  shipped suite's pin against the served artifact rather than the dev server.
- **Library.** Offline project creation, document save and post-reload reconciliation all work, and
  the `library-maintenance` chunk is install-precached in every non-hosted artifact.

### Defect found and fixed: offline project delete is refused

The 2026-09-07 run found offline **delete** refused. `deleteProject` →
`libraryMaintenance.deleteProjectWithTileIntegrity` →
`automationJobsDatabase.captureSeriesDraftCleanupV1` awaited
`@/lib/automation/agent/creativePartner/series/seriesPersistence`, which `vite.config.ts` pins
into the `agent-project` chunk and therefore emits under `agent-project-lazy/` — a root
`buildPrecacheManifest` deliberately excludes from install precache. That `await import(...)` was
unguarded, unlike the sibling `./projectDocuments` import on the same path, so offline the fetch
rejected, the confirmation dialog showed `Failed to fetch dynamically imported module:
…/agent-project-lazy/agent-project-*.js`, the delete never committed and the project row survived.

Lane `offline-delete` guarded that import. When it rejects, the capture returns an identity-only
`series-draft-cleanup-deferred-v1` descriptor bound to the deleted project incarnation; the Library
journals it in the same transaction as the row delete and reports the existing typed post-commit
`ProjectDeletionCleanupPendingError`, so the delete commits and the sidecar cleanup becomes an
explicit retry through the shipped Project cleanup notice. No chunk routing changed: the standalone
precache is still 78 URLs with no `agent-project` entry. `ask-artifacts.browser.spec.ts` now states
the positive claim, qualified on a served standalone artifact built at `ca890bca` and shown red
against the pre-fix artifact `e9fd3d56` (the Delete Project alertdialog stays open there).

### Schema-5 rollback

Candidate `c1358b64414b0717bc90024f049ee99d040be8e3`, compatible rollback
`24a74ead3361953b44a6df21ce806674430cd5dc`. One serial case, 1.8 s. Library and Jobs advanced 4 → 5,
tiles stayed at 2, and both version-four openers returned `VersionError` before and after rollback.
The candidate additionally wrote its **new** context rows through its own production API — a named
direction that owns the preview it created, producing a `context-owned-preview` claim and the
`lifecycle` row, neither of which exists at the rollback revision. Those writers live in a
candidate-only probe entry (`candidateProbe.ts`), because importing them from the shared probe would
fail the rollback probe's build. After booting the older artifact the retained
`creativeContinuity` rows were three `context-record`, one `context-owned-preview`, one
`context-state` and the `lifecycle` row — byte-identical to the candidate's, unread. The injected
future context payload still returned `{ code: 'refused', reason: 'corrupt-store' }`, the unknown
series envelope survived explicit inert collection with `writesEnabled: false` /
`influenceEnabled: false`, zero external requests and zero browser writes were observed, and the
real project UI reopened the retained native history snapshot. Receipts and screenshots:
`/private/tmp/cp19-rollback-evidence`.

### Mutation audits

| # | Mutation | Result |
|---|---|---|
| M1 | Append `sk-` + 28 chars to `assets/library-maintenance-*.js` in the standalone artifact | `privacy:inspect:dist` fails with "embeds a provider credential"; the rule recorded in `matrix.json` is byte-equal to the build's and flags the same file; restored to sha256 `0ffb7966…`, passes again |
| M2 | Point the Agent-disabled case at the standalone origin | red: `[data-hub-open-ask]` expected 0, received 1 |
| M3 | `setOffline(false)` in the cold-offline Ask case | red: "Ask Could Not Load" region never appears |
| M4 | Serve the pre-fix artifact `e9fd3d56` where the guarded build belongs | red: `getByRole('alertdialog', { name: 'Delete Project' })` expected 0, received 1 — the delete is still refused there |
| M5 | Serve the candidate artifact where the rollback belongs | red on the documented rollback SHA pin |
| M6 | Stub out `saveProjectDirectionWithExampleV1` in the candidate probe | red: zero `context-owned-preview` rows |

Every mutated file was restored byte-identically (sha256 checked before and after).

### Boundaries

This matrix qualifies artifact composition, Ask's entry points and provider boundary, the offline
outcomes named above, and one bounded storage rollback. It is not a release gate: it does not run
the bundle budget, the full Playwright suites, any hosted service, any provider call, or any
deployment. The hosted artifact is built from a synthetic configuration. CP18 owns the canonical
artifact suite.
