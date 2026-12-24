# IMP55 — The audit remainder: budget truth, GPU truth, lossless project pixels, and two structure claims

## Why

Five findings survived the audit that produced IMP53 and IMP54. Two are correctness bugs that
silently corrupt user data or user-facing numbers, one is a verification hole, and two are structural
claims about size. They are unrelated to each other except in provenance, so this milestone treats
each as its own stage with its own proof.

Every claim below was re-verified in this repo before any code was written. Where a claim needed a
correction, the correction is recorded here rather than quietly applied.

---

## Stage A — Selection masks are invisible to the 512 MB undo budget

### Verified

`Selection.data` is a `Float32Array` of `width × height` (`src/model/Selection.ts:14-21`) — **4 bytes
per pixel**. `applySelection` and `setSelectionDirect` (`src/state/editorStore.ts:3875`, `:3890`)
both build a `before`/`after` document pair and hand it to `executeCommand` with **no `memoryBytes`**,
so `estimateStackMemory` (`src/state/history.ts:684`) counts them as zero. On a 6000 × 4000 document
that is 96 MB per retained mask, against a budget the trim loop believes is 512 MB.

The claim is **wider than stated**, in a second place: `estimateDocumentMemoryBytes`
(`src/lib/documentStats.ts:29-31`) does count the *live* document's selection — but at
`MASK_BYTES_PER_PIXEL = 1`. That constant is right for a layer mask, whose only full-resolution
storage is the R8 GPU texture (`ResourceManager.uploadSelection` → `maskToR8`). It is wrong for the
selection, whose authoritative copy is the CPU `Float32Array`. The live figure the Perf HUD, the
status bar and the tab-memory readout all show is therefore **4× under** on the selection term.

### The accounting rule, and why the obvious two are wrong

History commands *chain*: `after_i` is the same object as `before_{i+1}`, because command i+1 is
planned from the document command i published. So:

- **Counting `before` per command double-counts.** A paint command has
  `before.selection === after.selection`, so the same mask is billed to it and to its neighbour.
- **Counting both `before` and `after` double-counts everything**, for the same reason.

The rule that is exactly right in both directions is **count the mask a command introduces**:

```
bytes(command) = after.selection !== before.selection ? after.selection.data.byteLength : 0
```

- A selection command bills its new mask exactly once.
- A non-selection command bills zero.
- On undo the command sits in the redo stack still owning `after`, and history is then that mask's
  only owner — so the same number stays correct with the stacks reversed.
- One mask is deliberately unbilled: the selection that existed *before the first* command in the
  stack, which no command introduced. That is a fixed one-mask error, not a per-state one, and it is
  the live document's own selection, which `estimateDocumentMemoryBytes` counts separately.

### What lands

- `src/state/selectionMemory.ts` — `selectionRetainedBytes(selection)` and
  `documentPairSelectionBytes(before, after)`, with the rule above stated where it is implemented.
- Accounting applied at the **two central push points** — `executeCommand` and
  `pushCompletedCommand` in `editorStore.ts` — not at the 14 individual call sites. Every existing
  and future document-pair command is billed by construction; a new selection op cannot be added
  without accounting because no call site opts in.
- `documentStats.ts` uses the real `Float32Array` byte length for the live selection, and keeps
  `MASK_BYTES_PER_PIXEL = 1` for layer masks, with the difference explained rather than unified.
- Tests: the rule (introduce / chain / non-selection / redo), a history test proving a stack of
  large selections now actually trims, and a fail-closed guard that a document-pair command reaching
  history without selection accounting is detected.

---

## Stage B — `.gimpshop` and `.ora` save is lossy for semi-transparent pixels

### Verified, in a real browser, on the encoded bytes

`encodeProjectPixels` (`src/lib/project/gimpshop.ts:401`) and its OpenRaster twin
(`src/lib/project/openRaster.ts:1170`) both call `encodePixelsToBlob(pixels, { format: 'png' })`,
which for PNG goes `putImageData` → `convertToBlob` (`src/lib/export/exportFormats.ts:363-372`). A 2D canvas
stores premultiplied 8-bit, so straight-alpha RGB is quantized by α on the way in and unquantized on
the way out.

Measured in Chromium by decoding the produced PNG's IDAT directly — not through a canvas, so the
readback cannot be blamed — **25 of 33 straight-alpha samples came back wrong**:

| in (straight RGBA8) | out of the PNG |
|---|---|
| `200, 100, 37, 1` | `255, 0, 0, 1` |
| `255, 128, 1, 1` | `255, 255, 0, 1` |
| `17, 233, 91, 1` | `0, 255, 0, 1` |
| `200, 100, 37, 3` | `170, 85, 0, 3` |

The error is bounded by ≈ `255 / (2α)`: ±1 code value at α = 128, ±4 at α = 32, ±16 at α = 8, and
total colour destruction below that. Soft brush edges, feathered masks and anti-aliased text edges
live exactly in that band.

The finding's correction is confirmed: the **decode side is clean**. Project layers decode through
`createImageBitmap(…, { premultiplyAlpha: 'none' })` and upload straight to WebGL
(`src/ui/canvas/hooks/useDocumentIO.ts:549`), so the loss is one-time on save, not compounding.

### What lands

- `src/lib/export/pngWriter.ts` — an exact 8-bit RGBA PNG writer (IHDR/IDAT/IEND, adaptive
  per-scanline filtering, `zlibSync` from the fflate dependency the project archive already uses).
  No canvas anywhere on the path, so the bytes written are the bytes handed in.
- Both project writers use it.
- **The export path too, which is beyond the finding and is flagged as such.** `encodePixelsToBlob`
  is the same encoder, so an unscaled transparent PNG export had the identical defect. Having built
  and proved the writer, shipping a knowingly lossy encoder on the most common transparent-save path
  is not defensible, so that path uses the writer as well. Scaled exports still go through the
  canvas: there the premultiplied step is intrinsic to the resample, not gratuitous. Verified in
  Chromium on the produced bytes — 0 of 36 pixels changed, and the file came out **smaller** (106 B
  against the canvas encoder's 207 B on the same input).
- Tests: a straight-alpha fidelity test asserting byte equality across the α sweep above (the seam
  the finding calls untested), driving the **production** encoder with no test seam, decoded with
  pngjs. It first asserts that the pixels under test really are ones a premultiplied encoder would
  damage, so the comparison cannot pass vacuously; re-running it against a deliberately
  premultiplying encoder turns it red.

---

## Stage C — GPU-truth verification gap

### Verified

`src/engine/shaders/blend.parity.test.ts` and `blendIf.parity.test.ts` are carefully built — the
epsilon is modelled term by term and asserted from both sides. But their pixel assertions sit behind
`describe.skipIf(parityGl === null)`, and the whole suite runs in a Node environment with no WebGL,
so **they have never executed**. The files export `BLEND_PARITY_CASES`, `PARITY_EPSILON` and
`runBlendParity` "so a browser-side runner can drive the identical table" — that runner was never
written. Meanwhile `blendModeGLSL` ships 39 `f` branches whose only real pixel proof is
`tests/e2e/color-erase.editor-canary.spec.ts`.

### What lands

- The harness moves out of the test files into `src/engine/shaders/blendParityHarness.ts` and
  `blendIfParityHarness.ts` — importable both by vitest and by a Playwright page, which serves raw
  `/src/**.ts` through Vite (the pattern `tests/e2e/lut3d.parity.browser.spec.ts` already uses).
  Nothing in the app imports them, so they add no shipped bytes; the bundle gate confirms it.
- `tests/e2e/blend.parity.browser.spec.ts` — runs every case on real Chromium WebGL2 with
  `EXT_color_buffer_float`, against the same epsilon, plus the "not two zeroes agreeing" assertion.
- The case table grows from 4 modes to **18** — every mode whose CPU reference is a closed form with
  no branch cliff and no `safe_div`. Modes built on division near zero (Dodge / Burn / Divide /
  Vivid light), the component/LCh family, Hard mix's step, and Dissolve's hash stay out **by the same
  standard the original four were let in by**, and the exclusions are pinned so a later sweep cannot
  quietly inherit an epsilon built for other modes.

### What running the never-run assertions immediately found

The epsilon model was wrong, in the direction that matters. `OUTPUT_QUANTIZATION` was `2 ** -12` —
half a binary16 step — on the assumption that the RGBA16F write rounds to nearest. It does not:
Chromium returned `0.735840` where the reference had `0.736310`, and `0.735840` is the **lower**
neighbour; `0.736328` is nearer by a factor of 26. The write truncates toward zero, so the dominant
term is a full step and the model had been 2× optimistic for as long as it went unrun. Corrected to
`2 ** -11`, with `EPSILON_HEADROOM` lowered 3 → 1.5 on the ground that a measured term needs margin
for driver variation, not for model error.

A second correction follows from the wider table: several admitted modes deliberately do not clamp,
so a composited value can leave [0, 1], where binary16's step doubles per binade. `parityTolerance`
scales the epsilon by the binade — identical to the flat epsilon for every displayable value — and
the browser spec separately requires every in-range case to clear the unscaled epsilon on its own,
so the scaling cannot quietly do the work. Measured across 90 cases: worst 7.55e-4 (linear light, a
result of 1.2595), worst in-range 4.72e-4, median 4.8e-5, against a 1e-3 epsilon.

---

## Stage D — `recipes.ts` is a 3,123-line god module

### Verified

3,123 lines holding, in one file: recipe/step/task-pack types, the built-in recipe table, stats and
label helpers, a 330-line markdown renderer, validation and four JSON parsers, `localStorage`
persistence, eleven JSON wire schemas, the agent command schema and its examples, the designer-loop
task packs, the agent playbook, the agent capability table, and the LLM tool manifest. **42 non-test
value importers** pull the whole body to reach any one of them.

### What lands

The file splits along the seams above into **13** `src/lib/automation/recipe/` modules, each named
for what it holds. `recipes.ts` remains as a re-export barrel so no importer breaks in the same
commit that moves the code, and then every importer is repointed at the specific module it needs —
**zero files import the barrel** afterwards. Behaviour is pinned before the move: the schemas, the
markdown, the playbook and the capability table are all serializable, so a pin over their exact
output (831 kB, including the exact validation and parse error strings) makes the split provable
rather than asserted. The pin went through the split byte-identical.

Two consequences, both handled rather than absorbed:

- The bundle gate's `src/lib/automation/recipe/recipes.` entry-fence would have been left guarding an
  orphan barrel while the catalog itself walked into the entry chunk under any of the thirteen new
  names. All thirteen are now fenced by name.
- The split costs **+2.06 kB gzip** of install-time bytes for zero new code. That was chased down
  before it was priced in: it is *not* per-chunk overhead (naming the catalog back into one chunk
  took the build 66 → 62 chunks and moved 0.03 kB) and *not* the ten small internal symbols the split
  had to promote to cross-module exports. It is the module boundaries themselves — what Rollup could
  shake as one file is now thirteen. Precache repriced 1116 → 1118 kB with that written down.

---

## Stage E — "The automation subsystem has become a second application"

### Verified exactly

| | files | lines |
|---|---|---|
| `src/ui/**` | 475 | 163,881 |
| `src/ui/automation/**` | 228 | 84,900 |
| `src/ui/canvas/**` | 91 | 31,065 |
| `src/lib/automation/**` | 556 | 168,223 |

51.8 % of `src/ui` and 2.73× `src/ui/canvas`. Every number in the finding is right.

### But it is a measurement, not yet a defect — except in one place, where it is

The subsystem costs **no install-time bytes it has not already paid for**: Agent Run ships as an
on-demand segment under its own `ON_DEMAND` fence, and the boot/precache fences in
`scripts/check-bundle-budget.ts` are measured and enforced. Proportion alone is not a bug, and this
milestone will not manufacture one.

Where the proportion *does* cause a concrete defect is the test gate. `vitest.config.ts` gates
`src/ui/**` as a single aggregate at 15 % statements / 40 % functions. More than half of that glob is
automation. The editor UI's own floor is therefore diluted by a subsystem that dwarfs it: automation
coverage can rise while canvas and panel coverage falls, and the gate stays green. That is the
finding's proportion turning into a real loss of signal.

### What lands

- The `src/ui/**` threshold splits into `src/ui/automation/**` and `src/ui/!(automation)/**`, each
  with its own **measured** floor, established the way the existing UI floor was — run coverage,
  read the number, round down. Measured 2026-08-19:

  | glob | files | statements | branches | functions |
  |---|---:|---:|---:|---:|
  | `src/ui/**` | 261 | 46.15% | 78.48% | 55.55% |
  | `src/ui/automation/**` | 115 | 60.81% | 78.32% | 70.92% |
  | everything else | 146 | 34.24% | 78.74% | 42.60% |

  Automation is nearly twice as well covered as the editor's own UI, and outweighs it — which is
  exactly how a single aggregate at 15/40 could stay green while the canvas and panels regressed by
  nineteen points. Floors: 60/78/70/60 and 34/78/42/34, neither lower than the aggregate it splits,
  with the aggregate kept as a backstop. The negation glob was verified to be honoured by vitest (set
  to an impossible value; the run named it) rather than assumed.
- `docs/ARCHITECTURE.md` describes automation as its own application boundary with its own contract,
  because at 52 % of the UI it is no longer honest to present it as a feature panel.
- The measurements above are recorded so the next audit compares against a number rather than
  re-deriving one.

---

## Acceptance

- `npm run typecheck`, `npm run build`, `npm test`, `npm run docs:check` green.
- Stage B's fidelity test fails on the current canvas encoder and passes on the new writer — proven
  by running it both ways, not by assertion.
- Stage C's browser spec actually executes its pixel assertions (a skipped run is a failed stage).
- Stage A's guard is proven to fail closed by removing the accounting and watching it go red.
- The editor-command catalog pin and the menu-tree pin stay unchanged: no stage here touches menus.
- **Bundle gate green — and the plan's expectation about it was wrong, so it is corrected here
  rather than quietly met.** Stage C's harness modules cost nothing, as planned: neither appears in
  any chunk, because nothing in the app imports them. Stage B's writer cost 1.49 kB of boot on first
  measurement; making every caller load it with a dynamic import took it out of the modulepreload set
  (7 preloads → 6) and recovered 1.02 kB of that. What could not be recovered is 0.22 kB of boot
  (0.11 for the selection accounting, which is boot-resident because history push is; 0.11 for the
  export branch) and the 2.06 kB Stage D costs in precache. Both fences were repriced — boot 521 →
  522, precache 1115 → 1118 — with per-item measurements and the rejected alternatives recorded in
  `scripts/check-bundle-budget.ts`, which is what that file's own rule demands.

## One recorded follow-up withdrawn

`scripts/check-bundle-budget.ts` carried an identified follow-up from IMP53: move
`KEYBOARD_SHORTCUT_SECTIONS` (~1 kB of help-dialog copy) out of boot, since "its only non-test
consumer is MenuBar, which is lazy". **MenuBar is not lazy** — `dist/assets/index-*.js.map` lists
`src/ui/layout/MenuBar.tsx` among the entry chunk's own sources. The split was implemented anyway to
measure it: boot went 522.12 → 522.24 kB, i.e. 0.12 kB **worse**, and it was reverted. The note is
now a withdrawal carrying that measurement.
