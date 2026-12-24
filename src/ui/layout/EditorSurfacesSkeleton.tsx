/**
 * The editor chrome's Suspense seat.
 *
 * The five chrome surfaces (`ToolOptionsBar`, `Toolbar`, `DocumentTabStrip`,
 * `PanelDock`, `StatusBar`) all resolve from the one `lazyEditorSurfaces` chunk.
 * The tracks that hold them are not the problem: `.app-chrome` templates
 * `var(--topbar-h) var(--optionsbar-h) minmax(0, 1fr) var(--statusbar-h)`
 * and the editor `<main>` templates `var(--toolbar-w) minmax(0, 1fr) 4px <dock>px`
 * whether the chunk has arrived or not. What breaks is AUTO-PLACEMENT: a `null`
 * fallback renders no grid item, so every later sibling slides one track earlier.
 * With the rail absent the canvas stage takes the rail's column; with the options
 * bar absent `<main>` takes the options-bar row. Not a hole in a track: a shift.
 * `AppShell.test.tsx`'s editor-chrome Suspense-seat contract holds the
 * measurement that pinned it down and is what stands between the tree and a
 * return to `fallback={null}`.
 *
 * So the fix is a real element in each seat. These are decorative: no text, no
 * icon, no animation, no role, `aria-hidden` so assistive technology never meets
 * a placeholder. Each one mirrors the background and the single `border-strong`
 * edge its real surface draws, so the swap to the mounted surface changes no
 * colour — only content appears.
 *
 * Boot cost is the constraint (ADR 0068 / §Guardrails): a Suspense fallback must
 * live in the boot chunk, so this module is imported STATICALLY by `AppShell` and
 * is deliberately markup-only — no store reads, no hooks, no imports. It must
 * never be re-exported from `@/ui/layout/lazyEditorSurfaces`, which is the lazy barrel
 * this component exists to cover.
 */

/** The five editor-chrome surfaces that mount behind the lazy chunk. */
export type EditorSurfaceSeat = 'dock' | 'options' | 'rail' | 'status' | 'tabs';

/**
 * Each seat's class stack, kept deliberately parallel to the root element of the
 * surface it stands in for:
 *
 * - `options` → `ToolOptionsBar.tsx`'s `<section>`: `h-optionsbar`, `border-b`, `bg-panel-raised`.
 * - `rail`    → `Toolbar.tsx`'s `<aside>`:          `w-toolbar`, `border-r`, `bg-panel`.
 * - `tabs`    → `DocumentTabStrip.tsx`'s `<nav>`:   32px, or 48px for a coarse pointer,
 *               with `border-b` and `bg-app`.
 *               The strip is the one seat NO track reserves — it is a flex child
 *               of the canvas stage — so its height has to be stated here or the
 *               canvas grows by that height and shrinks again on mount.
 * - `dock`    → `PanelDock.tsx`'s `<aside>`:        `border-l`, `bg-panel`, and NO width.
 *               The dock's column is `panelWidth`px, which the person can drag
 *               anywhere between `PANEL_DOCK_MIN_WIDTH` and `PANEL_DOCK_MAX_WIDTH`;
 *               `--panel-w` is only its default. The real dock takes the column's
 *               width (`w-full`), so a `w-panel` skeleton would reserve 288px in a
 *               312px column and shift on mount. Stretching into the column is the
 *               whole contract here.
 * - `status`  → `StatusBar.tsx`'s `<footer>`:       `h-statusbar`, `border-t`, `bg-app`.
 */
const EDITOR_SURFACE_SEAT_CLASS: Record<EditorSurfaceSeat, string> = {
  dock: 'graphite-dock min-h-0 border-l border-strong bg-panel',
  options: 'graphite-top h-optionsbar border-b border-strong bg-panel-raised',
  rail: 'w-toolbar border-r border-strong bg-panel',
  status: 'graphite-status h-statusbar border-t border-strong bg-app',
  tabs: 'graphite-tabs h-8 min-h-8 border-b border-strong bg-app [@media(pointer:coarse)]:h-12 [@media(pointer:coarse)]:min-h-12',
};

export interface EditorSurfacesSkeletonProps {
  readonly seat: EditorSurfaceSeat;
}

/**
 * A static placeholder that holds one editor-chrome seat while its chunk loads.
 *
 * Decorative by construction: `aria-hidden` with no role and no accessible name,
 * because ARIA 1.2 prohibits naming a `role=generic` host and there is nothing
 * here worth announcing. `aria-busy` is deliberately absent — the two surfaces in
 * `AppShell` that carry it (`AgentWorkspaceLoadingSurface`,
 * `CreativeStudioLoadingSurface`) are `role="region"` hosts with live copy a
 * screen reader can act on. On a hidden div it would be inert markup.
 */
export function EditorSurfacesSkeleton({ seat }: EditorSurfacesSkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className={EDITOR_SURFACE_SEAT_CLASS[seat]}
      data-editor-chrome-skeleton={seat}
    />
  );
}
