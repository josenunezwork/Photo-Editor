/** Synthetic recorded automations for tests (no photos, no names, no paths). */

import type { RecordedAutomationV1 } from './recordedAutomationTypes';

/** A fresh object each call: canonical JSON refuses shared (aliased) arrays. */
function frame(): Record<string, unknown> {
  return { kind: 'frame', width: 2000, height: 2000, square: true, margin: 0.08, marginPixels: null, padding: [255, 255, 255] };
}

/** A JSON-shaped automation covering every step kind and four binding kinds. */
export function sampleRecordedAutomationJson(): Record<string, unknown> {
  return {
    schema: 'recorded-automation-v1',
    id: 'automation-1',
    name: 'Bright product with sale text',
    createdAt: '2026-12-11T23:25:00.000Z',
    steer: { text: 'skip photos with people, never make photos bigger', history: ['skip photos with people'] },
    constraints: [
      { kind: 'hold-if', role: 'person', present: true },
      { kind: 'policy', maxEnlargement: 1, whenTooSmall: 'keep-size' },
      { kind: 'pin', stepId: 'text', binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 } },
      { kind: 'unmapped', text: 'make it pop' },
    ],
    steps: [
      {
        id: 'brighten',
        say: 'Brighten the product',
        from: { historyIndex: 2, producer: 'operator-add-adjustment' },
        kind: 'role-layer',
        literal: {
          id: 'brighten', kind: 'adjust', intent: 'Brighten the product', where: { role: 'subject' },
          node: { type: 'brightness-contrast', params: { brightness: 0.4 } },
        },
        binding: { kind: 'role', where: { role: 'subject' } },
        candidates: [
          { kind: 'role', where: { role: 'subject' } },
          { kind: 'role', where: { kind: 'find', noun: 'shoe box', count: 'one' } },
          { kind: 'relative-box', of: 'canvas', x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.9 },
        ],
        status: 'decided',
      },
      {
        id: 'text',
        say: 'Put "SALE" under the product, centred',
        from: { historyIndex: 3, producer: 'operator-add-text' },
        kind: 'document',
        literal: { type: 'add-text-layer', text: { content: 'SALE', align: 'center', fontSize: 48 } },
        binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 },
        status: 'decided',
      },
      {
        id: 'fade',
        say: 'Make the text a little see-through',
        from: { historyIndex: 4, producer: 'operator-layer-properties' },
        kind: 'document',
        literal: { type: 'minted-layer-property', opacityBps: 8000 },
        binding: { kind: 'literal' },
        status: 'decided',
      },
      {
        id: 'square',
        say: 'Square frame around the product',
        from: { historyIndex: 5, producer: 'operator-resize-canvas' },
        kind: 'reframe',
        literal: frame(),
        binding: { kind: 'frame', frame: frame() },
        status: 'decided',
      },
    ],
    compiled: {
      roleProgram: null,
      documentSteps: [{ stepId: 'fade', step: { type: 'minted-layer-property', opacityBps: 8000 }, binding: { kind: 'literal' } }],
      cacheKey: 'a'.repeat(64),
      answer: { answers: [{ stepId: 'brighten', choice: 0 }] },
    },
  };
}

export function sampleRecordedAutomation(): RecordedAutomationV1 {
  return sampleRecordedAutomationJson() as unknown as RecordedAutomationV1;
}
