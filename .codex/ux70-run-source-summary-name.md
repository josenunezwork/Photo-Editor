# UX70 — Run Source Summary Name

Read AGENTS.md, PLAN.md and UX69 first. Start from clean local 93074a53 in
the attached agent-engine-ux worktree. Root is the sole writer; independent
GPT-6.1 Sol architecture, product and adversarial source specialists are
read-only. The owner says not to test until the end. Defer all tests,
quick/type/lint/docs checks, builds, browsers, servers, smoke, installs and
gates. Keep qualified published main b2ddd3c1 unchanged. This is a local,
unqualified candidate.

## Source evidence and goal

AgentRunSourceSelector derives effectiveLabel from visibleOptions, displays
it in the collapsed summary, then passes only Run source as summaryLabel.
IntakeDisclosure puts that short label in aria-label, overriding the visible
source. Agent intake and CreativePlanner share this selector. The summary's
accessible name therefore omits the visible effective source by source
inspection; native speech/voice matching has not been observed.

Make the accessible name include the visible title followed by the complete
existing effectiveLabel. Keep the bare title when the effective source has
no visible option. Change no visible text, layout, source resolution or
execution authority.

## Suggested design and constraints

Compose summaryLabel locally as Run source, an em dash and effectiveLabel
when nonempty, with the existing bare title as fallback. Reuse the existing
strings; add no sentence, helper, module, import, hook, state, ref or public
API to product code. Keep the shared IntakeDisclosure component unchanged.
Record justified deviations in this specification.

1. Use effectiveLabel, never the retained choice. Keep visibleOptions,
   automatic fallback, checked radio state, explicit selection and caller
   status/recipient derivation unchanged.
2. Preserve empty-label behavior without a dangling separator or an invented
   recipient. Do not add a new source or make a hidden source available.
3. Preserve native details/summary opening, focus, keyboard reachability,
   fieldset locks and described reasons. Selecting or opening the source
   chooser grants no provider, consent, mutation or external authority.
4. Preserve goal/preview retirement, Stop, Undo/data, provider/recipient,
   one-use review, resource accounting, lazy loading and fixed bundle limits.
5. Migrate only affected existing reader selectors/assertions. Require the
   full current Local planner name in the direct component fixture. Dynamic
   native readers remain scoped to their existing disclosure and require the
   title/separator prefix of the nonempty-label branch. Preserve exact matching
   for other disclosures and their idempotent open-state expectations.
6. The live Gemini evaluator needs a selector-only source migration and a
   matching current SHA-256 entry in CURRENT_LIVE_EVALUATOR_SOURCE_SHA256.
   Keep dated source digests, historical evidence, evaluator admission,
   scoring, payloads and safety assertions unchanged. No billed run is
   authorized or implied by this source migration.

## Ownership and reader inventory

Root owns AgentRunSourceSelector's summaryLabel expression and its existing
co-located fixture, affected native readers under tests/e2e, the single
current evaluator digest in scripts/check-docs.ts, CHANGELOG.md, this spec,
the .codex index, UX69's follow-up note and the appended PLAN entry. Workspace
product and copy modules remain unchanged; SourceSelector is outside ADR
0068's seven large files. No other writer or source move is authorized.

Fresh reader inspection covers Instant-local, canvas-reply-project-rollout,
agent-run.shipped, docs-screenshots, live-Gemini, layer-visibility, touch,
Ghost, Autopilot, legible-runs-and-looks and circle-it direct exact selectors;
agent-run.agentic and geometry-lazy use generic openDisclosure helpers.
Data-summary/text, native-summary-without-name and test-id readers are
compatible by source. Independent inventory must identify any additional
reader or source pin before edits. No blanket replacement of historical
Run source prose or source digests is permitted.

The refreshed independent inventory confirms seventeen direct exact summary
selectors in eleven native files, plus one Run source call in each of the
two generic helper files. The direct component fixture has one exact label
assertion. No additional exact-name or old-expression source pin surfaced.

## Deferred acceptance and report

This small reversible naming change gets no new fixture or test case now.
Every existing fixture and migrated assertion remains unrun. At the
authorized end verify native summary names contain the complete visible
source in local, companion, hosted and both BYO-key seats; cover auto
fallback, explicit choice, empty visible-option fallback and source changes
while the disclosure is open/closed. Verify both Agent intake and the
separate CreativePlanner chooser. Keep checked state, locks, described
reasons and exact source/consent retirement unchanged.

Observe native announcements, voice matching, Enter/Space opening, focus and
screen-reader traversal. Run focused SourceSelector, source/workspace,
CreativePlanner and affected native/browser acceptance, then npm run
verify:quick and one npm run gate on the combined frozen tree under the
qualified runtime with fixed limits. The live billed evaluator needs its
own explicit admission; a migrated selector/digest supplies no live result.
UX42 had only 0.29 kB gzip Agent Run headroom; current emitted fit is unknown.

Record actual-diff source reviews, changed files, unrun acceptance, current
evaluator digest and staged product/changelog fingerprint. Source clearance
supplies no typing, native or emitted qualification. Local commits bypass
hooks under the owner's deferral; qualified main stays unchanged until the
authorized combined end gate passes.

## Local candidate and deferred qualification

The sole product change is the conditional summaryLabel expression. It uses
the same effectiveLabel rendered visibly, with the bare title when that label
is empty. Agent intake keeps its existing locked active source versus
next-run effective source derivation. CreativePlanner keeps its separate
source/key/arming lifecycle. Shared disclosure, radio choices, fieldset locks,
provider detail copy and every callback remain unchanged.

The existing component assertion now expects the full Local planner name.
Seventeen direct native selectors in eleven files require the scoped
Run source/em-dash prefix. The two generic helpers accept either the existing
exact string or a locator; only their Run source calls use the scoped prefix
locator. Provider keys callers remain exact, closed-only clicking and the
exact open-attribute assertion remain intact. Every existing source, safety
and behavior assertion remains. No fixture or test case is added.

The live Gemini file has only two summary selector changes. Its current
source SHA-256 is ed6320c1eed24bdb4253b36edc8cf7a77d10c8dd0a6874b09e43a390395a02d0,
recorded in only its CURRENT_LIVE_EVALUATOR_SOURCE_SHA256 entry. Historical
source/evidence maps and the evaluator's admission, scoring and payloads stay
unchanged. The fingerprint is source bookkeeping, not docs-check or live
qualification; that evaluator remains unrun.

Independent GPT-6.1 Sol architecture, product and adversarial actual-diff source
reviews are CLEAR. They confirm the product boundary, empty fallback,
source-grounded reader migration, unchanged exact Provider keys matching,
idempotent helpers and current-only digest update. This is source clearance
only; native and executed guard acceptance remains deferred.

No tests, checks, builds, browsers, servers, smoke, installs or gates ran.
All fixtures and migrated assertions remain unrun. Local/hosted/companion/
browser source names and empty fallback, native announcements/voice matching,
keyboard/focus/expanded state, locks, executed typing/source/docs guards and
fixed combined emitted fit remain unverified. UX43–70 remain local and
unqualified. Qualified main stays unchanged; the local commit bypasses hooks
under the owner's testing deferral.

Product and changelog staged diff SHA-256:
2fbe2c6ae0b9a7e0657de34c0cb74dee9236f42f2c08f1a187614cf8a4febae1.

## Follow-up selected

Fresh source discovery selected UX71's export terminal feedback repair. Its
separate specification records the confirmed/uncertain handoff distinction,
stage-neutral rejection, feedback retirement and deferred acceptance. UX70's
product and reader changes remain unchanged and unqualified.
