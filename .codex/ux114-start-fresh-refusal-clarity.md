# UX114 — Start Fresh Refusal Clarity

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux113-recovery-gesture-ownership.md. Baseline: clean codex/agent-engine-ux at
ae339df6; qualified main remains b2ddd3c1. Date: 2026-10-01.
One builder owns three product files, then returns writer ownership to root.
Independent GPT-6.1 Sol architecture, adversarial, product/accessibility and
reader lanes inspect source. All executable acceptance remains deferred
under “also dont test until end”.

## Evidence and bounded goal

CreativePartnerWorkspaceHost passes the private Canvas context installer into
the mounted Context workspace. creativePartnerContextHost currently returns
false for committing, uncertain publication, absent acknowledgement, runtime
refusal and synchronous epoch retirement. projectContextController.startFresh
maps every current refusal to storage stale copy. Committing and uncertainty
can refuse while saved context itself has not changed, so that cause is
unsupported. Runtime installation already has closed typed refusal reasons.

Use those reasons only for the canonical null Fresh installation, through
the existing UI failure field/map. No new region, control or focus behavior.
Leave Library results, canonical events, runtime result schema and ordinary
positive installation's boolean outcomes intact.

## Suggested implementation and ownership

Falsify each seam by source inspection; record deviations here. Own exactly:

- creative/partner/context/projectContextController.ts: add a private
  installation result union, boolean or refused runtime reason plus
  publication-uncertain/acknowledgement-unavailable. Add a UI-local failure
  union containing Library refusals and four Fresh keys. Both positive
  installed.value and Fresh installed accept exact true, so no refusal object
  can establish inclusion. Map current Fresh refusals only: busy → fresh-busy,
  publication-uncertain → fresh-publication-uncertain, stale-context →
  fresh-superseded, and false/cancelled/invalid-input/missing acknowledgement →
  fresh-unconfirmed. Positive false keeps ordinary stale feedback.
- ui/canvas/agent/partner/creativePartnerContextHost.ts: code refusals only
  for args[0] === null; positive paths keep existing booleans. Preserve priority:
  disposed, committing/uncertain preflight, canonical tuple/material validation,
  acknowledging channel, then acknowledgement/epoch checks. Committing means
  busy; uncertain stays distinct; pass runtime refusal exactly. Invalid tuple
  means invalid-input, missing channel means acknowledgement-unavailable,
  disposal means cancelled and epoch/selection replacement means stale-context.
  Preserve accepted null installed/unchanged cleanup and final currentness.
- creative/partner/context/contextCopy.ts: add these complete sentences to
  the existing failure map:
  - fresh-busy: Start Fresh could not be confirmed while an edit was being
    kept. Try again after it finishes.
  - fresh-publication-uncertain: Start Fresh could not be confirmed. Review
    the last edit’s outcome before trying again.
  - fresh-superseded: The assignment changed before Start Fresh could be
    confirmed. Review the current assignment before trying again.
  - fresh-unconfirmed: Start Fresh could not be confirmed. Review the current
    assignment before trying again.

The outcome region remains visible while Context is open, so uncertainty
requires no extra navigation. Existing Workspace/Return adapters display the
map through their current status regions. No new field/adapter/store/library
schema or runtime dependency. Type-only imports may reuse the closed refusal
union. Necessary existing-reader migrations only; no new cases/fixtures now.

Preserve exact Fresh epoch/current-owner checks and separate busy-owner
finalization, no outward success on refusal, selected inclusion/forms until
same-owner true, positive same-digest/unchanged original ticket, every accepted
null/unchanged epoch retirement, ordinary invalidation and refresh's exact
ticket/manifest identity. Refused Fresh must not hide a later authoritative
stale refresh verdict. A post-acknowledgement refusal cannot claim unchanged
context. Keep saved records, edits/Undo, Stop/consent/provider boundaries,
resource accounting and fixed limits.

## Deferred acceptance

```sh
npm test -- src/ui/canvas/agent/partner/creativePartnerContextHost.test.ts src/ui/automation/agentRun/creative/partner/context/projectContextController.test.ts src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.test.tsx
npm run verify:quick
npm run gate
```

Meaningful extensions remain unwritten/unrun until authorized end acceptance:

1. Real included Context → held Keep → refused Fresh shows busy, preserves
   inclusion/forms, releases its own busy state and permits explicit retry.
2. Uncertain publication, missing acknowledgement, runtime refusal and legacy
   false produce accurate current status and no Fresh notice/outward callback.
3. Synchronous acknowledgement or cleanup reentry supersedes/disposes the
   host; stale owner publishes no success or unsupported unchanged claim.
4. Positive tuples still return booleans and retain installed/unchanged ticket
   semantics; truthy refused object cannot pass either acceptance site.
5. Accepted null unchanged retires captures. A refused Fresh followed by a
   held refresh's stale verdict retires the exact old inclusion; newer
   inclusion and Fresh busy owners remain untouched by old completions.
6. Real Include → accepted Fresh → context-free request preserves saved
   records and kept edits. Inspect keyboard focus, status speech, narrow
   wrapping, direction name/preview/Cancel and recovery discoverability.

No tests, quick/type/lint/docs/source checks, builds, browser/server work,
installs or gates run now. Native scheduling, typing/source policy and combined
emitted fit remain unverified. Main remains unchanged until one authorized
shared gate passes on the frozen combined tree.

## Outcome

Independent architecture, adversarial, product and reader design supports the
Fresh-only private refusal boundary. Legacy false carries no changed-context
proof and maps to Fresh unconfirmed; positive false retains ordinary stale.
Existing reader inventory requires no migration under this refined shape.
Actual three-file implementation is written. Root corrects the priority and
retained-copy issues below; final independent architecture, adversarial,
product/accessibility and reader actual-source reviews are CLEAR. No reader
migration is required. Product diff: three files, 44 insertions and nine
deletions. UX43–114 remain local/unqualified; main stays unchanged.

> **DEVIATION (source review, 2026-10-01):** The first written null branch
> returned a runtime refusal before checking host disposal/epoch/selection
> retirement. Adversarial review and root inspection identify the priority
> inversion if acknowledgement reenters and also refuses. Root restores
> retirement checks before interpreting that result, preserving cancelled/
> stale-context priority. Root also removes a newly duplicated acknowledgement
> comment so the existing contract remains stated once. Final review must
> inspect the corrected source.

> **DEVIATION (source review, 2026-10-01):** Product review traces a healthy
> Keep settlement and refresh that retain the Fresh failure. Present-tense
> busy copy can therefore describe an edit that has finished. Root changes
> that sentence to describe the refused attempt, retaining the retry guidance
> and existing failure lifecycle. No subscription, reset or reader change.

## Local commit receipt

Staged product/changelog binary-diff SHA-256:
90b145177e132b2e1185a5185ace46c7b7f5e5aad56d8af32d4e582537a2c370
(three product files and CHANGELOG only). This is bookkeeping, not
qualification. Hooks are bypassed under the owner's testing deferral;
no main integration, publication or executable acceptance is implied.

## Continuation

UX115 records the next shared-run admission ordering slice. It retains private
accepted-run identity across preparation and settlement so older recovery
cannot revive; Fresh behavior remains unchanged. UX114 acceptance and combined
qualification remain deferred.
