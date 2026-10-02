# UX177 — Provider Scoped Key Save Feedback

Read first: AGENTS.md, PLAN.md and docs/agents/spec-authoring.md.
Date: 2026-10-01. Baseline engine 990a5fa2; main b2ddd3c1 stays fixed.
Owner defers all executable acceptance and new test material until the end.

## Evidence and goal

Ask's mounted key rows stay editable while Save awaits canonical IndexedDB put.
Save A can reject through a native request/transaction failure after newer same-
provider Save B starts and clears feedback. B can commit successfully and reread
inventory, but a listed refresh clears only unreadable failure, leaving A's update
alert. A valid larger key quota abort followed by a smaller valid B commit is a
conditional native witness; it requires no commit reversal and remains unrun.
Quota margin/behavior cannot be inferred from key size alone.

The panel-global owner proposal is NO-GO before indexing: unrelated Gemini B must
not hide a failed pending OpenAI replacement while the previous OpenAI key still
says stored. Amended architecture, data/security, adversarial/readers and matching
UX design are GO for ownership scoped to the provider acted on.

## Ownership and contract

One GPT-6.1 Sol worker owns only src/ui/automation/agentRun/creative/partner/host/
CreativePartnerProviderControls.tsx in the attached isolated checkout on a fresh
codex/ branch from the indexed engine state. Root owns records/commits after explicit
return; final indexed confirmations precede writer, actual-source reviews precede
serial import. The engine runtime writer has distinct checkout ownership.

1. Add one private useRef<Partial<Record<AgentBrowserProviderSourceV1, object>>>
   holding opaque owners, bounded to the two existing source slots. Save captures
   a fresh empty owner and replaces only its source slot before clearing feedback
   or entering storage. Forget similarly replaces only its acted-on source slot.
2. Guard ONLY Save catch's update failure by exact captured owner in that source
   slot. Same-provider newer Save/Forget retires the older Save failure; another
   provider preserves it. Current Save failure remains visible.
3. Preserve every canonical write/delete and every confirmed-success inventory
   reread regardless of owner. Keep listingRevision and unreadable metadata handling.
   Every failed Forget false remains unconditional, with revocation guidance, early
   return and zero refresh. Do not gate that warning or infer absence after failure.
4. Owners contain no key values, credentials, grants or transported payloads. No
   secret retention, draft clearing, storage/schema, provider route, consent, spending,
   public API, copy, busy control, focus, state or subscription change. Provider
   selection/unsent paste do not mint owners. No extra dependency/import edge.
5. No tests/checks/scanners/diff --check/type/lint/docs/build/browser/server/smoke/
   installs/gates or new cases/assertions/fixtures. Report falsification or mandatory
   reader migration before widening; dated DEVIATION precedes corrective reliance.

## Readers, cost, limits and rollback

No mandatory existing reader migration identified. Current Save rejection, failed
Forget retention/revocation/no-refresh, confirmed deletion and unreadable inventory
retain their contracts. The shared alert/entry resets and delayed conservative old
Forget warnings remain outside this Save-catch slice; no provider label is added.

Cost is one ref/map, at most two latest owners, one empty object per explicit key
action and one comparison on Save rejection. Rollback removes the presentation
ownership without stored-row repair, migration or backfill. Native store transaction
ordering and credential boundaries stay unchanged.

## Deferred acceptance

At owner-authorized end, review existing Ask/shared provider controls, key-store/
transaction and privacy readers, repository quick checks, one shared frozen-tree
gate and boot acceptance. Held native Save A failure/B success, same-provider
Save→Forget retirement, cross-provider replacement failure preservation, current
failure, every failed Forget warning/no-refresh, confirmed-success reread/unreadable
inventory, native focus/speech, typing and fixed emitted fit remain unwritten/unrun.
No secrets enter acceptance artifacts. Source clearance is local, without qualification.

## Final indexed design review

Indexed 47780fa6 receives architecture, data/security, adversarial/readers and
matching UX GO for the provider-scoped shape. No correction or mandatory reader
migration/backfill is required. All executable acceptance and new material remain
deferred; the native quota witness remains conditional.

## Local implementation and source review

The sole GPT-6.1 Sol worker starts isolated codex/ux177-provider-scoped-key-save-
feedback from combined indexed 282a7588 after final indexed 47780fa6 GO. It
explicitly returns Controls +5/−1: private source owners, Save capture/guard and
Forget source replacement. Independent architecture, data/security, adversarial/
readers and matching UX actual-source CLEAR and root full diff read find no
correction or mandatory migration/backfill. Every canonical action, confirmed-
success reread and failed Forget warning/no-refresh stays intact. No executable
acceptance or new material is produced. Root resumes ownership, records and commits
locally before serial engine import; all recorded acceptance remains deferred.
