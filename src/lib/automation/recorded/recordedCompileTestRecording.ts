/** An 8-step synthetic recording on generated shapes for the compile tests (no photos, no names, no paths). */

import type { RecordedAutomationV1, RecordedStepV1 } from './recordedAutomationTypes';
import type { RecordedStepContextsV1 } from './recordedGeneralize';
import type { RecordedStepContextV1 } from './recordedStepContext';

/** A layer name and a font name that must never reach the packet. */
export const SECRET_LAYER_NAME = 'Winter Banner Layer';
export const SECRET_FONT = 'Private Grotesk';

function frame(): Record<string, unknown> {
  return { kind: 'frame', width: 2000, height: 2000, square: true, margin: 0.08, marginPixels: null, padding: [255, 255, 255] };
}

/**
 * With `secrets`, the text steps also carry a layer name and a font name (fields the validator refuses), to prove
 * the packet drops them even if one ever got through.
 */
export function syntheticRecordingSteps(secrets = false): RecordedStepV1[] {
  const named = (fields: Record<string, unknown>) => (secrets ? fields : {});
  const steps: Record<string, unknown>[] = [
    {
      id: 'brighten', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
      literal: { id: 'brighten', kind: 'adjust', intent: 'Brighten the product', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4, contrast: 0.12345 } } },
      binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
    },
    {
      id: 'backdrop-curve', say: 'Lighten the selection', from: { historyIndex: 2, producer: 'operator-add-adjustment' }, kind: 'role-layer',
      literal: { id: 'backdrop-curve', kind: 'adjust', intent: 'Lighten the selection', where: { role: 'backdrop' }, node: { type: 'levels', params: { inputLow: 0.02, inputHigh: 0.9, gamma: 1.1 } } },
      binding: { kind: 'literal' },
      candidates: [
        { kind: 'role', where: { role: 'backdrop' } },
        { kind: 'role', where: { not: { role: 'subject' } } },
        { kind: 'relative-box', of: 'canvas', x0: 0, y0: 0, x1: 1, y1: 0.333333 },
      ],
      status: 'needs-decision',
    },
    {
      id: 'sale-text', say: 'Put "SALE" under the selection', from: { historyIndex: 3, producer: 'operator-add-text' }, kind: 'document',
      literal: { type: 'add-text-layer', ...named({ layerName: SECRET_LAYER_NAME }), text: { content: 'SALE', align: 'center', fontSize: 48, ...named({ fontFamily: SECRET_FONT }) } },
      binding: { kind: 'literal' },
      candidates: [
        { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 },
        { kind: 'anchor', of: 'canvas', anchor: 'bottom', offsetX: 0, offsetY: -0.1, size: 0.3 },
      ],
      status: 'needs-decision',
    },
    {
      id: 'fade', say: 'Make the text a little see-through', from: { historyIndex: 4, producer: 'operator-layer-properties' }, kind: 'document',
      literal: { type: 'minted-layer-property', opacityBps: 8000 }, binding: { kind: 'literal' }, status: 'decided',
    },
    {
      id: 'square', say: 'Square frame around the product', from: { historyIndex: 5, producer: 'operator-resize-canvas' }, kind: 'reframe',
      literal: frame(), binding: { kind: 'frame', frame: frame() }, status: 'decided',
    },
    {
      id: 'paint', say: "This step can't be repeated on other photos", from: { historyIndex: 6, producer: 'operator-paint-trace' }, kind: 'document',
      literal: { type: 'operator-note', note: "This step can't be repeated on other photos" }, binding: { kind: 'literal' }, status: 'cannot-repeat',
    },
    {
      id: 'cap-hue', say: 'Shift the colour of the selection', from: { historyIndex: 7, producer: 'operator-add-adjustment' }, kind: 'role-layer',
      literal: { id: 'cap-hue', kind: 'adjust', intent: 'Shift hue', where: { role: 'subject' }, node: { type: 'hue-saturation', params: { hue: 12, saturation: 0.2 } } },
      binding: { kind: 'literal' },
      candidates: [
        { kind: 'role', where: { role: 'subject' } },
        { kind: 'role', where: { kind: 'find', noun: 'cap', count: 'one' } },
      ],
      status: 'needs-decision',
    },
    {
      id: 'mark', say: 'Add a mark at the bottom right', from: { historyIndex: 8, producer: 'operator-add-text' }, kind: 'document',
      literal: { type: 'add-text-layer', ...named({ layerName: SECRET_LAYER_NAME }), text: { content: 'm', align: 'right', fontSize: 32, ...named({ fontFamily: SECRET_FONT }) } },
      binding: { kind: 'anchor', of: 'canvas', anchor: 'bottom-right', offsetX: -0.04, offsetY: -0.04, size: 0.15 }, status: 'decided',
    },
  ];
  return steps as unknown as RecordedStepV1[];
}

const box = (x0: number, y0: number, x1: number, y1: number) => ({ x0, y0, x1, y1 });

function context(selection: RecordedStepContextV1['selection']): RecordedStepContextV1 {
  return {
    size: { width: 4000, height: 3000 },
    layers: [
      { handle: 'L1', type: 'raster', visible: true, opacity: 1, blend: 'normal', bbox: box(0, 0, 1, 1) },
      { handle: 'L2', type: 'adjustment', visible: true, opacity: 1, blend: 'normal', bbox: box(0, 0, 1, 1) },
      { handle: 'L3', type: 'adjustment', visible: true, opacity: 1, blend: 'normal', bbox: box(0, 0, 1, 1) },
      { handle: 'L4', type: 'text', visible: true, opacity: 0.8, blend: 'normal', bbox: box(0.38, 0.79, 0.62, 0.86) },
      { handle: 'L5', type: 'adjustment', visible: true, opacity: 1, blend: 'normal', bbox: box(0, 0, 1, 1) },
      { handle: 'L6', type: 'text', visible: true, opacity: 1, blend: 'normal', bbox: box(0.85, 0.9, 0.96, 0.96) },
    ],
    moreLayers: 0,
    selection,
    roles: [
      { role: 'subject', instances: 1, bbox: box(0.3, 0.2, 0.7, 0.75), area: 0.16, confidence: 1 },
      { role: 'backdrop', instances: 1, bbox: box(0, 0, 1, 1), area: 0.78, confidence: 1 },
      { role: 'cast-shadow', instances: 1, bbox: box(0.32, 0.72, 0.75, 0.8), area: 0.03, confidence: 0.5 },
      { role: 'floor', instances: 1, bbox: box(0, 0.7, 1, 1), area: 0.3, confidence: 0.5 },
      { role: 'brand-mark-slot', instances: 1, bbox: box(0.85, 0.9, 0.96, 0.96), area: 0.007, confidence: 1 },
      { role: 'margin-text', instances: 1, bbox: box(0.05, 0.03, 0.4, 0.08), area: 0.018, confidence: 0.5 },
    ],
    backdrop: 'separable',
    person: false,
    brandMarkCorners: ['bottom-right'],
  };
}

export function syntheticRecordingContexts(): RecordedStepContextsV1 {
  const product = { bbox: box(0.3, 0.2, 0.7, 0.75), area: 0.16, iou: { subject: 0.912345, backdrop: 0.01 }, inverseIou: { backdrop: 0.02 }, instanceIou: { subject: 0.912345 } };
  const top = { bbox: box(0, 0, 1, 0.333), area: 0.333, iou: { backdrop: 0.41, subject: 0.03 }, inverseIou: { subject: 0.4 }, instanceIou: {} };
  const cap = { bbox: box(0.45, 0.2, 0.55, 0.27), area: 0.007, iou: { subject: 0.04 }, inverseIou: {}, instanceIou: { subject: 0.04 } };
  return new Map([
    [1, context(product)], [2, context(top)], [3, context(null)], [4, context(null)],
    [5, context(null)], [6, context(null)], [7, context(cap)], [8, context(null)],
  ]);
}

export function syntheticRecordedAutomation(steer: string | null = null): RecordedAutomationV1 {
  return {
    schema: 'recorded-automation-v1',
    id: 'automation-synthetic',
    name: 'Synthetic shapes',
    createdAt: '2026-12-12T00:00:00.000Z',
    steer: steer === null ? null : { text: steer, history: [] },
    constraints: [],
    steps: syntheticRecordingSteps(),
  };
}
