# The GIMPshop Web manual

Use **Start here** to reach a task, then use the chapter table as a reference. This index routes
people to current workflows; the linked capability matrix defines availability and authority.

Thirty-two task-shaped chapters covering the editor as it actually ships. Everything here
describes a browser application: files are read and image operations run locally,
using WebGL2 for compositing and TypeScript for CPU processing. The default standalone path does not upload them. The explicit exceptions are a
hosted project's per-project **Cloud backup**, the separately built `agentic` artifact's
operator-selected BYO-key provider source, and the documented development/hosted provider routes;
each has its own review and consent boundary.

`docs/USER_GUIDE.md` remains a redirect for older links. For an availability or authority decision,
use the current [capability matrix](../CAPABILITY_MATRIX.md); this manual explains how a visible
control is used and links to the chapter that supplies its detailed limits.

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

For shell-driven product folders, see **[Prepare a shop catalog](catalogue.md)** for listing
continuity, staged results, exception records and selective retries.

Then read whichever of **[Layers, groups, and masks](layers.md)**,
**[Selections and masks](selections.md)**, or **[Non-destructive adjustments](adjustments.md)**
matches what you are actually trying to do. Keep
**[Shortcuts and Search Commands](shortcuts-and-command-palette.md)** open in a second tab —
`Cmd/Ctrl+K` finds any command in the app, so it is the fastest way out of "where is that?".

---

## The chapters

### Getting oriented

| Chapter | What it covers | Who it is for |
| --- | --- | --- |
| [overview.md](overview.md) | What the app is and is not, the local-only data story, the Project Hub, Essentials vs Pro, a region-by-region tour of the window, and the failure states you might hit on day one | Everyone, first |
| [common-workflows.md](common-workflows.md) | Nine outcome-first routes through opening and saving, editable tone work, spot healing, shop-ready product photos, text boxes, project review, Ask and web export | Anyone who wants the shortest safe route to a result |
| [project-hub.md](project-hub.md) | Recents, the project library, culling with star ratings and pick/reject flags, making a whole project shop-ready, per-document version history, notes, search, portable `.gimpshoproj` archives, and Cloud backup | Anyone with more than a handful of files |
| [shortcuts-and-command-palette.md](shortcuts-and-command-palette.md) | Search Commands in both workspaces, search and pinning, the complete published keyboard map, and where shortcuts deliberately stop working | Keyboard-first users; anyone hunting a command |
| [accessibility.md](accessibility.md) | Full keyboard operation of the editor and Ask, landmarks and roving tab stops, what screen readers are actually told, reduced-motion behavior, focus management, theme and contrast handling — and an honest list of the known gaps | Anyone using assistive technology, or reviewing this app for it |
| [preferences-and-shell.md](preferences-and-shell.md) | The **Preferences** dialog (workspace, appearance, Show pixel grid, Reset Workspace, Ask, and storage used), the Essentials next-steps strip, the **Editor handoff pack** and what is inside it, and the notification center behind the bell | Anyone tuning the app, or reporting a bug |
| [hosted-access.md](hosted-access.md) | **Hosted builds only.** Email sign-in and the security check, the free-seat pool and the admission lease, **Free capacity reached** and Pro checkout, the account button, billing returns, sign-out with or without erasing local data, account deletion, and every gate error | Anyone using a deployment that asks them to sign in — and anyone checking what a hosted build sends |

### Editing

| Chapter | What it covers | Who it is for |
| --- | --- | --- |
| [documents-and-files.md](documents-and-files.md) | Creating and opening documents, the 24-tab limit and document isolation, and every readable/writable format — `.gimpshop`, `.ora`, `.psd`, flat images, `.gimpshoproj` | Anyone asking "will this file open?" or "which format keeps my layers?" |
| [canvas-and-view.md](canvas-and-view.md) | Zoom, pan, fit and frame, the Navigator, rulers, guides and snapping, the pixel grid, before/after comparison, annotations, and view persistence | Everyone; read it early, it removes a lot of friction |
| [layers.md](layers.md) | The five layer types, groups and pass-through, clipping masks, opacity and blend modes, layer masks, layer styles, putting a layer behind something in the photo, merging and stamping, and stack search/filtering | Anyone doing composite work |
| [selections.md](selections.md) | What a selection actually is, all four selection tools, selection algebra, feather/grow/shrink/border, Color Range, Quick Mask, and saved selections | Anyone masking or retouching |
| [transform-and-crop.md](transform-and-crop.md) | Move, Free Transform (scale/rotate/skew/perspective), numeric geometry, fit/fill/crop, the Crop tool, Canvas Size, Image Size, Content-Aware Scale, and flips | Anyone changing geometry |
| [painting.md](painting.md) | Every pointer-driven pixel tool — Brush, Pencil, Eraser, Bucket, Gradient, Clone, Healing, Smudge, Blur/Sharpen, Dodge/Burn, Sponge, Liquify — plus tool options, brush tips, and symmetry | Retouchers and illustrators |
| [text-and-vector.md](text-and-vector.md) | Editable type, the font browser and installed-font loading, Type Styles, positioning and fitting, text-to-selection, the Pen and Shape tools, and rasterizing | Anyone setting type or drawing shapes |

### Looks and color

| Chapter | What it covers | Who it is for |
| --- | --- | --- |
| [adjustments.md](adjustments.md) | The non-destructive per-layer effect stack, effects vs adjustment layers, the full 62-operation catalog with parameters, Curves and Levels, ordering/solo/bypass, and the auto corrections | Anyone doing tonal or color work |
| [filters.md](filters.md) | **All Filters**, every filter as a picture of your own photo; the same 61 effects from the Filter-menu side, plus the 25 **photo actions**: 23 destructive whole-layer operations, selection-bounded Content-Aware Fill, and read-only Extract Palette; their working-resolution caps; and how to tell similar-sounding entries apart | Anyone reaching for a filter |
| [presets-and-looks.md](presets-and-looks.md) | The 24 built-in look presets and how auditioning works, the four Auto corrections, the 11 FX presets, Type Style presets, and saving/managing your own | Anyone who wants a starting point rather than a slider |
| [color-management.md](color-management.md) | Foreground/background color, the Color Picker and saved picks, contrast checking, palettes, the document's color settings, embedded ICC profiles, the Scopes panel, and the histogram | Color-critical work; print and web delivery |

### Output and recovery

| Chapter | What it covers | Who it is for |
| --- | --- | --- |
| [saving-and-export.md](saving-and-export.md) | Choosing between save/export/deliver, the `.gimpshop` project format, Quick Export and Quick Export PNG, the Export Image dialog (formats, metadata, the size queue, presets), and what each format preserves or loses | Everyone, before they ship anything |
| [history-and-undo.md](history-and-undo.md) | The undo timeline, the visual scrubber, searching and filtering history, named snapshots, memory accounting and trimming, and what does and does not create a step | Anyone who has ever lost work |
| [performance-and-privacy.md](performance-and-privacy.md) | How a frame is drawn, the Performance HUD, memory budgets and the refusals they cause, what is stored on this device, offline install as a PWA, crash recovery, and exactly what leaves your device in each build | Users on large documents; anyone with a privacy question |

### Automation and agents

| Chapter | What it covers | Who it is for |
| --- | --- | --- |
| [ask.md](ask.md) | **Ask** — verified example phrases, quick fixes, moods, finishing touches, photo-aware Enhance, named color ranges, split toning, subject/background limits, automatic opening, draft Strength and Before, Discard, Keep and Undo, keyboard recall, tool handoffs, sharing and optional project workflows | Anyone who wants to describe an edit in words |
| [general-image-editing.md](general-image-editing.md) | Optional local image engine workflow, protected areas, saved methods, collections, and replay checks | Users connecting the optional local image engine from Ask |
| [automation-recipes.md](automation-recipes.md) | Recipe JSON and its eleven step types, the Automation panel, parameters and variant queues, batches, project batches queued to **Activity**, task packs, the Creative Brief Planner, run reports, and the agent bridge | Power users automating repeatable design loops |
| [automations.md](automations.md) | Running a recorded automation JSON file on a folder of photos from the command line | Anyone repeating a saved edit across a folder |
| [saved-look-cli.md](saved-look-cli.md) | Creating and running `.look.json` saved looks from the command line, SKU packaging, review archives, reusable brand marks, and margin-mark approval | Command-line batch operators |
| [catalogue.md](catalogue.md) | One-command `catalogue:release`, `catalogue:prepare`, `audit-set`, and Method handoff for local shop product catalogs | Catalog operators preparing listing folders |
| [catalogue-consistency.md](catalogue-consistency.md) | Local consistency measurement (`catalogue:consistency`) and bounded batch correction (`catalogue:fix`), comparable views, and repeated-text removal | Operators normalizing consistency across product folders |
| [agent-run.md](agent-run.md) | Retired reviewed-run workspace reference | Readers of historical links |
| [ai-and-automation.md](ai-and-automation.md) | Historical reference for the retired AI & Automation treatment screens and their approval and privacy safeguards | Readers tracing earlier project workflows |
| [reviewed-procedures.md](reviewed-procedures.md) | Importing, auditing, binding, and stepping through `agent-procedure-v1/v2/v3` JSON, the V3 language, Procedure M schedules, the Skill Library, and recovery | Advanced/technical users running saved procedures |
| [provenance-inspector.md](provenance-inspector.md) | The read-only Pixel Provenance Inspector: why one pixel is the color it is, stage by stage, with ΔE ranking, collapsed rows, and the 64-stage cap | Debugging "why doesn't this filter look like it did anything?" |

---

## Known gaps and caveats

Stated plainly, because a manual that hides its own holes is worse than a short one.

### 1. The earlier reviewed-run workspace is retired

Use [Ask](ask.md) for current photo editing. The former reviewed-run and Steps workflows are historical; see [ADR 0101](../adr/0101-ask-only-ai-surface.md).

### 2. Two smaller factual conflicts — both FIXED

The
Ask entry is in **Window ▸ Panels**. The owning chapters provide current labels and
gates; this retained heading exists for links from earlier manual revisions.

### 3. Surfaces with no chapter at all

Ask, AI & Automation, hosted access, preferences and shell controls, and accessibility now have
their own chapters. Use the links in [The chapters](#the-chapters) instead of treating this retained
heading as a current list of omissions.

### 4. Deliberate overlaps

`documents-and-files.md` and `saving-and-export.md` both cover export; the first is
format-oriented ("what is inside a TIFF?"), the second delivery-oriented ("how do I ship this?").
`adjustments.md` and `filters.md` both cover the 62-operation catalog from different menus.
`agent-run.md` and `reviewed-procedures.md` retain short retirement references for historical links.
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
