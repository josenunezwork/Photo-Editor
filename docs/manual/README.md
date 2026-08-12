# The GIMPshop Web manual

This manual helps you complete an editing task in GIMPshop Web. Start with the outcome you need,
then use the linked chapter for the full reference. Editing is local to the browser by default; the
hosted exception is explicit, per-project Cloud backup. See [Performance and privacy](performance-and-privacy.md)
and [Hosted access](hosted-access.md) for its exact scope.

## Start with your outcome

**First visit:** complete [Your first five minutes](overview.md#your-first-five-minutes), then follow
[Open, edit, save, and export](common-workflows.md#open-edit-save-and-export).

**Returning:** choose your goal in [Common workflows](common-workflows.md). Its compact chooser maps
the common open/edit/export, selection, geometry, retouching, look, project, automation, and recovery
outcomes to concise recipes. Use the full chapter tables below only when you need their reference
detail.

Use [Shortcuts and the command palette](shortcuts-and-command-palette.md) when you know the action
but not its location. `Cmd/Ctrl+K` opens the palette; **Esc** or its close button closes it.

## The chapters

### Getting oriented

| Chapter | What it covers | Who it is for |
| --- | --- | --- |
| [common-workflows.md](common-workflows.md) | Eight concise, outcome-first workflows for editing, selection, geometry, retouching, looks, projects, automation decisions, recovery, and accessibility | Everyone; start here |
| [overview.md](overview.md) | What the app is, the Project Hub, workspaces, window regions, and first-run failure states | Everyone, first |
| [project-hub.md](project-hub.md) | Recents, projects, culling, versions, archives, and Cloud backup | Anyone managing more than a few files |
| [shortcuts-and-command-palette.md](shortcuts-and-command-palette.md) | Palette routes, command search, and the published keyboard map | Keyboard-first users |
| [accessibility.md](accessibility.md) | Keyboard, screen-reader, reduced-motion, forced-colors, and current limitations | Assistive-technology users and reviewers |
| [preferences-and-shell.md](preferences-and-shell.md) | Preferences, Essentials actions, the handoff pack, and notifications | Anyone tuning the app or reporting a bug |
| [hosted-access.md](hosted-access.md) | Hosted-only sign-in, admission, billing, account controls, and gates | Users of a hosted deployment |

### Editing

| Chapter | What it covers | Who it is for |
| --- | --- | --- |
| [documents-and-files.md](documents-and-files.md) | Creating and opening documents, tabs, readable and writable formats | Anyone choosing an input or project file |
| [canvas-and-view.md](canvas-and-view.md) | Zoom, pan, Navigator, guides, snapping, comparisons, and annotations | Everyone |
| [layers.md](layers.md) | Layer types, groups, clipping, masks, blend modes, styles, and merging | Composite work |
| [selections.md](selections.md) | Selection tools, algebra, refinement, Quick Mask, and saved selections | Masking and retouching |
| [transform-and-crop.md](transform-and-crop.md) | Move, transform, crop, size, fit/fill, and Content-Aware Scale | Geometry changes |
| [painting.md](painting.md) | Brush, Clone, Healing, fills, gradients, and other paint tools | Retouchers and illustrators |
| [text-and-vector.md](text-and-vector.md) | Editable type, fonts, Pen, shapes, and rasterizing | Type and shape work |

### Looks and colour

| Chapter | What it covers | Who it is for |
| --- | --- | --- |
| [adjustments.md](adjustments.md) | Non-destructive effect stacks, adjustment layers, parameters, ordering, and auto corrections | Tone and colour work |
| [filters.md](filters.md) | Filter-menu operations and destructive photo actions | Users choosing a filter |
| [presets-and-looks.md](presets-and-looks.md) | Built-in and saved look, FX, and Type Style presets | Anyone starting from a look |
| [color-management.md](color-management.md) | Colour controls, palettes, profiles, Scopes, and histogram | Colour-critical delivery |

### Output and recovery

| Chapter | What it covers | Who it is for |
| --- | --- | --- |
| [saving-and-export.md](saving-and-export.md) | Editable masters, flat delivery files, formats, project-level output, and recovery boundaries | Everyone before delivery |
| [history-and-undo.md](history-and-undo.md) | Undo, visual previews, snapshots, memory accounting, and trimming | Anyone protecting work in progress |
| [performance-and-privacy.md](performance-and-privacy.md) | Rendering, memory, local storage, recovery, PWA behaviour, and data boundaries | Large-document and privacy questions |

### Automation and agents

| Chapter | What it covers | Who it is for |
| --- | --- | --- |
| [automation-recipes.md](automation-recipes.md) | Closed recipes, batches, Jobs, task packs, reports, and handoffs | Repeatable workflows |
| [agent-run.md](agent-run.md) | Local planning, exact previews, consent, budgets, repair, and run history | Natural-language automation users |
| [ai-and-automation.md](ai-and-automation.md) | AI Treatment, project planning, Local Region Treatment, and Adaptive Batch Treatment | Project-first automation users |
| [reviewed-procedures.md](reviewed-procedures.md) | Importing, auditing, binding, and running reviewed procedures | Advanced procedure users |
| [provenance-inspector.md](provenance-inspector.md) | Read-only pixel provenance and stage-by-stage colour explanation | Debugging an image result |

## Scope and ownership

The manual describes current user-visible behaviour and boundaries. Product capability and authority
are governed by [the Capability Matrix](../CAPABILITY_MATRIX.md). A workflow may link to a planner,
preview, or consent surface, but none of those alone grants permission to mutate a document or export
data. Current limitations are called out in the relevant workflow or chapter rather than collected as
stale audit history here.

## Related documents

- [USER_GUIDE.md](../USER_GUIDE.md) — the older consolidated walkthrough and shortcut reference.
- [CAPABILITY_MATRIX.md](../CAPABILITY_MATRIX.md) — the project-wide shipped, gated, and not-promised boundary.
- [AUTOMATION.md](../AUTOMATION.md) — automation and LLM tooling reference.
- [ARCHITECTURE.md](../ARCHITECTURE.md) — contributor map of model, state, rendering, UI, and file IO.
- [adr/](../adr/) — decision records cited by the chapters.
