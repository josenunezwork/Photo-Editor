# IMP32 — Parameterised, previewable photo actions

**Status:** ✅ shipped 2026-08-12 (see PLAN.md § IMP32 closeout); the on-canvas preview is a
recorded deliberate deferral, not unfinished work. Original in-progress note follows: 🔵 — parameters, dialog, history labels, and the headless path shipped;
on-canvas preview deferred (see §Preview)
**Answers:** J1 #3 — "The parameters *are* the craft."
**Effort:** L · **Sequencing:** first; IMP33 (pen anchors) is serial after this one because both
touch `CanvasView.tsx` and `MenuBar.tsx`, and because the two together consume the whole precached
byte headroom.
**Source:** `.codex/j1-response-plan.md` §3.1, with the corrections below already folded in.

---

## The complaint, exactly

The 25 photo actions are destructive one-shot CPU filters with **fixed** parameters, no dialog, no
preview, and they ignore the active selection. The documented workaround is "duplicate the layer and
use layer opacity". A senior operator reads that as: the software made the aesthetic decision and
will not tell you what it was. Denoise at `h = 32` is a judgement, not a constant.

## What ships

A generic, descriptor-driven parameter dialog with live canvas preview, covering 21 filters. Adding
a parameter to a filter must remain a one-line change to a table — this milestone fails if it grows
21 bespoke dialogs.

---

## Ground truth (verified against the tree at `4073fc8` + the J1 fixes)

Read these before writing anything; several are not what the review assumed.

| Fact | Where | Why it matters |
| --- | --- | --- |
| `WHOLE_LAYER_FILTERS` has **22** entries, keyed by method name (`adaptiveEqualize`, `dehazeImage`, …), not an array with `id` fields | `src/ui/canvas/pixelOps/wholeLayerFilterRegistry.ts:66` | The "25" in the manual is a *different set* |
| `AUTOMATION_PHOTO_ACTIONS` has **25** entries | `src/lib/automation/recipe/recipes.ts:62` | 22 whole-layer + `content-aware-fill`, `match-color-to-below`, `extract-palette`, which run through separate runners |
| `WholeLayerFilterSpec` is `{ process, label, successMsg, noLayerMsg, workingEdge? }` | `wholeLayerFilterRegistry.ts:31` | The extension point. `process: (img: CarveImage) => CarveImage` — parameters are currently closed over in the literal |
| `applyWholeLayerFilter(spec, image)` owns the working-edge downsample/resample and **copies source alpha back byte-exact** | `wholeLayerFilterActions.ts:43` | Preview must go through this, not around it |
| `createWholeLayerFilterActions(run)` binds the table to one runner | `wholeLayerFilterActions.ts:71` | Signature changes here reach every filter at once |
| `commitWholeLayerPixelOpTransaction` is a strict synchronous transaction: checked copy → upload → full-buffer readback verify → checked copy → publish, **with no await or event yield** | `src/ui/canvas/wholeLayerPixelOpTransaction.ts:76` | Do not restructure it. See correction 2 |
| `EditorCommandParamSpec` already exists: `boolean` / `color` / `enum` / `number{integer,min,max}` | `src/lib/automation/recipe/editorCommands.ts:52` | **Do not invent a new descriptor type** |
| `EDITOR_COMMAND_PARAMETERS_V1` is the vetted headless-parameter table, keyed by pinned command id; Color Range is its only current entry | `editorCommands.ts:270` | This is the correct home for photo-action parameters |
| The `apply-photo-action` recipe step schema is `required: ['type','action']`, `additionalProperties: false`, action constrained to the `AUTOMATION_PHOTO_ACTIONS` id enum | `recipes.ts:1170` | **Must not change.** See correction 3 |
| `agentExecutionPolicy` gates on `step.action` alone | `src/lib/automation/agent/agentExecutionPolicy.ts:261` | Any `params` on that step would ride past policy unvetted |
| Autosave snapshots pixels into `resourceCheckpointRef` on a signature change | `src/ui/canvas/CanvasView.tsx:1741, 2517, 4065` | See correction 4 — this is the data-corruption path |

### Precached byte headroom

**12.70 kB** as measured 2026-08-12 (`install-precached 1067.30 / 1080.00`). This milestone is
budgeted at **≤ 4.0 kB**. Measure with `npx vite-node scripts/check-bundle-budget.ts` at the tip, not
at the end. If it goes red, the lever is `await import()` of the dialog — *not* raising the fence.

---

## Four corrections that are load-bearing

These are the reasons the naive design fails. Two of them shrink the work.

### 1. Scope is 21 of 22, and the number in the manual is a different set

21 filters gain parameters. `equalizeImage` declares `params: []` — global histogram equalization has
nothing to tune, and giving it a dialog with no controls is worse than no dialog. The three
non-whole-layer actions (`content-aware-fill`, `smooth-fill`, `match-color-to-below`,
`extract-palette`) are **phase 2** and out of scope here; they have their own runners, and two of
them are selection-scoped already.

Update `docs/manual/filters.md` to state both counts and why they differ. The current text says 25
and implies one set.

### 2. Do not touch the commit transaction, and do not promise cheaper history

The plan proposed swapping `uploadPixelsToLayer` for `applyImageRegion` + `planLayerTileHistory` so a
selection-clipped edit would cost less history — while also promising
`commitWholeLayerPixelOpTransaction` stays untouched. **Those are mutually exclusive.** That
transaction owns the whole commit shape and its no-yield guarantee is a correctness property, not a
style choice.

**Clip the pixels; keep the full-layer verified transaction.** Same user-visible result, one blocker
removed, no history-cost claim to defend.

### 3. Parameters must NOT reach the recipe step schema

Tempting and wrong. `apply-photo-action` is the shape provider-authored plans travel in, and
`agentExecutionPolicy.ts:261` vets `step.action` only. Adding `params` there would:

- hand a provider per-pixel parameter authority with no policy vetting;
- trip `AGENTS.md`'s "new agent authority requires an ADR first";
- falsify `docs/CAPABILITY_MATRIX.md`'s "no parameter tokens" claim about `batchRecipe`.

Parameters reach pixels through **the human dialog** and through **`EDITOR_COMMAND_PARAMETERS_V1`**,
which is the existing audited path with its own refusal semantics ("every declared parameter is
required, and an out-of-range value is refused rather than clamped"). Recipes continue to invoke
photo actions at their defaults, exactly as today. A recipe that wants tuned parameters is a separate
milestone and needs an ADR.

### 4. Suppress autosave while a preview is live

The preview calls `copyLayerChecked`, which changes `resourceCheckpointSignature`. The autosave timer
at `CanvasView.tsx:4065` will then snapshot **preview-modified pixels** into `resourceCheckpointRef` —
the buffer replayed after WebGL context loss. Preview pixels would silently become the document with
no history entry and no user action.

Required: a `previewActiveRef` checked before `captureResourceSnapshot`, **and** a context-lost branch
that refuses to restore from a checkpoint captured during a preview rather than attempting it. Both,
not either.

---

## Design

### Data model

Extend the existing spec rather than adding a parallel one:

```ts
// src/ui/canvas/pixelOps/wholeLayerFilterRegistry.ts
export interface WholeLayerFilterSpec {
  /**
   * Now takes resolved parameters. A spec with no params receives `{}` and must ignore it, so
   * `process` stays a pure (image, params) -> image function for every entry.
   */
  process: (img: CarveImage, params: EditorCommandParameters) => CarveImage;
  label: string;
  successMsg: string;
  noLayerMsg: string;
  workingEdge?: number;
  /** Empty array = no dialog, runs immediately (today's behaviour). */
  params: readonly EditorCommandParamSpec[];
  /** Defaults, one per declared param. Byte-identical to today's hardcoded literals. */
  defaults: EditorCommandParameters;
  /**
   * Whether the filter may be clipped to the active selection. Opt-in per filter: a global
   * histogram operation clipped to a region produces a visible seam, which is a bug not a feature.
   */
  selectionClippable?: boolean;
}
```

Reuse `EditorCommandParamSpec` and `EditorCommandParameters` verbatim from
`src/lib/automation/recipe/editorCommands.ts`. **Do not define a `PhotoActionParamSpec`.** The four
kinds already cover every parameter in the catalog, the validator is written and tested, and reusing
it is what makes the headless path free.

Put the descriptor table in a new leaf module `wholeLayerFilterParams.ts` if the registry file grows
past ~400 lines; otherwise inline it. Either way the registry stays the single source.

### Defaults come from today's literals, unchanged

Every default is the value currently closed over in the `process` literal — e.g. `denoiseImage` keeps
`{ patchRadius: 2, searchRadius: 5, h: 32 }`. Cross-check each against the "Fixed settings" column of
`docs/manual/filters.md`; where they disagree, **the code is right and the manual gets corrected**.

### Ranges

Each range is a judgement and must be justified in a comment next to it — the `workingEdge` comment
block in the same file is the model to follow. Two hard rules:

- A range must not admit a value that blows the work budget. `workingEdge` bounds the *resolution*,
  not the *window*: `searchRadius: 40` at the cap is still minutes. Where a parameter multiplies the
  inner loop, cap it so the worst legal combination stays near the same ~2e8-iteration budget the
  existing caps target, and say so in the comment.
- Integer-valued parameters declare `integer: true`. A fractional patch radius is a silent bug.

### Dialog

One `PhotoActionDialog.tsx`, exported from the already-lazy `src/ui/dialogs/menuBarDialogs.ts`
barrel — that barrel is MenuBar-exclusive by its own doc comment, which is exactly this case. It
renders controls from the descriptor:

| Kind | Control | Existing component |
| --- | --- | --- |
| `number` | `Slider` + scrubbable numeric field | as `SelectionAdjustDialog` |
| `enum` | `ToggleGroup` (≤ 3 options) or `Select` | as `ExportDialog` |
| `boolean` | checkbox | existing |
| `color` | colour swatch | existing |

Footer: **Reset to defaults** (disabled at defaults), **Cancel**, **Apply**. A result-guide line
restating the settings, matching the `SelectionAdjustDialog` idiom. Reduced-motion respected.

### Preview

> **DEFERRED 2026-08-12, deliberately.** Everything else in this milestone shipped; this did not.
>
> The design below is sound and stays as written. The reason it is not built is that **it cannot be
> verified in this repo's harness.** The preview path runs through `deferHeavyWork`, which waits two
> animation frames — and `requestAnimationFrame` does not fire in the hidden 0×0 preview pane the
> browser tooling here provides, so neither the preview nor its restore-before-commit can be
> exercised. Meanwhile the hazard it carries is the autosave/`resourceCheckpointRef` collision in
> correction 4: get it wrong and preview pixels silently become the document after a WebGL context
> loss, with no history entry and no user action.
>
> An unverifiable feature whose failure mode is silent data corruption is not a good trade for an
> enhancement. The dialog already answers J1's complaint — the parameters are adjustable, bounded,
> and recorded in History. Build this when there is a harness that can run it: a Playwright lane
> with a real viewport, where the two-frame yield resolves and the restore path can be asserted.
>
> Do not implement it from this spec without that lane.

**On the real canvas through the real WebGL2 path.** Never a canvas2d thumbnail — that would be both
a guardrail violation and a lie about the result.

```
debounce(~120ms) after a control settles
  → readback active layer
  → applyWholeLayerFilter(spec, image, params)   // same working-edge bound as the commit
  → uploadPixelsToLayer                          // preview only; NOT the transaction
```

Four invariants:

1. `previewActiveRef` is set for the whole preview lifetime (correction 4).
2. **Apply restores the original pixels first, then runs the untouched
   `commitWholeLayerPixelOpTransaction` from the pristine source.** The preview must be structurally
   incapable of becoming the commit — a preview upload is not a verified transaction and must never
   be published as one.
3. Cancel, Escape, and unmount all restore the original and clear the ref. Test all three; the
   unmount path is the one that gets missed.
4. No history entry, no dirty flag, no revision bump during preview.

Preview at the working-resolution cap is honest and is what makes this affordable: the committed
result at or below the cap is byte-identical, and above it the preview is exactly what the commit
will produce, because both go through `applyWholeLayerFilter`.

### Selection clipping (opt-in, `selectionClippable`)

Where declared, clip the *result* to the selection mask with fractional coverage, matching how effect
nodes clip. The layer readback, the process call, and the transaction all stay whole-layer. Filters
whose output depends on global statistics (`equalizeImage`, `adaptiveEqualize`, `retinexImage`,
`quantizeColors`, `ditherImage`, `pixelArtImage`) must **not** declare it: clipping them produces a
seam at the selection boundary, and shipping that would be a worse defect than the one being fixed.
State this rule in the spec comment, not just here.

### Menu and headless surface

- Menu items for the 21 gain the Unicode ellipsis (`…`) — they now open a dialog. This is
  `check-ui-contract` rule 2 territory; use `…`, never three dots.
- Each gains an entry in `EDITOR_COMMAND_PARAMETERS_V1` keyed by its pinned command id, derived from
  the same descriptor table. **Derived, never hand-copied** — the file's own comment explains why
  (drift in both directions, silently). Add a test asserting the two stay in sync.
- `editorCommandCatalogPin.ts` regenerates. Read the pin diff and confirm **no `id` moved**; only
  parameter metadata should appear.

---

## Files

| Path | Exists | Change |
| --- | --- | --- |
| `src/ui/canvas/pixelOps/wholeLayerFilterRegistry.ts` | yes | `params` / `defaults` / `selectionClippable` on the spec; `process` takes params; 21 entries populated |
| `src/ui/canvas/pixelOps/wholeLayerFilterParams.ts` | **new** | Descriptor table + range justifications, if the registry outgrows one file |
| `src/ui/canvas/pixelOps/wholeLayerFilterActions.ts` | yes | Thread params through `applyWholeLayerFilter` and `createWholeLayerFilterActions` |
| `src/ui/dialogs/PhotoActionDialog.tsx` | **new** | The one generic dialog |
| `src/ui/dialogs/menuBarDialogs.ts` | yes | Re-export it |
| `src/ui/canvas/CanvasView.tsx` | yes | Preview lifecycle, `previewActiveRef`, autosave suppression, context-lost refusal |
| `src/ui/layout/MenuBar.tsx` | yes | Open the dialog; `…` on 21 labels |
| `src/lib/automation/recipe/editorCommands.ts` | yes | 21 `EDITOR_COMMAND_PARAMETERS_V1` entries, derived |
| `src/lib/automation/recipe/recipes.ts` | yes | **No change.** Named to make that explicit |
| `docs/manual/filters.md` | yes | Parameters replace "Fixed settings"; state the 21/22/25 split |
| `docs/USER_GUIDE.md`, `README.md` | yes | "no dialog, no preview" claims are now false |
| `AGENTS.md` | yes | Only if the guardrail list needs the "params never reach a recipe step" rule stated |

---

## Verification

**Replace the 22 byte-golden fixtures with the stronger invariant.** Golden fixtures for CPU filter
output are expensive to maintain and prove less than this:

```ts
// For every filter: running it at its declared defaults must be byte-identical to
// the result before this milestone. That is the whole no-regression claim, and it
// holds without storing a single fixture image.
expect(spec.process(fixture, spec.defaults)).toEqual(legacyProcess(fixture));
```

Keep `legacyProcess` as a frozen copy of the pre-IMP32 literal for the duration of the milestone,
then delete it in the final commit with the assertion converted to a stored hash.

Also required:

- Every declared param has a default; every default's type matches its descriptor kind; every number
  default sits inside `[min, max]`. One table-driven test over all 21.
- `EDITOR_COMMAND_PARAMETERS_V1` matches the registry descriptors exactly (both directions).
- Out-of-range headless values are **refused, not clamped** — the existing Color Range semantics.
- Preview does not create history, dirty state, or a revision bump.
- Cancel / Escape / unmount each restore original pixels.
- Autosave does not capture during preview (assert on `previewActiveRef`, and assert the context-lost
  branch refuses).
- `apply-photo-action` recipe steps still validate and still run at defaults; the step schema is
  byte-unchanged. Assert `additionalProperties: false` is still present.
- A `selectionClippable: false` filter ignores an active selection.

Gates: `npm run typecheck` · `npm run build` · `npx vitest run` · `ui:contract:check` ·
`docs:check` · `check-bundle-budget` (**≤ +4.0 kB precached**).

In-browser: apply one bounded filter with a non-default parameter, confirm the preview matches the
committed result, and confirm Undo restores exactly. GLSL is not involved, but the readback/upload
path is, and it only exists in a real browser context.

---

## Out of scope

Phase-2 runners (`content-aware-fill`, `smooth-fill`, `match-color-to-below`, `extract-palette`);
parameters in recipe steps (needs an ADR); per-filter bespoke UI; cancelling a running filter; making
photo actions non-destructive.

## History labels record non-default parameters

**DECIDED 2026-08-12 (owner call): yes.**

A photo action is destructive — it bakes pixels, and `Cmd+Z` is the only way back. A History stack
that reads `Denoise · Denoise · Denoise` is unreadable a week later, and the parameters are precisely
the judgement the operator made. That is the whole complaint this milestone answers, so hiding the
values in the one place the app keeps a record of decisions would be self-defeating.

**Rule, exactly:**

- **All parameters at their defaults → the bare label**, unchanged from today: `Denoise`. This keeps
  every existing recipe run, agent run, and test producing byte-identical history text.
- **Any parameter off its default → append only the changed ones**, in descriptor order, as
  `label (name value, name value)`: `Denoise (h 48)`, `Surface Blur (radius 8, sigma 45)`.
- **Numbers render at the precision the descriptor implies** — `integer: true` prints no decimal
  point; a float prints the minimum digits that round-trip. `h 48`, not `h 48.0` or `h 48.00000001`.
- **Booleans render as the bare parameter name when true and are omitted when false**, since a false
  non-default is already implied by its absence being wrong — instead print `no monochrome` for an
  off-by-default-on flag. Prefer wording a reader can scan, not a serialization.
- **Cap the suffix.** More than three changed parameters prints the first three and `+N more`. A
  history row is one line; an unbounded label would either wrap or truncate mid-word.

**Three implementation constraints, each a real hazard:**

1. **The default path must be byte-identical.** Assert it: a run at defaults produces exactly the
   string it produces today. This is what keeps the change invisible to existing tests, recipe run
   reports, and the agent journal.
2. **Use the descriptor's `name`, not a prose label.** The name is already the audited identifier in
   `EDITOR_COMMAND_PARAMETERS_V1`; introducing a second display vocabulary means two things to keep
   in sync and a translation table to drift.
3. **The History panel's search indexes labels.** That is a feature here — `h 48` becomes findable —
   but check the row's truncation behaviour at the narrow dock width (240 px) before shipping, and
   confirm the label still reads usefully when clipped. The parameter suffix must not push the
   action name itself out of view; if it would, the suffix is what gets elided.

Applies to the History entry only. `successMsg` toasts stay as they are — a toast is a confirmation,
not a record.
