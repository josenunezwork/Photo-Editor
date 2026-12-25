# Design System and Product Voice

The tokens, the rules for using them, and the product's voice in user-facing strings. `src/theme/tokens.css` is what
the app compiles; `npm run docs:check` fails when a token there is missing from the block below, and
`npm run ui:contract:check` gates the mechanical rules. [AGENTS.md](../AGENTS.md) carries the essentials.

## Design system (the "amazing UI" — adhere to these tokens)
Graphite is the default dark theme, in the spirit of Apple's pro apps (ADR 0112). Quiet grey chrome
keeps attention on the photograph; a graphite ink marks selection, checked state and focus, and coral identifies Ask, the one colour accent. Panels remain opaque. Variables
follow the system by default. View → Appearance offers System, Light and Dark, remembered on this device (ADR 0131). Existing explicit choices are preserved.

```css
--bg-canvas:             #121212;
--bg-inset:              #121212;
--bg-inset-on-raised:    var(--bg-inset);  /* a well on a dialog, popover or raised card; light recesses it there */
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
--text-secondary:        #c4c4c8;
--text-muted:            #bfbfc3;
--text-on-canvas:        #adadb1;
--accent:                #d1d1d6;                    /* graphite ink: selection, checked, active tool */
--accent-hover:          #e5e5ea;                    /* also the focus ring */
--accent-muted:          #545458;
--on-accent:             #1c1c1e;                    /* marks and glyphs on an accent fill */
--ask:                   #ff7a50;
--ask-hover:             #ff9674;
--ask-muted:             #4d2e23;
--ask-action:            #ff7a50;
--ask-action-hover:      #ff9674;
--on-ask-action:          #2a160e;
--ask-glow:               rgba(255, 122, 80, 0.22);
--energy-a:              #ff9674;                    /* energy: light only while Ask works; a photo's own tones replace a and b inline */
--energy-b:              #ffc27a;
--energy-key:            rgba(255, 255, 255, 0.85);  /* neutral line under the light when the tones miss 3:1 */
--energy-track:          rgba(255, 255, 255, 0.24);  /* the unfilled part of known progress */
--energy-veil:           rgba(0, 0, 0, 0.6);         /* dark track under the light inside a photo */
--energy-width:          2px;
--energy-bloom:          8px;                        /* the wider, fainter band around the travelling light */
--energy-drain:          560ms;                      /* the one flight to History after Keep */
--energy-reach:          22px;
--energy-turn:           2400ms;
--energy-settle:         240ms;                      /* also how long a stopped edge stays to fade out */
--energy-reveal:         520ms;
--energy-step:           600ms;                      /* the light lengthening at a step change */
--ai-working:            var(--ask);                 /* AI states: working, ready, advisory, error */
--ai-ready:              var(--text-secondary);
--ai-advisory:           var(--text-primary);
--ai-advisory-surface:   var(--warn-surface);
--ai-error:              var(--danger);
--ai-error-raised:       #ff8279;                    /* clears 4.5:1 on raised and floating surfaces */
--action:                #d1d1d6;                    /* ordinary confirm; Ask's own action stays coral */
--action-hover:          #e5e5ea;
--action-border:         #d1d1d6;
--on-action:             #1c1c1e;
--canvas-ink:            #54a7ff;                    /* marks over the photo (handles, region boxes) stay blue */
--brush-ground-light:    #ececf0;                    /* under a dark paint in the brush pictures */
--canvas-ink-casing:     rgba(14, 14, 16, 0.6);     /* the opposite tone on both sides of a mark */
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
--accent-surface-hover: color-mix(in srgb, var(--accent) 15%, var(--bg-panel));
--accent-surface-strong-hover: color-mix(in srgb, var(--accent) 26%, var(--bg-panel));
--accent-surface-strong-pressed: color-mix(in srgb, var(--accent) 32%, var(--bg-panel));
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
--control-button-fill-on-panel:  #404043;
--control-button-hover-on-panel: #48484a;
--control-hairline:      rgba(255, 255, 255, 0.06);
--button-fill:           rgba(255, 255, 255, 0.1);   /* the quiet button fill, on any surface */
--button-fill-hover:     rgba(255, 255, 255, 0.15);
--button-fill-pressed:   rgba(255, 255, 255, 0.2);
--button-lit-edge:       rgba(255, 255, 255, 0.13);
--button-edge: rgba(255, 255, 255, 0.04);
--button-base-edge: rgba(255, 255, 255, 0.02);
--button-solid-lit: rgba(255, 255, 255, 0.4);
--button-solid-base: rgba(0, 0, 0, 0.2);
--button-solid-sheen: rgba(255, 255, 255, 0.1);
--button-well: rgba(0, 0, 0, 0.28);
--button-disabled-fill:  rgba(255, 255, 255, 0.05);
--button-disabled-text:  #929296;
--dim-opacity:           0.55;  /* Tailwind `opacity-dim`: an unavailable menu row or control */
--ruler-ink:             #8b8b90;
--radius-mark:           4px;                        /* swatch, key cap, small thumbnail */
--radius-inner:          6px;                        /* a row inside a floating surface */
--radius:                8px;
--radius-panel:          12px;
--radius-floating:       10px;
--bg-floating:           color-mix(in srgb, var(--bg-canvas) 80%, transparent);
--material-blur:         24px;
--material-saturate:     180%;
--material-highlight:    rgba(255, 255, 255, 0.08);  /* the glass's inner top edge */
--shadow-raised:         rgba(0, 0, 0, 0.2);
--shadow-floating:       rgba(0, 0, 0, 0.3);
--shadow-modal:          rgba(0, 0, 0, 0.5);
--elevation-raised:      0 0 0 0.5px rgba(0, 0, 0, 0.3), 0 1px 3px rgba(0, 0, 0, 0.3);
--elevation-floating:    0 0 0 0.5px rgba(0, 0, 0, 0.55), 0 2px 6px rgba(0, 0, 0, 0.2), 0 16px 36px -10px rgba(0, 0, 0, 0.55);
--scrim:                 rgba(0, 0, 0, 0.52);        /* behind a dialog or drawer */
--hairline-fine:         rgba(255, 255, 255, 0.14);  /* divider ink where the line is half a CSS pixel */
--scroll-thumb:          rgba(255, 255, 255, 0.36);
--scroll-thumb-hover:    rgba(255, 255, 255, 0.5);
--z-page:                30;    /* layers, lowest first: see Layers */
--z-cover:               40;
--z-notice:              45;
--z-dialog:              50;
--z-over-dialog:         60;
--z-over-studio:         70;
--z-safety:              100;
--z-safety-confirm:      110;
--toolbar-w:             52px;
--panel-w:               288px;
--topbar-h:              40px;
--optionsbar-h:          40px;
--motion-fast:            120ms;
--motion-base:           180ms;
--motion-slow:           240ms;
--motion-glide:          140ms;
--motion-glow:           360ms;                      /* light only: fades where something landed */
--ease-out:              cubic-bezier(0.2, 0, 0, 1);
--ease-in:               cubic-bezier(0.4, 0, 1, 1);
--motion-ai-enter:       320ms;                      /* AI motion: what Ask brings in arrives slower and settles softer */
--motion-ai-reveal:      480ms;
--motion-ai-region:      420ms;
--ease-ai:               cubic-bezier(0.32, 0.72, 0, 1);
--ease-ai-settle:        cubic-bezier(0.16, 1, 0.3, 1);
--motion-distance:       6px;
--motion-scale:          0.96;
--statusbar-h:           26px;
--mark-casing:           transparent;                /* under a chrome-inked line over the photo; light theme only */
--tile-edge:             rgba(255, 255, 255, 0.1);   /* inner edge of a picture tile */
--scroll-edge:           rgba(0, 0, 0, 0.38);        /* shadow at a scrolled edge */
--skeleton-band:         rgba(255, 255, 255, 0.6);   /* sweep over a waiting placeholder */
--checker-tint:          rgba(255, 255, 255, 0.045);
--reference-ground:      #a4a8af;                    /* behind an attached image's thumbnail, both themes */
--bg-elevated:           #262628;                    /* dialog surface */
--bg-dialog-footer:      #202022;
--hairline:              rgba(255, 255, 255, 0.09);  /* dividers, card edges */
--field-fill:            rgba(255, 255, 255, 0.06);  /* Tailwind `control-fill`; --control-fill is the older opaque fill */
--control-fill-hover:    rgba(255, 255, 255, 0.09);
--segment-thumb:         #55555a;  /* the selected segment of a segmented control; -hover and -pressed answer the pointer */
--segment-thumb-hover: #606066;
--segment-thumb-pressed: #4d4d52;
--control-track:         rgba(255, 255, 255, 0.14);  /* progress bars and placeholders */
--slider-track:          var(--control-track);  /* the unfilled part of a slider; 3:1 in light */
--control-edge:          rgba(255, 255, 255, 0.44);  /* unticked box, off switch, colour well: 3:1 on every panel */
--shadow-dialog:         0 0 0 1px rgba(0, 0, 0, 0.6), 0 24px 64px -12px rgba(0, 0, 0, 0.7), inset 0 1px 0 rgba(255, 255, 255, 0.06);
--thumb-shadow:          0 1px 2px rgba(0, 0, 0, 0.4), 0 0 0 0.5px rgba(0, 0, 0, 0.25);
--radius-dialog:         14px;
```

`--bg-inset` holds nested editor controls and their labels, including tone, range, gradient and style editors.
It retains the dark inset fill and becomes white in light appearance.
In light, `bg-panel-raised` on a white dialog (`bg-elevated`) steps down to `--bg-panel`, because nothing is lighter than white. Reserve `--bg-canvas` for image stages;
only `--text-on-canvas` carries prose on that surround.

Light overrides every colour role; dimensions and radii are shared. Its opaque floating material
prevents a dark photo from changing text contrast. The neutral `#404040` canvas surround is
intentionally darker than the chrome, keeping photographs off white while avoiding a tinted surround.

```css
:root[data-theme='light'] {
  --bg-canvas: #404040;
  --bg-inset: #ffffff;
  --bg-inset-on-raised: #ececec;
  --bg-app: #ececec;
  --bg-panel: #f6f6f6;
  --bg-panel-raised: #fcfcfc;
  --bg-input: #ffffff;
  --bg-hover: #e4e4e4;
  --bg-active: #d8d8d8;
  --border: rgba(0, 0, 0, 0.12);
  --border-strong: rgba(0, 0, 0, 0.2);
  --border-control: #707070;
  --text-primary: #1c1c1c;
  --text-secondary: #4a4a4a;
  --text-muted: #555555;
  --text-on-canvas: #f5f5f5;
  --accent: #2c2c2e;
  --accent-hover: #48484a;
  --accent-muted: #dcdce0;
  --on-accent: #ffffff;
  --ask: #a63811;
  --ask-hover: #8f2e0b;
  --ask-muted: #fbe6dc;
  --ask-action: #ff7a50;
  --ask-action-hover: #ff9674;
  --on-ask-action: #2a160e;
  --ask-glow: rgba(255, 122, 80, 0.22);
  --energy-a: #a63811;
  --energy-b: #b45309;
  --energy-key: rgba(255, 255, 255, 0.85);
  --energy-track: rgba(255, 255, 255, 0.24);
  --energy-veil: rgba(0, 0, 0, 0.6);
  --action: #2c2c2e;
  --action-hover: #48484a;
  --action-border: #2c2c2e;
  --on-action: #ffffff;
  --canvas-ink: #1d4ed8;
  --canvas-ink-casing: rgba(255, 255, 255, 0.6);
  --danger: #b91c1c;
  --danger-action: #b91c1c;
  --danger-action-hover: #c62828;
  --graph-guide: #808080;
  --graph-neutral: #505050;
  --graph-red: #b91c1c;
  --graph-green: #065f46;
  --graph-blue: #1d4ed8;
  --accent-surface: color-mix(in srgb, var(--accent) 13%, var(--bg-panel));
  --accent-surface-strong: color-mix(in srgb, var(--accent) 21%, var(--bg-panel));
  --accent-surface-hover: color-mix(in srgb, var(--accent) 17%, var(--bg-panel));
  --accent-surface-strong-hover: color-mix(in srgb, var(--accent) 27%, var(--bg-panel));
  --accent-surface-strong-pressed: color-mix(in srgb, var(--accent) 33%, var(--bg-panel));
  --accent-veil: color-mix(in srgb, var(--accent) 18%, transparent);
  --danger-surface: color-mix(in srgb, var(--danger) 12%, var(--bg-panel));
  --danger-surface-strong: color-mix(in srgb, var(--danger) 24%, var(--bg-panel));
  --success: #065f46;
  --success-surface: #e2f2ec;
  --success-border: #3a8a6f;
  --warn: #854d0e;
  --warn-surface: #fbf3dc;
  --warn-border: #9c7522;
  --control-fill: var(--bg-input);
  --control-track-fill: #e4e4e4;
  --control-hover: #e4e4e4;
  --control-button-fill-on-panel: #ffffff;
  --control-button-hover-on-panel: #e4e4e4;
  --control-hairline: #707070;
  --button-fill: rgba(0, 0, 0, 0.12);
  --button-fill-hover: rgba(0, 0, 0, 0.17);
  --button-fill-pressed: rgba(0, 0, 0, 0.22);
  --button-lit-edge: rgba(0, 0, 0, 0.03);
  --button-edge: rgba(0, 0, 0, 0.06);
  --button-base-edge: rgba(0, 0, 0, 0.17);
  --button-solid-lit: rgba(255, 255, 255, 0.24);
  --button-solid-base: rgba(0, 0, 0, 0.2);
  --button-solid-sheen: rgba(255, 255, 255, 0.1);
  --button-well: rgba(0, 0, 0, 0.16);
  --button-disabled-fill: rgba(0, 0, 0, 0.06);
  --button-disabled-text: #78787c;
  --dim-opacity: 0.7;
  --ruler-ink: #5e5e5e;
  --bg-floating: var(--bg-panel-raised);
  --shadow-raised: rgba(0, 0, 0, 0.08);
  --shadow-floating: rgba(0, 0, 0, 0.12);
  --shadow-modal: rgba(0, 0, 0, 0.18);
  --elevation-raised: 0 0 0 0.5px rgba(0, 0, 0, 0.12), 0 1px 2px rgba(0, 0, 0, 0.1);
  --elevation-floating: 0 0 0 0.5px rgba(0, 0, 0, 0.16), 0 2px 6px rgba(0, 0, 0, 0.06), 0 14px 32px -10px rgba(0, 0, 0, 0.24);
  --scrim: rgba(0, 0, 0, 0.34);
  --hairline-fine: rgba(0, 0, 0, 0.2);
  --scroll-thumb: rgba(0, 0, 0, 0.46);
  --scroll-thumb-hover: rgba(0, 0, 0, 0.6);
  --checker-tint: rgba(0, 0, 0, 0.06);
  --mark-casing: rgba(255, 255, 255, 0.85);
  --tile-edge: rgba(0, 0, 0, 0.12);
  --scroll-edge: rgba(0, 0, 0, 0.14);
  --skeleton-band: rgba(255, 255, 255, 0.6);
  --bg-elevated: #ffffff;
  --bg-dialog-footer: #f7f7f8;
  --hairline: rgba(0, 0, 0, 0.08);
  --field-fill: rgba(0, 0, 0, 0.06);
  --control-fill-hover: rgba(0, 0, 0, 0.09);
  --segment-thumb: var(--bg-elevated);
  --segment-thumb-hover: #f7f7f8;
  --segment-thumb-pressed: #eeeeef;
  --control-track: rgba(0, 0, 0, 0.12);
  --slider-track: var(--control-edge);
  --control-edge: rgba(0, 0, 0, 0.46);
  --shadow-dialog: 0 0 0 1px rgba(0, 0, 0, 0.08), 0 24px 48px -12px rgba(16, 24, 40, 0.22);
  --thumb-shadow: 0 1px 3px rgba(0, 0, 0, 0.3), 0 0 0 1px rgba(0, 0, 0, 0.46);
}
```

Ask has a dedicated darkroom-inspired coral signature (ADR 0112 amendment), separate from
the graphite accent. Use `--ask` for frames and progress, `--ask-hover` for focus, `--ask-muted`
for quiet tinted surfaces, and the action/label pair for solid actions. The top-bar Ask pill rests on
the tint with primary text. Composer focus, starting-point hover/focus, draft badge, Keep,
and the engine progress line share the signature. While a draft shows, Keep over the photo is the
one solid Ask action; the composer send and panel Keep stay quiet. Discard and Before stay neutral.
Manual controls, ordinary focus, Export and dialog actions use the graphite ink, never coral. The workspace pill is neutral.

The signature is the warm coral `#ff7a50`, the owner's choice (ADR 0112 amendment). It reads apart from yellow
warning `#ffd60a` and red danger `#ff453a` in ordinary vision; labels and shapes still carry meaning, never colour
alone. Dark action text measures 6.68:1 (hover 8.09:1), tinted primary prose 11.14:1, frame on
raised panel 4.41:1 and frame on tint 4.71:1.
Light mode uses `--ask: #a63811`, `--ask-hover: #8f2e0b`, `--ask-muted: #fbe6dc`, retaining the same bright
action/label pair.
`scripts/check-ui-contract.ts` checks both themes' action labels at 4.5:1 and frames at 3:1.

Energy (ADR 0235, 0236, draft-energyrest) is the one way the app shows on-device or AI work in progress, in Ask and
outside it: a Look run lights only the tiles it is making, with a small `EnergyEdge` (`size="small"`) beside the
thumbnail; the project band's dot becomes `EnergyMark`, filling with the run's or Keep's share; a Look run's progress
bars fill in `--ask`. Work that is not Ask's passes `ask={false}` so it never lights the Ask button. Waiting, done,
skipped and failed tiles, and a band that only waits for the person, carry no colour.

While a draft is visible, including a held Before or closed Ask, the tool rail, tool options and
folded dock rail recede to 60% opacity with a 150 ms ease in dark appearance. Light controls stay
opaque to retain text and icon contrast. Hover or focus inside each region restores
it, and all targets remain operable. Ask, the draft bar and the canvas stay fully opaque. Reduced
motion removes the transition; increased contrast disables the dimming entirely.

Motion has its own section, [Motion](#motion), below.

Keyboard focus is one ring: 2 px, `--accent-hover`, drawn just inside the edge. Use `focus-ring` on the control,
`focus-ring-within` on a field's frame, `focus-ring-has` on a card around a hidden radio or checkbox, `focus-ring-peer` on
the face beside a hidden `peer` input. A control that names none of them gets the same ring from the base layer. Never
write `outline-none` on something Tab reaches without one of these.

System font first: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif`.
Base text is 13px, qualified by the five-viewport UI census without raising a baseline limit.
Shared toolbar and panel fields use a 28px height. Panel icon rows retain 4px of vertical space
around their 28px actions so following fields keep their place at the scroll edge. The tool rail
retains 36px targets on a fine pointer and holds Pro tools in one column, where related tools share a button. Segmented tracks
keep 1px of vertical space around their 28px control. Primary dialog actions use 32px on a fine pointer;
coarse-pointer floors remain 44px. Explicit call-site overrides (for example gradient-stop editors,
large launchers and multiline textareas) retain their declared dimensions. Numeric inputs use tabular
figures. Controls use `--radius` (8px); panels and dialogs use `rounded-panel` (12px), floating chrome
`rounded-floating` (10px), and primary dialog actions `rounded-full`.

Dark controls are filled and borderless at rest, with at most a 6% inner white hairline. App controls
use the raised tone; panel fields use the darker inset, while buttons on a panel lift to
`--control-button-fill-on-panel` (quiet labels brighten to primary on hover). Buttons on raised
panels keep the inset (draft-lookbuttons). Hover lifts the fill, focus retains the accent
ring. Secondary actions use quiet fills. Segmented controls have a filled track and a raised selected
segment. `prefers-contrast: more` restores the 3:1 `--border-control` outlines, independently of theme. Light fields keep their ordinary outlines; light buttons separate by fill, as dark ones do
(Buttons, below). This is a user preference, not a claim that ordinary fill steps reach 3:1. Text still requires 4.5:1.

| Control relationship at rest | Measured contrast | Product floor |
| --- | ---: | ---: |
| Raised field / app | 1.50:1 | 1.30:1 |
| Inset field / panel | 1.31:1 | 1.30:1 |
| Inset field / raised panel | 1.61:1 | 1.30:1 |
| Lifted button / panel | 1.35:1 | 1.30:1 |
| Lifted button hover / panel | 1.53:1 | 1.30:1 |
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
Menus and select lists are opaque: glass there put the photo's colour behind the words.

The values above mirror `src/theme/tokens.css`; when a token changes, change it in `tokens.css`
first and sync this list. **`npm run docs:check` enforces that every token declared in that file's
`:root` appears here** — this list drifted by twelve tokens before that gate existed, and nothing
noticed. The gate checks presence, not byte-equality: the alignment and comments here are for
readers, and `tokens.css` is the only thing the app compiles.

**The state colours carry state as a border, an icon, or a fill — never as label text.** Measured on
`panel` / `panel-raised` / `hover`, `--danger` is 4.09 / 3.33 / 3.33. Put the hue on the frame and keep the
sentence on primary or secondary text; words that must be red take `--ai-error-raised`, which clears 4.5:1 on panels and on
`--danger-surface`. `--accent` is the graphite ink (9.16 / 7.46 / 7.46 dark, 12.45 / 13.35 /
10.96 light); glyphs on its fill use `--on-accent` (11.18:1 dark, 13.94:1 light), never white. Action labels sit
on `--action` in `--on-action` (11.18:1, hover 13.55:1 dark; 13.94:1, hover 9.12:1 light) and on
`--danger-action` in white (5.81:1; hover 5.50:1). The state washes need no opacity modifier: Tailwind 3 emits no CSS for `bg-danger/10`
on a bare `var()` colour; `npm run ui:contract:check` rejects it.

| Text token | Panel | Raised / hover | Active |
| --- | ---: | ---: | ---: |
| Primary | 12.80 | 10.42 | 8.38 |
| Secondary | 8.01 | 6.53 | 5.25 |
| Muted | 7.60 | 6.19 | 4.98 |

`src/theme/proseAdmission.ts` records both themes' prose admission; `tokens.contrast.test.ts`
measures it against the shipped CSS. Graphite admits all three text tokens on raised chrome and
has no raised-prose backlog exemptions. Accent washes still require primary prose because a
mid-grey wash can bring secondary or muted below AA.

**Shadows** have three levels, listed under Surfaces and chrome.

Ink action buttons and solid accent fills draw keyboard focus as a `--bg-input` inset keyline with an
`--action-border` outer ring, in both appearances, because an ink ring would vanish into the ink fill.
The crop frame is white in a dark casing in both appearances, with a grip on every handle: it frames the photo and
is not a selection. Light transform outlines use `--canvas-ink` at 2px so fractional canvas positions retain
an opaque edge, with at least 3:1 contrast over both white and black; dark outlines stay 1px. Every other mark painted over
the photo reads the same token through `src/ui/canvas/overlay/canvasInk.ts`: tell marks apart by dash or width, never by a second hue.

**Radius spelling.** Use the bare Tailwind `rounded` utility (which maps to `--radius`), never
`rounded-md` or `rounded-lg`, which render the same. The whole scale is under Surfaces and chrome.

## Motion

Motion says where a thing came from, where it went, or that a press landed. Anything else stays still. Nothing a
person waits for runs longer than 240 ms, bounces, or delays input: pointer events and focus are live from the first
frame. The one longer thing is a glow, a light going out where something landed: it moves nothing, blocks nothing and
lasts 360 ms. The slower `--motion-ai-*` and `--mo-arrive` times belong to what Ask brings in, and to nothing else.

| Use | Time | Curve |
|---|---|---|
| Press | `--mo-press` 90 ms | `--ease-out` |
| Hover, menus, popovers, tooltips; every exit | `--motion-fast` = `duration-150` = `--mo-exit` 120 ms | in `--ease-out`, exits `--ease-in` |
| Swap in place, cross-fade, a new list row | `--mo-swap` 160 ms | `--ease-out` |
| Move: dialog in, fold, reorder, progress, switch | `--mo-move` = `--motion-base` 180 ms | `--ease-out` |
| Enter from an edge: notice, sheet, selection bar | `--mo-enter` 240 ms | `--ease-out` |
| Glow: a snap caught, a selection arrived, a row dropped | `--mo-glow` = `--motion-glow` 360 ms | `--ease-out`; straight on the canvas |

- **Dialogs** grow from the control that was clicked (`motionInput.ts` sets their origin) and leave the same way.
- **Menus and popovers** grow from their anchor corner. Opened or closed from the keyboard, they and the command palette
  are instant, as is a tooltip beside one already showing.
- **Notices and the selection bar** rise 6 px and fade; on leaving, `leaveGhost` fades a copy, so the real node is gone at once.
- **Folds** open and close by height while the content fades in: every `<details>` by stylesheet, a button-driven fold with
  `FoldMotion`. A menu-like `<details>` opts out with `data-fold="none"`.
- **Lists** (`ListMotion`): rows slide to a new place, a new row (or one carried past several others) fades in, a removed row is gone at once and the rest close up.
  A list with no row in common with the last one, or over 80 rows, does not move.
- **Drag**: the picked-up item dims at hover speed; on drop the list settles as any reorder does.
- **Tabs and segments** glide their mark (`useGlidingMark`); the content under them cross-fades or swaps.
- **Progress** is `ProgressFill`, which slides by transform. **Numbers** change in place, in tabular figures, with no motion.
- **Glow** is light only: `.mo-glow` washes a control in `--accent-veil` once (it draws the element's `::after`), and
  `overlayPulse` in `src/ui/canvas/overlay/overlayMotion.ts` does the same for a mark drawn on the photo.
- **Done** is one tick drawn left to right (`animate-done`), once, where the work finished.

Animate opacity and transform. Height is animated only by a fold, never width, left or top. Under reduced motion the
tokens collapse to 1 ms, 0 px and scale 1. Script takes the same numbers from `MOTION_MS` and `MOTION_EASE` in
`src/ui/primitives/motion.ts` and checks `motionStill()`, because Web Animations, SMIL and smooth scrolling ignore the
stylesheet's reduced-motion rule.

## Icons

One hand: outline icons on a square grid with round caps and joins, in `currentColor` only.

- **Weight** is measured in screen pixels, not grid units: 1.25 px at 12 px and below, 1.5 px from 14 to 20 px, 1.75 px
  from 24 px. `.lucide` in `src/index.css` applies it for a size class and for `size={24}` alike, so a `strokeWidth` prop on an icon has no effect. The Ask glyphs
  use the same weights (`ASK_GLYPH_STROKE_PX`).
- **Size**: 14 px in rows, buttons and panels; 16 px in the tool rail and icon tiles; 12 px only beside 11 px text.
- **Source**: `lucide-react`, except where its drawing closes up at 14 px or looks like a neighbour. Those are drawn in
  `src/ui/icons/` with `createIcon`, on a 16-unit grid with line centers from 2.25 to 13.75, and keep the library's name.
- **Silhouette first**: a tool is known by its outline. Solid ink marks the part that acts (a brush tip, a dropper bulb).
- **One drawing per meaning.** Pairs differ by one stroke: `Eye`/`EyeOff`, `Lock`/`LockOpen`, `Link2`/`Unlink2`,
  `RotateCcw`/`RotateCw`, `Maximize2`/`Minimize2`, `ChevronDown`/`ChevronUp`.
- **Start-up**: only `startupIcons.ts` may be named by a start-up file; everything else there is loaded with its surface.

## Buttons

One system, in `src/ui/primitives/buttonStyles.ts` (recipes) and `.btn` in `src/index.css` (states). The outlined box
on every side is retired: a button separates from its surface by fill, and a row gets its order from one filled
action, quiet fills and ghosts, never from a row of equal outlines (draft-mb-buttons).

| Variant | Recipe | Fill | Label | Use |
| --- | --- | --- | --- | --- |
| Primary | `BUTTON_PRIMARY` | `--action`, hover `--action-hover` | `--on-action` | The view's one forward action. One per view or dialog. |
| Ask | `BUTTON_ASK` | `--ask-action`, hover `--ask-action-hover`, 1 px `--ask` edge | `--on-ask-action` | Ask's own action only (Send, Keep a draft). Coral never marks anything else. |
| Secondary | `BUTTON_SECONDARY` | `--button-fill`, hover `--button-fill-hover` | `--text-primary` | The default for a named action. No outline. |
| Ghost | `BUTTON_GHOST` | none; hover `--button-fill` | `--text-secondary`, hover `--text-primary` | Cancel, Back, Close, toolbars, and the lesser actions of a repeated row. |
| Destructive | `BUTTON_DANGER` | `--danger-action`, hover `--danger-action-hover` | white | A destructive action that is the view's main action. |
| Destructive, quiet | `BUTTON_DANGER_GHOST` | none; hover `--danger-surface` | `--ai-error-raised` | A destructive action among others. |
| Select-trigger | `BUTTON_SELECT`, the `Select` primitive | as Secondary | `--text-primary` | Opens a list and shows the choice: value left, 14 px chevron right. |
| Icon | `BUTTON_ICON`, `_SMALL`, `_MINI` | as Ghost | glyph in `--text-secondary` | A 28, 24 or 20 px square; every icon-only button has a tooltip and a name. |
| Toggle | `BUTTON_TOGGLE`, `BUTTON_CHIP_TOGGLE` | as Ghost; on `--accent-surface-strong` | on `--text-primary` | Stays on. Set `aria-pressed`, never a second class. |
| Segment | `ToggleGroup`, or `BUTTON_SEGMENT` in `SEGMENT_TRACK` | chosen `--segment-thumb`, raised | chosen `--text-primary` | One choice of a few, side by side. Regular weight: the thumb marks the choice. |
| Chip | `BUTTON_CHIP`, `BUTTON_CHIP_GHOST` | as Secondary or Ghost | `--text-primary` | A 24 px round suggestion or small action in running content. One that can be removed is `CHIP_REMOVABLE` with its × inside. |

The rule in short:

1. Every `<button>` that looks like a button carries `btn` from one of these recipes. Rows, cards, tiles, tabs, swatches
   and handles on a photo are not buttons in this sense; they keep the ring and their own look.
2. One filled action in a place. Everything else is quiet or ghost.
3. Every state answers in fill, never in size: rest, one step on hover, one more step pressed. Only the 97% dip moves.
   A thing that is on (toggle, segment, filter chip, choice card) takes the same two steps above its own fill.
4. On, chosen and busy never change the label's weight or the button's width.
5. Heights are 32, 28, 24 (chips, segments, small icons). A 20 px icon still takes a 24 px press (`.btn-hit`).
6. A call site adds layout only.

- **Sizes.** Regular is 28 px (`min-h-7`, `px-3`, 12 px label); large is 32 px (`min-h-8`, `px-3.5`, 13 px label) for
  dialog footers and a view's main action standing alone. Buttons in one row share one size, so they align. A coarse
  pointer raises both to 44 px. `*_WRAPPING` recipes are for a narrow column (Ask beside the photo): 28 px for one
  line, growing by whole 16 px lines.
- **Shape and type.** 8 px radius (`rounded`) for every button, 6 px (`rounded-inner`) for a 24 or 20 px icon square; full round only for 24 px chips and the composer's send
  disc. Labels are medium weight (500), Title Case (sentence case inside Ask cards), never all capitals. An icon is
  14 px, 6 px from the label (`gap-1.5`), before it; a chevron or count comes after.
- **Hover** lifts the fill one step. **Pressed** takes one more step on quiet and ghost buttons
  (`--button-fill-pressed`), darkens a solid one to 94%, turns the drop shadow into a well (`--button-well`), and dips every one to 97% in 90 ms
  (`mo-press`; no dip under reduced motion). **Focus** is the shared 2 px ring: ink on quiet and ghost buttons. A filled button (ink,
  Ask, danger) takes two tones, because no single hue shows on both the fill and the surface: a `--bg-input` keyline
  inside and the ring outside, ink or the Ask hue. A menu row under the pointer has the highlight and no ring.
- **Disabled** is flat and inert whatever the variant: `--button-disabled-fill` (none on a ghost),
  `--button-disabled-text`, no shadow, no hover, no dip, `cursor: default`. A refused coral or ink button therefore
  stops looking pressable instead of fading. A control refused with `aria-disabled` looks the same and keeps focus.
  Anything that is not a `.btn` (a slider, a card, a menu row) fades with `opacity-dim`, never a number.
- **Busy** (`aria-busy="true"`): the button keeps its fill and label, shows `BusyMark` or `EnergyMark` in the icon
  seat, takes `cursor: progress`, and ignores presses. When the words change ("Save" to "Saving…"), use `SteadyLabel`: the
  button is as wide as the longer of the two from the start. With no icon seat, the ring takes the label's place
  (`BUSY_OVERLAY` over `BUSY_UNDER`).
- **Finish.** Light falls from above, and all of it lives in the button's own 1 px border, so nothing moves. A solid
  action has a lit top edge, a darker base, a 5–10% sheen and a 1–2 px drop shadow. A quiet button and the select trigger
  have the same in a whisper (`--button-lit-edge`, `--button-edge`, `--button-base-edge`). A disabled button keeps only
  the edge, so it still reads as a button.
- **The door to Ask** is `BUTTON_ASK_ENTRY` in the editor and on the Projects page: a quiet button led by the spark.
- **Outlines** remain in three places: a control on a photo (`ON_PHOTO_CHIP`), fields (a field has no label inside it),
  and every quiet or disabled button under `prefers-contrast: more`, which restores `--border-control` (the destructive
  fill gains a `--danger` edge).
- **Older call sites.** A `<button>` still written `border border-control bg-input` gets the same fill from
  `src/index.css` in both themes. New code uses the recipes; a call site adds layout (`w-full`, margins), never a fill,
  a border or a disabled look.

Measured from the shipped tokens. Fill against surface uses the 1.30:1
product floor of ADR 0112, not 3:1: the label, at 4.5:1 or more, is what identifies a quiet button.

| Pair | App | Panel | Raised | Dialog | Floor |
| --- | ---: | ---: | ---: | ---: | ---: |
| Light quiet fill / surface | 1.31 | 1.31 | 1.31 | 1.32 | 1.30 |
| Light primary label / quiet fill (hover) | 10.44 (9.26) | 11.61 (10.28) | 12.43 (10.99) | 12.96 (11.46) | 4.5 |
| Light ghost label / surface | 7.10 | 7.92 | 8.49 | 8.86 | 4.5 |
| Light ink fill / surface | 11.17 | 12.45 | 13.35 | 13.94 | 3.0 |
| Light coral edge (`--ask`) / surface | 5.27 | 5.87 | 6.30 | 6.57 | 3.0 |
| Light danger fill / surface | 5.18 | 5.78 | 6.20 | 6.47 | 3.0 |
| Light increased-contrast outline / surface (/ quiet fill) | 3.97 (3.03) | 4.42 (3.37) | 4.74 (3.61) | 4.95 (3.77) | 3.0 |
| Light disabled words / disabled fill | 3.09 | 3.44 | 3.69 | 3.85 | 3.0, inert |
| Dark quiet fill / surface | 1.34 | 1.37 | 1.36 | 1.37 | 1.30 |
| Dark primary label / quiet fill (hover) | 11.63 (9.80) | 9.34 (7.91) | 7.66 (6.57) | 10.16 (8.58) | 4.5 |
| Dark ghost label / surface | 9.79 | 8.01 | 6.53 | 8.69 | 4.5 |
| Dark ink fill / surface | 11.18 | 9.16 | 7.46 | 9.93 | 3.0 |
| Dark coral fill / surface | 6.60 | 5.41 | 4.41 | 5.86 | 3.0 |
| Dark increased-contrast outline / surface | 5.78 | 4.73 | 3.85 | 5.13 | 3.0 |
| Dark disabled words / disabled fill | 4.79 | 3.86 | 3.14 | 4.20 | 3.0, inert |

Labels on solid fills: `--on-action` on `--action` 13.94:1 light (hover 9.12) and 11.18:1 dark (hover 13.55);
`--on-ask-action` on `--ask-action` 6.68:1 (hover 8.09) in both; white on `--danger-action` 6.47:1 light (hover 5.62)
and 5.81:1 dark (hover 5.50). Three pairs sit under 3:1 and rely on the label, which is why they are written down:
the light coral fill against light surfaces (2.06 to 2.58, hence the `--ask` edge), the dark danger fill against dark
surfaces (1.95 to 3.14, hence the increased-contrast edge), and the dark increased-contrast outline against the quiet
fill on a raised panel (2.83; against the panel itself it is 3.85). Secondary text on the quiet fill fails on hover
(4.11 dark raised), so a filled button always carries primary text.

## What deserves a notice
1. **Nothing** when the screen already shows the result: a switched tab, a new row, a changed color.
2. **Quiet notice** (`quietNotificationPolicy`: a line in Recent notifications, read aloud, no card) when the result shows but may be looked up later, such as a file that opened.
3. **Toast** for what the screen cannot show: a refusal, a failure, a file or copy that left the page, or an Undo or other action worth offering now. One sentence, at most one action.
4. **Error** tone means something was tried and failed; a refusal, a wait or a hint is **info**. A warning about a lasting condition stays until the condition ends, and Clear leaves it.
5. **The panel** puts what needs the person first, then newest first, one line per message with repeats counted. Its badge counts only errors not yet seen. It lives in memory; a reload empties it, and conditions that still hold are raised again.
6. **One seat per place.** In the editor, notices stand top-centre under the tab strip, or at the foot of the photo when the selected area lies there. On the project screens they stand at the foot of
   the page column, above the floating bar when one is up and above Cull's filmstrip, so they never cover the search box, a page
   button or Ask. At most two cards show, errors first. A notice never moves the page, and its whole card takes the pointer.

## Layers

What lies over what, app-wide. Use the class; never a number from 30 up. A number under 30 is local to one component.

| Class | Level | What sits there |
|---|---|---|
| `z-page` | 30 | the project screens over the editor, canvas-wide readouts |
| `z-cover` | 40 | what covers a page completely: Cull, a full review, the drop target, the busy cover |
| `z-notice` | 45 | notices, over a page and its cover |
| `z-dialog` | 50 | dialogs, menus, popovers, tooltips |
| `z-over-dialog` | 60 | what opens from a dialog: its menus and tooltips, a second dialog |
| `z-over-studio` | 70 | what opens over a full-screen studio |
| `z-safety` | 100 | a safety question, over everything the app draws |
| `z-safety-confirm` | 110 | the confirmation a safety question opens |

Two surfaces on one level are ordered by where they are in the page, which is how a notice once ended up behind the project page. If
two can show together, give them two levels. A dialog is raised by adding a later class (`z-over-dialog`) to its own.

## Surfaces and chrome

What everything sits in. Derived from the shared dialog, the menu family and the floating material over the photo.

- **Four levels.** Chrome is flat (`bg-app`, `bg-panel`, no shadow). A label or grip lying on a photo is `shadow-raised`. What opens
  over the page (menu, popover, tooltip, notice, canvas bar) is `shadow-floating`. What takes the page over (dialog, drawer) is
  `shadow-dialog`. Tailwind's own `shadow-sm` to `shadow-2xl` resolve to these three, so no fourth depth exists. In Dark the step up is
  mostly a lighter fill and a dark hairline outside the edge; in Light it is a faint ring and a soft neutral shadow, never grey mud.
- **Radius follows size and nesting:** 4 px mark (`rounded-sm`: swatch, key cap, small thumbnail), 6 px `rounded-inner` (a row or tooltip:
  10 px surface less its 4 px padding), 8 px `rounded` (control, tile, card), 10 px `rounded-floating`, 12 px `rounded-panel`, 14 px
  `rounded-dialog`, and `rounded-full` for pills. A 2 px or 3 px corner belongs only to a drawn glyph.
- **A hairline is one device pixel.** Dividers and surface edges use `border-hairline` (or `border-border`, `border-strong` on one side),
  `divide-hairline`, or a 1 px `bg-hairline` rule. `src/index.css` thins them to half a CSS pixel on a 2x screen and deepens the ink to
  match. Increased contrast keeps the full pixel. A border that says something (danger, warning, selected) stays 1 px or more.
- **One backdrop:** `bg-scrim` with a 2 px blur behind every dialog and drawer.
- **Spacing is on the 4 px grid** (2 px inside compact rows). Dialog: 16 px sides, 12 px header and footer, close at the top right, actions
  right-aligned with the primary last. Menu: 4 px frame, 28 px rows, 8 px row sides, keys and arrows on one right edge.
- **Type:** 20 px semibold page title or big number, 15 px semibold dialog title, 13 px semibold group title, 12 px body and labels (medium
  when it names a thing), 11 px help. A section label is 11 px semibold uppercase, muted. Nothing else.
- **Scrollbars** are a thumb with no track, so they take the colour of whatever they sit on.

## Form controls

One family, drawn by the primitives in `src/ui/primitives` and the control baseline in `src/index.css`. A call site adds
layout only (width, margin, a minimum height for a text area), never a fill, an edge or a disabled look.

- **Sizes.** 28 px with 12 px text in panels, option bars and Ask; 32 px with 13 px text in dialogs. 8 px radius. A coarse
  pointer raises both to 44 px. Check marks are 16 px, a switch 30 × 18, a color chip 22; the row around them is the target.
- **Fields** (`TextField`, `TEXT_FIELD_CLASS`, `FIELD_CLASS`, `TEXT_AREA_CLASS`, `NumberInput`, `SearchInput`) are
  `--field-fill` with no edge, and words start 8 px in, as a Select's do. Hover lifts the fill, focus draws the shared ring, a refused value a 1 px `--danger` edge,
  disabled goes flat with quiet words. A placeholder is `--text-muted`, never the browser's grey.
- **Numbers** are tabular and right-aligned, with the unit muted inside the field. Drag the label to scrub, Shift ×10,
  Alt fine; type arithmetic where the field allows it. More than one value reads "Mixed" in the placeholder's tone.
- **Slider.** A 4 px track, an ink fill, a 16 px thumb inside a 24 px target. Hover takes the thumb to 18 px with a thin
  halo, a press widens the halo. A ± control fills from its zero, whose tick stays on the track. The value sits on the
  label row; a bubble repeats it over the thumb only during a drag. Double-click the thumb or the name to reset.
- **Effect amounts** all use `ScalarSliderControl`: a stored share (0..1, −1..1) reads and types as a percentage. A
  channel amount fills in its channel's color, a radius or size may carry a 14 px picture after its name, and a tone
  count shows its tones. Only an angle, a point, a pair, a threshold, a seed or a matrix gets its own control.
- **Row.** Name left, figure right on one baseline, track below. The figure ends where the track ends (`flush`).
- **Marks.** Checked, mixed (a dash) and chosen are `--on-accent` on `--accent`. A check on a photo (`on-photo-check`) is a
  white box in a dark casing over a dark veil, so it shows on any backdrop in both appearances.
- **Choice cards** (`src/ui/primitives/choiceCard.ts`): `--control-fill` with no line at rest, one step lighter on hover,
  `--accent-surface` with a 1.5 px ink edge when chosen, the shared ring on focus. Increased contrast outlines the resting card.
- **Nothing moves when a value changes.** A figure grows into its own side of the row, a select is as wide as its
  widest option (up to 16 characters), the drag bubble floats.
- No hand-written field recipe outside the primitives.

## Empty, first-run and result moments

"Nothing here yet", "no results", "drop here" and "all done" share one shape: a spot illustration, one short line, one
action. Drawings live in `src/ui/primitives/spots-lazy/spotArt.tsx`; `Spot` loads them on demand and holds their space.

- **Show the thing.** A drawing is the subject acting: photos fanning into a set, a photo landing in a folder, a check
  settling. If it would not explain the line beside it, use no drawing.
- **One grammar**, taken from the Ask glyphs: the rounded frame with a hill line is a photo; dashed means not there yet;
  the one tinted shape (`currentColor` at 14%) is what changes. Line art at 1.5 px whatever the size, round caps, no
  second hue, no gradient, no shadow.
- **Sizes** are 4:3 by width: 120 px for a page, 96 px for a dialog, 72 px for a dock panel, 64 px beside a result
  or in the short Layers list.
  A dock panel too short for a drawing (Navigator, Scopes, Channels) and a warning keep their 20 to 24 px icon.
- **Motion** happens once, on appear: parts settle in with `mo-reveal`, a check draws with `mo-tick`. Nothing loops,
  and under reduced motion the drawing is simply there.
- **Shared parts:** `HubEmptyState` (page), `DialogEmptyState` (dialog, popover), `DockPanelEmpty` (dock). A call site
  names a spot; it never draws one. An empty sub-list inside a busy panel stays one quiet sentence.
  A drawing is decoration, hidden from assistive technology: the line says it.
- **Error screens** draw one still frame inline (`BrokenFrame`), because the lazy module may be what failed to load.

## Ask's living details

Ask feels alive because it answers what a person or the work just did, never because something moves for its own sake.

- **One drawing.** Ask's spark, ring, tick, cross and bar come from `src/ui/primitives/askSpark.ts`; no component writes
  their path again. The spark is where Ask acts, a ring is a state, a tick is settled, a bar across the ring is refused or
  discarded, a dash is not there yet. On Ask's own mark the top-right seat says what waits: a small spark is a draft, a dot is
  a question for the person, a level bar is a request Ask cannot do. Shape tells states apart; the Ask hue only says "now".
- **Real states only.** A mark reads a fact already on screen: idle, listening, thinking, done (a draft waits), needs you,
  refused, held. No clock stands in for progress, and nothing looks sent, kept or charged before it is.
- **Steps are a track** (`AskStepTrack`): finished dots, one wide live dot, open dots, and a line that fills when the next
  step starts. A measured share fills a ring or a bar; an unmeasured one never shows a share.
- **One loop per place.** Only work in progress loops, at `--mo-tempo`. Arrivals and settles play once: a draft opens over
  the photo, a tick draws itself, a kept item swells no more than 1.06.
- **Touch answers.** A row that offers a picture lifts the picture (`ASK_LIFT_CLASS`), not the row; a press dips with `mo-press`. A tool that
  is on carries the Ask tint alone, so the box's own focus line stays the only Ask outline.
- **Still form.** Under reduced motion every state above reads by shape and colour with nothing moving.

## Canvas cursors and marks

One ink system for everything under the pointer or drawn over the photo. It must read on a white backdrop, a black one
and a busy one, so every line is two lines: the ink, and a casing of the opposite tone on both sides of it.

- **Cursors** are near-black shapes in a white casing, from `src/ui/canvas/cursors/canvasCursors.ts`. Each is drawn in a
  32 px box with straight lines on half pixels, names its hotspot, and falls back to the nearest system cursor. The
  hotspot is where the press lands: a nib's or pipette's tip, a crosshair's open center.
- **A small badge** at the lower right says what a held key changes: + add, − subtract, × intersect, a square for
  constrain (with a dot when it grows from the center), a circle for "closes the path".
- **Directions are true.** Resize arrows cross the side they move and turn arrows wrap the corner they are at, in 15° steps.
- **Marks** use `--canvas-ink` with its casing, through `src/ui/canvas/overlay/markPainters.ts`: 1 px in Dark, 2 px in
  Light. Solid is there; dashed is not committed yet (or is a boundary that will not print).
- **Handles** are white in an ink outline. A square resizes, a diamond on a side stretches it, a circle turns or bends.
  Under the pointer a handle grows by 2 px; held or selected it fills with ink. It never changes hue.
- **The crop frame** is the one white mark: it is the edge of the picture. Its grips thicken in the same two steps.
- **Readouts** (size, angle, position) share one plate: dark in both appearances, 11 px type, and a width that
  holds still while the digits change.

## Copy conventions (product voice — binding for all user-facing strings)
One product voice across menus, dialogs, tooltips, toasts, and empty states:

User-facing sentences live in a copy module and are interpolated at render sites. Tests import those
copy constants or template functions; they never quote the sentence.

- **Ellipsis** — always the Unicode `…` (U+2026), never three ASCII dots. A trailing `…` is purely
  cosmetic "opens further input"; it never drives behavior (menu/command logic reads an explicit
  `opensDialog` field, not the label suffix).
- **Case** — dialog titles and menu items are **Title Case** ("Close Document", "Export for Web…").
  Tooltips and input placeholders are **sentence case**. Inline Ask cards (the Send card and its
  follow-up offer) use **sentence case** for their controls and checkbox labels; the dialogs they open keep
  Title Case titles.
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
- **Product name** — it is **GIMPshop Web**, and code takes it from `src/lib/brand.ts` and the logo from
  `src/lib/brandDrawing.ts`; `npm run brand` carries both everywhere else.
- **Dimensions** — dimensions are `W × H px` through `dimensionText`; sample grids are `N×N` through
  `gridText`; an ASCII `x` between numbers is a filename, never copy.
- **Arrows** — before-and-after and menu paths use `→` through `arrowText`; never `->` or `>`.
- **Counts** — counts go through `countNoun`; a bare plural after a number is a defect.
