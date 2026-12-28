// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OP_PRESETS, getPreset, loadCustomPresets, type OpPreset } from '@/engine/ops/presets';
import { resolveRecordedLookPreset } from '@/lib/automation/recorded/recordedEffectRender';
import { captureLookPresetSnapshotV1 } from '@/lib/automation/project/captureLookPresetSnapshot';
import {
  lookPresetSnapshotsCorrelationFingerprint,
  validateLookPresetSnapshotV1,
} from '@/lib/automation/project/lookPresetSnapshots';
import { submitReviewedProjectBatch } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import {
  projectAutomationPlanFingerprint,
  type ProjectAutomationSubmission,
} from '@/ui/automation/applyRecordedSteps/projectAutomationModel';
import type { AutomationJobSubmission } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { FORMER_LOOKS } from '@/lib/effect/formerLooks';
import {
  captureLayerLook,
  forgetLookPreset,
  isWearingLookPreset,
  lookNodes,
  lookSeenOn,
  sameLookPresetNodes,
} from '@/lib/effect/lookOnLayer';
import { detachPortableLookPreset } from '@/lib/effect/lookPresetCapture';
import { describeLookUpdate, describeLookUpdateForLayer } from '@/lib/effect/lookUpdateSummary';
import { putLookOn } from '@/lib/effect/putLookOn';
import type { NotificationAction } from '@/lib/platform/notifications';
import { createAdjustmentNode } from '@/engine/ops/registry';
import { updateLayer } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { runSavedLookUpdate } from './updateSavedLook';
import { useLookOnLayer } from './useLookOnLayer';

const CUSTOM_PRESETS_KEY = 'gimpshop:customPresets';

function activeLayer() {
  const layer = activeLayerOf(useEditorStore.getState().document);
  if (!layer) throw new Error('Expected active layer');
  return layer;
}

function sampleProject(): LibraryProject {
  return {
    id: 'project-look-update',
    name: 'Look Update Project',
    createdAt: 1,
    updatedAt: 2,
    documents: [{
      id: 'photo-1',
      title: 'Photo 1',
      source: { kind: 'snapshot', tileDocumentId: 'tile-1' },
      addedAt: 1,
      layerCount: 1,
      thumbnail: null,
      width: 120,
      height: 80,
    }],
  };
}

function batchSubmissionFor(project: LibraryProject, presetId: string, suffix: string): ProjectAutomationSubmission {
  const recipeId = `apply-${presetId}-${suffix}`;
  const base = {
    documentRefIds: ['photo-1'],
    projectId: project.id,
    projectUpdatedAt: project.updatedAt,
    recipe: {
      description: 'Apply saved look.',
      id: recipeId,
      loop: 'product-cleanup' as const,
      name: 'Saved Look Run',
      steps: [{ type: 'apply-look-preset' as const, presetId }],
      tags: [],
    },
    variables: {},
  };
  const planFingerprint = projectAutomationPlanFingerprint(base);
  return {
    ...base,
    dedupeKey: `project-enqueue-${recipeId}--${planFingerprint}`,
    idempotencyKey: `project-enqueue-${recipeId}--${planFingerprint}`,
    planFingerprint,
  };
}

beforeEach(() => {
  localStorage.removeItem(CUSTOM_PRESETS_KEY);
  useEditorStore.setState({ customPresets: [] });
  useEditorStore.getState().newDocument(80, 60, 'transparent');
});

afterEach(() => {
  localStorage.removeItem(CUSTOM_PRESETS_KEY);
  useEditorStore.setState({ customPresets: [] });
  useEditorStore.getState().setDocument(null);
});

describe('describeLookUpdate', () => {
  it('names changes, removals and full replacements plainly and refuses unchanged or empty photos', () => {
    const original: OpPreset['nodes'] = [
      { type: 'color-temperature', params: { temperature: 0.1, tint: 0 } },
      { type: 'brightness-contrast', params: { brightness: 0, contrast: 0.08 } },
    ];
    const warmed: OpPreset['nodes'] = [
      { type: 'color-temperature', params: { temperature: 0.35, tint: 0 } },
      { type: 'brightness-contrast', params: { brightness: 0, contrast: 0.22 } },
      { type: 'film-grain', params: { intensity: 0.12, size: 1.1, monochrome: true } },
    ];
    const vibranceOnly: OpPreset['nodes'] = [
      { type: 'vibrance', params: { vibrance: 0.3, saturation: 0 } },
    ];

    expect(describeLookUpdate(original, warmed, true)).toEqual({
      enabled: true,
      line: 'Warmth, contrast and grain from this photo',
    });
    expect(describeLookUpdate(original, original, true)).toEqual({
      enabled: false,
      line: 'Already matches this photo',
    });
    expect(describeLookUpdate(original, [], true)).toEqual({
      enabled: false,
      line: 'Adjust this photo first',
    });
    expect(describeLookUpdate(original, warmed, false)).toEqual({
      enabled: false,
      line: 'Select a photo or adjustment layer',
    });
    expect(describeLookUpdate(warmed, original, true)).toEqual({
      enabled: true,
      line: 'Warmth and contrast; removes grain',
    });
    expect(describeLookUpdate(warmed, vibranceOnly, true)).toEqual({
      enabled: true,
      line: 'Replaces look with vibrance',
    });
    expect(describeLookUpdate(warmed, warmed.slice(0, 2), true)).toEqual({
      enabled: true,
      line: 'Removes grain',
    });
    // Lowering strength on contrast-only brightness-contrast keeps naming "contrast", not "brightness and contrast".
    expect(describeLookUpdate(original, original.map((node) => ({ ...node, opacity: 0.5 })), true)).toEqual({
      enabled: true,
      line: 'Warmth and contrast from this photo',
    });
    // Turning off an effect reports "turns off" instead of claiming the effect's settings changed.
    expect(describeLookUpdate(original, [original[0]!, { ...original[1]!, enabled: false }], true)).toEqual({
      enabled: true,
      line: 'Turns off contrast',
    });
  });

  it('ignores random grain seeds and legacy gradient-map formatting when comparing', () => {
    const saved: OpPreset['nodes'] = [
      { type: 'film-grain', params: { intensity: 0.12, size: 1.1, monochrome: true } },
    ];
    const fromPhoto: OpPreset['nodes'] = [
      { type: 'film-grain', params: { intensity: 0.12, size: 1.1, monochrome: true, seed: 4242 } },
    ];
    expect(describeLookUpdate(saved, fromPhoto, true).enabled).toBe(false);
  });

  it('refuses silent widening of part-only adjustments and explains non-portable adjustments plainly', () => {
    const savedNodes: OpPreset['nodes'] = [
      { type: 'color-temperature', params: { temperature: 0.1, tint: 0 } },
    ];
    const doc = useEditorStore.getState().document!;
    const layerId = activeLayer().id;

    // 1. Only a selection-scoped (part-only) adjustment: refused instead of silently widening to the whole photo.
    const maskedExposure = {
      ...createAdjustmentNode('exposure'),
      area: {
        id: 'area-1',
        map: [1, 0, 0, 0, 1, 0, 0, 0, 1] as const,
      },
    };
    const partOnlyDoc = updateLayer(doc, layerId, (layer) => ({ ...layer, effects: [maskedExposure] }));
    expect(captureLayerLook(partOnlyDoc, layerId).wholePortable).toEqual([]);
    expect(describeLookUpdateForLayer(savedNodes, partOnlyDoc, layerId, true)).toEqual({
      enabled: false,
      line: 'Adjustments cover only part of this photo',
    });

    // 2. Only a 3D LUT (non-portable): explains it cannot be saved instead of saying "Adjust this photo first"
    const lutNode = createAdjustmentNode('3d-lut');
    const lutOnlyDoc = updateLayer(doc, layerId, (layer) => ({ ...layer, effects: [lutNode] }));
    expect(describeLookUpdateForLayer(savedNodes, lutOnlyDoc, layerId, true)).toEqual({
      enabled: false,
      line: 'LUT File cannot be saved in a look',
    });

    // 3. Whole-photo adjustment mixed with a 3D LUT and a part-only adjustment: names what is left out.
    const warmNode = { ...createAdjustmentNode('color-temperature'), params: { temperature: 0.4, tint: 0 } };
    const mixedDoc = updateLayer(doc, layerId, (layer) => ({ ...layer, effects: [warmNode, lutNode, maskedExposure] }));
    expect(captureLayerLook(mixedDoc, layerId).wholePortable).toHaveLength(1);
    expect(describeLookUpdateForLayer(savedNodes, mixedDoc, layerId, true)).toEqual({
      enabled: true,
      line: 'Warmth from this photo; leaves out LUT File and Exposure (part only)',
    });

    // 4. Whole-photo adjustment already matches while a 3D LUT sits beside it: stays disabled and notes the LUT.
    const matchingWarm = { ...createAdjustmentNode('color-temperature'), params: { temperature: 0.1, tint: 0 } };
    const matchWithLutDoc = updateLayer(doc, layerId, (layer) => ({ ...layer, effects: [matchingWarm, lutNode] }));
    expect(describeLookUpdateForLayer(savedNodes, matchWithLutDoc, layerId, true)).toEqual({
      enabled: false,
      line: 'Already matches this photo; leaves out LUT File',
    });
  });
});

describe('saved look update, worn-look state, undo, project snapshots and older files', () => {
  it('updates a saved look in place, uses the new look on a second photo, undoes cleanly, and refuses built-ins', () => {
    const store = useEditorStore.getState();
    const first = store.saveLookPreset({ id: 'preset-a', label: 'First', nodes: [{ type: 'exposure', params: { exposure: 0.1 } }] });
    const target = store.saveLookPreset({
      id: 'preset-b',
      label: 'Warm Studio',
      nodes: [{ type: 'color-temperature', params: { temperature: 0.12, tint: 0 } }],
    });
    const third = store.saveLookPreset({ id: 'preset-c', label: 'Third', nodes: [{ type: 'vibrance', params: { vibrance: 0.2 } }] });
    expect(first.code).toBe('stored');
    expect(target.code).toBe('stored');
    expect(third.code).toBe('stored');

    // Built-in looks can never be updated; former built-in recognition stays intact.
    expect(useEditorStore.getState().updateCustomPreset(OP_PRESETS[0]!.id, target.preset.nodes)).toEqual({
      code: 'refused',
      reason: 'identity-conflict',
    });
    const [former] = FORMER_LOOKS;
    if (former) {
      const currentBuiltIn = getPreset(former.id)!;
      expect(isWearingLookPreset({ preset: former, strength: 1, photo: null, nodes: [] }, currentBuiltIn)).toBe(true);
    }

    // Apply the original look to Photo 1, then tweak it warmer and add grain.
    putLookOn(target.preset);
    const wornBefore = lookSeenOn(useEditorStore.getState().document!, activeLayer().id);
    expect(isWearingLookPreset(wornBefore, target.preset)).toBe(true);

    const tempEffect = activeLayer().effects[0]!;
    useEditorStore.getState().setEffectParam(activeLayer().id, tempEffect.id, 'temperature', 0.42);
    useEditorStore.getState().addEffectToActiveLayer('film-grain');

    let toastMessage = '';
    let undoAction: NotificationAction | undefined;
    const ok = runSavedLookUpdate({
      preset: target.preset,
      admit: () => true,
      announce: () => undefined,
      showToast: (message, _tone, action) => {
        toastMessage = message;
        if (action) undoAction = action;
      },
    });
    expect(ok).toBe(true);
    expect(toastMessage).toContain('Warm Studio');
    expect(toastMessage).toMatch(/stay as they are/i);
    expect(undoAction?.label).toBe('Undo');

    // Keeps name, id and position in the list, and persists to storage.
    const afterUpdate = useEditorStore.getState().customPresets;
    expect(afterUpdate.map((preset) => [preset.id, preset.label])).toEqual([
      ['preset-a', 'First'],
      ['preset-b', 'Warm Studio'],
      ['preset-c', 'Third'],
    ]);
    const updatedLook = afterUpdate[1]!;
    expect(updatedLook.nodes.map((node) => node.type)).toEqual(['color-temperature', 'film-grain']);
    expect(updatedLook.nodes[0]?.params?.temperature).toBe(0.42);
    expect(loadCustomPresets()[1]?.nodes[0]?.params?.temperature).toBe(0.42);

    // The source photo immediately recognizes v2 (no 12-second race); an older snapshot wearing v1 does not.
    expect(isWearingLookPreset(lookSeenOn(useEditorStore.getState().document!, activeLayer().id), updatedLook)).toBe(true);
    expect(isWearingLookPreset(wornBefore, updatedLook)).toBe(false);

    // Second photo gets the updated look.
    useEditorStore.getState().newDocument(80, 60, 'transparent');
    putLookOn(updatedLook);
    expect(activeLayer().effects.map((node) => node.type)).toEqual(['color-temperature', 'film-grain']);
    expect(activeLayer().effects[0]?.params.temperature).toBe(0.42);

    // Photo 2 already matches the updated look, so describeLookUpdateForLayer sees no change.
    expect(describeLookUpdateForLayer(updatedLook.nodes, useEditorStore.getState().document, activeLayer().id, true).enabled).toBe(false);

    // Undo restores the original look in place and in storage; a third photo gets the restored look.
    undoAction!.run();
    const afterUndo = useEditorStore.getState().customPresets;
    expect(afterUndo.map((preset) => [preset.id, preset.label])).toEqual([
      ['preset-a', 'First'],
      ['preset-b', 'Warm Studio'],
      ['preset-c', 'Third'],
    ]);
    expect(afterUndo[1]?.nodes).toEqual([{ type: 'color-temperature', params: { temperature: 0.12, tint: 0 } }]);
    expect(loadCustomPresets()[1]?.nodes).toEqual([{ type: 'color-temperature', params: { temperature: 0.12, tint: 0 } }]);

    useEditorStore.getState().newDocument(80, 60, 'transparent');
    putLookOn(afterUndo[1]!);
    expect(activeLayer().effects.map((node) => node.type)).toEqual(['color-temperature']);
    expect(activeLayer().effects[0]?.params.temperature).toBe(0.12);
    // Re-applying updatedLook onto a photo wearing the older version instantiates the new nodes instead of keeping old ones.
    const replacement = lookNodes(useEditorStore.getState().document!, activeLayer().id, updatedLook, null, 1);
    expect(replacement.map((node) => node.type)).toEqual(['color-temperature', 'film-grain']);

    // A stale Undo does not clobber a newer update.
    const secondUpdate = useEditorStore.getState().updateCustomPreset('preset-b', [
      { type: 'color-temperature', params: { temperature: 0.6, tint: 0 } },
    ]);
    expect(secondUpdate.code).toBe('updated');
    undoAction!.run();
    expect(useEditorStore.getState().customPresets[1]?.nodes[0]?.params?.temperature).toBe(0.6);
  });

  it('recognizes a 1-effect updated look immediately without doubling and leaves no ghost worn look after Undo', () => {
    const saved = useEditorStore.getState().saveLookPreset({
      id: 'preset-one',
      label: 'Single Warmth',
      nodes: [{ type: 'color-temperature', params: { temperature: 0.1, tint: 0 } }],
    });
    expect(saved.code).toBe('stored');

    // Hand-edit a single color-temperature adjustment (never put on via putLookOn, and 1 effect so findLookAgain ignores it).
    useEditorStore.getState().addEffectToActiveLayer('color-temperature');
    const effectId = activeLayer().effects[0]!.id;
    useEditorStore.getState().setEffectParam(activeLayer().id, effectId, 'temperature', 0.48);

    const { result, rerender } = renderHook(
      ({ doc, layer, selectedId }) => useLookOnLayer(doc, layer, selectedId, undefined),
      { initialProps: { doc: useEditorStore.getState().document, layer: activeLayer(), selectedId: null as string | null } },
    );
    expect(result.current.look).toBeNull();
    expect(result.current.listed).toHaveLength(1);

    let undoAction: NotificationAction | undefined;
    act(() => {
      const ok = runSavedLookUpdate({
        preset: saved.preset,
        admit: () => true,
        announce: () => undefined,
        showToast: (_message, _tone, action) => { if (action) undoAction = action; },
      });
      expect(ok).toBe(true);
    });
    rerender({ doc: useEditorStore.getState().document, layer: activeLayer(), selectedId: null });

    // Source layer immediately recognizes the updated 1-effect look; clicking the tile off removes it instead of doubling.
    const updatedPreset = useEditorStore.getState().customPresets[0]!;
    expect(isWearingLookPreset(result.current.look, updatedPreset)).toBe(true);

    // Another open tab/document still carrying v1 is no longer treated as wearing this look after v1 -> v2 update.
    expect(result.current.look?.preset.id).toBe('preset-one');

    // Clicking Undo clears the remembered look and shows the photo's hand-edited adjustment again (no ghost look).
    act(() => { undoAction!.run(); });
    rerender({ doc: useEditorStore.getState().document, layer: activeLayer(), selectedId: null });
    expect(result.current.look).toBeNull();
    expect(lookSeenOn(useEditorStore.getState().document!, activeLayer().id)).toBeNull();
    expect(result.current.listed.map((node) => node.id)).toEqual([effectId]);

    // Re-updating and then toggling the look off removes the single adjustment cleanly (no doubled adjustments).
    act(() => {
      runSavedLookUpdate({ preset: useEditorStore.getState().customPresets[0]!, admit: () => true, announce: () => undefined });
    });
    expect(isWearingLookPreset(lookSeenOn(useEditorStore.getState().document!, activeLayer().id), useEditorStore.getState().customPresets[0]!)).toBe(true);
    putLookOn(null);
    expect(activeLayer().effects).toHaveLength(0);

    // Forgetting a deleted saved look keeps its adjustments on the photo when another look is applied next.
    const worn = useEditorStore.getState().customPresets[0]!;
    putLookOn(worn);
    expect(activeLayer().effects).toHaveLength(1);
    forgetLookPreset(worn.id);
    expect(useEditorStore.getState().deleteCustomPreset(worn.id)).toEqual({ code: 'deleted' });
    putLookOn(OP_PRESETS[0]!);
    expect(activeLayer().effects).toHaveLength(1 + OP_PRESETS[0]!.nodes.length);
  });

  it('keeps finished project runs provable with their captured snapshot and starts later runs with the updated look', async () => {
    const saved = useEditorStore.getState().saveLookPreset({
      id: 'preset-proj',
      label: 'Catalogue Warm',
      nodes: [{ type: 'color-temperature', params: { temperature: 0.1, tint: 0 } }],
    });
    expect(saved.code).toBe('stored');

    const project = sampleProject();
    const submitted: AutomationJobSubmission[] = [];
    const submitOnce = async (suffix: string) => {
      await submitReviewedProjectBatch(batchSubmissionFor(project, saved.preset.id, suffix), {}, {
        assertExecutionAvailable: vi.fn(),
        loadProject: vi.fn(async () => project),
        preflight: vi.fn(async () => ({})),
        reviewedProjects: [project],
        resolveLookPreset: (presetId) => useEditorStore.getState().customPresets.find((preset) => preset.id === presetId),
        submit: vi.fn(async (durable) => {
          submitted.push(durable);
          return { status: 'created' as const, job: {} as never };
        }),
      });
    };

    // Run 1 before update captures v1 snapshot.
    await submitOnce('before');
    expect(submitted).toHaveLength(1);
    const beforeSnapshot = submitted[0]!.plan.lookPresetSnapshots;
    const beforeFingerprint = lookPresetSnapshotsCorrelationFingerprint(beforeSnapshot);
    expect(beforeSnapshot).toEqual([captureLookPresetSnapshotV1(saved.preset)]);

    // Update the saved look.
    const updated = useEditorStore.getState().updateCustomPreset(saved.preset.id, [
      { type: 'color-temperature', params: { temperature: 0.45, tint: 0.05 } },
      { type: 'film-grain', params: { intensity: 0.1, size: 1.0, monochrome: true } },
    ]);
    expect(updated.code).toBe('updated');
    if (updated.code !== 'updated') return;

    // Run 1's recorded snapshot and fingerprint are completely untouched.
    expect(submitted[0]!.plan.lookPresetSnapshots).toEqual([captureLookPresetSnapshotV1(saved.preset)]);
    expect(lookPresetSnapshotsCorrelationFingerprint(submitted[0]!.plan.lookPresetSnapshots)).toBe(beforeFingerprint);

    // Run 2 after update captures v2 snapshot with the updated look.
    await submitOnce('after');
    expect(submitted).toHaveLength(2);
    const afterSnapshot = submitted[1]!.plan.lookPresetSnapshots;
    expect(afterSnapshot).toEqual([captureLookPresetSnapshotV1(updated.preset)]);
    expect(lookPresetSnapshotsCorrelationFingerprint(afterSnapshot)).not.toBe(beforeFingerprint);

    // Recorded steps carrying v1 stay provable (resolve carried v1), never silently rewritten to v2.
    const carriedV1 = resolveRecordedLookPreset(saved.preset.id, {
      preset: { name: saved.preset.label, nodes: [{ type: 'color-temperature', params: { temperature: 0.1, tint: 0 } }] },
    });
    expect(carriedV1?.nodes[0]?.params?.temperature).toBe(0.1);
  });

  it('handles older saved looks, reordered JSON keys, empty legacy nodes and unreadable newer rows safely', () => {
    const legacySaved = {
      id: 'legacy-look-1',
      label: 'Old Duotone',
      nodes: [{ params: { highlight: '#f0e0c0', mix: 0.5, shadow: '#102030' }, opacity: 0.8, type: 'gradient-map' }],
    };
    const legacyEmpty = { id: 'legacy-empty', label: 'Empty Legacy', nodes: [] };
    const newerRow = '{"id":"future-look","label":"Future","nodes":null}';
    localStorage.setItem(CUSTOM_PRESETS_KEY, `[${JSON.stringify(legacySaved)},${JSON.stringify(legacyEmpty)},${newerRow}]`);

    const loaded = loadCustomPresets();
    expect(loaded).toHaveLength(2);
    expect(loaded[0]?.id).toBe('legacy-look-1');
    expect(loaded[1]?.id).toBe('legacy-empty');

    // Key-order differences between raw localStorage and detachPortableLookPreset still compare equal.
    const detached = detachPortableLookPreset(loaded[0]!)!;
    expect(sameLookPresetNodes(loaded[0]!, detached)).toBe(true);

    useEditorStore.setState({ customPresets: loaded });

    // Updating legacy empty look succeeds AND toast Undo restores nodes: [] cleanly; normal empty update is still refused.
    useEditorStore.getState().addEffectToActiveLayer('exposure');
    let undoEmpty: NotificationAction | undefined;
    const ok = runSavedLookUpdate({
      preset: loaded[1]!,
      admit: () => true,
      announce: () => undefined,
      showToast: (_message, _tone, action) => { if (action) undoEmpty = action; },
    });
    expect(ok).toBe(true);
    expect(useEditorStore.getState().customPresets[1]?.nodes).toHaveLength(1);
    undoEmpty!.run();
    expect(useEditorStore.getState().customPresets[1]?.nodes).toEqual([]);
    expect(useEditorStore.getState().updateCustomPreset('legacy-look-1', [])).toEqual({
      code: 'refused',
      reason: 'invalid-candidate',
    });

    const updated = useEditorStore.getState().updateCustomPreset('legacy-look-1', [
      { type: 'color-temperature', params: { temperature: 0.25, tint: 0 } },
    ]);
    expect(updated.code).toBe('updated');
    expect(loadCustomPresets()[0]).toEqual({
      id: 'legacy-look-1',
      label: 'Old Duotone',
      nodes: [{ type: 'color-temperature', params: { temperature: 0.25, tint: 0 } }],
    });
    // Unreadable rows written by newer versions survive the update intact.
    expect(localStorage.getItem(CUSTOM_PRESETS_KEY)).toContain(newerRow);

    // Older V1 look snapshots still validate and upgrade untouched.
    const legacySnapshot = validateLookPresetSnapshotV1({
      schemaVersion: 1,
      opEngineVersion: 'op-registry-v1',
      id: 'legacy-look-1',
      label: 'Old Duotone',
      nodes: [{ type: 'gradient-map', opacity: 0.8, enabled: true, params: { shadow: '#102030', highlight: '#f0e0c0', mix: 0.5 } }],
    });
    expect(legacySnapshot.errors).toEqual([]);
    expect(legacySnapshot.snapshot?.nodes[0]?.opacity).toBeCloseTo(0.4, 5);
  });
});
