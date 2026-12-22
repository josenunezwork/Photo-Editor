import { describe, expect, it } from 'vitest';

import { OP_DEFINITIONS, createAdjustmentNode, opDisplayLabel } from '@/engine/ops/registry';
import { CREATIVE_ASSIGNMENT_STEPS_V1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { creativeAssignmentHistoryLabelV1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { CREATIVE_ASSIGNMENT_GRAPH_VERSION_V1, type CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { effectActionHistoryLabel, effectParameterHistoryLabel } from '@/lib/effect/effectHistoryCopy';
import { HISTORY_BASELINE_LABEL } from '@/lib/history/historyBaselineCopy';
import {
  LAYER_CENTER_LABELS,
  LAYER_CROP_LABELS,
  LAYER_FILL_LABELS,
  LAYER_FIT_LABELS,
  layerAnchorLabel,
} from '@/lib/layer/layerAlign';
import { layerRotateCommandLabel } from './layerStateHelpers';
import { LAYER_ALIGNMENT_COMMAND_LABEL } from '@/lib/layer/layerAlignment';
import { LAYER_STYLE_LABELS } from '@/lib/layer/layerStyleMeta';
import { LAYER_STYLE_SELECTION_COMMAND_LABEL } from '@/lib/layer/layerStyleSelection';
import { multiLayerMergeLabel } from '@/lib/multiLayerMerge';
import { AGENT_PLAN_PRESETS_V1 } from '@/lib/automation/agent/plan/agentPlanPresets';
import { GENERAL_IMAGE_UPSCALE_COPY } from '@/lib/automation/generalImage/upscale';
import {
  GENERAL_IMAGE_COMPOSITION_KEEP_HISTORY_LABEL,
  GENERAL_IMAGE_KEEP_HISTORY_LABEL,
} from '@/ui/canvas/agent/generalImage/generalImageCanvasHost';
import { WHOLE_LAYER_FILTER_CATALOG } from '@/ui/canvas/pixelOps/wholeLayerFilterCatalog';
import { geometryEditHistoryLabel } from '@/ui/canvas/geometryEditResultCopy';
import { SHAPE_SELECTION_COPY } from '@/ui/layout/shapeSelectionCopy';
import { historyIconForCommand } from './history';

const FORBIDDEN_GENERIC_LABELS = new Set(['edit', 'command', 'action', 'untitled', 'unknown']);

function assertPlainHistoryLabel(source: string, label: string): void {
  const trimmed = label.trim();
  expect(trimmed.length, `${source} produced an empty label`).toBeGreaterThan(0);
  expect(trimmed, `${source} has leading/trailing whitespace`).toBe(label);
  expect(
    FORBIDDEN_GENERIC_LABELS.has(trimmed.toLowerCase()),
    `${source} produced generic label "${label}"`,
  ).toBe(false);
  // Reject id-like tokens: snake_case, kebab-case identifiers, camelCase identifiers, dotted ids.
  expect(trimmed, `${source} looks like a snake_case id: "${label}"`).not.toMatch(/^[a-z0-9]+_[a-z0-9_]+$/);
  expect(trimmed, `${source} looks like a kebab-case id: "${label}"`).not.toMatch(/^[a-z0-9]+-[a-z0-9-]+$/);
  expect(trimmed, `${source} looks like a camelCase id: "${label}"`).not.toMatch(/^[a-z]+[A-Z][a-zA-Z0-9]*$/);
  expect(trimmed, `${source} looks like a dotted command id: "${label}"`).not.toMatch(/^[a-z]+\.[a-z0-9.-]+$/);
}

describe('Registered History label sources', () => {
  it('produces plain-words, non-empty, non-id labels across every registered source', () => {
    assertPlainHistoryLabel('HISTORY_BASELINE_LABEL', HISTORY_BASELINE_LABEL);
    assertPlainHistoryLabel('LAYER_ALIGNMENT_COMMAND_LABEL', LAYER_ALIGNMENT_COMMAND_LABEL);
    assertPlainHistoryLabel('LAYER_STYLE_SELECTION_COMMAND_LABEL', LAYER_STYLE_SELECTION_COMMAND_LABEL);
    assertPlainHistoryLabel('SHAPE_SELECTION_COPY.historyLabel', SHAPE_SELECTION_COPY.historyLabel);

    for (const op of OP_DEFINITIONS) {
      assertPlainHistoryLabel(`OP_DEFINITIONS(${op.type}).label`, op.label);
      const addLabel = `Add ${op.label}`;
      assertPlainHistoryLabel(`addEffect(${op.type})`, addLabel);
      expect(historyIconForCommand({ label: addLabel, do: () => {}, undo: () => {} })).toBe('adjustment');

      const node = createAdjustmentNode(op.type);
      for (const verb of ['Show', 'Hide', 'Delete'] as const) {
        const actionLabel = effectActionHistoryLabel(verb, node);
        expect(actionLabel).toBe(`${verb} ${opDisplayLabel(op.type)}`);
        expect(historyIconForCommand({ label: actionLabel, do: () => {}, undo: () => {} })).not.toBe('generic');
      }
      const paramNames = op.params.map((p) => p.name);
      const paramLabel = effectParameterHistoryLabel(node, paramNames.slice(0, 1));
      assertPlainHistoryLabel(`effectParameterHistoryLabel(${op.type})`, paramLabel);
      expect(historyIconForCommand({ label: paramLabel, do: () => {}, undo: () => {} })).not.toBe('generic');
    }

    for (const [key, entry] of Object.entries(WHOLE_LAYER_FILTER_CATALOG)) {
      assertPlainHistoryLabel(`WHOLE_LAYER_FILTER_CATALOG(${key}).label`, entry.label);
      expect(historyIconForCommand({ label: entry.label, do: () => {}, undo: () => {} })).toBe('adjustment');
    }

    for (const [styleType, label] of Object.entries(LAYER_STYLE_LABELS)) {
      assertPlainHistoryLabel(`LAYER_STYLE_LABELS(${styleType})`, label);
      assertPlainHistoryLabel(`Duplicate ${label}`, `Duplicate ${label}`);
    }

    const geometryOps = [
      { kind: 'crop', x: 0, y: 0, width: 100, height: 100 },
      { kind: 'scale-image', width: 100, height: 100 },
      { kind: 'resize-canvas', width: 100, height: 100, anchor: 'center' },
      { kind: 'flip-horizontal' },
      { kind: 'flip-vertical' },
      { kind: 'rotate-90-cw' },
      { kind: 'rotate-90-ccw' },
      { kind: 'rotate-180' },
    ] as const;
    for (const op of geometryOps) {
      const label = geometryEditHistoryLabel(op);
      assertPlainHistoryLabel(`geometryEditHistoryLabel(${op.kind})`, label);
      expect(historyIconForCommand({ label, do: () => {}, undo: () => {} })).toBe('transform');
    }

    for (const [target, label] of Object.entries(LAYER_CROP_LABELS)) {
      assertPlainHistoryLabel(`LAYER_CROP_LABELS(${target})`, label);
    }
    for (const [target, label] of Object.entries(LAYER_FIT_LABELS)) {
      assertPlainHistoryLabel(`LAYER_FIT_LABELS(${target})`, label);
    }
    for (const [target, label] of Object.entries(LAYER_FILL_LABELS)) {
      assertPlainHistoryLabel(`LAYER_FILL_LABELS(${target})`, label);
    }
    for (const [target, label] of Object.entries(LAYER_CENTER_LABELS)) {
      assertPlainHistoryLabel(`LAYER_CENTER_LABELS(${target})`, label);
    }
    for (const anchor of ['top-left', 'top-center', 'top-right', 'center-left', 'center', 'center-right', 'bottom-left', 'bottom-center', 'bottom-right'] as const) {
      assertPlainHistoryLabel(`layerAnchorLabel(${anchor})`, layerAnchorLabel(anchor, 'canvas'));
    }
    assertPlainHistoryLabel('layerRotateCommandLabel(90)', layerRotateCommandLabel(90));

    for (const kind of ['exposure-fusion', 'focus-stack'] as const) {
      assertPlainHistoryLabel(`multiLayerMergeLabel(${kind})`, multiLayerMergeLabel(kind));
    }

    for (const [id, preset] of Object.entries(AGENT_PLAN_PRESETS_V1)) {
      assertPlainHistoryLabel(`AGENT_PLAN_PRESETS_V1(${id}).label`, preset.label);
    }

    // Ask Keep history labels across creative assignment steps
    for (const [stepKey, spec] of Object.entries(CREATIVE_ASSIGNMENT_STEPS_V1)) {
      if (spec.label) {
        assertPlainHistoryLabel(`CREATIVE_ASSIGNMENT_STEPS_V1(${stepKey}).label`, spec.label);
      }
    }
    const sampleAskGraph: CreativeAssignmentGraphV1 = {
      version: CREATIVE_ASSIGNMENT_GRAPH_VERSION_V1,
      sourceDigest: '0'.repeat(64),
      operations: [
        { kind: 'temperature', instanceId: 'temp-1', scope: { kind: 'whole-photo' }, temperaturePermille: 200, tintPermille: 0 },
        { kind: 'brightness-contrast', instanceId: 'bc-1', scope: { kind: 'whole-photo' }, brightnessPermille: 150, contrastPermille: 0 },
      ],
      regions: [],
      protection: null,
    };
    const askLabel = creativeAssignmentHistoryLabelV1(sampleAskGraph);
    expect(askLabel).toBe('Ask: brighter, warmer');
    assertPlainHistoryLabel('creativeAssignmentHistoryLabelV1', askLabel);
    expect(historyIconForCommand({ label: askLabel, do: () => {}, undo: () => {} })).toBe('adjustment');

    // Ask Image Engine Keep history labels and upscale keep label
    assertPlainHistoryLabel('GENERAL_IMAGE_KEEP_HISTORY_LABEL', GENERAL_IMAGE_KEEP_HISTORY_LABEL);
    expect(historyIconForCommand({ label: GENERAL_IMAGE_KEEP_HISTORY_LABEL, do: () => {}, undo: () => {} })).toBe('adjustment');
    assertPlainHistoryLabel('GENERAL_IMAGE_COMPOSITION_KEEP_HISTORY_LABEL', GENERAL_IMAGE_COMPOSITION_KEEP_HISTORY_LABEL);
    expect(historyIconForCommand({ label: GENERAL_IMAGE_COMPOSITION_KEEP_HISTORY_LABEL, do: () => {}, undo: () => {} })).toBe('adjustment');
    assertPlainHistoryLabel('GENERAL_IMAGE_UPSCALE_COPY.keepHistory', GENERAL_IMAGE_UPSCALE_COPY.keepHistory);
    expect(historyIconForCommand({ label: GENERAL_IMAGE_UPSCALE_COPY.keepHistory, do: () => {}, undo: () => {} })).toBe('transform');
  });
});
