# QR2 — PropertiesPanel sibling sections, VectorSection first

Status: ⚠️ **lane 1 (VectorSection) shipped 2026-09-01**; lanes 2 (LayerPositionSection) and 3
(TextEditorSection) remain pre-audited but unstarted, and stay opportunistic per ADR 0068. The
lane-1 DEVIATION records below carry the empirical reader set — **eleven** readers, where grep
found one. ADR 0068 §2 named these as the panel's accidental-accretion margin,
movable "whenever a feature lane next touches them." This spec exists so that when a lane is next in
the neighbourhood it has a pre-audited path — **not** as standalone scheduled work.

## Correction to ADR 0068 (recorded, and the ADR is amended in the same commit)

ADR 0068 §2 described these sections as "self-contained store-connected siblings whose only parent
thread is a boolean-and-callback pair." The audit says that is **true in shape but an undercount in
fact**:

| Section | Current lines | Parent thread (actual) |
|---|---|---|
| `VectorSection` | 2658–3001 (~344) | **one prop**: `layer`. Call site `:837`. |
| `LayerPositionSection` | 1612–2068 (~457) | **four props** — `handoffOpen`, `hasSelection`, + callbacks. Rendered *inside* a parent-owned `<InspectorDisclosure id="position">` (`:1290-1309`). |
| `TextEditorSection` | 2095–2648 (~554) | **five props and TWO disclosure pairs** — the widest seam, furthest from the ADR's stated shape. |

So the ADR's claim holds for VectorSection, is close for LayerPositionSection, and is wrong for
TextEditorSection. Do the pilot first and re-price the rest from what it teaches.

## Order (non-negotiable)

**VectorSection → LayerPositionSection → TextEditorSection.** Stop after any one.

## Lane 1 — VectorSection (S, the pilot)

Move `:2658-3001` to `src/ui/panels/properties/VectorSection.tsx`; call site `:837` becomes an
import. Known work beyond the move:

- `TooltipButton` (`:3193`) and `InspectorInlineDisclosure` (`:230`) are used on **both** sides of
  the seam and must be lifted to a shared module (e.g. `properties/inspectorPrimitives.tsx`) rather
  than duplicated — duplicating them recreates exactly the smell QR1b removed.

## Lane 2 — LayerPositionSection (M, only if lane 1 was clean)

The parent-owned `<InspectorDisclosure id="position">` wrapper **must stay in the parent**; the e2e
canary drives it (`tests/e2e/editor-canary.spec.ts`). Moving the wrapper breaks the canary — moving
only its contents does not.

## Lane 3 — TextEditorSection (M, and the one to skip if in doubt)

Five props and two disclosure pairs. A lane tempted to "clean this up" by lifting the disclosure
state into a store is proposing a **different, larger change** — that is not this spec. Either move
it with the five-prop seam intact, or leave it.

## Mandatory first step — the scanner audit (ADR 0068 §4.2)

Grep finds exactly **one** source-text reader: `properties/lutImportBoundary.test.ts:5` (reads
`PropertiesPanel.tsx` and pins the LUT-import call site). **That count is a grep count, and the
ADR's own history records grep undercounting by up to 4× on files of this class** (2 named → 4
assumed → **8 real** on `AgentRunWorkspace.tsx`).

Before any code moves: `chmod 000 src/ui/panels/PropertiesPanel.tsx`, run every candidate suite,
record which fail with `EACCES` — that is the true reader set. Restore `0644`. Rewrite any class-B/C
reader **before** moving code, each proven by two-direction mutation. If the LUT boundary test is
the only reader, say so with the empirical evidence, not the grep.

## Ownership

`src/ui/panels/PropertiesPanel.tsx` · `src/ui/panels/properties/**` (new files) · the scanner tests
you rewrite · `docs/adr/0068-deliberate-largeness.md` (the §2 correction above) ·
`.codex/qr2-properties-panel-sections.md` · PLAN.md.

## Acceptance

- Rendered output byte-identical: snapshot the accessible tree of the moved section before/after.
- Empirical reader set recorded; every class-B/C rewrite mutation-proven.
- `editor-canary` e2e green (lane 2 especially).
- lint **0/0** · typecheck · build (bundle: this may move bytes between chunks — quote before/after
  and do not reprice budgets silently) · docs:check · file-scoped vitest green.
- **The win is stated as "the panel's editing-session core is now legible without scrolling past a
  self-contained section" — never as a line count.** ADR 0068 §4.5 binds.

## Lane 1 DEVIATION records — qr2-vector-section (2026-09-01)

- **DEVIATION — the empirical reader set is eleven, not four.** Before any source move,
  `PropertiesPanel.tsx` was changed from mode `0644` to `000` and fifteen candidate suites were run
  individually. Eleven failed with `EACCES`: the three direct `PropertiesPanel.*` render suites,
  `properties/lutImportBoundary.test.ts`, `scripts/check-ui-contract.test.ts`,
  `scripts/gemini-model-literal.test.ts`, `model/toolRegistry.contract.test.ts`,
  `agentRunRollback.test.ts`, `agentProjectFanOutBoundary.test.ts`,
  `localSegmentationAcceptedStore.test.ts`, and `providerRecipientCopy.test.ts`. Four controls stayed
  green: `check-bundle-budget.test.ts` and the three `PanelDock.*` suites. Permissions were restored
  to `0644` immediately after the probe. The original eight-file grep candidate set therefore
  undercounted seven recursive source readers.
- **DEVIATION — no class-B scanner needs a pre-move rewrite.** The seven newly discovered
  source-text readers are class-A recursive walkers over production `src/**`, so the destination
  remains inside each scanner's universe. The one class-C reader,
  `properties/lutImportBoundary.test.ts`, pins a dynamic LUT import that remains parent-local and
  must stay pointed at `PropertiesPanel.tsx`; widening it to a source union would weaken locality.
  The other three `EACCES` failures are runtime module imports, not scanners. All four direct readers
  passed after mode restoration (4 files / 22 tests).
- **DEVIATION — the pre-move seam and accessible output were measured and pinned.** The parent was
  4,292 lines before the move; the live section has one `layer` prop and four store subscriptions.
  Audit also found an unpriced shared dependency: `TextActionButton` is used by both the vector
  section and parent-resident sections. A focused owned test snapshots the vector subtree's static
  accessible text plus DOM-ordered roles, names, values, and ARIA/disabled states. Mutating the
  section's `Fill` label made both its text and button-name projections fail; restoring the parent
  byte-for-byte returned the pin green. These measurements establish the seam and proof surface;
  line count is not the claimed benefit.
- **DEVIATION — the advertised shared-primitives seam was wrong, but its no-duplication ruling was
  preserved.** `VectorSection` uses neither `TooltipButton` nor `InspectorInlineDisclosure`; the
  actual shared dependency is `TextActionButton`. The two named primitives, `TextActionButton`, and
  their common disclosure prop type now have one owner in `properties/inspectorPrimitives.tsx` as
  required. `VectorStyleToggle` and `VectorColorField` moved with the vector-only section. The
  parent-owned `InspectorDisclosure`, every disclosure wrapper, `LayerPositionSection`, and
  `TextEditorSection` remain in `PropertiesPanel.tsx`.
- **DEVIATION — source and accessible output parity are exact.** A TypeScript-AST comparison against
  the pre-move commit found identical bodies and JSDoc for `VectorSection`, its two private helpers,
  all three shared primitives, and `InspectorDisclosureProps` after normalizing only the new
  `export` keyword. The parent call site is byte-identical. The pre-move accessible-tree projection
  remained byte-identical after extraction, and the focused panel/vector/LUT suites remained green.
  Independent structural verification and adversarial review found no discrepancy, hook-order
  change, reverse dependency, or import cycle.
- **DEVIATION — lane verification stayed inside the orchestrator's suite discipline.** The final
  bounded Vitest command passed 16 files / 192 tests, including every empirical reader and control;
  lint is 0 warnings / 0 errors, and typecheck and docs:check pass. This lane did not run the full
  Vitest suite, build/bundle measurement, Playwright, or a billed live path; the serial merge
  orchestrator owns those intentionally excluded gates. It did not edit `PLAN.md`, ADR 0068, bundle
  constants, or any sibling-owned path. The delivered win is that **the panel's editing-session core
  is now legible without scrolling past a self-contained section**, not that a file lost lines.
