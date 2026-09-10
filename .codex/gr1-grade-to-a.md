# GR1 — Close every dimension gap from the 2026-09-10 codebase grade

## READ FIRST

- `AGENTS.md` (§ Directory layout, § Session hygiene, § Guardrails), then `PLAN.md` § Open work.
- `docs/agents/spec-authoring.md` § 2 (spec-then-falsify) — **binding for this spec**. Every
  finding below is a hypothesis carrying a `file:line`. Confirm it against the source before you
  build on it, and if it falsifies, record a dated `> **DEVIATION (implementation, …)**`
  blockquote in this file rather than silently building the specced design anyway.
- Per lane: the "When touching …" table in `CLAUDE.md` for the area you own.
- Before any source move or rename: `docs/agents/moving-files.md`. (No lane here should need one.)

## Why this lane exists

On 2026-09-10 an independent read-only assessment lane (`gpt-6-astra`, effort `ultra`, no tests or
builds run) graded the tree at `4f7af29d`. It returned **B+ overall, imaging B**, with a
dimension table of six A− and three B+ alongside that B, and ten ranked findings — nine CONFIRMED,
one PLAUSIBLE. The full report is external to the repo; its findings are reproduced below with
their citations so this spec stands alone.

Three of the nine CONFIRMED findings were independently re-verified against source before this
spec was written (§ Confirmed-at-spec-time, below). The remaining six are credible but
**unverified by the planner** — treat them as hypotheses under the falsify rule.

The owner's instruction is that every dimension reach **A**. That is the goal, with the honest
escape hatch this playbook requires: *fix the underlying defects; do not tune code to please a
grader.* A dimension that ends at A− because the remaining deduction is a judgment call the lane
disagrees with is an acceptable outcome **provided the lane records the disagreement with
evidence**. A dimension that ends at A− because the work was skipped is not.

## Goal

Every one of the ten graded dimensions reaches A when the identical grading brief is re-run against
the post-landing tree, or as close as the code honestly allows — with the residual, and why it is
residual, reported per dimension.

| Dimension | Now | Blocking deduction | Lane |
|---|---|---|---|
| Architecture & boundaries | A− | Dependency flow back from automation into editor state | I |
| Imaging correctness & engine | **B** | Findings 1, 2, 3, 4 | A, B, F |
| TypeScript & type discipline | A− | Unsafe admission casts (finding 4) | B |
| State management & data flow | A− | Quick Mask absent from per-tab session (finding 6) | G |
| Testing strategy | A− | Library round-trip injects `fakeDecode`, bypassing the production decoder; shipped-artifact suite unrun | F, E |
| Performance engineering | B+ | Findings 5, 10 | H |
| Build, tooling & gates | B+ | Finding 8 | E |
| Documentation & maintainability | B+ | Four confirmed drifts (§ Doc drift) | D + every lane |
| Security & privacy posture | A− | Finding 7 | C |
| Accessibility & UX quality | A− | Finding 9 | C |

## Confirmed-at-spec-time

These three were re-read by the planner at `4f7af29d` and are **not** hypotheses:

1. `src/engine/shaders/ops/composite.ts:61` mixes straight RGBA (`mix(original, adjusted, …)`)
   while its sibling `src/engine/shaders/ops/regionalGaussianBlur.ts:49` premultiplies, mixes,
   then unpremultiplies. The correct form already exists two files away.
2. The affine branch of `selectionCoverage()` computes
   `docPx = center + rotatePoint(localPx - uLayerSize * 0.5, uLayerRotation)` where `localPx` is in
   **source** pixels and the recentring term is in **display** pixels; the `uLayerSize / uSourceSize`
   conversion is absent (`src/engine/shaders/ops/composite.ts:40`). Correct only when the layer is
   unscaled. `regionalGaussianBlur.ts:27` performs the conversion correctly — and carries a comment
   claiming *"This matches selectionClip's authoritative mapping"*, which is false. **That comment
   must be corrected or removed by whichever lane touches it.**
3. `src/engine/ops/registry.ts:856` — `isLevelsMap` admits a channel when
   `typeof channel === 'object'`, and `typeof null === 'object'` in JavaScript.

## Constraints (all lanes)

1. **No guardrail may be relaxed.** No backend/server/Electron/native dependency. No Canvas2D
   compositing. Adjustments stay non-destructive GEGL-style nodes. If a fix appears to require
   breaking one of these, stop and report instead of breaking it.
2. **Never delete an `eslint-disable` to make a run clean.** Several carry hand-written
   justifications. If one becomes genuinely unnecessary because you removed its cause, say so in
   the report.
3. **Do not weaken a test to make it pass.** If a test now fails because behavior legitimately
   changed, update the assertion *and* explain in the report why the new assertion is the correct
   one. A test whose assertion is loosened without that explanation is a defect, not a fix.
4. **Do not touch files outside your lane's ownership list.** This is what makes the branches merge.
   If you need a change in a sibling's file, report it as a required follow-up; do not make it.
5. **Landing discipline (owner decision, 2026-09-05) applies.** Your lane proves its own scenarios
   serially plus the targeted unit files it touched. **Do not run the full Playwright suites or the
   full Vitest corpus** — the landing gate runs those once, on quiet ground. Check for heavy
   processes before any build or browser run.
6. **Behavior changes that contradict a doc must update that doc in the same commit** — except
   where the doc file belongs to lane D, in which case report the required wording to the
   orchestrator. Docs and code drifting apart is the thing this round exists to stop.
7. Commit on your lane branch only. Never `git add -A` — peers may share ground. Never
   `git checkout -- <file>`.

---

# Wave 1 — five independent lanes, parallel

## Lane A — Shader alpha representation and affine selection geometry

**Findings 2 and 3. Both confirmed at spec time.**

> **DEVIATION (implementation, 2026-09-10):** The suggested-design citations swap the two
> shader names: at base `147c98a3`, `composite.ts:61` is selection clipping and
> `composite.ts:149` is effect fade. Both straight-alpha defects and the missing affine
> scale at `composite.ts:49` hold. The implementation fixes both named exports using
> the proposed shared premultiplied helper and leaves the homography branch unchanged.

> **DEVIATION (implementation, 2026-09-10):** The suggested unconditional alpha guard
> is insufficient at coverage endpoints. `selectionCoverage()` returns zero outside the
> document (`composite.ts:52-54` at base `147c98a3`), where the existing straight mix
> preserves the original pixel. Applying the proposed `> 1e-6` guard there would erase
> hidden RGB and valid RGBA16F alpha such as `2^-22`; the same issue affects full coverage.
> The new endpoint cases in `composite.parity.browser.test.ts` reproduced that loss on
> both shader paths. The shared helper therefore returns the original/adjusted operand
> exactly at 0/1 before using the proposed premultiplied interpolation and guard for
> fractional coverage. Regional blur remains comment-only within this lane's ownership.

**Why it matters.** At a 50% mix of opaque red over transparent blue, the current code yields purple
at alpha 0.5; correct premultiplied interpolation yields red at alpha 0.5. Hidden RGB under low
alpha becomes visible colour. Every effect can pass through the generic fade and selection-clip
shaders, including `Gradient Map`, whose ramp opacity changes output alpha
(`src/engine/ops/executor.ts:221`, `src/engine/shaders/ops/color.ts:385`). Separately, a 100px-wide
source displayed at 200px maps its midpoint to `offset+50` instead of `offset+100`, so a
selection-constrained effect edits the wrong part of any non-destructively scaled layer.

**Suggested design** (deviate with justification, recorded here):

- Add one shared GLSL helper — premultiply both operands, `mix` colour and alpha together, then
  unpremultiply with the same `> 1e-6` guard `regionalGaussianBlur.ts:53` already uses. Put it
  where both call sites can reach it and use it from *both* the fade path
  (`composite.ts:61`) and the selection-clip path (`composite.ts:149`).
- In `selectionCoverage()`, convert `localPx` by `uLayerSize / uSourceSize` **before** the
  `- uLayerSize * 0.5` recentring and rotation. `regionalGaussianBlur.ts:27` is the reference
  implementation; make the two provably agree. Leave the homography branch alone — the perspective
  path is separate and is not this defect.
- Fix the false parity comment named in § Confirmed-at-spec-time item 2.

**Tests to add.** GPU parity cases, in the existing browser-oracle style, that fail before the fix:
(a) an alpha-changing effect at partial fade opacity over a fractional-coverage selection, asserting
premultiplied results — the opaque-red/transparent-blue case above is a sufficient oracle;
(b) selection-coordinate parity for a scaled layer and a scaled-plus-rotated layer, asserting the
affine path agrees with the regional-blur mapping. Follow `docs/agents/gpu-op-recipe.md`, and note
`GLSL compiles but only fails at runtime` — exercise the new shader in a real browser test, not only
`typecheck`/`build`.

**Owns:** `src/engine/shaders/ops/composite.ts`; additive-only changes to
`src/engine/shaders/common.ts` (append the helper; do not restructure existing exports); the
parity comment in `src/engine/shaders/ops/regionalGaussianBlur.ts`; new test files you create.
**Reads but must not edit:** `src/engine/Compositor.ts`, `src/engine/ops/executor.ts` — both
uniforms you need are already supplied (`Compositor.ts:3224`, `executor.ts:1591`). If they are not,
that is a falsified premise: report it.

## Lane B — Malformed-project admission and the unsafe casts behind it

**Finding 4. Confirmed at spec time (the `typeof null` half).**

**Why it matters.** A node carrying `levels: {value:null, red:null, …}` passes admission and reaches
a deterministic null dereference in the renderer (`src/engine/ops/executor.ts:567`) and inspector
(`src/ui/panels/properties/ToneWidgets.tsx:61`). An unknown operation string also survives admission
and makes `getOpDefinition` throw (`src/engine/ops/registry.ts:787`,
`src/ui/panels/PropertiesPanel.tsx:3678`). This is malformed-file robustness, **not** established
arbitrary-code execution — do not describe it as the latter in commits or docs.

**Suggested design.** Make `isLevelsMap` require non-null channel records with finite numbers and
real booleans. Use `hasOp` at native-project admission (`src/lib/project/gimpshop.ts:1217`) and
validate nested parameter shapes before constructing typed nodes, rather than casting arbitrary
records through. This is also the TypeScript dimension's blocking deduction: the point is to delete
the unsafe admission cast, not to wrap it in a guard and keep it.

**Tests to add.** Extend malformed-node coverage past missing top-level fields to nested bad data
(`null` channels, non-finite numbers, wrong primitive types) and unknown operation names, asserting
the file is rejected or the node dropped with a user-visible reason — not that it throws.

**Owns:** `src/lib/project/gimpshop.ts`, the guard functions in `src/engine/ops/registry.ts`, the
unknown-op guard in `src/ui/panels/PropertiesPanel.tsx`, `src/ui/panels/properties/ToneWidgets.tsx`,
and your new tests. **Must not** change the op registry's closed operation map or executor dispatch.

## Lane C — Diagnostic sanitization and notification focus

**Findings 7 and 9. Unverified by the planner — falsify first.**

> **DEVIATION (implementation, 2026-09-10):** Both defect premises hold at `147c98a3`:
> raw URL/message/stack retention is at `src/lib/platform/errorLog.ts:55-76`, the filename-bearing
> fallback at `src/ui/canvas/hooks/useDocumentIO.ts:2542`, and the missing focus transfer/association
> at `src/ui/canvas/overlay/NotificationCenter.tsx:119-179`. The suggested URL trimming/redaction
> needs a stricter interpretation: a private hostname or path also identifies user context, and
> arbitrary exception prose has no reliably recognisable sensitive-value grammar. The recorder
> therefore retains only a closed event kind/code/summary, a recognised error family, timestamp,
> HTTP(S) scheme, and bounded build identity; the envelope replaces raw user-agent text with a
> recognised browser family/major version. Raw messages and stacks are discarded before insertion,
> and entries are frozen. Four known Library/recovery notification prefixes retain closed source
> categories without their suffixes; other callers can supply an allowlisted code. Local toast
> display text is preserved. Unclassified editor errors still carry a generic code: operation-level
> attribution beyond the owned toast-construction lines remains a caller-migration follow-up.
>
> Review also confirmed an adjacent Clear History state defect: the original
> `NotificationCenter.tsx:137-140` cleared history without resetting `open`; persistent error toasts
> keep the component mounted (`CanvasView.tsx:4257`, `overlay/notificationCenterMount.ts:4-8`).
> The next notification could reopen the panel without activation or fresh focus transfer.
> Clear now resets `open` and focuses the existing focusable canvas workspace
> (`CanvasView.tsx:8979-8980`). Escape retains the original bell restoration.
>
> Ownership follow-ups are required before the landing gate: six existing raw-retention assertions
> in `src/lib/platform/errorLog.test.ts`, the diagnostic/focus description in
> `docs/manual/preferences-and-shell.md:336-370`, and `CHANGELOG.md` are outside this lane's
> explicit file list. They are left unchanged and reported with a proposed integration patch;
> the lane does not claim those existing tests are green.

**Why 7 matters.** The diagnostic ring stores complete `window.location.href`, raw messages, and raw
stacks (`src/lib/platform/errorLog.ts:55`, `:67`); error toasts feed it including a
file-name-bearing fallback (`src/ui/canvas/hooks/useDocumentIO.ts:2542`), and the Notification
Center exports the JSON directly (`src/ui/canvas/overlay/NotificationCenter.tsx:17`). A manually
shared bug report can therefore disclose query/fragment values, local filenames, or private
exception text, against the module's own stated no-user-data contract (`errorLog.ts:12`). Export is
user-initiated: this is **not** automatic exfiltration, and no credential disclosure was observed.

**Why 9 matters.** The open panel precedes its bell trigger in DOM order and activating the trigger
only toggles state (`NotificationCenter.tsx:119`, `:167`), with no focus transfer and no
`aria-controls`. Forward Tab from the bell proceeds *past* the panel, so a keyboard user can open a
history containing recovery actions but must discover reverse navigation to enter it.

**Suggested design.** Sanitize centrally **before ring insertion** — drop URL search and hash, bound
field sizes, redact sensitive values — and prefer structured diagnostic codes so display copy can
keep useful local context that never enters an export. For focus: give the panel a stable id,
associate the trigger, and move focus to the panel's first enabled action on open, or adopt a
popover focus model; keep the existing opener restoration at `NotificationCenter.tsx:66`.

**Tests to add.** Sentinel-based serialization checks — plant a URL with a query string and a
filename-bearing error, assert neither survives into the exported JSON. A keyboard test that opens
the panel and asserts focus lands inside it, and that Escape returns focus to the bell.

**Owns:** `src/lib/platform/errorLog.ts`, `src/ui/canvas/overlay/NotificationCenter.tsx`, the toast
feeder lines in `src/ui/canvas/hooks/useDocumentIO.ts` and `src/ui/canvas/CanvasView.tsx`
**limited to error-message construction**, and your new tests. CanvasView is lane H's file in wave 3
— keep your edit there minimal and surgical.

## Lane D — Documentation truth pass

**Dimension 8. Four drifts confirmed by the grading lane; verify each yourself before editing.**

| Doc claim | Reality |
|---|---|
| `docs/ARCHITECTURE.md:224` — layer-mask storage is an R8 GPU texture, justifying one byte/pixel | Both allocation paths use RGBA8 and uploads quantize float coverage (`src/engine/ResourceManager.ts:193`, `:272`) |
| `GIMP_ALGORITHMS.md:1055` — GPU Gaussian uses FIR for all sigma | Above σ=40, large textures use downsample / residual-FIR / bilinear-upsample (`src/engine/ops/gaussianPyramid.ts:19`, `src/engine/ops/executor.ts:664`) |
| `docs/agents/bundle-audit.md:28` — agent on-demand budget is 430 kB | The executable common-artifact budget is 642 kB (`scripts/check-bundle-budget.ts:471`) |
| `docs/ARCHITECTURE.md:230` — live sessions capture the exact store-owned state per tab | Overbroad: Quick Mask is omitted (`src/state/editorStore.ts:496`, `:1581`) |
| `docs/agents/automation-contracts.md:72` — browser/static code categorically has no direct provider transport | Drift by omitted exception: accepted agentic-only transport exists (`src/lib/automation/provider/agentBrowserProviderTurn.ts:396`); `docs/AUTOMATION.md:1252` describes ADR 0046 correctly. This is **not** an unauthorized feature — document the exception, do not remove the code. |

**Rule for this lane: the code is right and the doc is wrong, in every row above.** Correct the
prose to match the implementation. The one exception is the ARCHITECTURE:230 per-tab claim — lane G
is changing the code to make that claim true, so **coordinate**: write the wording that will be
correct after G lands and note the dependency; the orchestrator sequences it.

Additionally: the grading lane found the source comments are sometimes *more current* than the
reference document (`src/engine/ops/gaussianPyramid.ts:1` honestly describes its approximation
while `GIMP_ALGORITHMS.md` still specifies the other path). Where you find that pattern, the fix is
to bring the reference up to the comment, not the reverse.

**Owns:** `docs/ARCHITECTURE.md`, `GIMP_ALGORITHMS.md`, `docs/agents/bundle-audit.md`,
`docs/agents/automation-contracts.md`, `docs/AUTOMATION.md`. **Docs only — no source edits at all.**

> **DEVIATION (implementation, 2026-09-10):** All five table rows describe real documentation
> drift, but the blanket premise that “the code is right” is false for the layer-mask memory
> estimate. `src/lib/document/documentStats.ts:16` sets `MASK_BYTES_PER_PIXEL = 1` and `:33`
> uses it to bill each layer mask, while `src/engine/ResourceManager.ts:206` and `:286`
> allocate RGBA8 (four bytes per texel); `:975` quantizes float coverage into that representation.
> Lane D documents both the actual storage and the estimator's fourfold mask-component
> undercount instead of endorsing the one-byte claim. The estimator and its stale R8 comment
> at `src/lib/document/documentStats.ts:10` need an orchestrator-assigned source follow-up;
> they are outside this docs-only lane. The Quick Mask wording explicitly retains its Lane G
> integration dependency and does not claim that the base already captures the flag.

## Lane E — Release qualification

**Finding 8. Unverified by the planner — falsify first.**

**Why it matters.** Static deployment is a manual dispatch that builds, checks budget/privacy/PWA
shape, then publishes (`.github/workflows/deploy-static.yml:11`, `:53`, `:84`) without requiring
successful CI for the chosen SHA. Neither it nor ordinary CI runs the shipped-standalone suite,
although the suite exists (`package.json:27`) and `docs/agents/e2e-discipline.md:25` calls it a real
gate. Dev-server tests and string/shape inspection do not establish that the *emitted bundle* boots,
loads its lazy graph, and works offline. Hosted deployment has a separate CI condition; this is
specifically about the primary static route.

**Suggested design.** Require successful CI for the selected commit, and run the shipped-artifact
suite against the exact artifact that will be deployed. Keep the existing privacy and bundle
inspections — they prove different properties and are not redundant with this.

**Owns:** `.github/workflows/deploy-static.yml`, `.github/workflows/ci.yml`, `package.json`
(scripts only — you are the only wave-1 lane permitted to touch it), `docs/agents/e2e-discipline.md`.
Do not change what the shipped-artifact suite asserts; wire it in as it stands.

---

# Wave 2 — two lanes, parallel, after wave 1 lands

## Lane F — Eliminate the lossy decode path

**Finding 1, plus the Testing dimension's blocking gap. Unverified by the planner — falsify first.**

**Why it matters.** Direct image open requests `premultiplyAlpha: 'none'` and then unconditionally
draws into an sRGB Canvas2D surface (`src/lib/image/open.ts:66`, `:150`). Library/cloud restoration
independently does bitmap → Canvas2D → `getImageData` (`src/lib/library/syncArchive.ts:277`) and is
the default snapshot decoder, also used for bulk native-project ingestion
(`syncArchive.ts:143`, `src/lib/library/bulkIngest.ts:383`). Premultiplied backing storage cannot
retain arbitrary RGB beneath zero alpha and quantizes RGB at low alpha — so colour damage is baked
into imported soft edges and restored working layers, defeating the exact PNG writer that exists
precisely to prevent this (`src/lib/export/pngWriter.ts:6`). Note the honest limit: the **structural**
loss path is confirmed; no browser-specific numerical magnitude is claimed.

**And the test gap that let it survive:** project fidelity tests decode the written PNG with an
independent reader (`src/lib/project/projectPixelFidelity.test.ts:101`), but Library round-trip tests
inject `fakeDecode` and never exercise the production Canvas2D decoder. That is why an exact writer
coexists with a lossy reader and every suite stayed green.

**Suggested design.** Replace the shared decode/normalization boundaries with a path that preserves
straight RGBA bytes, including a compatible colour-management path. Use exact PNG decoding for
native archive pixels that are already normalized sRGB. Canvas2D remains banned for compositing —
this lane *removes* Canvas2D from a pixel path, so it moves toward the guardrail, not away.

**Tests to add.** Extend the existing alpha-sweep fixture through the **production** decoder and a
restored layer, not only the encoder. Remove or narrow the `fakeDecode` injection so at least one
Library round-trip test exercises the real decoder end to end.

**Owns:** `src/lib/image/open.ts`, `src/lib/library/syncArchive.ts`, `src/lib/library/bulkIngest.ts`,
any new decoder module you add under `src/lib/image/`, and the affected tests.

## Lane G — Quick Mask becomes per-document state

**Finding 6. Unverified by the planner — falsify first.**

**Why it matters.** Quick Mask makes brush, pencil, and eraser edit selection coverage instead of
layer pixels (`src/state/slices/quickMaskSlice.ts:14`). It is absent from the captured document
session and restore explicitly neither resets nor restores it (`src/state/editorStore.ts:496`,
`:1581`). Entering Quick Mask in tab A and switching to tab B silently changes B's paint destination.
Unlike global brush size, this flag selects a **document-specific** editing target. The carry-over is
already acknowledged in `docs/plan/09-imp-rounds-48-61-and-frontier-agency.md:203` — a retained
omission, not a new regression.

**Suggested design.** Carry Quick Mask in the per-tab captured session alongside the state already
retained there. Respect the store's existing publication discipline: the exact-predecessor check and
atomic publication at `editorStore.ts:1987`/`:2015` are the reason this store grades well — work
inside them, do not route around them.

**Tests to add.** Enter Quick Mask in tab A, switch to B, assert B paints layer pixels; switch back,
assert A is still in Quick Mask.

**Owns:** `src/state/slices/quickMaskSlice.ts`, the session capture/restore region of
`src/state/editorStore.ts`, and your tests. Hand lane D the corrected wording for
`docs/ARCHITECTURE.md:230` — **do not edit that file yourself.**

---

# Wave 3 — two lanes, after wave 2 lands

## Lane H — Get heavy work off the main thread

**Findings 5 and 10. Largest blast radius in this spec; treat conservatively.**

**Why 5 matters.** `deferHeavyWork` schedules two animation frames to paint the busy UI, then invokes
the kernel **synchronously** (`src/ui/canvas/CanvasView.tsx:6273`, `:6317`); whole-layer processing
reads, copies, and computes on that same path (`:7061`), and the registry acknowledges seconds-scale
CPU budgets for admitted sizes (`src/ui/canvas/pixelOps/wholeLayerFilterRegistry.ts:57`). Painting the
spinner first improves feedback but cannot keep it animating, process keyboard input, or honour a
Cancel gesture during the computation. `docs/manual/filters.md:539` already discloses this as a
product limitation — that disclosure is honest, and this lane is what lets it be deleted.

**Suggested design.** Move the shared CPU-kernel execution path into a Worker with transferable
buffers. **Keep GPU readback/upload and the checked history transaction at their current ownership
boundary** — do not move them into the worker. Carry cancellation plus document/layer/revision
identity across the boundary, and revalidate identity immediately before publication so a document
switch mid-computation cannot publish into the wrong layer.

**Why 10 matters (PLAUSIBLE, not confirmed).** Continuing pointer events apply coverage over the
**entire accumulated stroke bounds**, not just newly changed pixels
(`src/ui/canvas/hooks/useCanvasInteraction.ts:2263`, `src/tools/paint/brush.ts:168`); encoding
allocates a fresh four-channel buffer per event (`brush.ts:230`) and drawing creates and destroys a
framebuffer wrapper (`src/engine/Compositor.ts:2111`). The allocation and growing-area work are
confirmed; the frame-drop impact is **not measured**. **Profile this exact path first and report the
numbers.** If the profile shows it does not matter on representative devices and brush sizes, say so
and skip the optimization — that is a successful outcome for this half of the lane, not a failure.
If it does matter: track changed-since-last-flush bounds, reuse a growable scratch buffer, retain the
destination framebuffer across the gesture. **Preserve full accumulated-stroke coverage for
constant-opacity semantics and undo — narrowing upload work must not narrow the logical stroke.**

> **DEVIATION (implementation, 2026-09-10):** H2 measured finding 10 before patching. It survives
> in the measured CPU-stress condition: the long 128 px zigzag dropped from 35.44 to 5.34 ms
> p95 pointer-event work and from 220 to zero rAF intervals above 25 ms across 540 events.
> Native-speed cases on the available M5 Pro already stayed near the 60 Hz schedule; this is
> **one physical device**, not representative-device qualification. CDP 4× CPU throttling is
> explicitly a stress condition, not evidence from another device. Implemented resettable pending
> bounds and reusable encoder storage while retaining permanent coverage, the pristine backup,
> and full history bounds. Framebuffer retention cannot be implemented through the owned brush
> files: construction/disposal is private to the read-only `Compositor.ts`, so it remains a
> reported follow-up. A further conservative exception preserves legacy full accumulated replay
> after any channel-target interaction for the mounted canvas, including changes before
> pointerdown: CanvasView applies the target later on rAF and exposes no applied-target witness.

**H2 profile receipt (2026-09-10).** Baseline `1b4a7c20`; MacBook Pro Mac17,8, Apple M5 Pro
(18 CPU / 20 GPU cores), 64 GiB, macOS 27.0 (26A5416b), Chrome 152.0.7977.83, native ANGLE
Metal with RGBA16F; Node 24.20.0. The retained native Chrome/CDP fixture invokes the real
pointer hook, brush, bridge, compositor, and history; it imports no Playwright. Each arm uses
the same fixture/dependencies, with only the two owned production modules frozen to the baseline
for the control. Three trials per case, 180 continuing pointer events per trial after warmup;
60% flow, 40% opacity, 75% hardness, 20% spacing, no smoothing/symmetry. Values below are medians
of the three trial p95s; late-frame counts pool 540 events. A fitted 1024×768 DPR-1 viewport
renders each callback. No peer build/test ran during profiling; the shared host's system
`PerfPowerServices` process remained around 194% CPU. The host omits editor chrome and physical
input dispatch; rAF intervals and actual callback intervals are not physical display latency.

| CPU condition | Brush / stroke / document | Event p95 ms before → after | Encode p95 ms before → after | rAF p95 ms before → after | rAF intervals >25 ms /540 before → after |
|---|---|---|---|---|---|
| Native | 16 px / 600 px line / 1024² | 1.89 → 1.04 | 0.04 → 0.01 | 16.67 → 16.67 | 0 → 0 |
| Native | 128 px / 1800 px diagonal / 2048² | 5.01 → 3.38 | 3.10 → 0.09 | 16.67 → 16.67 | 0 → 0 |
| Native | 512 px / 3200 px diagonal / 4096×3072 | 18.95 → 16.93 | 9.90 → 0.64 | 16.67 → 16.67 | 1 → 0 |
| Native | 128 px / 6400 px zigzag / 4096×3072 | 9.63 → 4.82 | 6.34 → 0.10 | 16.67 → 16.67 | 0 → 0 |
| 4× CPU stress | 16 px / 600 px line / 1024² | 1.75 → 0.99 | 0.20 → 0.01 | 16.67 → 16.67 | 0 → 0 |
| 4× CPU stress | 128 px / 1800 px diagonal / 2048² | 14.48 → 3.15 | 10.57 → 0.14 | 16.67 → 16.67 | 0 → 0 |
| 4× CPU stress | 512 px / 3200 px diagonal / 4096×3072 | 66.00 → 36.35 | 40.94 → 1.78 | 66.67 → 33.34 | 278 → 93 |
| 4× CPU stress | 128 px / 6400 px zigzag / 4096×3072 | 35.44 → 5.34 | 27.25 → 0.77 | 33.34 → 16.67 | 220 → 0 |

The largest native dab-generation phase increased from 10.98 to 15.775 ms p95 (4× CPU:
33.74 to 33.615 ms); total event work still improved because accumulated-area encoding fell.
These nested phase percentiles are not additive. Continuing-event uploaded RGBA bytes per stroke
fell from 3,640,896 to 183,296 (16 px), 495,211,804 to 4,587,520 (128 px diagonal),
2,126,239,288 to 32,503,808 (512 px), and 1,660,396,764 to 12,978,976 (zigzag).
Native per-event summed FBO create/delete/attach/status API-time p95s were 0.670→0.135,
0.440→0.130, 0.405→0.070, and 0.405→0.135 ms; these do not isolate wrapper allocation or
GPU execution. FBO creation still occurs per applied region; skipping no-dab events reduces
counts in the diagonal cases but does not implement retention. Small-stroke timings and individual
phase changes should not be generalized across devices or interpreted as isolated causal effects.

**H2 semantic and mutation proof.** Targeted serial Vitest passed **61 tests in five files**;
`npm run typecheck` and `npm run lint` both exited 0. The independent native guard passed
**14 scenarios**, comparing **140 raw RGBA16F/mask checkpoints and 140 rendered 16-bit composite
checkpoints** exactly against the baseline. It checks intermediate constant-opacity overlap,
selection/symmetry, masks, erasing, dodge/burn, sponge, option changes and delayed channel
propagation, plus one command per gesture, exact undo, and exact redo. Every trial had no GL error.
Seventeen deliberate source mutations went red: clearing permanent bounds; failing to clear
pending bounds; uploading full bounds; omitting style, document, bridge, or channel replay;
skipping mirror-only work; ignoring Float32 rounding; losing changed coverage or its first row/
column; always reallocating scratch; narrowing history to the last tile; replacing the pristine
backup; and bypassing native style replay. All restorations were byte-identical. Final mutated-file
SHA-256 values (before and after restoration) are:

- `brush.ts`: `bd87d350d9d32bdc5107dafe512722ba3fc832f1f79f8fb6726aa206ea395293`
- `useCanvasInteraction.ts`: `899f87df7b0d2400306e3ea1485835faa019abcd731dd69f8e2e83f9290f5ccf`

Exact reproduction commands are in
[`tests/performance/brushPath/README.md`](../tests/performance/brushPath/README.md).
The checked-in [receipt](../tests/performance/brushPath/2026-09-10-receipt.json) contains all 48
trial summaries, callback-delivery timings, mutation edits/failures/hashes, source hashes, actual
check exit codes, and raw-artifact locations/hashes under `/private/tmp/gr3-brush-evidence`.
No full corpus, Playwright, or build ran. Physical lower-end/Windows/mobile devices and RGBA8
fallback remain unmeasured. Orchestrator changelog wording under `[Unreleased]`: “Reduce repeated
coverage encoding and upload during long paint strokes while preserving accumulated opacity,
symmetry, and undo; retain full redraw after channel-target changes.” PLAN/changelog and sibling
files are left to their owners.

**Owns:** `src/ui/canvas/CanvasView.tsx`, `src/ui/canvas/pixelOps/**`, `src/tools/paint/brush.ts`,
`src/ui/canvas/hooks/useCanvasInteraction.ts`, any new worker module, `docs/manual/filters.md`, and
your tests. **Reads but must not edit:** `src/engine/Compositor.ts` — if the framebuffer-wrapper
change requires an edit there, report it rather than making it.

## Lane I — The one architecture deduction

**Dimension 1. The grading lane's only deduction: "some dependency flow back from automation into
editor state."** It did not localize this further.

**This lane starts with recon, not edits.** Establish precisely which automation modules import or
mutate editor state in a direction the architecture forbids, and produce the list with `file:line`
before proposing anything. The canvas port and exact executor are named as *meaningful seams* that
work (`src/lib/automation/agent/canvasPort.ts:243`,
`src/lib/automation/agent/execution/agentExactStoreCommand.ts:290`) — the back-flow is elsewhere.

Read `docs/AUTOMATION.md`, `docs/agents/automation-contracts.md`, `docs/CAPABILITY_MATRIX.md`, and
`docs/GLOSSARY.md` first, per `CLAUDE.md`. Remember the standing finding that automation is ~54% of
`src` and the editor core is deliberately frozen; a package split has already been assessed as not
worth running, so **do not propose one**. If the honest conclusion is that the back-flow is small,
deliberate, and documented, then say so with evidence and change nothing — a defended A− beats a
speculative refactor of a frozen core. Any change you do make must be minimal and must not touch
the editor core.

**Owns:** whatever your recon identifies, subject to orchestrator approval **before** you edit.
Report the list first.

---

# Wave 4 — re-grade

Not an implementation lane. The orchestrator re-runs the **identical** grading brief against the
post-landing tree and compares dimension by dimension. Any dimension still below A gets either a
follow-up lane or a recorded, evidenced argument for why the residual deduction is a judgment call
rather than a defect.

## Acceptance

Per lane, before handing back:

- `npm run typecheck`, `npm run lint` clean for your files.
- The targeted unit files you touched, run serially: `npx vitest run --no-file-parallelism <paths>`.
- Your own new scenarios, serially. **Not** the full Playwright suites, **not** the full Vitest
  corpus — the landing gate owns those.
- New tests must be shown to be non-vacuous: break the source, watch the test go red, restore
  byte-identically (`sha256` before and after). Report the mutation you used per new guard.
- Every falsified spec premise recorded as a dated `> **DEVIATION**` blockquote in this file.

At the landing gate (orchestrator, once per wave, on quiet ground): full serial Vitest, both
Playwright configs, `npm run verify`.

## Report

Each lane's closing summary must contain: which premises held and which falsified (with `file:line`);
the mutation used to prove each new test non-vacuous; the exact commands run and their outcomes;
any doc wording handed to a sibling lane; and — for lane H specifically — the **measured** brush
profile numbers, including the case where they justify doing nothing.
