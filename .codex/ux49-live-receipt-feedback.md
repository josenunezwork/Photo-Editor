# UX49 — Live Receipt Feedback

Read AGENTS.md, PLAN.md, ADR 0068 and UX43–UX48. Reuse the attached
agent-engine-ux worktree at clean local 5ec8a459. Root is the sole writer;
independent GPT-6.1 Sol specialists own read-only design and review. The owner
continues tasteful UI/UX until Stop and says not to test until the end. Defer
all tests, quick/type/lint/docs checks, builds, browsers, servers, smoke, installs
and gates. Keep published main b2ddd3c1 unchanged and this candidate local.

## Source evidence and accepted scope

AgentRunWorkspace's Copy handler awaits a native clipboard operation, then
unconditionally sets shared receipt feedback. Download stays enabled and writes
newer feedback synchronously. An older Copy completion can therefore overwrite
the newer Download acknowledgment. Copy also lacks mounted, receipt and run
identity checks after the await. These source paths are unqualified dynamically.

Add hooks/useAgentRunReceiptActions with only runReceipt and a read-only runIdRef
as inputs. Move the two existing presentation states and the Copy/Download
handlers into this satellite. Return the same four values to the unchanged
receipt region/tail interface. Keep receipt projection and History unchanged.

Bind feedback to a fresh action object containing the exact receipt and live
run id. A later Copy or Download owns feedback; a receipt replacement retires
that ownership. Publish asynchronous feedback only when mounted and the action,
receipt and live run still match. Scope rendered feedback to those same identities
so an already published message disappears when its artifact is replaced.

Keep a separate pending-copy identity as the synchronous admission lock. Download
and receipt replacement must not release it. The original Copy finally releases
only its own lock, even when its feedback is superseded; only mounted state may
update presentation. Retire feedback on unmount without canceling a native action
already requested. Preserve one download request per gesture, serialization on
the explicit gesture, exact JSON/filename, existing clipboard fallback and URL
cleanup, and the honest requested/confirm-saved acknowledgment.

No document mutation, run authority, consent, provider transport, Stop revocation,
History, Undo, persistence or resource accounting moves. No new run counter or
receipt-region API is needed.

## Ownership, architecture and deferred acceptance

Root owns the new hook/fixture, Workspace's receipt state/import/action seam,
the copy-policy reader's feedback-object adaptation/fixture, changelog, this
spec/index and PLAN. The architect's source design is GO.
Adversarial and architecture source reviews follow the actual implementation.

ADR 0068 qualification is deferred by the owner's no-testing instruction:
empirical reader discovery, two-direction source-reader proof where required,
hook-call-sequence proof, closure-port measurement and emitted bundle fit are
unrun. The seam has two external inputs by source inspection; this is not a
measured closure receipt. Source search finds the copy policy already walking
production .ts hooks; retain RECEIPT_FEEDBACK_COPY and setReceiptFeedback.
Other known seams are useAgentRunReceipt, RunReceiptTail, receipt region
membership and Workspace's terminal receipt fixture. Reader discovery remains
incomplete until the authorized gate.

Adversarial source review found that the existing inline-status scanner sees
literal first arguments but misses the new object's message initializer. Adapt
that scanner to inspect message as well as ordinary string arguments, before
qualification. Prepared source forms reject identifier, quoted and computed
message keys with literals/templates and accept reviewed constants/helpers or
null. All guard execution and two-direction mutation proof remain deferred.

Prepare focused hook assertions for pending Copy then Download then resolve or
reject (newer feedback survives); repeated Copy during an unsettled request
(one write and admission resumes after settlement); receipt replacement
(published feedback hides and late settlement stays silent); live run reset
before rerender; unmount during Copy; and repeated explicit Downloads with the
same exact JSON and filename. Retain existing local Copy success/failure and
Download failure behavior. Run these only at the authorized end, then inspect
native clipboard/focus/announcements, Stop/Clear/new-run transitions, the existing
integration seams and one shared gate on the frozen combined tree.

All acceptance is unrun. The last qualified Agent Run headroom was only 0.29 kB;
no current fit, hook-sequence proof or runtime qualification is claimed.

The satellite mirrors receipt identity during render and retires ownership on
replacement. A discarded React render can conservatively retire an acknowledgment
early; it cannot revive stale feedback or grant authority. Scheduling/StrictMode
acceptance remains deferred, so no runtime claim covers that edge.

## Local candidate and source reviews

The satellite now owns the existing receipt gestures and presentation, with
exact action/receipt/run feedback ownership and an independent native Copy lock.
Workspace calls it unconditionally after receipt projection and preserves the
same region outputs. Prepared held fixtures cover both settlement outcomes,
same-tick repeated Copy, permanent retirement through A → B → the same A,
live run reset, unmount/captured handler admission, repeat Downloads with exact
JSON/filename, local failures and a missing receipt. The policy scanner and its
synthetic source forms cover the changed message-object shape. All are unrun.

Independent architecture, product and adversarial source reviews are CLEAR.
The adversarial review found the message-object guard gap; its source review of
the adapted scanner resolves that finding. This is source clearance only.
No tests, checks, builds, browsers, servers, installs or gates ran. All native,
integration, ADR 0068 and emitted-byte acceptance above remains unqualified.

Product, fixtures, policy-reader repair and changelog staged diff SHA-256:
d07c7ce9c30636eae9eb29b770e1e05d9047bd4309d6ecfb5916e47dfd6831ae.
