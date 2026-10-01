# UX107 — Provider Key Status

Read first: AGENTS.md, PLAN.md and ux106-provider-forget-acknowledgement-ownership.md.
Baseline: clean codex/agent-engine-ux at 929bc56f; main remains b2ddd3c1.
Date: 2026-10-01. Sole builder owns Workspace, Intake, old Planner and four
existing unit-reader migrations, then returns writer ownership to root.
Root serially adds Ask refresh status, its unreadable copy correction and the
browser helper's mechanism comment. Independent GPT-6.1 Sol architecture,
adversarial, product/accessibility and reader compatibility review are CLEAR
on the written combined scope. All executable acceptance remains deferred
under the owner's “also dont test until end”.

## Evidence and implementation

Workspace and old Planner previously passed an empty stored-source array with
the provider control's default listed status while reads were pending or
unreadable. The disclosure could therefore claim No key stored without a
confirmed empty listing. Ask already distinguished unreadable listing, but
its post-mutation refresh omitted checking, retaining definitive old metadata
while a confirmed Save/Forget reread was pending.

readStoredProviderListing reports recognized row IDs through getAllKeys, never
credential values. Workspace's browserProviderKeyStoredV1 validates actual
key contents and artifact availability. A malformed recognized row can be in
the listing while failing validation; unreadable listing metadata can coexist
with a separately readable valid key. Presentation cannot decide eligibility.

1. Workspace keeps separate browserProviderKeyListing state, initially checking,
   with a required grouped Intake prop {listingStatus, storedSources}. Each
   refresh advances its generation and marks checking while retaining confirmed
   metadata and eligibility. Outside the agentic artifact, it skips storage
   reads and publishes empty lists. Inside it, read metadata and preserve the
   existing ordered validated-key loop. Completed publication requires mount
   and current generation; effect cleanup retires the generation for Strict
   replay and teardown. Listed replaces metadata, unreadable retains prior
   displayed sources, and eligibility comes solely from validation.
2. Intake sends grouped metadata only to ProviderControl. Its source selector,
   effective source, reviewed-run readiness and Autopilot readiness retain the
   existing validated array/ref. UX106's exact Forget acknowledgement owner and
   current callbacks remain unchanged. Every direct Intake reader supplies the
   required metadata; no optional fallback claims a read succeeded.
3. Old Planner uses explicit listing results with its existing per-effect current
   guard. Keep its raw-ID eligibility policy: listed updates it; unreadable clears
   it. Display checking/unreadable retains prior confirmed sources. Metadata stays
   outside contextKey, host dependencies, arming epochs, key revision and grants.
4. Ask marks refreshStored checking before its existing revision-owned read,
   retaining prior displayed rows. Failed writes still return before success
   refresh. Its existing unreadable alert now uses host-copy keyUnreadable and
   drops Nothing was changed, which contradicted a confirmed Save/Forget followed
   by a failed listing. The alert reports only the read failure. No branch,
   alert role, retry, storage operation or control predicate changes.

Own five product files:

- src/ui/automation/agentRun/AgentRunWorkspace.tsx
- src/ui/automation/agentRun/run/AgentRunIntakeRegion.tsx
- src/ui/automation/agentRun/creative/planner/CreativePlannerWorkspacePanel.tsx
- src/ui/automation/agentRun/creative/partner/host/CreativePartnerProviderControls.tsx
- src/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy.ts

Migrate four existing unit readers: Workspace's independent listing and shared
availability mocks, the two required Intake props factories, and Planner's
explicit-result store mock. Independent reader review identifies four additional
positive Workspace fixtures whose metadata defaults were empty despite valid
keys; root supplies their matching provider lists. Preserve all existing request,
Stop, consent, exact-key, failure/retry and no-network assertions. The agentic
browser helper changes only its comment to name metadata versus key validation.
The existing Ask unreadable reader checks the retained phrase and status, so no
sentence migration is required. No test case, fixture or new assertion is added.

No store/control API, schema, transport, provider-recipient, consent or execution
authority change. Preserve user data, Undo, Stop revocation, exact key outcomes,
resource accounting, residency and fixed bundle limits. This is a correction
to existing fallible reads, not a new authority or feature surface.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/AgentRunWorkspace.test.tsx src/ui/automation/agentRun/run/AgentRunIntakeRegion.test.tsx src/ui/automation/agentRun/run/agentRunPrimaryActionMarker.test.tsx src/ui/automation/agentRun/creative/planner/CreativePlannerWorkspacePanel.test.tsx src/ui/automation/agentRun/creative/partner/host/CreativePartnerProviderControls.providerKey.test.tsx
npm run verify:quick
npm run gate
```

Meaningful extensions remain unwritten/unrun in these existing fixtures. At
the authorized end, independently control listing and actual-key validation:

- Hold the initial and later listing. Show checking instead of confirmed absence,
  retain prior rows/eligibility during refresh and keep selected source and
  prepared consent intact while those facts remain valid.
- Listed → unreadable → listed recovers confirmed metadata. Workspace eligibility
  follows its validated reads independently; old Planner keeps unreadable → empty
  eligibility. A recognized malformed row cannot enable a Workspace source.
- Reverse refresh completion order; neither old metadata nor old eligibility
  replaces the newer result. Unmount and Strict cleanup/setup retire old reads.
- Confirm Save/Forget, hold the ensuing listing, then settle listed or unreadable.
  Retained rows use checking/not-rechecked copy. Verify the actual completed
  write separately; unreadable feedback makes no claim that the write did not
  happen. A later successful reread updates inventory.
- Failed Save/Forget never starts a success refresh or claims changed presence.
  Retain existing successful retry, exact provider and acknowledgement witnesses.
- Non-agentic Workspace reads no provider storage and offers no browser source.
  No metadata transition arms a run, grants consent or changes a recipient.

Run the existing agentic provider-key browser journey; inspect disclosure names,
screen-reader timing, focus as a confirmed deletion removes its button, touch,
zoom and narrow layout. No tests, checks, builds, browser/server work, installs
or gates ran in UX107. Native/storage/lifecycle behavior, typing/source/docs
and fixed combined emitted fit remain unverified. One shared frozen-tree gate
remains deferred to the authorized end with the qualified runtime and limits.

## Outcome and continuation

The combined five-product/five-reader scope is written and source-reviewed.
Architecture, adversarial, product/accessibility and reader compatibility
reviews are CLEAR, including the final copy and fixture corrections. UX43–107
remain local/unqualified; qualified main remains unchanged.

Expanded independent lanes retain these additional source findings, none
implemented here:

- Context Start Fresh currently invalidates its included context without an
  acknowledged empty installation, leaving submit/steer stale-context. Architecture
  is designing the existing private null-install path; ordinary invalidation and
  stopped/committing/uncertain guards must remain. Fresh success must require
  current Canvas acknowledgement. Do not invalidate inclusion before a refused
  clear, and do not resume stopped work.
- A selected saved series review can lose its row during Activity refresh and
  fall through to current live setup/review. Architecture supports a total
  saved-review render branch with inert unavailable feedback and explicit
  Activity navigation. Cached record retention and exact-title presentation
  remain separate design choices; no live redirect is acceptable.
- A captured direction can retire through Undo/source change or a replacement
  draft while its retained form still enables Save. The handler safely refuses;
  presentation needs currentness of that exact capture, preserving entered name,
  preview and Cancel.
- Jobs' late recovery verification/hydration can override a newer recovery
  choice or foreground work; its exact digests do not establish foreground
  ownership. Dialog request/open lifetime and host foreground fences need
  independent design before implementation.
- Jobs' older Cancel settlement can overwrite another job's newer immediate
  notice in its single notice slot. Exact mutation targeting remains sound;
  notice ownership needs a bounded correction.
- Retained older live-series cards can offer Open Review while the current
  child is busy and controller navigation silently refuses. Preserve its fence;
  contextual unavailability presentation is separately queued.

These findings have no runtime acceptance yet. Keep one writer per checkout,
serial integration and expanded independent review; do not turn discovery into
a completion claim.

UX108 implements the bounded saved-review destination branch. Its executable
acceptance remains deferred; exact-title capture and missing-read detail stay
separate. Context Start Fresh proceeds through independent design review next.

## Local commit receipt

Staged product/reader/changelog binary-diff SHA-256:
86a82fd47d6729a2e14028446050593699039598e0b063b49a15dec152242f48
(five product files, four existing unit readers, one browser helper comment
and CHANGELOG only). This is bookkeeping, not qualification. Commit hooks
are bypassed under the testing deferral; no main integration, publication or
acceptance is implied.
