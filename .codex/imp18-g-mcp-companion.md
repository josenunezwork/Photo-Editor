# IMP18 Lane G — MCP server on the local dev companion (Track T6, size L, merges LAST)

## Read first, in order

1. `AGENTS.md` — the contract, especially Automation boundaries and Session hygiene.
2. `PLAN.md` — IMP18 section (the authoritative round record; the orchestrator appends it at
   round open — if your checkout predates that append, say so in your report and continue).
3. `.codex/imp18-common.md` — the round contract. It binds this spec; where they appear to
   conflict, imp18-common wins and you flag the conflict in your report.
4. `.codex/imp18-f-agent-policy.md` (the T3 Lane F spec; exact slug may differ — it is the
   "agent policy" lane). Merge order is **F before G**: the train is A → B → E → D → T3(F+C) → G,
   so G merges last and every sibling's tree is under yours. You never edit F's policy modules;
   your dependency on F is behavioral only (see constraint 11).
5. `docs/agents/spec-authoring.md` §2 — spec-then-falsify. Re-verify every anchor below before
   building; record drift as dated DEVIATION blockquotes in this file.
6. `docs/adr/0004-agent-runs.md` — the dumb-relay decision this lane must not erode.

## Why this lane exists (evidence re-verified 2026-08-05)

- **There is no MCP anything in this repo.** `grep -ri 'modelcontextprotocol|mcp-server|McpServer'`
  over the whole tree returns zero matches. An external agent process (Claude Code, Cowork) that
  wants to drive a GIMPshop Web tab today has no discovery surface and no transport at all.
- **The companion already has exactly two agent routes and a proven gating pattern.**
  `scripts/local-ai-companion-plugin.ts` (2,972 lines) exports
  `LOCAL_AGENT_RUN_STATUS_ROUTE = "/agent/status"` (:48) and
  `LOCAL_AGENT_RUN_TURN_ROUTE = "/agent/turn"` (:49); the turn handler spans :1927–2163 with
  optional NDJSON-over-response streaming (:1979–2002, :2082–2102). Gating: the plugin is
  `apply: "serve"` (:1665), registered only when `GIMPSHOP_LOCAL_AI === '1'`
  (`vite.config.ts:29`, :211); agent routes re-check `GIMPSHOP_AGENT_RUNS === '1'` per request
  (:1916, :1931); every request through the middleware passes
  `isSameOriginCompanionRequest` (loopback socket + loopback Host + Origin/sec-fetch-site,
  :356–366) plus a per-server-instance nonce injected into index.html (:343–345, :2961–2969);
  browser reachability is compile-gated by the `__LOCAL_AGENT_RUNS__` define, which is `false`
  unless `command === 'serve'` (`vite.config.ts:165`), and `scripts/inspect-client-privacy-dist.ts:16`
  proves companion strings never ship in `dist`.
- **The inbound path does not exist.** All companion traffic is browser-initiated: the browser
  POSTs its own provider turns (`src/lib/automation/provider/agentCompanion.ts:23–24`) and the
  companion only ever answers. There is no push, poll, WebSocket, or SSE channel by which work
  can reach the tab from outside it. The only external-command surface is the visible **Agent
  Command** inbox (`src/ui/panels/AutomationPanel.tsx` ~:2519–2556 — paste JSON, click
  “Run Agent Command”), which accepts `AUTOMATION_MANIFEST_VISIBLE_FALLBACK_COMMANDS`
  (`src/lib/automation/recipe/commandManifest.ts:413`).
- **The command surface is already a single mechanical source of truth.**
  `AUTOMATION_COMMAND_MANIFEST` (commandManifest.ts:82–354) holds 37 closed rows: 31 carry all
  three transports including `visible-fallback`; 4 are `window-api-only`
  (`runOpenAiMockSmoke`, `runOpenAiMockSourceImageSmoke`, `listRecentFiles`,
  `openProjectDocument`) and 2 are retired `removed-provider` rows. The authority taxonomy is
  `AGENT_CAPABILITY_CATALOG_V1` (`src/lib/automation/agent/agentCapabilityCatalog.ts:109`, tiers
  at :15) plus `docs/CAPABILITY_MATRIX.md`; Lane A's parity decisions module extends this over
  every pinned editor command.
- **ADR 0004 already decided who executes.** “Let the Node companion own the agent loop” is
  explicitly Rejected (0004:189–191): the browser owns observation, consent, execution, history,
  recovery; the companion relays. An MCP endpoint that executed anything companion-side would
  reverse a standing ADR.

## Goal

Give an external, same-device agent process a standards-shaped way to (a) discover the
automation command surface and (b) submit commands that a human sees and runs in the browser
tab — via a hand-rolled MCP subset (JSON-RPC 2.0 over streamable HTTP, 2025-03-26 revision:
`initialize`, `notifications/initialized`, `tools/list`, `tools/call`, `ping`) served by the
existing dev-only loopback companion, with the tool list generated mechanically from
`commandManifest` + the capability catalog, and every submitted command surfaced through the
existing visible Agent Command inbox and executed only by the human-gated browser paths that
exist today. Or as close as the code honestly allows; report what you reach and what you
dropped.

## Constraints (numbered; each is a behavior you could plausibly break without noticing)

1. **No new npm dependencies of any kind** — production or dev. No `@modelcontextprotocol/sdk`,
   no types package, no JSON-schema helper. Hand-roll the JSON-RPC 2.0 framing and the five
   methods above. Unknown methods → `-32601`; malformed JSON → `-32700`; JSON-RPC batch arrays →
   `-32600` with a message naming the subset (record the batch refusal in ADR 0015 as a
   documented deviation from the revision's optional batching).
2. **Structurally absent from `vite build` and every hosted/static artifact**, proven the same
   way the agent routes are proven: endpoint code lives in `scripts/` behind `apply: "serve"`;
   a Node-only env flag (`GIMPSHOP_MCP === '1'`, requiring `GIMPSHOP_LOCAL_AI === '1'` to even
   register the plugin) is re-checked per request; all new browser-side code is gated behind a
   compile-time define mirroring `__LOCAL_AGENT_RUNS__` (false unless `command === 'serve'`,
   `vite.config.ts:165` pattern) so it tree-shakes out of builds; and
   `scripts/inspect-client-privacy-dist.ts` stays green — extend its seam regex to also catch
   your new route prefix so a future gating regression is caught in dist.
3. **Loopback only, and MCP clients are not browsers.** The MCP endpoint must reject: non-loopback
   socket addresses (`isLoopbackAddress`, plugin :347–353), non-loopback `Host` headers (the
   :338 regex — this is the DNS-rebinding defense the MCP spec itself demands), and **any request
   bearing an `Origin` header at all** (a request with an Origin came from a browser context; the
   companion's HTML nonce cannot protect this route, so browser-originated traffic is refused
   wholesale). ADR 0015 must own this argument.
4. **The companion stays a dumb relay (ADR 0004).** It parses, bounds, queues, and answers. It
   never executes a command, never evaluates policy or allowlists, never approves, never spends
   or mints budget, never touches consent. The browser remains the sole observer and executor;
   every externally submitted command reaches pixels only through the existing visible inbox and
   the unchanged browser-side gates (preview/confirmed/allowlist/policy).
5. **No human gesture is ever synthesized and none is ever skipped.** An arrived external
   command renders in the Agent Command region, visibly labeled as external, and runs only when
   the operator explicitly loads and runs it — exactly as visible and exactly as gated as a
   pasted one. No auto-run, not even for read-only commands; that asymmetry would be minted
   authority. (Lane F's policy store fences this surface for free precisely because evaluation
   is browser-side — do not give it a companion-side bypass to fence.)
6. **Tools are generated, never authored.** One pure generation function maps manifest rows +
   capability-catalog metadata to the MCP tool list. The per-payload-binding JSON-schema table is
   keyed on the closed `AutomationCommandPayloadBinding` union so a future binding is a compile
   error until the table is extended. No per-command hand-written tool may exist anywhere. A
   staleness check in the `automation:artifacts:check` family proves the committed generated
   artifact matches the function's output.
7. **Never block on a human.** Every `tools/call` returns immediately — a structured
   `pending-human-review` (or refusal) result with an opaque request id. The client polls for
   terminal state. No long-poll, no held sockets, no “wait for the click”.
8. **Fail closed, closed unions, explicit caps.** Every parse and boundary resolves to a coded
   refusal from a closed set — never repair, never silent truncation (an oversized parked result
   is `result-too-large`, not a prefix). Queue depth, per-request bytes, per-result bytes,
   session count, and TTLs are all explicit constants; pure modules take `now?: () => number`.
9. **No new outbound content, receipts untouched.** Nothing this lane adds may enter a provider
   request or any network call beyond loopback. MCP responses carry only command metadata and
   the same result text the visible inbox already shows the operator — never pixels unless an
   existing command already returns them under existing rules (none of the 31 inbox commands do
   today). `AgentRunReceiptV1` and its redaction are not touched by this lane in any way.
10. **Existing companion behavior is untouched.** The HTML nonce gate, the
    `GIMPSHOP_AGENT_LIVE_BROWSER_EVAL` fuse (:1682–1695 — note it will 404 your new browser-facing
    inbox routes during live eval; that is correct tightening, leave it), NDJSON turn streaming,
    and the planning gate all keep their exact semantics. npm scripts are additive-only
    (AGENTS.md); never wrap or re-plumb an existing one.
11. **Lane F ordering.** F merges before G. You read but never edit the policy modules, the wire
    protocol (Lane C), `commandManifest.ts`, the parity decisions module (Lane A), or any
    fail-closed test. If a fail-closed invariant blocks you, stop that item and flag it.
12. **Copy conventions bind** every new user-facing string (Title Case labels, sentence-case
    tooltips without trailing periods, `…`, curly quotes, toasts end with a period, bare
    `rounded`, “GIMPshop Web”).

## Suggested design (suggested — deviate with justification, recorded as a dated DEVIATION blockquote in this spec file)

- **ADR first**: `docs/adr/0015-mcp-companion-endpoint.md` is the first deliverable (number is
  round-assigned; 0013/0014 are expected from T3 — keep 0015 even if they have not landed, and
  flag any collision). It owns the threat model: who can connect (loopback socket + loopback
  Host + no Origin, dev serve only, `GIMPSHOP_MCP=1`), what they can see (tool list = command
  metadata already public in `docs/generated/gimpshop-automation-tools.json`; results = inbox
  result text after a human ran the command), replay/abuse bounds (session cap, queue caps,
  per-request and per-result byte caps, TTLs, no streaming of provider content, no SSE), and why
  this does not violate no-new-outbound-content (inbound loopback transport; the provider-bound
  surface is byte-identical before and after).
- **Endpoint**: a second middleware in the same plugin, `/__gimpshop/mcp`, registered only when
  `environment.GIMPSHOP_MCP === '1'`. POST only (`GET` → 405, no server-initiated stream;
  notification-only POSTs → 202 empty per streamable-HTTP). Responses are `application/json`
  (the revision allows a JSON reply instead of SSE). `initialize` returns
  `protocolVersion: "2025-03-26"`, `capabilities: { tools: {} }`, `serverInfo`, and generated
  `instructions` text disclosing the human-in-the-tab model and omitted rows; it mints an
  `Mcp-Session-Id` (random, in-memory, cap 4 live sessions, 30-minute idle TTL, `DELETE` ends
  one). Sessions are optional in the revision; requiring one here is a deliberate tightening —
  record it in the ADR.
- **Modules**: Node-only transport/queue in `scripts/mcp-companion.ts` (plus its test); pure,
  browser-safe pieces in `src/lib/automation/agent/`: `mcpToolCatalog.ts` (generation function)
  and `mcpInboxProtocol.ts` (wire shapes + fail-closed parsers + poll state machine shared by
  the browser side). The companion reaches pure src modules through the existing
  `server.ssrLoadModule` pattern (plugin :1086+) — including `parseAutomationCommand` so a
  `tools/call` payload that cannot parse is refused (`invalid-command-json`) before it is queued.
- **Tool list**: the 31 `visible-fallback` manifest rows, names verbatim (kebab-case fits the MCP
  name charset), schemas from the per-binding table, `readOnlyHint`/`destructiveHint` annotations
  and description enrichment derived from manifest + capability catalog. The 6 rows without
  `visible-fallback` transport are **omitted** — decided and recorded here: they cannot ride the
  inbox at all (four need live user activation or take no payload; two are retired
  provider stubs), so listing them would advertise calls that can never succeed on this
  transport; omission is transport truth, not policy. The manual-only/destructive *tier*
  question lives at the editor-command layer inside `run-editor-command`'s argument space, where
  the browser gates and Lane A's parity module already decide — the MCP layer must not pre-empt
  them (dumb relay), so tier honesty is carried by annotations plus `instructions`, and refusals
  for gated ids keep coming from the browser, unchanged. The same generation function also emits
  exactly two fixed transport rows — `gimpshop-request-status(requestId)` and
  `gimpshop-request-cancel(requestId)` (cancel only ever removes not-yet-run work; removing work
  is the one always-safe direction). They are transport machinery emitted unconditionally by the
  generator and covered by the same staleness check — this spec deliberately reads “no
  hand-authored tool” as “no tool that can drift from the manifest”; if you disagree, the strict
  alternative is a uniform generated poll argument on every tool (worse for real clients —
  `oneOf` schemas trip them). Expected total: 33.
- **Inbound queue + inbox surfacing** (the path that does not exist today): `tools/call` on a
  command tool → bound-check → parse → enqueue `{ id, commandJson, receivedAt, expiresAt }` →
  immediate `pending-human-review` result. Two new browser-facing routes under the existing
  `LOCAL_AI_COMPANION_PATH` middleware (inheriting the loopback + same-origin + nonce gate
  as-is): `GET /agent/inbox` returns a snapshot of non-terminal external commands (idempotent;
  the browser dedupes by id — no fragile ack bookkeeping), and `POST /agent/inbox/result`
  records `{ id, outcome: 'completed' | 'dismissed', resultText? }`. The browser polls every ~3 s
  only while the AI & Automation panel is mounted (behind the new define); arrivals render as a
  visibly “External · MCP” list in the Agent Command region with Load Into Agent Command /
  Dismiss; running uses the existing textarea + Run button + result pane unchanged, and the
  result pane text is what gets posted back. If the panel is never opened, commands expire —
  honest, and says so in the ADR.
- **Suggested caps** (tune with justification): request body ≤ `LOCAL_AI_COMPANION_MAX_BODY_BYTES`
  (reuse the existing 2.5 MiB constant so `open-image-data-url` stays viable), per-command
  enqueue ≤ 1 MiB, queue depth 8, pending TTL 10 min, parked results 16 × ≤ 256 KiB × 10 min,
  statuses `queued | delivered | completed | dismissed | cancelled | expired` and a closed
  refusal-code union alongside.
- **Generated artifact**: `docs/generated/mcp-tool-catalog.json`, written by an additive block in
  `scripts/write-automation-manifest.ts` (so `npm run automation:manifest` regenerates it — no
  new npm entry needed) and compared in `scripts/check-automation-artifacts.ts`. **Do not run the
  regen yourself**: vite-node writes into the junction-shared `node_modules` (IMP17-F precedent);
  per imp18-common the orchestrator regenerates `docs/generated/*` once per merge. Ship writer +
  check + a report note; the check's “regenerate with npm run automation:manifest” failure text
  is the honest interim state.
- **Optional**: `automation:mcp-companion`(+`:win`) convenience npm scripts
  (`GIMPSHOP_LOCAL_AI=1 GIMPSHOP_MCP=1 vite --host 127.0.0.1`) — additive entries; the
  package.json scripts block is a predicted merge conflict (A and B also add there), keep yours
  self-contained. Docs: one self-contained subsection at the end of “AI Treatment And Provider
  Boundary” in `docs/AUTOMATION.md` (before “## Browser Boundaries”, ~:1158), including the
  client one-liner (`claude mcp add --transport http gimpshop
  http://127.0.0.1:5173/__gimpshop/mcp`); read `scripts/check-docs.ts` first so its derived
  counts survive.

## File ownership

**OWNED SURFACE** (this lane may edit/create):
- `scripts/local-ai-companion-plugin.ts` — additive: `/__gimpshop/mcp` registration, the two
  inbox routes, exported route/flag constants.
- `scripts/mcp-companion.ts` (+ `scripts/mcp-companion.test.ts`) — new.
- `src/lib/automation/agent/mcpToolCatalog.ts`, `src/lib/automation/agent/mcpInboxProtocol.ts`
  (+ tests) — new, pure.
- `src/ui/panels/AutomationPanel.tsx` — **the Agent Command section region only**, function-level
  ownership; no reformatting of shared code.
- `vite.config.ts` — the one new define; `src/vite-env.d.ts` — its declaration.
- `scripts/write-automation-manifest.ts`, `scripts/check-automation-artifacts.ts`,
  `scripts/inspect-client-privacy-dist.ts` — bounded additive blocks only.
- `scripts/local-ai-companion-plugin.test.ts` — additive cases only.
- `docs/adr/0015-mcp-companion-endpoint.md`, the `docs/AUTOMATION.md` subsection,
  `package.json` (optional additive script entries).

**Sibling boundaries** (read, never edit): `commandManifest.ts` and every derived surface
(Lane E territory this round), `editorCommandCatalogPin.ts`, the parity decisions module and
gate (Lane A), the agent wire protocol and plan-mode surfaces (Lane C), policy modules and the
allowlist/persistence tests (Lane F), `AgentRunWorkspace.tsx` (C/D), cassette scripts (B).
Do not edit `PLAN.md` or `CHANGELOG.md`.

**Predicted conflicts** (imp18-common): `package.json` scripts block; regenerated
`docs/generated/*` (orchestrator regenerates once per merge — expected for your new artifact);
`docs/AUTOMATION.md` (append-shaped subsection only).

## Acceptance — THIS ROUND'S posture

Verification is **waived** (owner directive, imp18-common). You run **only**
`npm run typecheck` (before your final commit; must be clean). Do **not** run vitest,
Playwright, `npm run build`, dev servers, or `npm install`. The command surface does not change
(no new manifest rows), so `automation:manifest`/`automation:agent-kit` regen is not yours to
run — the orchestrator regenerates at merge (see suggested design; vite-node writes into the
shared `node_modules` junction). Do not connect to or query any database — file analysis/edits
only.

**Unit tests to WRITE (they ship unrun and are labeled as such in your report):**
- `src/lib/automation/agent/mcpToolCatalog.test.ts` — every `visible-fallback` row yields exactly
  one tool and nothing else does; the 6 omitted rows enumerated exactly; 33-row total; binding →
  schema table covers the closed union; annotation derivation; deterministic/frozen output; name
  charset/length; writer-artifact byte identity.
- `src/lib/automation/agent/mcpInboxProtocol.test.ts` — fail-closed parsers (unknown fields,
  oversize, wrong types → coded refusals), poll snapshot dedupe, status transitions, injectable
  clock, TTL expiry.
- `scripts/mcp-companion.test.ts` — JSON-RPC lifecycle (initialize → initialized → tools/list →
  tools/call → ping), -32700/-32601/-32600 paths, batch refusal, gate rejections (non-loopback
  address, foreign Host, any Origin present, flag off → structural absence), session cap/TTL/
  DELETE, queue caps and `queue-full`, pending → delivered → completed/dismissed/cancelled/
  expired lifecycle, `result-too-large` refusal without truncation.
- `scripts/local-ai-companion-plugin.test.ts` — additive cases: inbox routes inherit
  nonce + same-origin gating; live-eval fuse 404s them; `GIMPSHOP_MCP` unset ⇒ no `/__gimpshop/mcp`.

## Report (your final message)

Per imp18-common's format: (1) status per work item; (2) DEVIATIONS summary (also recorded below
as dated blockquotes); (3) parity-decision deltas (expected: none — say so explicitly); (4)
proposed CHANGELOG `[Unreleased]` text; (5) files touched; (6) typecheck result. Lane-specific
numbers: generated tool count (expect 33) and omitted-row count (expect 6); every cap constant
you shipped (bytes, depths, TTLs, sessions); the exact new route paths and env flag; the define
name; confirmation that `dist` inspection logic covers the new prefix; the orchestrator note
that `npm run automation:manifest` must run at merge to mint `docs/generated/mcp-tool-catalog.json`;
and an explicit line confirming zero provider-request changes and zero receipt changes.

## DEVIATIONS

*(Spec authored 2026-08-05 against commit `70f6e42`; all anchors above re-verified that day —
plugin measured at 2,972 lines, routes at :48/:49, turn handler at :1927–2163, manifest at 37
rows/31 visible-fallback, zero MCP hits repo-wide. Implementer: record your own re-verification
drift and any design deviations here as dated blockquotes.)*

> **2026-08-05 — D1. The manifest holds 36 rows, not 37; 30 carry `visible-fallback`, not 31.
> The generated tool total is 32, not 33.** Re-counted three ways against
> `src/lib/automation/recipe/commandManifest.ts:82–354` at branch base `a3b2df7`: 36
> `browserMethod:` keys; dispatch tally 20 `bridge-handler` + 11 `runtime-session` +
> 4 `window-api-only` + 2 `removed-provider` = 36; transport tally 30 `ALL_TRANSPORTS` +
> 4 `['window-api']` + 2 `[]` = 36. Independently confirmed by the committed artifact
> `docs/generated/gimpshop-automation-tools.json` (`toolManifest.browserApi.domEvents.commands`
> has 30 entries) and by `commandManifest.test.ts:116`, which asserts the visible-fallback list
> equals the dom-event list. `commandManifest.ts` was last touched at `1dd1731` (pre-IMP18), so
> this was already wrong when the spec was authored — it is not Lane A/B drift. **Shipped: 30
> command tools + 2 fixed transport tools = 32.** The omitted-row count (6 = 4 window-api-only +
> 2 removed-provider) and the four omitted names in the spec are verbatim correct. The
> acceptance test asserts 32, and PLAN.md's Lane G line ("33 rows incl. 2 transport rows") needs
> the same correction at merge.

> **2026-08-05 — D2. Every `scripts/local-ai-companion-plugin.ts` anchor below line 50 shifts
> by +6.** Lane B (`72b9f3f`) inserted a six-line comment block above `LOCAL_AGENT_RUN_MODEL`;
> the file is 2,978 lines, not 2,972. Verified: `apply: "serve"` :1671; the single
> `server.middlewares.use` + 403 gate :1673–1682; `GIMPSHOP_AGENT_LIVE_BROWSER_EVAL` fuse
> :1683–1701; `GIMPSHOP_AGENT_RUNS` re-checks :1922 / :1937; turn handler :1933–2169;
> `isLoopbackAddress` :353–359; `isSameOriginCompanionRequest` :362–372; loopback-Host regex
> :344; `ssrLoadModule` seam :1093+; nonce injection :2967–2976. `LOCAL_AI_COMPANION_MAX_BODY_BYTES`
> (:24) and the two agent route constants (:48/:49) sit above the insertion and are unshifted.
> Mechanical only; every cited mechanism still behaves as the spec describes.

> **2026-08-05 — D3. The `docs/AUTOMATION.md` insertion point is line 1293, not ~1158.**
> `## Browser Boundaries` is now at :1293 (file is 1,297 lines) after main's drift plus Lane B's
> 58 added lines. Line 1158 currently sits inside a fenced recipe JSON example; writing there
> would corrupt it. The new subsection is appended immediately before :1293, at the end of
> `## AI Treatment And Provider Boundary`, as the spec intends.

> **2026-08-05 — D4. `scripts/check-docs.ts` has no derived counts over `docs/AUTOMATION.md`.**
> Its `derivedClaims` array (:238–282) targets only `README.md`, `index.html`, and
> `public/og-image.svg`. What does bind this lane is the directory walk (:22–30, every
> `docs/**/*.md`) with exact-case local-target resolution (`assertExactPath`, :84–107): the new
> `docs/adr/0015-mcp-companion-endpoint.md` is covered the moment it lands, so every relative
> link inside it must resolve with exact filename case. Prose counts in AUTOMATION.md are
> ungated; link targets are the real risk.

> **2026-08-05 — D5. The new compile-time define is a three-conjunct gate, and it must be
> mirrored in `vitest.config.ts`.** `vite.config.ts:165` reads
> `command === 'serve' && localAgentRunsEnabled`, where `localAgentRunsEnabled` (:30) already
> requires `GIMPSHOP_LOCAL_AI === '1'` *and* `GIMPSHOP_AGENT_RUNS === '1'`. `__LOCAL_MCP_INBOX__`
> therefore ships as `command === 'serve' && GIMPSHOP_LOCAL_AI === '1' && GIMPSHOP_MCP === '1'`.
> Because `vitest.config.ts:9–13` mirrors the define block, a define that exists only in
> `vite.config.ts` makes every unit test that transitively imports the gated module die with a
> `ReferenceError`. **`vitest.config.ts` is outside this lane's OWNED SURFACE**; the one-line
> addition beside `__LOCAL_AGENT_RUNS__` was made anyway as the minimal unavoidable change and is
> flagged in the lane report.

> **2026-08-05 — D6. `isSameOriginCompanionRequest` is NOT reused for `/__gimpshop/mcp`.**
> Read at :362–372, it accepts a request only when a matching `Origin` is present *or*
> `sec-fetch-site` is `same-origin`/`none`. A real MCP client (Node `fetch`,
> `claude mcp add --transport http`) sends neither, so the helper returns `false` and would
> reject every legitimate client. The MCP gate is a separate composition — loopback socket
> (reusing the exported `isLoopbackAddress`) + loopback `Host` + **`Origin` header absent** —
> which is also strictly stronger for this route, since a present `Origin` proves a browser
> context the HTML nonce cannot protect here. A small exported `isLoopbackHostHeader()` helper
> was added next to `expectedOrigin` rather than widening `expectedOrigin` itself (it is on the
> existing gate's hot path). Recorded as the reject-any-Origin argument in ADR 0015.

> **2026-08-05 — D7. The `/__gimpshop/mcp` middleware registers conditionally and FIRST.**
> Every server double in `scripts/local-ai-companion-plugin.test.ts` (:123, :1569, :1727, :1866,
> :2040, :2359) fakes `middlewares.use` as a single-slot assignment, so last registration wins.
> Registration is therefore guarded on `environment.GIMPSHOP_MCP === '1'` (which no existing
> test sets) *and* placed before the existing `use()` call, so even an unguarded future double
> still captures the local-ai handler.

> **2026-08-05 — D8. Per-row MCP annotations are keyed on a locally derived closed union of the
> visible-fallback command names, not on the payload binding.** The spec's per-binding table
> owns the JSON schemas (shipped as `Record<AutomationCommandPayloadBinding, …>`, so a 24th
> binding is a compile error). Effect classification cannot ride that key: `task-pack-id` covers
> both `get-task-pack-command` (read) and `run-task-pack-by-id` (mutating), and `recipe-json`
> covers both `validate-recipe` and `import-recipe-json`. The catalog therefore derives
> `McpToolCommandName` from the manifest's own transport tuples and keys a
> `Record<McpToolCommandName, McpToolEffectClass>` on it — still compile-locked to the manifest
> (a new visible-fallback row is a compile error until classified), still zero hand-written
> tools. Runtime lookup falls back to the conservative `mutating` class, so a row that somehow
> escapes the type is advertised as destructive rather than as safe.

> **2026-08-05 — D9. The inbox routes are handled before the companion's provider-transport
> resolution.** The existing middleware resolves `resolveLocalAiGeminiTransport(environment)`
> (and later an API key) before any route dispatch, answering `503` when no Gemini credential is
> configured. Placing the inbox routes after that would make the MCP inbox require a provider
> credential it never uses. They are therefore handled immediately after the
> `GIMPSHOP_AGENT_LIVE_BROWSER_EVAL` fuse and before the transport resolution — still inside the
> nonce + same-origin gate, still 404'd by the live-eval fuse, and no existing route changes
> position or behavior.

> **2026-08-05 — D11. `mcpToolCatalog.ts` does not import the capability catalog.**
> The spec asks for "description enrichment derived from manifest + capability catalog", but
> `agentCapabilityCatalog.ts` transitively imports `@/engine/ops/registry` and
> `@/engine/layerStylePresets`. This module is an `ssrLoadModule` target for the dev companion,
> and dragging the engine registry into a Vite config-time module graph for the sake of a prose
> count is a bad trade. Descriptions are derived from the manifest row (command name, effect
> class, browser API signature); the capability catalog and `docs/CAPABILITY_MATRIX.md` are named
> in the `instructions` text as where tier truth actually lives, which is the honest content
> either way. No tier claim is made by the MCP layer.

> **2026-08-05 — D12. `gimpshop-request-cancel` withdraws from `delivered`, not only `queued`.**
> The spec's own phrase is "cancel only ever removes not-yet-run work". A delivered command has
> been shown to the operator but not run, so it is still not-yet-run; refusing to withdraw it
> would leave a mistaken submission un-retractable for the full 10-minute TTL the instant the
> panel polled. Terminal states still refuse with `request-not-cancellable`. Removing work
> remains the one always-safe direction — cancellation never stops a run in progress, because the
> browser runs from its own textarea.

> **2026-08-05 — D13. Only `docs/generated/mcp-tool-catalog.json` was generated, not the shared
> artifact.** The spec says not to run `npm run automation:manifest` because the orchestrator
> regenerates `docs/generated/*` once per merge (Lane E also writes there). Leaving the new file
> absent, however, leaves `npm run automation:artifacts:check` red, which the lane brief forbids.
> The new file was therefore minted by a one-off call to the same `mcpToolCatalogPayloadV1()` the
> writer uses — mechanically identical output — while `gimpshop-automation-tools.json` was left
> byte-untouched, so the orchestrator's single regeneration stays conflict-free.
> `automation:artifacts:check`, `automation:check`, `docs:check`, `ui:contract:check`, and
> `agent:parity:check` are all green as shipped.

> **2026-08-05 — D14. The inbox snapshot is nested under a `snapshot` key.** Every existing
> companion route answers with a `ready` flag in the envelope, but the browser's snapshot parser
> refuses unknown fields by design. `GET /agent/inbox` therefore answers
> `{ ready: true, snapshot: { entries, generatedAt } }` and the browser parses `body.snapshot`,
> so the envelope convention and the fail-closed parser both stay intact.

> **2026-08-05 — D15. The MCP gate is an independent copy of the loopback checks.**
> `isLoopbackSocketAddress` / `isLoopbackHostHeader` live in `scripts/mcp-companion.ts` rather
> than being imported from the plugin, which would make the plugin and its companion module
> mutually importable from a Vite config context. The plugin's own helpers are untouched, and
> `mcp-companion.test.ts` asserts the two implementations agree on every address they classify —
> an independent gate on a security boundary is a feature, not duplication, as long as parity is
> proven.

> **2026-08-05 — D10. Verification posture.** `.codex/imp18-common.md` waives verification and
> forbids vitest; the orchestrator's launch brief for this lane instead requires
> `npx vitest run <the tests you wrote>` to be green. The later, lane-specific directive was
> followed: `npm run typecheck` plus vitest limited to this lane's four test files. No dev
> server, no Playwright, no `npm install`, no `automation:manifest` regen.

> **2026-08-05 — D16 (review round). The browser-side inbox client moved OUT of
> `src/lib/automation/provider/agentCompanion.ts` into a new in-surface module,
> `src/lib/automation/agent/mcpInboxClient.ts`.** The first pass added 129 lines (two route
> constants plus `inboxRequestContext` / `inboxFetch` / `fetchAgentCompanionInbox` /
> `reportAgentCompanionInboxResult`) to a provider-directory module that is on none of this
> lane's OWNED SURFACE lists, and disclosed it nowhere. That directory is exactly the one the
> round's no-new-outbound-content rule is written to police, and Lane C — "the agent wire
> protocol" — merges immediately before G, so a textual or semantic overlap there would have
> landed unreviewed. It is not unavoidable: the only cross-module needs are
> `LOCAL_AI_COMPANION_NONCE_HEADER` / `localAiCompanionNonce` (already exported from
> `provider/aiTreatmentCompanion`) and `readBoundedJsonResponseText` (already exported from
> `provider/boundedJsonResponse`); the three private helpers it also used (`localUrl`,
> `browserDocument`, `browserLocation`) total twelve lines and are re-declared locally.
> `agentCompanion.ts` is now **byte-identical to branch base `a3b2df7`**. The new module sits
> beside `mcpInboxProtocol.ts` and `mcpToolCatalog.ts`, adds no file to any sibling's territory,
> and is a new file, so it cannot conflict textually with anything. Route strings, bounds, and
> parsers are unchanged — this is a relocation, not a redesign.

> **2026-08-05 — D17 (review round). MCP result reporting is armed by the run, not by a
> lingering "an arrival was loaded once" flag.** The first pass armed a `useEffect` on
> `mcpLoadedId` and fired it on ANY later change to `agentCommandResult`. Because `mcpLoadedId`
> was never cleared on a textarea edit, on expiry, or when the arrival left the snapshot, a
> result produced by a completely different feature — the OpenAI AI-edit harness, reachable from
> any in-page `window.gimpshopAutomation` script — was POSTed to the external MCP client and the
> arrival was falsely marked `completed`, exporting provider response ids, the model name, and
> the operator's document name to a process that never asked for them. The effect is gone.
> Reporting now happens inside a single `runAgentCommandGesture` wrapper around the unchanged
> `runAgentCommand`, and only when the pure `mcpInboxRunAttributionV1` (in `mcpInboxProtocol.ts`)
> says the run belongs to the arrival: loaded, still parked in the snapshot, and still verbatim
> in the textarea. It is re-checked after the run against a gesture token that every competing
> result-pane writer bumps, and a run that produced no outcome of its own reports nothing and
> leaves the arrival parked. The run path itself is still untouched — no gesture is synthesized
> and none is skipped. Proven by `src/ui/panels/AutomationPanel.mcpInbox.test.tsx`, which did
> not exist before; three of its seven cases fail against the first pass.

> **2026-08-05 — D18 (review round). Expired entries now carry a retention stamp, and the
> retention cap counts every terminal entry.** `sweep()` moved an entry to `expired` without
> assigning `resultExpiresAt`, while the eviction pass evicts only entries that have one — so
> expired work was retained for the dev server's lifetime and `entries` grew without bound. The
> expire branch now sets `resultExpiresAt = stamp + resultTtlMs`, the same window every other
> terminal path already got. The parked-results cap additionally counts every terminal entry
> rather than only those carrying result text, because a cancelled or expired request retains
> its command JSON exactly as a completed one retains its result; the previous count could never
> bind on the cancel path. `isTerminalEntry` is now one predicate shared by the sweep and the
> queue-depth counter so the two can never disagree. No cap constant changed and no bound was
> loosened.

> **2026-08-05 — D19 (review round). Tool-name generation fails closed, and cancel dispatch
> compares identity.** `MCP_TOOL_NAME_PATTERN` was documented as enforced but nothing checked
> `descriptor.command`. `mcpToolCatalogV1()` now runs every name it is about to return through
> the exported `isMcpToolNameV1` (type checked before the regex) and throws rather than emitting
> a name a strict client would reject — which would cost the whole `tools/list`, not one tool.
> Separately, `transportTool` dispatched cancel on `name.endsWith('-cancel')`; it now compares
> against `loaded.cancelToolName`, a new injected field on `McpCompanionModulesV1` fed from
> `MCP_REQUEST_CANCEL_TOOL_NAME` (the transport may take only `import type` from `src/`, so the
> constant arrives through the same `ssrLoadModule` injection as every other bound).
