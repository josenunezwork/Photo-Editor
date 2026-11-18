import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  ENGINE_CONTEXT_LOST_BODY,
  ENGINE_CONTEXT_VALIDATING_BODY,
  WEBGL2_REMEDY_SENTENCE,
  WEBGL2_REQUIRED_SENTENCE,
  engineContextLostState,
  engineContextValidatingState,
  engineDegradedState,
  engineErrorPresentation,
  engineFailureState,
  engineInitFailureState,
  type EngineErrorKind,
} from './engineErrorCopy';

const CANVAS_VIEW = readFileSync(fileURLToPath(new URL('./CanvasView.tsx', import.meta.url)), 'utf8');
const GL_CONTEXT = readFileSync(fileURLToPath(new URL('../../engine/gl/context.ts', import.meta.url)), 'utf8');

const ALL_KINDS: readonly EngineErrorKind[] = ['unsupported', 'lost', 'validating', 'degraded', 'failed'];

describe('engine error copy', () => {
  it('keeps the shipped WebGL2 sentence byte-identical to the one the engine throws', () => {
    expect(GL_CONTEXT).toContain(`throw new Error('${WEBGL2_REQUIRED_SENTENCE}')`);
  });

  it('adds the two real remedies to an absent WebGL2 without rewriting the verdict', () => {
    const state = engineInitFailureState(WEBGL2_REQUIRED_SENTENCE);

    expect(state.kind).toBe('unsupported');
    expect(state.body.startsWith(WEBGL2_REQUIRED_SENTENCE)).toBe(true);
    expect(state.body).toContain(WEBGL2_REMEDY_SENTENCE);
    // There is no software fallback, so the remedy must be about the browser,
    // never about retrying the same one.
    expect(WEBGL2_REMEDY_SENTENCE).toContain('hardware acceleration');
    expect(WEBGL2_REMEDY_SENTENCE).toContain('GIMPshop Web');
  });

  it('leaves every other initialization failure as the message it was', () => {
    const state = engineInitFailureState('Unable to initialize WebGL2.');

    expect(state).toEqual({ body: 'Unable to initialize WebGL2.', kind: 'failed' });
    expect(engineFailureState('Rendering failed.')).toEqual({ body: 'Rendering failed.', kind: 'failed' });
  });

  it('keeps the transient sentences and the degraded sentence verbatim', () => {
    expect(engineContextLostState()).toEqual({ body: ENGINE_CONTEXT_LOST_BODY, kind: 'lost' });
    expect(engineContextValidatingState()).toEqual({ body: ENGINE_CONTEXT_VALIDATING_BODY, kind: 'validating' });
    expect(ENGINE_CONTEXT_LOST_BODY).toBe('WebGL context was lost. Waiting for the browser to restore it…');
    expect(ENGINE_CONTEXT_VALIDATING_BODY).toBe('WebGL context restored. Validating the last exact raw GPU checkpoint…');
    expect(engineDegradedState('disk quota exceeded.')).toEqual({
      body: 'WebGL context restored, but exact GPU recovery was unavailable: disk quota exceeded. Reload the page to use per-tab crash recovery; recovered tabs use 8-bit pixels and start with empty undo history.',
      kind: 'degraded',
    });
  });

  it('dresses a wait as a wait and a verdict as a verdict', () => {
    expect(engineErrorPresentation('lost').tone).toBe('wait');
    expect(engineErrorPresentation('validating').tone).toBe('wait');
    expect(engineErrorPresentation('unsupported').tone).toBe('error');
    expect(engineErrorPresentation('degraded').tone).toBe('error');
    expect(engineErrorPresentation('failed').tone).toBe('error');
  });

  it('never headlines Reload on a wait or on a browser that cannot run the engine', () => {
    expect(engineErrorPresentation('lost').reload).toBe('secondary');
    expect(engineErrorPresentation('validating').reload).toBe('secondary');
    expect(engineErrorPresentation('unsupported').reload).toBe('secondary');
    expect(engineErrorPresentation('degraded').reload).toBe('primary');
    expect(engineErrorPresentation('failed').reload).toBe('primary');
  });

  it('offers a way out of every state, including the ones that never resolve', () => {
    for (const kind of ALL_KINDS) {
      expect(['primary', 'secondary']).toContain(engineErrorPresentation(kind).reload);
    }
  });
});

describe('engine error panel wiring', () => {
  it('classifies every engine failure the canvas reports', () => {
    // A second state that is not set at some call site would strand a stale
    // kind: a render failure after a context loss would then keep the spinner.
    const setters = [...CANVAS_VIEW.matchAll(/setEngineError\(([\s\S]*?)\);/g)].map((match) => (match[1] ?? '').trim());

    expect(setters).toEqual(expect.arrayContaining([
      'null',
      'engineContextLostState()',
      'engineContextValidatingState()',
      "engineDegradedState(contextRestoreFailure ?? 'unknown checkpoint error')",
      "engineInitFailureState(errorMessage(error, 'Unable to initialize WebGL2.'))",
      "engineFailureState(errorMessage(error, 'Rendering failed.'))",
      "engineFailureState(errorMessage(error, 'Releasing idle GPU memory failed.'))",
    ]));
    for (const argument of setters) {
      expect(
        argument === 'null' ||
          /^engine(ContextLost|ContextValidating|Degraded|Failure|InitFailure)State\(/.test(argument),
        `setEngineError(${argument}) carries a kind`,
      ).toBe(true);
    }
  });

  it('paints the wait with the busy overlay spinner and a status region', () => {
    const start = CANVAS_VIEW.indexOf('{engineError && enginePanel ? (');
    expect(start).toBeGreaterThan(-1);
    const panel = CANVAS_VIEW.slice(start, CANVAS_VIEW.indexOf('{zoomReadout !== null ? (', start));

    expect(panel).toContain("role={enginePanel.tone === 'wait' ? 'status' : 'alert'}");
    expect(panel).toContain("enginePanel.tone === 'wait' ? 'border-border' : 'border-danger'");
    expect(panel).toContain('animate-spin');
    expect(panel).toContain('motion-reduce:animate-none');
    expect(panel).toContain("enginePanel.reload === 'primary'");
    expect(panel).toContain('{engineError.body}');
  });
});
