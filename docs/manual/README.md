# The GIMPshop Web manual

Twenty-seven task-shaped chapters covering the editor as it actually ships. Everything here
describes a browser application: your files are read by the browser and your pixels are processed
on your GPU. The default standalone path does not upload them. The explicit exceptions are a
hosted project's per-project **Cloud backup**, the separately built `agentic` artifact's
operator-selected BYO-key provider source, and the documented development/hosted provider routes;
each has its own review and consent boundary.

This set replaced the older monolithic `docs/USER_GUIDE.md`. The split is finished: every section
of that guide was compared against the chapters, anything it alone said was folded into the
owning chapter, and the old file is now a redirect stub whose only job is to map its former
sections to chapters so old links keep working. These chapters are the sole source of truth for
user-facing behaviour. `docs/CAPABILITY_MATRIX.md` was rebuilt on 2026-09-02 as status-led
sections reconciled with ADR 0024; where a chapter and the matrix still disagree about what is
*shipped versus gated*, read [Known gaps and caveats](#known-gaps-and-caveats) first, then treat
the disagreement as a bug in whichever is older and fix it.

---

## Start here

A new user should read five chapters, in this order, and stop:

1. **[Overview and first run](overview.md)** — what the app is, where your data lives, the two
   workspaces, and a five-minute first session.
2. **[Common workflows](common-workflows.md)** — short, outcome-first routes through the most common
   edits, reviews, and exports.
3. **[The Project Hub](project-hub.md)** — the front door. Every boot lands here; the editor is
   something you enter from it.
4. **[Documents, tabs, and file formats](documents-and-files.md)** — getting an image on screen
   and understanding which format keeps your layers.
5. **[Saving, exporting, and delivery](saving-and-export.md)** — getting work back out again.

If you would rather describe a change than find the control for it, read
**[Ask](ask.md)** next — it is the plain-language surface, and everything it does is reviewable
before it touches your document.

Then read whichever of **[Layers, groups, and masks](layers.md)**,
**[Selections and masks](selections.md)**, or **[Non-destructive adjustments](adjustments.md)**
matches what you are actually trying to do. Keep
**[Shortcuts and the command palette](shortcuts-and-command-palette.md)** open in a second tab —
`Cmd/Ctrl+K` finds any command in the app, so it is the fastest way out of "where is that?".

---

## The chapters

### Getting oriented

| Chapter | What it covers | Who it is for |
| --- | --- | --- |
| [overview.md](overview.md) | What the app is and is not, the local-only data story, the Project Hub, Essentials vs Pro, a region-by-region tour of the window, and the failure states you might hit on day one | Everyone, first |
| [common-workflows.md](common-workflows.md) | Eight outcome-first routes through opening and saving, editable tone work, spot healing, text boxes, the Review inbox, Agent Run, the agentic BYO-key boundary, and web export | Anyone who wants the shortest safe route to a result |
| [project-hub.md](project-hub.md) | Recents, the project library, culling with star ratings and pick/reject flags, per-document version history, notes, search, portable `.gimpshoproj` archives, and Cloud backup | Anyone with more than a handful of files |
| [shortcuts-and-command-palette.md](shortcuts-and-command-palette.md) | The command palette in both workspaces, search and pinning, the complete published keyboard map, and where shortcuts deliberately stop working | Keyboard-first users; anyone hunting a command |
| [accessibility.md](accessibility.md) | Full keyboard operation of the editor and of Agent Run, landmarks and roving tab stops, what screen readers are actually told, reduced-motion behaviour, focus management, theme and contrast handling — and an honest list of the known gaps | Anyone using assistive technology, or reviewing this app for it |
| [preferences-and-shell.md](preferences-and-shell.md) | The **Preferences** dialog (workspace experience, appearance, workspace toggles and Reset Workspace, foreground/background colours), the Essentials contextual action bar, the **Editor Handoff Pack** and what is inside it, and the notification centre behind the bell | Anyone tuning the app, or reporting a bug |
| [hosted-access.md](hosted-access.md) | **Hosted builds only.** Email sign-in and the security check, the free-seat pool and the admission lease, **Free capacity reached** and Pro checkout, the account button, billing returns, sign-out with or without erasing local data, account deletion, and every gate error | Anyone using a deployment that asks them to sign in — and anyone checking what a hosted build sends |

### Editing

| Chapter | What it covers | Who it is for |
| --- | --- | --- |
| [documents-and-files.md](documents-and-files.md) | Creating and opening documents, the 24-tab limit and document isolation, and every readable/writable format — `.gimpshop`, `.ora`, `.psd`, flat images, `.gimpshoproj` | Anyone asking "will this file open?" or "which format keeps my layers?" |
| [canvas-and-view.md](canvas-and-view.md) | Zoom, pan, fit and frame, the Navigator, rulers, guides and snapping, the pixel grid, before/after comparison, annotations, and view persistence | Everyone; read it early, it removes a lot of friction |
| [layers.md](layers.md) | The five layer types, groups and pass-through, clipping masks, opacity and blend modes, layer masks, layer styles, merging and stamping, and stack search/filtering | Anyone doing composite work |
| [selections.md](selections.md) | What a selection actually is, all four selection tools, selection algebra, feather/grow/shrink/border, Color Range, Quick Mask, and saved selections | Anyone masking or retouching |
| [transform-and-crop.md](transform-and-crop.md) | Move, Free Transform (scale/rotate/skew/perspective), numeric geometry, fit/fill/crop, the Crop tool, Canvas Size, Image Size, Content-Aware Scale, and flips | Anyone changing geometry |
| [painting.md](painting.md) | Every pointer-driven pixel tool — Brush, Pencil, Eraser, Bucket, Gradient, Clone, Healing, Smudge, Blur/Sharpen, Dodge/Burn, Sponge, Liquify — plus tool options, brush tips, and symmetry | Retouchers and illustrators |
| [text-and-vector.md](text-and-vector.md) | Editable type, the font browser and installed-font loading, Type Styles, positioning and fitting, text-to-selection, the Pen and Shape tools, and rasterizing | Anyone setting type or drawing shapes |

### Looks and colour

| Chapter | What it covers | Who it is for |
| --- | --- | --- |
| [adjustments.md](adjustments.md) | The non-destructive per-layer effect stack, effects vs adjustment layers, the full 61-operation catalog with parameters, Curves and Levels, ordering/solo/bypass, and the auto corrections | Anyone doing tonal or colour work |
| [filters.md](filters.md) | The same 60 effects from the Filter-menu side, plus the 25 **photo actions**: 23 destructive whole-layer operations, selection-bounded Content-Aware Fill, and read-only Extract Palette; their working-resolution caps; and how to tell similar-sounding entries apart | Anyone reaching for a filter |
| [presets-and-looks.md](presets-and-looks.md) | The 24 built-in look presets and how auditioning works, the four Auto corrections, the 11 FX presets, Type Style presets, and saving/managing your own | Anyone who wants a starting point rather than a slider |
| [color-management.md](color-management.md) | Foreground/background colour, the Color Picker and pinned readouts, contrast checking, palettes, the document's colour settings, embedded ICC profiles, the Scopes panel, and the histogram | Colour-critical work; print and web delivery |

### Output and recovery

| Chapter | What it covers | Who it is for |
| --- | --- | --- |
| [saving-and-export.md](saving-and-export.md) | Choosing between save/export/deliver, the `.gimpshop` project format, Quick Export PNG, the Export for Web dialog (formats, metadata, the size queue, presets), and what each format preserves or loses | Everyone, before they ship anything |
| [history-and-undo.md](history-and-undo.md) | The undo timeline, the visual scrubber, searching and filtering history, named snapshots, memory accounting and trimming, and what does and does not create a step | Anyone who has ever lost work |
| [performance-and-privacy.md](performance-and-privacy.md) | How a frame is drawn, the Performance HUD, memory budgets and the refusals they cause, what is stored on this device, offline install as a PWA, crash recovery, and exactly what leaves your device in each build | Users on large documents; anyone with a privacy question |

### Automation and agents

| Chapter | What it covers | Who it is for |
| --- | --- | --- |
| [ask.md](ask.md) | **Ask** — the plain-language surface: opening it, the three involvement modes, the request → checked draft → **Keep** loop with native Undo, partial drafts, reviewed areas and **Protect This Area**, taste comparisons, **Follow This Edit**, the model sharing review and its allowance, **Review a Series**, saved **Context** and **Forget**, Stop/Continue, and the **Advanced Details** handoff | Anyone who wants to describe a change in words rather than find a slider |
| [automation-recipes.md](automation-recipes.md) | Recipe JSON and its eleven step types, the Automation panel, parameters and variant queues, batches, project batches queued to **Jobs**, task packs, the Creative Brief Planner, run reports, and the agent bridge | Power users automating repeatable design loops |
| [agent-run.md](agent-run.md) | The specialized workspace reached from Ask's **Advanced Details**: the Ask / Watch / Decide workspace and Ledger drawer, consent and the exact preview, the trust dial and operation policy, budgets, repair, rollback, run history, and the keyboard path | Anyone who needs per-step proposals, budgets, rollback, or Reviewed Procedures |
| [ai-and-automation.md](ai-and-automation.md) | The **AI & Automation** workspace: AI Treatment and Batch Treatment, planning-only Full Project Request / Project Intent, Mark Regions Locally with its Content-Aware Fill / Opaque Cover / Regional Blur choice and local segmentation, and Adaptive Batch Treatment — including why Regional Blur is **not** secure redaction | Anyone using the project-first AI lanes; **essential reading before blurring anything for privacy** |
| [reviewed-procedures.md](reviewed-procedures.md) | Importing, auditing, binding, and stepping through `agent-procedure-v1/v2/v3` JSON, the V3 language, Procedure M schedules, the Skill Library, and recovery | Advanced/technical users running saved procedures |
| [provenance-inspector.md](provenance-inspector.md) | The read-only Pixel Provenance Inspector: why one pixel is the colour it is, stage by stage, with ΔE ranking, collapsed rows, and the 64-stage cap | Debugging "why doesn't this filter look like it did anything?" |

---

## Known gaps and caveats

Stated plainly, because a manual that hides its own holes is worse than a short one.

### 1. Agent Run's availability is described inconsistently across the set

Since [ADR 0024](../adr/0024-keyless-agent-run-ships.md), Agent Run's keyless on-device planner
**ships in built apps** (hosted, installed, offline); the optional Gemini companion stays
local-development-only. The separate `agentic` artifact can additionally offer direct OpenAI or
Gemini browser sources backed by an operator-supplied key, as defined by ADR 0046. `overview.md`, `agent-run.md`, `automation-recipes.md`,
`performance-and-privacy.md`, `saving-and-export.md`, `shortcuts-and-command-palette.md`, and
`reviewed-procedures.md` say this correctly.

**FIXED.** Seven chapters had inherited the pre-ADR-0024 line that Agent Run is dev-server-only
and absent from static and hosted builds — `filters.md`, `adjustments.md`, `history-and-undo.md`,
`layers.md`, `selections.md`, `presets-and-looks.md`, `transform-and-crop.md`. All seven now state
the shipped behaviour. (Their *authority* statements — one bounded operation at a time, review
after every edit, four committed edits per run — were always correct and are unchanged.)

The root cause was `docs/CAPABILITY_MATRIX.md`, which most chapters defer to, and it had the claim
**backwards**. `scripts/agent-run-build-flags.ts:10` resolves `__AGENT_RUNS__` as
`GIMPSHOP_AGENT_RUNS !== '0'` — opt-*out*, in `serve` and `build` alike — while line 12 gates only
`__LOCAL_AI_COMPANION__` on `command === 'serve' && GIMPSHOP_LOCAL_AI === '1'`. So the *surface*
ships everywhere with its keyless on-device planner; the *Gemini companion* is what needs a local
dev server. ADR 0046's direct browser transports are instead gated by the distinct
`__AGENTIC_PROVIDERS__` artifact boundary. The matrix has been corrected, including its "How To
Read" preamble.

This is the most useful thing this audit found. An authoritative capability document told users a
shipped feature did not exist in their build, and it propagated into a third of the manual set
precisely *because* the writers were doing the right thing and deferring to it.

No chapter describes the *old layout*. The right-dock Automation accordion and the forced switch
to Pro are gone from the app and gone from the manual; every chapter that mentions the layout
describes the dedicated full-height workspace correctly.

### 2. Two smaller factual conflicts — both FIXED

- **Where the segmentation model lives.** `overview.md` places the ~26 MB raw first-use LiteRT runtime plus model "behind the
  Automation panel"; it is behind **Local Region Treatment**. Confirmed: `AutomationPanel.tsx` has
  zero references to `LocalSegmentation`, while `LocalRegionCleanupWorkspace.tsx:105` imports the
  mask panel. `overview.md` corrected.
- **The Agent Run menu path.** Two chapters said **Window ▸ Agent Run…**. `MenuBar.tsx:3259` puts
  `agentRunItem()` inside the `Panels` submenu, so the two-level path is right. The item's label is
  now **Ask…** (`MenuBar.tsx:2168`, `ASK_ENTRY_COPY.menu`), so the path reads
  **Window ▸ Panels ▸ Ask…**. Both corrected.

### 3. Surfaces with no chapter at all

- ~~**Ask's own surface.**~~ — **FIXED.** The manual described the specialized Agent Run workspace
  in depth and reached **Ask** only as a doorway into it. [ask.md](ask.md) now documents Ask itself:
  its entry points, involvement modes, the request → checked draft → **Keep** loop, partial drafts,
  reviewed areas and **Protect This Area**, taste comparisons, **Follow This Edit**, the model
  sharing review, **Review a Series**, **Context** and **Forget**, and the **Advanced Details**
  handoff. The canonical atlas, pinned in `scripts/docs-screenshot-manifest.ts`, is now pinned at
  thirteen states: `ask-checked-draft.jpg` is captured through Ask's own public entry and composer
  and embedded in [ask.md](ask.md).
- ~~**The AI & Automation workspace**, other than its reusable-recipe lane~~ — **FIXED.**
  **AI Treatment**, planning-only **Full Project Request** / **Project Intent**, **Mark Regions
  Locally** (Local Region Treatment, including the local segmentation candidates and the
  Content-Aware Fill / Opaque Cover / Regional Blur choice), and **Adaptive Batch Treatment** are
  now covered by [ai-and-automation.md](ai-and-automation.md), which leads with the safety
  boundaries — chiefly that Regional Blur is cosmetic and **not** secure redaction.
- **Hosted-build access.** Signing in, the "Check your email" step, the free-seat pool and the
  **Free capacity reached** / Pro checkout screen, **Workspace access needs attention**, the
  account button, deleting an account, and signing out with **Erase local workspace and sign
  out**. `performance-and-privacy.md` says what those network calls carry and `project-hub.md`
  covers Cloud backup, but no chapter walks a hosted user through the flow.
- **The Preferences dialog** as a surface. `overview.md` mentions its *Workspace experience* and
  *Appearance* sections in passing; its *Workspace* (rulers, pixel grid, show panels) and
  *Colors* (foreground/background) sections are undocumented.
- **The Essentials contextual action bar.** Named twice in `overview.md` and given one row in
  `presets-and-looks.md`, but never explained on its own terms.
- **The Editor Handoff Pack** (`Shift+Cmd/Ctrl+H`, and the Pro top-bar handoff button). It
  appears in the shortcut table and the window tour; what it produces is never described.
- **The notification centre** (the bell above the zoom bar). Only its **Export diagnostics**
  action is documented, in `performance-and-privacy.md`.
- **Accessibility as a topic.** Skip-to-canvas, keyboard-operable resize handles, live regions,
  reduced-motion behaviour, and the contrast readout are each mentioned where they arise, but
  there is no consolidated chapter for someone using assistive technology.

### 4. Deliberate overlaps

`documents-and-files.md` and `saving-and-export.md` both cover export; the first is
format-oriented ("what is inside a TIFF?"), the second delivery-oriented ("how do I ship this?").
`adjustments.md` and `filters.md` both cover the 61-operation catalog from different menus.
`agent-run.md` and `reviewed-procedures.md` both describe the same workspace, one tab each.
These are intentional, and their numbers agree.

---

## Related documents

- `docs/USER_GUIDE.md` — the retired monolith, now a redirect stub mapping its old sections to
  these chapters.
- `docs/CAPABILITY_MATRIX.md` — the project-wide shipped / gated / not-promised boundary, one
  status-led section per capability, reconciled with ADR 0024 on 2026-09-02.
- [`docs/GLOSSARY.md`](../GLOSSARY.md) — side-by-side definitions and owners for the automation
  vocabulary (recipe, procedure, brief, proposal, treatment, look…).
- [`docs/README.md`](../README.md) — the routing table for everything under `docs/`.
- `docs/AUTOMATION.md` — the automation and LLM tooling reference.
- `docs/ARCHITECTURE.md` — the contributor map of model, state, rendering, UI, and file IO.
- `docs/adr/` — the decision records the chapters cite by number.
