# Directory Layout

The documented `src/` tree. `npm run docs:check` compares the fenced block below with the real tree in both
directions, so a new directory needs its line here and a removed one loses it. [AGENTS.md](../AGENTS.md) carries
the short map; this is the full one.

## Directory layout
```
src/
  main.tsx, App.tsx
  automationRuntime/ # automation coordinators, bridges, and runtime composition
    generalImage/    # optional investigation, experiment, critique, and candidate lifecycle
    creativePartner/ # bounded assignment lifecycle and stage scheduling
  assets/            # bundled static assets
    models/          # prebuilt local-segmentation model and license
  driver/            # test-only page driver for scripted takes (dev server and VITE_GIMPSHOP_DRIVER builds only)
    parts/           # one module per driver capability: idle, seed, navigate, canvas, locate, still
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
    panels/          # LayersPanel, AdjustPanel, HistoryPanel, ColorPanel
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
    badges/          # the Badges sheet and the group it makes
    designs/         # File > New from a Design picker, device-drawn previews, and color-set switcher
    primitives/      # themed wrappers over Radix (Slider, Select, Dropdown, Dialog, Tooltip, NumberInput)
    automation/      # review, consent, previews, recovery, and operator controls
      agentRun/       # Ask, image engine, and shared review controls
        generalImage/ # on-demand paired image-task setup, activity, and review
        workspace/    # shell, composer, cards, copy, types, and focus pieces extracted around the workspace
        provider/     # browser-provider controls and bounded transport selection
        creative/     # continuous asking, regional correction, and explicit candidate review
          references/ # explicit local references and inspectable project examples
          partner/    # persistent Ask presentation and explicit decisions
            area/     # transient area gestures, signature wash, and composer chip
            regions/  # detached region review and display overlays
            taste/    # explicit local comparisons and retained preferences
            context/  # included, consumed, and saved project context
            series/   # controlled target, group, and exact subset review
            activity/ # factual assignment and durable job outcomes
            demonstration/ # explicit manual-edit interpretation review
            host/     # stable Ask subscription and private canvas-session entry
      aiTreatment/    # editor overlay for CLI treatment runs
      jobs/           # durable automation-job and current-run surfaces
      applyRecordedSteps/ # project recipe runner and batch model
      shared/         # cross-lane registries, navigation, and presentation helpers
    creativeStudio/  # lazy zero-authority creative planning surface
    dialogs/         # shared editor dialogs
    hooks/           # shared React UI hooks
    hosted/          # optional hosted-access and Cloud-backup UI
    icons/           # the drawings that replace the library's, split by whether start-up may load them
    hub/             # eager Project Hub shell, photo entry, and library navigation
    manual/          # Help > Manual: reads the pages of docs/manual/ inside the app
    whatsNew/        # the What's New page: its one table, the pictures and what Try It runs
    projects/        # project detail, culling, sync, and archive UI
      batch-export-review-lazy/ # batch export settings, SKU naming, export list, and zip delivery
      consistency/ # on-device photo measurements and the Check Consistency dialog
      duplicates-lazy/ # on-device duplicate matching and removal review
      destinations/ # project destinations: strip, export window, report
      home-lazy/       # project templates and the long projects list
      families-lazy/ # grouped-by-product grid view, shape scanning, and framing checks
      organization-lazy/ # subset, collection append, import-result, replace-on-import, and product-list dialogs
      overview-lazy/ # the project page's stage row, what happened while away, and delivery problems
      products-lazy/ # products table, product list import, shot list, and renaming from product data
      project-methods-lazy/ # sample checks, saved looks and retries, result review, and Keep
  lib/               # shared domain helpers, file IO, math primitives, and persistence
    align/           # multi-scale photo alignment, sub-pixel homography, shared crop, and manual point fit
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
        local/        # checked local planning, invariant proof, and tool execution
        mcp/          # companion inbox protocol, client, and tool catalog
        operation/    # operation policy, allowlist, taste ledgers, and persistence
        plan/         # plan records, edits, presets, and scorecards
        project/      # project look grants, rehearsal, and series adaptation/review
        recipe/       # photo-action conversion, agent recipe actions, and document builders
        review/       # run observations, outcome verification, and repair decisions
        run/          # conversations, checkpoints, history, receipts, replay, retries, and continuation
        selection/    # color-range and saved-selection proposals and brief bindings
        trust/        # authority profiles, external consent, trust policy, graduation, and persistence
      askRoad/        # Ask's one road for photos: one program with photo tools, run in passes, looked at, and mended
      askSet/         # one sentence for a whole set of photos: one program, measured, what falls out named
      crafts/         # small building blocks for Ask that won their trial: the look of an edited example, a pause for an engine that is away
      askLook/        # a close look at a finished Ask picture, and what "Done" rests on
      programBox/     # the program box's contract and kit, the only part of src/ that desktop/ reads besides the bridge contract; reaches nothing impure
      askFace/        # Ask as one place: what a person says, sees, pays and answers, and what the work behind it owes them
      askLive/        # what a person sees while Ask works: one stream of events, and the plan read out of a program
      generalImage/   # explicit task assets, sandbox protocol, and candidate admission
        sources/      # closed LayerProgram Source plugins and matte-clamped execution seam
      imagine/        # takes over from a picture an image model drew only what was wanted; the rest stays the photo's
      core/           # shared parsers, canonical data/digests, budgets, witnesses
      askChain/       # picture code Ask's photo tools share: cuts, parts for an image model, close views
      askLive/        # what a person sees while Ask works, as one stream of events
      cutTool/        # a thing cut out of a photo with a report, and laid down to stand somewhere else
      procedure/      # reviewed V1/V2/V3 procedure parsing and local execution policy
      program/        # a wish turned into a small program: the task a writer reads, its consent, and the mends
      project/        # project planning and durable jobs/
      provider/       # browser-safe protocol types and Node/loopback provider transports
                      #   (+ the ADR 0046 agentic-only browser responder, BYO key)
      recipe/         # closed recipes, command catalog, runtime, execution gate
      recorded/       # recorded automations: record once, generalize, compile, replay per photo
      spatial/        # review-gated local segmentation, region suggestions, and stored masks
      studio/         # zero-authority Creative Studio parsers and canonical artifact grammar
    badge/           # drawn badges: designs, their words by region, colors and the calmest corner
    cables/          # finding, snapping, and removing power lines, cables, and wires for Find Cables and Wires
    clipboard/       # clipboard image and text transport helpers
    codes/           # QR codes and barcodes: making them, drawing them, reading them back
    color/           # color math, contrast, harmony, ranges, samplers, tones, picker controls
    colorOldPhoto/   # coloring an old photo one thing at a time: swatches, click segmentation, and preview tiles
    paintByNumbers/  # Paint by Numbers: fields, tracing, PDF export, and layer plan
    combineGroup/    # group-photo alignment, seam blending, and worker client for Combine Group Photos
    command/         # command palette ranking/core and command aliases
    design/          # starting designs catalog, layout engine, and semantic color sets
    document/        # document presets, stats, tabs, and byte admission
    effect/          # effect metadata, comparison, and solo-preview helpers
    export/          # raster encoding and Export-for-Web helpers
    fill/            # full-size texture and smooth fills behind the selection fill commands
    referenceImages/ # checks a picture and keeps only its pixels, as a fresh PNG
    hand/            # brush strokes placed by a model: the edge or line under a path, the stroke itself, and a report of what it did
    history/         # history bookmarks, summaries, and visuals
    hosted/          # optional hosted control-plane and Cloud-backup clients
    image/           # browser image decoding and color-profile inspection
    layer/           # layer align/merge/delete/transform, quads, masks, names, style metadata
    library/         # local Project Hub and Library persistence
      organization-lazy/ # subset, collection append, product-list CSV matching, and import-replacement planners
    light/           # lights added to a photo: where they fall, their tones, and the layers they make
    marketplace/     # marketplace main-image batch core: profiles, layout, composite, checker, report schema
    movingPicture/   # frames, MP4 and GIF files, and the worker that writes them for Export Moving Picture
    panorama/        # feature matching, bundle adjustment, seam finding, multiband blending, and worker client for Join into a Panorama
    photoMap/        # the numbered map of a photo for programs, and selecting by a sum over its numbers
    pixelOps/        # lazy whole-image and whole-layer pixel algorithms
    platform/        # browser APIs, preferences, diagnostics, storage, and recovery plumbing
    project/         # native and interchange project codecs
    recent/          # recent files, colors, and commands
    restoreOldPhoto/ # finding and mending what age did to a photo, for Restore Old Photo
    run/             # what happened in one run, photo by photo, for the app, the command line, and other programs
      contract/      # the versioned run-v1 format: types, reason codes, checks, reader, and writer
        samples/     # one small finished run in that format
    security/        # browser security, credential boundaries, and image worker origin admission
    segmentation/    # bounded data protocol for optional paired native SAM inference
    selection/       # selection adjust and HUD helpers
    shell/           # editor-shell metadata, navigation, commands, and presentation state
    sky/             # finding the sky of a photo down to twigs and hair, and the moods for it
    specks/          # finding and cleaning dust, lint, and small scratches for Find Specks
    text/            # text layout/raster, CSS, editing, options, selection, style presets
    vector/          # vector rendering, vector layers, and path editing
  test/              # shared test setup, factories, and wire fixtures
  theme/             # design tokens (CSS vars), tailwind config glue
  types/             # browser API declaration shims
```

**Loose files in `src/lib`, on purpose.** The unpinned editor-algorithm group is
`autoEnhance.ts`, `cropToSelection.ts`, `dimensions.ts`, `flattenImage.ts`, `homography.ts`,
`matchColor.ts`, `medianCut.ts`, `multiLayerMerge.ts`, `patchMatch.ts`, `pixelOutput.ts`,
`seamCarving.ts`, and `stampVisible.ts`, plus their co-located tests. They stay in
Rollup's caller-owned chunks, including the eager editor graph. `vite.config.ts` retains 22 exact
manual-chunk pins: 21 whole-layer filter modules plus their registry, above the `src/lib/pixelOps/`
prefix pin; first-match routing makes that order binding. Those pins describe source routing, not
the CPU kernels' emitted output: the kernels run only in their dedicated Worker and Vite emits that
separate Rollup graph under `worker-lazy/`. The prefix pin catches the remaining modules, which
healing, resizing and component searches call, in the install-precached, parse-on-first-use
`whole-layer-pixel-ops` chunk. That chunk deliberately has no on-demand route, so moving an eager
module under the prefix would make it boot-reachable. `exposureFusion`/`focusStack`/`imagePyramid`
have exact pins of their own in `scripts/chunk-policy.ts` and are stored after the install.
`mathUtils.ts` and `rect.ts` are cross-domain numeric/geometry primitives;
`guards.ts` is the lint-mandated shared record vocabulary; and `wholeLayerFilterParams.ts` bridges
eager menu/recipe callers with the first-use filter registry without crossing the prefix pin.

**Loose files in `src/lib/automation/agent`, on purpose.** Three prefix pins in `vite.config.ts`
hold `agentCheckpointDiff.ts`, `agentColorDifference.ts`, and `agentEditCritic.ts`.
`scripts/check-agent-parity.ts`, `scripts/check-command-palette-boundary.ts`, and
`scripts/check-automation-artifacts.ts` respectively keep `agentCommandParityDecisions.ts`,
`agentGoalPreflight.ts`, and `agentKit.ts`; historical evidence retains its source references. `agentRunProtocol.ts` in turn fixes the sibling import paths for `agentAdjustment.ts`,
`agentDocumentGraph.ts`, `agentEffect.ts`, `agentExecutionPolicy.ts`, `agentExportRequest.ts`,
`agentImageInspection.ts`, `agentObservationContractV2.ts`, `agentOutcomeAssertion.ts`,
`agentPolicyFeedback.ts`, `agentProtocolJson.ts`, `agentRasterTransform.ts`, and
`agentToolSurface.ts`; `agentKit.ts` likewise fixes `agentProviderTurn.ts`.
The editor's checkpoint heatmap path through `agentCheckpointDiffImage.ts` is retired. `canvasPort.ts` is the intentionally
root-level injected seam between UI-neutral agent contracts and canvas/runtime hosts.

**Ask UI residency.** `src/ui/automation/agentRun/workspace/AskPanel` hosts Ask. Its `creative/` and `generalImage/` directories present the on-device assistant and optional image engine; provider and source controls remain shared. Historical directory and command names do not imply the retired reviewed-run workspace is available ([ADR 0101](adr/0101-ask-only-ai-surface.md)).

The detailed contributor map and runtime flows live in
[`docs/ARCHITECTURE.md`](ARCHITECTURE.md). Keep this tree aligned with the
top-level architecture when directories move.
