# Frontier agency — implementation plan, milestones 1–7

**Drafted 2026-08-20.** Companion to `.codex/north-star-frontier-agency.md` (the program spec; the
owner decisions recorded there are binding and are not re-litigated here). Each milestone below was
planned by a dedicated deep code read and then adversarially verified against the working tree at
`a0d4b56`; every verifier correction is folded in, and the two that were load-bearing (M2's journal
enum, M5's provider plan instructions) are called out explicitly. Per the working agreement, each
milestone still gets its own committed spec (`.codex/fa<N>-<slug>.md`) distilled from this plan
before its implementation starts.

## Recommended landing order

Serial, one milestone at a time. The order differs from the north-star's numbering in one
deliberate way: the benchmark's lexicon baseline lands **before** the autonomy tier, so the tier's
ADR prices authority against measured data instead of a vacuum.

| order | milestone | blocked on | size | why here |
| --- | --- | --- | --- | --- |
| 1 | **M1 — Browser provider transport** | nothing | large | unlocks frontier cognition; M4 and M6 depend on its `agentic` artifact flag |
| 2 | **M3 — Scale the undo net** | nothing | large | containment precedes autonomy; longest-lead safety work |
| 3 | **M2 — Python tool (Pyodide)** | nothing | medium+ | independent; ships to the free build |
| 4 | **M7 — Benchmark, baseline lanes** | nothing | medium-large | measure the lexicon planner before authority rises; provider rows accrete later at zero schema cost |
| 5 | **M4 — Web fetch tool** | M1 | medium | small; completes the agentic artifact |
| 6 | **M5 — Autonomy tier + parameter bands** | M3, ADRs (+ M7 baseline data) | large | the program's one authority centerpiece |
| 7 | **M6 — Filesystem + multi-document** | M1 | large | biggest surface; batch value compounds with M5's tier |

Aggregate: roughly 16,000–21,000 LOC including tests, ~40 new source/test files, ~25 MB of vendored
Pyodide assets, 8 new ADRs + 6 ADR/guardrail amendments.

## ADR schedule

Numbers are provisional — assigned next-free at landing time (0045-smart-objects is the current
last). Five planners independently claimed "0046"; this table is the deconflicted sequence in
landing order:

| provisional | milestone | title | mandated by |
| --- | --- | --- | --- |
| 0046 | M1 | BYO-key browser provider transport & the `agentic` artifact | AGENTS.md ADR-first (network + consent model) |
| 0047 | M3 | Run-level revert net | consent-surface change (snapshot-restore downgrade) |
| 0048 | M2 | Pyodide runtime distribution & sandbox | check-bundle-budget's licence/provenance rule for WASM allowlist hashes — **not** the authority rule (python grants no authority) |
| 0049 | M7 | Task-success benchmark: measurement without gating | voluntary — fixes the claim boundary before numbers exist |
| 0050 | M4 | Agent web fetch | ADR-first (network) |
| 0051 | M5 | Agent parameter bands | ADR-first (consent model); supersedes the goal-text invariant **by name** |
| 0052 | M5 | Checkpointed autonomy tier | ADR-first (authority) |
| 0053 | M6 | Agent filesystem & cross-document scope | ADR-first (filesystem + cross-document) |

Amendments: `AGENTS.md:143-145` + `:103` + never-leaves list (M1); ADR 0020/0021/0022/0034 (M5);
ADR 0032 — declaration sets become per-artifact + the cap raise (M6); ADR 0028 — directory batch as
a second bridge consumer (M6). The `.codex/north-star-frontier-agency.md` M3 row is amended when M3
lands (see M3 below — selective revert is replaced by an explicit downgrade, a recorded deviation).

## Cross-milestone integration ledger

Conflicts and couplings no single milestone can see; each is owned by the named milestone.

1. **Provider tool-declaration cap (`MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`,
   `agentProviderTurn.ts:502`).** Fixed set today is 17 (+1 conditional plan). M2 adds python → 18
   fixed. M4 adds fetch (conditional) → 19, +plan = **exactly 20**: legal, but zero headroom, and
   the guard at `agentProviderTurn.ts:570` **silently drops the propose_plan declaration** once the
   set reaches the cap. M6 adds 4 fs tools → over the cap, certain. Resolution: M4 adds a pinned
   count test asserting propose_plan still appends; **M6 owns the cap raise** with the ADR 0032
   revisit, and its pin must assert propose_plan survives in the agentic artifact.
2. **`AgentRunSourceV1` widening.** M1 adds `'openai-browser' | 'gemini-browser'`; IMP57 (separate
   lane) adds `'on-device'`. Whichever lands second rebases and re-checks the copy tables for
   exhaustiveness.
3. **The `agentic` build flag.** M1 defines `__AGENTIC_PROVIDERS__` (vite define + vitest define
   mirror + `src/vite-env.d.ts`). M4 stages B/G and M6 stage B consume it. Serial order provides
   it; neither M4 nor M6 forks its own flag.
4. **Receipt optional sections.** M3 `revertibility`, M4 `webFetches`, M5 `bandValues` — all follow
   the `unservedClauses` exact-record-optional precedent, no version bump. Each ripples the
   canonical-JSON parity test (`unservedClausesReceiptParity.test.ts` idiom) — three separate
   additive updates, never a shared rewrite.
5. **Journal side-effect/error vocabularies are TWO closed enums each** (wire parser + receipt's
   deliberate local copy). M4 extends the sideEffect enums with `'web-fetch'` in **both** places
   plus `proposalSideEffectV1`'s derivation. M2 extends **neither** — see M2's folded correction.
6. **`MAX_AGENT_JOURNAL_ENTRIES = 48`.** M5 raises it to 144. If M6 lands first (it doesn't, in
   the recommended order), fs-tool chatter is bounded by 48 and refusal copy must name which
   ceiling bound.
7. **Pyodide rides every artifact.** Vite copies `public/` into hosted and agentic builds too:
   hosted deploy grows ~25 MB and `scripts/inspect-hosted-dist.ts` re-runs the privacy inspector
   over it. M2 must run `hosted:build` + its inspector once and record the result (python is a
   free-build feature; it ships everywhere by design, it just must be *verified* everywhere).
8. **Milestone spec files.** One naming scheme: `.codex/fa1-browser-provider-transport.md`,
   `fa2-python-tool.md`, `fa3-scale-undo-net.md`, `fa4-web-fetch.md`, `fa5-autonomy-and-bands.md`,
   `fa6-filesystem-scope.md`, `fa7-task-success-benchmark.md`.
9. **PLAN.md anchors.** A `## M5 — Import/export & history` heading already exists; program entries
   use the `Frontier-agency M<N>` prefix to avoid doc-anchor collisions in docs:check.

## Standard per-milestone verification

Every milestone runs, in order: `npm run lint` (zero errors, no eslint-disable deletions) ·
`npm run typecheck` · `npm run build` · `npx vitest run --no-file-parallelism` ·
`npx vite-node scripts/check-bundle-budget.ts` · `npm run privacy:inspect:dist` ·
`npm run docs:check` · the milestone's e2e suite(s) · a live in-browser exercise (the repo's
runtime-only-failure history makes this mandatory for anything touching WASM, workers, wire, or
GPU) · PLAN.md entry update. Fail-closed suites are only ever extended: a refusal converted to a
success path updates the test to assert the new behavior, never deletes it.

---

## M1 — Browser provider transport (OpenAI + Gemini), BYO key, `agentic` CSP mode

**Verdict: sound.** Goal: in a new `agentic` build, a user pastes their own OpenAI or Gemini key
and Agent Run calls the provider directly from the browser. Standalone stays behavior-identical.

The transports need almost no new wire code: `openaiNodeTransport.ts` and `geminiNodeTransport.ts`
are already pure fetch-seamed responders over the one internal wire, and the turn core
`runAgentProviderTurnV1` (declared `agentProviderTurn.ts:868`; options interface at :340-352) is
environment-neutral — `hostedAgentTurnCore.ts` proves the identical bytes already run under Node
and Deno. Everything browser-new sits behind `__AGENTIC_PROVIDERS__` (false in standalone/hosted)
so the default artifact tree-shakes the capability out and the endpoint-regex scan proves it.

| stage | what | key files |
| --- | --- | --- |
| A | **ADR 0046 first** + AGENTS.md amendment (143-145 credential rule, :103 directory comment, never-leaves list). States plainly: in `agentic`, CSP stops being the privacy backstop | `AGENTS.md`, new ADR |
| B | `agentic` CspBuildMode: connect-src = self + the two provider origins exactly (no `https:` wildcard — that's M4). `__AGENTIC_PROVIDERS__` define; mode-aware privacy inspector (endpoints fail standalone AND hosted, pass agentic; **key-shaped literal fails every mode**); additive `agentic:build` script | `cspPolicy.ts`, `vite.config.ts`, `agent-run-build-flags.ts`, `inspect-client-privacy-dist.ts` |
| C | providerKeys store: libraryDb DB_VERSION 2→3, new object store; account-erase empties it in place (recents pattern); **five-surface never-leaves test** with a sentinel key: project file, recipe report, receipt, export, cloud-backup payload | `libraryDb.ts`, `localPrivacy.ts`, new `providerKeyStore.ts`, new `providerKeyNeverLeaves.test.ts` |
| D | `agentBrowserProviderTurn.ts`: existing translators/normalizers, browser fetch seam, key from the store only; failures collapse onto the closed hosted taxonomy — **all six codes incl. `invalid-plan`**; must NOT import `providerResponderFactory.ts` (Node-only; would drag the anthropic transport into the browser graph) | new module + wire-parity test |
| E | Sources `'openai-browser'`/`'gemini-browser'`; **`auto` never resolves to a browser provider**; per-run one-use consent grant (agentExportAuthority idiom — a stored key is storage, not consent); masked key paste/forget UI; workspace third dispatch arm | `agentLocalPlanner.ts`, `AgentRunSourceSelector.tsx`, `AgentRunSettingsDisclosure.tsx`, `AgentRunWorkspace.tsx`, new consent + transport-seam modules |
| F | `playwright.agentic.config.ts` (`chromium-agentic`, fresh port — check against agent-live's port too); intercepted provider round-trip spec; shipped suite re-run UNCHANGED as the standalone-parity gate; docs | new config + spec, `CAPABILITY_MATRIX`, `AUTOMATION`, `DEPLOYMENT`, `PLAN.md` |

**Folded corrections:** project-file serializer is `src/lib/project/gimpshop.ts` (no `src/lib/io/`);
`projectSync.ts` performs no IDB reads (structural exclusion still holds — callers supply data);
**`vitest.config.ts` must mirror the `__AGENTIC_PROVIDERS__` define** or every flag-guarded unit
test throws ReferenceError (load-bearing, one line); `src/ui/automation/**` coverage floor
(60/78/70/60) applies to the new seam files; add an `api.openai.com` absence pin beside the
existing `generativelanguage` one in the shipped e2e spec.

**Honest cost/risks:** "byte-identical standalone" is really *behavior*-identical (shared-chunk
bytes shift; the enforceable contract is the inspector + unchanged suites + unchanged budgets).
OpenAI answers browser CORS today but discourages browser keys — that half degrades closed if they
restrict. Gemini replay vault now lives in a long-lived page; its dispose path must be exercised.

**Owner questions (recommended defaults):** consent tempo — per-run arming (recommended) vs
per-session; agentic artifact distribution — owner-built only for now (recommended) vs published
deploy; model picker — deferred (recommended), fixed defaults per provider.

---

## M2 — Python tool (Pyodide), free build, zero install bytes

**Verdict: needs-fixes → fixes folded below.** Goal: a `gimpshop.run_python` tool — CPython + NumPy
in WASM in a sandboxed dedicated Worker, no network, no DOM, **no document authority**: results
return as bounded data through the existing validation path. Ships to the FREE build; CSP untouched
(`wasm-unsafe-eval` + `worker-src 'self'` already present in standalone).

Honest payload: ~25-26 MB raw / ~17 MB transferred, vendored under `public/pyodide/` exactly like
`public/litert-wasm/` — verbatim-copied to dist, excluded from install precache (zero install
bytes), fetched same-origin on first use, path+hash pinned. No COEP header exists, so
`crossOriginIsolated` is false and Pyodide's interruptBuffer is unreachable: interruption is
harness-side timeout + `worker.terminate()` + respawn, by design.

| stage | what | key files |
| --- | --- | --- |
| A | Vendor + gates first, zero agent wiring: `scripts/vendor-pyodide.ts` (pins release, records sha256s, **patches the CDN-fallback string out of the loader** so the privacy regex stays green, **excludes/sanitizes the shipped .map files** — the inspector strict-checks every dist map); raise TOTAL_WASM budgets with measured justification; new `APPROVED_PYODIDE_RUNTIME_ARTIFACTS` allowlist (extras fail closed); new measured JS root `pyodide` with its own budget (~1 MB gz), not charged to the 220/300 kB fences; precache exclusion | `check-bundle-budget.ts`, `sw-build.ts`, `vite.config.ts`, ADR 0048 |
| B | `public/pyodide/py-worker.js` (hand-written classic worker, `public/sw.js` precedent): boot pyodide+numpy from `'./'`, then **neuter fetch/XHR/WebSocket/EventSource/sendBeacon/importScripts** before any model code runs — the load-bearing egress wall on header-less hosts where a URL-loaded worker inherits no meta CSP. `agentPythonSandbox.ts`: injectable worker seam, boot ~120 s / exec ~10 s timeouts, terminate+respawn, caps (code 4000 chars, stdout 8 KiB, result 16 KiB, message 256 KiB) | new worker + sandbox module |
| C | Wire `gimpshop.run_python` through the closed tool surface (19th name; provider declarations 17→18, cap 20 holds): sideEffect `'none'`, stepCapabilityClass null (NOT plan-eligible in v1), READ_TOOLS membership, `AgentPythonResultV1` + optional `pythonResults` on the turn request (additive, absent-field parity), execution-policy branch → read-only-auto-executable | `agentToolNames`, `agentToolSurface`, `agentProviderTurn`, `agentRunProtocol`, `agentExecutionPolicy`, `agentLocalToolExecution`, `agentStepExplanation`, `agentRunReceipt`, new `agentPythonTool.ts` |
| D | Run-loop wiring: lazy executor, first-use "downloading Python runtime (~17 MB)" status line (not a consent gate), pythonResults capped at 2 latest-first, harness-local `MAX_AGENT_PYTHON_EXECUTIONS_PER_RUN = 8` (cost class — python takes zero authority per the COST/AUTHORITY split); no new consent gesture (same-device compute, no egress — auditability via journal + receipt instead of ceremony); docs; live verify incl. offline fail-closed | `AgentRunWorkspace.tsx`, `agentRunBudget.ts`, docs |

**Folded corrections (the run-killer first):** `JOURNAL_ERROR_CODES` (`agentRunProtocol.ts:286`) is
a closed wire enum enforced fail-closed at parse — journaling `python-timeout` etc. as written
would make the NEXT turn request unparseable and kill the run. **Decision: map python failures onto
the existing codes** (`execution-failed` for runtime/timeout/unavailable, `budget-exhausted` for
the per-run cap); the python-specific closed code lives only in the receipt/result rows. The wire
enum stays untouched. Also: the AgentToolNameV1 consumer ripple additionally includes
`agentRunComparison.ts`, `AgentCapabilityBrowser.tsx`, `agentTurnFeedback.ts`, and
`interactiveRunCheckpoint.ts` lives under `src/lib/automation/project/jobs/`; the
`agentProviderTurn` snapshot regeneration for the 18th declaration is deliberate and must be named
in the commit; ADR-first rule is at `AGENTS.md:315-317` (python is genuinely outside its classes);
hosted-artifact verification per ledger item 7.

**Owner questions (recommended defaults):** commit ~25 MB of vendored binaries (litert precedent —
recommended for reproducibility) vs hash-only + vendor-fetch step; NumPy-only for v1 (recommended;
scipy/pandas roughly double the payload).

---

## M3 — Scale the undo net (containment precedes autonomy)

**Verdict: sound.** All six failure sites verified in code. The design is a **two-tier net**: the
existing proven exact-rewind ledger with capacity raised 8 → 32 (a *net* constant, deliberately not
the authority budget — `maxMutations` 4 and wire ceiling 8 stay untouched for M5's ADR), backed by
a **durable pre-run pixel snapshot** that survives ledger malformation, history trim, interleaved
human edits, and reload.

Storage decision: IndexedDB via the content-addressed `IndexedDbTileStore` pointed at a new
`gimpshop-agent-run-snapshots` DB — the exact precedent `projectDocuments.ts` sets; OPFS rejected
(nothing in the repo writes OPFS; three proven IDB tile consumers exist). Raw straight-alpha RGBA
tiles, never a premultiplied canvas — the `a0d4b56` fidelity lesson, and strictly stronger than
re-encoding PNG at run start.

**Selective revert is rejected, with the codebase's own argument:** history Commands are LIFO
closures over GPU resources; a human command after an agent mutation reads pixels that mutation
produced, so "undoing underneath" requires proving commutation of arbitrary raster ops — unsound,
and `foreign-commands-after-run` (`agentRunRollback.ts:412-415`) already encodes exactly this.
Instead: an explicit, confirm-gated **downgrade to snapshot-restore** whose copy counts the edits
it discards, with a **counter-snapshot captured first** so the destructive downgrade is itself
reversible. This is a recorded deviation from the north-star's M3 row — amend that doc at landing.

| stage | what | key files |
| --- | --- | --- |
| A | Snapshot capture/store/restore core: capture at run-identity mint, incremental + abortable, completes before first mutation; capture failure degrades to today's ledger-only protection with a visible notice; restore extracts the recovery-install sequence shared with CanvasView; budgets 256 MiB/record, 512 MiB aggregate | new `agentRunSnapshot.ts` + `agentRunSnapshotStore.ts`, `AgentRunWorkspace.tsx`, `CanvasView.tsx`, `useDocumentIO.ts` |
| B | Bounded checkpoint stack keyed by actionId replaces the single slot (all 14 `mutationCheckpointRef` sites migrate); LIFO pops re-verify actionId; consecutive `revert_last_agent_change` calls walk back N contiguous mutations; ADR 0026 refund accounting extends per proven revert | `agentMutationCheckpoint.ts`, `AgentRunWorkspace.tsx`, `agentLocalToolExecution.ts` |
| C | Terminal `'aborted'` stage that permits whole-run revert; abort waits for the in-flight tool at the inter-mutation boundary; run-not-terminal refusals for executing/paused stay asserted | `runWorkspace/types.ts`, `agentRunRollback.ts`, `agentRunReceipt.ts`, header controls, copy, statusSelectionCoverage |
| D | `MAX_AGENT_REVERT_NET_MUTATIONS = 32` in agentRunLimits with the net-vs-authority comment; rollback/rewind consumers move to it; budget/wire validators deliberately stay on `MAX_AGENT_MUTATIONS`; **re-anchor ledger persistence on the commit-witnessed stack** — the 48-entry sliding journal would silently truncate a 32-mutation ledger exactly when it matters | `agentRunLimits.ts`, `agentRunRollback.ts`, `agentRunRewindLedger.ts`, `AgentRunWorkspace.tsx`, `RunCheckpointList.tsx` |
| E | The downgrade offer: renders only on the enumerated refusal codes with a proven same-document snapshot (`document-identity-changed` never offers); counter-snapshot → restore → authority detach → history disposal via `disposeHistoryCommands` | `RunRollbackControl.tsx`, `AgentRunWorkspace.tsx`, copy |
| F | Reload survival: history rows gain an optional `snapshot` ref (optional-field precedent); rehydration pairs the retained foreign-session refusal with a proven restore offer; GC snapshot with its row; receipt gains optional `revertibility` (`'exact-rewind' | 'snapshot' | 'none'`, no version bump); persistence-contract headers amended; docs | `agentRunHistoryStore.ts`, `agentRunReceipt.ts`, module headers, ARCHITECTURE, USER_GUIDE |

**Folded corrections:** rewind checkpoint cap is `NET + 1 = 33` (the existing `MAX_AGENT_MUTATIONS
+ 1` shape — easy to drop the +1); its test pins `toBe(9)` → 33. `agentRunContinuation.ts`
validators are at :93/:122/:158 (stay on MAX_AGENT_MUTATIONS). Real paths: `src/state/history.ts`,
`src/ui/automation/runWorkspace/runJournal.ts`, `src/lib/library/storageUsage.ts`,
`src/lib/automation/project/jobs/interactiveRunCheckpoint.ts`. **Typecheck will NOT surface the
`'aborted'` fan-out** — boolean stage predicates are invisible to exhaustiveness (34 `'stopped'`
literals in AgentRunWorkspace alone): stage C includes an explicit grep sweep for
`'stopped'`/`'finished'` comparisons across `src/ui/automation/**`, plus `runHistoryTone.ts` and
`types.test.ts`. The net constant needs the matching `agentRunProtocol.ts` re-export (leaf-header
contract). Add `test:e2e:agent-run:shipped` to the gate list.

**Owner questions (recommended defaults):** snapshot retention — until the run-history row is GC'd
inside the 512 MiB aggregate (recommended) vs delete-on-accept; capture failure — proceed with a
visible "not snapshot-protected" notice (recommended; never weaker than status quo), and M5's tier
should make the snapshot mandatory (recommended — write into ADR 0047 now); abort gesture —
abort-then-preselected-offer (recommended) vs one-gesture panic revert.

---

## M4 — Agent web fetch tool (opt-in, agentic builds only)

**Verdict: sound.** Depends on M1's CSP mode and build flag. The plan leads with the hard truth:
**browser fetch is CORS-governed** — an arbitrary page usually fails and an opaque no-cors response
is unreadable by design. The tool is honestly "fetch a CORS-permitting https endpoint"
(raw.githubusercontent, permissive APIs/CDNs, user-configured endpoints); a general read-any-page
capability needs a CORS-lifting relay — third-party egress the program has NOT approved, deferred
to the owner as an open question. The teaching copy says this plainly or the feature looks broken.

| stage | what | key files |
| --- | --- | --- |
| A | ADR 0050 + spec: CORS truth, per-origin run-scoped one-use grants (allowance 1–8, default 4, riding the grant descriptor so `AgentRunBudgetV1` stays ADR 0025's exact three-key wire — referenced, not amended); URL-argument-as-egress-channel risk; DNS-rebinding as accepted residual; CSP-no-longer-backstop statement | new ADR + spec |
| B | `agentic` connect-src gains `https:` (enumerated provider origins stay for auditability); standalone/hosted serializations pinned byte-identical | `cspPolicy.ts` + test |
| C | `agentWebFetchAuthority.ts` on the export-authority idiom (parse-never-creates-consent, review token, consume-decrements-before-I/O, WeakMap secrets) + the closed URL policy: https only, no userinfo, full private-host/IP-literal/localhost/link-local/ULA/v4-mapped blocklist, punycode-normalized origin matching | new module + fail-closed matrix test |
| D | `agentWebFetchExecution.ts`: cors/omit/no-store/no-referrer, 15 s timeout, **final-URL revalidation before any body read** (redirect off-grant discards unread), streamed 256 KiB cap, text/* + application/json only (image/* deliberately refused in v4), closed taxonomy with the honest single `cors-or-network-blocked` code | new module + injected-fetcher tests |
| E | Tool surface: `gimpshop.fetch_web_content`, sideEffect `'none'` at the surface, plan-eligible set unchanged (plans cannot pre-authorize fetches in v1); optional `fetchResults` on the turn request (cap 4); receipt `webFetches` section (requested+final URL, status, bytes, sha256) | protocol/surface/policy/receipt files |
| F | Turn-conditional declaration (ADR 0013 idiom): declares only when eligible; non-agentic requests byte-identical (snapshot pin); teaching block on the first user message — untrusted-content rule extended verbatim, the single no-URL-rule carve-out for the url argument, "never place personal data or observation values in a query string" | `agentProviderTurn.ts` |
| G | `agentWebFetchCoordinator.ts` (output-coordinator pattern): propose → pause → review card (origin, allowance, exact first URL) → mint → consume → fetch → journal/receipt; master opt-in in settings, agentic-only, default off; standalone/hosted refuse closed `web-fetch-unavailable` | new coordinator, workspace, settings, ledger presentation |
| H | Docs + regenerated artifacts + PLAN.md | docs |

**Folded corrections (all three are concrete wiring in files already touched):** `parseJournal`'s
closed sideEffect enum (`agentRunProtocol.ts:645`) must admit `'web-fetch'` or any journal carrying
a fetch row fails wire round-trip; `proposalSideEffectV1` derives journal sideEffect from the
surface (type is `none|mutation`) — name the divergence point where the executed fetch journals as
`'web-fetch'`; the exhaustive `MESSAGES` record in `agentExecutionPolicy.ts:174` needs copy rows
for both new codes.

**Owner questions:** CORS-lifting relay — pursue one (self-hosted worker on the control plane vs a
public reader service) or accept CORS-permissive-only reach (recommended for M4; revisit with usage
evidence); fetched image/* routed into the consented image-observation path — deferred (recommended)
since remote pixels riding to the provider deserves its own ADR sentence.

---

## M5 — Autonomy tier + parameter bands (ADR-first; blocked on M3)

**Verdict: sound.** Two coupled authority changes, two ADRs (separately revertible; bands can ship
before the tier).

**Bands (ADR 0051).** `SliderParamSpec` gains optional `agentBand` — an opt-in, build-time-proven
strict subset of the physical range, seeded on exactly the five ops the agent wire already admits
(brightness-contrast, exposure, vibrance, color-temperature, sharpen). The superseded invariant is
replaced **by name** with a three-clause rule: a numeric mutation value may execute iff
(i) operator-typed in the reviewed goal (`locallyBindsNumericValue` unchanged), (ii) a shipped
constant (ADR 0034 presets, unchanged), or (iii) model-chosen **inside a shipped band AND rendered
on the approved plan card before execution**. ADR 0034's "echo values into goal text" rejection
stands; its "card renders model-proposed parameters" rejection is superseded for banded params only
— the laundering argument is answered because the range is a shipped, test-pinned constant and the
card shows value AND band. Band values flow ONLY through the approved-plan channel: plan steps gain
an optional bounded `params` record, five closed admission refusals (incl. `plan-step-params-
required` — a banded op can no longer execute invisible values under a plan), a strict drift
comparator holds execution to the displayed values, and a band record is journaled pre-execution
and embedded in the receipt. The build-time gate proves: strict subset, default-value containment,
**every ADR 0034 preset literal inside the band** (pinning the two vocabularies consistent).

**Tier (ADR 0052).** New profile `'autonomous-m'`: maxTurns 64, maxMutations 24, maxVisual 40,
proofRule `'checkpointed'` (visual proof every 4th mutation + at completion; each-mutation stays
binding for interactive-s). Wire ceilings rise (turns 32→64, mutations 8→24, visual 24→40, journal
48→144); plan caps rise (steps 8→24, plan turns 16→50); **the flat unplanned default (20/4/12)
stays byte-identical** — unplanned turns keep today's exact authority, and `>8`-mutation derivation
admits only when the tier grant is armed (`plan-tier-not-armed` refusal). Consent is two gestures:
a standing arm in run settings AND per-run approval of a plan card that names the tier, its
budgets, and every band value. A coupling test asserts tier maxMutations ≤ M3's landed ledger-net
constant.

| stage | what |
| --- | --- |
| A | ADRs 0051 + 0052 + amendments to 0020 (revisit condition discharged; flat default stays 4), 0021 (banded steps must carry+display params), 0022 (raised caps), 0034 (partial-supersession header) |
| B | `agentBand` on the registry + `agentParameterBand.ts` helper + the strict-subset/containment gate test |
| C | Band value channel: plan-step `params` key, five closed refusals, display rows with band bounds on the plan card, drift comparator, band record in journal + receipt, provider teaching — independently shippable at Interactive-S budgets |
| D | The tier: profile, wire/plan ceiling raises with ADR-justification comments, trust-policy arm, checkpoint-evidence predicate, settings + plan-card banner — blocked on M3; rebase on its real symbols |
| E | Invariant-site sweep (~17 sites incl. PLAN.md and this program's own spec; `deliverableCatalogue.ts:14`'s "never typed" is a DIFFERENT rule and must NOT cite the ADR) + docs + regeneration |

**Folded corrections (one is load-bearing):** `AGENT_PROVIDER_PLAN_INSTRUCTIONS_V1`
(`agentProviderTurn.ts:156-160`) **directly contradicts stages C and D** — it says "between two and
eight ordered steps" and "Never place parameters … in a plan". Unedited, a provider following
instructions can never produce an admissible banded step: the instruction revision (params
carve-out for banded ops; step-count sentence keyed to the armed tier) is stage-C/D work with its
own test updates, and belongs in ADR 0051's teaching section. Band teaching follows the
plan-instruction-sentence pattern, NOT `AGENT_PLAN_PRESET_TEACHING_V1` (which has no provider
consumer). Exact-value pins to update under the ADR's authority: `agentRunProtocol.test.ts:339`
(`MAX_AGENT_MUTATIONS === 8`), `:445` (`AGENT_PLAN_MAX_STEPS_V1 === 8`), check
`agentRunComparison.test.ts:509`. Admission-site honesty: ADR 0034's preset refusals run in
`presetPlanAdmission.ts` as a pre-pass, not inside `admitAgentRunPlanV1` — pick one site and say
so. AgentRunWorkspace is 8,907 lines (not ~2,400) — the regression-risk note strengthens.

**Owner questions:** tier ceiling magnitude — 24/64/40 proposed (the authority quantum only the
owner can price; M3 guarantees "above 8", sized to 32); band authority on unplanned goal-only
mutations — plan-only permanently (recommended: one value channel, always card-rendered); standing
arm persistence — session-only first (recommended), durable revisited with usage evidence.

---

## M6 — Filesystem + multi-document scope (opt-in; ADR-first)

**Verdict: sound.** The FSA inventory corrects the north-star: ~22 non-test source files already
reference File System Access (not ~8), and the plumbing is permission-disciplined (query-then-
request helpers, scan caps, gesture preflight with content witnesses, durable handles in the
library DB, ADR 0036 write-back). M6 adds AGENT authority on top: a user-picked directory grant
(subtree-scoped; **read and write separately consented** — reads are privacy authority, writes are
irreversibility authority), four tools (`list_dir`, `read_file` as a bounded metadata probe whose
raw bytes never reach the provider, `open_as_document`, `export_to_dir` — **no generic
write_file**), and cross-document scope as **reviewed run-per-document handoffs** plus directory
batch through the EXISTING jobs machinery (`projectBatchExecutor`'s open→edit→export→close cycle
already exists; only the directory source and the write-grant sink are new). The document model is
tabs (24), but the agent RUN loop is single-document and stays so: `open_as_document` pauses for
review, opens a new tab, ends the run with a continuation carrying goal + grant. Agent fs tools
exist only in the agentic artifact; the standalone declaration set is pinned byte-identical.

| stage | what |
| --- | --- |
| A | ADR 0053 + `agentFsScope.ts`: closed subtree-relative path grammar (segment-validated, traversal corpus incl. encoded/invisible/confusable spellings), capability-rooted resolver — escape structurally impossible under FSA handles, and the schema refuses traversal spellings anyway |
| B | Grant lifecycle: `readwrite` picker option, query-only permission helper, `gimpshop-agent-fs-grants` IDB store appended to PRIVATE_DATABASES, session-default grants with explicit "remember", re-grant button after reload (requestPermission needs user activation), consent card with revoke; gated on M1's agentic flag |
| C | Read tools: surface entries with class `'filesystem-read'` (joins the review-always families, never the ADR 0010 non-destructive set); untrusted-content rule extended to names/paths/listings; coded refusals via the policy-feedback path; every read journaled with witness digest. **Owns the declaration-cap raise** (ledger item 1) with the ADR 0032 revisit and the propose_plan-survival pin |
| D | Write authority: `agentFsWriteAuthority.ts` on the export-grant engine (consume→reserve→finalize, create-only unless the reviewed grant enables overwrite, uncertain-after-IO never retried); `export_to_dir` pauses for review exactly like `request_export`; write counts are consent-derived allowances, never purchasable with maxMutations |
| E | `open_as_document`: witness-digested, permission-checked in the approval click, opens via the existing tab-open path, run ends with an additive `'document-handoff'` continuation |
| F | Directory batch: granted-directory enumeration → batch targets with handle witnesses; additive destination seam on the recipe export step — **the encode/download implementation lives in `CanvasView.tsx` (`runCompositeExport`/`exportComposite`) behind `CanvasActionsContext.ts`**, so the sink either adds a bytes-out parameter there or reuses the reviewed-export path that already separates encoding from download (decide in the fa6 spec); without a write grant the download path is byte-identical |

**Folded corrections:** the cap raise is CERTAIN, not conditional — declared set is 17 today (14
gimpshop.* + 3 terminal; not AGENT_TOOL_NAMES' 18), and the `:570` guard silently drops propose_plan
at the cap; `automation:agent-kit` regeneration triggers on stages C/D/E too (the kit pins
`agentProviderTurnToolDefinitionsV1()`), not just F's manifest change; the "expansion requires a
new ADR" comment belongs to the ADR 0010 non-destructive set (consequence identical); PLAN.md entry
+ docs:check on the new ADR.

**Owner questions (recommended defaults):** `read_file` v1 breadth — image-metadata probe only
(recommended) vs bounded text sidecars; write surface v1 — encoded exports only (recommended) vs
also `.gimpshop` project saves; remembered grants — click-to-arm each session (recommended) vs
auto-arm when permission persists; confirm the run-per-document handoff model (the fluid mid-run
version is M3-gated and this milestone must not fake it).

---

## M7 — Task-success benchmark (measurement without gating)

**Verdict: sound.** The project has never measured whether the agent's edits are good; at M5's
authority that gap becomes the risk. The benchmark is opt-in, measurement-only, and **re-executes
runs in a real browser** — receipts carry no pixels by design, so quality cannot be re-scored from
stored runs.

~28 procedurally generated (fixture, goal, predicate) tasks as pure modules under
`src/lib/automation/benchmark/`; predicates reuse the repo's own math (`inspectAgentImageV1` metric
groups, `deltaE2000Lab` — note: no `src/lib/color`; CIEDE2000 lives in `agentColorDifference.ts` —
selection-coverage bp metrics, document-graph structure assertions), never subjective similarity.
Tasks honor the current constraints by construction: every numeric parameter literally in the goal
text; ≤8 planned mutations (the bound is recorded so absent hard tasks aren't mistaken for absent
failures). The harness clones the `chromium-agent-run` project settings on a fresh port with the
full real consent loop scripted; results land as a versioned, git-diffable scoreboard under
`docs/benchmarks/agent-task-success/` keyed by receipt model id — `agent-local-planner-v1` baseline
now; on-device and BYO-key rows join with zero schema change. The claims block hard-codes
measurement-only language and the R1–R5 exclusions verbatim: this scoreboard never upgrades into
ladder/provider/deployment evidence, and no pass threshold exists until the numbers have history.
Lexicon rows N=1 after a byte-identical determinism pretest; provider rows N=3 with per-run
verdicts committed and `runsAgree` recorded honestly. Provider lanes are local-only (owner key
wrapper idiom); CI stays keyless.

| stage | what |
| --- | --- |
| A | Pure suite: fixtures (seeded, ≤128×96, in-memory), tasks, predicates, scoreboard schema — provider-free, unit-tested |
| B | Harness: extract drive helpers from the live-gemini spec into `tests/e2e/agent-run-drive.ts`; new benchmark spec + `playwright.benchmark.config.ts`; additive `benchmark:agent-tasks` script; document-space pixels via the composite-snapshot path, explicitly NOT the viewport-crop helper |
| C | Committed scoreboard + baseline lexicon row + report script + the schema-honesty test (committed files parse, task ids sync with the suite, claims block verbatim, **no score assertions**) |
| D | Provider lane (env-gated, billed, local-only) + flake control |
| E | ADR 0049, docs, PLAN.md, `.codex/fa7` spec |

**Folded corrections (the extraction constraint is the big one):**
`scripts/agent-run-live-browser-eval.test.ts:317` runs in the DEFAULT vitest gate and asserts
source-text patterns against the raw live-gemini spec (env-gate expression, route-before-goto
ordering, origin consts, fuse strings) — stage B's helper extraction must draw the boundary so all
of those stay literally inside the spec file, and the plan verifies the extraction with
`npx playwright test --config=playwright.agent-live.config.ts --list` (compiles the spec keyless)
plus eslint, since typecheck doesn't cover `tests/`. `locallyBindsNumericValue` is module-private —
the task-binding test drives it through an exported policy entry point instead. The benchmark
README must not claim screenshots (check-docs restricts screenshot claims to named user-facing
files). Baseline honesty: the lexicon planner will fail many multi-step tasks; **the honest failure
record IS the deliverable**, and reshaping tasks until the baseline passes is the named
anti-pattern.

**Owner questions:** scoreboard commit policy — one designated reference machine (cleanest diffs)
vs per-environment files keyed by environment digest; billed provider rows — ad hoc vs a stated
cadence (recommendation: mandatory benchmark run before any milestone that raises authority — M5's
ADR is the natural consumer).

---

## Program-level risks

1. **M1's OpenAI half is hostage to OpenAI's browser-CORS posture** — degrades closed, never open,
   but the value is not guaranteed durable. Gemini's endpoint is designed for browser keys.
2. **M3's snapshot capture on large documents** (GPU readback per layer) can jank for seconds —
   measured before the design is accepted; capture is incremental/abortable by contract.
3. **Serial-order dependency on M1's flag shape** — M4/M6 rebase trivially if M1 lands its define
   differently, and nothing else couples them.
4. **The M5 tier is the one place the program moves the authority line.** Everything before it is
   containment, capability, or measurement; the ADR pair is written to be individually revertible,
   and the M7 baseline exists so the decision is priced with data.
5. **Cross-milestone test churn concentrates in three files** — `agentProviderTurn` snapshots,
   receipt parity, `AgentRunWorkspace` suites. Each milestone regenerates deliberately and says so
   in its commit; a blind snapshot update is the named failure mode.

## Out of scope, permanently

General computer use (platform fact — needs Electron/native, forbidden). CORS-lifting relay and a
model picker are deferred owner questions, not scope.
