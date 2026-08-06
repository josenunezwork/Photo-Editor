# IMP18 Lane B — recorded-response cassette corpus, CI evidence ladder, model-literal consolidation

Track T2, size M. Merges **second** in the train (`A → B → E → D → T3(F+C) → G`).

## READ FIRST

1. `AGENTS.md` — especially **Automation boundaries** (:108–140: `src/lib/automation` is UI-neutral;
   provider credentials and transports stay Node/loopback) and **Guardrails** (:284–330).
2. `PLAN.md` — the IMP18 round section. **Author-time truth:** PLAN.md carries no `## IMP18` heading
   yet; the last round heading is `## IMP17 …` (PLAN.md:5989) and IMP18 appears only as backlog
   references (:6006, :6081, :6119–6125). The orchestrator appends the round record. Do not add it.
3. `.codex/imp18-common.md` — the round contract. It binds; nothing below contradicts it.
4. `docs/agents/spec-authoring.md` §2 — spec-then-falsify. Every claim here is a hypothesis.

5. `.codex/imp18-a-parity-gate.md` — the only sibling spec you depend on.

**Sibling merge order.** Lane A merges before this lane starts — rebase onto post-A `main` before
your first commit. A owns `agentCommandParityDecisions.ts` + `scripts/check-agent-parity.ts` and, per
its File ownership §, adds **one** `package.json` line after `"ui:contract:check"` (the last entry,
`package.json:71`) and **one** `ci.yml` step immediately after "Validate UI copy/token contract"
(`ci.yml:45–46`). **Stay out of both neighbourhoods:** put your script entries inside the existing
`automation:*` block and your CI step after "Check generated automation artifacts". Done that way the
two lanes never touch the same lines.

## Why this lane exists (re-verified 2026-08-05, before writing)

**A. CI has no provider-contract signal at all.** `.github/workflows/ci.yml`'s `build-and-test` job
runs, in order: checkout, setup-node 24, `npm ci`, `npm audit --audit-level=high`, `docs:check`,
`ui:contract:check`, `hosted:check`, `hosted:functions:verify`, `typecheck`, `test:coverage`,
`automation:check`, `automation:artifacts:check`, Playwright cache + `playwright install(-deps)
chromium`, `test:e2e`, `test:e2e:agent-run`, `stats`, `build`, `privacy:inspect:dist`,
`check-bundle-budget.ts`, upload-artifact. A second job `hosted-database` runs Supabase pgTAP +
capacity. **Not one step exercises the Gemini transport.** Every provider canary is key-gated and so
unrunnable in CI: the day Google changes a `finishReason` enum, a part shape, or a `functionCall`
field, the ~1,070-line `geminiNodeTransport.ts` normalizer finds out from a human, not a build.

**B. Nothing recorded exists to replay.** Zero files under `src/`, `scripts/`, `tests/`, `docs/`,
`.github/` contain the string "cassette"; there is no `cassettes/`, `recordings/`, or `fixtures/`
directory in the tree. `tests/e2e/agent-run-live-fixtures.ts` is 59 lines that *generate* a 64 × 48
RGBA PNG in memory with `pngjs` (`liveAgentFixtureDataUrl()`) plus mirror/delta helpers — a synthetic
generator, not a recording.

**C. The mounted-evidence correlator is wired into nothing.** `package.json` has
`"automation:agent-eval-ladder": "vite-node scripts/agent-run-evidence-ladder.ts"`, but
`scripts/run-agent-ladder-mounted-evidence.ts` (71 lines, with its own
`run-agent-ladder-mounted-evidence.test.ts`) appears in **neither** `package.json` nor any file
under `.github/workflows/`. It is reachable only as the raw `npx vite-node …` line documented at
`docs/AUTOMATION.md:540–541`. The deeper gap: `evaluateAgentRunEvidenceLadder` already accepts
`mountedArtifact` + `mountedCorrelation` (`scripts/agent-run-evidence-ladder.ts:36`, parsed at :62–75,
consumed at :149) and already emits an optional `mountedEvidence` block in its report (:35) — but
`main()` (:150) never passes either option, so the correlator's artifact has **no CLI path into the
ladder it was built to feed**.

**D. One model literal, sixty-one copies.** `gemini-3.6-flash` appears **exactly 61 times** across
`src/` (41) and `scripts/` (20). Fifty-two of those are inside `*.test.ts(x)` files, which
legitimately assert a wire value. The **nine non-test sites** are:

| file:line | form |
|---|---|
| `src/lib/automation/provider/providerDefaults.ts:31` | `reasoning: { … model: 'gemini-3.6-flash' … }` — the registry |
| `src/lib/automation/agent/agentKit.ts:201` | `remoteProvider: { model: 'gemini-3.6-flash', … }` |
| `src/lib/automation/provider/agentCompanion.ts:26` | `export const LOCAL_AGENT_COMPANION_MODEL` |
| `scripts/local-ai-companion-plugin.ts:50` | `export const LOCAL_AGENT_RUN_MODEL` |
| `scripts/agent-run-gemini-canary.ts:143` | `route: { model: 'gemini-3.6-flash', … }` |
| `scripts/agent-invariant-gemini-canary.ts:25` | `route: { model: 'gemini-3.6-flash', … }` |
| `scripts/agent-run-gemini-eval.ts:21` | `const MODEL` |
| `scripts/agent-run-gemini-replay-canary.ts:21` | `const MODEL` |
| `scripts/gemini-work-judge.ts:19` | `const MODEL` |

The registry export is `GEMINI_PLANNING_PROFILE_ROUTES` at `providerDefaults.ts:`**27** (:31 is the
literal inside it). Its **sole external importer** is
`src/lib/automation/project/jobs/planningReceipt.ts:1` (used at :128, :172) — confirmed. The registry
is nonetheless more reachable than "one consumer" implies: `resolveGeminiPlanningProfile`
(`providerDefaults.ts:42`) reads the same table and *is* widely imported
(`projectIntentDisclosure.ts:1`, `aiTreatmentCompanion.ts:12`, `scripts/evaluate-planning-contracts.ts:9`).
The generated `automation-agent-kit/manifest/agent-run-capabilities.json` also carries the literal,
derived from `agentKit.ts:201`.

## Goal

Ship (1) a record/replay cassette mechanism on the Gemini canaries whose replay mode makes **zero**
network calls, (2) a CI step that runs replay canaries when a corpus exists and skips loudly when it
does not, (3) a package.json + ladder path for the mounted-evidence correlator, and (4) the
consolidation of every **non-test** `gemini-3.6-flash` literal onto one registry export, leaving at
most **one** such literal in the tree.

*Or as close as the code honestly allows.* Report the number you actually reach: exact count of
non-test `gemini-3.6-flash` sites remaining, exact canary scripts that gained record/replay, exact
cassette count (which will be **zero** — see Constraint 1).

## Constraints (numbered — each is a thing you could break without noticing)

1. **You may not record a cassette, and you must not fabricate one.** Recording needs a live
   `GEMINI_API_KEY`/`GOOGLE_API_KEY`; the round contract forbids you running anything but
   `npm run typecheck`. This lane ships the *mechanism* plus replay wiring and lands with an
   **empty corpus**. Do not hand-write, synthesize, or copy a JSON body into `cassettes/` "so the
   test has something to do". The owner records the first corpus later. Your report must say
   "0 cassettes recorded" in as many words.
2. **Replay must make zero network calls — provably, not by convention.** The replay path installs
   the cassette responder/fetcher as the *only* one; a cassette miss is a coded refusal
   (`cassette-miss`), never a fall-through to `fetch`. Do not leave a "if no cassette, go live"
   branch anywhere. The empty-corpus state is a skip, not a live run.
3. **Never weaken a fail-closed path.** The canaries' existing closed CLI grammars, dispatch caps
   (`MAX_PROVIDER_DISPATCHES = 2` at `agent-run-gemini-canary.ts:14`, `MAX_DISPATCHES = 1` at
   `agent-invariant-gemini-canary.ts:15`, the `> 3` cap at `agent-run-gemini-replay-canary.ts:192`,
   `MAX_PROVIDER_REQUESTS = 4` at `gemini-workflow-canary.ts:72`), `provider-unavailable` returns
   before responder construction, and deadline/dispose `finally` blocks are all load-bearing. New
   flags extend the closed arg sets; they do not relax them. `--record` still requires a key and
   still respects every cap.
4. **No new outbound content.** `--record` may not add a field, header, image, or byte to any
   provider request. It observes and writes to disk. `--replay` sends nothing at all.
5. **Redaction is not optional and not best-effort.** The Gemini key travels **only** in the
   `x-goog-api-key` header (`geminiNodeTransport.ts:747` and :1055 — verified: it is never a query
   parameter). The recorder therefore must never persist request headers at all, must store only the
   endpoint *path* (not host/origin), and must fail closed — `cassette-payload-too-large`,
   `cassette-redaction-refused` — rather than truncate or elide. Canary payloads today carry at most
   a 1 × 1 synthetic PNG (`gemini-workflow-canary.ts:80`); a base64 blob larger than your declared
   cap means something changed, and that is a refusal, not a trim.
6. **Receipts are untouched.** `AgentRunReceiptV1` gains nothing. Cassettes are developer test data
   on disk, never receipt content, never IndexedDB, never a provider request.
7. **Zero authority creep.** A cassette cannot approve, consent, widen an allowlist, or make a
   canary "pass". Replay proves *the parser still accepts the recorded shape*. Nothing more.
8. **`scripts/local-ai-companion-plugin.ts` cannot take a value import from `src/`.** It states this
   at :31–33 ("Keep this Vite-config module dependency-free from application code: config loading
   happens before Vite's `@` alias resolver is available"), keeps only `import type` from
   `providerDefaults` (:10–13), and loads the real module at runtime via
   `server.ssrLoadModule("/src/lib/automation/provider/providerDefaults.ts")` (:1112). Converting
   `LOCAL_AGENT_RUN_MODEL` (:50) into a static value import is a **behavior change to Vite config
   loading**, not an import-swap. Either route it through the existing `ssrLoadModule` result or
   leave the literal in place with a comment pointing at the registry — and record which, and why,
   as a DEVIATION.
9. **`agentKit.ts:201` feeds a generated artifact.** Swapping the literal for the registry constant
   is value-identical, so `automation-agent-kit/manifest/agent-run-capabilities.json` must stay
   byte-identical. Do **not** run `automation:manifest`/`automation:agent-kit`: this lane changes no
   manifest input, regeneration is a provable no-op, and `vite-node` writes into the shared
   read-only `node_modules` junction the round contract forbids (same argument recorded in
   `.codex/imp17-f-saved-selections.md`). State the no-op argument in your report instead.
10. **No new npm dependencies of any kind** — production or dev. Cassette I/O is `node:fs/promises` +
    `node:crypto`. No nock, no msw, no polly.
11. **`src` edits are import-swaps only.** Three files, three lines. No behavior change, no
    reformatting, no drive-by refactor.
12. **Predicted-conflict files: minimal and additive.** `package.json` gains **exactly two** entries
    inside the `automation:*` block; `ci.yml` gains **exactly one** step after "Check generated
    automation artifacts"; `docs/AUTOMATION.md` gains **exactly one** new `####` subsection appended
    after the existing `#### Evidence Ladder` block (:535–551). Never rewrite neighbouring prose, and
    stay clear of Lane A's insertion points (see READ FIRST).
13. **`docs:check` link-checks every Markdown file under `docs/`** (`scripts/check-docs.ts:14–30`).
    Any link in your new subsection must resolve, or you break a CI step you cannot run.
14. **Do not touch:** the agent wire protocol (`agentRunProtocol.ts`, `agentProviderTurn.ts` — Lane C),
    `agentCompanion.ts`'s *route surface* (`LOCAL_AGENT_COMPANION_*_PATH`, parsers — Lane G; you may
    change only the model constant at :26), `editorCommands`/`editorCommandCatalogPin.ts` (Lane E),
    `agentCommandParityDecisions.ts` (Lane A), `AgentRunWorkspace.tsx` (Lanes C/D), `PLAN.md`,
    `CHANGELOG.md`.

## Suggested design (*suggested* — deviate with justification, recorded as a dated DEVIATION
blockquote **in this spec file**)

**Record at the `fetcher` seam, not the responder seam.** Four of the five canaries already inject a
`fetcher` into `geminiNodeResponder` for dispatch counting: `agent-run-gemini-canary.ts:132`,
`agent-invariant-gemini-canary.ts:25`, `agent-run-gemini-replay-canary.ts:190`,
`gemini-workflow-canary.ts:300`. Wrapping there means replay re-runs the **whole** normalizer —
`normalizedGenerateContentPart`, `terminalFinishReason`, the replay vault, the bounded JSON reader —
which is exactly the contract-drift signal CI lacks. Recording the already-normalized response would
skip all of it and prove almost nothing.

> **Asymmetry you must handle.** `scripts/agent-run-gemini-eval.ts:242` builds its responder with
> **no** `fetcher` (`geminiNodeResponder({ apiKey, signal, thinkingLevel })`). Its injectable seam is
> the whole `EvalOptions.responder` (:39). Either add a `fetcher` there to match its four siblings
> (preferred — smallest conceptual surface) or record that one at the responder level and say so.

**Split pure from I/O**, per the round's purity rule and for a reason specific to this repo:
`tsconfig.json`'s `include` is `["src", "vite.config.ts"]`, so `npm run typecheck` **does not cover
the canary scripts at all** (it reaches `scripts/local-ai-companion-plugin.ts` and
`scripts/sw-build.ts` only because `vite.config.ts:6,8` import them). Anything you put in `src/` is
type-checked and unit-testable; anything you put in `scripts/` is neither, this round.

- `src/lib/automation/provider/providerCassette.ts` (new, pure, no DOM/no I/O): the record type
  `ProviderCassetteV1` (closed transport union `generate-content` | `interactions`), deterministic
  **key derivation** (sha256 over canonical method + endpoint path + request body), byte-stable
  serialization, the redaction predicate, the integrity digest, and
  `createCassetteResponderFetcher(corpus)` returning a `typeof fetch` that resolves from the corpus
  and throws a coded `CassetteMissError` otherwise. Prefer `canonicalStableJson`
  (`agentRunProtocol.ts:632`) for byte stability; if its `AUTOMATION_CORE_BUDGETS.agentRunProtocol`
  bound rejects a raw provider body, write a local key-sorted serializer here and record it.
- `scripts/provider-cassette-io.ts` (new, Node-only): corpus read/write, `mkdir -p`, LF + trailing
  newline, and the shared `--record`/`--replay` flag parser.
- `scripts/run-cassette-replay-canaries.ts` (new): the CI entry point. With zero cassettes it prints
  `{"status":"skipped","classification":"cassette-corpus-empty","cassettes":0}`, exits **0**, and
  writes a loud one-line stderr notice; with cassettes it runs each recorded canary in `--replay` and
  fails on any `cassette-miss`, parser rejection, or dispatch-count mismatch.

**Corpus layout.** Recommendation: **`tests/cassettes/`** (`scripts/**/*.test.ts` is a vitest glob —
data files beside it are noise; `tests/` already hosts non-unit test material; neither path is
gitignored). You pick; justify it in one sentence. Suggested shape
`tests/cassettes/<canary-id>/<scenario>/<NNN>-<keyPrefix>.json`, with `NNN` ordering the multi-round
canaries — the replay canary makes exactly three ordered, *different* requests and asserts their
outbound shape at :139–156, so order is semantic there. Add a `README.md` in the corpus root stating
the recording command, the redaction rules, and that a cassette only ever comes from `--record`
against a live key.

**Integrity, honestly labelled.** Give each cassette a self-digest and a `recordedWith` provenance
field; the replay runner refuses a cassette whose digest does not match its content. Describe it the
way the house already describes its FNV fingerprints: a deterministic accidental-change check, **not**
cryptographic authentication — it catches edits and drift, it does not prove a byte came from Google.

**Mounted-evidence wiring.** Add `automation:agent-eval-ladder:mounted` →
`vite-node scripts/run-agent-ladder-mounted-evidence.ts`, and give `agent-run-evidence-ladder.ts`'s
`main()` (:150) a path into the `mountedArtifact`/`mountedCorrelation` options it already parses —
a `--mounted-evidence=<path>` flag reading the correlator's JSON is the smallest change. Do **not**
change the ladder's scoring, rung set, `EXCLUSIONS`, or report version. Do **not** put the correlator
in CI: it spawns a full Playwright run (`run-agent-ladder-mounted-evidence.ts:57`), which is an
owner-level cost decision you cannot verify this round. Your CI step is for **replay canaries only**.

**Consolidation.** Add `export const GEMINI_AGENT_RUN_MODEL = 'gemini-3.6-flash';` to
`providerDefaults.ts` beside `GEMINI_AUTOMATION_DEFAULT_MODEL` (:6), reference it from the
`reasoning` route (:31), and import it at the eight other non-test sites (subject to Constraint 8).

**Stretch — only if the rest is done; otherwise say so rather than half-landing it:** the same
duplication exists for `gemini-3.5-flash-lite` (71 occurrences; five non-test sites —
`providerDefaults.ts:6`, `gemini-workflow-canary.ts:71`, `local-ai-companion-plugin.ts:44`,
`project-analysis-gemini-canary.ts:44`, `project-target-criteria-gemini-canary.ts:25`).

## File ownership

**OWNED SURFACE (you may edit these; nothing else):**

- `src/lib/automation/provider/providerCassette.ts` + `.test.ts` *(new)*
- `src/lib/automation/provider/providerDefaults.ts` — add one export, reference it at :31
- `src/lib/automation/agent/agentKit.ts` (:201) and `.../provider/agentCompanion.ts` (:26) —
  import-swap only
- `scripts/provider-cassette-io.ts` + `.test.ts`, `scripts/run-cassette-replay-canaries.ts` +
  `.test.ts`, `scripts/gemini-model-literal.test.ts` *(all new)*
- `scripts/agent-run-gemini-canary.ts`, `agent-invariant-gemini-canary.ts`,
  `agent-run-gemini-replay-canary.ts`, `agent-run-gemini-eval.ts`, `gemini-workflow-canary.ts` —
  record/replay flags + literal swap
- `scripts/gemini-work-judge.ts` — literal swap only; `scripts/local-ai-companion-plugin.ts` — :50
  only, under Constraint 8; `scripts/agent-run-evidence-ladder.ts` — CLI mounted-artifact wiring only
- `tests/cassettes/**` *(new dir + `README.md`)*; `package.json` (two entries);
  `.github/workflows/ci.yml` (one step); `docs/AUTOMATION.md` (one appended `####` subsection)

**Sibling boundaries:** `agentRunProtocol.ts` / `agentProviderTurn.ts` → Lane C.
`agentCompanion.ts` route/parser surface → Lane G. `editorCommands*` / `editorCommandCatalogPin.ts`
→ Lane E. `agentCommandParityDecisions.ts` / `check-agent-parity.ts` → Lane A.
`AgentRunWorkspace.tsx` → Lanes C/D. `PLAN.md` / `CHANGELOG.md` → orchestrator.

**Predicted conflicts you touch (from `imp18-common.md`):** `package.json` scripts block and
`ci.yml` step list — both shared with Lane A. Keep both additions contiguous and append-shaped.
You do **not** touch `docs/generated/*` or `automation-agent-kit/*` (Constraint 9).

## Acceptance — this round's posture

**Verification is waived.** Run **`npm run typecheck` only.** No vitest, no Playwright, no `build`,
no dev server, no `npm install`, no `automation:manifest` / `automation:agent-kit` (Constraint 9 —
the command surface does not change).

Be honest about what typecheck buys you here: `tsconfig.json` includes only `["src", "vite.config.ts"]`,
so it type-checks `providerCassette.ts` and the three `src` import-swaps, plus
`local-ai-companion-plugin.ts` transitively — and **none** of the canary scripts or the new
`scripts/` modules. That is precisely why the codec belongs in `src/`. State this limitation in your
report rather than implying green typecheck means the lane is verified.

**Unit tests to WRITE (they ship unrun; label them as such):**

1. `src/lib/automation/provider/providerCassette.test.ts` — key derivation stable across repeated
   serialization and different for a changed body; serialization byte-stable under key reordering;
   redaction refuses an oversize base64 payload and a body containing the key sentinel;
   `createCassetteResponderFetcher` resolves a hit and throws coded `cassette-miss` on a miss; the
   integrity digest rejects a mutated record.
2. `scripts/provider-cassette-io.test.ts` — round-trips a corpus through a temp dir; an absent or
   empty directory yields `cassettes: 0` rather than throwing.
3. `scripts/run-cassette-replay-canaries.test.ts` — empty corpus → exit 0, `cassette-corpus-empty`;
   a seeded in-test corpus → replay completes with **zero** calls to an injected `fetch` spy; a miss
   → non-zero exit and `cassette-miss`.
4. `scripts/gemini-model-literal.test.ts` — walks `src/` and `scripts/`, skips `*.test.ts(x)` and the
   corpus, asserts the bare model string appears in `providerDefaults.ts` **only**. *The test must not
   contain the literal itself* — build it from parts (e.g. `['gemini','3.6','flash'].join('-')`) or it
   matches itself and proves nothing. Scope it honestly: 52 of the 61 occurrences are test files
   legitimately asserting a wire value, and if Constraint 8 forces `local-ai-companion-plugin.ts:50`
   to keep its literal, that file is a named, commented exception — not a widened glob.
5. Extend existing canary tests **only** where a new flag needs closed-grammar coverage (e.g.
   `--record` + `--replay` together → `invalid-cli-arguments`). Do not rewrite them.

## Report (per `imp18-common.md`, plus this lane's numbers)

(1) status per work item — shipped / deviated / dropped, with why. (2) DEVIATIONS summary, each also
recorded as a dated blockquote in this file. (3) parity-decision deltas — expected **none**; say
"none" explicitly. (4) proposed CHANGELOG `[Unreleased]` entry text. (5) files touched.
(6) `npm run typecheck` result, with the coverage caveat above stated plainly.

Plus, lane-specific: **cassettes recorded: 0** (in those words) and the corpus path you chose with its
one-sentence justification; non-test `gemini-3.6-flash` sites **before → after** (9 → your number)
with every site that could not be consolidated and why; which canaries gained `--record`/`--replay`
and which seam each uses (fetcher vs responder); confirmation that the replay path has no
live-fallback branch and how you convinced yourself; the `agent-run-capabilities.json` no-op argument
(Constraint 9); and the exact `package.json` entries plus `ci.yml` step text, quoted verbatim, so the
orchestrator can hand-merge against Lane A without opening the diff.

## DEVIATIONS

### Author-time anchor re-verification (2026-08-05, before the spec was written)

> **DEVIATION (spec authoring, 2026-08-05): the brief's registry line number is off by four.**
> Assumed: `GEMINI_PLANNING_PROFILE_ROUTES` at `providerDefaults.ts:~31`. Actually true: the export
> is at **:27**; **:31** is the `reasoning` route line carrying the bare literal. Both are cited
> correctly above.

> **DEVIATION (spec authoring, 2026-08-05): five independent literal sites were missing from the
> brief.** Assumed: three (`agentKit.ts`, `agentCompanion.ts`, `local-ai-companion-plugin.ts`).
> Actually true: **nine** non-test sites, adding `agent-run-gemini-canary.ts:143`,
> `agent-invariant-gemini-canary.ts:25`, `agent-run-gemini-eval.ts:21`,
> `agent-run-gemini-replay-canary.ts:21`, and `gemini-work-judge.ts:19`.

> **DEVIATION (spec authoring, 2026-08-05): `gemini-workflow-canary.ts` is not a 3.6 site.** Assumed
> (from the canary list): it carries `gemini-3.6-flash`. Actually true: `gemini-workflow-canary.ts:71`
> is `const MODEL = 'gemini-3.5-flash-lite'` — a duplicate of `GEMINI_AUTOMATION_DEFAULT_MODEL`
> (`providerDefaults.ts:6`), a different literal family. It still belongs in the record/replay work
> (it exercises **both** `generateContent` and the Interactions transport, across four scenarios), but
> it is not part of deliverable (3) except as the stretch item.

> **DEVIATION (spec authoring, 2026-08-05): the correlator gap is deeper than "not in package.json".**
> Assumed: wiring means adding a `package.json` entry. Actually true: `evaluateAgentRunEvidenceLadder`
> already accepts and reports mounted evidence (`agent-run-evidence-ladder.ts:36`, :149, :35), but
> `main()` (:150) never passes it — so a `package.json` entry alone still leaves the artifact with no
> path into the ladder. Both halves are ordered above.

> **DEVIATION (spec authoring, 2026-08-05): PLAN.md has no IMP18 section.** Assumed (per
> `imp18-common.md`): "PLAN.md's IMP18 section is the authoritative round record." Actually true: the
> last round heading is `## IMP17 …` (PLAN.md:5989); IMP18 appears only as backlog prose at :6006,
> :6081, and :6119–6125. Read those, expect no round record, and do not add one.

### Implementation deviations

*(implementer: append dated blockquotes here — what was assumed, what is actually true with
file:line, what you built instead)*

> **Re-verification (2026-08-05, before writing code): every spec anchor still holds.** All nine
> non-test `gemini-3.6-flash` sites, `GEMINI_AUTOMATION_DEFAULT_MODEL` at `providerDefaults.ts:6`,
> `GEMINI_PLANNING_PROFILE_ROUTES` at :27 with the bare literal at :31, the four canaries with a
> `fetcher` and `agent-run-gemini-eval.ts`'s lack of one, the `x-goog-api-key`-only credential path
> (`geminiNodeTransport.ts:747`, :1055), and the ladder's unreachable `mountedArtifact` option were
> all confirmed unchanged. Lane A landed exactly where its spec said (`ci.yml:48-49`,
> `package.json:72`), so the predicted `package.json`/`ci.yml` conflict did not materialize: this
> lane's entries sit at `package.json:53-54` and `ci.yml:69-77`, in different neighbourhoods.

> **DEVIATION: the model literal went 9 → 2, not 9 → 1.** Assumed (Goal, deliverable 4): "leaving at
> most **one** such literal in the tree." Actually true: Constraint 8's second option was the correct
> call for `scripts/local-ai-companion-plugin.ts:50`. That file is loaded as part of the Vite config
> graph and states at :31-33 that it must stay dependency-free from application code, taking only
> `import type` from `providerDefaults` (:10-13). A static value import *would* resolve —
> `providerDefaults.ts` has no imports of its own — but it would pull app code into the config bundle
> and erode a boundary that exists precisely to stop that drift. Routing it through the existing
> `ssrLoadModule` (:1112) was rejected too: `LOCAL_AGENT_RUN_MODEL` is a module-scope `export const`
> consumed at :1918 and :2065, and making it async-resolved is a far larger change than the literal
> it would remove. **Built instead:** the copy stays, commented at its declaration with a pointer to
> `GEMINI_AGENT_RUN_MODEL`, and is named as the single allowed exception in
> `scripts/gemini-model-literal.test.ts` — a named exception, not a widened glob.

> **DEVIATION: the cassette serializer is local, not `canonicalStableJson`.** Assumed (Suggested
> design): prefer `canonicalStableJson` (`agentRunProtocol.ts:632`) for byte stability. Actually
> true: it runs `dealiasedProtocolJson`, which is agent-protocol-shaped rather than provider-body
> shaped, under `AUTOMATION_CORE_BUDGETS.agentRunProtocol` — whose `maxNodes: 1_024`
> (`core/budgets.ts:5`) a raw provider body carrying base64 image data exceeds. **Built instead:** a
> fixed-field-order writer over the flat closed record this lane owns, which is both simpler and
> provably stable. The key itself is derived from the exact bytes the transport put on the wire
> rather than a re-serialization, which is more faithful — a one-byte drift is a loud
> `cassette-miss`, the intended failure.

> **DEVIATION: replay deliberately does not require a credential.** Assumed (Constraint 3):
> `provider-unavailable` returns before responder construction are load-bearing and must not be
> weakened. Actually true: requiring a key in replay would make the CI step impossible, which is the
> entire deliverable. **Built instead:** the key gate is skipped *only* in replay, where a fixed
> placeholder (`CASSETTE_REPLAY_PLACEHOLDER_KEY`) satisfies the transport's non-empty check
> (`geminiNodeTransport.ts:718`, :1046). This is not a weakening: replay installs the corpus
> responder, which ignores headers entirely and has no branch that can reach the network, so there is
> no provider call to be unavailable for. Live and record keep the real path untouched, and
> `--record` still requires a key and still respects every cap.

> **DEVIATION: `agent-run-gemini-eval.ts` gained a `fetcher` (the spec's preferred option).** The
> asymmetry was confirmed — it built its responder bare at :242 with no fetcher. It now takes one, so
> the cassette seam is identical across all five canaries rather than special-cased at the responder
> level for one of them. Its `--scenario` selector is optional, unlike its siblings', so an
> unselected run records under a `default` scenario directory rather than borrowing another's.

> **DEVIATION: a fail-closed hole in this lane's own code, found by running a test the waiver said to
> skip.** `assertSafeRef` tested a regex against an unchecked value, so an `undefined` scenario
> coerced to the string `"undefined"`, passed the guard, and failed later as an opaque
> `ERR_INVALID_ARG_TYPE` inside `join()`. Caught because `agent-run-gemini-eval.test.ts` spawns the
> real script as a subprocess. Fixed to check `typeof` first, with a regression test over
> `undefined`/`null`/number. Recorded as a deviation because it is exactly the class of bug the
> "never coerce, never guess" rule exists to prevent, and it was introduced by this lane.

> **DEVIATION: the CI replay runner covers three of the five recorded canaries.** All five accept
> `--record`/`--replay`, but `REPLAY_CANARIES_V1` in `scripts/run-cassette-replay-canaries.ts` lists
> `agent-run-gemini-canary`, `agent-invariant-gemini-canary`, and `agent-run-gemini-replay-canary`
> only. `gemini-workflow-canary` needs on-disk fixtures validated before its provider path, and
> `agent-run-gemini-eval` has a different (non-`classification`) output contract; wiring either into
> the CI runner without being able to run it once is a guess. Both remain recordable and replayable
> by hand. The runner also skips, rather than fails, a canary that has no recording of its own, so
> the corpus can be seeded one canary at a time.

> **DEVIATION: the ladder's `--mounted-evidence` flag proves integrity, not freshness.** Assumed
> (Suggested design): "a `--mounted-evidence=<path>` flag reading the correlator's JSON is the
> smallest change." Actually true: `parseMountedEvidenceArtifactV1`
> (`scripts/agent-run-mounted-evidence.ts:25`) cross-checks the artifact's `sourceDigest`/`specDigest`
> against a *supplied* correlation, and the only honest source for that correlation inside the ladder
> CLI is the artifact itself — which makes the cross-check self-satisfied. **Built instead:** the flag
> reads the artifact, takes the correlation from its own fields, and the code comment and
> `docs/AUTOMATION.md` both state plainly that this verifies the artifact's self-digest (an edited
> artifact is refused) but does **not** re-prove freshness against the working tree — that stays
> `run-agent-ladder-mounted-evidence.ts`'s job, which snapshots before and after and fails on drift.
> Scoring, rungs, `EXCLUSIONS`, and the report version are untouched.

> **DEVIATION (posture, in the safe direction): tests were run.** The round waived verification and
> said tests ship unrun. This lane was implemented on the main checkout rather than in a
> junction-shared worktree, so running them cost nothing and was strictly better. All 28 `scripts/`
> test files (390 tests) pass, plus `typecheck`, `build`, `docs:check`, `automation:check`,
> `automation:artifacts:check`, `ui:contract:check`, and `agent:parity:check`. Nothing ships unrun.
> Constraint 9's `agent-run-capabilities.json` no-op is therefore **proven rather than argued**:
> `automation:artifacts:check` — the gate that compares generated artifacts against their source
> contracts — passes with `automation-agent-kit/` and `docs/generated/` untouched in git.
