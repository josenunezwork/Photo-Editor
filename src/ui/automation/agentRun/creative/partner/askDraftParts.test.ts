import { describe, expect, it } from 'vitest';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { askDraftParts } from './askDraftParts';

const whole = { kind: 'whole-photo' } as const;

function graph(operations: readonly Record<string, unknown>[], regions: readonly unknown[] = []): CreativeAssignmentGraphV1 {
  return {
    version: 'creative-assignment-graph-v1',
    sourceDigest: 'a'.repeat(64),
    operationOrder: 'request',
    operations,
    regions,
    protection: null,
  } as unknown as CreativeAssignmentGraphV1;
}

describe('askDraftParts', () => {
  it('returns temperature + contrast + vignette as three parts in request order with their labels', () => {
    const draft = graph([
      { kind: 'temperature', instanceId: 'op-temp', scope: whole, temperaturePermille: 230, tintPermille: 0 },
      { kind: 'brightness-contrast', instanceId: 'op-bc', scope: whole, brightnessPermille: 0, contrastPermille: 150 },
      { kind: 'vignette', instanceId: 'op-vig', scope: whole, vignettePermille: -280 },
    ]);
    expect(askDraftParts(draft)).toEqual([
      { key: 'op-temp', name: 'Warmer +23%', instanceId: 'op-temp', kind: 'temperature' },
      { key: 'op-bc', name: 'Contrast +15%', instanceId: 'op-bc', kind: 'brightness-contrast' },
      { key: 'op-vig', name: 'Vignette', instanceId: 'op-vig', kind: 'vignette' },
    ]);
  });

  it('names a brightening with its small contrast headroom as one part, not two', () => {
    const brighter = graph([{ kind: 'brightness-contrast', instanceId: 'op-bc', scope: whole, brightnessPermille: 280, contrastPermille: -10 }]);
    expect(askDraftParts(brighter).map(part => part.name)).toEqual(['Brighter +28%']);
    // A contrast change of its own beside the brightening is still its own part.
    const both = graph([{ kind: 'brightness-contrast', instanceId: 'op-bc', scope: whole, brightnessPermille: 280, contrastPermille: -120 }]);
    expect(askDraftParts(both).map(part => part.name)).toEqual(['Brighter +28%', 'Contrast −12%']);
  });

  it('preserves request order when operations arrive in a different sequence', () => {
    const draft = graph([
      { kind: 'vignette', instanceId: 'op-vig', scope: whole, vignettePermille: -200 },
      { kind: 'temperature', instanceId: 'op-temp', scope: whole, temperaturePermille: -180, tintPermille: 0 },
    ]);
    expect(askDraftParts(draft).map(part => part.name)).toEqual(['Vignette', 'Cooler −18%']);
  });

  it('folds highlight-headroom light helper operations into their colour parent', () => {
    // "Make it warmer" on the device pairs a smaller negative darkening helper with warmth.
    const warmerWithHelper = graph([
      { kind: 'brightness-contrast', instanceId: 'op-helper', scope: whole, brightnessPermille: -129, contrastPermille: -12 },
      { kind: 'temperature', instanceId: 'op-temp', scope: whole, temperaturePermille: 260, tintPermille: 0 },
    ]);
    expect(askDraftParts(warmerWithHelper)).toEqual([
      { key: 'op-temp', name: 'Warmer +26%', instanceId: 'op-temp', kind: 'temperature' },
    ]);

    // When the person also asks for "more contrast", the darkening helper stays folded while contrast shows as its own part.
    const warmerPlusContrast = graph([
      { kind: 'temperature', instanceId: 'op-temp', scope: whole, temperaturePermille: 230, tintPermille: 0 },
      { kind: 'brightness-contrast', instanceId: 'op-bc', scope: whole, brightnessPermille: -90, contrastPermille: 150 },
    ]);
    expect(askDraftParts(warmerPlusContrast).map(part => part.name)).toEqual(['Warmer +23%', 'Contrast +15%']);
  });

  it('skips zero-effect operations left behind after an undo', () => {
    const draft = graph([
      { kind: 'temperature', instanceId: 'op-temp', scope: whole, temperaturePermille: 230, tintPermille: 0 },
      { kind: 'brightness-contrast', instanceId: 'op-bc', scope: whole, brightnessPermille: 0, contrastPermille: 0 },
    ]);
    expect(askDraftParts(draft).map(part => part.name)).toEqual(['Warmer +23%']);
  });

  it('folds a whitened local-match region into a single background part', () => {
    const draft = graph(
      [
        { kind: 'exposure', instanceId: 'op-exp', scope: { kind: 'region', regionId: 'bg' }, exposureMilliEv: 450 },
        { kind: 'vibrance', instanceId: 'op-vib', scope: { kind: 'region', regionId: 'bg' }, vibrancePermille: 0, saturationPermille: -400 },
        { kind: 'vignette', instanceId: 'op-vig', scope: whole, vignettePermille: -200 },
      ],
      [{ regionId: 'bg', provenance: 'local-match' }],
    );
    expect(askDraftParts(draft).map(part => part.name)).toEqual(['Whitened background', 'Vignette']);
  });

  it('returns empty for null or empty graphs', () => {
    expect(askDraftParts(null)).toEqual([]);
    expect(askDraftParts(undefined)).toEqual([]);
    expect(askDraftParts(graph([]))).toEqual([]);
  });
});
