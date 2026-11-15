# Design System and Product Voice

The tokens, the rules for using them, and the product's voice in user-facing strings. `src/theme/tokens.css` is what
the app compiles; `npm run docs:check` fails when a token there is missing from the block below, and
`npm run ui:contract:check` gates the mechanical rules. [AGENTS.md](../AGENTS.md) carries the essentials.

## Design system (the "amazing UI" — adhere to these tokens)
Graphite is the default dark theme, in the spirit of Apple's pro apps (ADR 0112). Quiet grey chrome
keeps attention on the photograph; blue marks manual selection and focus, and coral pink identifies Ask. Panels remain opaque. Variables
can be overridden independently for appearance themes; the existing light palette is unchanged.

```css
--bg-canvas:             #121212;
--bg-app:                #1c1c1e;
--bg-panel:              #2c2c2e;
--bg-panel-raised:       #3a3a3c;
--bg-input:              #151517;
--bg-hover:              #3a3a3c;
--bg-active:             #48484a;
--border:                rgba(255, 255, 255, 0.06);
--border-strong:         rgba(255, 255, 255, 0.06);
--border-control:        #96969b;
--text-primary:          #f5f5f7;
--text-secondary:        #aeaeb2;
--text-muted:            #adadb1;
--accent:                #0a84ff;
--accent-hover:          #54a7ff;
--accent-muted:          #0d447c;
--ask:                   #ff8599;
--ask-hover:             #ff9eae;
--ask-muted:             #503039;
--ask-action:            #ff8599;
--ask-action-hover:      #ff9eae;
--on-ask-action:          #26171b;
--action:                #0071e3;
--action-hover:          #0072e4;
--action-border:         #54a7ff;
--danger:                #ff453a;
--danger-action:         #bd3028;
--danger-action-hover:   #c43128;
--graph-guide:           #8e8e93;
--graph-neutral:         #c7c7cc;
--graph-red:             #ff453a;
--graph-green:           #30d158;
--graph-blue:            #0a84ff;
--accent-surface:        color-mix(in srgb, var(--accent) 10%, var(--bg-panel));
--accent-surface-strong: color-mix(in srgb, var(--accent) 20%, var(--bg-panel));
--accent-veil:           color-mix(in srgb, var(--accent) 18%, transparent);
--danger-surface:        color-mix(in srgb, var(--danger) 12%, var(--bg-panel));
--danger-surface-strong: color-mix(in srgb, var(--danger) 24%, var(--bg-panel));
--success:               #30d158;
--success-surface:       #29392c;
--success-border:        #509d64;
--warn:                  #ffd60a;
--warn-surface:          #3b3727;
--warn-border:           #a08a33;
--control-fill:          var(--bg-panel-raised);
--control-track-fill:    #323234;
--control-hover:         #404043;
--control-hairline:      rgba(255, 255, 255, 0.06);
--ruler-ink:             #8b8b90;
--radius:                8px;
--radius-panel:          12px;
--radius-floating:       10px;
--bg-floating:           color-mix(in srgb, var(--bg-canvas) 85%, transparent);
--material-blur:         20px;
--toolbar-w:             52px;
--panel-w:               288px;
--topbar-h:              40px;
--optionsbar-h:          40px;
--statusbar-h:           26px;
--checker-tint:          rgba(255, 255, 255, 0.045);
```

Ask has a dedicated darkroom-inspired coral pink signature (ADR 0112 amendment), independent of
personal accent settings. Use `--ask` for frames and progress, `--ask-hover` for focus, `--ask-muted`
for quiet tinted surfaces, and the action/label pair for solid actions. The top-bar Ask pill rests on
the tint with primary text. Composer focus, starting-point hover/focus, draft outline and badge, Keep,
and the engine progress line share the signature. While a draft shows, Keep over the photo is the
one solid Ask action; the composer send and panel Keep stay quiet. Discard and Before stay neutral.
Manual controls, ordinary focus, Export and dialog actions retain blue. The workspace pill is neutral.

The orange trial `#ff7a45` (17.10° hue) moves to `#ff8599` (350.16°) to separate Ask from yellow
warning `#ffd60a` (49.96°) and red danger `#ff453a` (3.35°). Full-severity Machado linear-light
simulations produce the following sRGB swatches; this is a design check, not a guarantee for every
person's colour vision. Labels and shapes still carry meaning.

| View | Ask | Warning | Danger |
| --- | --- | --- | --- |
| Ordinary | `#ff8599` | `#ffd60a` | `#ff453a` |
| Protanopia | `#9c9c99` | `#efd200` | `#7d7137` |
| Deuteranopia | `#bbb396` | `#f9de27` | `#ab9a32` |

The trial orange maps to `#9f8f3f` / `#bfac42`, close to danger's olive; the chosen pink keeps much
less saturated simulated chroma. Dark action text measures 7.43:1 (hover 8.81:1), tinted primary
prose 10.58:1, frame on raised panel 4.90:1, frame on tint 4.97:1, and focus on tint 5.90:1.
Light mode uses `--ask: #a82a50`, `--ask-hover: #922044`, `--ask-muted: #f9e2e8`, retaining the same
bright action/label pair. Its tinted prose measures 13.84:1 and its frame on tint 5.49:1.
`scripts/check-ui-contract.ts` checks both themes' action labels at 4.5:1 and frames at 3:1.

While a draft is visible, including a held Before or closed Ask, the tool rail, tool options and
folded dock rail recede to 60% opacity with a 150 ms ease. Hover or focus inside each region restores
it, and all targets remain operable. Ask, the draft bar and the canvas stay fully opaque. Reduced
motion removes the transition; increased contrast disables the dimming entirely.

System font first: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif`.
Base text is 13px, qualified by the five-viewport UI census without raising a baseline limit.
Shared toolbar and panel fields use a 28px height. Panel icon rows retain 4px of vertical space
around their 28px actions so following fields keep their place at the scroll edge. The tool rail
retains 36px targets on a fine pointer and fits Pro tools in two columns. Segmented tracks
keep 1px of vertical space around their 28px control. Primary dialog actions use 32px on a fine pointer;
coarse-pointer floors remain 44px. Explicit call-site overrides (for example gradient-stop editors,
large launchers and multiline textareas) retain their declared dimensions. Numeric inputs use tabular
figures. Controls use `--radius` (8px); panels and dialogs use `rounded-panel` (12px), floating chrome
`rounded-floating` (10px), and primary dialog actions `rounded-full`.

Dark controls are filled and borderless at rest, with at most a 6% inner white hairline. App controls
use the raised tone; panel controls use the darker inset. Hover lifts the fill, focus retains the accent
ring. Secondary actions use quiet fills. Segmented controls have a filled track and a raised selected
segment. `prefers-contrast: more` restores the 3:1 `--border-control` outlines, independently of theme
or accent choice; the existing light theme retains its ordinary outlines. This is a user preference,
not a claim that ordinary fill steps reach 3:1. Text still requires 4.5:1.

| Control relationship at rest | Measured contrast | Product floor |
| --- | ---: | ---: |
| Raised field / app | 1.50:1 | 1.30:1 |
| Inset field / panel | 1.31:1 | 1.30:1 |
| Inset field / raised panel | 1.61:1 | 1.30:1 |
| Raised field / inset card | 1.31:1 | 1.30:1 |
| Segmented track / app | 1.33:1 | 1.30:1 |
| Selected segment / app track | 1.40:1 | 1.30:1 |
| Selected segment / inset track | 2.00:1 | 1.30:1 |
| Selected segment / raised track | 1.53:1 | 1.30:1 |
| Increased contrast outline / active | 3.10:1 | 3.00:1 |
| Increased contrast outline / raised | 3.85:1 | 3.00:1 |
| Increased contrast outline / panel | 4.73:1 | 3.00:1 |
| Increased contrast outline / inset | 6.19:1 | 3.00:1 |

`check-ui-contract.ts` measures these pairs against the shipped tokens. Browser coverage checks the
actual media preference, hover fill and keyboard ring. Menu and tool options bars share the app tone
without a dividing line. Tabs and the status bar lose horizontal rules. Panel cards use rounded
corners and app-tone separation; ruler ticks use the 6% structural hairline and numbers use
`--ruler-ink`. Selected layer rows paint an inset 8px accent wash without narrowing their name track.

Floating popovers and the canvas overlay hooks use `.floating-material`: an 85% canvas-tone fill
and 20px backdrop blur. Without filter support, or with reduced transparency requested, they use an
opaque raised fill. Panels and dialogs stay opaque. Toasts keep their state-coloured frames and icons.
The initial 80% trial put blue glyphs below 3:1 over white; 85% raises them to 3.31:1.
Existing shadow weights and keyboard/focus treatments remain unchanged.

The values above mirror `src/theme/tokens.css`; when a token changes, change it in `tokens.css`
first and sync this list. **`npm run docs:check` enforces that every token declared in that file's
`:root` appears here** — this list drifted by twelve tokens before that gate existed, and nothing
noticed. The gate checks presence, not byte-equality: the alignment and comments here are for
readers, and `tokens.css` is the only thing the app compiles.

**The state colours carry state as a border, an icon, or a fill — never as label text.** Measured on
`panel` / `panel-raised` / `hover`, `--danger` is 4.09 / 3.33 / 3.33 and `--accent` is
3.82 / 3.11 / 3.11. Put the hue on the frame and keep the sentence on primary or secondary text.
Use `--action` and `--danger-action` for white action labels (4.70:1 and 5.81:1; hover 4.64:1 and
5.50:1). The state washes need no opacity modifier: Tailwind 3 emits no CSS for `bg-danger/10`
on a bare `var()` colour; `npm run ui:contract:check` rejects it.

| Text token | Panel | Raised / hover | Active |
| --- | ---: | ---: | ---: |
| Primary | 12.80 | 10.42 | 8.38 |
| Secondary | 6.30 | 5.13 | 4.13 — use primary |
| Muted | 6.23 | 5.07 | 4.08 — use primary |

`src/theme/proseAdmission.ts` records both themes' prose admission; `tokens.contrast.test.ts`
measures it against the shipped CSS. Graphite admits all three text tokens on raised chrome and
has no raised-prose backlog exemptions. Accent washes still require primary prose because a
personalized hue can bring secondary or muted below AA.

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
