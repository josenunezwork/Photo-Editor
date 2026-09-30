# UX63 — Milestone Action Context

Read AGENTS.md, PLAN.md and UX61/62 first. Start from clean local 3b1ea428
in the attached agent-engine-ux worktree. Root is the sole writer; independent
GPT-6.1 Sol architecture, product and adversarial reviewers are read-only.
The owner says not to test until the end. Defer tests, quick/type/lint/docs
checks, builds, browsers, servers, smoke, installs and gates. Keep qualified
published main b2ddd3c1 unchanged. This remains a local, unqualified candidate.

## Source evidence and suggested correction

DeferredMilestoneReview renders each card's Turn/title paragraph beside a
Keep Edit / Undo Edit pair. The buttons have no association with that paragraph,
so navigation by action name loses the edit context. The production workspace
can accumulate deferred edits, and the existing legible-runs browser fixture
already expects two Keep actions. This is source evidence, not a reproduction.

Suggested design: use one unconditional component useId and bounded rendered
row positions to identify each existing title and the visible action text.
Give each button aria-labelledby references in action-then-title order. Keep
the visible words, styles, newest-first order and key={card.key} unchanged.
React commits the row's title and references together when positions change;
the label identity is presentation-only and never substitutes for the card key.
Do not put provider or arbitrary card-key data in DOM IDs. Add no new copy,
state, effect, event handler, module, port, resource or authority. Record any
deviation here after independent source design.

Preserve existing hooks' relative order and UX62's one-use gesture focus.
Preserve exact singleKeep(card), singleUndo(card), keepAllPassed and
confirmBatchUndo bindings, suffix-count withdrawal and shrinking-list batch
sequencing. The workspace keeps its document/revision/top-command Undo fences.
Titles are informational; no label can authorize an edit or promise that an
older Undo will succeed. Repeated visible headings may remain repeated names;
do not invent hidden identifiers to distinguish otherwise identical headings.

## Ownership and deferred acceptance

Root owns the component naming markup, current readers in its existing unit
fixture, AgentRunWorkspace.test.tsx and its localPlanner/rewind fixtures, and
the legible-runs and touch Agent Run browser fixtures, plus changelog, this
spec/index and PLAN. The component is
outside ADR 0068's seven large files. Migrate exact generic action selectors to
the contextual name without weakening consent, cardinality, history, refusal,
keyboard or touch assertions. Add no new fixture for this reversible ARIA
change; the existing behavioral readers remain prepared and unrun.

At the authorized end, inspect native accessible names for single and multiple
cards, action-first label-in-name, and correct association after pruning.
Observe ordinary keyboard and screen-reader navigation, visible layout and
touch behavior. Run relevant milestone/workspace/browser acceptance and
npm run verify:quick, then one npm run gate on the combined frozen tree under
the qualified runtime with unchanged bundle limits. All typing, native behavior
and emitted fit remain unverified. Report source reviews, reader migration,
staged source fingerprint and remaining acceptance accurately.

## Separate retained discoveries

Capability action context and the Review plan pace label remain retained by
UX61/62 for later selection. This slice makes no change to those surfaces.

## Source design reconciliation and local candidate

Independent architecture, product and adversarial designs agree on one useId,
explicit visible-text spans and action-first references to the row paragraph.
The component preserves card keys, ordering, exact consent callbacks and all
UX62 focus code. Index-derived IDs update with their references in the same
React commit. Repeated supplied Turn/title text can remain repeated accessible
names without ID collisions; no hidden identifier is invented.

Source inventory additionally found localPlanner and rewind unit readers.
Their existing behavior is retained while their names are migrated. Browser
string-name queries would keep matching by substring; anchored action/Turn
patterns avoid matching an action word appearing only inside a card title.
The current single-card salience reader uses both full contextual names.
The current two-card local planner reader keeps Sharpen by full operation
context, then keeps Brightness Contrast after pruning, retaining its counts
and history evidence. No new fixture is added and no fixture runs.

## Source review and deferred qualification

Independent GPT-6.1 Sol architecture, product and adversarial reviews of the
actual diff are CLEAR. Each inspected ID pairing, pruning, action-first names,
unchanged consent/focus and the six reader migrations. The interpolated exact
operation-name patterns use the closed title mapping; their current labels
contain no regular-expression metacharacters. No necessary correction was
found. This is source clearance, not acceptance or emitted-fit evidence.

No tests, checks, builds, browsers, servers, smoke, installs or gates ran.
The local commit bypasses hooks under the owner's testing deferral. Native
computed names, announcements, multiple-instance references, pruning behavior,
keyboard/touch acceptance, inline-span layout, typing, source guards and combined
bundle fit remain unverified. The unchanged budget must pass at the authorized
end before this candidate can land. Qualified published main stays unchanged.

Product, migrated fixtures and changelog staged diff SHA-256:
ac49dbe6c4872efd7f4dc89608572ef37fe1f34d0787145905ec70bdabe617ab.

## Follow-up selection

UX64 selects the retained capability action-context finding as a separate
local candidate, preserving this milestone naming and focus. The Review plan
pace label remains retained. UX64 is unqualified.
