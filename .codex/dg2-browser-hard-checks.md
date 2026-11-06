# DG2 — Delivery-first hard checks in the browser product (2026-11-06)

**READ FIRST:** `AGENTS.md`, then `PLAN.md`. This change touches `src/lib/automation`, so also read
`docs/agents/automation-contracts.md` and `docs/agents/spec-authoring.md` (spec-then-falsify: every
claim below is a hypothesis; record falsifications as dated `> **DEVIATION (implementation, …)**`
blockquotes in this file). Checkout: your own git worktree, branched from `main` at `db40beebd`.
Branch name `dg2-browser-hard-checks`. One writer. Do not push. No paid API calls: every test uses fakes.

Copy this file into the worktree as `.codex/dg2-browser-hard-checks.md` and index it in
`.codex/README.md` under a new section `## DG — delivery-first hard checks` (one table row, same
format as the `## MKT — marketplace-ready batch` section at `.codex/README.md:761-765`).

> **DEVIATION (implementation, 2026-11-06): Checkout and index.** The owner supplied `astra/dg2` at `c1e365895`, overriding the older base/branch in this header. The spec was already committed and indexed in the MKT section; its existing row moves to the requested DG section. One root writer owns this checkout; specialists perform read-only audits and verification.

> **DEVIATION (implementation, 2026-11-06): Necessary client import.** The owned `client.ts` spread needs its factory import as well. Only that import and spread are added; the status ladder stays byte-identical. The port types use inline type imports inside the three owned method declarations.

> **DEVIATION (implementation, 2026-11-06): Invalid gate results.** `generalImageTaskController.ts`'s existing `checkedGate` accepts any boolean `pass`, including `{pass:true}` or contradictory failures. With `gateVetoesAccept` only, it now validates the exact three-key persisted result, bounded dense unique string arrays, and pass/failure consistency. Flag-off parsing remains unchanged.

> **DEVIATION (implementation, 2026-11-06): Intent changes during gate evaluation.** `advanceIntent` changes `intentRevision` without changing the run epoch. Each of the four ordinary review paths now repeats its stale-revision branch after the gate await when the veto flag is on; the variant callback rechecks `eligible()` as specified. This prevents an older critique being accepted under a direction submitted while the gate waited.

> **DEVIATION (implementation, 2026-11-06): Raster grids and SAM serialization.** RGBA SHA-256 does not encode dimensions, and `evaluateIdentityGate` only receives source dimensions and byte arrays. The cache refuses prepares reusing a digest with another grid and fails evaluate as `dimensions` for any grid mismatch, including equal-area grids. Different-key preparations serialize too, preserving the single-request SAM child contract for direct cache callers.

---

## 1. Why this exists (evidence)

- The deterministic identity gate exists only in worker code: `scripts/generalImageWorker/identityGate.ts`
  exports `evaluateIdentityGate(input, options)` (`:290`), thresholds `IDENTITY_GATE_THRESHOLDS`
  (`:46`, product hue ΔE p95 ≥ 5, person SSIM < 0.6 or ΔE p95 ≥ 15) and hard rules
  `IDENTITY_GATE_HARD_RULES` (`:49`, lettering is measured only). It is pure CPU and needs
  per-instance masks (`IdentityInstance`, `:55-62`: `kind` 'product' | 'person', `mask`, `role`
  'protected' | 'target'). Unmeasured checks never fail (`:300-339`).
- Only the research runner runs it. `Photo Editor Research/20261103-lean/runner-delivery.mjs:330`
  `createTaskDeliveryGate` loads pre-computed SAM 3.1 pool masks (`:281 poolMasksFor`,
  `:293 maskAlpha8` = red > 127) and wraps the gate (`:308 makeIdentityGate`; target ids are exempt).
  `run-task.mjs:185` passes it to the controller as `deliveryPolicy.gate`. The masks came from
  `eval/pool/sam-masks.mjs:20-21`: a frozen prompt set (products: `mailbox`, `mailboxes`,
  `mailbox units`, `locker`, `storage lockers`, `wall of lockers`, `wall-mounted mailboxes`,
  `computer monitor`; people: `person`) and admission rule score ≥ 0.8,
  5e-4 ≤ area fraction ≤ 0.6, IoU > 0.85 duplicates dropped keeping the smaller (area-sorted),
  mask bytes > 127 = inside (`sam-masks.mjs:60-77`).
- The product passes no gate. `src/ui/automation/agentRun/generalImage/GeneralImageTaskHost.tsx:70-76`
  calls `createGeneralImageTaskController(worker, actions.generalImage)` with no options, so
  `deliveryPolicy` is undefined. Best effort defaults on
  (`generalImageTaskController.ts:395`), and `gateOf` returns `GENERAL_IMAGE_DELIVERY_NO_GATE`
  (`:1696`). The result: a candidate that recoloured the product is delivered as best effort.
- Even with a gate, the controller's seam covers only best effort and relaxed accept.
  `deliveryPolicy` (`:162`) is read at `:395-397`. The gate is cached per pixels raster
  (`:1691-1707`), consulted by `bestEffortNow` (`:1725-1730`) and `relaxedAcceptable` (`:1789`),
  and awaited only for relaxed accept (`relaxedGateSettled`, `:1779-1784`, called at
  `:2558, :2650, :2721, :3030`). A critic **accept** (`settleCritique`, `:1849`; variant reviews
  `recordVariantReview`, `:1905-1915`, called at `:2144`) and a **minor-only** delivery
  (`generalImageMinorFindingDelivery`, called at `:971, :972, :1611, :1646, :1682, :1831, :1985, :2002`)
  are never gated. The runner closes that gap outside the controller (`runner-delivery.mjs:356
  resolveDelivery` vetoes a claimed accept that fails the gate). The browser has no equivalent.
- Verified at `db40beebd`: the only writers of `review: 'accepted'` in the controller are
  `settleCritique` (`:1849`) and `recordVariantReview` (`:1911`). Every other `'accepted'` match in
  the file (`:580, :923, :1634, :1663, :1681, :1721, :1999, :2180, :2290, :3081, :3237, :3244, :3297`)
  reads a review someone already wrote, or is a `terminalReason` string. The variant batch only
  selects a candidate whose review is `'accepted'` (`generalImageVariants.ts:161`), and incumbents
  (`currentIncumbent`, `:580`) require `'accepted'` too. So vetoing at the two writers, plus the
  minor filter, covers every controller delivery path.

## 2. Goal

In the browser product, a candidate that fails the identity gate (product hue drift or a changed
person) is **never delivered**, whatever the path: accepted, minor, best effort, or relaxed accept.
The gate is evaluated by the local worker, because the masks need SAM 3.1, a native Python child that
the editor must not load. The editor stays offline-first and gets no native dependency. Research
runner behaviour and offline replay of saved runs stay byte-identical.

## 3. Constraints (each one is easy to break without noticing)

1. **Fail closed.** A transport error, a non-2xx status, an invalid response, a timeout, or an abort
   makes the gate fail. Use the existing `generalImageDeliveryGateError`
   (`generalImageBestEffortDelivery.ts:30`). A gate result that is still pending when a delivery is
   decided counts as a fail (the existing `GATE_PENDING`, `:1692`).
2. **Unmeasured never fails.** This keeps the gate's own semantics: no admitted mask for a kind means
   that check is unmeasured. If segmentation finds nothing, the gate passes with `measured: []`,
   the same as the runner with no pool masks (`runner-delivery.mjs:300-306` doc). If the
   segmentation **runtime** is unavailable, that is different: the worker does not advertise the
   capability (`ready: false`) or refuses `prepare`, and a refused `prepare` is a fail (rule 1).
   Do **not** treat `sam31.status().state !== 'ready'` as unavailable: `Sam31Runner.status()`
   (`sam31Runner.ts` `snapshot`) reports `'unavailable'` until warmup finishes, while `segment()`
   initialises the child itself (`available()`). A status pre-check would fail-close every gate
   while the worker warms up, and the controller caches that fail per raster for the whole task.
3. **The browser cannot weaken the gate.** Thresholds, hard rules and the admission rule are worker
   constants. The wire carries no thresholds, rule switches or scores. The only inputs the browser
   supplies are the source, the candidate, an optional *target* alpha (which instances are the
   edit's intended subject), and an optional product prompt list. Prompts may only **add** product
   coverage; `person` is always segmented.
4. **`identityGate.ts`, `collateralGate.ts` and `generalImageBestEffortDelivery.ts` stay
   byte-identical.** The research runner and `delivery-replay.mjs` import them. Product wiring goes
   in new files and in the controller.
5. **Research runner and replay behaviour stay unchanged.** The runner passes `deliveryPolicy.gate`
   without the new veto flag (`run-task.mjs:185`). Every new controller behaviour is behind
   `deliveryPolicy.gateVetoesAccept === true`, which defaults to false. With the flag off, the
   existing suites `generalImageTaskController.bestEffortDelivery.test.ts` (including the
   "byte-identical" cases at `:151` and `:158`) and `generalImageTaskController.minorDelivery.test.ts`
   must pass unchanged. A second, optional `context` argument to the gate is allowed because the
   runner's gate ignores extra arguments.
6. **Do not touch the status features ladder.** `client.ts:127-171` and `service.ts:499-501` form
   an ordered, 13-rung negotiation. Capability advertisement for this feature goes through its own
   control route, `GET /v1/delivery-gate/status`. An older worker answers 404
   (`service.ts:516`); only an authenticated 404 with the exact `not-found` refusal maps to unsupported. Indeterminate probes refuse pairing with a retryable reason, and caller aborts propagate. Do not bump
   `GENERAL_IMAGE_PROTOCOL`. The only edits allowed in `service.ts:495-560` are: one new element
   in the `isControl` GET array (`:514`), two new elements in the `isOperation` array (`:515`), a
   new sibling `if (path === '/v1/delivery-gate/status') { … return; }` block placed **after** the
   closing `return; }` of the existing `/v1/status` / `/v1/sam/status` block (`:527-547`, do not
   edit inside it), and the early dispatch block of §4.2. **Merge note:** the parallel MKT2 lane
   (`mkt2-marketplace-editor-ui.md`) also adds elements to the same two array lines `:514` and
   `:515`. Add your elements at the **end** of each array, change nothing else on those lines, and
   do not reformat them, so the integration owner resolves the textual conflict by keeping both
   sets of elements.
7. **Strict parsing on both sides**, using the existing helpers
   (`readExactDataRecord`, `readDenseDataArray` from `@/lib/automation/core/exactData`,
   `parseGeneralImagePixels` at `protocol.ts:124`). Unknown keys are rejected. Requests are bounded
   under `GENERAL_IMAGE_MAX_WIRE_BYTES` (48 MiB, `protocol.ts:43`). One 4 MP RGBA raster is about
   22.4 MB as base64, so **prepare** carries the source only and **evaluate** carries the candidate
   plus at most one alpha8 target (about 5.6 MB). Never send source and candidate in one body.
8. **No `src/` import from `scripts/`.** Types and parsers live in `src/lib/automation/generalImage/`.
   The worker implementation lives in `scripts/generalImageWorker/` and may import from `src/`
   (as `collateralGate.ts:27-28` does).
9. **The gate never blocks the planner's region budget.** The delivery gate's segmentation calls
   `options.sam31.segment` directly. It must not go through `region()` (`service.ts:376`) and must
   not touch `grant.regionCalls` or the task region registry.
10. **Copy.** Any new user-visible summary string is sentence case and ends with a period (repo copy
    rules). No new UI elements, so `ui:census` must not change.
11. **Comment conventions (`npm run comments:check`, part of `verify`).** Code comments must not
    cite `file.ts:NNN` / `file.mjs:NNN` (rule 1: name the file and the symbol instead), must not
    contain `/tmp/` or `/private/tmp/` paths (rule 2), must not be a bare round tag such as
    `// DG2` (rule 4), and must state what is true now rather than narrate a fixed defect
    (rule 5). The `file:NNN` citations in this spec are for you, not for code comments.

## 4. Design (suggested; deviate with a recorded justification)

### 4.1 Wire contract — `general-image-delivery-gate-v1`

New file `src/lib/automation/generalImage/deliveryGateTypes.ts`:

```ts
export const GENERAL_IMAGE_DELIVERY_GATE_SCHEMA = 'general-image-delivery-gate-v1' as const;
/** The frozen 2026-11-05 X5 pool prompt set (the PROMPTS.products constant of the research repo's eval/pool/sam-masks.mjs); people are always segmented. */
export const GENERAL_IMAGE_DELIVERY_GATE_DEFAULT_PRODUCT_PROMPTS = Object.freeze(['mailbox', 'mailboxes', 'mailbox units', 'locker', 'storage lockers', 'wall of lockers', 'wall-mounted mailboxes', 'computer monitor'] as const);
export const GENERAL_IMAGE_DELIVERY_GATE_LIMITS = Object.freeze({ maxProductPrompts: 12, maxPromptCharacters: 120, maxInstances: 16, maxUnmeasuredCharacters: 200 });
export interface GeneralImageDeliveryGateStatus { readonly version: typeof GENERAL_IMAGE_DELIVERY_GATE_SCHEMA; readonly ready: boolean; readonly segmentation: 'sam3.1-multiplex' | null; readonly gateVersion: number }
export interface GeneralImageDeliveryGatePrepareRequest { readonly version: …; readonly taskId: string; readonly source: GeneralImagePixels; readonly productPrompts: readonly string[] }
export interface GeneralImageDeliveryGateInstance { readonly id: string /* ^(product|person)-\d{1,2}$ */; readonly kind: 'product' | 'person'; readonly areaFraction: number; readonly score: number }
export interface GeneralImageDeliveryGatePrepareResult { readonly version: …; readonly sourceSha256: string /* 64 hex */; readonly promptsSha256: string /* 64 hex */; readonly instances: readonly GeneralImageDeliveryGateInstance[] }
export interface GeneralImageDeliveryGateEvaluateRequest { readonly version: …; readonly taskId: string; readonly sourceSha256: string; readonly promptsSha256: string; readonly candidate: GeneralImagePixels; readonly targetAlpha8Base64: string | null }
export type GeneralImageDeliveryGateFailure = 'product-hue' | 'product-lettering' | 'person-identity' | 'dimensions';
export type GeneralImageDeliveryGateCheck = 'product-hue' | 'product-lettering' | 'person-identity';
export interface GeneralImageDeliveryGateEvaluateResult {
  readonly version: …; readonly gateVersion: number; readonly pass: boolean;
  readonly failures: readonly GeneralImageDeliveryGateFailure[]; readonly measured: readonly GeneralImageDeliveryGateCheck[];
  readonly unmeasured: Readonly<Partial<Record<GeneralImageDeliveryGateCheck, string>>>;
  readonly targetInstanceIds: readonly string[];
  readonly products: Readonly<{ dePixelP95: number; ssim: number; edgeF1: number | null }> | null;
  readonly people: Readonly<{ dePixelP95: number; ssim: number }> | null;
}
```

New file `src/lib/automation/generalImage/deliveryGateProtocol.ts` holds the strict parsers for all
five shapes: `parseGeneralImageDeliveryGateStatus`, `...PrepareRequest`, `...PrepareResult`,
`...EvaluateRequest` and `...EvaluateResult`. The rules:

- `taskId` must match `/^[a-zA-Z0-9_-]{1,80}$/` (as at `service.ts:863`).
- `productPrompts` is a dense array of 0..12 strings, each trimmed, 1..120 characters, unique.
- `targetAlpha8Base64` is `null` or base64 that decodes to exactly `candidate.width * candidate.height` bytes.
- `failures` and `measured` contain known values only, with no duplicates.
- `pass === (failures.length === 0)`.
- Numbers are finite.
- `instances` holds at most 16 entries with unique ids, `areaFraction` in (0, 1] and `score` in [0, 1].
- `collateral-strong` is **not** in the wire failure set. The worker passes no collateral regions,
  so the gate's own result never contains it. The parser rejects it.

`promptsSha256` is the SHA-256 of the UTF-8 JSON
`{"products":[…sorted unique prompts…],"people":["person"]}`. The worker computes it. The client
treats it as opaque.

### 4.2 Worker routes (`scripts/generalImageWorker/service.ts`)

- `GET /v1/delivery-gate/status` is a control route. Add it to the `isControl` GET list at `:514`
  with the `status` control counter, and answer before the readBody step, the same way
  `/v1/sam/status` is answered at `:527-546`. Reply with
  `{ version, ready, segmentation, gateVersion: IDENTITY_GATE_VERSION }`.
  `ready = typeof options.sam31?.segment === 'function'`. Status-time readiness does not await
  warmup.
- `POST /v1/delivery-gate/prepare` and `POST /v1/delivery-gate/evaluate` are operations. Add them
  to `isOperation` at `:515`.
  - Handle both in **one early block placed after the body is read (`:549-551`) and before the
    `taskId` block at `:862`**. Set `operation.taskId` from the parsed request so `/v1/cancel`
    aborts them. Mark gate operations for request-local cancellation: an unintentional
    disconnect or client timeout aborts only the request and releases its scheduler slot, without
    revoking the grant or retiring its intermediate resources. Explicit Stop retains task-wide
    cancellation and cleanup. Other routes retain their previous semantics.
  - Neither route requires a live task grant. The best-effort pick can run after a stop.
  - Acquire `scheduler.acquireNative(controller.signal)`, as `:1117` does for native work, and
    release it in the existing `finally` path.
  - The responses:
    - 400 `{code:'invalid-request'}` when parsing fails;
    - 409 `{code:'delivery-gate-unprepared'}` when evaluate names an uncached
      `(sourceSha256, promptsSha256)`;
    - 503 `{code:'delivery-gate-unavailable'}` when `options.sam31` is absent, when segmentation
      throws, or when a SAM response fails the identity check (constraint 2: no status pre-check);
    - otherwise 200 with the parsed result.
  - The block must stay small and call a new module. Do not grow `service.ts` logic inline.
  - Construct **one** `GeneralImageDeliveryGateCache` per service inside
    `createGeneralImageWorkerService`, only when `options.sam31` is present
    (`segmenter: options.sam31`).
  - Without a task grant the operation deadline stays the default 90 s (`requestDeadline`, `:462`).
    Check `beforeDeadline()` after `prepare`/`evaluate` and before `send`, as the other routes do.
    The X5 pool run measured 1.3–2.3 s for all nine prompts per image, so 90 s is ample.

New module `scripts/generalImageWorker/deliveryGate.ts`:

```ts
export interface DeliveryGateSegmenter { segment(request: Sam31Request, signal: AbortSignal): Promise<Sam31Response> }
export class GeneralImageDeliveryGateCache {
  constructor(options: { segmenter: DeliveryGateSegmenter; maxCacheBytes?: number /* default 128 MiB: mask bytes + the decoded source RGBA of every entry */ });
  prepare(request: GeneralImageDeliveryGatePrepareRequest, signal: AbortSignal): Promise<GeneralImageDeliveryGatePrepareResult>; // throws DeliveryGateUnavailableError
  evaluate(request: GeneralImageDeliveryGateEvaluateRequest): GeneralImageDeliveryGateEvaluateResult | 'unprepared';
}
export const DELIVERY_GATE_ADMISSION = Object.freeze({ minScore: 0.8, minArea: 5e-4, maxArea: 0.6, dedupeIou: 0.85, maxPerKind: { product: 12, person: 4 } });
```

`prepare`:

- Decode the source with `decodeGeneralImagePixels` and compute the RGBA sha256 (reuse the
  `sourceDigest` helper that `service.ts` already uses, or the same `createHash` pattern).
- Prompts = the request's `productPrompts` **union** the default set (constraint 3), plus
  `person`.
- For each prompt, **sequentially** (await one before starting the next; `Sam31Runner.segment`
  throws `sam31-unavailable` while another request is pending), call
  `segmenter.segment({ version: SAM31_VERSION, requestId: 'delivery-gate-<n>', source: { width, height, rgbaBase64, sha256 }, mode: 'text', text }, signal)`.
  Verify `sourceSha256`, width, height, `modelId` and `checkpointSha256`, as `service.ts:418` does.
  The `sha256` here is the RGBA digest (`sourceDigest`, `service.ts:190`); `Sam31Runner.segment`
  recomputes it from `rgbaBase64` and rejects a mismatch.
- Admit masks with `DELIVERY_GATE_ADMISSION`, in the same order and with the same rule as
  `sam-masks.mjs:60-77`, **separately per kind** (products pooled across all product prompts;
  people from `person`):
  - binarise at > 127;
  - apply the score and area filters;
  - sort by area ascending, then drop any mask with IoU > 0.85 against a kept mask of the same kind;
  - cap the count per kind.
- Ids are `product-0…` and `person-0…`.
- Cache the masks under the key `sourceSha256:promptsSha256`. Evict least recently used entries so
  the total cached bytes (masks plus decoded source RGBA) stay at or under `maxCacheBytes`; an entry
  larger than the budget on its own is still cached alone.
- Concurrent `prepare` calls for the same key share one promise. A prepare promise that rejects
  (abort, timeout, segmentation error) is **removed** from the cache, so a later prepare retries
  instead of replaying the failure.

`evaluate`:

- Look up the cache entry, or return `'unprepared'`.
- Decode the candidate. When `targetAlpha8Base64` is present, an instance is `role: 'target'` if at
  least 50% of its inside pixels have target alpha > 0. Otherwise every instance is `'protected'`.
- Call `evaluateIdentityGate({ source, candidate, width, height, instances })` with **no options**,
  so the module defaults apply, and map the result:
  - `failures` and `measured` unchanged (with no collateral regions passed they never contain
    `collateral-strong`);
  - `unmeasured` with each reason truncated to 200 characters, and the `collateral-strong` key
    **dropped**: `evaluateIdentityGate` always sets `unmeasured['collateral-strong'] = 'no collateral
    regions'` when no regions are passed, and the strict wire parser rejects that key;
  - `products` comes from `metrics.products` (`de_p95`, `ssim`) and `metrics.lettering.edge_f1`;
  - `people` comes from `metrics.people`.
- The worker keeps the decoded source RGBA in the cache entry, so evaluate does not re-decode it.

### 4.3 Client (`src/lib/automation/generalImage/`)

- New `deliveryGateClient.ts` exports
  `createGeneralImageDeliveryGateClient(request: (path, body, signal, timeoutMs?) => Promise<unknown>)`.
  Follow the `repairInputClient.ts:8` pattern. It returns:
  - `deliveryGateStatus(signal)`: GET `delivery-gate/status`, `request(path, null, signal)`. It
    returns the strictly parsed status, or `null` only for an authenticated legacy HTTP 404
    with exact `{code: "not-found"}`. Invalid shape/JSON, HTTP failures, transport failures and
    timeout throw a typed retryable capability error; caller aborts retain their original reason.
  - `prepareDeliveryGate(input, signal)`: parse the request first, then POST
    `delivery-gate/prepare` and return the result through the strict parser (throw on null). It
    checks that the returned `sourceSha256` and `promptsSha256` are 64-hex strings.
  - `evaluateDeliveryGate(input, signal)`: the same pattern for `delivery-gate/evaluate`.
- Spread these into `createGeneralImageWorkerClient` next to
  `...createGeneralImageRepairInputClient(request)` (`client.ts:125-126`).
- Extend `GeneralImageWorkerPort` (`types.ts:306-323`) with the three **optional** methods.
- `request` maps the 409 `delivery-gate-unprepared` to a generic `Error` whose message contains
  `(409 delivery-gate-unprepared)` (`client.ts:104-105`). The gate factory recognises that message.
  That evaluate retry remains unchanged. Status refusals instead carry typed HTTP status/code
  through `GeneralImageWorkerHttpError`; inconclusive probes use
  `GeneralImageDeliveryGateStatusError` and never parse a message for compatibility.

### 4.4 Gate factory (`src/automationRuntime/generalImage/generalImageWorkerDeliveryGate.ts`, new)

```ts
export interface GeneralImageDeliveryGateContext { readonly taskId: string; readonly intentEpoch: number; readonly source: GeneralImageAsset; readonly target: GeneralImageAsset | null; readonly signal: AbortSignal }
export const GENERAL_IMAGE_DELIVERY_GATE_TIMEOUT_MS = 60_000;
export function createGeneralImageWorkerDeliveryGate(worker: Pick<GeneralImageWorkerPort, 'prepareDeliveryGate' | 'evaluateDeliveryGate'>, options?: { productPrompts?: readonly string[]; timeoutMs?: number }): (candidate: GeneralImageCandidate, context?: GeneralImageDeliveryGateContext) => Promise<GeneralImageDeliveryGateResult>;
```

- With no `context`, or with the worker methods missing, the gate rejects. The controller then
  records a fail.
- `prepare` results are cached per `context.source` object (a `WeakMap`, holding the promise).
- Evaluate runs with `AbortSignal.any([context.signal, AbortSignal.timeout(timeoutMs)])`. On the
  `delivery-gate-unprepared` error, drop the cache entry, prepare again, and retry evaluate once.
- `target` (an RGBA mask asset, alpha > 0 = editable) becomes `targetAlpha8Base64` by taking its
  alpha channel and encoding it in base64. `@/lib/automation/generalImage/pixels` has the encoder
  `bytesToBase64` (`pixels.ts:16`) but does **not** export it: add the `export` keyword to that one
  function (owned, §5) and use it; do not copy it. The parser and the worker decode the alpha with
  the already exported `decodeGeneralImageBytes(value, width * height)` (`pixels.ts:26`).
  A target whose width or height differs from the candidate's sends `null` (all instances
  protected — the safe direction).
- Prepare also runs under `AbortSignal.any([context.signal, AbortSignal.timeout(timeoutMs)])`. A
  prepare promise that rejects is removed from the `WeakMap`, so the next candidate retries.
- Return **exactly** `Object.freeze({ pass, failures: Object.freeze([...]), measured: Object.freeze([...]) })`,
  with no extra keys (`types.ts:108`). The delivery record stores it, and the persisted snapshot
  shape must not change.

### 4.5 Controller (`src/automationRuntime/generalImage/generalImageTaskController.ts`)

1. **Option type (`:162`).** Widen it to
   `deliveryPolicy?: Readonly<{ bestEffort?; relaxedAccept?; gateVetoesAccept?: boolean; gate?: (candidate, context?: GeneralImageDeliveryGateContext) => Result | Promise<Result> }>`,
   and document `gateVetoesAccept` in the doc comment at `:156-161`. Read
   `const gateVetoesAccept = options.deliveryPolicy?.gateVetoesAccept === true && deliveryGate !== undefined;`
   next to `:395-397`.
2. **Gate context.** In `gateOf` (`:1695`), call `deliveryGate(candidate, context)`. Build the
   context from:
   - `view.taskId` and `view.intentRevision`;
   - `sourceAsset(input.assets)`;
   - `target = candidateEffectiveMask(candidate, maskAsset(input.assets))` (`:502-505`). This is the
     candidate's target region ∩ user selection, the user selection alone, or null;
   - a controller-lifetime `AbortSignal` that aborts **only** on dispose: create one new
     `const gateAbort = new AbortController()` and call `gateAbort.abort()` inside `dispose()`
     (`:3355`). Do **not** reuse the per-run `abort` (`:422`) or `transition.abort`: those abort on
     every stop or continue, and because `gateResults` caches a result per raster for the life of
     the controller, an aborted evaluate would become a permanent fail for that raster and remove
     it from the best-effort pick after a stop.

   When `input` or `view.taskId` is null, return `generalImageDeliveryGateError('no task')`.
   Caching per raster stays as it is.
3. **Await before every review settles (flag on).** Rename `relaxedGateSettled` to
   `deliveryGateSettled` and change its guard to
   `if (!deliveryGate || candidate.hardChecks !== 'passed' || !(relaxedAcceptOn || gateVetoesAccept)) return true;`.
   At the four call sites (`:2558, :2650, :2721, :3030`), change `relaxedAcceptOn && !(await …)`
   to `(relaxedAcceptOn || gateVetoesAccept) && !(await deliveryGateSettled(...))`. With the flag
   off and relaxed accept off, behaviour is byte-identical.
4. **Accept veto in `settleCritique` (`:1809`).** As the **first statement** of `settleCritique`
   (before the `if (verdict.verdict === 'accept') { retireDiagnostics(); … }` line at `:1810`, the
   candidate rebuild, and the tell-ledger record at `:1813`), when
   `gateVetoesAccept && verdict.verdict === 'accept'` and `settledGate(candidate).pass !== true`
   (a fail or a pending result; the gate cache is keyed by `candidate.pixels`, which the rebuild
   keeps), replace `verdict` with
   `{ ...verdict, verdict: 'revise', summary: GENERAL_IMAGE_DELIVERY_GATE_VETO_COPY, issues: [...verdict.issues, \`Host identity check: ${failures.join(', ')}.\`], metRequirementIds: [] }`.
   Keep `unmetRequirementIds` through the spread (the field is optional in the critique type at
   `types.ts:299`; do not add an explicit `undefined` key). The rest of `settleCritique` then follows the ordinary
   revise path: repair routing, `modelRejectedCandidates`, the `methods.review(..., accepted=false, ...)`
   accounting, the relaxed-accept check (which reads the same failing gate and so does not fire), and
   the brief text that tells the planner what drifted. The existing `journal('review', verdict.summary, …)`
   at `:1814` then records the veto copy; do **not** add a second journal entry. Export the copy
   from the new factory module:
   `GENERAL_IMAGE_DELIVERY_GATE_VETO_COPY = 'The host identity check found the product or a person changed from the original, so this result was not accepted.'`
5. **Accept veto for variant reviews (`recordVariantReview`, `:1905`).** In the `review` callback at
   `:2141-2145`, when the flag is on, `await deliveryGateSettled(runEpoch, candidate)` after the
   critic call and **re-check `eligible()` after that await** (return `false` if either fails),
   then call `recordVariantReview`. Inside it, apply the same downgrade to `'revise'` (verdict
   summary = the veto copy, `review: 'revise'`, `metRequirementIds: []`, and add the candidate to
   `modelRejectedCandidates`).
6. **Minor delivery filter.** Add
   `const minorDelivery = () => generalImageMinorFindingDelivery(gateVetoesAccept ? view.candidates.filter(candidate => candidate.hardChecks !== 'passed' || !candidate.qualityEvidence || settledGate(candidate).pass) : view.candidates, view.intentRevision);`
   and replace all eight call sites listed in §1. The predicate keeps candidates that
   `generalImageMinorFindingDelivery` (`generalImageDeadlineReserve.ts:50-54`) skips anyway, so the
   gate is never started on a candidate the minor rule cannot pick. With the flag off this is the
   identical call.
7. **Last-line invariant (flag on).** In `deliveryOf` (`:1715`), record the real settled gate
   (`settledGate(candidate)`) instead of `GENERAL_IMAGE_DELIVERY_NO_GATE` when `pick` is absent. If
   that gate does not pass and the basis is `'accepted'` or `'minor'`, this is a bug: steps 4-6 make
   it unreachable. Do not throw. Let the invariant test (§6.3) catch it.
8. **Best effort and relaxed accept** already use the gate. No change is needed beyond the context
   argument.

### 4.6 Product wiring (`GeneralImageTaskHost.tsx:70-76`)

```tsx
const worker = createGeneralImageWorkerClient(pairingAddress);
const status = await worker.status(signal);
const gateStatus = await worker.deliveryGateStatus?.(signal);
signal.throwIfAborted();
if (gateStatus === undefined) throw new GeneralImageDeliveryGateStatusError('invalid-response');
const deliveryPolicy = gateStatus?.ready === true ? { gate: createGeneralImageWorkerDeliveryGate(worker), gateVetoesAccept: true } : null;
return { controller: createGeneralImageTaskController(worker, actions.generalImage, deliveryPolicy ? { deliveryPolicy } : {}), status };
```

The planner ruling supersedes the original catch-all fallback: an indeterminate probe refuses
pairing before controller construction, with a visible identity-check retry reason. Retrying pairing
performs a fresh capability check. Only a positively identified legacy worker or strictly valid
`ready: false` status keeps previous ungated compatibility; valid `ready: true` installs the gate.
Aborts remain aborts. Besides the `pairWorker` body you may add the one
`import { createGeneralImageWorkerDeliveryGate } from '@/automationRuntime/generalImage/generalImageWorkerDeliveryGate';`
line next to the existing controller import (`GeneralImageTaskHost.tsx:8`).

### 4.7 Docs

- Append a section `## Delivery identity gate (DG2)` to `docs/adr/0093-general-image-task-loop.md`,
  next to the REPAIR status paragraph at `:452-459`. Cover:
  - the three routes, the status shape and that an old worker answers 404;
  - fail-closed versus unmeasured;
  - that the wire carries no thresholds;
  - the `gateVetoesAccept` flag;
  - that product hosts set it and the runner does not.
- Add one row to the table in `docs/agents/general-image-tool-discovery.md:8-14`, stating that the
  delivery gate is **host-only**: it is never offered to the model as an action.
- Run `npm run automation:check`. Touch `docs/CAPABILITY_MATRIX.md` or `docs/GLOSSARY.md` only if
  that check or `docs:check` demands it.

## 5. File ownership

**Owned (create or edit):**

- `src/lib/automation/generalImage/deliveryGateTypes.ts` (new)
- `src/lib/automation/generalImage/deliveryGateProtocol.ts` (new) and `deliveryGateProtocol.test.ts` (new)
- `src/lib/automation/generalImage/deliveryGateClient.ts` (new) and `deliveryGateClient.test.ts` (new)
- `src/lib/automation/generalImage/client.ts`: the spread line only
- `src/lib/automation/generalImage/types.ts`: the three optional port methods only (the CX1 lane
  edits `types.ts:142-143`; stay inside `GeneralImageWorkerPort`)
- `src/lib/automation/generalImage/pixels.ts`: the `export` keyword on `bytesToBase64` only
- `src/automationRuntime/generalImage/generalImageWorkerDeliveryGate.ts` (new) and its `.test.ts` (new)
- `src/automationRuntime/generalImage/generalImageTaskController.ts`: only the §4.5 edits
- `src/automationRuntime/generalImage/generalImageTaskController.deliveryGateVeto.test.ts` (new)
- `src/ui/automation/agentRun/generalImage/GeneralImageTaskHost.tsx`: the `pairWorker` body and
  one import line only
- `scripts/generalImageWorker/deliveryGate.ts` (new) and `deliveryGate.test.ts` (new)
- `scripts/generalImageWorker/service.ts`: exactly the edits listed in constraint 6 (array
  elements at the end of `:514`/`:515`, the sibling status block, the early dispatch block) plus
  one import line and the one cache construction. MKT2 edits the same file and the same two array
  lines; see the merge note in constraint 6.
- `scripts/generalImageWorker/service.deliveryGate.process.test.ts` (new)
- `docs/adr/0093-general-image-task-loop.md`, `docs/agents/general-image-tool-discovery.md`,
  `.codex/dg2-browser-hard-checks.md`, `.codex/README.md` (append the new `## DG` section at the
  end of the file; the MKT1b lane adds a row to the MKT table just above, so the integration owner
  expects an adjacent-hunk conflict and keeps both)

**Do NOT touch:**

- `identityGate.ts`, `collateralGate.ts`, `generalImageBestEffortDelivery.ts` and
  `generalImageDeadlineReserve.ts` (byte-identical)
- the status ladder in `client.ts` `status()`, `featureOrder` and the existing
  `/v1/status` / `/v1/sam/status` block in `service.ts:499-547`, beyond the constraint 6 edits
- `scripts/generalImageWorker/sam31Runner.ts`, `scripts/marketplaceBatch/**`,
  `scripts/general-image-worker.ts` (MKT1b and MKT2 own these)
- `GENERAL_IMAGE_PROTOCOL`
- the collection, cohort and methods controllers
- `PLAN.md`, `CHANGELOG`
- `package.json` and the lockfile (no new dependencies)
- any other UI component
- anything under `/Users/josenunez/Projects/Photo Editor Research/` (read-only; replay output goes
  to a temp dir)
- existing tests, except to add new ones

Do not delete any `eslint-disable` comment.

## 6. Tests (focused; all fakes, $0)

### 6.1 Protocol (`deliveryGateProtocol.test.ts`)

- Each parser accepts a valid shape.
- Each parser rejects:
  - unknown keys;
  - a wrong version;
  - a bad taskId;
  - more than 12 prompts, an empty prompt or a duplicate prompt;
  - a target alpha of the wrong length;
  - `pass` inconsistent with `failures`;
  - an unknown failure, and `collateral-strong` specifically;
  - more than 16 instances or duplicate ids;
  - non-finite metrics.

### 6.2 Worker

`deliveryGate.test.ts` uses a fake segmenter that returns fixed alpha8 masks on a small frame (for
example 64×64). The fake echoes `request.source.sha256`, width and height and returns
`SAM31_MODEL_ID` / `SAM31_CHECKPOINT_SHA256` (`@/lib/segmentation/sam31Protocol`), or the identity
check rejects it. Make product masks large enough to survive erosion (radius 2 at 64×64, for example a
24×24 square). Cover:

- (a) Admission: the score, minimum area, maximum area and IoU dedupe drop the expected masks, and
  the smaller of two duplicates is kept.
- (b) A candidate that shifts hue **inside** a product mask (ΔE p95 ≥ 5) fails with `product-hue`.
- (c) The same shift **outside** every mask passes.
- (d) A target alpha covering the product makes it `target`, the same drift passes, and
  `targetInstanceIds` lists it.
- (e) No admitted masks gives pass with `measured: []`.
- (f) Evaluate before prepare returns `'unprepared'`.
- (g) LRU eviction under a small `maxCacheBytes`.
- (h) Request prompts are unioned with the defaults and `person` is always requested. Assert the
  fake's received texts.
- (i) Concurrent prepare of the same key calls the segmenter once per prompt, and never has two
  `segment` calls in flight at once (assert with an in-flight counter in the fake).
- (j) A prepare whose segmenter rejects is not cached: the next prepare calls the segmenter again.
- (k) The evaluate result never carries a `collateral-strong` key in `unmeasured`, and it parses
  with `parseGeneralImageDeliveryGateEvaluateResult`.

`service.deliveryGate.process.test.ts` follows the process-test pattern of
`service.process.test.ts:46-53` (`freePort`, `createGeneralImageWorkerService({ backend, runner, sam2, port, origin, token, …, sam31 })`,
`service.listen()`), with a fake `sam31` runner (`Sam31WorkerRunner`, `service.ts:100`). Give the
fake no `warmup` method so `NativeReadiness` does not touch it. Cover:

- status returns `ready: true` with `sam31` present and `ready: false` without it;
- the prepare → evaluate round trip over HTTP with bearer auth;
- 409 `delivery-gate-unprepared`;
- 503 when the fake `segment` throws (and when `sam31` is absent);
- prepare succeeds even when the fake `status()` reports `state: 'unavailable'` (constraint 2);
- 400 on an invalid body;
- that a gate request consumes no task region budget: a following `/v1/region` call in the same
  task still succeeds, if that is cheap to set up. Otherwise assert that the registry is untouched
  and record the choice.

### 6.3 Controller (`generalImageTaskController.deliveryGateVeto.test.ts`)

Reuse the harness shape of `generalImageTaskController.bestEffortDelivery.test.ts:30-56`, with a
2×1 source and a scripted critic. The gate is a stub keyed by candidate pixel colour that records
its `context` argument. Use `deliveryPolicy: { gate, gateVetoesAccept: true }`. Cover:

1. The critic **accepts** candidate 1, which fails the gate. The task does not deliver candidate 1.
   Its review is `revise`, the journal contains the veto copy, and planning continues. Candidate 2
   passes and is accepted and delivered with `delivery.gate.pass === true`.
2. The critic accepts a drifted candidate and the budget then stops the task. The delivery is
   `null`, or best effort on a passing candidate, never the drifted one.
3. Minor path: a minor-only revise candidate that fails the gate is not delivered as `minor`.
4. Best-effort path: a failing candidate is excluded (this already holds; assert it with the flag
   on).
5. A gate that rejects, never settles before the delivery decision (a promise you resolve only
   after the stop), or returns an invalid shape fails the candidate. The real timeout lives in the
   factory and is tested there.
6. Async gate: the accept waits for the gate (assert ordering) and a pending result is never
   treated as a pass.
7. Context: the gate receives `taskId`, the source asset, and `target === null` without a mask.
   With a user mask asset (the harness's `mask: true`), `target` is non-null and has the mask's
   width and height. `context.signal` is not aborted after a stop, and is aborted after `dispose()`.
8. **Invariant property:** subscribe to snapshots across tests 1-6 and assert that for every
   snapshot with `delivery !== null`, the stub returned pass for that candidate's pixels.
9. Flag off: the same script as test 1 with `gateVetoesAccept` unset delivers candidate 1 as
   accepted (today's runner semantics are preserved).
10. A variant batch (if the harness can drive `recordVariantReview` cheaply): a drifted accepted
    variant is recorded as `revise`. If the harness cannot drive it cheaply, record that and cover
    the downgrade helper directly.

`generalImageWorkerDeliveryGate.test.ts` covers:

- prepare caching per source, and a rejected prepare is retried by the next call;
- an `unprepared` error causes one re-prepare and a retry, and a second `unprepared` fails;
- the timeout fails the gate. Use real timers with `timeoutMs: 20` and a worker stub that settles
  only when its signal aborts: Vitest fake timers do not drive `AbortSignal.timeout`;
- the output has exactly three keys and is frozen;
- the target alpha is extracted from the mask alpha channel.

### 6.4 Mutation receipts (required)

These audit the new guards. Apply each mutation, show that the named test fails, then restore the
file byte-identically and show `git diff --stat` is clean for it:

- (M1) Make step 4.5.4 a no-op. Controller test 1 or test 8 must fail.
- (M2) In `deliveryGate.ts`, drop product instances before `evaluateIdentityGate`. Worker test (b)
  must fail.
- (M3) Make the factory return `pass: true` on a transport error. Factory or controller test 5 must
  fail.

## 7. Acceptance (run in the worktree; record outputs)

**Baselines.** Before editing, capture the failure lists so "no new failures" is checkable. The
known counts are worker folder 14 failures, controller+lib 68, typecheck 37 app / 43 scripts, and
`docs:check` red on `service.ts: missing literal // SECTION MAP` (pre-existing, from
`scripts/check-section-maps.ts`). Capture:

```bash
npx vitest run scripts/generalImageWorker 2>&1 | tee /tmp/dg2-base-worker.txt | tail -5
npx vitest run src/automationRuntime/generalImage src/lib/automation/generalImage 2>&1 | tee /tmp/dg2-base-ctl.txt | tail -5
npm run -s typecheck 2>&1 | grep -c 'error TS'          # expect 37
npm run -s typecheck:scripts 2>&1 | grep -c 'error TS'  # expect 43
npm run -s docs:check 2>&1 | grep -v '^    at ' | head  # expect only the service.ts SECTION MAP error
npm run -s comments:check 2>&1 | tee /tmp/dg2-base-comments.txt | tail -3  # expect red, 4 violations: geminiProviderRouting.ts, geminiVariantRanker.ts, modelContract.ts, pixels.ts (rule 3, pre-existing)
```

**After.** Every check must hold:

1. The new suites are green:
   `npx vitest run src/lib/automation/generalImage/deliveryGate* src/automationRuntime/generalImage/generalImageWorkerDeliveryGate.test.ts src/automationRuntime/generalImage/generalImageTaskController.deliveryGateVeto.test.ts scripts/generalImageWorker/deliveryGate.test.ts scripts/generalImageWorker/service.deliveryGate.process.test.ts`.
2. The unchanged suites are green and unchanged:
   `npx vitest run src/automationRuntime/generalImage/generalImageTaskController.bestEffortDelivery.test.ts src/automationRuntime/generalImage/generalImageTaskController.minorDelivery.test.ts src/automationRuntime/generalImage/generalImageBestEffortDelivery.test.ts scripts/generalImageWorker/identityGate.test.ts`.
3. The worker folder and the controller+lib folders show the **same failure set** as the baseline:
   14 and 68 failures. Diff the failing test names, not only the counts.
4. `typecheck` stays at ≤ 37 errors and `typecheck:scripts` at ≤ 43. No error may be in an owned
   file. Diff the error lines.
5. `npx eslint <every owned file>` is clean. `npm run -s comments:check` shows exactly the four
   baseline violations and none in a file you created or a line you wrote (do not fix the
   pre-existing `pixels.ts` one; it is not yours).
6. `npm run -s docs:check` shows the same single pre-existing error and nothing new.
   `npm run automation:check` passes, or fails identically to the baseline (record which).
7. `git diff main --stat -- scripts/generalImageWorker/identityGate.ts scripts/generalImageWorker/collateralGate.ts src/automationRuntime/generalImage/generalImageBestEffortDelivery.ts src/automationRuntime/generalImage/generalImageDeadlineReserve.ts`
   is empty.
8. **Replay unchanged ($0, local).** The runner imports the repo modules by path. Run the replay
   with `--repo` pointing first at the main checkout, then at the worktree, and compare:

   ```bash
   cd "/Users/josenunez/Projects/Photo Editor Research/20261103-lean"
   node delivery-replay.mjs runs/pool-dev12-delivery-001 --repo "/Users/josenunez/Projects/Photo Editor" --out /tmp/dg2-replay-main
   node delivery-replay.mjs runs/pool-dev12-delivery-001 --repo "<worktree>" --out /tmp/dg2-replay-dg2
   diff <(jq -S 'del(..|.generatedAt?, .elapsedMs?)' /tmp/dg2-replay-main/*.json) <(jq -S 'del(..|.generatedAt?, .elapsedMs?)' /tmp/dg2-replay-dg2/*.json)
   ```

   The expected result is no diff, apart from timing or path fields. Name any field you excluded.
   If the replay fails on main as well, record that and skip this check rather than fixing it.
9. Do not run `npm run gate`. The integration owner runs it on the combined tree.

## 8. Stop conditions (stop, write the report, do not improvise)

- Making the worker gate work would need a change to `identityGate.ts` or its thresholds.
- More than two **writers** of `review: 'accepted'` or delivery paths exist beyond those enumerated
  in §1 or §4.5. Check with `grep -n "'accepted'" src/automationRuntime/generalImage/generalImageTaskController.ts`
  and the `deliveryOf(` sites, and compare against the reader list in §1 (the reader matches are
  expected and are not new paths). Cover up to two extra writers yourself and record them; stop if
  there are more.
- An existing controller test changes outcome with `gateVetoesAccept` off, or the replay diff is
  non-empty.
- The feature appears to need the status ladder, a `GENERAL_IMAGE_PROTOCOL` bump, a new
  dependency, a native module in `src/`, or any paid or network call.
- The accept downgrade breaks a worker-side accept binding (a 409 from `/v1/turn` for working or
  repair input in the existing process tests). Report it with the failing test; do not weaken the
  worker.
- A 4 MP evaluate takes more than 10 s on this Mac in a quick local timing. This does not block the
  report, but record the number. Moving the gate into a `worker_threads` worker is a follow-up, not
  part of this lane.

## 9. Known limits (state them in the report; do not fix them here)

- Products are found by the frozen mailbox-domain prompt set plus host-supplied prompts. A product
  that no prompt detects is unmeasured and passes.
- A whole-frame generative recolour of the product, with no target region and no selection, is
  vetoed (the runner's `case.hardCheck.targets` has no product equivalent yet). Such a task ends
  without delivery instead of delivering drift. This is the intended delivery-first trade.
- A positively identified legacy worker (authenticated exact 404 refusal) or a strictly valid
  `ready:false` worker runs ungated for compatibility. Indeterminate status refuses pairing.
- `collateral-strong` is not evaluated in product. The worker passes no collateral regions.
- The controller caches a gate result per raster for the life of the controller (`gateResults`).
  A transient worker failure (busy past retries, worker restart, timeout) therefore fails that
  raster for the rest of the task. This is fail-closed by design.
- `/v1/cancel` for the task (a user Stop) aborts in-flight gate requests, because their
  `operation.taskId` is set; those rasters then fail closed. Rasters gated before the Stop keep
  their result.
- A human publish of a candidate the user selected is a user action, not a delivery, and is not
  gated.

## 10. Report (final message of the lane)

The report must include:

- the commits (hashes and subjects);
- the files changed;
- the baseline-vs-after failure sets for the worker, the controller+lib folders, typecheck and
  `docs:check`;
- the M1-M3 mutation receipts (the failing test name and output line, then the restore check);
- the replay diff result;
- the 4 MP evaluate timing;
- every DEVIATION recorded in the spec;
- the §9 limits confirmed or corrected.


> **DEVIATION (implementation, 2026-11-06): Existing diagnostics inside owned files.** Exact baseline `c1e365895` lint already reports `service.ts`'s unused catch binding and the controller's unused `remainingPlannerCalls` and `let active` prefer-const error. Baseline app typecheck already reports the controller's `Pick<GeneralImageCandidate, "id" | "pixels">` mismatch; baseline scripts typecheck already reports service implicit-any and narrowing errors. Therefore the literal “no error in an owned file” and “every owned file clean” acceptance clauses cannot hold without editing outside the assigned sections. Preserve those baseline diagnostics and require no new diagnostics, comparing their normalized locations as well as counts. The three lint violations were reproduced with exact baseline contents through ESLint stdin.


## Implementation receipts — 2026-11-06

Implementation commits:

- `70899eef3` — `feat(dg2): add paired worker identity gate contract and cache`.
- `039a03a17` — `feat(dg2): veto identity drift across browser delivery paths`.

The new six suites passed **78/78** tests. The four unchanged delivery/identity
suites passed **53/53** tests. A combined run after all mutation restorations passed
**131/131**, 10/10 files (`/tmp/dg2-restored-focused.txt`). No existing test file
was edited. `verify:quick` stops at the same **37** pre-existing application
TypeScript errors; its lint/test stages do not execute, so their focused checks
are reported separately. All new TypeScript files pass ESLint.

The process suite uses bearer-authenticated loopback HTTP with a fake SAM runner.
After a nine-prompt gate prepare on a live task, all eight region calls succeed
and the ninth is refused. Cancellation aborts a pending prepare and a subsequent
prepare succeeds. No region-budget fallback or static-only substitute was needed.
The variant test exercises the real controller batch path, including working
proofs, independent reviews, selection, finish and delivery; no private helper
was exposed. The generic existing `(409 delivery-gate-unprepared)` transport
error is recognized for one reprepare/retry; no new transport error class is used.

### Acceptance against the captured baseline

| Check | Before | After | Comparison |
| --- | --- | --- | --- |
| Worker folder | 1,457 passed / 14 failed | 1,483 passed / 14 failed | Exact failed file/test-name set unchanged; 0 added, 0 removed |
| Controller and library folders | 1,332 passed / 68 failed | 1,384 passed / 68 failed | Exact failed file/test-name set unchanged; 0 added, 0 removed |
| App typecheck | 37 errors | 37 errors | Same diagnostics after location normalization and union-member display ordering |
| Scripts typecheck | 43 errors | 43 errors | Same diagnostics after location normalization and union-member display ordering |
| Changed TypeScript ESLint | 3 existing errors | 3 existing errors | Same service unused catch binding and controller unused/prefer-const findings; no new findings across 17 files |
| docs:check | 1 error | 1 error | Same service.ts missing literal SECTION MAP |
| comments:check | 4 violations | 4 violations | Same rule-3 findings in geminiProviderRouting.ts, geminiVariantRanker.ts, modelContract.ts and pixels.ts |
| automation:check | Pass | Pass | Manifest contract valid |

The after folder runs cover 107 worker files (99 passed, 8 failed) and 156
controller/library files (130 passed, 26 failed). JSON comparisons use sorted
`[relative file path, full test name]` pairs. SHA-256 of their compact JSON is
identical before/after: worker
`fe0413053b6ea2445205d7bb3aff188734073c12749ad17e4f1a66490aa82fdf`;
controller/library
`c46a25dd7b0897a9ef2abc242ee9a6e1979fc8d36e357f0c8dc80904c24cf8d1`.
The baseline and after JSON/text reports are `/tmp/dg2-{base,after}-{worker,ctl}.{json,txt}`.
Other after logs are `/tmp/dg2-after-{typecheck,typecheck-scripts,eslint,docs,comments,automation}.txt`.

TypeScript moves existing source locations as lines are inserted. Beyond those
location changes, three app diagnostic messages and one scripts message differ
only in union-member display order. The baseline controller TS2345 is now at
line 1144 instead of 1140; existing service TS7006/narrowing diagnostics likewise
move. The flag-off runner-semantics test passes in the full controller run.

Both required replay commands exited 0. Excluding `generatedAt`, `elapsedMs`,
`repo` and `repoHead` produces an empty JSON diff. The last two fields identify
the different checkout path and commit; no result field is excluded. Both
reports contain **0/12 deliveries and 12 tasks with no candidates**, so this
fixture does not supply candidate-bearing delivery proof. Reports are
`/tmp/dg2-replay-main/replay-pool-dev12-delivery-001.json` and
`/tmp/dg2-replay-dg2/replay-pool-dev12-delivery-001.json`.

The diff against main for all four frozen modules is empty: `identityGate.ts`,
`collateralGate.ts`, `generalImageBestEffortDelivery.ts` and
`generalImageDeadlineReserve.ts`. The independent read-only reviewer reported
no unresolved material correctness issue. `npm run gate` was not run, as
required; the integrator owns the combined-tree gate.

### Guard mutations

Each mutation ran independently, exited **1**, and was restored in `finally`
from its exact pre-mutation bytes. SHA-256 before and after matched, and
`git diff --stat -- <file>` against the staged intended source was empty after
every restoration. The final combined focused run was green. Raw output is in
`/tmp/dg2-mutation-M1.txt` through `M12.txt`; structured receipts are in
`/tmp/dg2-mutation-receipts.json`.

| Mutation | Deliberate break | Failing test | First failure line |
| --- | --- | --- | --- |
| M1 | Disable ordinary accept veto | vetoes a drifted accept before accounting and delivers the next passing candidate | `AssertionError: expected { id: 'candidate-1', …(12) } to match object { review: 'revise', …(2) }` |
| M2 | Drop product instances before the identity core | fails product hue drift inside the mask and passes a change outside every mask | `AssertionError: expected { …(9) } to match object { pass: false, …(2) }` |
| M3 | Return pass on transport error | fails closed on transport errors and invalid responses | `AssertionError: expected { pass: true, failures: [], …(1) } to match object { pass: false, …(1) }` |
| M4 | Bypass strict injected-result validation | fails closed for a invalid gate | `AssertionError: expected { candidateId: 'candidate-1', …(5) } to be null` |
| M5 | Remove post-await intent recheck | does not accept an old-direction review when steering occurs during the gate wait | `AssertionError: expected 'accepted' not to be 'accepted' // Object.is equality` |
| M6 | Bypass minor gate filter | filters failing minor-only candidates and still delivers a passing minor candidate | `AssertionError: expected { candidateId: 'candidate-2', …(5) } to be null` |
| M7 | Disable variant accept veto | vetoes a drifted accepted variant and delivers the passing variant | `AssertionError: expected { id: 'candidate-1', …(12) } to match object { review: 'revise', …(2) }` |
| M8 | Admit an unknown prepare key | prepare accepts a valid shape and rejects unknown keys, versions, accessors and missing fields | `AssertionError: expected { …(4) } to be null` |
| M9 | Ignore SAM source digest mismatch | refuses a SAM sourceSha256 identity mismatch | `AssertionError: promise resolved "{ …(4) }" instead of rejecting` |
| M10 | Drop mandatory product prompts | unions defaults with extras, always requests person and binds the sorted prompt digest | `AssertionError: expected [ 'hat', 'mailbox', 'person' ] to deeply equal [ 'computer monitor', 'hat', …(8) ]` |
| M11 | Exempt an instance on any target overlap | marks a half-covered instance as target, with alpha greater than zero, and protects below half | `AssertionError: expected { …(9) } to match object { pass: false, targetInstanceIds: [] }` |
| M12 | Accept equal-area grid substitution | refuses equal-area grid substitution in prepare and evaluate | `AssertionError: expected { …(9) } to match object { pass: false, …(1) }` |

Restoration SHA-256 values (same before/after):

- Controller, M1/M4–M7: `73d5b3c843641ec8cbe97ec4dba68995b03eb9fb9c49c54e3bd9ca05faa067e1`.
- Worker cache, M2/M9–M12: `fb71ca3f77961cf4ce220e55a3d64f83df3930a9e3cb6d539a7ba4fd82f208ee`.
- Factory, M3: `9fead31ed9b2424146cc092c8804aac92a3456160b52ac92c20c6a342815feb5`.
- Wire parser, M8: `b3e587cce30207f963c7294839a0ec1d8d922567d723a9238ef19912648ab1ff`.

### 4 MP timing and qualification boundary

A local fake-segmenter run of `GeneralImageDeliveryGateCache.evaluate` on a
2048 × 2048 source/candidate with an 800 × 800 product/person mask took
**3,886.4 ms** and returned `product-hue` and `person-identity` failures. This is
below the 10-second follow-up threshold. RSS rose from approximately 314 MB to
1.007 GB; the core still allocates large transient CPU buffers. Preparation and
native SAM inference are excluded from this timing. No worker-thread move is
made in this lane.

All tests use fakes; there were no paid APIs, provider calls, subscription CLI
turns, native SAM inference runs, or research-source edits. The full integration
gate, browser UI qualification and live image-quality validation are unclaimed.
The host JSX structure is unchanged and no UI element is added.

### Integration notes and retained limits

Keep both lanes' additions at the ends of `service.ts`'s two route arrays when
merging MKT2. Its nearby dispatch additions may also overlap textually; preserve
the separate delivery gate status and early native operation block. CX1 edits
`types.ts` elsewhere; retain the three optional methods inside
`GeneralImageWorkerPort`. The DG index section is appended after MKT, so preserve
MKT1b/MKT2 rows in adjacent `.codex/README.md` conflicts. There is no PLAN or
CHANGELOG edit; the integrator owns them. No push, merge or rebase is performed.

All §9 limits stand: prompt-missed products are unmeasured; unmarked whole-frame
product recolors may end without delivery; older/SAM-less workers remain ungated;
collateral-strong is not evaluated; raster failures remain cached for the
controller lifetime; task cancellation aborts in-flight checks while already
settled results survive; explicit human publication is separate and ungated.
Product lettering remains measurement-only under the unchanged identity core.


## Follow-up — capability uncertainty and request-local cancellation (2026-11-06)

> **DEVIATION (implementation, 2026-11-06): Planner capability ruling.** The owner superseded §4.6 and the related §3.6/§4.3 catch-all fallback. On clean `astra/dg2` at `e8ba39a96`, the product host and client both converted all probe errors to unsupported. Only authenticated legacy `404 {code:'not-found'}` and a valid `ready:false` now preserve compatibility; invalid or inconclusive status prevents controller creation until a fresh successful pairing check. The transport exposes typed HTTP status/code for this route only. Caller aborts propagate. `GeneralImageTaskPanel` needed a narrowly scoped typed-error copy mapping because its existing catch hid the specific retry reason. The status feature ladder and all other transport routes remain unchanged.

> **DEVIATION (implementation, 2026-11-06): Gate cancellation scope.** A client disconnect during a gate request called global `cancel(taskId)`, revoking the active task. Avoiding that call alone is insufficient: `cleanup(operation)` also retired a task's intermediate host on any aborted operation. Gate operations now carry a request-local cancellation marker used by both paths. Their `operation.taskId` remains intact for explicit Stop, grant expiry and service shutdown; the existing native scheduler and finalizer own release and settlement. No grant, identity threshold, admission or controller delivery rule changes.

> **DEVIATION (implementation, 2026-11-06): Follow-up verification scope.** The owner requires focused one-worker tests, one restored mutation per fix, no broad suite while the MKT2 browser-slot marker is active, and a local commit only. This follow-up compares app/scripts diagnostics and documentation/lint checks against a fresh `e8ba39a96` baseline; historical full-folder failure sets above are not rerun or claimed as current. The integrator continues to own PLAN/CHANGELOG and the combined landing gate.


### Follow-up verification receipts

All commands ran with local fakes and no paid/provider calls. Test commands use
`npx vitest run --maxWorkers=1 --no-file-parallelism`. The browser-slot ready/done
markers were absent at the opening and final checks; no broad suite or landing
gate ran. The root wrote all changes; the Sol reviewer was read-only.

- Fresh starting baseline `e8ba39a96`: the existing client, host and delivery-gate
  service suites passed **12/12** in **1.81 s**.
- Exact baseline reproduction: substituting that commit's `client.ts`,
  `deliveryGateClient.ts`, `GeneralImageTaskHost.tsx` and `service.ts` reproduced
  both selected regressions: malformed capability status resolved to an ungated
  controller; the next ordinary turn after gate-fetch abort returned **409**.
  Both selected tests pass after restoring the intended source bytes, with the
  second turn returning **200**. All four restoration hashes match.
- The final restored focused run passed **153/153 across 13 files in 4.69 s**:
  `deliveryGateProtocol.test.ts`, `deliveryGateClient.test.ts`,
  `generalImageWorkerDeliveryGate.test.ts`,
  `generalImageTaskController.deliveryGateVeto.test.ts`, `deliveryGate.test.ts`,
  `service.deliveryGate.process.test.ts`, the four unchanged delivery/identity
  suites from §7.2, `GeneralImageTaskHost.test.tsx`, and the new
  `GeneralImageTaskHost.deliveryGate.test.tsx` and
  `GeneralImageTaskPanel.deliveryGate.test.tsx`.
- Three existing service cancellation/slot tests passed (**3 passed, 100
  deselected**, 0.942 s), selected with `-t 'cancels only the requested task while
  independent model turns run|serializes local compute across tasks and
  cancellation releases the next task|keeps cancel available while a status
  probe waits'`. Two existing transport busy/backoff-abort tests passed
  (**2 passed, 19 deselected**, 0.989 s), selected with
  `-t 'retries 429 busy|aborts promptly during 429'`.
- The 13 host composition cases use the real worker client and controller
  factory through the product `pairWorker` callback, with controlled HTTP
  responses. They cover authenticated legacy 404, valid `ready:false`,
  `ready:true` with actual prepare/evaluate transport, malformed shape/JSON,
  HTTP 503/403/unidentified or malformed 404, disconnect, timeout (including
  the transport deadline), caller abort, and fresh-probe recovery. The panel
  case verifies the specific retry copy and disabled Start.
- The 11 service cases use authenticated real loopback HTTP, fake SAM and a fake
  image backend. The new abort and actual factory-timeout cases run the real
  browser worker transport, redirected only to an ephemeral test port with the
  required Origin header. They admit live tasks through `/turn`; the resource
  variants also generate a real intermediate artifact and require strict
  parsed `ready` evidence before gate cancellation. Subsequent ordinary turns
  return 200, no intermediate retirement occurs, and gate preparation can use
  the native slot again. Explicit `/cancel` aborts the gate, retires the
  intermediate host, and makes the subsequent turn return 409. No live SAM,
  Docker execution or image service is used.

| Check | Fresh baseline | Follow-up | Comparison |
| --- | --- | --- | --- |
| App TypeScript / verify:quick first stage | 37 errors | 37 errors | Same file/code multiset; four messages vary only in union display ordering; no new diagnostic |
| Scripts TypeScript | 43 errors | 43 errors | Same file/code multiset; one message varies only in union display ordering; service locations shift by two lines |
| Owned-file ESLint | 1 error | 1 error | Same pre-existing service unused catch binding; location 965 moves to 967; all other owned files clean |
| docs:check | 1 error | 1 error | Exact same service SECTION MAP failure |
| comments:check | 4 violations | 4 violations | Exact same existing violations |
| automation:check | Previously recorded pass | Pass | Manifest valid |

`verify:quick` exits at its unchanged TypeScript baseline, so its subsequent
lint/test stages remain unexecuted; the independent focused checks above supply
that evidence. Full-folder failure lists, browser execution, live-provider
qualification, the old replay and 4 MP benchmark were not rerun for this narrow
follow-up. The controller and the four frozen identity/delivery modules have
an empty diff against `e8ba39a96`.

| Mutation | Selected regression | Observed failure | Restore |
| --- | --- | --- | --- |
| F1: restore host catch-all fallback | `refuses bad shape` | Promise resolved with a controller instead of rejecting | Byte-identical; SHA-256 `e16bf72f09aed5c1bf7db9faf0c8d096984e27bea2db2d344e82e359acb9c14f` |
| F2: restore global cancel on gate disconnect | `keeps.*false, timeout: false` | Expected 200, received 409 on the subsequent turn | Byte-identical; service SHA-256 below |
| F3: restore intermediate retirement on local gate abort | `keeps.*true, timeout: false` | Expected `retire` not called; observed one call | Byte-identical; service SHA-256 below |

Every mutation exited 1 and restored in `finally`. The service SHA-256 before
and after both F2/F3 is
`839d9b48f1e08038b64bca308ed758b8389045d18f64643537cabd47bb6b6ded`.
The full focused green run followed all three restores. Exact baseline
substitution/restoration then repeated the two reported failure-path checks.

Raw receipts: `/tmp/dg2-followup-{base-focused,exact-baseline-repro,exact-restored,restored-focused,existing-cancel,existing-transport}.txt`,
`/tmp/dg2-followup-{exact-comparison,mutations,baseline-comparison}.json`,
`/tmp/dg2-followup-mutation-F{1,2,3}.txt`, and
`/tmp/dg2-followup-{base,after}-{scripts,docs,comments,lint}.txt`.
The app baseline is `base-types.txt`; the after `verify:quick` log is
`after-quick.txt`, under the same `/tmp/dg2-followup-` prefix.

The read-only reviewer inspected the restored diff and receipts and reported
no remaining finding. Existing §9 semantic limits remain, with the compatibility
rule narrowed above. In particular, a gate failure still fails and caches that
raster for the controller lifetime; preserving the task grant does not turn the
failed raster into an automatic pass. This is local qualification only. No push,
merge, rebase, paid API or live image generation was performed.
