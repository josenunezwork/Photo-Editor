import { describe, expect, it } from 'vitest';
import type { CreativeAssignmentOperationV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { askOnDeviceGraphV1 } from './askOnDevice';
import { ASK_COPY } from './askCopy';
import { ASK_NEXT_SUGGESTIONS, askNextWords } from './askNextWordsChoice';

const photo = { documentId: 'document-1', width: 1200, height: 800 } as const;
const graphOf = (...kinds: string[]) => ({ operations: kinds.map(kind => ({ kind, scope: { kind: 'whole-photo' } }) as unknown as CreativeAssignmentOperationV1) });
const KINDS = ['temperature', 'exposure', 'brightness-contrast', 'curves', 'shadows-highlights', 'vibrance', 'color-range', 'recolor', 'split-tone',
  'clarity', 'sharpen', 'denoise', 'gaussian-blur', 'vignette', 'film-grain', 'sepia', 'glow', 'crop', 'straighten', 'frame-subject', 'color-fill',
  'floor-shadow', 'mark-removal'];

describe('askNextWords', () => {
  it('drafts exactly the kinds each suggestion declares, on the device, from its own words', () => {
    for (const suggestion of Object.values(ASK_NEXT_SUGGESTIONS)) {
      const graph = askOnDeviceGraphV1(suggestion.text, photo);
      expect(graph?.operations.map(operation => operation.kind), suggestion.text).toEqual([...suggestion.kinds]);
      expect(graph?.operations.every(operation => operation.scope.kind === 'whole-photo'), suggestion.text).toBe(true);
    }
  });

  it('returns no new-edit chips while an unkept draft is on the photo', () => {
    for (const kind of KINDS) {
      expect(askNextWords({ graph: graphOf(kind), kept: false }), kind).toEqual([]);
    }
  });

  it('offers two or three steps after Keep for every known kind and never a kind already in the graph', () => {
    for (const kind of KINDS) {
      const next = askNextWords({ graph: graphOf(kind), kept: true });
      expect(next.length, kind).toBeGreaterThanOrEqual(2);
      expect(next.length, kind).toBeLessThanOrEqual(3);
      for (const step of next) {
        expect(askOnDeviceGraphV1(step.text, photo)?.operations.map(operation => operation.kind), `${kind} → ${step.text}`).not.toContain(kind);
      }
    }
  });

  it('maps a kept warmer step to contrast, vibrance and a vignette, and filters out stack history after Keep or Discard', () => {
    expect(askNextWords({ graph: graphOf('temperature'), kept: true }).map(step => step.label))
      .toEqual(['More Contrast', 'More Vibrant', 'Vignette']);
    const stack = { keptKinds: ['temperature'] as const, discarded: ['Increase contrast'], refused: ['vignette'] };
    expect(askNextWords({ graph: graphOf('temperature'), kept: true, stack }).map(step => step.id))
      .toEqual(['vibrant']);
    expect(askNextWords({ graph: graphOf('temperature'), kept: false, discarded: true, stack }).map(step => step.id))
      .toEqual(['vibrant']);
  });

  it('leaves out every kind in a multi-step graph and stops at three', () => {
    const next = askNextWords({ graph: graphOf('exposure', 'temperature', 'brightness-contrast'), kept: true });
    expect(next.map(step => step.id)).toEqual(['vibrant', 'vignette', 'sharper']);
    expect(askNextWords({ graph: graphOf('exposure', 'temperature', 'vibrance', 'brightness-contrast', 'sharpen', 'vignette'), kept: true }).length).toBeLessThanOrEqual(3);
  });

  it('returns nothing for an unknown kind or no graph', () => {
    expect(askNextWords({ graph: graphOf('layer-from-area'), kept: false })).toEqual([]);
    expect(askNextWords({ graph: graphOf('something-new'), kept: true })).toEqual([]);
    expect(askNextWords({ graph: null, kept: true })).toEqual([]);
  });

  it('offers a discarded turn its own words again', () => {
    expect(askNextWords({ graph: graphOf('temperature'), kept: false, discardedWords: '  warmer ' })).toEqual([
      { id: 'try-again', label: ASK_COPY.tryAgain, text: 'warmer', glyph: 'retry' },
      { id: 'edit-words', label: ASK_COPY.editWords, text: 'warmer', glyph: null },
    ]);
  });

  it('carries a family glyph name on every contextual step', () => {
    const glyphs = new Set(['remove', 'add', 'relight', 'recolour', 'background', 'cleanUp', 'reframe', 'tone', 'retry']);
    for (const suggestion of Object.values(ASK_NEXT_SUGGESTIONS)) expect(glyphs.has(suggestion.glyph ?? ''), suggestion.id).toBe(true);
  });
});
