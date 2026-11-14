# GIMPshop Web — Project Spec & Conventions (read this first)

Batch coding agents: read [automation-agent-kit/AGENT_RULES.md](automation-agent-kit/AGENT_RULES.md) in full first.

A browser-based, Photoshop-class photo editor whose **image-processing core faithfully
ports GIMP / GEGL algorithms** (blend modes, tone and color operations, spatial filters,
selections, and color management). The default static build processes images entirely in the
browser and is available offline after installation. An optional hosted control plane may provide
authentication, global admission, and billing; it remains limited to those concerns except for the
explicit, per-project **opt-in Cloud backup** of Library projects described below (see
`docs/adr/0002-hosted-project-backup.md`). Without that opt-in, it must never receive editor
pixels or project files.

> This file is the **contract** for all implementation work. Read it fully before editing.
> A companion file `GIMP_ALGORITHMS.md` (when present) is the authoritative math reference —
> match its formulas exactly. `PLAN.md` is the live plan for open work and recent rounds; the
> full milestone history is archived under `docs/plan/` (indexed at the top of `PLAN.md`).

## Product north star
The best-feeling photo editor that integrates AI: a person says what they want, the photo answers at once, they
steer it, and nothing changes until they keep it. Underneath is a pro-grade, *real-time*, non-destructive editor
modeled on GIMP 2.10+/3.0's GEGL pipeline, with a polished dark UI, dockable panels and a fast canvas.

It is used in two ways, and both are first-class:

- **At the screen.** One photo, Ask beside it, drafts on the photo, Keep and Undo.
- **From the command line, at scale.** A coding agent drives the editor's closed automation surface and the offline
  pipelines under `scripts/` across many images — for example, bringing a catalogue of product images into one
  consistent presentation (background, framing, size, colour, marks) from scraped listings and their metadata. Cost
  per image and unattended reliability matter here as much as feel matters at the screen. A change that improves the
  screen must not break or slow the batch path; a capability worth having at the screen is usually worth exposing to
  the batch path through the command manifest.

## What comes first (rules rewritten 2026-11-14)

The owner asked for the rules to be rewritten where they were holding back the AI experience or the speed of work.
Where an older sentence in this file, a playbook, an ADR or a `.codex/` specification disagrees with this section,
**this section wins**, and the older text should be corrected when next touched.

**Kept, because they are the product.** Nothing changes the document without the person's own action on the thing that
changes it; a preview writes no History; one Keep is one History command and one Undo removes it. On-device work
uploads nothing. Sending a photo or words to a provider needs the person's explicit, visible choice, inside their
spending limit. A model may not exceed what a person may do, and never proposes outside its own limits. Credentials
never ship in a bundle and never appear in logs. Adjustments stay non-destructive nodes. Command ids, shortcuts and
persisted formats do not change by accident.

**Changed.**

1. **A draft previews; Keep applies at full size** ([ADR 0106](docs/adr/0106-drafts-preview-keep-applies.md)). The
   promise of a draft is its operations, not the bytes of its preview. No megapixel policy limit applies to an edit
   that maps to native non-destructive effects; a photograph of any ordinary size is served. Do not add a
   byte-equality proof between a preview and a kept result, and do not refuse a photo to make a proof affordable.
2. **An engine result is keepable when it arrives** ([ADR 0107](docs/adr/0107-engine-result-is-keepable-on-arrival.md)).
   A model's review of its own result is advice shown beside it, not a gate in front of Keep.
3. **Decide, record, continue.** A product, design or architecture decision that an older rule blocks is taken by the
   planning session under the owner's delegation: write a short ADR in the same change (the next free number; say who
   decided), and proceed. An ADR is a record, not a permit. Pushing, deleting a person's stored data, changing what
   leaves the device by default, and spending the owner's money remain the owner's word.
4. **A lane owns a path, not a file list.** Work is assigned as "everything from this trigger to that result". A lane
   edits whatever file lies on that path and says so; it does not stop at a boundary and hand back half a feature.
   Two lanes in the same file at once is a planning mistake to avoid with separate blocks and an early merge, not a
   reason for either to stop.
5. **Proof is scaled to risk.** Every change has a test that would fail without it. Deliberately breaking a guard to
   watch its test fail is required only for guards on consent, spending, recipients, credentials, publication to the
   document, and stored data; elsewhere it is optional. A real-browser look is required for anything a person sees,
   at one desktop size unless layout changed. Do not measure, screenshot or repeat what the change could not have
   affected.
6. **Judge on real photographs.** A capability that changes how a photo looks is not finished until it has been seen
   on real photographs of ordinary size (a portrait, a landscape, a product shot, 12 MP or more). Procedural images
   are for tests, not for judgement.
7. **The gate proves a batch.** Refresh the mechanical pins (`npm run pins`) before a gate, not after it fails. Gate
   once per two or three waves of merged lanes. After a red step, fix it, rerun that step and whatever had not run;
   a proof assembled that way is acceptable for unpushed work and is reported as what it is. `npm run gate:full` is
   for a release tag and before a push to a shared branch.

**Open, and the owner's to decide:** whether the engine sends photos to an image model by default, and whether a
hosted engine should exist so no local worker is needed.

## Tech stack (do NOT change without updating this file)
- **Build/dev:** Vite + React 18 + TypeScript (strict). Production JavaScript uses pinned
  Terser with two safe compression passes; property mangling and unsafe transforms stay disabled.
- **State:** Zustand (with a custom undo/redo / command-history layer). Immer allowed.
- **UI:** Tailwind CSS for layout/styling + Radix UI primitives (menus, dropdowns, sliders,
  dialogs, tooltips, context menus, tabs) for accessible, polished components.
  `lucide-react` for icons.
- **Rendering engine:** **WebGL2** compositor + GPU shader filters. No canvas2d for compositing
  (canvas2d only for incidental UI like marching-ants overlay if convenient).
- **WASM remains closed:** the already-reviewed, prebuilt LiteRT local-segmentation runtime is the
  sole existing non-decoder exception and remains unchanged. Any new WASM use is permitted only for
  decoding formats the browser cannot decode natively, must be lazy-loaded, and must come from a
  prebuilt artifact. No Rust/C toolchain enters the repo's build. All other CPU ops (flood fill,
  histogram, and similar work) remain TypeScript, written to be hot-path efficient (typed arrays,
  no per-pixel allocs).
- Package manager: **npm**. Requires Node 20+ (see `engines`); CI uses Node 24.x.
- **Optional image-compute worker (ADRs 0090–0093, 0095–0096):** an explicitly paired, agentic-only local service runs generated Python in an isolated Linux container and brokers disclosed model/image-service requests. ADR 0095 additionally permits fixed, pinned native SAM inference receiving only bounded pixel/prompt data; ADR 0096 adds task-bound regions and reviewed native compositions. It receives only task-selected assets; native publication remains browser-owned. Generated code never runs on the host; no host-code fallback is permitted.
- **Optional hosted control plane:** Supabase Auth + PostgreSQL + Edge Functions,
  Stripe Checkout/Billing/Portal, and Cloudflare Pages. Hosted mode is build-time
  opt-in; local/default builds retain the offline PWA.

## Color & pipeline philosophy (match GEGL/GIMP)
- Composite and filter in **linear-light RGB**; convert sRGB→linear on input, linear→sRGB for
  display. Provide `srgb_to_linear`/`linear_to_srgb` GLSL helpers used everywhere.
- Alpha is **non-premultiplied** in the layer model; premultiply inside blend math where the
  GIMP formula requires it, then un-premultiply. Follow `GIMP_ALGORITHMS.md`.
- Do NOT round-trip straight-alpha pixels through a 2D canvas. Its backing store is premultiplied
  8-bit, so `putImageData` → `convertToBlob` quantizes RGB by alpha and destroys colour outright
  below about alpha 4. Use `src/lib/export/pngWriter.ts` wherever the exact bytes matter (project
  archives, unscaled transparent PNG export); the canvas is only acceptable where it is also doing
  the resampling.
- Internal working precision: **float (RGBA16F textures)** for layers/intermediates to avoid
  banding; display target is 8-bit. Fall back to RGBA8 only if FLOAT color-renderable is
  unsupported (feature-detect `EXT_color_buffer_float`).
- Blend modes have **two families** like GIMP: **Default (linear-light)** and **Legacy
  (perceptual/gamma)**. Implement both; default to Default. See `GIMP_ALGORITHMS.md`.

## Core architecture (GEGL-inspired, non-destructive)
- `Document` → ordered `Layer[]` (+ groups). Each `Layer` has: pixel source (RGBA16F texture),
  optional **mask** (single-channel texture), `opacity`, `blendMode`, `visible`, `locked`,
  a **non-destructive effect stack** (`AdjustmentNode[]` = the GEGL-style op graph), and a
  transform (offset/scale/rotation for the layer within the doc, **plus an optional perspective
  quad** — four document-space corners on raster-family layers that supersede offset/scale/rotation
  when present; groups and adjustment layers are excluded by design, and no destructive bake exists.
  See [`docs/adr/0012-layer-quad-transform.md`](docs/adr/0012-layer-quad-transform.md)).
  Same-parent clipping runs are
  persisted with `clipToBelow`; adjustment layers explicitly scope to the backdrop, parent group,
  or clipping base. Structural edits must normalize invalid/dangling clipping metadata.
- **Compositor**: bottom→top. For each visible layer: render source → apply its effect-stack
  passes (ping-pong FBOs) → modulate by mask × opacity → blend onto accumulator using the
  layer's blend mode. Contiguous clipping runs render in isolation against their base layer alpha,
  then meet the backdrop once with the base blend mode/opacity. Output accumulator → tonemap/sRGB
  → screen, with viewport (zoom/pan) applied at the final blit.
- **Adjustments/filters are nodes**, not baked pixels. Each node = `{ type, params, enabled }`
  and compiles to one or more shader passes. Editing a param re-renders live.
- **Selections**: a document-wide selection **mask** (single-channel float, 0..1 for feather/AA).
  Tools edit this mask. Paint/fill/filters respect it.
- **History**: every mutating action is a reversible command pushed to a history stack
  (undo/redo). Prefer storing diffs/inverse-ops; for raster strokes, snapshot affected tiles.

## Directory layout
```
src/
  main.tsx, App.tsx
  automationRuntime/ # automation coordinators, bridges, and runtime composition
    generalImage/    # optional investigation, experiment, critique, and candidate lifecycle
    creativePartner/ # bounded assignment lifecycle and stage scheduling
  assets/            # bundled static assets
    models/          # prebuilt local-segmentation model and license
  engine/            # WebGL2: context, textures, FBO pool, compositor, shader registry
    gl/              # low-level GL helpers (program, texture, framebuffer, quad)
    shaders/         # .glsl or .ts template strings: blendmodes, adjustments, filters
    Compositor.ts
    ops/             # adjustment/filter node definitions + their shader wiring
  model/             # Document, Layer, Mask, Selection, types
  state/             # zustand stores, history/command system
    slices/          # focused editor-store state and action slices
  tools/             # brush, eraser, bucket, gradient, marquee, lasso, wand, crop, transform
    paint/           # reusable paint-path algorithms and helpers
    select/          # selection-tool algorithms and geometry
  ui/                # React components
    layout/          # AppShell, MenuBar, ToolOptionsBar, Toolbar, StatusBar, PanelDock
    panels/          # LayersPanel, PropertiesPanel, HistoryPanel, ColorPanel
      text-format-lazy/ # first-use selected-word formatting review
      color-comparison-lazy/ # first-use comparison of explicitly captured colors
    canvas/          # eager entry set: CanvasView, action context, optional loader, transient lifecycle
      agent/         # bounded Agent Run image-inspection and selection-coverage helpers
        generalImage/ # lazy checked source capture and native candidate publication
        partner/     # lazy private Ask session and native canvas composition
      creativeStudio/ # reviewed Creative Studio canvas artifacts, witnesses, and publication
      geometry/      # canvas-local rectangle and transform geometry
      hooks/         # canvas interaction, document I/O, drawable-target, and agent-gateway hooks
      overlay/       # overlays, floating hosts, HUDs, notifications, and provenance presentation
      pixelOps/      # canvas-scoped pixel helpers and checked raster-operation transactions
      segmentation-lazy/ # first-use local-segmentation UI and runtime boundary
      snapshot/      # bounded capture, encoding, hydration, and export-region helpers
    primitives/      # themed wrappers over Radix (Slider, Select, Dropdown, Dialog, Tooltip, NumberInput)
    automation/      # review, consent, previews, recovery, and operator controls
      agentRun/       # Ask, image engine, and shared review controls
        generalImage/ # on-demand paired image-task setup, activity, and review
        workspace/    # shell, composer, cards, copy, types, and focus pieces extracted around the workspace
        provider/     # browser-provider controls and bounded transport selection
        autopilot/    # retained shared regional review controls
          regions/    # local marking, suggestions, and segmentation review
        creative/     # continuous asking, regional correction, and explicit candidate review
          instruments/ # bounded live treatment controls and retained directions
          references/ # explicit local references and inspectable project examples
          planner/    # exact provider sharing review and bounded model directions
          partner/    # persistent Ask presentation and explicit decisions
            regions/  # detached region review and display overlays
            taste/    # explicit local comparisons and retained preferences
            context/  # included, consumed, and saved project context
            series/   # controlled target, group, and exact subset review
            activity/ # factual assignment and durable job outcomes
            demonstration/ # explicit manual-edit interpretation review
            host/     # stable Ask subscription and private canvas-session entry
      agentShift/     # scheduled browser-shift status and operator controls
      aiTreatment/    # AI Treatment planning, preview, and canary review
      jobs/           # durable automation-job and current-run surfaces
      projectFanOut/  # reviewed project fan-out controls and status
      projectMission/ # project mission, intent, and full-request workspaces
      shared/         # cross-lane registries, navigation, and presentation helpers
    creativeStudio/  # lazy zero-authority creative planning surface
    dialogs/         # shared editor dialogs
    hooks/           # shared React UI hooks
    hosted/          # optional hosted-access and Cloud-backup UI
    hub/             # eager Project Hub shell and sections
    projects/        # project detail, culling, sync, and archive UI
  lib/               # shared domain helpers, file IO, math primitives, and persistence
    automation/      # UI-neutral automation contracts and execution boundaries
      agent/          # bounded agent contracts, path-held wire modules, and canvas port
        brief/        # agent brief records, drafting, compilation, inbox, and handoff
        capability/   # capability catalog, tool names, step explanations, registry, and starters
        creative/     # ephemeral creative session contracts and checked candidate continuity
          regions/    # detached region admission, native mask resources, and preservation proof
        creativePlanner/ # bounded creative model proposals and comparative evidence
        creativePartner/ # finite assignment graphs, contracts, and capability admission
          regions/    # detached region staging and reviewed mask algebra
          taste/      # bounded comparison experiments and attribute borrowing
          resources/  # bounded buffers, exhaustive tile coverage, and proof accounting
          demonstration/ # exact settled manual spans and inert absolute interpretation
          series/     # draft series persistence and compatibility
        delegation/   # assignments, delegation profiles, persistence, and track records
        execution/    # canvas admission, exact command gates, publication witnesses, and cross-document execution
        ghost/        # provider-free planning previews and reversible staging
        layer/        # typed layer/effect proposals, transforms, masks, and execution
        local/        # checked local planning, invariant proof, handoff, and tool execution
        mcp/          # companion inbox protocol, client, and tool catalog
        operation/    # operation policy, allowlist, taste ledgers, and persistence
        plan/         # plan records, edits, presets, and scorecards
        project/      # project fan-out plans, ledgers, and persistence
        recipe/       # photo-action conversion, agent recipe actions, and document builders
        review/       # run observations, outcome verification, repair decisions, and review-inbox projections
        run/          # conversations, checkpoints, history, receipts, replay, retries, and continuation
        selection/    # color-range and saved-selection proposals, brief bindings, and execution
        trust/        # authority profiles, external consent, trust policy, graduation, and persistence
      generalImage/   # explicit task assets, sandbox protocol, and candidate admission
      benchmark/      # provider-free task-success fixtures, tasks, predicates, scoreboard schema
      core/           # shared parsers, canonical data/digests, budgets, witnesses
      procedure/      # reviewed V1/V2/V3 procedure parsing and local execution policy
      project/        # project planning, treatment handoff, and durable jobs/
      provider/       # browser-safe protocol types and Node/loopback provider transports
                      #   (+ the ADR 0046 agentic-only browser responder, BYO key)
      recipe/         # closed recipes, command catalog, runtime, execution gate
      spatial/        # review-gated local region drafts, receipts, and provenance
      studio/         # zero-authority Creative Studio parsers and canonical artifact grammar
    clipboard/       # clipboard image and text transport helpers
    color/           # color math, contrast, harmony, ranges, samplers, tones, picker controls
    command/         # command palette ranking/core and command aliases
    document/        # document presets, stats, tabs, and byte admission
    effect/          # effect metadata, comparison, and solo-preview helpers
    export/          # raster encoding and Export-for-Web helpers
    referenceImages/ # device-local generated-reference records and database
    history/         # history bookmarks, summaries, and visuals
    hosted/          # optional hosted control-plane and Cloud-backup clients
    image/           # browser image decoding and color-profile inspection
    layer/           # layer align/merge/delete/transform, quads, masks, names, style metadata
    library/         # local Project Hub and Library persistence
    marketplace/     # marketplace main-image batch core: profiles, layout, composite, checker, report schema
    pixelOps/        # lazy whole-image and whole-layer pixel algorithms
    platform/        # browser APIs, preferences, diagnostics, storage, and recovery plumbing
    project/         # native and interchange project codecs
    recent/          # recent files, colors, and commands
    security/        # browser security and credential-boundary policy
    segmentation/    # bounded data protocol for optional paired native SAM inference
    selection/       # selection adjust and HUD helpers
    shell/           # editor-shell metadata, navigation, commands, and presentation state
    text/            # text layout/raster, CSS, editing, options, selection, style presets
    vector/          # vector rendering, vector layers, and path editing
  test/              # shared test setup, factories, and wire fixtures
  theme/             # design tokens (CSS vars), tailwind config glue
  types/             # browser API declaration shims
```

**Loose files in `src/lib`, on purpose.** The unpinned editor-algorithm group is
`autoEnhance.ts`, `cropToSelection.ts`, `dimensions.ts`, `flattenImage.ts`, `homography.ts`,
`matchColor.ts`, `medianCut.ts`, `multiLayerMerge.ts`, `patchMatch.ts`, `pixelOutput.ts`,
`poisson.ts`, `seamCarving.ts`, and `stampVisible.ts`, plus their co-located tests. They stay in
Rollup's caller-owned chunks, including the eager editor graph. `vite.config.ts` retains 22 exact
manual-chunk pins: 21 whole-layer filter modules plus their registry, above the `src/lib/pixelOps/`
prefix pin; first-match routing makes that order binding. Those pins describe source routing, not
the CPU kernels' emitted output: the kernels run only in their dedicated Worker and Vite emits that
separate Rollup graph under `worker-lazy/`. The prefix pin catches the remaining
`exposureFusion`/`focusStack`/`imagePyramid` modules in the install-precached,
parse-on-first-use `whole-layer-pixel-ops` chunk. That chunk deliberately has no on-demand route,
so moving an eager module under the prefix would make the Merge pixel-op chunk boot-reachable.
`mathUtils.ts` and `rect.ts` are cross-domain numeric/geometry primitives;
`guards.ts` is the lint-mandated shared record vocabulary; and `wholeLayerFilterParams.ts` bridges
eager menu/recipe callers with the first-use filter registry without crossing the prefix pin.
`vectorToolWiring.test.ts` stays loose because it checks wiring across `shell/` modules rather than
belonging to one production module.

**Loose files in `src/lib/automation/agent`, on purpose.** Three prefix pins in `vite.config.ts`
hold `agentCheckpointDiff.ts`, `agentColorDifference.ts`, and `agentEditCritic.ts`.
`scripts/check-agent-parity.ts`, `scripts/check-command-palette-boundary.ts`, and
`scripts/check-automation-artifacts.ts` respectively keep `agentCommandParityDecisions.ts`,
`agentGoalPreflight.ts`, and `agentKit.ts`; historical evidence retains its source references. `agentRunProtocol.ts` in turn fixes the sibling import paths for `agentAdjustment.ts`,
`agentDocumentGraph.ts`, `agentEffect.ts`, `agentExecutionPolicy.ts`, `agentExportRequest.ts`,
`agentImageInspection.ts`, `agentObservationContractV2.ts`, `agentOutcomeAssertion.ts`,
`agentPolicyFeedback.ts`, `agentProtocolJson.ts`, `agentRasterTransform.ts`, and
`agentToolSurface.ts`; `agentKit.ts` likewise fixes `agentProviderTurn.ts`, and
`agentCheckpointDiff.ts` fixes `agentCheckpointDiffImage.ts`. `canvasPort.ts` is the intentionally
root-level injected seam between UI-neutral agent contracts and canvas/runtime hosts.

**Ask UI residency.** `src/ui/automation/agentRun/workspace/AgentWorkspaceShell` hosts Ask. Its `creative/` and `generalImage/` directories present the on-device assistant and optional image engine; provider and source controls remain shared. Historical directory and command names do not imply the retired reviewed-run workspace is available ([ADR 0101](docs/adr/0101-ask-only-ai-surface.md)).

The detailed contributor map and runtime flows live in
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Keep this tree aligned with the
top-level architecture when directories move.

### Automation boundaries

- `src/ui/automation` presents review, consent, previews, recovery, and
  accessible operator controls. `src/automationRuntime` composes those
  surfaces and owns long-lived coordinators; neither turns UI state into
  general execution authority.
- `src/lib/automation` is UI-neutral. Its `canvasPort` is injected by the
  canvas host, so automation never imports React/canvas presentation modules.
  Exact document mutations use checked execution and revision/history evidence;
  resource-backed raster operations retain their checked resource semantics.
- Shared parsers, canonical digests, witnesses, and budgets belong in `core`.
  The closed recipe/agent/procedure contracts expose typed, discoverable
  primitives only: there is no generic command-string, shell, browser, file, or
  script authority.
- `src/lib/automation/recipe/commandManifest.ts` is the single source of truth
  for the automation command surface. Transport lists, runtime dispatch, and
  payload-parser binding are derived from it — add a command there, never by
  editing a parallel list. Where a copy cannot be derived (the window-API
  TypeScript interface, capability prose), it is compile-locked against the
  manifest rather than kept in sync by hand.
- Editor commands that are `destructive` or `external` must declare their
  `sideEffect` at the menu-item definition site. Inference from English titles
  is a fallback for safe classes only: a gated command that reaches its gate by
  inference fails the catalog guard, because renaming a menu label must never
  silently drop a confirmation requirement. Command ids are pinned in
  `editorCommandCatalogPin.ts` — an id change breaks saved recipes.
- Generated agent snippets must derive every result from a call's return value.
  Scraping panel DOM and fixed-delay sleeps are rejected at kit-generation time;
  wait on a real signal (resolved value, event, or polled predicate) instead.
- Provider credentials and network transports remain Node or same-device
  loopback concerns in the `standalone` and `hosted` artifacts. Browser/static
  code may prepare reviewed payloads but must not contain provider credentials
  or a direct provider transport. **Exception, ADR 0046, `agentic` artifact
  only:** a *user-supplied* key held in the client-only `gimpshop-library` scope
  may drive the two reviewed browser transports. A *shipped* credential — one
  compiled into the bundle — stays forbidden in every mode, enforced by a
  build-time key-shape rule that fails `standalone`, `hosted`, and `agentic`
  alike.
- The Agent Experience (AX) authority envelope is ADRs 0058–0067: 0058, 0060–0062,
  and 0065–0067 are drafted (each provisional until the owner confirms it), 0059 is
  deliberately unminted (cost disclosure ships figure-free and inverts no guard
  test), and 0063/0064 were released unused. A lane implementing one of these ADRs
  records its deviations in its own `.codex/` spec, never by editing the ADR.
- The reviewed-run workspace and Autopilot task grants are retired under [ADR 0101](docs/adr/0101-ask-only-ai-surface.md). Ask and the image engine retain their existing consent, checked publication, recipient and spending boundaries.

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

### Copy conventions (product voice — binding for all user-facing strings)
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

### Comment conventions (binding for every source comment; TRIM1's `comments:check` gates the mechanical rules once its wave 3 lands)
Comments explain mechanism; git, PLAN.md and the `.codex/` specs hold history. The seven rules, each
proven by a pair from the tree in `docs/plan/17-comment-audit-2026-09-16.md` § 3:

1. Say what a reader cannot infer: the mechanism, and the wrong edit it prevents.
2. Present tense, present code. Never narrate the defect the code already fixes.
3. Name the module, the ADR or the doc — never the lane, the round or a date.
4. Cite by symbol or by quoted phrase, never by line number.
5. State a contract once, at its declaration. A sibling gets one sentence and a pointer — and never a
   restatement in front of a pointer that is already there.
6. A house term is either a row in `docs/GLOSSARY.md` (§ Mechanical vocabulary) or spelled out on
   first use in the file.
7. Open work lives in PLAN.md. A comment states what is true now, and what fails if it stops being true.

A module header says what the module is, the one contract a reader cannot infer, the fail direction,
and one pointer — about 24 lines. A measurement lives in the spec or the e2e file that re-measures it,
not beside the constant it produced. A negative ban over a whole module reads `codeOnly(source)` (`src/test/sourceText.ts`), so comments
are exempt from it. Comments some tests read as text, `SECTION MAP` banners,
`eslint-disable … -- reason` lines and the `pixelOps` algorithm headers are load-bearing: see
`docs/plan/17-comment-audit-2026-09-16.md` § 4 before editing one.

## Conventions
- TypeScript strict; no `any` in committed code (use precise types/`unknown`+narrowing).
- **Imports.** Keep sibling-local `./` specifiers. Within `src/`, use the `@/` alias for any import
  or export that leaves the current directory; from `scripts/` and `tests/`, use `@/` for every
  import into `src/`. Parent-relative `../` specifiers into `src/` are forbidden everywhere
  (`npm run lint:imports` and ESLint enforce it). Parent-relative non-`src` imports stay valid. Two
  documented exceptions keep `../src`: the SHA-pinned live-evaluator sources, and the three modules
  `vite.config.ts` loads before the alias exists (`local-ai-companion-plugin.ts`,
  `local-planning-harness-contract.ts`, `mcp-companion.ts`).
- **Test file naming.**
  - Co-located `<module>.test.ts(x)` is the default.
  - `<module>.<topic>.test.ts(x)` splits a large test by subject; the topic is free-form except
    for the reserved infixes below.
  - `.browser` — launches a Vite-served runtime through `src/test/moduleBrowser.ts`, defaulting to native Chromium, with `backend: 'shell'` only as a documented exception recorded in the governing spec; see [tests/runner/README.md](tests/runner/README.md).
  - `.process` — requires a fresh OS process for native addons, exit/signals, working-directory
    changes, process-wide resources, or real build/browser tooling. Qualified serial runs use
    fresh isolated threads for ordinary source tests and retain these files as forks; see
    [tests/runner/README.md](tests/runner/README.md) for admission and qualification.
  - `.lint` — exercises ESLint rules or configuration through the ESLint API.
  - `.contract` — reads source statically to enforce structural invariants.
  - `.policy` — enforces user-facing status and copy-table policy.
  - `.parity` — pins reference behavior against an alternate implementation or its source;
    real-GPU proof uses the paired `.parity.browser` spec.
  - `.authority` — reads source statically to enforce authority or capability boundaries.
  - `tests/e2e/*.spec.ts` files are Playwright specs; their routing suffixes are defined in
    [`docs/agents/e2e-discipline.md`](docs/agents/e2e-discipline.md#1b-spec-suffixes).
- **Growth in an ADR 0068 §2 file.** A new feature in one of the seven deliberately large files
  lands as a satellite — a hook, region component or slice whose closure reads ≤ 12 identifiers by
  `npx vite-node --script scripts/measure-closure-ports.ts <file> <closure-start> <closure-end>
  name=lo-hi` — or the lane records the seam's price in that file's ADR 0068 §2 addendum before it
  lands (ADR 0068 §4.6). Line count is never the measure; the ports number is.
- Pure functions for math/color; keep GL side-effects in `engine/`.
- Name shaders and ops after their GIMP/GEGL counterparts where applicable.
- Performance: never allocate per-pixel in JS hot paths; reuse FBOs via a pool; throttle live
  re-renders to rAF; debounce expensive recompiles.
- Accessibility: every interactive control reachable by keyboard; aria via Radix.
- Changelog: any user-visible change (new op/tool, workflow/shortcut change, file-format change,
  behavior-altering fix) gets an entry under `[Unreleased]` in `CHANGELOG.md` (Keep a Changelog
  format). This is a documented policy, **not** a hard CI gate — the mixed historical commit style
  (`feat:`/`M5:`/`R3:`/`PT41:`) makes automated generation and diff-enforcement too noisy to trust.
- Releases: production deploys are cut by `.github/workflows/deploy.yml`, which stamps a
  `release-YYYYMMDD-<sha>` git tag on each verified deploy (rollback = redeploy an earlier such tag).

## Verification (two tiers)

**While working — after each coherent change and before each commit:**
```
npm run verify:quick   # typecheck (app + scripts) + cached lint + the unit tests for your uncommitted changes
```
`verify:quick` is the per-commit gate and takes seconds on a warm tree. `test:fast` runs only the
tests Vitest can attribute to uncommitted changes, so a red result is your change; it is not
evidence about files you did not touch — that is what the landing gate is for.

**Before landing — once, on the combined and frozen tree:**
```
npm install
npm run gate                            # scoped landing proof; prints selected and skipped groups
npm run dev                             # app boots at the printed localhost URL
```
The scoped gate checks mechanical pins first, then runs all static checks, Vitest-related
unit files plus fixed repository/build/provider/admission/GPU guards, default browser and
Ask/image-engine journeys, UI census and bundle budget. The diff uses `GATE_BASE` (default
`origin/main`) through the working tree, including uncommitted and untracked files. Unknown
bases, shared infrastructure and broad changes fall back to the full unit corpus. Every
independent step runs after a failure; a failed build skips only build consumers. Use
`--fail-fast` for the former early exit. The final line states scope and completed proof.

Run `npm run pins` to regenerate mechanical source, menu, chunk-collision and automation pins;
review the printed diffs. Behavioral provider snapshots require deliberate review and are never
automatically updated. The gate's pin check names the repair command.
`npm run gate:full` is the complete release-tag proof; nightly also runs the full corpus.
Only full/nightly runs the released source-byte assertion; native-entry admission remains in
every landing. `npm run gate -- --plan` shows group selection and `--only <group>` diagnoses a
partial run. The gate refuses competing gate/Vitest/Playwright jobs; `--check-jobs` polls that
requirement without running checks. Do not override it for performance measurements.
Owner-provided prior step times were about 80 s static, 520–550 s units, 250 s default browser,
115–200 s Ask/engine, 103 s census and 1 s bundle. The final Node 24.20.0 scoped infrastructure gate took 1,100.39 s and passed; measured evidence belongs in
`docs/agents/verify-baseline.md`; only Ask and census overlap after three stable trials; unit and default browser remain serial.
`npm run typecheck` (and the `tsc -b` inside `npm run build`) proves the code is well-typed;
`npm run lint` proves it is written the way the rest of the repo is written. Both must be clean.
Manual smoke-test acceptance criteria for closed milestones live in `docs/plan/`; the current
round's criteria live in `PLAN.md`'s "Recent rounds".

The lint tier is deliberately small and deliberately **not** type-aware — see `eslint.config.js`,
whose comments carry the reasoning. These rules are binding; the dated evidence behind each one is
in [`docs/plan/16-agents-md-decision-history.md`](docs/plan/16-agents-md-decision-history.md):

- **No repo-wide Prettier reflow.** It is its own milestone with its own pin evidence, never a
  casual addition.
- **Never delete an `eslint-disable` comment to make a run clean.** Several carry hand-written
  justifications and are load-bearing documentation. `reportUnusedDisableDirectives` is explicitly
  set to `'off'` for this reason — ESLint 9 defaults it *on*, and `--fix` then deletes the
  directive and its reason. Omitting the setting re-enables that.
- **A new `eslint-disable` must carry a reason**: `// eslint-disable-next-line <rule> -- <why>`.
  A silenced rule with no stated reason is worse than the violation it hides.
- **Never declare a local record guard.** `no-restricted-syntax` bans local `isRecord` /
  `isPlainRecord` / `isExactDataRecord` / `isPlainObject` / `isPlainRecordContainer` / `ownRecord`
  across `src/**` and `scripts/**`. Import `isRecord` from `@/lib/guards`, or `isPlainRecord` /
  `isExactDataRecord` from `@/lib/automation/guards`. If yours is deliberately **stricter** than
  the shared tier, keep it and disable-with-reason stating exactly how it differs — a stricter
  guard must never be folded into a weaker one. `src/lib/automation/guards.lint.test.ts` proves
  the rule fails closed.
- **`react-hooks/exhaustive-deps` is an error.** If you must leave a dependency out, write the
  justification: an unexplained warning is not acceptable; a justified
  `eslint-disable-next-line` is. Deliberately narrowed dependency arrays (a fingerprint instead
  of a whole object, an id instead of an identity) are legitimate and are protected by pins —
  widening them resets user state.

Hosted-control-plane changes additionally require:
```
npm run hosted:check          # already run inside `npm run verify`; standalone only if you skipped the landing gate
npm run hosted:functions:verify
npm run hosted:test:db    # pinned supabase CLI (2.109.1); needs a running local stack
```

## Session hygiene (binding for every coding agent — Codex, Claude, or other)
- **Never end a session with `main` red.** `npm run verify:quick` must be green before you
  stop — typecheck, lint, and the unit tests Vitest attributes to your uncommitted changes. The
  scoped landing gate (`npm run gate`) runs once on the combined frozen tree, not per session
  or per lane; the full corpus and all browser groups run nightly and through `npm run gate:full`.
  Run the full corpus earlier when your change touches shared state, a test runner, a store, or a contract
  that other tests read. If you cannot get green, say so explicitly in your final message —
  do not leave it silently broken.
- **Commit early, in coherent chunks.** Do not accumulate hundreds of uncommitted files;
  land each verified slice. The last known-good state is tagged (`baseline-green-*`,
  `release-*`) — never rewrite or delete those tags.
- **npm scripts are additive-only.** Never wrap, rename, or re-plumb an existing script:
  fail-closed guard tests assert exact credential-absence behavior, and Playwright configs
  pass `--port`/`--strictPort` through `npm run` argument forwarding. Both break silently
  when a script becomes an indirection. Add a new `:live`/`:x` sibling instead. A new script
  file also needs a row in `scripts/README.md` (`docs:check` gates it); the three duplicate
  aliases documented there are deliberate.
- **Never weaken a fail-closed test to make it pass.** Tests asserting
  `provider-unavailable`, consent, budget, witness, or quarantine behavior are the safety
  contract; if one blocks you, the fix is in your change, or you must stop and flag it.
- **New authority is recorded in an ADR in the same change** (export, network, filesystem, spatial,
  cross-document, or any consent-model change): what may now happen, what still may not, and how it is
  bounded. Take the next free number in `docs/adr/`, say in Status who decided, and add its row to
  `docs/adr/README.md` (`docs:check` gates it); numbering gaps listed there are declined numbers and are
  never reused. Changing what leaves the device by default, or what is spent, is the owner's decision.
- **A `.codex/` spec is for work that needs one** — a source move, a new subsystem, or a round whose lanes must
  agree on a contract. A lane's brief, its commits and its tests are otherwise the record. A spec that is written
  needs a row in `.codex/README.md` under its series (`docs:check` gates it). `I<N>` improvement items and
  `IMP<N>`/`imp<N>-*` rounds are different series.
- **Regenerate, don't hand-edit** `docs/generated/*` and `automation-agent-kit/*`
  (`npm run automation:manifest && npm run automation:agent-kit`).
- **One writer per checkout.** Parallel work uses separate git worktrees; never run two
  agents against the same working tree. Worktrees must **not** share `node_modules` by
  symlink when any of them runs a dev server: concurrent servers share
  `node_modules/.vite/deps`, and one server re-optimizing hands the others' in-flight
  pages a second React instance, killing the app at boot. Clone instead
  (`cp -Rc node_modules <worktree>/` — APFS copy-on-write, ~2 s).

## Agent playbooks (shared method, written once)

Recurring verification workflows live as tool-agnostic playbooks in `docs/agents/` and are
**referenced, not re-derived**: Codex specs say "read `docs/agents/<x>.md` first"; Claude sessions
expose the same playbooks as spawnable subagents via thin wrappers in `.claude/agents/`. The
playbooks are authoritative; the wrappers add nothing but tool grants and a report format.

- `docs/agents/verify-baseline.md` — failure triage: baseline reproduction before blame, three-way
  A/B attribution, flake diagnosis (seeded shuffle, contention mechanics).
- `docs/agents/bundle-audit.md` — bundle method: kB = 1000, the three budgets + shape guard,
  sourcemap attribution, why splitting relocates bytes but never shrinks them.
- `docs/agents/e2e-discipline.md` — Playwright ground rules (real project names, no tree edits
  mid-suite, gate-on-quiet-ground) and the synthetic-input blind-spot catalog.
- `docs/agents/spec-authoring.md` — how `.codex/` handoff specs are written and read
  (spec-then-falsify; deviations recorded in the spec file itself).
- `docs/agents/gpu-op-recipe.md` — adding a GPU op: the six wiring spots, the three compile-time
  guards + the catalog-pin test, GIMP_ALGORITHMS.md fidelity, alpha/GLSL runtime pitfalls.
- `docs/agents/automation-contracts.md` — change recipes and a review checklist for
  `src/lib/automation` and the command surface (manifest single-source, id/sideEffect integrity,
  regenerate-never-hand-edit, ADR-first authority).
- `docs/agents/ui-census.md` — the five-viewport UI census: what it counts, how to read a FAIL,
  how to lower its baseline honestly, and how a lane runs one Playwright file on a private port band
  (`docs/agents/e2e-discipline.md` §1c).

When a round teaches a new durable rule, amend the playbook — that is the upgrade path for every
future agent at once.

## Guardrails (do NOT)
- Do NOT introduce a general application backend, Electron, or native deps. The optional, separately installed image-compute worker in ADR 0090 is the scoped exception for owner-authorized image computation; it is not part of the browser build or hosted control plane. The
  narrowly scoped Supabase control plane is allowed only for identity,
  admission leases, billing, audit, runtime configuration, and opt-in project backup.
- Uploads are default-off and opt-in only, in two parts:
  - **(a) Unconditional.** Standalone/static builds have **no upload path of any kind**.
    Nothing is uploaded without an explicit **per-project user opt-in**, except the separately
    opted-in, task-scoped agentic provider sharing in ADRs 0090–0093.
    Analytics counters, the recents side-table, undo history, recovery data, and captured
    File System Access `FileSystemFileHandle`s **never leave the device under any
    circumstances** — they stay in the client-only `gimpshop-library` /
    `gimpshop-library-tiles` IndexedDB databases and are never sent to the control plane.
    A **user-supplied provider key** (ADR 0046, `agentic` artifact only) joins that list
    with one purposeful exception: it stays in the `gimpshop-library` scope, never enters a
    project file, recipe, receipt, export, or Cloud backup, and travels only to the provider
    the user pointed it at.
  - **(b) Opt-in exception (Cloud backup).** A signed-in **hosted** user may enable Cloud
    backup **per project**. Doing so uploads that project's **metadata** (name, notes,
    color tag, and per-document metadata including the ≤48 KB thumbnails and cull
    metadata (star rating, pick/reject flag)) to the
    owner-scoped `public.projects` Postgres table, and each **snapshot-source document**'s
    `.gimpshop` archive (≤50 MiB per object) to the **private** `project-files` Supabase
    Storage bucket, both under owner-scoped RLS. Handle-source (on-disk) files are never
    uploaded. Cloud deletion is real deletion (row + objects) and account deletion cascades.
    Full design: `docs/adr/0002-hosted-project-backup.md`.
- Library projects, history, File System Access handles, and local recovery
  remain IndexedDB-only. Outside the explicitly opted-in agentic task broker (ADRs 0090–0093), the sole upload exception is the already-authorized,
  explicit per-project Cloud backup for a signed-in hosted user: its scoped
  metadata and snapshot-source archives described above. Standalone builds have
  no upload path, and the hosted control plane otherwise remains limited to
  identity, admission, billing, audit, and runtime configuration.
- Do NOT expose Supabase secret/service-role keys or Stripe secrets through
  `VITE_*`, browser code, logs, or committed files. Billing state is webhook
  authoritative; browser redirects never grant entitlement.
- Do NOT swap the stack (React/Vite/TS/Tailwind/Radix/Zustand/WebGL2) without updating this file.
- Do NOT use canvas2d for layer compositing or filters.
- Do NOT bake adjustments destructively into pixels (keep them as nodes) unless an op is
  inherently destructive (paint strokes, crop, flatten) — those go through history snapshots.
- Do NOT commit secrets; there are none needed.
- Do NOT re-pin a split subsystem into the entry chunk (IMP13 boundaries). The entry chunk must
  not reach `src/lib/automation/{provider,procedure,project}`, any module of the `recipe/` catalog
  (thirteen modules since IMP55 split `recipes.ts`; each is fenced by name), or
  `src/ui/panels/**` — the automation library loads with the lazy `AutomationRoot`, the editor
  chrome and panel graph with the lazy `src/ui/layout/EditorChrome.tsx` barrel (idle-prefetched;
  free offline via the SW precache). `scripts/check-bundle-budget.ts` enforces this shape plus
  four byte gates (entry / boot-critical / install-precached / on-demand) — change its constants
  only with written justification. `CanvasView` stays on the eager entry path on purpose: it hosts
  the Project Hub and owns the WebGL2 compositor lifecycle.
- **A new heavy or optional surface ships on-demand, not eager.** Anything Pro-only, rarely opened,
  or large goes behind an on-demand segment (`PRECACHE_ON_DEMAND_PATH_SEGMENTS`) rather than into
  an eager import with a raised fence; that is how the LiteRT WASM runtime, the segmentation
  model, and Ask ship at zero install-time cost. A graph already behind an `await import()`
  still lands in `assets/` — and so in every install — unless a reserved root routes it out; the
  price of routing it out is that a cold *first* use with no network degrades until the browser
  has been online once (the dated evictions are in [`docs/plan/16-agents-md-decision-history.md`](docs/plan/16-agents-md-decision-history.md)). Do NOT exempt a feature category from the
  budgets instead ("Pro does not count"): that is a hole that widens, because every feature
  eventually finds a reason to be optional. Boot-critical is the gate to defend hardest — it is
  what a user waits for before first paint, so raising it slows the app for people who never open
  the feature that needed the room.
- **Dormant code does not get boot bytes, and "it fits now" is not a reason to spend them.** A
  module nobody can reach — substrate shipped ahead of its consumer, a panel behind an unwired
  prop, a lane landed before the lane that mounts it — must be lazy or must wait. Every user pays
  boot on every cold load; charging them for a feature that does nothing yet is the worst
  byte-for-value trade the repo can make. The test to apply before any reprice: **can a user
  reach the bytes you are about to charge them for?** If not, make it lazy, defer it, or drop it —
  do not move the fence. A reprice that is genuinely warranted buys user-visible correctness, not
  scheduling convenience; the AX15a reprice that broke this rule and the undo-accounting raise
  that met the bar are recorded in [`docs/plan/16-agents-md-decision-history.md`](docs/plan/16-agents-md-decision-history.md).
- Do NOT reintroduce a GitHub Pages publisher: **Cloudflare Pages is the canonical hosted static
  target** for both the free/offline build (`deploy-static.yml`) and the hosted control plane
  (`deploy.yml`); the legacy GitHub Pages publisher is retired.
- Keep `AGENTS.md`, `GIMP_ALGORITHMS.md`, `PLAN.md` authoritative — if you must deviate, update them.
