import { describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import type { ProjectLookMutationStepV1 } from '@/lib/automation/recipe/libraryVersionOutput';

import {
  deriveProjectLookRehearsalDocumentV1,
  PROJECT_LOOK_REHEARSAL_MAX_EDGE_PX,
  projectLookRehearsalTileSizeV1,
} from './agentProjectRehearsal';

const EXPOSURE: ProjectLookMutationStepV1 = {
  type: 'minted-adjustment-add', op: 'exposure', scope: 'document', params: { exposure: 0.35 },
};
const SATURATION: ProjectLookMutationStepV1 = {
  // The registry's own shape: seven per-range values, not one scalar.
  type: 'minted-effect-add', op: 'hue-saturation', scope: 'document',
  params: { saturation: [0.2, 0, 0, 0, 0, 0, 0] },
};

describe('projectLookRehearsalTileSizeV1', () => {
  it('bounds the longest edge and keeps the aspect ratio', () => {
    expect(projectLookRehearsalTileSizeV1(4_000, 3_000)).toEqual({ width: 192, height: 144 });
    expect(projectLookRehearsalTileSizeV1(1_000, 4_000)).toEqual({ width: 48, height: 192 });
    // Already small: never upscaled, because a rehearsal is a preview of the
    // look, not a resampling of the photo.
    expect(projectLookRehearsalTileSizeV1(80, 60)).toEqual({ width: 80, height: 60 });
  });

  it('clamps a degenerate size to one pixel instead of throwing', () => {
    expect(projectLookRehearsalTileSizeV1(0, 0)).toEqual({ width: 1, height: 1 });
    expect(projectLookRehearsalTileSizeV1(Number.NaN, 10)).toEqual({ width: 1, height: 10 });
  });

  it('never returns an edge above the cap', () => {
    for (const [width, height] of [[10_000, 1], [1, 10_000], [193, 193], [192, 192]] as const) {
      const size = projectLookRehearsalTileSizeV1(width, height);
      expect(Math.max(size.width, size.height)).toBeLessThanOrEqual(PROJECT_LOOK_REHEARSAL_MAX_EDGE_PX);
    }
  });
});

describe('deriveProjectLookRehearsalDocumentV1', () => {
  it('folds every step in order onto one derived document', () => {
    const source = createBlankDocument(64, 48, 'Tile');

    const result = deriveProjectLookRehearsalDocumentV1(source, [EXPOSURE, SATURATION]);

    expect(result.status).toBe('derived');
    if (result.status !== 'derived') return;
    // Two document-scoped steps become two adjustment layers, in order, over
    // the source layer the tile was built from.
    expect(result.document.layers).toHaveLength(source.layers.length + 2);
    expect(result.document.id).toBe(source.id);
    // A derivation never publishes, so it never advances the revision.
    expect(result.document.revision).toBe(source.revision);
    // The source document is untouched.
    expect(source.layers).toHaveLength(1);
  });

  it('refuses an empty look rather than showing the untouched photo as a result', () => {
    expect(deriveProjectLookRehearsalDocumentV1(createBlankDocument(8, 8, 'Tile'), []))
      .toEqual({ status: 'refused', reason: 'no-steps' });
  });

  it('refuses the WHOLE look when one step cannot be derived', () => {
    const unsupported: ProjectLookMutationStepV1 = {
      type: 'minted-effect-add', op: 'not-a-real-op', scope: 'document',
    };

    const result = deriveProjectLookRehearsalDocumentV1(createBlankDocument(8, 8, 'Tile'), [EXPOSURE, unsupported]);

    // Not "the first step's tile": a sheet showing part of a look is a picture
    // of something the run will never produce.
    expect(result.status).toBe('refused');
  });

  it('refuses a layer-scoped step: rehearsal is whole-image only', () => {
    const layerScoped = { ...EXPOSURE, scope: 'layer' } as ProjectLookMutationStepV1;

    expect(deriveProjectLookRehearsalDocumentV1(createBlankDocument(8, 8, 'Tile'), [layerScoped]))
      .toEqual({ status: 'refused', reason: 'unsupported-step' });
  });

  it('refuses a source that carries a live selection', () => {
    const source = createBlankDocument(8, 8, 'Tile');
    const selected = {
      ...source,
      selection: { width: 8, height: 8, data: new Float32Array(64) },
    } as typeof source;

    const result = deriveProjectLookRehearsalDocumentV1(selected, [EXPOSURE]);

    // The exact executor refuses a live selection because a nominal
    // document-scoped effect would silently change scope with it. A rehearsal
    // that ignored that would preview a different edit than the run performs.
    expect(result).toEqual({ status: 'refused', reason: 'selection-active' });
  });
});
