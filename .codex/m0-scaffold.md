MILESTONE M0 — Scaffold & design system.

FIRST read `AGENTS.md` and `PLAN.md` in this directory — they are the binding spec (stack,
architecture, directory layout, design tokens, guardrails, verification). This handoff is M0.

The working directory ALREADY contains: `AGENTS.md`, `PLAN.md`, `.git/`, and `.codex/`.
Scaffold the app IN PLACE around them — do NOT delete or overwrite those files. Create a sensible
`.gitignore` (node_modules, dist, *.local, .DS_Store).

## Deliverables

1. **Project setup** — Vite + React 18 + TypeScript (strict) in this directory. Author `package.json`
   directly (don't run an interactive scaffolder). Scripts: `dev`, `build` (tsc -b && vite build),
   `preview`, `typecheck` (tsc --noEmit). Configure `vite.config.ts` (@vitejs/plugin-react, a `@`→`src`
   path alias), `tsconfig.json` (strict, bundler resolution, jsx react-jsx, the `@/*` path), `index.html`.

2. **Dependencies** (use npm):
   - deps: react, react-dom, zustand, immer, clsx, lucide-react, and Radix primitives:
     @radix-ui/react-dropdown-menu, -slider, -select, -dialog, -tooltip, -context-menu, -tabs,
     -scroll-area, -toggle-group, -popover, -separator.
   - devDeps: typescript, vite, @vitejs/plugin-react, @types/react, @types/react-dom,
     tailwindcss, postcss, autoprefixer.
   Run `npm install` and ensure it succeeds.

3. **Theme** — `src/theme/tokens.css` with the exact CSS variables from AGENTS.md (`:root{…}`).
   Import Inter via a system-ui fallback stack. Configure Tailwind (`tailwind.config.js`,
   `postcss.config.js`) and map the tokens into `theme.extend.colors`/spacing so classes like
   `bg-panel`, `text-secondary`, `border-border`, `text-accent` work. Global `src/index.css`:
   tailwind base/components/utilities + tokens import + base resets (overflow hidden on html/body,
   user-select none for chrome, custom dark scrollbars, 12–13px UI text, tabular-nums for numbers).

4. **App shell** (`src/ui/layout/`) — CSS-grid `AppShell`:
   rows = `var(--topbar-h) var(--optionsbar-h) 1fr var(--statusbar-h)`,
   middle row cols = `var(--toolbar-w) 1fr var(--panel-w)`.
   - `MenuBar` — top bar with app mark + menus File/Edit/Image/Layer/Select/Filter/View/Window/Help
     using Radix DropdownMenu. Populate realistic items (mostly disabled placeholders is fine, with
     shortcut hints on the right). Polished hover/open states.
   - `ToolOptionsBar` — contextual bar; shows the active tool's name + a few placeholder option
     controls (use the themed primitives). Reads active tool from the store.
   - `Toolbar` — left vertical tool strip. One IconButton per planned tool (Move, Marquee, Lasso,
     Magic Wand, Crop, Brush, Pencil, Eraser, Bucket, Gradient, Clone(optional), Text(optional),
     Color Picker, Zoom, Hand) using lucide-react icons. Active state highlight; Radix Tooltip with
     name + single-key shortcut. Clicking sets `activeTool` in the store. Include a small
     foreground/background color swatch control at the bottom (static for now).
   - `StatusBar` — left: zoom % (placeholder 100%); center/right: document dimensions, cursor
     position (x,y), and document memory size — all placeholders for now.

5. **Panel dock** (`src/ui/panels/` + dock in layout) — right column. A stacked, collapsible panel
   dock (header with title + collapse chevron + overflow menu). Include polished PLACEHOLDER panels:
   - `LayersPanel` — toolbar (add/group/mask/duplicate/delete icons), blend-mode Select + opacity
     Slider at top, and 2–3 sample layer rows (visibility eye, thumbnail swatch, name, locked icon),
     one row selected/highlighted. Make it look like Photoshop/GIMP's layers panel.
   - `PropertiesPanel` — empty-state ("Select a layer or adjustment") + a sample adjustment card.
   - `HistoryPanel` — a list of sample history states with the current one highlighted.
   - `ColorPanel` — a simple color area: current FG/BG swatches + RGB/HSV numeric fields (static).
   Keep them visually rich but non-functional (M2–M5 wire them up).

6. **Canvas area** (`src/ui/canvas/CanvasView.tsx`) — center region: `--bg-canvas` backdrop with a
   subtle checkerboard transparency pattern, and a centered empty-state card ("Open an image to start"
   with a New / Open affordance and drag-drop hint). No WebGL yet (that is M1) — just the framed
   empty state. Optional faint rulers along top/left.

7. **Primitives** (`src/ui/primitives/`) — themed, reusable wrappers over Radix + plain elements,
   all consuming tokens: `IconButton`, `Slider`, `Select`, `Dropdown`(menu), `Dialog`, `Tooltip`,
   `NumberInput` (drag-to-scrub numeric field is a nice touch), `Panel`/`PanelHeader`, `Separator`,
   `ToggleGroup`. Consistent focus rings (accent), hover/active states, 150ms transitions.

8. **State** (`src/state/`) — minimal zustand `useEditorStore`: `activeTool`, `setActiveTool`,
   foreground/background color, panel collapse states. Type the tool ids. Wire Toolbar +
   ToolOptionsBar to it.

9. `src/App.tsx` renders `AppShell`; `src/main.tsx` mounts it with the global CSS imported.

## Quality bar
- TypeScript strict, **zero** type errors. ESLint not required but no unused vars.
- Pixel-polished and consistent with the tokens: crisp 1px borders, proper hover/active/focus,
  no layout shift, independently scrolling panels, accessible (Radix) controls, tooltips everywhere.
- This is the user's first impression — make the shell genuinely impressive.

## Verify before finishing
- `npm install` succeeds.
- `npm run build` completes with **zero** TypeScript/Vite errors (fix anything that fails).
- `npm run dev` starts cleanly (report the local URL).
In your final message: summarize the file tree you created, confirm build output, and note anything
deferred. Do not start M1 features (no WebGL/image loading yet).

## Guardrails
- No backend/server/Electron/native deps. No canvas2d compositing. Keep AGENTS.md/PLAN.md/.git/.codex intact.
- Follow the directory layout and tokens in AGENTS.md exactly.
