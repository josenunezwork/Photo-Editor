# DT5 — Provider layer for a council, including Anthropic

Lane spec for `.codex/north-star-designer-team.md` → DT5. Branch `dt5-providers`, cut from DT0's tip.
Governed by ADR 0041 (council provider authority is propose-only), ADR 0025 (cost budgets are not
authority budgets), ADR 0024 (the shipped keyless build carries no companion provider path), and
`AGENTS.md` ("Provider credentials and network transports remain Node or same-device loopback
concerns").

## Problem

The provider layer speaks exactly two vendors and can only make one call at a time.

- `AutomationProvider = 'gemini' | 'openai'` (`providerModelSelection.ts:1`). `grep -ri anthropic src/`
  returns nothing.
- Every transport is a single request/response responder. There is no shape for *N independent
  role-scoped calls*, which is precisely what DT2's council is.
- Nothing enforces that a provider answer parses under a closed grammar. `boundedJsonResponse.ts`
  bounds the *bytes*; `responsesProtocol.ts` bounds the *envelope*; neither says "this must be a
  `DesignCandidateSpecV2` or it is refused".
- `providerCassette.ts` classifies two Gemini endpoints and refuses everything else, so an OpenAI or
  Anthropic exchange cannot be recorded — a cross-vendor test suite would have to hit the network.

DT2 cannot start against live transports until those four gaps close.

## Deliverables

### 1. `anthropicNodeTransport.ts` — the Messages API, both directions

Node-only, mirroring `geminiNodeTransport.ts` exactly in structure and discipline: a pure request
translator, a pure bounded response normalizer, and a `fetch`-seamed responder built from them. The
internal wire stays `OpenAiResponsesRequest`; nothing upstream learns a third vendor exists.

**Request** (`OpenAiResponsesRequest` → `POST /v1/messages`):

| Internal wire | Messages API | Note |
|---|---|---|
| `instructions` | `system` | top-level string, never a message |
| `max_output_tokens` | `max_tokens` | on Opus 5 / Sonnet 5 this caps thinking **plus** text |
| `model` | `model` | |
| `tools[]` `{name, description, parameters}` | `tools[]` `{name, description, input_schema}` | schema projected through a bounded keyword allowlist |
| `tool_choice: 'auto' \| 'required'` | `{type: 'auto' \| 'any', disable_parallel_tool_use: true}` | |
| `parallel_tool_calls: false` | `disable_parallel_tool_use: true` | the flag lives on `tool_choice` |
| `store: false` | *(nothing)* | the Messages API has no request-storage parameter |
| `input[]` user item | `{role:'user', content:[{type:'text'},{type:'image'}]}` | |
| `input[]` `function_call` | assistant `{type:'tool_use', id, name, input}` | |
| `input[]` `function_call_output` | user `{type:'tool_result', tool_use_id, content}` | |

Sampling parameters (`temperature` / `top_p` / `top_k`) and `thinking.budget_tokens` are **never**
emitted: all four are removed on the current models and return 400. Adjacent runs of the same role
are merged into one message so the transcript is canonical. `detail` on an image has no Messages API
equivalent and is dropped (stated, not silently); a non-`data:` image URL is **refused**, because the
harness only ever produces canvas data URLs and silently dropping a part is repair.

**Response** (`POST /v1/messages` → the harness's Responses shape):

Bounded exactly as Gemini's normalizer is — node/depth/byte caps, own-key checks, no free-form field
admitted. Emits `{ id, output, output_text }` where `output` carries only `function_call` items, so a
continuation request replays a closed shape. Content blocks are a **closed** world:

- `text` → contributes to `output_text`
- `thinking` / `redacted_thinking` → execution metadata; never reaches `output_text` (same rule
  Gemini's `thought` parts follow)
- `tool_use` → one `function_call` item, ids required unique
- anything else → refused

`stop_reason` is classified into a closed, provider-neutral enum (`AnthropicProviderTerminalClassification`)
carrying no provider prose, ids, or categories: `refusal`, `finish-max-tokens`, `pause-unsupported`,
`context-window-exceeded`, `missing-empty-content`, `unsupported-block-shape`, `unsupported-response-shape`.

**Token usage** is read (`input_tokens`, `output_tokens`, `cache_read_input_tokens`,
`cache_creation_input_tokens`) and delivered through an optional `onUsage` callback — deliberately
*not* added to the normalized wire record, because every reader of that record would then owe a
parity test for a field none of them needs. Telemetry is cost, never authority (ADR 0025).

**Structured-output mode**: an optional `outputFormat` renders `output_config.format` (`json_schema`).
Combining it with a non-empty tool list is refused — one structured channel per request.

`effort` is emitted as `output_config.effort` only when the route declares one.

### 2. `AutomationProvider` gains `'anthropic'`

`providerModelSelection.ts` grows a third arm and a third vendor-shaped regex (`^claude-`), keeping
the existing discipline that a mismatch is named in both directions. Every reader of the union is
audited:

- `scripts/openai-automation-{smoke,edit}.ts` already declare their own narrow `'gemini' | 'openai'`
  literal unions — assignable to the widened type, no change.
- `scripts/ai-treatment-run.ts` types `Args.provider` as `AutomationProvider` and dispatches with a
  **two-armed ternary**, which would silently route `'anthropic'` to OpenAI. It gets a local
  `AiTreatmentProvider` alias and an exhaustive `switch` with a `never` guard. AI Treatment stays a
  two-vendor canary on purpose; only the council path gains Anthropic.
- A new `providerResponderFactory.ts` owns the one genuinely exhaustive switch over the union.

### 3. `councilDispatch.ts` — N independent role-scoped calls

Runs a declared list of calls in parallel under a bounded concurrency pool and returns a report.

- **Per-call budgets**: `timeoutMs` (enforced with an `AbortController`; the signal is passed to the
  runner) and `maxOutputTokens` (carried on the call, spent by the runner).
- **Partial success is an outcome, not an error.** 2 of 3 fulfilled returns `outcome: 'partial'` with
  honest counts. The dispatcher never throws for a refused call; only a malformed *call list*
  (duplicate id, empty list, bad budget) throws, because that is a programming error.
- **Deterministic ordering**: results are indexed by declaration order, never completion order.
- **Telemetry per call**: latency and token counts, plus totals. Nothing in the dispatcher branches on
  telemetry to decide a status — spending more can never buy a different outcome (ADR 0025).
- **Closed refusal codes** only: `timeout`, `transport-failed`, `provider-refused`,
  `structured-output-invalid`, `budget-exhausted`, `cancelled`. No provider prose crosses the boundary.
- **Role routing** (`COUNCIL_ROLE_ROUTES_V1`) maps the five Creative Studio role ids to a capability
  tier. The role ids are re-declared locally as plain literals rather than imported from
  `studio/council/creativeCouncil.ts`: the provider layer sits *below* the Studio and must not depend
  on it. A test imports both and asserts they agree, so drift is caught without the production edge.

### 4. `structuredOutcome.ts` — refuse, then re-ask

`requireStructuredOutputV1` takes a closed parser and an `ask` function and returns a parsed value or
refuses. There is **no coercion**: no fence stripping, no first-`{`-to-last-`}` extraction, no field
defaulting, no partial acceptance. A retry re-asks with a fixed, harness-authored corrective
instruction chosen from a closed table, and the second ask receives **none** of the rejected output —
exactly the stateless-repair rule `responsesProtocol.ts` already enforces ("a rejected call is
untrusted: never echo its output, arguments, IDs, or prose into the next provider request") and the
shape of `agentRetryRegistry.ts`.

Closed refusal codes: `empty-output`, `oversize-output`, `unparsable-json`, `not-an-object`,
`grammar-refused`, `retry-exhausted`. At most one corrective attempt.

### 5. Cassettes for all three vendors

`providerCassette.ts` learns two more transports — `messages` (Anthropic `/v1/messages`) and
`openai-responses` (`/v1/responses`) — so the whole recorded-exchange mechanism works cross-vendor.
The credential sentinel list grows the Anthropic and OpenAI key shapes and their header names, so a
credential that reached a body is refused rather than scrubbed, matching the existing rule. The
record shape, digest domain, and version are untouched: existing cassettes stay valid byte-for-byte.

## Structural rules

- **No new authority.** Nothing in this lane mutates a document, publishes, stores, or grants a
  capability. The transport prepares and parses bytes; the dispatcher schedules; the structured-output
  helper refuses. ADR 0041's propose-only boundary is unchanged.
- **Node/loopback only.** No browser module imports the Anthropic transport, the responder factory, or
  the council dispatcher. `src/lib/automation/provider/` is already fenced out of the entry chunk, and
  `api.anthropic.com` joins the bundle gate's forbidden-artifact literals so that reachability from a
  production artifact fails the build instead of shipping quietly (ADR 0024's rule, applied to the new
  vendor).
- **No key in source or logs.** The key is read from an injected environment/option, sent only as the
  `x-api-key` header, and never interpolated into an error message. Failure messages carry status
  codes and closed classifications, never response bodies.
- **Refusal, never repair.** Every boundary in this lane fails closed.
- **Exact-shape readers.** No optional field is added to an existing parsed record; usage rides a
  callback precisely so no reader owes a new parity test.

## Non-goals (deliberately scoped out)

- **The hosted Supabase proxy** (`supabase/functions/**`) and the vendored hosted core. Adding
  Anthropic there needs a deno toolchain and an **ADR 0029 amendment** (the ADR names the proxied
  provider). Recorded as the lane's follow-up; `supabase/**` is untouched.
- **Agent Run.** `agentProviderTurn.ts` keeps its Gemini-only system instruction and turn shape.
- **Wiring the council to the Studio.** DT2 owns that; DT5 ships the transport and the dispatch shape.
- **Streaming**, prompt caching breakpoints, batches, fallbacks, and Managed Agents — none are needed
  for a bounded propose-only turn.
- **AI Treatment on Anthropic.** Out of scope; the canary stays two-vendor.

## Acceptance criteria

- A cassette-driven round trip for **each** of the three vendors: a recorded exchange replays through
  the real normalizer (the recording seam is the injected `fetcher`, never the responder) and yields
  the expected Responses-shaped result.
- Anthropic tool-use round trip: a `tool_use` block becomes a `function_call`, the harness's
  `function_call_output` becomes a `tool_result` addressed by the same id, and an orphan tool result
  is refused.
- `providerModelMismatch` rejects a Claude id under `gemini`/`openai` and a GPT/Gemini id under
  `anthropic`, in both directions, with no false positive on an unbranded hosted model name.
- Council dispatch: 2-of-3 partial success reports honestly; results stay in declaration order when
  completion order is reversed; a per-call timeout refuses only its own call; duplicate call ids throw.
- Structured output: a fenced JSON block is refused rather than unwrapped; a schema-invalid object is
  refused rather than defaulted; the corrective re-ask carries the fixed instruction and **no** part
  of the rejected output; exhausting the single retry refuses with `retry-exhausted`.
- Gates green: `npm run typecheck`, `npm run test`, `npm run docs:check`, `npm run build`,
  `npx vite-node scripts/check-bundle-budget.ts`.

## Follow-ups recorded

1. **ADR 0029 amendment + hosted proxy support for Anthropic** (`supabase/functions/agent-provider-turn/`
   and its vendored core). Needs deno, a regenerated vendor bundle, and the ADR edit before any code.
2. **Agent Run on a second vendor** — the Gemini-only system instruction in `agentProviderTurn.ts` and
   the Gemini replay-vault continuation contract both assume one vendor; that is its own lane.
3. **Live canary** for the Anthropic transport (the Gemini canaries have one; this lane ships only
   cassette-replay coverage, which proves parsing, not reachability).
