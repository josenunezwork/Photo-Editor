# ADR 0023: Standing Preview Consent (plan-scoped)

## Status

Accepted. This ADR amends the Agent Run preview consent flow (ADR 0004/0009
lineage as implemented in `AgentRunWorkspace.tsx`). It changes consent
**tempo**, not consent **substance**: what may leave the browser, how it is
bounded, hashed, and receipted is untouched.

## Context

Measured current behavior (`AgentRunWorkspace.tsx:400-405, 560-568`, re-verify
on the lane tip): preview sharing is consented **per prepared-preview
generation** — `consentGenerationRef` binds each consent click to one exact
prepared preview, and the next visual observation requires a fresh click. The
preview itself is already strictly bounded at the wire: ≤768×768 PNG, ≤1 MiB,
sha256-fingerprinted, receipts carrying sha+dims only
(`agentRunProtocol.ts:349-359`, `fingerprintAgentObservationV1`).

Per-generation consent is the right default for an unplanned run: the operator
is reviewing each mutation anyway, so a consent click adds no extra
interruption. Under an ADR 0021/0022 approved plan the same rule inverts the
experience: a plan approved precisely so it can run uninterrupted still stops
for a consent click before every one of up to 9 visual observations —
interruptions that carry no new information, since each preview is the same
bounded artifact of the same open document the operator is watching live.

## Decision

1. **Consent scope enum.** Preview consent gains a scope:
   `'generation' | 'plan'`. Default remains `'generation'` — per-preview
   clicks, exactly today's flow, byte-for-byte identical receipts.
2. **Grant surface.** Plan-scoped consent can be granted in exactly one place:
   an explicit, **default-unchecked** checkbox on the ADR 0013 plan approval
   card ("Keep sharing bounded previews while this plan runs"). No other
   surface may create it; it cannot be pre-checked, persisted, or defaulted on
   by any setting.
3. **Lifetime.** A `'plan'` grant is bound to that approved plan's identity and
   dies with it: plan completion, drift teardown, revocation, continuation
   seam, or `AGENT_RUN_PLAN_MAX_AGE_MS` expiry — whichever comes first. It
   never survives to the next run or the next plan.
4. **Visibility and revocation.** While a `'plan'` grant is live, the workspace
   shows a persistent chip ("Sharing previews · Stop") with one-click
   revocation. Revocation returns the run to `'generation'` scope immediately;
   an observation already in flight completes, nothing else auto-consents.
5. **Capture pipeline unchanged.** Every auto-consented preview still runs the
   full preparation path: same bounds, same generation counter, same sha256,
   same receipt redaction. The only skipped thing is the click.

## Options considered

**Session- or profile-persistent standing consent**: rejected — consent to
share pixels should never outlive the operator's view of what they consented
to; a plan card is exactly that view, a settings toggle is not.

**Implicit standing consent on plan approval** (no checkbox): rejected — plan
approval authorizes *operations*; pixels-off-device is a separate decision and
stays a separate, explicit one.

**Auto-consent only the initial preview**: rejected as the sole change — the
post-mutation reviews are where the clicks accumulate (ADR 0022's
`mutations + 1`).

## Consequences

- An approved plan with the checkbox ticked runs click-free end to end; the
  post-mutation visual-evidence invariant is satisfied by the same witnessed
  observations as before.
- The threat surface is unchanged: same bytes, same bounds, same receipts,
  same digest chain. New risk is confined to *frequency* of sharing during a
  window the operator explicitly opened, can see (chip), and can close in one
  click.
- Tests must prove the negative space: no `'plan'` grant without the checkbox,
  no survival across teardown/continuation/expiry, no receipt shape change,
  and revocation mid-plan restores per-generation clicks.

## Amendments

> **Amendment — keyless Instant sessions with restore-backed review windows (2026-09-03; Canvas Reply cr4, minted with [ADR 0070](0070-keyless-instant-sessions.md)).**
>
> **ADR 0023 and ADR 0061 — standing and segment-scoped preview consent.** Narrow preview-generation consent on the no-egress local-planner seat to the explicit Run Instantly gesture plus the exact restore/document/plan proof. Count it to one child window and at most four mutations. Revoke it on any fresh visual-preview requirement, document/source/policy drift, or window boundary. Provider, hosted-proxy, BYO-key, companion, and Ask paths retain the checkbox and current sentence byte-for-byte.
>
> Source: `.codex/cr4-undo-is-the-consent.md` § 2; program: `.codex/north-star-canvas-reply.md` § 5, § 11.9.

> **Reading — how the count and the revocation clause fit together (2026-09-04; Canvas Reply cr4-restore, under [north-star](../../.codex/north-star-canvas-reply.md) § 11.25).**
>
> The 2026-09-03 amendment above says both "count it to one child window and at most four mutations" and "revoke it on any fresh visual-preview requirement". Every one of those four mutations prepares a fresh post-commit exact preview, so on a literal reading of the second clause the count is dead text and the window is one edit — which is the defect north-star § 11.23 exists to fix. **The count governs.** A "fresh visual-preview requirement" means one the window did not itself arm: a requirement raised by anything other than the window's own next admitted step revokes the consent, and the window preparing the preview for its own next step does not. The consent is still bounded by the window's remaining slots and still dies with the window — exit, revocation, teardown, or exhaustion — and every provider, hosted-proxy, BYO-key, companion and Ask path keeps its checkbox and its sentence byte-for-byte.
>
> Source: the reading built and measured in `.codex/cr4-undo-is-the-consent.md` § "CR4-window implementation deviations (2026-09-04)"; recorded here by cr4-restore per north-star § 11.25.

> **Amendment — ADR 0087 Autopilot task preview grant (2026-09-12).**
>
> ADR 0087 adds a distinct `autopilot-task` preview grant: at most 12 visual
> observations and a derived maximum of 48 provider requests (24 turns × two).
> It binds one exact recipient, provider, model and task, spends before each
> asynchronous boundary, and revokes on Stop or task/recipient/source drift.
> It does not alter ordinary plan or segment consent.
