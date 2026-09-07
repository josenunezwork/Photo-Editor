# Creative Partner — Claude continuation handoff

## Start here

The user asked Codex to reimagine GIMPshop Web's agentic harness, plan the complete UI/UX in parallel waves, then **implement until finished**. The user has now paused Codex because of usage limits and requested this handoff to Claude. Continue the existing implementation; do not restart planning or declare the program complete after a small useful slice. Use parallel agents with non-overlapping ownership and an integrating owner. No push, deployment or live provider call has occurred.

**Integration worktree:** `/private/tmp/creative-partner`  
**Integration branch:** `codex/creative-partner`  
**Last product/test checkpoint before this handoff:** `ad6ec06ad67071b7dcf1c9191435587c494f6a7c`  
**Planning baseline:** `3e291cfec22fbade743ac64ef8afd61fd05b942c`  
**Original checkout:** `/Users/josenunez/Projects/Photo Editor`, clean on `codex/creative-partner-plan`. Leave that checkout and unrelated CC/TSP worktrees alone.

The integration branch and lane commits share the original repository's Git object store. Use `git worktree list --porcelain`, `git status --short`, and `git log` before continuing. Do not blindly merge agent branches: they contain duplicate dependency cherry-picks and sometimes explicit failing WIP. All Codex lanes were told to stop; verify processes before restarting test servers. Do not delete `/private/tmp/cp*` worktrees or evidence directories. These paths contain valuable native/browser receipts.

Read these files from the integration worktree, in order:

1. `AGENTS.md` and `CLAUDE.md` in full, then `PLAN.md`.
2. `.codex/north-star-creative-partner.md` — product promise and full definition of done.
3. `.codex/cp0-contracts-and-decisions.md` — accepted boundaries and ADR decisions.
4. `.codex/cp1-ask-experience.md` — detailed user journeys, modes, layout, copy, focus and mobile behavior.
5. `.codex/cp2-runtime-and-capabilities.md` — operations, runtime, resources and evidence.
6. `.codex/cp3-context-series-and-migration.md` — storage, context, series, Activity and retirement.
7. `.codex/cp4-execution-and-verification.md` — CP00–CP19 packets, waves, ownership and gates.
8. `.codex/cp-execution-ledger.md` and `.codex/cp-ownership.json` — actual implementation/evidence and exact file reservations. Earlier chronological entries are historical; this handoff is the stopping state.

ADRs 0080–0085 are accepted for this implementation. Root owns shared integration, build routing, ADR/PLAN/changelog/index changes. Every other exact file owner is in `cp-ownership.json`. Reassign ownership explicitly before overlapping edits. The user wants a coherent, polished experience and expects actual public/native proof, not a collection of unmounted components.

## What is already integrated

- Persistent Ask entry from Hub/editor, inert draft transfer, no-photo entry, composer preservation through manual panels, explicit guarded advanced Agent Run fallback, and a hidden-recipient guard preventing legacy inbox consumption/focus theft.
- Three involvement modes and bounded scheduler/accounting. Modes control participation, not publication, sharing or execution authority.
- Seven ordered photographic native operations, whole-photo/local continuation, repeated Keep and native Undo/Redo. All seven have 3 MP S0/S2/S3 native evidence on both backends. S2/S3 are explicit admitted existing-graph subsets, not arbitrary layers/groups.
- Private native masked backdrop strategy with ordered overlapping regions, refinement/removal and resource/history leases. Only small native cases are qualified; 3 MP region and frozen protection promotion remain pending.
- Local taste comparisons, exact supported borrowing/veto helpers, evidence/revision policy, provider sharing controls and bounded request transport. The public model interpreter still needs one host connection described below.
- Library v5 context, Jobs v5 series drafts, exact storage admission/revocation, compatible rollback, cleanup, create-only snapshots, native series preparation, exact subset publication, and separate immutable Put Back records.
- Context selectors, saved-direction capture/rename, explicit project veto saving, return cards, exact native/provider context ticket binding and consumed-context projection. Some live preference and project Forget actions remain unimplemented.
- Explicit manual History demonstration with native absolute-value reconciliation and no duplicate history mutation. Its next-request composer rebind remains a demonstrated UI defect.
- A real app-lifetime Series runtime helper and controlled Series workspace exist. The actual Series launcher and general Activity entry are not yet mounted.
- Scalar/array property slider keyboard gestures now create correct native History entries. This was a real existing accessibility defect; tests use actual Radix controls and editor History, with all eight regressions failing against the old source and passing after the fix.
- Actual Compositor capture leases and incremental native SHA preserve exact raw bytes without an extra full texture copy. These are not yet joined into all production adapter proof paths.

Recent lane commits already cherry-picked into root (do not replay them):

| Lane original | Root commit | Outcome |
|---|---|---|
| `dc43fcbd` | `8f41459e` | Final context-held synchronous native publication |
| `60d591d3` | `af1468e5` | Actual Context host join |
| `e8433b6a` | `43b6e5b5` | Canonical source-bound series color intent |
| `b85e9a15` | `d2381a85` | Explicit project/example Series workspace mount component |
| `31913adc` | `b5972875` | Manual demonstration exact-success callback leaf |
| `2aceea25` | `4acaef7b` | Actual model intent interpreter |
| `869572df` | `d8e13efa` | Prepared cross-tab Context and sharing Cancel browser cases |
| `26027bb8` | `cc1e8ebc` | Property slider keyboard/native History fix |
| `c650fbb1` | `0bef34fc` | Rename/veto/context availability and no-photo navigation fixes |
| `f853e205` | `025db84a` | App-lifetime Series helper and exact consumed-context projection |
| `3659219f` | `b31eb718` | Prepared, **unrun**, 3 MP masked native cases |
| `393bc71b` | `ad6ec06a` | Prepared, **unrun**, actual product scale/lifecycle harness |

## First implementation wave after resuming

The shortest useful wave connects already implemented behavior, while independent native/storage work continues.

### 1. Finish shared host connections

Primary files are `src/ui/automation/agentRun/creative/partner/CreativePartnerWorkspaceHost.tsx`, private Canvas host files under `src/ui/canvas/agent/partner/`, and the owned provider host. Locate actual symbols rather than relying on old line numbers.

1. **Manual demonstration:** bind `DemonstrationHistoryPanel.onDirectionReady`. After explicit successful Use This Direction, guard the captured session against `sessionRef.current`, preserve text, and replace only draft context with `live.client.getView().inputContext`. Never clear or submit words. The public test reaches native adoption and then fails because preserved words retain the old source and Change Direction stays disabled. CP16's callback already suppresses refused, stopped and replaced reviews.
2. **Model interpretation:** pass `interpretCreativeAssignmentForModelV1` from `intentCompiler.ts` through the provider host's `interpretModel`, then apply the same checked Context projection. Without it, public requests use mechanical local acceptance and the semantic-advisory revision predicate is unreachable. Test wording is “Make it warmer.” The strict mocked wire scenario is proposal temperature 180 → uncertain review → revision 100 → supports review, with exactly four requests and one bounded revision.
3. **Context acknowledgment:** consume CP03's explicit install result once its canonical interface is integrated (WIP below). Current implementation infers success from parsed input/noncommitting state/viewRevision. Keep the original private ticket on `unchanged`; accept only actual installed/unchanged outcomes. Do not treat a generic view change as installation.
4. **Series mount:** connect an explicit Review a Series action to `getCreativePartnerSeriesRuntimeV1()` and mount `SeriesWorkspaceMount({runtime,onReturn,contextSelection?})`. It starts with empty explicit Project/Saved Example choices and must not Prepare on mount. The helper survives Ask/legacy/navigation, protects current and inactive linked document tabs, and stops/disposes on page departure. Add a real saved Activity entry after reload, independent of having a newly kept template/controller.
5. **Context actions:** supply `onUseWrittenIntentionForEdit(text): boolean` through the actual coordinator. Supply compared-choice remembering only with actual inspected comparison provenance; the backend rejects fabricated/missing events. Add the reviewed Use as Project Instruction exact-diff shortcut. External tray references are currently honestly inspection-only: the provider's existing `reference` image is the immutable before/after pair, never silently replace it with an uploaded tray image.
6. **Optional workspace load failure:** complete CP17 WIP and wrap the AppShell lazy workspace boundary so a cold offline failure leaves the editor and unsaved work usable. Module-scope React.lazy caches a rejection; do not offer a fake Retry or force unsaved reload.

### 2. Native protection and scale

Resume CP02 WIP in its isolated worktree. The last actual matrix is **14 pass / 2 fail**, both failures at `Preparation 5: proof-unavailable` in new frozen-protection cases. Reference freezing itself succeeded. Do not enable protection or call it qualified. Fix proof correlation/algebra using the independent reference and exact mask semantics; keep all earlier passing native/history cases.

The streamed production join is still missing: replace initial-source and whole-photo candidate full-frame SHA captures with actual `openCreativeNativeCapture`, tile read/currentness/release and `digestCreativePartnerNativeSourceV1`. Keep existing 3 MP admission during qualification. Manual/provider captures, region proof and frozen-reference history still hold full arrays and need honest independent accounting. Qualify actual 12/24 MP Keep/Undo/Redo, cancellation and twenty cycles before raising source tiers. The new `onDisplayedPreview` WIP reports actual displayed full-resolution pixels before proof; it is not a cheaper reduced-resolution render and cannot create Keep authority.

An independent review also reproduced a small final-wrapper lifetime bug: `withPublication(action) { queueMicrotask(action); return undefined; }` still calls the action after a synchronous wrapper returns because the exact command unconditionally awaits the return value before closing. Fix both `agentExactStoreCommand.ts` and native Keep's analogous wrapper: close immediately for synchronous return, await only asynchronous results, preserve actual native settlement. Current CP12 production wrappers call directly inside the transaction; no production bypass was demonstrated. Add the microtask regression, not merely a callback after the whole command resolves.

### 3. Series neutral/color inspection and public flow

Join CP14's source inspection/color adaptation WIP with CP15's neutral picker WIP, using already-integrated `SeriesTargetColorIntentV1`. Inspected source head/digest/pixel rectangle must remain exact. Complete neutral assessment, preserve-mood versus match-kept choices, stale source rejection, cancel and full-image pointer/keyboard interactions. Then prove actual public Prepare changes no Library version, final exact subset Keep, Stop/uncertain outcomes, Put Back, and fresh remaining work.

### 4. Explicit preview ownership and project Forget

No implementation started in CP12's final slice. Current Delete Saved Direction deletes its record and retains the reference PNG; Delete Reference broadly deletes its image/events/all linked compared records. Do not relabel that cascade as ordinary direction deletion.

Proposed design (review before implementation): optional CP12 storage-envelope ownership tuple for a newly created direction preview (example identity/revision/digest), no ownership for naming an existing example. Standalone Save Example and independent references must revoke exclusive claims. Delete direction and exclusively owned preview in one transaction only if no other independent references/events own it; preserve shared/legacy bytes with truthful result copy. No canonical assignment field or DB version bump is inherently required.

Project Forget needs a per-project lifecycle epoch plus monotonic revision, preserved by later writes. Delete only that project's companion sidecars/previews, preserve photos/versions/project/explicit standing brief, and retain a content-free fence. Prepared example writes currently capture only the global epoch and must recheck the project epoch too. Do not rotate a global epoch and invalidate unrelated projects. Current context snapshot fingerprint includes global quota totals; remove unrelated global usage from project currentness so forgetting one project does not stale another. Verify atomic failure, shared references, pending saves/dispatch/Keep, other-project ticket isolation, quota and compatible rollback.

## Isolated WIP checkpoints — not verified integration candidates

All paths are absolute; preserve worktrees. Check `git show --stat` and current status before cherry-picking. Original lane SHAs below may include duplicate root dependencies in their parents; pick only the specific owned change.

| Worktree / branch | WIP checkpoint | State and next step |
|---|---|---|
| `/private/tmp/cp02-native`, `codex/cp-02-native` | `65127018` | Six files: frozen reference/resources/proof, display-before-proof callback, actual manual/protection fixtures. CPU 56 pass; native 14 pass/2 fail. Known fixture `Array.at` type issue and new mock methods. Fix before integration. |
| `/private/tmp/cp03-runtime`, `codex/cp-03-runtime` | `4049bdbd` | Three coordinator files: explicit installed/unchanged/refused acknowledgment and actual model-interpreter accounting tests. 81 tests/lint pass; missing CP01 additive type/optional host interface at checkpoint. |
| `/private/tmp/cp15-activity`, `codex/cp-15-activity` | `fb5ee0c9` | Seven series UI/controller files for source inspection, neutral patch and color intents. No new tests run; depends on CP14 source-inspection API. |
| `/private/tmp/cp17-entry`, `codex/cp-17-entry` | `5a28f85a` | Three load-boundary files. 2/3 tests pass; Hub fixture uses an unrecognized synthetic error string. Lint/typecheck did not run. Finish fixture, verify, then mount via AppShell owner. |

CP14 source inspection and the CP19 final artifact harness were checkpointing at handoff; see the final stop addendum below for their exact SHAs. CP01 may also supply the small optional Context acknowledgment interface. These are separate from the clean integration branch.

Useful additional lane worktrees:

- `/private/tmp/cp19-host`: `f853e205`, all completed changes integrated; host next-step list above.
- `/private/tmp/cp13-context-ui`: `c650fbb1`, integrated; project Forget and live hooks remain.
- `/private/tmp/cp16-demonstration`: `31913adc`, integrated; public scenario and traces ready.
- `/private/tmp/cp18-evidence`: `87f6a393`, completed/prepared changes integrated; no new public runs.
- `/private/tmp/cp11-graphs`: `3659219f`, unrun test integrated.
- `/private/tmp/cp10-resources`: `393bc71b`, unrun harness integrated; read `experiments/cp10/native-product-report.md`.
- `/private/tmp/cp12-context`: clean `codex/cp12-owned-preview-forget` at `3d99160b`; no new ownership/Forget code.
- `/private/tmp/cp09-property-gesture`: `26027bb8`, integrated. The separate effect-opacity slider near `PropertiesPanel.tsx:3708` still has a likely pointer-only History issue and was not changed.
- `/private/tmp/cp17-final-handoff.md`: detailed route/artifact matrix and retirement constraints. Its earlier CP13 navigation/ParamControl findings are fixed by the later integrated commits above.

## Evidence and known red gates

**At the stopping checkpoint `ad6ec06a`, Node 24 full source typecheck passes.** This is not a final build/full verification/browser claim. Last root build passed at `827bfd02` plus the source-routing edits committed as `baa6a918`; source has advanced since that build.

- Public W1: six actual cases passed at product `37d64148` with fixtures `9dae85b6`, 53.0 s, zero retries. Empty Hub/Ask, typed draft preservation, region/local/global Keep and native Undo/Redo, Stop, external selection invalidation, second-photo explicit readmission. `/private/tmp/cp18-evidence-receipts/cp-public-37d64148-qualified-artifacts`.
- Prepared current public cohort: 13 collected dev cases plus one new built-agentic wire case. New cases and migrated entry selectors are **unrun**. Files are `cp-ask-experience`, `cp-continuity`, `cp-permissions`, `cp-context` under `tests/e2e/`, plus `agent-run.agentic.browser.spec.ts`. Actual request interception uses a synthetic key and `page.route`, no provider egress or injected coordinator/permissions.
- Manual public run: actual Exposure .25 → .5, select History, Cancel, Use This Direction, no extra native mutation and words preserved. Failed next request due stale composer context. `/private/tmp/cp16-browser-evidence/demonstration-ready-stale-composer/`. Keyboard-history regression is separately fixed and needs the public rerun.
- Whole-photo native: 36 distinct cases (30 small + six actual 2000×1500 S0/S2/S3 backend cells), all seven operations and repeated Keep/Undo/Redo, independent raw SHA and texture release. Float texture peaks 168 MB S0/S2, 228 MB S3; RGBA8 84/120 MB. `/private/tmp/cp11-3mp-native-receipts.json`.
- Masked native core: 24 compositor cases plus earlier 12 adapter cases passed. Latest WIP protection run is 14/16 as described, `/private/tmp/cp02-native16.log`. The prepared 3 MP mask cases have never run and justify no promotion.
- Capture lease: two backend cases passed on nonuniform 257×259 and 3 MP, exactly two compositions for two captures, native raw SHA parity and release. Float source/candidate SHA observations 609.3/490.5 ms, RGBA8 225.4/206.4 ms. These are individual timings, not latency guarantees or process RSS. Reports/receipts in `experiments/cp10/`.
- Full Node24 coverage at `37d64148`: **15,710 pass / 11 fail / 1 skip**, 473.536 s; 1,235 passing files/five failed/one skipped. All diagnosed failures have targeted fixes, but no full rerun occurred and no coverage percentage was produced. `/private/tmp/cp18-evidence-receipts/cp-37d64148-node24-coverage.{log,json}`. The retained skip is existing `lut3d.parity.test.ts`.
- Actual populated-data rollback: one Chromium case passed using candidate `389e96d8` and compatible rollback `24a74ead`, both schema5. Editable native/history/library data preserved; v4 openers fail VersionError. `/private/tmp/cp19-rollback-evidence/qualification.json`, repository `experiments/cp19-rollback`. This is not final artifact or hosted-service proof.
- **Bundle remains red:** latest routed build boot **536.06/524 kB**, Agent **582.84/487 kB** gzip. Exact pins now remove the earlier install-assets → Agent-lazy static dependency violations. Root logs `/private/tmp/cp-static-boundary-{build,budget,tests}.log`; 43 routing tests pass. Maintenance stays `assets/library-maintenance-*`, install-precached but deferred parse. Never classify that as first-fetch-only or claim a total-byte reduction.
- Matched baseline was already boot-red at **525.190/524 kB**, Agent484.996/487. `/private/tmp/cp-budget-baseline`, reports `/private/tmp/cp-budget-{baseline,candidate}.json`. Current growth still requires measured resolution. Do not hide bytes under another family or merely loosen fences to pass.

Legacy retirement is not ready: old Light Balance/Lift instruments, retained-reference adoption, saved-example borrowing/preferences and independent Studio/specialized series still have behavior without complete new public parity. Preserve them until replacements qualify. New Context retains old ReferenceTray/referenceAdmission/resources helpers. `/private/tmp/cp-retirement-graph.json` is a large diagnostic (parse selectively), not a deletion list. Updated old-artifact retirement estimate ~32.164 kB gzip cannot cover all current growth and is not a measured current build. Resolve architecture/budgets explicitly with actual mounted value and evidence; do not silently redefine completion.

## Commands and runtime

Use the reviewed Node 24 runtime; default system Node26 changes some test behavior. Avoid outer `npx --call`, which leaks npm configuration into subprocess tests.

```sh
cd /private/tmp/creative-partner
export PATH=/Users/josenunez/.npm/_npx/387698761821791d/node_modules/node/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
node --version
git status --short

# Fast integration checks, then full gates after the actual joins.
npm run typecheck
npm run verify
npm run test:coverage

# Public dev cohort; models unavailable here, real Chromium, port4193.
npx playwright test --config=playwright.agent.config.ts --project=chromium-agent-run \
  tests/e2e/cp-ask-experience.agent-run.browser.spec.ts \
  tests/e2e/cp-continuity.agent-run.browser.spec.ts \
  tests/e2e/cp-permissions.agent-run.browser.spec.ts \
  tests/e2e/cp-context.agent-run.browser.spec.ts --reporter=list

# Actual built-agentic transport with network interception, no real provider.
npx playwright test --config=playwright.agentic.config.ts --project=chromium-agentic \
  tests/e2e/agent-run.agentic.browser.spec.ts --grep 'CP18 agentic Ask' --reporter=list

# Serial native GPU qualification; do not run concurrently with public browser work.
npx vitest run src/ui/canvas/agent/cp11MaskedRegions.parity.browser.test.ts --no-file-parallelism

# Final canonical release commands, after failures/joins are resolved.
npm run test:e2e
npm run test:e2e:agent-run
npm run privacy:inspect:dist
npx vite-node scripts/check-bundle-budget.ts
```

Read `docs/agents/e2e-discipline.md` and the actual package/config files for artifact suffix routing. Agentic configuration builds with `VITE_AGENTIC_BUILD=true`, `GIMPSHOP_BUILD_OUT_DIR=dist-agentic` and serves port4295. Coordinate standalone/hosted/agentic artifact builds and GPU use; do not overwrite the same dist concurrently. Do not rerun an ordinary full unit suite merely to duplicate `test:coverage`.

Remaining old selectors include `agent-run.shipped.browser.spec.ts` old topbar/menu names and legacy-dependent opens; `docs-screenshots.spec.ts` around153/154/385; `responsive-canary.spec.ts` around419. Migrate actual public routes, using explicit Advanced fallback for specialized legacy workflows. Cold uncached offline cannot demand a fallback that itself never loaded. Open Ask may appear both in topbar and return strip; scope locators to actual hosts rather than injecting store state.

## Non-negotiable invariants while finishing

- Assignment source S0 differs from last-kept/manual native anchor H1/Hmanual. Never use one in place of the other; several real bugs came from this confusion.
- Native ordered operations, absent temperature versus explicit zero, exact source/hash/history/resource evidence, one Keep → one reversible native command. No implicit flattening or manual-work rollback.
- Local stack mask applies once: `P0=G(source); Pi=mix(Pi-1,Li(Pi-1),mi)`. Frozen protection has an independent fixed reference. No per-effect mask substitute or exponential prefix-copy graph.
- Semantic limits: eight operations, three regions, one protection and three retained branches; separately account compiled/native resources. Capture allowance512MiB is not a totalGPU/RSS guarantee.
- Provider limits: six requests, three renders, one revision, 120 active seconds/30-minute wall. Charge actual fetch start; no refund/reset/auto-retry after failure. Modes do not broaden sharing or Keep authority.
- Context exact manifest/ticket admission occurs inside an active overlapping IDB transaction immediately around synchronous native publication or fetch start, after asynchronous preparation. Late transaction failure must not erase an actual dispatched/committed outcome.
- Series Prepare saves no versions. Exact selected subset final Keep creates the real job and journal. Per-target atomic, set non-atomic. Uncertain never auto-resumes/retries. Fresh remaining keeps the original job/counters immutable and includes unselected-ready leftovers.
- Library/Jobs v5 compatible rollback only; no downgrade to v4, no inferred authority from unknown rows, no saved full-resolution source/conversation/provider key in context.
- Functional/native/public/artifact/live-model/human-quality evidence are separate. No invented aesthetic success rate, universal latency claim or claimed deployment. The full program remains unfinished at this handoff.

## Stop addendum

- CP14 WIP is **`c600af43da3dcbcf8ba3c3d079c80195b6c2ce16`** in `/private/tmp/cp14-series`, clean. Five runtime/native files. Node26 result23/25: runtime11, nativeunit10 and existingbrowser2 pass; two new neutral browser assertions fail because temperature100 already meets the fixture criterion, so correction was not required. Strengthen the fixture to require correction; do not weaken the output oracle. Joint CP15 typecheck remains needed. Integrate this only together with reviewed CP15 `fb5ee0c9` after fixing/qualifying them.
- CP19 artifact preparation is **`91cff98a`** in `/private/tmp/cp19-final-artifacts`, clean. Four reserved experiment files plus README; four cases collect and strict experiment TS/lint pass. No three-artifact build or current browser run occurred. Read its `experiments/cp19-rollback/README.md`; consume the later repaired integration checkpoint before execution. This preparation remains separate from root.
- CP01 did **not** deliver the optional Context acknowledgment interface before stop. `4049bdbd` deliberately remains WIP until that small canonical addition. No hidden ready contract is being withheld.
- Root checkpointed CP02 and CP03's exact dirty files as `65127018` and `4049bdbd` after their owners stopped, preserving all known failures rather than making them appear green. All listed current CP lane worktrees are clean at the stopping snapshot.
- Root source typecheck at `ad6ec06a` completed with exit0 using Node24; log `/private/tmp/cp-handoff-typecheck.log`. Handoff-only docs/index/changelog/PLAN checks follow this snapshot. No product build, full coverage, new GPU or release gate was launched after the user asked to stop.
- The user explicitly requested this pause and Claude continuation. This is a stopping/handoff checkpoint, not completion, shipment or a reduction of the accepted CP program.
