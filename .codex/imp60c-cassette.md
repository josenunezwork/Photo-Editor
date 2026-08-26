# IMP60C — The vacuous cassette green, made legible

**Written 2026-08-21 by the planning session (Claude), for implementation by Codex.**
Scoped from a verified multi-agent audit of the agentic subsystem; every `file:line` below was read
by a scoping agent, not inferred.

## Binding lane rules (these override anything below them)

1. **READ FIRST**: `AGENTS.md`, then `docs/agents/spec-authoring.md`, then the sections of `PLAN.md`
   this spec cites. `AGENTS.md` is the contract; where this spec and `AGENTS.md` disagree,
   `AGENTS.md` wins and you stop and say so in your report.
2. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry after verifying
   (`docs/agents/spec-authoring.md` §3: lanes editing `PLAN.md` is the one reliable source of merge
   conflicts). Instead, put the exact paragraph you would have written into your final report and
   the orchestrator will apply it. This overrides any "update PLAN.md" instruction in the scoping
   text reproduced below.
3. **Do not touch any file outside the File ownership list.** Lanes run concurrently in separate
   worktrees; an edit outside your list is what makes the merge fail.
4. **Spec-then-falsify.** Every factual claim below is a hypothesis, not a fact. The scoping agent
   read the code carefully but did not write it. If a claim dies on contact, record the deviation
   **in this spec file** as a dated blockquote —
   `> **DEVIATION (implementation, 2026-08-21): …**` — saying what was assumed, what is actually
   true with `file:line`, and what you built instead. Do not silently build the specced design
   anyway, and do not silently substitute your own.
5. **Never weaken a fail-closed test to make it pass.** Tests asserting `provider-unavailable`,
   consent, budget, witness, or quarantine behavior are the safety contract. If one blocks you, the
   fix is in your change — or you stop and flag it.
6. **Never delete an `eslint-disable` comment** to make a run clean; several carry hand-written
   justifications.
7. **Regenerate, don't hand-edit** `docs/generated/*` and `automation-agent-kit/*`. This lane should
   need neither; if you think it does, stop and flag it.
8. If you finish and a gate is red for a reason you did not cause, say so with the output rather
   than fixing it silently — a pre-existing red is information the orchestrator needs.

## Why this lane exists

CI runs two steps that read like provider wire-shape regression gates — "Replay provider
cassettes" and "Evidence ladder with cassette replay tier" — against a corpus that contains exactly
one file: `README.md`. Both exit 0 on `cassette-corpus-empty`. A verification agent confirmed the
present-state facts and corrected the history: the corpus was genuinely seeded from a live run on
2026-08-11 (`0eab14c`) and **deliberately** emptied on 2026-08-17 (`60501e2`/`0928d94`) once the
transport contract evolved past it, under the README's remove-don't-rewrite policy.

So the emptiness is a correct decision. The defect is that **the decision is invisible**: on a PR's
check list, an ungated provider contract is indistinguishable from a gated one. Re-seeding needs a
billed key this session does not have, so this lane makes the vacuum *legible* and *pinned* instead.

## Goal

Make the empty-corpus state impossible to mistake for coverage — a step name and a step summary
that say the provider wire shape is **ungated**, a bidirectional honesty pin so the corpus, the CI
step, the README and `docs/AUTOMATION.md` can never disagree in either direction, and a re-seed
runbook so the owner can restore real coverage in one command.

**Escape hatch (binding):** this goal is stated as an intent, not a contract. If the graph honestly
does not allow it, get as close as it does allow and **report the number you actually reach** and
why. A goal stated as unconditional invites silent budget-tuning, which is worse than a shortfall.

> **DEVIATION (implementation, 2026-08-21):** The goal's “restore real coverage in one command”
> premise conflicts with the actual three independently recorded replay IDs and closed argv in
> `scripts/run-cassette-replay-canaries.ts:33-49`. Full replay coverage therefore needs the three
> billed record commands documented at `tests/cassettes/README.md:56-63`; the implementation ships
> that exact three-command runbook rather than implying one command records all three canaries.

> **DEVIATION (implementation, 2026-08-21):** The proposed honesty-test header called
> `EMPTY_CORPUS_CLAIMS_V1` “the single place to edit when the corpus is seeded.” That would make the
> seeded guard fail open: `corpusClaimDisagreementsV1` at
> `scripts/provider-cassette-corpus-claims.ts:163-189` must retain the old empty-state literals so it
> can prove their absence when `cassetteCount > 0`. The constant is therefore a permanent tombstone
> checklist, and `tests/cassettes/README.md:75-89` tells the owner to retract the four source claims
> while leaving that checklist unchanged.

> **DEVIATION (implementation, 2026-08-21):** The re-seed runbook was specified to list this
> README's bold empty-state sentence explicitly. The first mutation audit deleted the real claim
> but still passed because the runbook's verbatim quotation satisfied the whole-file `includes`
> check fed by `scripts/provider-cassette-corpus-honesty.test.ts:32-44`. The runbook now identifies
> both prose claims semantically at `tests/cassettes/README.md:75-86`; their byte-exact tombstones
> live only in `EMPTY_CORPUS_CLAIMS_V1`, so deleting an asserted claim cannot be masked by the
> instructions for retiring it.

> **DEVIATION (implementation, 2026-08-21):** The proposed repository guard passed
> `corpus.cassettes.length` as “seeded” truth, but `runCassetteReplayCanaries` only produces outcomes
> for the three manifest IDs and deliberately skips an unknown-only corpus at
> `scripts/run-cassette-replay-canaries.ts:121-140`. Counting every JSON file could therefore
> retract the empty-state warning while replay still checked nothing. The guard now derives its
> count from manifest-recognized paths and rejects every non-dot entry except `README.md` when that
> count is zero (`scripts/provider-cassette-corpus-honesty.test.ts:20-76`); both runners also reserve
> the empty-corpus summary for a true zero count and describe unknown-only input separately.

> **DEVIATION (implementation, 2026-08-21):** The suggested pure function used whole-file
> `includes`, which the first mutation already proved can be satisfied by a shadow quotation. At
> `scripts/provider-cassette-corpus-claims.ts:24-189`, the implementation instead counts only
> top-level Markdown prose outside comments, width-correct fences, raw code blocks, and
> blockquote/list containers; rejects YAML comments and block scalars; proves the two names live
> under root `jobs.*.steps`; and requires exactly one visible/active occurrence while empty or zero
> while replayable. Duplicate, commented, code-block, and container shadows are exercised
> synthetically rather than trusted as admissions.

> **DEVIATION (implementation, 2026-08-21):** Defaulting reusable runner functions to the
> environment-writing annotator would make ordinary Vitest calls append duplicate “nothing was
> checked” blocks to GitHub's Unit tests step, because `GITHUB_STEP_SUMMARY` exists for every CI
> step. The reusable defaults are now zero-authority no-ops (`run-cassette-replay-canaries.ts:111-154`
> and `run-agent-ladder-cassette-evidence.ts:33-40`); only the direct CLI entry points inject
> `appendCiStatusSummary` (`run-cassette-replay-canaries.ts:197-202` and
> `run-agent-ladder-cassette-evidence.ts:89-95`). Ambient-environment tests pin that seam.

> **DEVIATION (implementation, 2026-08-21):** The proposed unguarded `await annotate(...)` lets an
> unwritable runner summary path reject before stdout or the deliberate exit-zero return, contrary
> to constraint 1. The empty-corpus branches now catch only annotation failure, warn on stderr, and
> preserve the exact JSON and green skip at `run-cassette-replay-canaries.ts:160-181` and
> `run-agent-ladder-cassette-evidence.ts:51-76`; rejecting-annotator tests cover both paths.

> **DEVIATION (implementation, 2026-08-21):** The Acceptance comment says `npm run build` “also
> runs the bundle-budget gate,” but the actual script is only `tsc -b && vite build`
> (`package.json:11`) and its successful output contains no budget audit. The implementation
> therefore treats the separately required `npx vite-node scripts/check-bundle-budget.ts` command
> as the authoritative bundle gate and reports its five figures independently from the build.

> **DEVIATION (follow-up audit, 2026-08-21):** The ambient-environment tests cited above proved only
> that reusable function defaults did not write to `GITHUB_STEP_SUMMARY`; they never invoked either
> direct CLI entry and therefore did not prove that `appendCiStatusSummary` reached the production
> `annotate` slot. Subprocess cases in both runner test files now execute the exact `vite-node`
> invocation shape, pin the single JSON stdout line, and compare the summary file byte-for-byte.

> **DEVIATION (follow-up audit, 2026-08-21):** Risk 6's every-dot-segment allowance was too broad.
> `provider-cassette-io.ts:79-97` recurses into dot-prefixed directories, so a digest-valid cassette
> beneath `.hidden/` was counted by the runner while both honesty guards discarded its path. The
> directory guard now ignores only `.DS_Store` and AppleDouble file basenames, and a digest-valid
> temporary corpus pins the `.hidden/agent-run-gemini-canary/audit-scenario/…` case.

## Constraints

1. **Do NOT make the step fail.** The source already argues the case
   (`run-cassette-replay-canaries.ts:150-152`) and the docs repeat it. This is the change an
   implementer is most likely to make unbidden. The step stays green — it just stops looking like
   proof.
2. **Drop option (3) entirely.** The scoping agent's most valuable finding: keyless vendor
   wire-shape fixture gates **already exist in full** —
   `src/lib/automation/provider/geminiNodeTransport.test.ts` (1,116 lines, 20-case `it.each` over
   the closed terminal taxonomy) and `responsesProtocol.test.ts` (1,869 lines) — plus
   `agentBrowserProviderTurn.test.ts:173` for byte-identical two-vendor wire parity. Rebuilding it
   would duplicate ~3,000 lines of stronger coverage. Do not write it.
3. **Do not contaminate stdout.** Both scripts emit exactly one machine-read JSON line, pinned with
   `toStrictEqual` / `toEqual`. One extra field or line is red. Annotations go to
   `GITHUB_STEP_SUMMARY`, never to `write`.
4. **`npm` scripts are additive-only** (`AGENTS.md`). Add a `:x` sibling if you need one; never
   wrap, rename, or re-plumb an existing script.
5. **The bidirectional pin is the point.** A *seeded* corpus still described as empty must be just
   as red as an empty corpus described as seeded. The "seeded but claims empty" branch cannot run
   against the shipped repo, so it must be exercised with synthetic inputs in its own pure-module
   test — otherwise it is untested code that fails open on the one day it matters.
6. **In `.github/workflows/ci.yml`, touch only the two `- name:` scalars.** Never a `run:` line,
   never step order, never `permissions`/`concurrency`. `scripts/check-hosted-readiness.ts:392-405`
   text-matches nine `run:` substrings and its failure message points nowhere near these steps.
7. **Byte-exact literals live in one place.** Every pinned string belongs to a single exported
   constant; a curly quote or trailing space in a second copy is a red build with an opaque
   message. Keep the YAML step names ASCII-only.
## Ground truth (verified by the scoping agent — treat as hypothesis, per rule 4)

CI STEPS (verified verbatim)
- `.github/workflows/ci.yml:75-81` — comment block + `- name: Replay provider cassettes` / `run: npm run automation:cassette-replay`. Comment already admits "Skips (exit 0) with a loud stderr notice while the corpus is empty".
- `.github/workflows/ci.yml:83-89` — `- name: Evidence ladder with cassette replay tier` / `run: npm run automation:agent-eval-ladder:cassettes`.
- `package.json:65-66` — `"automation:agent-eval-ladder:cassettes": "vite-node --script scripts/run-agent-ladder-cassette-evidence.ts"`, `"automation:cassette-replay": "vite-node scripts/run-cassette-replay-canaries.ts"`.
- `.github/workflows/ci.yml` is ASCII except one em-dash at line 17. `permissions: contents: read` (lines 10-12) and `concurrency` (18-21) are deliberately pinned by comment.

THE VACUOUS GREEN
- `scripts/run-cassette-replay-canaries.ts:114-117` — `runCassetteReplayCanaries` returns `{ cassettes: 0, classification: 'cassette-corpus-empty', status: 'skipped' }` when the corpus reads zero.
- `scripts/run-cassette-replay-canaries.ts:143-162` — `main(write = console.log, warn = console.error, dependencies = productionReplayRunnerDependencies)`. On `status === 'skipped'` it calls `warn('run-cassette-replay-canaries: no provider cassettes are recorded, so the provider-contract check did not run. Seed the corpus with `npm run automation:agent-gemini-canary -- --record` against a live key.')`, then `write(JSON.stringify({ cassettes, classification, status: 'skipped' }))`, then `return 0`. The stderr line is the ONLY signal, and GitHub renders stderr as ordinary log text inside a collapsed, green step.
- `scripts/run-cassette-replay-canaries.ts:48-53` — `REPLAY_RUNNER_CLASSIFICATIONS_V1 = ['cassette-corpus-empty','replay-passed','replay-failed']`.
- `scripts/run-cassette-replay-canaries.ts:28-44` — `REPLAY_CANARIES_V1` knows exactly THREE canary ids with frozen argv: `agent-run-gemini-canary` (`--live --allow-remote-content --max-provider-dispatches=2`), `agent-invariant-gemini-canary` (`--live --allow-remote-content --max-provider-dispatches=1 --scenario=layer-opacity`), `agent-run-gemini-replay-canary` (`--live --allow-remote-content --max-provider-requests=3`). `docs/AUTOMATION.md:614` says "All five Gemini canaries accept `--record`" — the replay runner covers three of them, which `docs/AUTOMATION.md:673-676` acknowledges.
- `scripts/run-agent-ladder-cassette-evidence.ts:28-54` — `runCassetteLadderEvidence(args, write, warn, dependencies)`; same loud-stderr/exit-0 on `cassetteEvidence.status === 'skipped'` (lines 43-49); writes `canonicalStableJson(report)` at line 50; exit 1 only if rungs or replay failed (line 53).

THE CORPUS AND ITS CLAIMS
- `tests/cassettes/` contains exactly one file: `README.md` (2,884 bytes). Zero `.json`.
- `tests/cassettes/README.md:6` — `**This corpus is currently empty, and that is the expected shipped state.**` (bold sentence on one line).
- `tests/cassettes/README.md:10-13` — the remove-don't-rewrite policy.
- `tests/cassettes/README.md:15-27` — `## Recording`: one command only (`npm run automation:agent-gemini-canary -- --record`), needs `GEMINI_API_KEY`/`GOOGLE_API_KEY`. It does NOT say which canaries the replay runner actually replays, nor their argv, nor how to verify a seed.
- `docs/AUTOMATION.md:645` — `**The corpus ships empty and is never fabricated.**` (bold sentence on one line). `docs/AUTOMATION.md:638-641` describes the empty-corpus exit-0 behaviour.
- `PLAN.md:7542-7544` — the 2026-08-17 removal (`60501e2`, `74f20f0`): "The stale `flip-horizontal` cassette that had drifted from the transport contract was removed, and the canary test now permits future recordings instead of pinning to a recorded past."
- Nothing anywhere asserts that the corpus's real content and these two prose claims agree. `scripts/run-cassette-replay-canaries.test.ts:47-55` only asserts the ONE retired path `agent-run-gemini-canary/flip-horizontal/000-8416a64ac0cf.json` is absent — a hand-authored cassette at any other path passes today.
- `scripts/provider-cassette-io.ts:79-97` — `jsonFilesUnder` filters to `.json`; a smuggled `.txt`/`.yaml` fixture is invisible to `readCassetteCorpus` and therefore to any count-based check.

OPTION (3) IS ALREADY BUILT — DO NOT REBUILD IT
- `src/lib/automation/provider/geminiNodeTransport.test.ts` (1,116 lines) hand-authors documented GenerateContent payloads and runs them through the REAL `normalizeGeminiAutomationResponse`, asserting a closed taxonomy: the `it.each` at lines 662-693 maps 20 fixtures onto `GeminiProviderTerminalClassification.{UnsupportedPartShape, PromptBlocked, CandidateCount, FinishMaxTokens, FinishSafetyPolicy, FinishMalformedFunctionCall, MissingEmptyContent, FinishOtherKnown}` and asserts the message is the fixed `'Gemini provider response was blocked or incomplete.'` with no `SAFETY` leak. Further blocks cover malformed `functionCall.args`, duplicate provider ids, unsafe `thoughtSignature`, cyclic/oversized/proxy-trapped args, ambiguous STOP content, and `promptFeedback.blockReason`.
- `src/lib/automation/provider/responsesProtocol.test.ts` (1,869 lines) does the equivalent for the OpenAI Responses wire: `parses OpenAI function_call output items and assistant text` (:699), `rejects explicit non-success provider envelopes before exposing calls or provider detail` (:729), `rejects missing, duplicate, unsafe, and mixed-invalid provider call IDs without exposing partial calls` (:754), `returns bounded fixed errors for hostile getters and oversized output without throwing` (:771), `never executes or repairs after a malformed provider envelope` (:928).
- `src/lib/automation/provider/agentBrowserProviderTurn.test.ts:173` — `it.each(['gemini','openai'])('puts byte-identical %s bytes on the wire as the Node responder')`, i.e. wire parity for both vendors is already gated.
Conclusion: a "keyless vendor-wire fixture gate" would duplicate ~3,000 lines of existing, stronger coverage.

STATUS/ANNOTATION IDIOM: THERE IS NONE
- `grep -rn "GITHUB_STEP_SUMMARY|GITHUB_OUTPUT|::warning|::notice|GITHUB_ACTIONS" scripts/ .github/ src/ docs/` returns ZERO hits. No script in this repo has ever emitted a GitHub-runner artifact. Every CI script reports by printing one JSON line to stdout and prose to stderr (see `scripts/run-cassette-replay-canaries.ts:157`, `scripts/check-hosted-readiness.ts` error accumulation). So option (1) introduces a new (small) idiom rather than following one.

BUILD/TEST PLUMBING FACTS THAT CONSTRAIN THE LANE
- `vitest.config.ts:27-32` — `include: ['src/**/*.test.ts','src/**/*.test.tsx','scripts/**/*.test.ts','tests/e2e/agent-run-live-score.test.ts']`. A test under `tests/cassettes/` would NOT be collected; a new `scripts/*.test.ts` is collected automatically.
- `vitest.config.ts:43-64` — coverage `include` is `src/**` only. New `scripts/` modules carry no coverage-threshold risk.
- `scripts/provider-cassette-io.ts:5-8` — "`tsconfig.json` includes only `["src", "vite.config.ts"]`, so nothing under `scripts/` is checked by `npm run typecheck`." A new `scripts/` module is NOT typechecked unless `vite.config.ts` imports it (it imports `chunk-policy`, `sw-build`, `agent-run-build-flags`, `local-ai-companion-plugin` — nothing here).
- `eslint.config.js` — `scripts/**` IS linted. `quotes: single`, `no-empty` with `allowEmptyCatch: false`, `@typescript-eslint/no-unused-vars` error.
- `CHANGELOG.md:12-13` — "Internal refactors, tests, and docs-only changes don't need one." This lane is CI/docs/tests only.

THE SOURCE-SCANNING GUARD TRAP (grep-verified)
- `scripts/check-hosted-readiness.ts:392-405` reads `.github/workflows/ci.yml` as TEXT and requires nine substrings: `npm audit --audit-level=high`, `npm run docs:check`, `npm run hosted:check`, `npm run hosted:functions:verify`, `npm run test:coverage`, `npm run test:e2e`, `npm run build`, `supabase test db`, `npm run hosted:test:capacity`. All are `run:` lines. NEITHER cassette step is in that list.
- `scripts/check-hosted-readiness.ts:334-388` reads `.github/workflows/deploy.yml` including an ORDER-SENSITIVE `indexOf` walk — deploy.yml is out of scope entirely.
- `scripts/check-docs.ts:163-171` link-walks every `docs/**/*.md` plus `README.md` (recursive `readdir`), so a new docs file is auto-covered but `tests/cassettes/README.md` is NOT link-checked.
- No test anywhere reads `scripts/run-cassette-replay-canaries.ts` or `scripts/run-agent-ladder-cassette-evidence.ts` as text.

## Suggested design

*Labeled **suggested**. Deviate with justification, recorded in this file per rule 4.*

SCOPE DECISION FIRST: build (2) + (4) + the step-name half of (1) + the step-summary half of (1). DROP (3) entirely — it exists (see groundTruth). Do NOT re-seed, do NOT hand-author a cassette, do NOT change any exit code.

Do the steps in this order; step 6 pins steps 2-5, so it must be written last.

--- STEP 1: new pure module `scripts/provider-cassette-corpus-claims.ts` ---
Header comment must say: this module owns every sentence in the repo that asserts the cassette corpus is empty, wherever that sentence is written, plus the CI notice that says the gate is therefore vacuous — so the claim and the reality can only be changed together. Note the pure-core / thin-Node-shell seam explicitly (same split as `providerCassette.ts` vs `provider-cassette-io.ts`).

Exports, exact names and values:

```ts
export const EMPTY_CORPUS_CLAIMS_V1 = Object.freeze({
  automationDoc: '**The corpus ships empty and is never fabricated.**',
  ciLadderStep: '- name: Evidence ladder with cassette replay tier (0 recorded, tier empty)',
  ciReplayStep: '- name: Replay provider cassettes (0 recorded, wire-shape UNGATED)',
  corpusReadme: '**This corpus is currently empty, and that is the expected shipped state.**',
});
export type EmptyCorpusClaimId = keyof typeof EMPTY_CORPUS_CLAIMS_V1;

export interface CorpusClaimSourcesV1 {
  readonly automationDoc: string;
  readonly cassetteCount: number;
  readonly ciWorkflow: string;
  readonly corpusReadme: string;
}

/**
 * Pure, bidirectional. Returns the id of every claim whose PRESENCE disagrees
 * with the real cassette count: a seeded corpus that still calls itself empty
 * and an empty corpus that has quietly dropped the admission are both wrong.
 */
export function corpusClaimDisagreementsV1(
  sources: CorpusClaimSourcesV1,
): readonly EmptyCorpusClaimId[];
```
Implementation: `const empty = sources.cassetteCount === 0;` then for each of the four ids compare `haystack.includes(literal) === empty`; collect mismatches in the declaration order above; return `Object.freeze([...])`. `ciReplayStep` and `ciLadderStep` both read from `sources.ciWorkflow`.

Also in the same file, the CI notice + the ONE impure function (mark the seam with a comment — everything above is pure, everything below touches `process.env` and `node:fs`):

```ts
export interface CiStatusNoticeV1 {
  readonly detail: readonly string[];
  readonly headline: string;
  readonly title: string;
}

export const CASSETTE_CORPUS_UNGATED_NOTICE_V1: CiStatusNoticeV1 = Object.freeze({
  detail: Object.freeze([
    'The corpus is empty (`cassette-corpus-empty`), which is the expected shipped state — see `tests/cassettes/README.md`.',
    'While it is empty, a changed Gemini `finishReason` enum, part shape, or `functionCall` field will NOT fail this build.',
    'Hand-authored wire-shape coverage is unaffected: `geminiNodeTransport.test.ts` and `responsesProtocol.test.ts` still gate both vendors\' parsers against their closed failure taxonomies. Cassettes add recorded-exchange evidence on top of that, and add none today.',
    'Re-seeding needs a live billed key. Follow `tests/cassettes/README.md` > Re-seeding.',
  ]),
  headline: '0 cassettes replayed — provider wire-shape regression is UNGATED.',
  title: 'Provider cassette replay: nothing was checked',
});

/** Deterministic GitHub-flavoured Markdown. Pure: reads no env, touches no disk. */
export function formatCiStatusSummaryV1(notice: CiStatusNoticeV1): string;
```
`formatCiStatusSummaryV1` returns `['### ' + title, '', '**' + headline + '**', '', ...detail.map(d => '- ' + d), ''].join('\n')`.

```ts
/**
 * The one place this repo knows GitHub Actions exists. Appends to the runner's
 * step summary when GITHUB_STEP_SUMMARY names a file and does NOTHING otherwise,
 * so a local run behaves byte-identically. Never writes to stdout: both callers'
 * stdout is a single machine-read JSON line.
 */
export async function appendCiStatusSummary(
  notice: CiStatusNoticeV1,
  summaryPath: string | undefined = process.env.GITHUB_STEP_SUMMARY,
): Promise<void>;
```
Body: `if (!summaryPath) return;` then `const { appendFile } = await import('node:fs/promises'); await appendFile(summaryPath, formatCiStatusSummaryV1(notice), 'utf8');` (dynamic import matches `spawnCanary`'s existing style at `run-cassette-replay-canaries.ts:83`).

--- STEP 2: wire the notice into `scripts/run-cassette-replay-canaries.ts` ---
Add a FOURTH positional parameter to `main` (defaults keep every existing call site working):
```ts
export async function main(
  write: (line: string) => void = console.log,
  warn: (line: string) => void = console.error,
  dependencies: ReplayRunnerDependenciesV1 = productionReplayRunnerDependencies,
  annotate: (notice: CiStatusNoticeV1) => Promise<void> = appendCiStatusSummary,
): Promise<number> {
```
Inside the `report.status === 'skipped'` branch ONLY, between the existing `warn(...)` call and the existing `write(...)` call, insert `await annotate(CASSETTE_CORPUS_UNGATED_NOTICE_V1);`. Change nothing else: the `warn` prose, the `write` payload object, the field order, and `return 0` all stay byte-identical.

--- STEP 3: wire the notice into `scripts/run-agent-ladder-cassette-evidence.ts` ---
Add a FIFTH positional parameter `annotate` with the same default to `runCassetteLadderEvidence(args, write, warn, dependencies, annotate)`. Inside the existing `if (cassetteEvidence.status === 'skipped') { warn(...) }` block (lines 43-49), append `await annotate(CASSETTE_CORPUS_UNGATED_NOTICE_V1);` after the `warn`. Do not move `write(canonicalStableJson(report))` and do not touch the exit-code expression at line 53.

--- STEP 4: rename the two CI step names in `.github/workflows/ci.yml` ---
Line 80: `      - name: Replay provider cassettes` becomes `      - name: Replay provider cassettes (0 recorded, wire-shape UNGATED)`.
Line 88: `      - name: Evidence ladder with cassette replay tier` becomes `      - name: Evidence ladder with cassette replay tier (0 recorded, tier empty)`.
ASCII only — no em-dash, no colon-space, no `#` — so the plain YAML scalar stays valid and the byte-exact pin in step 6 is encoding-proof. Touch NOTHING else in the file: not the `run:` lines, not the surrounding comments' content, not step order, not `permissions`/`concurrency`. This is the highest-legibility part of the lane: it is visible on the PR check list without opening the job.

--- STEP 5: re-seed runbook in `tests/cassettes/README.md` ---
Keep `## Recording` as-is and add a new `## Re-seeding` section after `## Replaying`. It must contain, as plain fenced code (not Markdown links — this file is not link-checked, so links here rot silently):
1. What replay actually covers: the three ids in `REPLAY_CANARIES_V1`, each with the verbatim argv from `scripts/run-cassette-replay-canaries.ts:28-44`, and the note that `docs/AUTOMATION.md`'s "five canaries accept --record" is broader than what the replay runner replays.
2. The three exact record commands, e.g. `~/.config/ai-keys/run.zsh npm run automation:agent-gemini-canary -- --live --allow-remote-content --max-provider-dispatches=2 --record` and the two siblings, noting each bills a real request and flushes only on a pass.
3. Verify: `npm run automation:cassette-replay` must now print `"classification":"replay-passed"`, and `npm run automation:agent-eval-ladder:cassettes` must report `cassetteEvidence.classification: replay-passed`.
4. **The four claims you must retract in the same commit**, listed explicitly, because `scripts/provider-cassette-corpus-honesty.test.ts` will be red until you do: the bold sentence in this README, the bold sentence in `docs/AUTOMATION.md`, and the two `(0 recorded, ...)` suffixes in `.github/workflows/ci.yml`. Name the constant that holds them: `EMPTY_CORPUS_CLAIMS_V1` in `scripts/provider-cassette-corpus-claims.ts`.
5. Restate the remove-don't-rewrite rule for retirement.

--- STEP 6 (LAST): the two new test files --- see the `tests` field.

--- STEP 7: docs + PLAN ---
`docs/AUTOMATION.md`: add exactly ONE sentence in the "Recorded Provider Cassettes" paragraph that currently ends at line 641, e.g. "In CI the empty-corpus skip also writes a step summary saying the wire-shape gate is UNGATED, and the step's own name carries `(0 recorded, wire-shape UNGATED)` so the vacuity is visible without opening the job." Do NOT re-word line 645's bold sentence — it is pinned byte-exactly.
`PLAN.md`: one new dated top-level section at EOF, `## Cassette-corpus honesty: the vacuous green made legible (2026-08-21) ✅`, recording that option (3) was investigated and dropped as already-covered (cite the two test files and their line counts) and that re-seeding remains owner-gated on a billed key. If this lane runs inside a named improvement round, add it as that round's lettered lane entry instead. Write this file LAST.
No `CHANGELOG.md` entry (CI/docs/tests only, per `CHANGELOG.md:12-13`). No `package.json` change — AGENTS.md's additive-only npm-script rule is not engaged because no script is added, wrapped, or renamed.

## Tests

SOURCE-SCANNING GUARDS THAT MUST NOT BREAK (the trap — verified by grep, not inferred)
- `scripts/check-hosted-readiness.ts:392-405` reads `.github/workflows/ci.yml` as text and requires nine exact `run:` substrings. Neither cassette step is among them, so renaming the two `name:` lines is safe — but the implementer must not touch any `run:` line, must not reorder steps, and must re-run `npm run hosted:check` after editing the YAML.
- `scripts/check-hosted-readiness.ts:334-388` reads `deploy.yml` with an order-sensitive `indexOf` walk. deploy.yml is out of scope; do not open it.
- `scripts/check-docs.ts:163-171` link-walks `docs/**` + `README.md`. Adding a plain sentence to `docs/AUTOMATION.md` is safe; if a Markdown link is added it must resolve from the repo root. Re-run `npm run docs:check`.
- No test reads either cassette runner script as text (grep-confirmed), so the two script edits face no textual guard.

EXISTING TESTS THAT MUST STAY GREEN UNCHANGED (do not relax any of these — AGENTS.md forbids weakening a fail-closed test)
- `scripts/run-cassette-replay-canaries.test.ts:57-67` `skips loudly and exits zero when no cassettes are recorded` — asserts `JSON.parse(out[0]!)` `toStrictEqual({ cassettes: 0, classification: 'cassette-corpus-empty', status: 'skipped' })`. `toStrictEqual` means ANY extra field on the stdout JSON is a red build. The annotation must never travel through `write`.
- `scripts/run-cassette-replay-canaries.test.ts:47-55` `does not restore the retired incompatible Agent Run fixture` — leave exactly where it is; do not move it into the new honesty file (churn + risk of losing the pin).
- `scripts/run-cassette-replay-canaries.test.ts:91-102, 104-111, 113-122` — exit codes 1/0 and the tamper rejection.
- `scripts/run-agent-ladder-cassette-evidence.test.ts:51-70` — asserts `out[0]` parses, `report.version === 'agent-run-evidence-ladder-v3'`, rungs `['R1'..'R5']`, `cassetteEvidence` matches `{ status:'skipped', classification:'cassette-corpus-empty', cassettes:0, canaries:[] }`, and `fetchSpy` never called.
- `scripts/run-agent-ladder-cassette-evidence.test.ts:101-108` — `out` `toEqual([JSON.stringify({ status:'skipped', classification:'invalid-cassette-ladder-arguments' })])`, i.e. exactly one stdout line.
- `scripts/agent-run-evidence-ladder.test.ts` — the ladder report shape. Adding a field to `ReplayRunnerReportV1` would flow through `cassetteEvidenceFromReplayReportV1` (`scripts/agent-run-evidence-ladder.ts:144-160`) into `ownCassetteEvidence`'s exact-literal parser. Do not add fields to that interface.

TESTS TO UPDATE (two existing files, additive only)
- `scripts/run-cassette-replay-canaries.test.ts` — add ONE case: `it('reports the ungated status to the CI step summary while keeping stdout a single unchanged JSON line')`. Pass a spy as the new 4th arg to `main`; assert the spy received `CASSETTE_CORPUS_UNGATED_NOTICE_V1`, that `out` has length 1, and that `out[0]` still `toStrictEqual`-parses to the same three-field object. Add a second case asserting `annotate` is NOT called on the `replay-passed` path (seed the temp corpus, stub `runCanary` to exit 0).
- `scripts/run-agent-ladder-cassette-evidence.test.ts` — add ONE case: the 5th-arg spy fires on the skipped path, `out` still has exactly one line, and the parsed report still has `version === 'agent-run-evidence-ladder-v3'` with the same rung list.

NEW TEST FILE A — `scripts/provider-cassette-corpus-claims.test.ts` (pure, synthetic inputs, BOTH branches)
This exists because the honesty guard's "seeded corpus still claims empty" branch can never execute against the real repo while the corpus ships empty; without synthetic coverage that branch is dead code that will misfire the day it matters.
- `describe('empty-corpus claim agreement')` with four `it`s over `corpusClaimDisagreementsV1`:
  1. empty + all four literals present -> `toStrictEqual([])`.
  2. empty + README literal removed -> `toStrictEqual(['corpusReadme'])`.
  3. seeded (`cassetteCount: 1`) + all four literals still present -> `toStrictEqual(['automationDoc','ciLadderStep','ciReplayStep','corpusReadme'])` (declaration order).
  4. seeded + all four literals retracted -> `toStrictEqual([])`.
- One `it` on `formatCiStatusSummaryV1`: deterministic Markdown, contains `UNGATED`, starts with `### `, one `- ` per detail line.
- Two `it`s on `appendCiStatusSummary`: with `summaryPath` pointing into an `mkdtemp` directory it appends (call twice, assert both blocks present, i.e. append not overwrite); with `summaryPath` `undefined` it writes nothing and resolves. Use the `beforeEach`/`afterEach` `mkdtemp`/`rm` idiom from `scripts/provider-cassette-io.test.ts:34-35`.

NEW TEST FILE B — `scripts/provider-cassette-corpus-honesty.test.ts` (reads the four REAL files)
- `describe('provider cassette corpus honesty')`.
- `it('keeps the corpus, both docs, and both CI step names telling the same story')`: `readCassetteCorpus(CASSETTE_CORPUS_ROOT)`; `readFile` of `join(CASSETTE_CORPUS_ROOT,'README.md')`, `resolve(CASSETTE_CORPUS_ROOT,'../../docs/AUTOMATION.md')`, `resolve(CASSETTE_CORPUS_ROOT,'../../.github/workflows/ci.yml')`; then `expect(corpusClaimDisagreementsV1({ automationDoc, cassetteCount: corpus.cassettes.length, ciWorkflow, corpusReadme })).toStrictEqual([])`.
- `it('lets nothing but README.md live in an empty corpus')`: `readdir(CASSETTE_CORPUS_ROOT, { recursive: true, encoding: 'utf8' })`, normalise `sep` to `/`, FILTER OUT any path segment starting with `.` (`.DS_Store` is gitignored at `.gitignore:13` but still lands on macOS working trees), sort, and when `corpus.cassettes.length === 0` assert `toStrictEqual(['README.md'])`. This is the pin that catches a hand-authored non-`.json` fixture, which `jsonFilesUnder` (`scripts/provider-cassette-io.ts:79-97`) silently ignores.
- Do NOT invoke `runCassetteReplayCanaries` here with a throwing `runCanary` stub — the day the corpus is seeded that would spawn/throw and fail for the wrong reason.
- Write a header comment stating the guard is bidirectional and naming `EMPTY_CORPUS_CLAIMS_V1` as the single place to edit when the corpus is seeded.

MUTATION AUDIT THE VERIFIER SHOULD RUN (per CLAUDE.md's audit-by-mutation rule)
1. Delete the bold sentence from `tests/cassettes/README.md:6` -> file B must go red on `corpusReadme`; restore byte-identically.
2. Strip ` (0 recorded, wire-shape UNGATED)` from `ci.yml` -> file B red on `ciReplayStep`; restore.
3. Drop `await annotate(...)` from `run-cassette-replay-canaries.ts` -> the new case in `run-cassette-replay-canaries.test.ts` must go red; restore.
4. Change `formatCiStatusSummaryV1`'s `'### '` prefix -> file A red; restore.
Beware the equivalent mutant here: assertions 1 and 2 are guarded only by file B, and the seeded branch only by file A case 3 — verify both independently.

GATES: `npm run lint`, `npm run typecheck`, `npm run test:coverage` (coverage `include` is `src/**` only, so the new `scripts/` module moves no threshold), `npm run docs:check`, `npm run hosted:check` (the ci.yml text scanner), `npm run build`. Note that `npm run typecheck` does NOT cover `scripts/` (`tsconfig.json` includes only `["src","vite.config.ts"]`) — type errors in the new module surface only under vitest/lint, so do not treat a green typecheck as proof the module compiles.

## ADR and doc obligations

NO ADR REQUIRED — and this is a checked conclusion, not an assumption.

`AGENTS.md:346-348` is the operative rule: "**New agent authority requires an ADR first** (export, network, filesystem, spatial, cross-document, or any consent-model change) — follow the ADR 0004-0008 pattern: closed grammar, invariant proof, receipt." That list scopes AGENT authority — what the agent runtime may reach. This lane adds none of it:
- No network: nothing here can fetch; the replay path already provably cannot (`scripts/run-cassette-replay-canaries.ts:9-13`, and `run-agent-ladder-cassette-evidence.test.ts:53-54,68` stubs `fetch` and asserts zero calls). The new code makes no request.
- No filesystem authority: the one new write is `appendFile` to a path the GitHub runner itself supplies in `GITHUB_STEP_SUMMARY`, inside a `scripts/` Node file that ships in no bundle, is reachable from no agent tool, and is a no-op when the env var is absent.
- No consent, export, spatial, or cross-document surface is touched. No new capability, no new command, no parity-table movement.
Two adjacent AGENTS.md rules ARE engaged and are satisfied by construction: "npm scripts are additive-only" (no script is added, wrapped, renamed, or re-plumbed) and "Never weaken a fail-closed test to make it pass" (every existing `toStrictEqual`/`toEqual` stdout assertion must survive byte-identically).

DOCS
- `docs/AUTOMATION.md` — one sentence, in the "Recorded Provider Cassettes" paragraph that ends at line 641, describing the step summary and the renamed step. Line 645's `**The corpus ships empty and is never fabricated.**` must NOT be re-worded: the honesty test pins it byte-exactly.
- `tests/cassettes/README.md` — the new `## Re-seeding` runbook (option 4). Line 6's bold sentence must NOT be re-worded, same reason.
- `README.md` — no change (no new `docs/` file, so no doc-index entry).
- `CHANGELOG.md` — no entry. `CHANGELOG.md:12-13` states "Internal refactors, tests, and docs-only changes don't need one," and nothing here is user-visible.
- `PLAN.md` — one new dated top-level section at EOF: `## Cassette-corpus honesty: the vacuous green made legible (2026-08-21) ✅`. It must record (a) that the vacuous green is now legible but deliberately still green, (b) that option (3) was investigated and dropped because `geminiNodeTransport.test.ts` and `responsesProtocol.test.ts` already gate both vendors' parsers, and (c) that re-seeding stays owner-gated on a billed key. The relevant history to cross-reference is `PLAN.md:7542-7544` (the 2026-08-17 removal, `60501e2`/`74f20f0`) — reference it, do not edit that closed ✅ section.
- No `docs/agents/` playbook change: those cover agent method, not CI reporting.

## File ownership

This lane owns exactly these paths and nothing else. `PLAN.md` is **excluded** by rule 2 even where
the scoping text below names it.

- scripts/provider-cassette-corpus-claims.ts (NEW)
- scripts/provider-cassette-corpus-claims.test.ts (NEW)
- scripts/provider-cassette-corpus-honesty.test.ts (NEW)
- scripts/run-cassette-replay-canaries.ts (add 4th `annotate` param to `main` + one `await annotate(...)` line in the skipped branch; nothing else)
- scripts/run-cassette-replay-canaries.test.ts (two added `it`s; do not modify existing cases)
- scripts/run-agent-ladder-cassette-evidence.ts (add 5th `annotate` param + one `await annotate(...)` line in the skipped branch; nothing else)
- scripts/run-agent-ladder-cassette-evidence.test.ts (one added `it`; do not modify existing cases)
- .github/workflows/ci.yml (lines 80 and 88 ONLY — the two `- name:` scalars; never a `run:` line, never step order, never `permissions`/`concurrency`) — HOT: any CI-touching lane wants this file; check with the orchestrator before starting
- tests/cassettes/README.md (add a `## Re-seeding` section; leave line 6's bold sentence byte-identical)
- docs/AUTOMATION.md (ONE added sentence in the `Recorded Provider Cassettes` paragraph ending at line 641; line 645's bold sentence must stay byte-identical) — HOT: every automation lane edits this file; keep the diff to one sentence in one paragraph
- PLAN.md (one new dated section appended at EOF) — HOT: every lane appends here; write it LAST, or hand the paragraph to the orchestrator to apply at merge

### Added by the orchestrator after the first handoff attempt (2026-08-21)

Two lanes correctly refused to start because this list was incomplete. It now also includes:

- **this spec file itself** — rule 4 requires deviations to be recorded here, which is impossible if
  the file is unowned. Edit it *only* to add dated `> **DEVIATION (implementation, 2026-08-21): …**`
  blockquotes; do not restructure or rewrite the spec.
- **`CHANGELOG.md` is deliberately NOT included.** `CHANGELOG.md:12-13` states that internal
  refactors, tests, and docs-only changes do not need an entry, and this lane is exactly that. If you
  conclude otherwise, stop and say so rather than editing it.

## Risks — what could silently break

WHAT COULD SILENTLY BREAK
1. **stdout contamination — the single biggest risk.** Both scripts' stdout is one machine-read JSON line. `run-cassette-replay-canaries.test.ts:62-64` uses `toStrictEqual`, so one extra field is red; `run-agent-ladder-cassette-evidence.test.ts:106` uses `toEqual` on the whole `out` array, so one extra LINE is red. Any annotation routed through `write` breaks both.
2. **Report-shape leakage into the evidence ladder.** `cassetteEvidenceFromReplayReportV1` (`scripts/agent-run-evidence-ladder.ts:144-160`) copies `report.status`, `classification`, `cassettes`, `canaries` straight into the ladder block, which `ownCassetteEvidence`/`parseEvidenceLadderOptions` validate against exact literals. Adding a field to `ReplayRunnerReportV1` or a new value to `REPLAY_RUNNER_CLASSIFICATIONS_V1` can fail the ladder parser far from the edit.
3. **The ci.yml text scanner.** `scripts/check-hosted-readiness.ts:392-405` matches nine `run:` substrings in ci.yml. Renaming `name:` is safe; a stray reformat of a `run:` line is a `npm run hosted:check` failure whose message ("CI is missing a production release gate: ...") points nowhere near the cassette steps.
4. **Byte-exact literal drift across four files.** The honesty guard pins strings in `.github/workflows/ci.yml`, `tests/cassettes/README.md`, and `docs/AUTOMATION.md`. A curly quote, a hyphen where an em-dash belongs, or a trailing space produces a red build with an opaque message. Mitigation is structural: every pinned literal lives ONLY in `EMPTY_CORPUS_CLAIMS_V1`, and the YAML step names are deliberately ASCII-only (ci.yml is ASCII today except one em-dash at line 17).
5. **The dead seeded branch.** `corpusClaimDisagreementsV1`'s "seeded but still claims empty" path can never run against the shipped repo. Without `scripts/provider-cassette-corpus-claims.test.ts` exercising it with synthetic inputs, it is untested code that will fail open on the one day it is needed. This is why the pure module is split out rather than inlined into the honesty test.
6. **`.DS_Store` and other dotfiles.** The directory pin must filter path segments starting with `.` or it goes red on macOS working trees (gitignored at `.gitignore:13`, but present on disk).
7. **No typecheck safety net.** `tsconfig.json` includes only `["src","vite.config.ts"]`; `scripts/` is not typechecked (`scripts/provider-cassette-io.ts:5-8`). A green `npm run typecheck` proves nothing about the new module — vitest and eslint are the only gates on it.
8. **`GITHUB_STEP_SUMMARY` append vs. overwrite.** `appendFile`, never `writeFile`: other steps in the same job may write there, and the summary is cumulative.

WHAT THE IMPLEMENTER MUST NOT DO
- MUST NOT create any file under `tests/cassettes/` other than editing `README.md`. No hand-authored, synthesized, or documentation-copied cassette, for any reason, including "to test the seeded branch" — that is exactly the fabrication `tests/cassettes/README.md:6-13` forbids, and the new directory pin will catch it. Tests that need a corpus create a temp one (`mkdtemp`), as `run-cassette-replay-canaries.test.ts:25` already does.
- MUST NOT change any exit code. The empty-corpus path stays exit 0. `scripts/run-cassette-replay-canaries.ts:150-152` argues why in the source — "a red build for missing evidence teaches people to ignore red builds" — and `docs/AUTOMATION.md:639-641` repeats it. Making the step red is the obvious-looking "fix" and is out of scope; this lane makes the vacuity legible, not fatal.
- MUST NOT build option (3). It already exists twice over.
- MUST NOT touch `deploy.yml`, `package.json`, `CHANGELOG.md`, or anything under `src/`.
- MUST NOT relax, rename, or delete any existing assertion in the two cassette test files; additions only.
- MUST NOT emit `::warning::`/`::notice::` workflow commands. Rejected deliberately: the runner's parsing of workflow commands on stderr is not something this repo can verify, and routing them to stdout would break risk 1. A line that may or may not render is precisely the half-truth this codebase's prose refuses. The step summary plus the step name are fully determinate; that is the whole mechanism.
- MUST NOT move `run-cassette-replay-canaries.test.ts:47-55` (the retired-fixture pin) into the new honesty file.

## Open decisions (resolved by the orchestrator unless noted)

- OPTION 3 IS ALREADY BUILT — recommend DROP, and this is the lane's most valuable finding. `src/lib/automation/provider/geminiNodeTransport.test.ts` (1,116 lines) hand-authors documented GenerateContent payloads and runs them through the real `normalizeGeminiAutomationResponse`, with a 20-case `it.each` at lines 662-693 asserting the closed `GeminiProviderTerminalClassification` taxonomy and the fixed non-leaking message. `src/lib/automation/provider/responsesProtocol.test.ts` (1,869 lines) does the same for the OpenAI Responses envelope (:699, :729, :754, :771, :928). `agentBrowserProviderTurn.test.ts:173` already gates byte-identical wire parity for both vendors. Rebuilding this would duplicate ~3,000 lines of stronger existing coverage. If the owner disagrees, the ONLY genuine gap I found is that the OpenAI *transport* file `openaiNodeTransport.test.ts` is 44 lines — but response-shape parsing for OpenAI lives in `responsesProtocol.ts`, not the transport, and is covered there.
- RECOMMENDED RANKING BY VALUE-PER-EFFORT, all four in ONE lane: (a) the ci.yml step rename — ~2 lines, and the only change visible on a PR's check list without opening a job; (b) the honesty pin (option 2) — ~60 lines across two test files, converts an unenforced prose claim into a bidirectional gate; (c) the re-seed runbook (option 4) — ~30 lines of Markdown, and it is what makes (b) humane, since without it a re-seeder hits four red pins with no map; (d) the step-summary body (option 1's larger half) — ~35 lines and the lane's only new impurity. If the lane must shrink, cut (d) and keep (a)+(b)+(c). Do NOT split these across lanes: they share `ci.yml`, `tests/cassettes/README.md`, `PLAN.md`, and both runner scripts, so parallel lanes would conflict on every shared file, and (b) exists precisely to pin what (a) and (c) write.
- Should the honesty guard also pin the `docs/AUTOMATION.md` sentence, or only the corpus README? RECOMMEND pinning both. `docs/AUTOMATION.md:645` makes the same claim independently and is the file a reader is most likely to reach first; leaving it unpinned means a seeded corpus could still be described as empty in the doc people actually read. Cost is four lines.
- Where should the new honesty test live — a new file, or appended to `scripts/run-cassette-replay-canaries.test.ts` beside the existing retired-fixture pin? RECOMMEND a new file `scripts/provider-cassette-corpus-honesty.test.ts`. The existing file has a module-scope `beforeEach` that mints a temp corpus per test (line 25); a pure repo-state guard should not inherit that, the dedicated name is greppable, and it keeps the lane's ownership boundary clean for parallel worktrees. Leave the retired-fixture pin where it is.
- Should the empty-corpus CI step be made to FAIL instead? RECOMMEND NO, firmly. The source already argues the case (`run-cassette-replay-canaries.ts:150-152`) and the docs repeat it (`docs/AUTOMATION.md:639-641`). This is the change an implementer is most likely to make unbidden; the lane brief must forbid it explicitly.
- The lane's PLAN.md placement depends on whether it runs standalone or inside a named improvement round. If standalone, a new dated section at EOF matching the file's existing convention; if inside a round, a lettered lane entry under that round's heading. The owner or orchestrator should say which before the lane starts, since PLAN.md is the file every parallel lane wants.


## Acceptance

Run the full gate sweep from the lane worktree root:

```
npm run lint          # eslint . — zero errors (warnings are the exhaustive-deps backlog)
npm run typecheck     # tsc --noEmit
npm run build         # tsc -b && vite build ONLY — it does NOT run the bundle gate (corrected 2026-08-26)
npm run test          # vitest run
npm run docs:check
npm run automation:check
npm run automation:artifacts:check
npm run agent:parity:check
npm run ui:contract:check
npx vite-node scripts/check-bundle-budget.ts
```

Every one must be green.

> **ORCHESTRATOR CORRECTION (2026-08-21):** this paragraph originally claimed `npm run build` also
> runs the bundle-budget gate. **It does not**, and three lanes independently found this. `package.json`
> defines `build` as exactly `tsc -b && vite build`, and `vite.config.ts`'s `closeBundle` hook only
> rewrites the CSP header and stamps the service worker. The authoritative budget evidence is the
> explicit `npx vite-node scripts/check-bundle-budget.ts` command listed above — run it separately and
> report its figures.

If a budget trips, the fix is **not** to raise a budget constant.

## Report

Your closing summary must contain, concretely:

1. **What you built**, file by file, with the actual symbol names and constant values you used.
2. **Every deviation** from this spec, each also recorded as a dated blockquote in this file.
3. **Gate evidence**: the actual numbers — vitest file/test counts, typecheck/lint/build status,
   and the four bundle-budget figures (entry / boot / install-precached / on-demand agent-run) with
   their headroom. "All tests pass" is a claim; the counts are evidence.
4. **The `PLAN.md` paragraph** you would have written (rule 2 — you do not apply it yourself).
5. **Anything you deliberately did not do**, and why. A spec's "treat X as follow-up only if needed
   — and say so rather than half-landing it" clause is binding.
