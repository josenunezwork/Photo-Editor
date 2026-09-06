import { describe, expect, it } from 'vitest';

import {
  AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES,
  AGENT_LOOK_ON_DEMAND_CHUNK_NAMES,
  AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES,
  AGENT_RUN_ON_DEMAND_CHUNK_NAMES,
  EDITOR_COACH_ON_DEMAND_CHUNK_NAMES,
  DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES,
  CREATIVE_STUDIO_ON_DEMAND_CHUNK_NAMES,
  LUT_PICKER_ON_DEMAND_CHUNK_NAMES,
  LOCAL_SEGMENTATION_ON_DEMAND_CHUNK_NAMES,
  PIXEL_PROVENANCE_ON_DEMAND_CHUNK_NAMES,
  PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES,
  PROJECT_MISSION_ON_DEMAND_CHUNK_NAMES,
  WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES,
  type ChunkPolicyModuleInfo,
  type GetChunkPolicyModuleInfo,
  isEagerReachable,
  agentExperienceOnDemandChunkRoot,
  agentLookOnDemandChunkRoot,
  agentProviderOnDemandChunkRoot,
  designerTeamOnDemandChunkRoot,
  editorCoachOnDemandChunkRoot,
  isAgentExperienceOnDemandChunkName,
  isAgentLookOnDemandChunkName,
  isAgentProviderOnDemandChunkName,
  isEditorCoachOnDemandChunkName,
  isDesignerTeamOnDemandChunkName,
  isAgentRunOnDemandChunkName,
  isCreativeStudioOnDemandChunkName,
  isLutPickerOnDemandChunkName,
  isLocalSegmentationOnDemandChunkName,
  isPixelProvenanceOnDemandChunkName,
  isProjectAutomationOnDemandChunkName,
  isProjectMissionOnDemandChunkName,
  isWholeLayerFiltersOnDemandChunkName,
  projectAutomationOnDemandChunkRoot,
  wholeLayerFiltersOnDemandChunkRoot,
} from './chunk-policy';

describe('isAgentRunOnDemandChunkName', () => {
  it('admits only reviewed exact chunk names', () => {
    expect([...AGENT_RUN_ON_DEMAND_CHUNK_NAMES]).toEqual([
      'agent-run',
      'agent-run-contracts',
      'agentRunReplay',
      'interactiveRunCheckpoint',
      'agentGoalPreflight',
    ]);
    expect(isAgentRunOnDemandChunkName('agent-run')).toBe(true);
    expect(isAgentRunOnDemandChunkName('agent-run-contracts')).toBe(true);
    expect(isAgentRunOnDemandChunkName('agentRunReplay')).toBe(true);
    expect(isAgentRunOnDemandChunkName('interactiveRunCheckpoint')).toBe(true);
    // Its only static importers are the two Agent Run roots above; the Command
    // Palette reaches it through a debounced await import().
    expect(isAgentRunOnDemandChunkName('agentGoalPreflight')).toBe(true);
  });

  it('fails closed for shared or future agent-like names', () => {
    expect(isAgentRunOnDemandChunkName('agentRunLimits')).toBe(false);
    expect(isAgentRunOnDemandChunkName('agentRunFutureFeature')).toBe(false);
    expect(isAgentRunOnDemandChunkName('agent-run-extra')).toBe(false);
    expect(isAgentRunOnDemandChunkName('agentGoalPreflightExtra')).toBe(false);
  });
});

describe('reviewed non-agent on-demand roots', () => {
  it('keeps the local picker and provenance inspector on exact, separate paths', () => {
    expect([...LUT_PICKER_ON_DEMAND_CHUNK_NAMES]).toEqual(['lut-picker']);
    expect(isLutPickerOnDemandChunkName('lut-picker')).toBe(true);
    expect(isLutPickerOnDemandChunkName('lut-picker-future')).toBe(false);
    expect([...PIXEL_PROVENANCE_ON_DEMAND_CHUNK_NAMES]).toEqual(['pixel-provenance', 'pixel-provenance-inspector']);
    expect(isPixelProvenanceOnDemandChunkName('pixel-provenance')).toBe(true);
    expect(isPixelProvenanceOnDemandChunkName('pixel-provenance-inspector')).toBe(true);
    expect(isPixelProvenanceOnDemandChunkName('pixel-provenance-future')).toBe(false);
  });

  it('keeps local segmentation on its exact reviewed chunk names', () => {
    expect([...LOCAL_SEGMENTATION_ON_DEMAND_CHUNK_NAMES]).toEqual([
      'local-segmentation',
      'litert-runtime',
    ]);
    expect(isLocalSegmentationOnDemandChunkName('local-segmentation')).toBe(true);
    expect(isLocalSegmentationOnDemandChunkName('litert-runtime')).toBe(true);
    expect(isLocalSegmentationOnDemandChunkName('local-segmentation-future')).toBe(false);
    expect(isLocalSegmentationOnDemandChunkName('assets/segmentation-lazy')).toBe(false);
  });

  it('keeps only the reviewed Creative Studio entry on its first-use root', () => {
    expect([...CREATIVE_STUDIO_ON_DEMAND_CHUNK_NAMES]).toEqual(['creative-studio-root', 'creative-studio-artifacts']);
    expect(isCreativeStudioOnDemandChunkName('creative-studio-root')).toBe(true);
    expect(isCreativeStudioOnDemandChunkName('creative-studio-artifacts')).toBe(true);
    expect(isCreativeStudioOnDemandChunkName('CreativeStudioRoot')).toBe(false);
    expect(isCreativeStudioOnDemandChunkName('creative-studio-controller')).toBe(false);
    expect(isCreativeStudioOnDemandChunkName('assets/creative-studio-root')).toBe(false);
  });

  it('keeps only the exact Batch Treatment matcher chunk on its first-use root', () => {
    expect([...PROJECT_MISSION_ON_DEMAND_CHUNK_NAMES]).toEqual(['ProjectMissionWorkspace']);
    expect(isProjectMissionOnDemandChunkName('ProjectMissionWorkspace')).toBe(true);
    expect(isProjectMissionOnDemandChunkName('ProjectMissionWorkspaceFuture')).toBe(false);
    expect(isProjectMissionOnDemandChunkName('project-mission')).toBe(false);
  });
});

/** Hand-built module graph: id → info. Missing ids resolve to null. */
function graphInfo(
  graph: Record<string, Partial<ChunkPolicyModuleInfo>>,
): GetChunkPolicyModuleInfo {
  return (id) => {
    const node = graph[id];
    if (node === undefined) return null;
    return {
      isEntry: node.isEntry ?? false,
      importers: node.importers ?? [],
      dynamicImporters: node.dynamicImporters ?? [],
    };
  };
}

describe('isEagerReachable', () => {
  it('classifies a direct static chain to an entry module as eager', () => {
    const getInfo = graphInfo({
      entry: { isEntry: true },
      'app.ts': { importers: ['entry'] },
      'radix-dialog': { importers: ['app.ts'] },
    });

    expect(isEagerReachable('radix-dialog', getInfo, new Map())).toBe(true);
  });

  it('classifies a module reached only through a dynamic edge as lazy', () => {
    // panels.ts is only ever dynamic-imported from the entry graph, so the
    // slider that only panels.ts imports must not be preloaded. Dynamic
    // importers are recorded in the graph and deliberately not traversed.
    const getInfo = graphInfo({
      entry: { isEntry: true },
      'panels.ts': { dynamicImporters: ['entry'] },
      'radix-slider': { importers: ['panels.ts'] },
    });

    expect(isEagerReachable('radix-slider', getInfo, new Map())).toBe(false);
  });

  it('keeps a module eager when one of several importers reaches the entry', () => {
    const getInfo = graphInfo({
      entry: { isEntry: true },
      'lazy-surface.ts': { dynamicImporters: ['entry'] },
      'menu.ts': { importers: ['entry'] },
      'radix-dropdown': { importers: ['lazy-surface.ts', 'menu.ts'] },
    });

    expect(isEagerReachable('radix-dropdown', getInfo, new Map())).toBe(true);
  });

  it('terminates on import cycles and classifies an entry-less cycle as lazy', () => {
    const getInfo = graphInfo({
      'a.ts': { importers: ['b.ts'] },
      'b.ts': { importers: ['a.ts'] },
    });

    expect(isEagerReachable('a.ts', getInfo, new Map())).toBe(false);
  });

  it('resolves a cycle whose far side reaches the entry as eager, from either end', () => {
    const graph = {
      entry: { isEntry: true },
      'a.ts': { importers: ['b.ts', 'entry'] },
      'b.ts': { importers: ['a.ts'] },
    };

    // Walking from b first exercises the truncated back-edge (a is visited
    // with b already on the path); the shared cache must not be poisoned by
    // that path-dependent intermediate, so a must still classify eager after.
    const cache = new Map<string, boolean>();
    expect(isEagerReachable('b.ts', graphInfo(graph), cache)).toBe(true);
    expect(isEagerReachable('a.ts', graphInfo(graph), cache)).toBe(true);
  });

  it('fails safe: an unresolvable module counts as eager (preload-preserving)', () => {
    // The conservative direction from the lane spec: when the graph cannot be
    // resolved, keep the module in the preloaded chunk so an uncertain walk
    // can only ever keep today's byte shape, never silently unpreload.
    const getInfo: GetChunkPolicyModuleInfo = () => null;

    expect(isEagerReachable('mystery-module', getInfo, new Map())).toBe(true);
  });

  it('treats a chain ending in an unresolvable importer as eager', () => {
    const getInfo = graphInfo({
      'radix-portal': { importers: ['unknowable.ts'] },
    });

    expect(isEagerReachable('radix-portal', getInfo, new Map())).toBe(true);
  });

  it('honors the memo cache instead of re-querying the graph', () => {
    const lookups = new Map<string, number>();
    const getInfo: GetChunkPolicyModuleInfo = (id) => {
      const seen = (lookups.get(id) ?? 0) + 1;
      lookups.set(id, seen);
      if (seen > 1) {
        throw new Error(`getInfo called twice for ${id} — the cache was ignored`);
      }
      if (id === 'entry') return { isEntry: true, importers: [], dynamicImporters: [] };
      return { isEntry: false, importers: ['entry'], dynamicImporters: [] };
    };

    const cache = new Map<string, boolean>();
    expect(isEagerReachable('radix-dialog', getInfo, cache)).toBe(true);
    // Second call must be answered entirely from the cache.
    expect(isEagerReachable('radix-dialog', getInfo, cache)).toBe(true);
  });

  it('memoizes negative results once they are definitive', () => {
    const lookups = new Map<string, number>();
    const getInfo: GetChunkPolicyModuleInfo = (id) => {
      const seen = (lookups.get(id) ?? 0) + 1;
      lookups.set(id, seen);
      if (seen > 1) {
        throw new Error(`getInfo called twice for ${id} — the cache was ignored`);
      }
      if (id === 'lazy-only') return { isEntry: false, importers: [], dynamicImporters: ['entry'] };
      return null;
    };

    const cache = new Map<string, boolean>();
    expect(isEagerReachable('lazy-only', getInfo, cache)).toBe(false);
    expect(isEagerReachable('lazy-only', getInfo, cache)).toBe(false);
    expect(cache.get('lazy-only')).toBe(false);
  });
});

describe('Designer Team on-demand roots', () => {
  it('names one root per lane family', () => {
    expect([...DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES]).toEqual([
      'design-grammar', 'design-council', 'design-evaluators', 'design-substrate', 'design-delivery',
    ]);
  });

  it('maps each name to its own emitted directory', () => {
    for (const name of DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES) {
      expect(isDesignerTeamOnDemandChunkName(name)).toBe(true);
      expect(designerTeamOnDemandChunkRoot(name)).toBe(`${name}-lazy`);
    }
  });

  it('fails closed for a name it does not own', () => {
    // A near-miss must NOT get a root: falling through to the caller's default
    // is what lets the existing precache and boot guards see it.
    expect(isDesignerTeamOnDemandChunkName('design-grammar-extra')).toBe(false);
    expect(designerTeamOnDemandChunkRoot('design-grammar-extra')).toBeNull();
    expect(designerTeamOnDemandChunkRoot('agent-run')).toBeNull();
    expect(designerTeamOnDemandChunkRoot('')).toBeNull();
  });

  it('does not collide with another feature reserved name', () => {
    const others = new Set<string>([
      ...AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_LOOK_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_RUN_ON_DEMAND_CHUNK_NAMES,
      ...CREATIVE_STUDIO_ON_DEMAND_CHUNK_NAMES,
      ...EDITOR_COACH_ON_DEMAND_CHUNK_NAMES,
      ...LUT_PICKER_ON_DEMAND_CHUNK_NAMES,
      ...LOCAL_SEGMENTATION_ON_DEMAND_CHUNK_NAMES,
      ...PIXEL_PROVENANCE_ON_DEMAND_CHUNK_NAMES,
      ...PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES,
      ...PROJECT_MISSION_ON_DEMAND_CHUNK_NAMES,
      ...WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES,
    ]);
    for (const name of DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES) expect(others.has(name)).toBe(false);
  });
});

describe('Agent Experience on-demand roots', () => {
  it('names one root per lane family', () => {
    expect([...AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES]).toEqual([
      'agent-brief', 'agent-review', 'agent-project', 'agent-learn',
    ]);
  });

  it('maps each name to its own emitted directory', () => {
    for (const name of AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES) {
      expect(isAgentExperienceOnDemandChunkName(name)).toBe(true);
      expect(agentExperienceOnDemandChunkRoot(name)).toBe(`${name}-lazy`);
    }
  });

  it('fails closed for a name it does not own', () => {
    // A near-miss must NOT get a root: falling through to the caller's default
    // is what lets the existing precache and boot guards see it.
    expect(isAgentExperienceOnDemandChunkName('agent-brief-extra')).toBe(false);
    expect(agentExperienceOnDemandChunkRoot('agent-brief-extra')).toBeNull();
    // The Agent Run workspace's own chunk stays owned by its exact-name
    // registry and the agent-lazy/ root, never an AX family root.
    expect(isAgentExperienceOnDemandChunkName('agent-run')).toBe(false);
    expect(agentExperienceOnDemandChunkRoot('agent-run')).toBeNull();
    expect(agentExperienceOnDemandChunkRoot('agent')).toBeNull();
    expect(agentExperienceOnDemandChunkRoot('design-grammar')).toBeNull();
    expect(agentExperienceOnDemandChunkRoot('')).toBeNull();
  });

  it('does not collide with another feature reserved name', () => {
    const others = new Set<string>([
      ...AGENT_LOOK_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_RUN_ON_DEMAND_CHUNK_NAMES,
      ...CREATIVE_STUDIO_ON_DEMAND_CHUNK_NAMES,
      ...DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES,
      ...EDITOR_COACH_ON_DEMAND_CHUNK_NAMES,
      ...LUT_PICKER_ON_DEMAND_CHUNK_NAMES,
      ...LOCAL_SEGMENTATION_ON_DEMAND_CHUNK_NAMES,
      ...PIXEL_PROVENANCE_ON_DEMAND_CHUNK_NAMES,
      ...PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES,
      ...PROJECT_MISSION_ON_DEMAND_CHUNK_NAMES,
      ...WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES,
    ]);
    for (const name of AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES) expect(others.has(name)).toBe(false);
  });
});

describe('Canvas Reply reserved on-demand roots', () => {
  it('names exactly the two roots the orchestrator reserved', () => {
    // north star §11 item 8: `agent-look` (CR6) and `editor-coach` (CR8).
    // `agent-fan` is deliberately NOT reserved — the Fan routes to agent-lazy.
    expect([...AGENT_LOOK_ON_DEMAND_CHUNK_NAMES]).toEqual(['agent-look']);
    expect([...EDITOR_COACH_ON_DEMAND_CHUNK_NAMES]).toEqual(['editor-coach']);
  });

  it('maps each name to its own emitted directory', () => {
    for (const name of AGENT_LOOK_ON_DEMAND_CHUNK_NAMES) {
      expect(isAgentLookOnDemandChunkName(name)).toBe(true);
      expect(agentLookOnDemandChunkRoot(name)).toBe(`${name}-lazy`);
    }
    for (const name of EDITOR_COACH_ON_DEMAND_CHUNK_NAMES) {
      expect(isEditorCoachOnDemandChunkName(name)).toBe(true);
      expect(editorCoachOnDemandChunkRoot(name)).toBe(`${name}-lazy`);
    }
    expect(agentLookOnDemandChunkRoot('agent-look')).toBe('agent-look-lazy');
    expect(editorCoachOnDemandChunkRoot('editor-coach')).toBe('editor-coach-lazy');
  });

  it('fails closed for a name it does not own', () => {
    // A near-miss must NOT get a root: falling through to the caller's default
    // is what lets the existing precache and boot guards see it.
    expect(isAgentLookOnDemandChunkName('agent-look-extra')).toBe(false);
    expect(agentLookOnDemandChunkRoot('agent-look-extra')).toBeNull();
    expect(agentLookOnDemandChunkRoot('agentLook')).toBeNull();
    // The Agent Run workspace's own chunk keeps its exact-name registry and the
    // agent-lazy/ root; a Look name never captures it, and vice versa.
    expect(isAgentLookOnDemandChunkName('agent-run')).toBe(false);
    expect(agentLookOnDemandChunkRoot('agent-run')).toBeNull();
    expect(agentLookOnDemandChunkRoot('')).toBeNull();
    expect(isEditorCoachOnDemandChunkName('editor-coach-extra')).toBe(false);
    expect(editorCoachOnDemandChunkRoot('editor-coach-extra')).toBeNull();
    expect(editorCoachOnDemandChunkRoot('editorCoach')).toBeNull();
    expect(editorCoachOnDemandChunkRoot('agent-look')).toBeNull();
    expect(agentLookOnDemandChunkRoot('editor-coach')).toBeNull();
    expect(editorCoachOnDemandChunkRoot('')).toBeNull();
  });

  it('does not collide with another feature reserved name', () => {
    const others = new Set<string>([
      ...AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_RUN_ON_DEMAND_CHUNK_NAMES,
      ...CREATIVE_STUDIO_ON_DEMAND_CHUNK_NAMES,
      ...DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES,
      ...LUT_PICKER_ON_DEMAND_CHUNK_NAMES,
      ...LOCAL_SEGMENTATION_ON_DEMAND_CHUNK_NAMES,
      ...PIXEL_PROVENANCE_ON_DEMAND_CHUNK_NAMES,
      ...PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES,
      ...PROJECT_MISSION_ON_DEMAND_CHUNK_NAMES,
      ...WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES,
    ]);
    for (const name of AGENT_LOOK_ON_DEMAND_CHUNK_NAMES) expect(others.has(name)).toBe(false);
    for (const name of EDITOR_COACH_ON_DEMAND_CHUNK_NAMES) expect(others.has(name)).toBe(false);
    for (const name of AGENT_LOOK_ON_DEMAND_CHUNK_NAMES) {
      expect((EDITOR_COACH_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name)).toBe(false);
    }
  });
});

describe('the whole-layer CPU filter root', () => {
  it('names exactly the one root the fence lane reserved', () => {
    expect([...WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES]).toEqual(['whole-layer-filters']);
  });

  it('maps the name to its own emitted directory', () => {
    for (const name of WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES) {
      expect(isWholeLayerFiltersOnDemandChunkName(name)).toBe(true);
      expect(wholeLayerFiltersOnDemandChunkRoot(name)).toBe(`${name}-lazy`);
    }
    expect(wholeLayerFiltersOnDemandChunkRoot('whole-layer-filters')).toBe('whole-layer-filters-lazy');
  });

  it('never captures the install-precached whole-layer-pixel-ops chunk', () => {
    // The load-bearing case for this whole registry. `whole-layer-pixel-ops`
    // still holds the Layer > Merge float-pyramid trio and MUST stay
    // install-precached; a `startsWith('whole-layer')` rule here would strip
    // three modules out of the offline install set with every list still
    // reporting them as precached. Exact names only.
    expect(isWholeLayerFiltersOnDemandChunkName('whole-layer-pixel-ops')).toBe(false);
    expect(wholeLayerFiltersOnDemandChunkRoot('whole-layer-pixel-ops')).toBeNull();
  });

  it('fails closed for a name it does not own', () => {
    expect(isWholeLayerFiltersOnDemandChunkName('whole-layer-filters-extra')).toBe(false);
    expect(wholeLayerFiltersOnDemandChunkRoot('whole-layer-filters-extra')).toBeNull();
    expect(wholeLayerFiltersOnDemandChunkRoot('wholeLayerFilters')).toBeNull();
    expect(wholeLayerFiltersOnDemandChunkRoot('whole-layer')).toBeNull();
    expect(wholeLayerFiltersOnDemandChunkRoot('agent-look')).toBeNull();
    expect(wholeLayerFiltersOnDemandChunkRoot('')).toBeNull();
    expect(agentLookOnDemandChunkRoot('whole-layer-filters')).toBeNull();
    expect(editorCoachOnDemandChunkRoot('whole-layer-filters')).toBeNull();
  });

  it('does not collide with another feature reserved name', () => {
    const others = new Set<string>([
      ...AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_LOOK_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_RUN_ON_DEMAND_CHUNK_NAMES,
      ...CREATIVE_STUDIO_ON_DEMAND_CHUNK_NAMES,
      ...DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES,
      ...EDITOR_COACH_ON_DEMAND_CHUNK_NAMES,
      ...LUT_PICKER_ON_DEMAND_CHUNK_NAMES,
      ...LOCAL_SEGMENTATION_ON_DEMAND_CHUNK_NAMES,
      ...PIXEL_PROVENANCE_ON_DEMAND_CHUNK_NAMES,
      ...PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES,
      ...PROJECT_MISSION_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES,
    ]);
    for (const name of WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES) expect(others.has(name)).toBe(false);
  });
});

describe('the two 2026-09-05 install-precache eviction roots', () => {
  // north-star §11.38. Both arrive carrying weight rather than reserving space
  // for it: each names a graph that was ALREADY behind an `await import()` and
  // was warmed into every install anyway, because a chunk with no on-demand
  // route emits into `assets/`.
  it('names exactly the two roots the eviction lane reserved', () => {
    expect([...PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES]).toEqual(['project-automation']);
    expect([...AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES]).toEqual(['agent-provider']);
  });

  it('maps each name to its own emitted directory', () => {
    for (const name of PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES) {
      expect(isProjectAutomationOnDemandChunkName(name)).toBe(true);
      expect(projectAutomationOnDemandChunkRoot(name)).toBe(`${name}-lazy`);
    }
    for (const name of AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES) {
      expect(isAgentProviderOnDemandChunkName(name)).toBe(true);
      expect(agentProviderOnDemandChunkRoot(name)).toBe(`${name}-lazy`);
    }
    expect(projectAutomationOnDemandChunkRoot('project-automation')).toBe('project-automation-lazy');
    expect(agentProviderOnDemandChunkRoot('agent-provider')).toBe('agent-provider-lazy');
  });

  it('never captures the separately reserved project-mission root', () => {
    // The load-bearing near-miss for this pair. `project-mission-lazy/` holds
    // the Batch Treatment matcher and `scripts/check-project-mission-boundary.ts`
    // requires EXACTLY ONE chunk under it; a `startsWith('project-')` rule here
    // would route the matcher into the workspace root and break that boundary
    // while every byte fence stayed green.
    expect(isProjectAutomationOnDemandChunkName('project-mission')).toBe(false);
    expect(projectAutomationOnDemandChunkRoot('project-mission')).toBeNull();
    expect(isProjectMissionOnDemandChunkName('project-automation')).toBe(false);
  });

  it('never captures an Agent family name, and is never captured by one', () => {
    // `agent-provider` is the provider SEAT, charged to the non-Agent
    // aggregate. The Agent registries must not claim it, and it must not claim
    // them — an `agentRun*` prefix rule once mislabelled a boot-reachable Jobs
    // graph as Agent-Run-only, which is why every registry here is exact.
    expect(isAgentProviderOnDemandChunkName('agent-run')).toBe(false);
    expect(agentProviderOnDemandChunkRoot('agent-run')).toBeNull();
    expect(agentProviderOnDemandChunkRoot('agent-look')).toBeNull();
    expect(agentProviderOnDemandChunkRoot('agent-learn')).toBeNull();
    expect(isAgentRunOnDemandChunkName('agent-provider')).toBe(false);
    expect(isAgentExperienceOnDemandChunkName('agent-provider')).toBe(false);
    expect(isAgentLookOnDemandChunkName('agent-provider')).toBe(false);
    expect(agentExperienceOnDemandChunkRoot('agent-provider')).toBeNull();
    expect(agentLookOnDemandChunkRoot('agent-provider')).toBeNull();
  });

  it('fails closed for a name it does not own', () => {
    expect(isProjectAutomationOnDemandChunkName('project-automation-extra')).toBe(false);
    expect(projectAutomationOnDemandChunkRoot('project-automation-extra')).toBeNull();
    expect(projectAutomationOnDemandChunkRoot('projectAutomation')).toBeNull();
    expect(projectAutomationOnDemandChunkRoot('project')).toBeNull();
    expect(projectAutomationOnDemandChunkRoot('')).toBeNull();
    expect(isAgentProviderOnDemandChunkName('agent-provider-extra')).toBe(false);
    expect(agentProviderOnDemandChunkRoot('agent-provider-extra')).toBeNull();
    expect(agentProviderOnDemandChunkRoot('agentProvider')).toBeNull();
    expect(agentProviderOnDemandChunkRoot('agent')).toBeNull();
    expect(agentProviderOnDemandChunkRoot('')).toBeNull();
    expect(editorCoachOnDemandChunkRoot('project-automation')).toBeNull();
    expect(wholeLayerFiltersOnDemandChunkRoot('agent-provider')).toBeNull();
  });

  it('does not collide with another feature reserved name', () => {
    const others = new Set<string>([
      ...AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_LOOK_ON_DEMAND_CHUNK_NAMES,
      ...AGENT_RUN_ON_DEMAND_CHUNK_NAMES,
      ...CREATIVE_STUDIO_ON_DEMAND_CHUNK_NAMES,
      ...DESIGNER_TEAM_ON_DEMAND_CHUNK_NAMES,
      ...EDITOR_COACH_ON_DEMAND_CHUNK_NAMES,
      ...LUT_PICKER_ON_DEMAND_CHUNK_NAMES,
      ...LOCAL_SEGMENTATION_ON_DEMAND_CHUNK_NAMES,
      ...PIXEL_PROVENANCE_ON_DEMAND_CHUNK_NAMES,
      ...PROJECT_MISSION_ON_DEMAND_CHUNK_NAMES,
      ...WHOLE_LAYER_FILTERS_ON_DEMAND_CHUNK_NAMES,
    ]);
    for (const name of PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES) expect(others.has(name)).toBe(false);
    for (const name of AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES) expect(others.has(name)).toBe(false);
    for (const name of PROJECT_AUTOMATION_ON_DEMAND_CHUNK_NAMES) {
      expect((AGENT_PROVIDER_ON_DEMAND_CHUNK_NAMES as readonly string[]).includes(name)).toBe(false);
    }
  });
});
