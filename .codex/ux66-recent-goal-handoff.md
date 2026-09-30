# UX66 — Recent Goal Handoff

Read AGENTS.md, PLAN.md and UX65 first. Start from clean local b506e717
in the attached agent-engine-ux worktree. Root is the sole writer; independent
GPT-6.1 Sol source specialists are read-only. The owner says not to test until
the end. Defer all tests, quick/type/lint/docs checks, builds, browsers, servers,
smoke, installs and gates. Keep qualified published main b2ddd3c1 unchanged.
This is a local, unqualified candidate.

## Evidence and suggested correction

GoalComposerHelpers' recent row invokes only onChange(recent.goalText).
All three starter families invoke onDraftSelected after their draft update.
The production AgentRunIntakeRegion callback closes the helpers and uses the
existing focus scheduler to reveal/focus the editable goal. Recalling a recent
goal therefore updates the field above while leaving the chooser open and
focus on its old row. This is reachable source evidence, not a reproduction.

Suggested repair: keep the recent row's exact onChange call and then invoke
onDraftSelected?.(), matching existing starter handoff. The optional callback
remains owned by the host. Add no focus primitive, state, ref, effect, copy,
module, API, resource, authority or executable metadata. Preserve complete
stored text and whitespace, native disabled={readOnly}, row styling/order,
status/relative-time metadata, disclosure controls and obsolete-read guards.

Production still adopts text through updateGoal, which revokes preview-derived
authority and derived run state before the presentation callback. Keep that
path, the current goal locks, first-screen placement, Stop, provider and Undo
boundaries unchanged. Selecting a draft must not submit, prepare, consent,
dispatch, execute, write history or spend resources. Preserve existing starter
behavior and deliberate disclosure reopening. Record any deviation here.

## Ownership and deferred acceptance

Root owns only the recent row handler in GoalComposer.tsx, changelog, this
spec/index, UX65's discovery note and PLAN. GoalComposer is outside ADR 0068's
seven large files. No source reader pins the old handler expression. Existing
recall, locked and read-retirement fixtures retain their behavior and remain
unrun; they do not prove the new production handoff. This small existing-port
wiring correction gets no new fixture during deferred testing.

At the authorized end select a recent goal with native Enter and Space in the
mounted workspace. Require exact adopted text, closed helpers, visible goal
focus and normal scroll, with zero submit/preview/consent/provider/execution
activity and unchanged document/history. Verify locked recall is inert, then
reopen deliberately and preserve obsolete-read retirement. Add focused mounted
acceptance if those observations need an executable witness. Run relevant
intake/goal/workspace/browser acceptance and npm run verify:quick, then one
npm run gate on the combined frozen tree under the qualified runtime with
fixed budgets. Typing, native behavior and emitted fit remain unverified.
Report actual-diff source reviews and staged product/changelog fingerprint.

## Local candidate and retained discovery

The recent row keeps its exact text update and invokes the existing optional
presentation callback afterward. Production owns closure and goal focus through
the same path as starters. Current lock, revocation, metadata, keys, read fences
and disclosure behavior are unchanged. No fixture or reader migration is added.
Existing recall fixtures omit the production handoff callback; they remain
unrun and supply no collapse/focus acceptance for this candidate.

Independent run/result discovery retained a separate Reuse This Run feedback
case in SaveRunAsProcedure: pending Copy Procedure JSON can resolve or fail
after a later Download and overwrite its newer acknowledgment. The terminal
DecisionRegion mounts this card, Download remains enabled during Copy, and
native clipboard work is awaited. A later slice must consider all shared
feedback writers, keep Copy busy until actual settlement, and preserve admitted
storage/file operations and factual saved-skill state. No implementation or
qualification of that finding belongs to UX66. Native timing and the correct
feedback ownership design need their own acceptance.

## Source review and deferred qualification

Independent GPT-6.1 Sol architecture, product and adversarial actual-diff
reviews are CLEAR. Each confirms exact-text adoption before host presentation,
unchanged goal locks/revocation, reader compatibility and zero new authority.
Controlled closure continues through the existing effect-based read retirement.
No necessary correction was found. This is source clearance, not acceptance.

No tests, checks, builds, browsers, servers, smoke, installs or gates ran.
The local commit bypasses hooks under the owner's testing deferral. Mounted
native Enter/Space, visible focus/scroll, narrow behavior, locked inertness,
reopening/read retirement, zero early authority, typing, source guards and
combined emitted fit remain unverified. The candidate is unqualified;
qualified published main stays unchanged until the authorized end gate.

Product and changelog staged diff SHA-256:
eef2b8bad80356fde75ce83c4ca9cca092aa359d08ce22eb8fe6dff7c4e86fd7.

## Follow-up selected

UX67 now owns the retained Reuse This Run feedback finding. Its separate local
candidate gives the shared status a latest admitted action owner while keeping
clipboard/storage/file work, factual saved-skill results and busy settlement
independent. Held-operation cases and source reviews are recorded there;
all acceptance and qualification remain deferred. UX66's scope stays unchanged.
