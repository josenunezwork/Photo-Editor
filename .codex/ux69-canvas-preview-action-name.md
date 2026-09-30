# UX69 — Canvas Preview Action Name

Read AGENTS.md, PLAN.md and UX68 first. Start from clean local 3bac8a72
in the attached agent-engine-ux worktree. Root is the sole writer; independent
GPT-6.1 Sol source specialists are read-only. The owner says not to test until
the end. Defer all tests, quick/type/lint/docs checks, builds, browsers, servers,
smoke, installs and gates. Keep qualified published main b2ddd3c1 unchanged.
This is a local, unqualified candidate.

## Source evidence and goal

At baseline, AgentCanvasReplyControls derives triggerLabel from showing,
busy or re-show state, then gives the trigger only the caller's context as
aria-label. That override omits the visible action/state from its accessible
name. The production proposal/plan caller supplies title/target context
independent of status, Instant supplies history context, and phone Look/Fan
callers supply their group context. After releasing a displayed proposal, the
visible Show on Canvas action therefore has only the old contextual name.
This is source evidence, not native speech or voice-control acceptance.

Make the trigger's accessible name begin with its current visible label and
retain the complete caller context. Change no visible text or layout. The same
host already composes group-action names from existing action and context
strings with an em dash.

## Suggested correction and constraints

Compose aria-label from triggerLabel, an em dash and triggerAccessibleName at
the existing button. Both strings remain owned by their existing copy/callers.
This is local name assembly; add no sentence, copy helper, module, import,
hook, state, ref or
public API in product code. Record justified deviations here.

1. Preserve triggerLabel derivation, status inputs, caller context, visible
   span/textContent, truncation, classes, data markers and native button type.
2. Preserve listbox, option, focus, Escape, hold/release, peek portal, group
   action, primary/secondary controls and callback semantics. Audition still
   changes only display; it grants no approval, commit or reversal authority.
3. Preserve exact proposal/plan identity, Instant history explanation, Look/Fan
   context, Undo/data, Stop, provider/consent and resource boundaries. Keep lazy
   loading and fixed budgets unchanged.
4. Match reader expectations to each current production status. The component
   showing query uses the existing showing copy and its busy query uses busy
   copy. The plan fixture's synchronous shown outcome publishes showing before
   its chip query. Instant's host explicitly passes idle, so its four browser
   history queries use re-show copy. Do not assume all hosts are showing.

## Ownership and readers

Root owns the single attribute assembly in proposal/AgentCanvasReplyControls,
necessary existing readers in its co-located fixture,
AgentRunWorkspace.localPlanner.test.tsx and
tests/e2e/instant-local.agent-run.browser.spec.ts, CHANGELOG.md, this spec/index,
UX68's follow-up note and appended PLAN entry. No other writer or source move
is authorized. The product component is outside ADR 0068's seven large files;
workspace product and copy.ts stay untouched.

Seven exact-name queries in three existing reader files need migration.
Compose expected names from the existing copy constants and context functions,
retaining full context and every visibility, listbox, state, history and
authority assertion. Unanchored Agent preview/Agent run history queries,
textContent/toHaveText and data-trigger readers remain compatible. Touch,
hold, primary-action and membership pins concern unchanged handlers, gates and
mounts. Source review found no pin on the old aria-label expression or current
source SHA requiring migration. The live Gemini evaluator stays untouched.

## Deferred acceptance and report

This small reversible attribute change gets no new fixture or test case.
All existing fixtures and migrated reader assertions remain unrun. At the
authorized end verify native names begin with the exact visible showing,
busy, idle and failed labels and retain the complete caller context. Verify
proposal/plan, Instant and phone Look/Fan callers, voice matching, Enter/Space,
arrow/selection/Escape behavior, hold/release and focus/peek reachability.
Retain zero approval/commit/Undo authority from audition and all current
review/consent controls. Native announcement behavior needs actual observation.

Run focused Controls, local-plan workspace, Instant and relevant touch/hold/
membership/browser acceptance, then npm run verify:quick and one npm run gate
on the combined frozen tree under the qualified runtime with fixed limits.
UX42 had only 0.29 kB gzip Agent Run headroom; current fit is unknown. Record
actual commands/results, independent actual-diff source review, changed files
and staged product/changelog fingerprint. Source clearance supplies no native,
typing or emitted qualification. Local commits bypass hooks under the owner's
deferral; qualified main stays unchanged until the authorized end gate passes.

## Local candidate and deferred qualification

The sole product change composes the trigger's accessible name from the same
triggerLabel it renders visibly, followed by the complete caller context.
Existing showing, busy, idle and failed derivation remains intact. Product
code gains no copy, import, helper, hook, state, ref or API; handlers, holds,
focus, peek, listbox and approval boundaries remain unchanged.

Seven exact-name queries in three existing reader files use the appropriate
existing status copy: Controls showing/busy, local-plan showing, and four
Instant history queries using re-show copy. Instant's production host passes
literal idle. The plan fixture's synchronous shown outcome supports its
showing expectation. Existing full-context and behavior assertions remain;
no fixture or test case is added. The live Gemini evaluator stays untouched.

Independent GPT-6.1 Sol architecture, product and adversarial actual-diff
source reviews are CLEAR. Each confirms the narrow attribute change,
status-grounded reader migrations and unchanged interaction/authority
bindings. No additional exact-name or source-pin migration was found.
This supplies source clearance only.

No tests, checks, builds, browsers, servers, smoke, installs or gates ran.
All fixtures and migrated assertions remain unrun. Native names, voice
matching and announcements, keyboard/hold/focus/peek acceptance, executed
typing/source guards and fixed combined emitted fit remain unverified.
UX43–69 remain local and unqualified. Qualified main stays unchanged; the
local commit bypasses hooks under the owner's testing deferral.

Product and changelog staged diff SHA-256:
66bee71481ab7abd4e1483ea3417195d28175039bffb9612a08c97bc6446cefa.

## Continuation

The separate Run source summary naming finding retained in UX68 remains
unimplemented and source-only. It needs its own refreshed caller/reader and
current live-evaluator digest review before any bounded implementation.
No native accessibility or emitted-fit evidence is implied by that finding.

## Follow-up selected

UX70 owns the Run source summary naming correction and its required native
reader/current evaluator digest migration. Its separate specification records
implementation, source review and deferred acceptance. UX69's product and
reader changes remain unchanged and unqualified.
