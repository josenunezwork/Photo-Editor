// Reachability-aware manualChunks policy (IMP19 Lane F, F4).
//
// The blanket `@radix-ui` → 'radix' / `lucide-react` → 'icons' rules in
// vite.config.ts force EVERY member of those packages into the two preloaded
// cache chunks, including members imported only by lazy surfaces (panels, the
// Slider primitive chunk, automation workspaces). This helper answers the one
// question the policy needs: is a module linked to an entry module by a chain
// of STATIC imports? If yes it belongs in the preloaded chunk; if it is only
// ever reached through a dynamic-import boundary it can live in a `-lazy`
// sibling chunk that Vite never emits a `<link rel="modulepreload">` for —
// the bytes leave the boot set without leaving the offline precache.
//
// Pure and injectable (the `scripts/sw-build.ts` precedent): no DOM, no I/O,
// no Rollup import — the caller passes a lookup, so tests drive the walk with
// hand-built graphs. Rollup's `ModuleInfo` satisfies `ChunkPolicyModuleInfo`
// structurally, so vite.config.ts passes its `getModuleInfo` straight in.

export interface ChunkPolicyModuleInfo {
  readonly isEntry: boolean;
  /** Modules that STATICALLY import this one — the edges the walk follows. */
  readonly importers: readonly string[];
  /** Modules that only dynamic-import this one — deliberately NOT traversed. */
  readonly dynamicImporters: readonly string[];
}

export type GetChunkPolicyModuleInfo = (id: string) => ChunkPolicyModuleInfo | null;

/**
 * Stable, fail-closed names for chunks that are truly owned by Agent Run's
 * first-use boundary.
 *
 * Rollup may name a shared chunk after any module it happens to contain. A
 * prefix rule such as `agentRun*` therefore misclassified the boot-reachable
 * jobs/checkpoint graph as Agent-Run-only, excluded it from install precache,
 * and made an ordinary offline reload fail before the Project Hub mounted.
 * Unknown names stay in `assets/` until their reachability is reviewed.
 */
export const AGENT_RUN_ON_DEMAND_CHUNK_NAMES = Object.freeze([
  'agent-run',
  // Shared tool-name and limit constants initialize before the workspace/replay
  // cycle. This leaf remains behind the existing Agent Run first-use boundary.
  'agent-run-contracts',
  'agentRunReplay',
  'interactiveRunCheckpoint',
  // The goal-preflight / planner-lexicon graph. Its only STATIC importers are
  // `agent-run` and `agentRunReplay` above — both already on-demand — and its
  // one other consumer is the Command Palette's debounced `await import()`,
  // fired only after the outcome heuristic has already matched. It sat in
  // `assets/` (install-precached) purely because this fail-closed exact-name
  // registry never listed it, contradicting the intent its own consumer
  // documents: commandPaletteAgentOffer.ts's header already states it "lives
  // in the on-demand agent graph (ADR 0024)". Listing it makes the build agree
  // with the reviewed boundary. Guarded by scripts/check-command-palette-boundary.ts,
  // which bans it from CommandPalette-*.js and from every dist/assets/ chunk —
  // the entry/boot shape guards cannot see a re-pin arriving via the palette.
  'agentGoalPreflight',
] as const);

/** The reviewed, human-gesture-only local `.cube` picker/parser boundary. */
export const LUT_PICKER_ON_DEMAND_CHUNK_NAMES = Object.freeze(['lut-picker'] as const);
/** Rare explicit View inspector; it is not needed for document editing or recovery. */
export const PIXEL_PROVENANCE_ON_DEMAND_CHUNK_NAMES = Object.freeze([
  'pixel-provenance',
  'pixel-provenance-inspector',
] as const);
export const PERFORMANCE_ON_DEMAND_CHUNK_NAMES = Object.freeze(['performance-hud'] as const);
export const CULL_ON_DEMAND_CHUNK_NAMES = Object.freeze(['cull-mode'] as const);
/** Local segmentation's reviewed first-use host and LiteRT JavaScript runtime. */
export const LOCAL_SEGMENTATION_ON_DEMAND_CHUNK_NAMES = Object.freeze([
  'local-segmentation',
  'litert-runtime',
] as const);
/** Exact reviewed Creative Studio workspace and local artifact-rendering entries. */
export const CREATIVE_STUDIO_ON_DEMAND_CHUNK_NAMES = Object.freeze([
  'creative-studio-root',
  'creative-studio-artifacts',
] as const);
/** Explicit human-opened Batch Treatment matcher; shared automation stays precached. */
export const PROJECT_MISSION_ON_DEMAND_CHUNK_NAMES = Object.freeze(['ProjectMissionWorkspace'] as const);

/**
 * Designer Team (DT0) first-use roots, one per lane family.
 *
 * These are opened before the lanes that fill them, deliberately. Eight lanes
 * land in parallel, and the default failure mode for a new heavy module is not
 * a blown fence — it is landing in `assets/`, where it joins the install
 * precache silently and nobody notices until the next audit. Naming the roots
 * up front means a lane's bytes are attributable to that lane from its first
 * commit, and `readBundleReport` still rejects any `*-lazy/` directory that is
 * not on this list, so a typo cannot invent an unmeasured exemption.
 *
 * They are separate roots rather than one shared `design-lazy/` so the bundle
 * auditor can say WHICH lane moved the aggregate, which is the question that
 * actually gets asked when the non-Agent on-demand fence tightens.
 */
export const DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES = Object.freeze([
  'design-grammar',
  'design-council',
  'design-evaluators',
  'design-substrate',
  'design-delivery',
] as const);

export type DesignerTeamOnDemandChunkName = (typeof DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES)[number];

/**
 * Agent Experience (AX3) first-use roots, one per lane family.
 *
 * Reserved before the AX lanes emit anything, so a lane's first heavy module
 * cannot reach install precache by default — the DT0 precedent, applied to the
 * Agent Experience program. One root per family (intake / decision / project
 * scale / learning) so the bundle auditor can attribute a move to a FAMILY
 * rather than to "the agent work": these roots are charged to the same 300 kB
 * Agent on-demand fence as `agent-lazy`, and when that fence tightens the
 * question that actually gets asked is which family spent the kilobyte.
 *
 * Exact names only — never a `startsWith('agent-')` heuristic. An `agentRun*`
 * prefix rule once mislabelled a boot-reachable Jobs graph as Agent-Run-only
 * and could break offline reload (see AGENT_RUN_ON_DEMAND_CHUNK_NAMES above).
 */
export const AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES = Object.freeze([
  'agent-brief',
  'agent-review',
  'agent-project',
  'agent-learn',
] as const);

export type AgentExperienceOnDemandChunkName =
  (typeof AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES)[number];

/**
 * Canvas Reply (CR) first-use roots, reserved by the orchestrator before the
 * lanes that fill them exist (north star `.codex/north-star-canvas-reply.md`
 * §11 item 8). Same reasoning as the DT0 and AX3 reservations above: the
 * default failure mode for a new heavy module is not a blown fence but a
 * silent landing in `assets/`, where it joins the install precache and nobody
 * notices until the next audit. Naming the root first makes a lane's bytes
 * attributable from its first commit.
 *
 * Two roots, deliberately in two different budget families, because the
 * question "who fetches this?" has two different answers:
 *
 *   • `agent-look` (CR6, `.codex/cr6-marks-on-the-photo.md` §6) — the Look
 *     controller, findings table and copy are fetched by a human Look gesture
 *     inside an ALREADY OPEN Agent Run workspace, so the bytes are part of
 *     "what a visitor downloads because they opened Agent Run". It is summed
 *     with `agent-lazy` and the four AX roots against the ONE Agent
 *     on-demand fence (`AGENT_ON_DEMAND_JS_ROOTS`).
 *   • `editor-coach` (CR8, `.codex/cr8-the-critics-speak.md` §6) — the Guard
 *     coach is reached from an ordinary editor commit or an explicit Guard
 *     interaction, with no Agent Run workspace involved, so it belongs to the
 *     non-Agent on-demand aggregate.
 *
 * Exact names only, never a `startsWith('agent-')` heuristic — an `agentRun*`
 * prefix rule once mislabelled a boot-reachable Jobs graph as Agent-Run-only
 * (see AGENT_RUN_ON_DEMAND_CHUNK_NAMES above).
 *
 * No `MANUAL_CHUNK_SOURCE_PINS` entry ships with the reservation: the pins
 * land with the lanes, at the moment the modules exist, because
 * `evaluateSourcePathPinExistence` fails a dead pin.
 */
export const AGENT_LOOK_ON_DEMAND_CHUNK_NAMES = Object.freeze(['agent-look'] as const);

export type AgentLookOnDemandChunkName = (typeof AGENT_LOOK_ON_DEMAND_CHUNK_NAMES)[number];

export const EDITOR_COACH_ON_DEMAND_CHUNK_NAMES = Object.freeze(['editor-coach'] as const);

export type EditorCoachOnDemandChunkName = (typeof EDITOR_COACH_ON_DEMAND_CHUNK_NAMES)[number];

/**
 * The 22 whole-layer CPU filters (CLAHE, non-local means, SLIC, low-poly,
 * anisotropic Kuwahara, …) and the 21 pixel-op modules only they import.
 *
 * This root is unlike every other one above: it reserves a name for code that
 * ALREADY SHIPS. CS3a-1 put the filter registry behind a first-use
 * `await import()` (`src/ui/canvas/pixelOps/wholeLayerFilterActions.ts`, the
 * single dynamic door), which moved WHEN the bytes are parsed but not WHERE
 * they live: with no on-demand route the chunk still emitted into `assets/`,
 * so every visitor installs ~12 kB gzip of pixel math whether or not they ever
 * open Image > Filters. Reserving the root converts that install cost into
 * first-use fetch cost, runtime-cached by the service worker on the gesture
 * that already loads the module.
 *
 * It is charged to the NON-AGENT on-demand aggregate
 * (`NON_AGENT_ON_DEMAND_JS_ROOTS`), because the fetcher is a person picking a
 * filter from the editor's own menu — no Agent Run workspace is involved. The
 * root question is always "who fetches this?", never "which program asked for
 * it" (docs/agents/bundle-audit.md §5.3).
 *
 * The honest cost, stated because it is not a size win: a first Filters use
 * goes from parse-only to fetch-then-parse, and a COLD first open with no
 * network degrades where it previously worked offline. `whole-layer-pixel-ops`
 * keeps the Layer > Merge float-pyramid trio (`exposureFusion`, `focusStack`,
 * `imagePyramid`) and stays install-precached: those reach their own
 * `await import()` at CanvasView's merge call site, not through the registry,
 * so they are not "modules only the registry imports" and do not move.
 */
export const WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES = Object.freeze(['whole-layer-filters'] as const);

export type WholeLayerFiltersOnDemandChunkName =
  (typeof WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES)[number];


/**
 * The project automation workspace and the three treatment surfaces it hosts:
 * AI Treatment, Full Project Request, and Local Region Cleanup.
 *
 * Like `whole-layer-filters` above, this root reserves a name for code that
 * ALREADY SHIPS behind a first-use door. `AutomationWorkspaceHost` has reached
 * it through `lazy(() => import('@/ui/automation/projectMission/ProjectAutomationWorkspace'))`
 * since it shipped, so opening the workspace was already a separate fetch —
 * but with no on-demand route the graph still emitted into `assets/`, and
 * everything in `assets/` is warmed into every install. Every visitor
 * therefore downloaded a workspace most never open, on every deploy, because
 * `CACHE_VERSION` is per-deploy and the install handler refetches every
 * manifest URL. Reserving the root converts that install cost into first-use
 * fetch cost, runtime-cached by the service worker on the same gesture that
 * already loads the module.
 *
 * Charged to the NON-AGENT on-demand aggregate (`NON_AGENT_ON_DEMAND_JS_ROOTS`):
 * the fetcher is a person opening the automation workspace from the editor's
 * own Jobs launcher, with no Agent Run workspace involved. The root question is
 * always "who fetches this?" (docs/agents/bundle-audit.md §5.3).
 *
 * The honest cost, stated because this is a relocation and not a size win: a
 * COLD first open with no network now degrades where the workspace previously
 * opened offline, until the browser has been online once. That is not a new
 * behaviour for this surface — `ProjectMissionWorkspaceBoundary.tsx` already
 * catches exactly this failure for the Batch Treatment matcher one level down
 * ("The local matcher needs to load once while you're online"), and Local
 * Region's LiteRT engine has always been first-use.
 *
 * Exact names only, never a `startsWith('project-')` heuristic: `project-mission`
 * is a different reserved root with its own chunk and its own boundary check.
 */
export const PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES = Object.freeze(['project-automation'] as const);

export type ProjectAutomationOnDemandChunkName =
  (typeof PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES)[number];

/**
 * The OpenAI-shaped provider seat: the Responses protocol, its mock smoke
 * fixtures, the browser mock runner, the derived browser-run result, and the
 * vision grid they share.
 *
 * These modules shipped inside the install-precached
 * `assets/automationMutationExecutor-*.js` chunk, so every visitor installed
 * the whole provider protocol whether or not they ever opened the Automation
 * panel's harness. Every consumer reaches them from an asynchronous call site,
 * so an `await import()` at each site plus this root moves them onto the
 * reviewed first-use side.
 *
 * Charged to the NON-AGENT aggregate, and the name is the SEAT, not the Agent
 * family: `agent-provider-lazy` is deliberately NOT in
 * `AGENT_ON_DEMAND_JS_ROOTS`. The modules exist for the Automation panel's and
 * the bridge's provider harness, which an editor user reaches with no Agent Run
 * workspace open. `agentProviderTurn.ts` — emitted under `agent-lazy/` — is a
 * second, honest fetcher of the same protocol, so an opened Agent Run also
 * pulls this root; that is stated on the fence constant rather than hidden, and
 * it is not a reason to price the seat against the Agent family, which would
 * charge Agent Run for a harness it does not own.
 */
export const AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES = Object.freeze(['agent-provider'] as const);

export type AgentProviderOnDemandChunkName =
  (typeof AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES)[number];


export function isAgentRunOnDemandChunkName(name: string): boolean {
  return (AGENT_RUN_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

export function isLutPickerOnDemandChunkName(name: string): boolean {
  return (LUT_PICKER_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

export function isPixelProvenanceOnDemandChunkName(name: string): boolean {
  return (PIXEL_PROVENANCE_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}
export function isPerformanceOnDemandChunkName(name: string): boolean {
  return (PERFORMANCE_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}
export function isCullOnDemandChunkName(name: string): boolean {
  return (CULL_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

export function isLocalSegmentationOnDemandChunkName(name: string): boolean {
  return (LOCAL_SEGMENTATION_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

export function isCreativeStudioOnDemandChunkName(name: string): boolean {
  return (CREATIVE_STUDIO_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

export function isProjectMissionOnDemandChunkName(name: string): boolean {
  return (PROJECT_MISSION_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

export function isDesignerTeamOnDemandChunkName(name: string): boolean {
  return (DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

/**
 * The emitted directory for a Designer Team chunk, or null when the name is not
 * one. Fail-closed by construction: an unlisted name gets no root and therefore
 * falls through to the caller's default, where the existing guards see it.
 */
export function designerTeamOnDemandChunkRoot(name: string): string | null {
  return isDesignerTeamOnDemandChunkName(name) ? `${name}-lazy` : null;
}

export function isAgentExperienceOnDemandChunkName(name: string): boolean {
  return (AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

/**
 * The emitted directory for an Agent Experience chunk, or null when the name
 * is not one. Fail-closed by construction, exactly like the Designer Team
 * mapper above: an unlisted name gets no root and falls through to the
 * caller's default, where the existing guards see it. The root is derived
 * from the name (`${name}-lazy`) rather than re-typed, so the chunk name,
 * emitted directory, and registry entries cannot drift apart.
 */
export function agentExperienceOnDemandChunkRoot(name: string): string | null {
  return isAgentExperienceOnDemandChunkName(name) ? `${name}-lazy` : null;
}

export function isAgentLookOnDemandChunkName(name: string): boolean {
  return (AGENT_LOOK_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

/**
 * The emitted directory for the CR6 Look chunk, or null when the name is not
 * one. Fail-closed and name-derived exactly like the two mappers above: an
 * unlisted name gets no root and falls through to the caller's default, where
 * the existing precache and boot guards see it, and the root is never re-typed
 * so the chunk name and the emitted directory cannot drift apart.
 */
export function agentLookOnDemandChunkRoot(name: string): string | null {
  return isAgentLookOnDemandChunkName(name) ? `${name}-lazy` : null;
}

export function isEditorCoachOnDemandChunkName(name: string): boolean {
  return (EDITOR_COACH_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

/** The emitted directory for the CR8 Guard coach chunk, or null. */
export function editorCoachOnDemandChunkRoot(name: string): string | null {
  return isEditorCoachOnDemandChunkName(name) ? `${name}-lazy` : null;
}

export function isWholeLayerFiltersOnDemandChunkName(name: string): boolean {
  return (WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

/**
 * The emitted directory for the whole-layer CPU filter chunk, or null.
 *
 * `whole-layer-filters` and the install-precached `whole-layer-pixel-ops` are
 * deliberately near-neighbours in name and deliberately NOT related by any
 * prefix rule: an unlisted name gets no root and falls through to `assets/`,
 * where the precache and boot guards see it. Matching `whole-layer-pixel-ops`
 * here would silently un-precache the Merge pyramid trio.
 */
export function wholeLayerFiltersOnDemandChunkRoot(name: string): string | null {
  return isWholeLayerFiltersOnDemandChunkName(name) ? `${name}-lazy` : null;
}

export function isProjectAutomationOnDemandChunkName(name: string): boolean {
  return (PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

/**
 * The emitted directory for the project automation workspace chunk, or null.
 *
 * `project-automation` and `project-mission` are deliberately near-neighbours in
 * name and deliberately NOT related by any prefix rule: `ProjectMissionWorkspace`
 * keeps its own `project-mission-lazy/` root and its own boundary check
 * (`scripts/check-project-mission-boundary.ts` requires exactly one chunk
 * there), and a `startsWith('project-')` rule would swallow it. Fail-closed
 * like every mapper above — an unlisted name gets no root and falls through to
 * `assets/`, where the precache and boot guards see it.
 */
export function projectAutomationOnDemandChunkRoot(name: string): string | null {
  return isProjectAutomationOnDemandChunkName(name) ? `${name}-lazy` : null;
}

export function isAgentProviderOnDemandChunkName(name: string): boolean {
  return (AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name);
}

/**
 * The emitted directory for the provider seat chunk, or null.
 *
 * The `agent-` in the name is the seat's subject, not a family claim: this root
 * is charged to the non-Agent aggregate, and no `startsWith('agent-')` rule
 * exists anywhere in this file precisely so a name cannot smuggle itself into
 * the Agent family (see AGENT_RUN_ON_DEMAND_CHUNK_NAMES above, where an
 * `agentRun*` prefix once mislabelled a boot-reachable Jobs graph).
 */
export function agentProviderOnDemandChunkRoot(name: string): string | null {
  return isAgentProviderOnDemandChunkName(name) ? `${name}-lazy` : null;
}


interface WalkResult {
  eager: boolean;
  /**
   * False when this result leaned on a truncated back-edge of the walk in
   * progress. A non-definitive `false` is path-dependent and must never be
   * memoized: with the cycle A ⇄ B where the entry also imports A, walking B
   * first visits A with B on the path, truncates the B edge, and would cache
   * a wrong `false` for intermediate nodes. `true` is always definitive — a
   * found entry chain does not depend on where the walk started.
   */
  definitive: boolean;
}

/**
 * True when a static-import chain links `id` to an entry module. Cycle-safe
 * (per-walk path set), memoized via the caller's `cache` (one Map per build),
 * and fail-safe: an unresolvable module counts as EAGER — the conservative
 * direction that preserves today's preloaded byte shape rather than silently
 * unpreloading something the boot path needs.
 */
export function isEagerReachable(
  id: string,
  getInfo: GetChunkPolicyModuleInfo,
  cache: Map<string, boolean>,
): boolean {
  return walk(id, getInfo, cache, new Set()).eager;
}

function walk(
  id: string,
  getInfo: GetChunkPolicyModuleInfo,
  cache: Map<string, boolean>,
  path: Set<string>,
): WalkResult {
  const cached = cache.get(id);
  if (cached !== undefined) {
    return { eager: cached, definitive: true };
  }
  if (path.has(id)) {
    // Back-edge of the walk in progress: this path cannot decide the module.
    return { eager: false, definitive: false };
  }

  path.add(id);
  try {
    const info = getInfo(id);

    if (info === null) {
      // Fail-safe direction (spec constraint 8): unknown counts as eager.
      cache.set(id, true);
      return { eager: true, definitive: true };
    }
    if (info.isEntry) {
      cache.set(id, true);
      return { eager: true, definitive: true };
    }

    let definitive = true;
    for (const importer of info.importers) {
      const result = walk(importer, getInfo, cache, path);
      if (result.eager) {
        cache.set(id, true);
        return { eager: true, definitive: true };
      }
      definitive &&= result.definitive;
    }

    if (definitive) {
      cache.set(id, false);
    }
    return { eager: false, definitive };
  } finally {
    path.delete(id);
  }
}
