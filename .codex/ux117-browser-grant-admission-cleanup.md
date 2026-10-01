# UX117 — Browser Grant Admission Cleanup

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux115-run-admission-recovery-ownership.md. Baseline: clean codex/agent-engine-ux
at c2a0f41d; qualified main remains b2ddd3c1. Date: 2026-10-01.
One builder owns one product file, then returns ownership to root.
Independent GPT-6.1 Sol architecture, adversarial, product/accessibility and
reader lanes inspect source. All executable acceptance remains deferred under
“also dont test until end”.

## Evidence and bounded goal

AgentRunWorkspace's shared run prelude awaits browser descriptor/token and
transport preparation before its final exact-document/preview check. Ordinary
Clear revokes the then-current shared grant, but a new grant may be minted
later and assigned before the final check refuses the old attempt. That grant
remains live. Transport resolution can also throw after minting before shared
publication. UX115 keeps pending admission occupied but does not revoke that
locally minted authority on prelude failure.

Release only the newly minted grant whose admission failed to transfer into
valid execution or a valid paused continuation. Preserve previously retained
continuation grants, existing checked consent, provider routing and spending.
No new authority, API, storage, copy, control or focus behavior.

## Suggested implementation and ownership

Falsify each seam before editing; record deviations here. Own only
agentRun/AgentRunWorkspace.tsx and necessary existing-reader migrations.

1. Beside the existing shared admission locals, track the exact locally minted
   browser grant, resolved transport and a positive-transfer boolean. Capture
   grant immediately after minting and before the transport await; capture
   transport immediately after resolution. Preserve descriptor/review-token
   construction, source/provider/model choice and all current refusal paths.
2. Mark positive transfer at normal prelude completion before synchronous
   controller acquisition, task mode's successfully opened region pause, and
   the ordinary local-region paused return. Preserve the ordinary branch's
   existing ignored opener boolean and task mode's unsupported return.
3. Extend the existing narrow admission finally. Retain a newly minted grant
   only for positive transfer with exact shared grant/transport pair, exact
   common admission identity, runDocument equal to the reviewed object, live
   runId and captured provider, and the existing read-only
   agentBrowserProviderGrantIsCurrentV1 for that live binding context.
   This predicate does not spend a turn. Continuing grants are not local
   grants and are outside this cleanup.
4. Otherwise revoke only the local grant. Clear shared grant ref only while
   it equals the local grant, and shared transport only within that owner
   while it equals the locally resolved transport. Never revoke a generic
   shared ref or clear a foreign pair. Keep UX115 exact pending cleanup and
   the existing no-await transfer to live owner/controller.

Explicit existing exact revokes on null transport/task retirement may remain;
duplicate exact revocation is harmless. Preserve valid normal execution,
feedback turns and both region-pause continuations. Stop/task settlement may
withdraw shared refs while a region opener awaits. Main Clear may instead
leave the exact refs but revoke the grant and clear run/document identity; an
exact pair alone does not establish valid transfer. No late UI/status rewrite.

This is a bounded correction of existing admission cleanup in the large file,
not a new feature/subsystem. Preserve SECTION MAP, existing opener statement/
counts/unsupported ordering, data/Undo, Stop/consent/provider boundaries,
checkpoint redaction, request/resource accounting and fixed bundle limits.
Necessary existing-reader migrations only; no new cases/fixtures now.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/AgentRunWorkspace.test.tsx src/ui/automation/agentRun/provider/browserProviderTransport.test.ts src/lib/automation/agent/trust/agentBrowserProviderConsent.test.ts
npm run verify:quick
npm run gate
```

Meaningful extensions remain unwritten/unrun until authorized end acceptance:

- Hold descriptor/token/transport, Clear before mint/resolution, then settle
  refusal. The captured local grant is revoked with no dispatch/binding left.
- Throw or return null after minting; release the exact local grant. Old
  cleanup cannot erase or revoke a foreign grant/transport pair.
- Preserve positive ordinary/task execution, feedback's same binding and
  valid ordinary/task region pause plus continuation retaining its grant.
- Clear/Stop/task settlement during region opening cannot retain a revoked or
  withdrawn local pair. Existing late region/status lifetime remains separate.
- Inspect existing status/arming/Stop behavior and qualify combined typing,
  source policy and emitted fixed-budget fit.

No tests, quick/type/lint/docs/source checks, builds, browser/server work,
installs or gates run now. Main remains unchanged until one authorized shared
gate passes on the frozen combined tree.

## Outcome and limits

Architecture supports exact local cleanup; reader inventory identifies no
necessary migration. Product review requires current binding beyond an exact
pair because Clear can leave revoked refs. The one-product implementation is
written with 37 added lines. Final independent architecture, adversarial,
product/accessibility and reader actual-source reviews are CLEAR. No required
correction, migration or new cases/fixtures. No executable qualification
implied; UX43–117 remain local/unqualified and main stays unchanged.
Late region UI publication, broader foreground/early admission/effect lifetime
and terminal-run grant lifecycle remain separate.

## Local commit receipt

Staged product/changelog binary-diff SHA-256:
af97373a1586b8c49b9f68d87bb904f1c257dc6c23ca34a480321a56fc00659a
(one product file and CHANGELOG only). This is bookkeeping, not qualification.
Hooks are bypassed under the owner's testing deferral; no main integration,
publication or executable acceptance is implied.

## Continuation

UX118 implements the separate mounted Context reset route. Source inspection
and independent architecture/adversarial review resolve its invalidation order
against the real host; no callback reorder is needed. Late region UI/status
retirement remains a prepared Workspace-only follow-up, and Jobs exact-target
verification is under independent design review. Both remain unimplemented
and all executable acceptance stays deferred.
