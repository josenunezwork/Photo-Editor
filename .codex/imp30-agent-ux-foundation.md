# IMP30 — Agent UX overhaul: the shared foundation

**Every lane reads this file first. It is the contract that makes six parallel lanes
add up to one product instead of six.**

Baseline commit: `68bed8f`.

## The problem we are fixing

Measured on the lane tip, not asserted:

- Agent Run lives in a **~330 px right-dock accordion, three levels deep** — inside
  "INSPECTOR & PRECISION", below "STACK & HISTORY", collapsed by default. The most
  consequential feature in the app has the least room in it.
- Opening Agent Run **silently rewrites the whole workspace to Pro** and announces it with a
  toast. A global mode change as a side effect of opening a panel.
- Section subtitles **truncate mid-word** ("Keep Layers visible while you tune th…").
- Four control idioms — buttons, a tab pair, a checkbox, a status dot — stack in one narrow
  column with no hierarchy.
- The surface is **48,240 lines across ~60 components and 8 separate "workspace" roots**,
  including two near-duplicate `ReviewedProcedureWorkspace` versions. There is no single place
  where "using the agent" happens.

The goal is not decoration. It is that a person can start a run, understand what the agent is
doing while it does it, decide confidently about what it produced, and find that decision again
later.

## The decided shape

**A dedicated full-height Agent workspace.** Not a modal, not a 330 px accordion.

The canvas stays visible — this is a photo editor and the agent's work is *on the image*. A
surface that hides the canvas to show text about the canvas is the wrong surface.

    ┌──────────────────────────────────────────────────────────────┐
    │  App chrome (unchanged)                                      │
    ├───────────────────────────────┬──────────────────────────────┤
    │                               │  INTAKE       (lane B)       │
    │                               ├──────────────────────────────┤
    │   STAGE                       │  STREAM       (lane C)       │
    │   canvas, unchanged           │  what it is doing, now       │
    │   the agent's work is here    ├──────────────────────────────┤
    │                               │  DECISION     (lane D)       │
    │                               │  approve / undo / repair     │
    ├───────────────────────────────┴──────────────────────────────┤
    │  LEDGER (lane E) — collapsible drawer: history, receipts      │
    └──────────────────────────────────────────────────────────────┘

**Region ownership is exclusive.** A lane styles its own region's leaf components and nothing
else.

## Hard rules

**1. `AgentRunWorkspace.tsx` belongs to Lane A alone.**
It is 7,278 lines and every lane's components are rendered from it. If your lane needs a prop,
a callback, or a slot that does not exist, **do not edit that file**. Report the exact signature
you need in your final message. Lane A and integration will wire it. A lane that edits the shell
will conflict with every other lane.

**2. No lane changes behaviour.** This is a UX and presentation overhaul. Do not change what a
control does, what an authority gate requires, which commands exist, or any ADR-governed
semantics. If a component's *behaviour* looks wrong, say so in your report; do not fix it here.

**3. No new dependencies.** Tailwind + Radix + the existing token set. No animation libraries,
no icon packs beyond `lucide-react`, no CSS-in-JS.

**4. Copy is Lane F's.** Every other lane leaves user-visible strings exactly as they are, even
obviously bad ones. Two lanes rewriting the same sentence is a merge conflict with no winner.
Note bad copy in your report instead.

**5. Nothing may regress the bundle gate.** `PLAN.md` documents the budgets. Measure before and
after. If your lane pushes a budget, lazy-load rather than raising a constant.

**6. Tests: update expected values, never weaken an assertion.** If a test asserts copy or
structure you changed, update it to the new truth. Never replace an exact assertion with a
range, an `expect.any`, or a skip. A test that has to be deleted to make your change pass is a
signal to stop and report.

## The visual language

### Spacing
4 px base unit. Use `4 / 8 / 12 / 16 / 24 / 32`. Nothing else. Region padding is `16`; stacked
cards gap `12`; related controls inside a card gap `8`.

### Type
Four sizes only, all existing Tailwind steps:
- `text-[11px]` — metadata, counts, timestamps. Never for anything actionable.
- `text-[12px]` — body default for this surface.
- `text-[13px]` — card titles and control labels.
- `text-[15px]` — region headings. One per region, maximum.

Weight: `font-medium` for titles, normal for everything else. No bold body text.

### Density and truncation
**Truncation is a bug, not a style.** Never `truncate` a sentence that carries meaning. If a
string does not fit: wrap it, put it on its own row, or move it behind a disclosure. Names of
user objects (documents, layers, presets) may truncate with a `title` attribute; explanations
never may.

One control idiom per row. Do not put a button, a checkbox, and a tab pair in the same visual
line.

### State colour is semantic, never decorative
Agent state is the primary thing this surface communicates. Use the existing semantic tokens
(`--accent`, `--border`, `--panel`, `--panel-raised`, `--muted`, `--primary`, `--secondary`) and
map every agent state to exactly one treatment:

| State | Treatment |
|---|---|
| Idle / ready | default panel, no accent |
| Waiting on the operator | accent border, label text in `--primary` — the only place accent border is used (corrected 2026-08-26; see the CORRECTION below) |
| Working | animated indeterminate indicator, no accent border |
| Succeeded | neutral panel, success text only |
| Failed / refused | destructive left border and icon, label text in `--primary` (corrected 2026-08-26; see the CORRECTION below) |
| Reverted / undone | muted panel, strikethrough-free, explicit "undone" label |

**Colour is never the only carrier.** Every state also has a text label and, where one exists, an
icon. A person who cannot distinguish the accent from the destructive token must be able to read
the state.

**CORRECTION — the state-colour rule above was unsafe as first written.** Lane G measured the two
state tokens against the surfaces they actually sit on:

| Token | on `--bg-panel` | on `--bg-panel-raised` | on `--bg-hover` |
|---|---|---|---|
| `--danger` | 4.00:1 | 3.59:1 | 3.28:1 |
| `--accent` | 4.09:1 | 3.67:1 | 3.35:1 |

WCAG 2.2 requires **4.5:1 for text** (1.4.3) but only **3:1 for borders, glyphs and UI components**
(1.4.11). Every figure above fails the first and passes the second, so the boundary is exact:

- **`accent` and `danger` may carry state as a border, an icon, a fill, or a rule.** Compliant on
  all three surfaces.
- **They may never be the colour of the label text itself.** Label text uses `--primary` or
  `--secondary`.

This is Lane D's "hue on the glyph, label in a compliant colour" pattern promoted from one lane's
preference to the rule. It needs no new tokens.

Two related measurements, neither fixable inside a single lane: the opacity-modifier classes
(`border-accent/40`, `bg-danger/10`) emit **no CSS at all** — Tailwind 3 cannot apply a modifier to
a bare `var(--token)` colour — so roughly 340 such classes app-wide are dead and the element falls
back to Preflight's `#e5e7eb`. And there is **no `success` or `warn` token**, which is why ~150
hard-coded palette classes exist; several measure 1.03:1 on the light theme.

### Motion
- Transitions: `duration-150 ease-pro`. Longer than `200ms` on this surface reads as lag.

  **CORRECTED.** This originally said `150ms ease-out`, which is not the curve this codebase uses.
  The house easing is `ease-pro` — `cubic-bezier(0.2, 0, 0, 1)`, `tailwind.config.js:39` — and
  before IMP30 there was exactly **one** `ease-out` in all of `src/ui`. Six lanes followed the
  contract literally, which put 19 `ease-out` against 15 `ease-pro` on adjacent elements of one
  surface. Swept to `ease-pro` at integration; `src/ui` now contains zero `ease-out`. My error, and
  a good illustration that a contract copied from general practice rather than read out of the
  codebase will be followed faithfully into a regression.
- Only `opacity` and `transform` are animated. Never animate layout properties.
- `prefers-reduced-motion: reduce` disables transform and any looping animation; opacity fades
  may remain. Indeterminate progress becomes a static label.
- Nothing on this surface may pulse, bounce, or loop except a single in-flight indicator.

### Focus and hit targets
Follow the existing `.focus-ring` box-shadow idiom already used across `src/ui`. Interactive
targets are at least `44 px` in the smallest dimension — the codebase already uses `min-h-11`.
Focus order follows visual order; a focus trap exists only in genuine modals.

## Verification every lane runs

    npm run typecheck
    npm run build
    npx vitest run --no-file-parallelism

**Use `--no-file-parallelism`.** At the baseline commit the suite is fully green serially
(639 files, 8,183 tests). Under file parallelism one test —
`ReviewedProcedureWorkspace.test.tsx > "reclaims a pending V3 lease…"` — fails from cross-file
state pollution. It is **pre-existing, known, tracked separately, and not yours**. Do not
investigate it, do not fix it, do not count it against your lane.

## What each lane reports back

1. Every file changed, and why.
2. Any prop/slot/callback you need from `AgentRunWorkspace.tsx`, with its exact signature.
3. Bad copy you deliberately left alone, for Lane F.
4. Behaviour that looks wrong, which you deliberately did not fix.
5. Before/after bundle numbers.
6. Anything in this document that turned out to be wrong about the code.
