# Design System and Product Voice

The tokens, the rules for using them, and the product's voice in user-facing strings. `src/theme/tokens.css` is what
the app compiles; `npm run docs:check` fails when a token there is missing from the block below, and
`npm run ui:contract:check` gates the mechanical rules. [AGENTS.md](../AGENTS.md) carries the essentials.

## Design system (the "amazing UI" — adhere to these tokens)
Dark pro theme. Define as CSS variables in `src/theme/tokens.css` and map into Tailwind.
```
--bg-canvas:        #181818;   /* image viewport backdrop */
--bg-app:           #1f1f22;   /* app chrome */
--bg-panel:         #26262b;   /* panels */
--bg-panel-raised:  #2e2e34;   /* headers, raised */
--bg-input:         #161618;
--bg-hover:         #34343c;
--bg-active:        #43434e;
--border:           #3a3a42;
--border-strong:    #0e0e10;   /* grooves/separators */
--border-control:   #80818c;   /* fields and segmented controls */
--text-primary:     #ececf0;
--text-secondary:   #a6a6b0;
--text-muted:       #90909b;
--accent:           #3b82f6;   /* selection, focus, and personalized state hue */
--accent-hover:     #7aa8ff;
--accent-muted:     #2a4d80;
--action:           #245fc7;   /* stable primary-action fill under white labels */
--action-hover:     #2b6ecb;
--action-border:    #7aa8ff;
--danger:           #ef4444;
--danger-action:    #b91c1c;   /* destructive-action fill under white labels */
--danger-action-hover: #c62828;
--graph-guide:      #777883;
--graph-neutral:    #bfc0c8;
--graph-red:        #ef4444;
--graph-green:      #22c55e;
--graph-blue:       #3b82f6;
--success:          #34d399;   /* state hue: icon, dot, left border, fill */
--warn:             #f59e0b;   /* never on label text — see the note below */
--success-surface:  #273736;   /* opaque tinted card wash */
--success-border:   #3a9878;   /* frame for that wash */
--warn-surface:     #3b3729;
--warn-border:      #a08a33;
--accent-surface:        color-mix(in srgb, var(--accent) 10%, var(--bg-panel));
--accent-surface-strong: color-mix(in srgb, var(--accent) 20%, var(--bg-panel));
--accent-veil:           color-mix(in srgb, var(--accent) 18%, transparent);
--danger-surface:        color-mix(in srgb, var(--danger) 12%, var(--bg-panel));
--danger-surface-strong: color-mix(in srgb, var(--danger) 24%, var(--bg-panel));
--checker-tint:     rgba(255, 255, 255, 0.045);
--radius:           6px;
--toolbar-w:        52px;
--panel-w:          288px;
--topbar-h:         40px;
--optionsbar-h:     40px;
--statusbar-h:      26px;
font: Inter / system-ui; UI text 12–13px; numeric inputs tabular-nums.
```
Principles: crisp 1px borders, subtle depth (no heavy shadows), 150ms ease micro-interactions,
hover/active states on every control, keyboard-accessible (Radix), tooltips with shortcut hints,
empty-state and drag-drop affordances. No layout shift; panels scroll independently.

The values above mirror `src/theme/tokens.css`; when a token changes, change it in `tokens.css`
first and sync this list. **`npm run docs:check` enforces that every token declared in that file's
`:root` appears here** — this list drifted by twelve tokens before that gate existed, and nothing
noticed. The gate checks presence, not byte-equality: the alignment and comments here are for
readers, and `tokens.css` is the only thing the app compiles.

**The state colours carry state as a border, an icon, or a fill — never as label text.** Measured on
`panel` / `panel-raised` / `hover`, `--danger` is 4.00 / 3.59 / 3.28 and `--accent` is
4.09 / 3.67 / 3.35: all above the 3:1 that WCAG 2.2 asks of a border or glyph, all below the 4.5:1
it asks of text. Put the hue on the frame and keep the sentence on `--text-primary` or
`--text-secondary`. The `-surface` tokens exist so a tinted card needs no opacity modifier —
Tailwind 3 emits **no CSS at all** for `bg-danger/10` on a bare `var()` colour, which is enforced by
`npm run ui:contract:check`.

**Shadow ramp (guidance, not a mechanical sweep mandate).** Depth is expressed with three deliberate
tiers rather than ad-hoc per-element shadows. Pick the tier by elevation; do **not** sweep the codebase
to force existing chrome onto it:
- **Dialogs / modal layers** — `shadow-2xl shadow-black/50` (the highest surfaces: Radix dialogs).
- **Floating chrome** — `shadow-xl shadow-black/30` (transient over-canvas panels: zoom readout,
  notification toasts, suggestion strip, corner HUDs).
- **Small raised affordances** — `shadow-sm shadow-black/20` (low-lift cards and inline raised controls).

**Radius spelling.** Use the bare Tailwind `rounded` utility (which maps to `--radius`), never
`rounded-md`. The two render identically, so `rounded-md` is pure drift — normalize it to `rounded`.
Sized variants (`rounded-lg`, `rounded-full`, etc.) are fine where a deliberately different radius is wanted.

## Copy conventions (product voice — binding for all user-facing strings)
One product voice across menus, dialogs, tooltips, toasts, and empty states:

User-facing sentences live in a copy module and are interpolated at render sites. Tests import those
copy constants or template functions; they never quote the sentence.

- **Ellipsis** — always the Unicode `…` (U+2026), never three ASCII dots. A trailing `…` is purely
  cosmetic "opens further input"; it never drives behavior (menu/command logic reads an explicit
  `opensDialog` field, not the label suffix).
- **Case** — dialog titles and menu items are **Title Case** ("Close Document", "Export for Web…").
  Tooltips and input placeholders are **sentence case**.
- **Terminal punctuation** — a single-sentence tooltip takes **no** trailing period; a standalone toast
  (a complete sentence shown on its own) **does** end with a period.
- **Quotes** — use curly quotes (`“ ”`) for every quoted name **and** every echoed query, not straight
  ASCII quotes.
- **Precondition phrasing** — use **"Open or create a document before …"** for toast and error
  text, which are complete sentences explaining a refused action. Use **"Open or create a document
  to <do X>"** for aria labels, tooltips, and empty-state bodies, which label a control or state by
  explaining what the unavailable action would do. The order is always **"Open or create"**, never
  "Create or open".
- **Delete vs Remove** — **Delete** destroys data (a project, a stored snapshot's bytes); **Remove**
  detaches without destroying (drops a document reference, clears a flag). Keep the two words honest.
- **Product name** — the product is **"GIMPshop Web"** (exact casing) wherever it is named.
- **Dimensions** — dimensions are `W × H px` through `dimensionText`; sample grids are `N×N` through
  `gridText`; an ASCII `x` between numbers is a filename, never copy.
- **Arrows** — before-and-after and menu paths use `→` through `arrowText`; never `->` or `>`.
- **Counts** — counts go through `countNoun`; a bare plural after a number is a defect.
