# UX74 — Catch-Up Run Ownership

Read AGENTS.md, PLAN.md, UX71 and UX73, then the spec-authoring playbook.
Start from clean 127c6d81 in the attached agent-engine-ux worktree. Root is
the sole writer; independent GPT-6.1 Sol specialists review source only.
The owner says not to test until the end. Defer tests, quick/type/lint/docs
checks, builds, browsers, servers, smoke, installs and gates. Qualified
main b2ddd3c1 stays unchanged; this resumed candidate remains local.

## Source evidence and goal

RunReceiptTail retains awaySeenTurn while the workspace and ledger stay
mounted. Closing its catch-up advances that number, and runAwayDigest
filters entries by entry.turn > watermarkTurn. Reading execution A through
a high turn can suppress execution B's early catch-up after its turn count
restarts. The full journal remains visible, but the digest omits new facts.

Bind only catch-up presentation ownership to the journal's retained run
identity. Preserve same-owner updates and unrelated evidence disclosures,
receipt actions, feedback, focus and authority.

## Suggested design and ownership

The authority runIdRef is unsuitable as the display identity. run() assigns
a fresh ID before awaiting binding digests; old journal entries can remain
visible during those awaits. Authority retirement also nulls that ref while
retaining the journal. The existing historyPersistRef.current.runKey is the
retained journal owner used by history receipt and rewind presentation.
Its only replacement occurs during fresh admission. Ordinary admission
clears the raw journals synchronously before publishing that key. Hydrated
admission starts with the raw journals already cleared by explicit Jobs
resume; the loaded redacted checkpoint journal goes into a distinct ref
that the receipt projection never reads. New raw entries append after key
publication. Settlement and persistence only update its persisted flag.
Architecture and reader discovery support using that existing display value.

Forward it as a required string|null journalRunKey through the existing
Workspace ReceiptRegion mount and Region-to-Tail props. Inside the Tail,
move only the watermark, latest-turn ref, host ref, toggle effect and
catch-up JSX into a private co-located component keyed by journalRunKey.
Mount that owner unconditionally, including when an empty digest returns
null. Keep the Tail's receipt controls and journal/timeline disclosures
outside the key. No new epoch, identity ref or persistence record is needed.

Root owns AgentRunWorkspace.tsx's existing receipt mount,
run/AgentRunReceiptRegion.tsx, run/RunReceiptTail.tsx, its two existing
fixture files for mechanical required-prop migration, a co-located run
ownership fixture using the real Region/Tail, CHANGELOG, this spec/index,
UX71 follow-up status and appended PLAN. No other writer or source move.

1. A newly published journal owner starts unread, including turn 1. An
   initially retained populated journal starts unread. Reading another
   execution grants no authority and cannot consume this owner's catch-up.
2. The owner remains mounted across same-key receipt/telemetry recomputation
   and empty journal snapshots. Preserve the existing numeric projection
   and close-to-seen latest-turn capture. Opening marks nothing as seen.
3. A queued old disclosure toggle belongs to the old keyed component and
   cannot update the replacement's watermark. Preserve collapsed defaults,
   full journal visibility, truncation wording, copy and styled DOM.
4. Preserve receipt Copy/Download admission and feedback, sibling disclosure
   DOM/state, narration, focus/scroll behavior, data/Undo, consent/Stop,
   provider boundaries, resource accounting and fixed bundle limits.
5. run() retains the journal key on same-execution reuse. startContinuation
   clears old journal state and then publishes a fresh execution key, so a
   new segment gets fresh catch-up. Approved-plan counter reset is admitted
   only at planTurn 1 with zero mutations; it retains the journal rather
   than declaring a new owner. Do not infer ownership from numeric decrease,
   array/receipt identity, stage, emptiness or authority-ref retirement.
   Additional same/lower-turn rows within one owner retain the existing
   per-turn watermark semantics; entry-level unread tracking is unchanged.

## Readers, architecture and deferred acceptance

The bounded reader inventory names the two direct Tail fixtures, pure
runAwayDigest acceptance and ReceiptRegion's single Tail/ledger mount pin.
The Workspace region anti-redrill reader ends before ReceiptRegion. No
exact catch-up E2E selector or current live-evaluator/source SHA migration
is indicated. Keep the pure projection and existing source pins intact.

The behavior lives in an existing satellite with one journal prop. Workspace
adds only one existing display-value forwarding expression; no coordinator
hook, ref, callback or authority closure moves. ADR 0068 empirical reader,
hook-sequence/closure-port proof where required and emitted fit stay deferred
under the owner instruction. Source inspection is not measured proof.

Prepare real ReceiptRegion-to-Tail acceptance for A-read/close then B-turn-1,
same-key receipt/journal recomputation and empty pause, same-key append,
initially populated journal and update-while-open closing. Preserve sibling
node/disclosure state and Copy/Download callbacks. Hold an old disclosure
node across replacement and dispatch its close to witness isolation.
State that authority-only changes do not replace the retained display key;
the forwarding expression and lifecycle source review supply that binding
evidence, not a mocked authority seam or executed Workspace proof.

At the authorized end, run affected tail/region/receipt/workspace acceptance,
verify:quick and one shared frozen-tree gate under the qualified runtime and
unchanged limits. Inspect native disclosure toggles, focus/scroll, drawer
hide/reopen, preparation/Stop with retained journal, fresh and continued
execution catch-up, first-turn plan approval, narrow/zoom placement and speech.
No native or emitted fit is claimed; UX42 had only 0.29 kB Agent Run headroom.

Record actual-diff source review, prepared/migrated unrun acceptance,
changed files and staged product/changelog fingerprint. Commit locally with
hooks bypassed. UX43–74 stay unqualified until authorized end qualification.
Record justified deviations here; do not change ADRs or fixed limits.

## Local implementation and source review

Workspace forwards historyPersistRef.current.runKey in its existing receipt
mount. Region forwards required journalRunKey unchanged. Tail keys only the
private RunCatchUp, whose existing state, refs, listener and markup move
together. That component stays mounted while its projection returns null;
receipt controls, feedback and evidence disclosures remain outside the key.
No new source module, identity state or authority seam is introduced.

Five real Region/Tail cases are prepared and unrun: A read through turn 3
then B at turn 1 with sibling node/state and Copy focus preservation; same
owner with cloned data, empty pause and later append; fresh owner after an
empty interval; update-while-open close-to-seen; and a detached old close
after replacement. Replacement calls neither receipt action, followed by
positive Copy and Download witnesses. Existing direct Tail fixtures receive
the required key at seven mounts; their assertions remain unchanged.

Independent GPT-6.1 Sol architecture, product and adversarial actual-diff
source reviews are CLEAR. The architecture review also checks all displayed
raw journal assignments, ref input escapes and checkpoint publication.
Explicit resume loads redacted checkpoint data only into
persistedCheckpointJournalRef, then clears the displayed raw refs. The
receipt hook only reads/composes its raw ref inputs. Checkpoint saving moves
the captured prefix of this journal rather than installing another journal.
Recovery preparation preserves the current journal owner. There is no
necessary implementation deviation; the record distinguishes ordinary
synchronous reset from the preceding raw clear on hydrated admission.

Source review supplies no execution qualification. The five Region cases
do not hold actual Workspace binding awaits, authority retirement, checkpoint
hydration or native queued-toggle scheduling. These paths, first-turn plan
behavior, React scheduling, native focus/scroll/speech, drawer hide/reopen,
typing, source/docs/ADR proof and fixed emitted fit remain unverified.
Additional same/lower-turn rows retain existing per-turn watermark semantics;
entry-level unread tracking remains outside this slice. All tests, checks,
builds, browsers, installs and gates are unrun. UX43–74 remain local and
unqualified; main b2ddd3c1 stays unchanged. Commit hooks are bypassed under
the owner's testing deferral.

Staged product/changelog binary-diff SHA-256:
`7bbae5ce64b044c895976ba60dff05ed60b776014969e672a207a644859863e7`.
This covers the three product files and CHANGELOG only, excluding fixtures
and records. It identifies the reviewed local slice; it is not qualification.
