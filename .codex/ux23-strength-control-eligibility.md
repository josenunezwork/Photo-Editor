# UX23 — Relevant Agent Strength Controls

Date: 2026-09-28
Status: complete — qualified locally; landing refs are recorded in durable evidence
Baseline: `0347ffba24ad24091815edb07ef7d882c187df0e`
Checkout: attached `agent-engine-ux`, branch `codex/agent-engine-ux`.

Read AGENTS.md, PLAN.md, `docs/agents/automation-contracts.md`,
`docs/agents/e2e-discipline.md` and `docs/agents/verify-baseline.md` first.

## Evidence and intended behavior

UX22's phone review screenshot shows “The document changed” below the exact
visibility proposal, while its browser regression proves unchanged document,
active layer, revision and history before approval. Durable evidence is on the
primary checkout under `.artifacts/test-results/ux22-qualification-a5012e5a/`.

Source tracing finds that `proposalStrengthBinding` and
`agentPlanCanvasStagingV1` use family-level eligibility. All layer-property
proposals therefore qualify for a strength rail. The coordinator's existing
`resolveStrengthScaler` correctly rejects visibility, blend mode and mixed
orthogonal changes as not pure magnitude. `AgentProposalStrengthRail` collapses
that refusal into frame loss and renders the document-change notice.

Offer continuous strength only for a valid, numeric, non-neutral proposal whose
existing coordinator rules can scale the whole edit. Binary, enumerated, mixed,
toggle/remove and neutral requests keep their exact preview and reviewed action
without an irrelevant strength rail or its failure notice. Preserve opacity and
numeric effect/adjustment strength, including the runtime drift/refusal fences.

## Suggested design and constraints

1. Export a synchronous admission predicate from the existing preview coordinator.
   Reuse its closed parsing, scaler, magnitude-purity and neutral-identity rules.
   Do not duplicate proposal grammar or add an asynchronous eligibility probe.
2. Require that predicate before mounting a proposal strength binding and before
   assigning the optional plan strength binding. Retain the plan's exact preview
   requests, title, target and review authority when strength is absent.
3. Inspect the null-binding fallback. It must preserve Show on Canvas, exact
   approval, Start Over and Stop without replacing the false notice with another
   irrelevant control. Record any required narrow presentation change before
   implementation. Preserve provider-source behavior unless a concrete defect
   requires a separately recorded adjustment.
4. This is presentation admission only. Preserve consent, checked execution,
   release capabilities, document identity, cancellation, history, resource
   accounting and source/recipient boundaries. Runtime strength derivation still
   validates every request independently; this predicate grants no authority.
5. No dependencies, tools, command IDs, source moves or budget changes. Record
   ADR 0068 closure evidence if the workspace change crosses its seam threshold.

## Ownership and sequence

One writer at a time in the integration checkout:

- Root: this scope, index, PLAN, changelog and final evidence/landing.
- Engine builder: preview coordinator and its tests; workspace strength binding
  and its existing mounted tests; plan canvas staging and its tests. Any extra
  presentation file requires a concrete read-only finding and ownership update.
- Browser builder after engine release: the existing local visibility browser
  regression and bounded strength acceptance coverage. No concurrent Vite or
  tracked edits during browser runs.
- Architect, reviewer and UX reviewer: read-only. Verifier: logs/artifacts and
  the one frozen combined-tree landing gate. No product edits.

## Verification and evidence

- Preserve a baseline behavioral failure before production edits: a visibility
  plan/proposal must retain exact preview but have no strength binding/notice.
- Focused coordinator tests cover valid numeric proposals, visibility, blend
  mode, mixed opacity/visibility, toggle/remove, registry enum/boolean fields,
  neutral values and invalid input. Existing derivation checks remain intact.
- Plan tests prove preview continuity with absent strength and retained strength
  for a valid numeric edit. Mounted tests cover the actual proposal binding;
  use the real browser for native approval/history evidence where appropriate.
- Browser: follow the established phone proposal and applied-preview lifecycle;
  prove no misleading notice before approval, unchanged native state, one exact
  commit, presentation-only Keep, Stop and native Undo. Prove a meaningful
  strength control remains available for an eligible numeric edit. Use real
  signals and preserve failure traces before reruns.
- Node 24.20.0 quick verification before each commit. Final frozen tree: install,
  `npm run gate`, standalone privacy inspection and local dev/HTTP smoke. Keep
  all existing budgets and assertions. Record actual counts, timings and limits.
- Fast-forward clean local main only after qualification, then prove executable
  tree parity and run main's quick check. No push or deployment.

Scratch evidence: `/private/tmp/ux23-qualification/`. Durable evidence is copied
to the primary checkout under `.artifacts/test-results/ux23-qualification-0bb8ea52/`.

### Scope refinement — fixed comparison fallback

Read-only UX review finds that a null proposal strength binding exposes
`ProposalPreviewControls`, which always offers Compare Options. For visibility
or blend-only edits this would replace the false notice with a guaranteed
`no-scalable-delta` refusal. Hide unavailable fixed comparison and omit the empty
local-canvas fallback section; keep exact Preview on provider routes.

Continuous strength and fixed comparison have different existing contracts.
Continuous V2 requires magnitude purity. Fixed V1 may retain orthogonal fields
while offering two or more exact reviewed numeric variants. Its eligibility must
share the existing fixed tuple, identity skipping, canonical deduplication and
closed reparsing rules, preserving valid mixed and provider comparisons. Do not
reuse the V2 purity predicate as the V1 gate or duplicate that derivation loop.

Extend the sole engine builder's ownership to `AgentRunDecisionRegion.tsx`,
`ProposalPreviewControls.tsx` and their focused tests for this narrow presentation
input. The coordinator remains the single source of both eligibility rules.
Record the final helper/extraction shape after architecture review.

## Implementation and focused evidence

The coordinator exports `proposalStrengthContinuousEligibleV2` for the continuous
rail and `proposalStrengthFixedEligibleV1` for fixed comparison. One private
`collectFixedStrengthDraftsV1` performs the existing V1 preparation and is shared
by the eligibility predicate and asynchronous derivation. Hashing retains the
original raw canonical string, fingerprint domain and option order. Runtime V2
derivation and all release/execution checks remain unchanged.

The proposal binding checks continuous eligibility. The plan staging producer
sets only its optional strength seat to null when ineligible. The decision
region derives fixed availability directly, and `ProposalPreviewControls` hides
only the unavailable comparison. A provider proposal retains exact Preview;
the local canvas route omits an empty fallback section. Real busy/notice content
remains visible. This applies the same fixed eligibility to every source while
retaining valid mixed-field comparison.

> **DEVIATION (implementation, 2026-09-28):** a layer-property preset requires an
> observed active-layer binding and the existing plan staging producer already
> refuses its unresolved frame. The producer regression therefore uses the real,
> admitted parameterless `invert-colors` preset. Its frame, request, title and
> target remain exact while the inappropriate strength seat disappears. The
> coordinator matrix and real phone regression cover visibility separately.

The initial partial implementation was revised to share fixed candidate
preparation, place the plan gate at its producer and preserve original source
formatting. Root completed that slice after the builder released the checkout.
The original partial diff is retained as scratch evidence, not qualified code.

Under `engine-lane/`:

- `plan-fixture-operation-error.log`: the first added fixture named `invert`
  instead of the preset's actual `invert-perceptual` operation; it is a fixture
  error and supplies no defect proof.
- `plan-baseline-red.log`: the unchanged staging producer retains the exact
  preview but incorrectly assigns a strength seat; 1 added assertion fails,
  6 existing tests pass.
- `focused-root.log`: 75 tests across coordinator, staging and controls pass.
  The 19-case matrix compares both eligibility predicates with actual derivation,
  including mixed numeric/boolean/enum, invalid, neutral and one-survivor cases.
- `verify-quick-root.log`: a leftover quote-format mismatch fails lint before
  unit tests; corrected without suppressions or unrelated source reformatting.
- `verify-quick-root-final.log`: 32 files, 732 tests pass, including existing
  mounted opacity-rail and execution/review coverage.

### ADR 0068 closure evidence

`measure-closure-ports.ts` compares the original and candidate workspace over the
same logical range, from the CR3 strength-binding marker through the next
interactive-checkpointing marker. Both report 44 identifiers read and 42 residual
ports; the identifier sets are unchanged. Exact bounds and results live in
`engine-lane/closure-baseline.json` and `closure-candidate.json`. This is the
current matched measurement; it does not reuse the historical 46-port count.
The only new workspace dependency is a module-level pure admission function.
No new closure state, ref, hook, setter or outward prop is introduced.

## Browser acceptance and review

Product commit `14513f71` and browser commit `c9c241f9` retain the exact
visibility review without a strength rail, strength refusal notice, Compare
Options or empty local-preview section. The real 390 × 720 flow first observes
local preflight, enters the proposal canvas peek and returns to focused exact
review. Only then does it assert the unavailable controls are absent and Show
on Canvas remains. Existing native oracles remain intact: unchanged document
and history before approval, one exact visibility commit, presentation-only
Keep, live Stop, native Undo and zero companion requests.

The same focused run also passes the existing 375 × 812 opacity strength case,
including touch release and native history. `browser-lane/list.log` confirms
exactly two cases, and `focused-first.log` records 2 passed in 13.6 seconds.
The builder's quick and docs checks pass. Review and result screenshots are
preserved under `browser-lane/` before the shared gate can replace browser output.
Provider fixed comparison remains covered by the coordinator matrix and mounted
controls; this slice adds no live-provider or separate artifact-suite claim.

Independent source review of `14513f71` finds no blockers. Root's screenshot
inspection confirms that the exact visibility card and Show on Canvas remain,
and the misleading notice and empty fallback are absent. The browser separately
checks approval reachability before scrolling to the details screenshot.
No manual desktop review is claimed; the landing gate includes the existing
five-viewport census and complete editor and Agent Run suites.

### Browser baseline proof

Final review required proving that the new absence assertions catch the old
lazy strength failure. The exact `c9c241f9` test file was applied alone to the
clean secondary checkout at pre-UX23 `17d1ba82`, then listed and run once under
the same Node runtime and port band. It fails at the strength-notice assertion:
expected zero, received one across all 34 observations during the 15-second
assertion window. The preceding rail absence passes because the old rail has
already refused. No waits or production changes were added to this probe.
The final test therefore catches the measured defect on the baseline and passes
on the candidate. The secondary checkout was restored clean at `17d1ba82`.

`browser-baseline/` preserves the list, failure log, screenshot, error context
and trace. The shell wrapper used zsh's reserved `status` name after Playwright
returned, so no explicit numeric exit-code file was saved; the complete log
records the one intended assertion failure. No qualification gate had started.

Independent visual review confirms the exact visibility card, canvas return
control and result layout remain coherent, with no empty chrome or horizontal
clipping in the captured phone states. Focus and native lifecycle behavior are
proved by the browser assertions, not inferred from screenshots.

## Frozen qualification and local landing

Frozen `0bb8ea5276729c3b3102d090fecac530cf8df117` passes the shared gate under
Node 24.20.0 / npm 11.16.0 in 17m11s. The tree remains unchanged throughout:

- Verify and production build: 54 seconds.
- Complete unit corpus: 1,549 files, 19,692 passed and 32 existing skips; 3m18s.
- Editor browsers: 200 passed; 3m35s.
- Agent Run browsers: 269 passed; 7m40s, including the exact visibility flow
  and the existing numeric opacity strength case.
- Five-viewport census: PASS; 1m44s. Existing color-panel improvement notices
  are outside this slice and are not attributed to its changes.
- Bundle budgets and shape guards: PASS; 1 second, all limits unchanged.

Gzip sizes are entry 214.65/340 kB, boot 551.50/700 kB, install-precached
1123.73/1126 kB, Agent Run 639.92/642 kB and other on-demand 349.76/356 kB.
Standalone privacy inspection passes. The local dev server returns HTTP 200
and 2,601 bytes, then stops; port 5499 has no listener. No separate agentic
artifact suite or live external provider was run in this slice.

Independent source and visual reviews are clear. The closeout changes only this
specification and PLAN.md; local main receives the qualified executable tree by
fast-forward after its own quick check. `landing.txt` records actual qualified
and final refs, parity and clean status. Logs, baseline failures, traces, screenshots,
closure measurements and the census report remain in the durable directory.
Nothing is pushed or deployed, and the heartbeat continues.

## Next bounded candidate

The visibility review's confidence explanation conflates a missing numeric visual
prediction with the executor's exact layer-value check. Investigate precise
conditional copy while preserving `expectationOk`, confidence reasons and bands,
outcome grammar, repair, consent and native execution. A replacement neutral
reason is not score-neutral: removing the existing undermining reason can raise
the band. Any follow-up should prove band and reason parity and keep provider,
malformed, opacity and blend requests outside this visibility-only explanation.
Read-only findings are preserved in `next-candidate.txt`; no implementation or
additional engine defect is claimed in UX23.
