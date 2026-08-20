# IMP53 — Single-source tool registry

## Why

Adding a tool is a documented 14-file shotgun edit (`docs/ARCHITECTURE.md` "When adding a tool"),
and commit `021e8f0` (Magnetic Lasso) proved it empirically: 14 `src/` files touched, of which
**only three carried behaviour**. The other eleven carried *metadata about the tool* — its label,
its shortcut, its icon, its toolbar slot, which behavioural families it belongs to — restated once
per consumer.

The duplication has already produced real defects, all three of which this milestone fixes:

1. **Drift.** `TOOL_LABELS` is declared twice — `src/lib/keymap.ts:172` and `src/lib/statusBar.ts:29`
   — and the copies **disagree**: `bucket` is `'Bucket Fill'` in one and `'Bucket'` in the other.
   Nothing detects that; both compile, both are `Record<ToolId, string>`.
2. **Dead code that is still maintained.** `DEFAULT_TOOL_OPTIONS` exists twice
   (`src/state/slices/workspaceSlice.ts:98`, used; `src/state/editorStore.ts:517`, **never read** —
   `grep -c` returns exactly 1, the definition). Commit `021e8f0` dutifully added
   `magneticContrast` / `magneticSampleMerged` to the dead copy. `tsconfig.json` sets no
   `noUnusedLocals`, and there is no ESLint, so nothing complains.
3. **A shipped shortcut that does nothing.** `TOOL_SHORTCUTS.directSelect = 'A'` (`keymap.ts:115`)
   and the help-dialog row `'Direct Selection (edit path anchors)'` (`keymap.ts:329`) both ship to
   users, but `toolForKey()` has no `'a'` branch. Bare `a` is unclaimed (the `key === 'a'` at
   `keymap.ts:754` is inside the Cmd/Ctrl branch → `selectAll`), so the binding is simply missing.

The 3-tuple is the same disease: **per-tool facts have no home**, so each consumer keeps its own copy
and they rot independently.

## What "fixed" means

A new tool's *metadata* is declared **once**. Behaviour (pointer handling, cursor branch, Tool
Options controls) stays where it is — that is irreducible per-tool code, not duplication — but the
eleven metadata restatements collapse to one registry entry, and a fail-closed test makes a twelfth
copy impossible to add silently.

## Design

### `src/model/toolRegistry.ts` — the single source

A flat `TOOL_DEFINITIONS` array **in toolbar order**, each entry declaring every per-tool fact the
app restates today. `src/model` is the right home: it is the layer everything else already imports
(`@/lib`, `@/state`, `@/ui` all depend on it; the reverse never holds), and the registry is pure
data with no React and no lucide import, so it cannot drag icon components into a cold chunk.

```ts
interface ToolDefinition {
  id: string;
  /** Canonical display name: menus, command palette, tooltips, shortcut help. */
  label: string;
  /** Status-bar readout when it differs from `label` (only `bucket` today). */
  statusLabel?: string;
  /** Compact paint-status chip label; present iff the tool paints dabs. */
  paintChipLabel?: string;
  /** Shortcut-help row copy when it differs from `label`. */
  shortcutHelpLabel?: string;
  shortcut: ToolShortcut | null;
  toolbarGroup: 'essentials' | 'more';
  families: readonly ToolFamily[];
}

type ToolShortcut =
  | { kind: 'key'; key: string; shift?: boolean; exactShift?: boolean; cyclesOption?: 'marqueeShape' }
  | { kind: 'chord'; chord: string };   // platform-formatted by keymap's displayShortcut()
```

`ToolFamily` is the set of behavioural memberships that are today three near-identical but
*genuinely different* `Set<ToolId>` literals. They must stay distinct — collapsing them would be a
behaviour change:

| family | members today | consumer |
|---|---|---|
| `paint-dab` | brush, pencil, eraser, clone, heal, dodgeBurn, sponge, blurSharpen, smudge | `toolStatus.ts` |
| `brush-cursor` | the nine above **+ liquify** | `brushCursor.ts` |
| `basic-paint` | brush, pencil, eraser | `toolHints.ts` |
| `effect-brush` | dodgeBurn, sponge, blurSharpen, smudge | `toolHints.ts` |
| `selection` | marquee, lasso, wand | `toolHints.ts` |
| `direct-manipulation` | crop, transform | `contextualActionBar.ts` |

Derived exports (all computed once, frozen):

- `ToolId` — the union, from `typeof TOOL_DEFINITIONS[number]['id']`
- `TOOL_IDS` — toolbar order
- `TOOL_LABELS` (a record — MenuBar enumerates it); `toolStatusLabel(id)`, `toolShortcutHelpLabel(id)`,
  `toolPaintChipLabel(id)` as accessors rather than records, because each has exactly one consumer and
  this module is boot-critical (see the bundle note below)
- `ESSENTIAL_TOOL_IDS`, `MORE_TOOL_IDS`
- `toolsInFamily(family)`, `toolHasFamily(id, family)`
- `toolIdForKey(key, shift)` — pure bare-key dispatch; `keymap.toolForKey` wraps it for the one
  stateful case (marquee re-press cycles `marqueeShape`)

`ToolId` moves here and `src/model/EditorValueTypes.ts` **re-exports** it, so all ~16 existing
`import type { ToolId } from '@/model/EditorValueTypes'` sites keep working untouched.

### Shortcut dispatch — preserve semantics exactly

Today's `toolForKey` is not uniform, and the registry must reproduce it rather than tidy it:

- Keys with a Shift sibling (`l`, `w`, `g`, `o`, `u`, `p`) match **exactly** on the shift flag.
- Keys without one (`v`, `m`, `c`, `b`, `n`, `e`, `j`, `i`, `z`, `h`, `t`) fire **regardless** of
  shift — `if (key === 'v') return 'move'` ignores `shiftKey`.
- `clone` alone is written `key === 's' && !shiftKey`, so **Shift+S must stay unbound**. That is the
  `exactShift: true` flag, and a test pins `toolForKey('s', true, …) === null`.

`directSelect` gains `{ kind: 'key', key: 'a' }`, which is what makes the already-published `A`
binding real. It is reached only at the tail of the unmodified-key branch, after
`shouldIgnoreGlobalEditorKeymapEvent` has excluded editable targets.

`TOOL_SHORTCUTS` display strings are derived: `key` → `'V'` / `'Shift+W'`; `chord` → the existing
`displayShortcut('Cmd+T')`. All 26 current values reproduce exactly under this rule (verified
entry-by-entry against `keymap.ts:109-135`).

### Label drift — resolve by preserving behaviour, not by picking a winner

`bucket` keeps **both** strings: `label: 'Bucket Fill'` (menus, palette, shortcut help — and
therefore the pinned `tool:bucket` command) and `statusLabel: 'Bucket'` (status bar). They are
different surfaces with different width budgets; the bug was that the difference was *accidental and
undeclared*, not that it existed. Making it an explicit field means the command-catalog pin does not
move and no e2e text assertion changes. Same for the paint chip, where `heal` is `'Heal'` while its
canonical label is `'Healing Brush'`.

## Consumers rewritten to derive

| file | today | after |
|---|---|---|
| `src/model/EditorValueTypes.ts` | declares `ToolId` union | re-exports it from the registry |
| `src/lib/keymap.ts` | `TOOL_SHORTCUTS`, `TOOL_LABELS`, 26 help rows, `toolForKey` chain | all derived; `toolForKey` = registry dispatch + marquee cycle |
| `src/lib/statusBar.ts` | private `TOOL_LABELS` copy | `toolStatusLabel(id)` |
| `src/lib/toolStatus.ts` | `PAINT_TOOLS` set + `PAINT_TOOL_STATUS_LABELS` | `toolHasFamily(id, 'paint-dab')`, `toolPaintChipLabel(id)` |
| `src/lib/brushCursor.ts` | `BRUSH_CURSOR_TOOLS` set | `toolHasFamily(id, 'brush-cursor')` |
| `src/lib/toolHints.ts` | 3 sets | 3 family lookups |
| `src/lib/contextualActionBar.ts` | `DIRECT_MANIPULATION_TOOLS` | family lookup |
| `src/ui/layout/Toolbar.tsx` | `toolOrder`, `essentialsToolIds`, `moreToolIds` | `TOOL_IDS`, `ESSENTIAL_TOOL_IDS`, `MORE_TOOL_IDS` |
| `src/state/editorStore.ts` | dead `DEFAULT_TOOL_OPTIONS` | **deleted** |
| `src/lib/keymap.test.ts` | hand-copied `TOOL_IDS` literal | imports `TOOL_IDS` |

`Toolbar.tsx`'s `toolIcons: Record<ToolId, LucideIcon>` **stays in the UI layer** — it maps to React
components, which the model layer must not import. It is already exhaustive by type, and the new
contract test pins it as the single allowed exception.

## Fail-closed guards

Type exhaustiveness alone is not enough: it catches a *missing* entry, never a *second copy*. So:

1. `src/model/toolRegistry.test.ts` — ids unique; every id appears in exactly one toolbar group;
   `ESSENTIAL ∪ MORE === TOOL_IDS`; every shortcut key/shift pair is unique; `exactShift` behaviour;
   the marquee cycle flag; every `paint-dab` tool has a `paintChipLabel` and no other tool does;
   family memberships equal the six literal sets above (pinned verbatim, so a future edit to a family
   is a deliberate, visible diff).
2. `src/model/toolRegistry.contract.test.ts` — scans `src/**` for a second per-tool registry:
   any `Record<ToolId, …>` object literal or `new Set<ToolId>([…])` outside `toolRegistry.ts`, with
   a one-entry allowlist (`Toolbar.tsx`'s `toolIcons`, reason recorded inline). Fails closed with
   the registry field to use instead.
3. A regression test that `TOOL_SHORTCUTS.directSelect` is reachable: for **every** tool whose
   registry shortcut is `kind: 'key'`, `toolForKey(key, shift, …)` returns that tool. This is the
   assertion whose absence let `A` ship dead for the whole life of the Direct Selection tool.

## Acceptance

- `npm run typecheck`, `npm run build`, `npm test` green; `npm run docs:check` green.
- The editor-command catalog pin is **unchanged** (labels preserved byte-for-byte).
- Bundle gate green. **Outcome differed from this plan and the plan was wrong**: consolidation does
  not leave boot flat, because it *relocates* metadata that previously shipped twice — once in
  `editor-core` (boot) and once in `EditorChrome` (lazy) — into a single copy that lands in boot,
  since `keymap.ts` needs `toolForKey` at startup. Boot went 519.62 → 520.05 kB against a 520.00
  fence. Three shaving passes recovered 0.05 kB (recorded with numbers in
  `scripts/check-bundle-budget.ts`); the boot budget was then raised to 521 kB with the measured
  argument that file's own rule requires, including the rejected alternative that would have paid for
  it (moving `KEYBOARD_SHORTCUT_SECTIONS`, ~1 kB of help copy whose only non-test consumer is lazy,
  out of boot — deferred because it restructures an unrelated surface).
- Pressing `A` in the editor selects Direct Selection — verified in a real browser, not synthetically.
- `docs/ARCHITECTURE.md`'s "When adding a tool" checklist rewritten to the real, shorter procedure.
