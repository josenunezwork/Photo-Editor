# WSP — Hosted provider proxy wiring + receipt carriage of the partition remainder

Two owed follow-ups, one workspace lane. Branch `wsp-proxy-receipt` off `main`.

## Task A — hosted transport as the provider run source (ADR 0029 follow-up)

ADR 0029 shipped `hostedAgentTransport.ts` code-only and deliberately did NOT wire the
workspace. This closes that follow-up:

- **Resolution order.** The dev companion, where compiled in (`__LOCAL_AI_COMPANION__`)
  and reporting ready, stays the provider path unchanged. Only when it is absent or not
  ready does the workspace probe `hostedAgentTransportAvailable` (double gate: hosted
  build config + signed-in session token, read from the `HostedAccessContext` the app
  already mounts). Gate off → the provider source is simply absent and the keyless local
  planner remains the only source, byte-identical to today.
- **New seam** `src/ui/automation/runWorkspace/hostedProviderTransport.ts`: resolves an
  inert binding `{ status, requestTurn }` from the hosted-access context value (duck-read
  `auth.getSession()` for the token — the token is re-read per turn, never stored beyond
  the gate check). Tests mock this module exactly like they mock `agentCompanion`.
- **Dispatch.** The non-local-planner turn branch dispatches through
  `requestHostedAgentTurn` when the resolved kind is `hosted`. The transport itself
  re-runs the full companion validation ladder (strict request parse, bounded read,
  envelope parse, run/turn/observation binding, fixed-model check, digest
  re-verification) and throws the closed `AgentCompanionFailureError` codes, so every
  downstream budget/review/consent/status surface is byte-unchanged. Failure degrades to
  the keyless planner exactly like today's absent companion (`companion-unavailable`).
- **Honest surfaces.** The run-source selector gains a `providerVariant` and shows the
  hosted option with provider-grade copy naming that goal text and bounded observations
  go to Google Gemini through the hosted service (ADR 0029 consent framing — never the
  shortened keyless copy); the segment-consent block gains the matching verbose hosted
  variant; the header pill says the hosted service is the provider. Receipts for
  provider runs stamp the fixed provider model id (the transport enforces it), never the
  local-planner id.

## Task B — receipt carries `unservedClauses` (ADR 0024 amendment follow-up)

The amendment's owed follow-up: "the receipt must eventually carry the remainder so
'partially done' can never read as 'done' in the run's durable record."

- **Closed grammar, optional field.** `AgentRunReceiptV1` gains OPTIONAL
  `unservedClauses: readonly { text; reason }[]`. The parser asserts: dense bounded
  array, operator-authored text (trimmed, non-empty, control-free, per-clause and
  cumulative length within the 2 000-char goal cap the clauses are substrings of), and
  `reason` matching the closed pattern `unmatched | ambiguous | unsafe-term:<term>`.
  Absent field → byte-identical receipts (no `undefined`-valued own key, ever).
- **Every reader admits it** (the repo shipped this landmine twice — ADR 0026 counts,
  then `rewind`/`outcome`): `agentRunReplay.ts`, `agentRunComparison.ts`,
  `agentRunInsights.ts` add `optional: ['unservedClauses']` to their exact receipt
  reads. `agentRunHistoryStore.ts` treats receipts as opaque and needs no change —
  verified, not assumed. A parity test modeled on `journalSummaryCodeParity.test.ts`
  proves a remainder-bearing receipt is readable by every reader.
- **Workspace.** The remainder is captured run-scoped when the partitioned plan turn
  carries it, cleared with run identity, and included in both receipt builds (live view
  + history append). Rendered in the receipt tail and Run History detail with the plan
  card's wording via a shared `UnservedClausesNotice`.
- **Manual.** One paragraph in the receipt section; run-source section notes the hosted
  option.

## Verify

`npm run typecheck` · `npx vitest run src/ui/automation src/lib/automation` ·
`npx vite-node scripts/check-ui-contract.ts` · `npx vite-node scripts/check-docs.ts`.
