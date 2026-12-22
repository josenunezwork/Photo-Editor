import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  ENGINE_CONTEXT_LOST_BODY,
  ENGINE_CONTEXT_VALIDATING_BODY,
  ENGINE_DEGRADED_BODY,
  ENGINE_FAILURE_BODY,
  ENGINE_IDLE_CLEANUP_BODY,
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

  it('keeps raw errors out of initialization, display and recovery messages', () => {
    const raw = 'GPU texture allocation failed in /local/path/private.png';
    const states = [engineInitFailureState(raw), engineFailureState(), engineDegradedState()];
    expect(states.map(({ kind }) => kind)).toEqual(['failed', 'failed', 'degraded']);
    for (const { body } of states) {
      expect(body).not.toContain(raw);
      expect(body).toMatch(/reload/i);
    }
  });

  it('distinguishes temporary interruptions, failed recovery and idle cleanup', () => {
    expect(engineContextLostState()).toEqual({ body: ENGINE_CONTEXT_LOST_BODY, kind: 'lost' });
    expect(engineContextValidatingState()).toEqual({ body: ENGINE_CONTEXT_VALIDATING_BODY, kind: 'validating' });
    expect(engineDegradedState()).toEqual({ body: ENGINE_DEGRADED_BODY, kind: 'degraded' });
    expect(engineFailureState()).toEqual({ body: ENGINE_FAILURE_BODY, kind: 'failed' });
    expect(engineFailureState('idle-cleanup').body).toBe(ENGINE_IDLE_CLEANUP_BODY);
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
      'engineDegradedState()',
      "engineInitFailureState(error instanceof Error ? error.message : '')",
      'engineFailureState()',
      "engineFailureState('idle-cleanup')",
    ]));
    for (const argument of setters) {
      expect(
        argument === 'null' ||
          /^engine(ContextLost|ContextValidating|Degraded|Failure|InitFailure)State\(/.test(argument),
        `setEngineError(${argument}) carries a kind`,
      ).toBe(true);
    }
  });
});
