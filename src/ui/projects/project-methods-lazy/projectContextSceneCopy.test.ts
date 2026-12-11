import { describe, expect, it } from 'vitest';
import {
  CONTEXT_HOLD_REASONS, PHOTO_SCENE_BACKDROPS, PHOTO_SCENE_LIGHTING, type ContextHoldReason, type PhotoSceneBackdrop,
  type PhotoSceneLighting,
} from '@/lib/automation/project/context/contextTypes';
import { DENIED_ADJUSTMENT_REASONS } from '@/lib/automation/project/context/projectInference';
import { PROJECT_CONTEXT_SCENE_COPY as C, SCENE_LINE_REASONS, sceneHoldLine } from './projectContextSceneCopy';

/** The expected table, written out independently of the implementation's branch order. */
function expected(reason: ContextHoldReason, backdrop: PhotoSceneBackdrop, lighting: PhotoSceneLighting): string | null {
  const eligible = ['not-separated', 'low-contrast', 'matte-confidence-too-low', 'edge-disagreement', 'model-unsure',
    'split-subject'].includes(reason);
  if (!eligible) return null;
  if (backdrop === 'textured') return C.textured;
  if (reason === 'low-contrast') {
    return { 'plain-colour': C.plainColour, 'plain-light': C.plainLight, 'plain-dark': C.plainDark }[backdrop];
  }
  return lighting === 'dim' ? C.dim : lighting === 'bright' ? C.bright : null;
}

describe('sceneHoldLine', () => {
  it('matches the table in every reason x backdrop x lighting cell', () => {
    let cells = 0;
    let lines = 0;
    for (const reason of CONTEXT_HOLD_REASONS) {
      for (const backdrop of PHOTO_SCENE_BACKDROPS) {
        for (const lighting of PHOTO_SCENE_LIGHTING) {
          const got = sceneHoldLine(reason, { backdrop, lighting });
          expect(got, `${reason} ${backdrop} ${lighting}`).toBe(expected(reason, backdrop, lighting));
          cells += 1;
          if (got) lines += 1;
        }
      }
    }
    expect(cells).toBe(CONTEXT_HOLD_REASONS.length * 16);
    // 6 reasons x 4 textured cells, low-contrast's 12 plain cells, 5 reasons x 3 plain backdrops x (dim, bright).
    expect(lines).toBe(24 + 12 + 30);
  });

  it('pins the low-contrast plain backdrops to the backdrop sentence whatever the light', () => {
    expect(sceneHoldLine('low-contrast', { backdrop: 'plain-light', lighting: 'dim' })).toBe(C.plainLight);
    expect(sceneHoldLine('low-contrast', { backdrop: 'plain-dark', lighting: 'bright' })).toBe(C.plainDark);
    expect(sceneHoldLine('low-contrast', { backdrop: 'plain-colour', lighting: 'even' })).toBe(C.plainColour);
  });

  it('says nothing for a plain, evenly lit photo held as not separated', () => {
    expect(sceneHoldLine('not-separated', { backdrop: 'plain-light', lighting: 'even' })).toBeNull();
    expect(sceneHoldLine('not-separated', { backdrop: 'plain-dark', lighting: 'gradient' })).toBeNull();
  });

  it('never speaks for a denied reason', () => {
    for (const reason of DENIED_ADJUSTMENT_REASONS) {
      expect(SCENE_LINE_REASONS.has(reason as ContextHoldReason)).toBe(false);
      for (const backdrop of PHOTO_SCENE_BACKDROPS) {
        for (const lighting of PHOTO_SCENE_LIGHTING) {
          expect(sceneHoldLine(reason as ContextHoldReason, { backdrop, lighting })).toBeNull();
        }
      }
    }
  });

  it('uses plain words with no internal names', () => {
    for (const sentence of Object.values(C)) {
      expect(sentence).toMatch(/^The [a-z ,]+\.( [A-Z][a-z ]+\.)?$/);
      expect(sentence).not.toMatch(/-/);
    }
  });
});
