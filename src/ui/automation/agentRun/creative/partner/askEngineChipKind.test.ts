import { describe, expect, it } from 'vitest';
import { ENGINE_CONNECTION_STATES, type EngineConnectionState } from '@/ui/automation/agentRun/generalImage/generalImageConnectionCopy';
import { ASK_ENGINE_CHIP_KINDS, askEngineChipKind, type AskEngineChipKind } from './askEngineChipKind';

const ATTENTION: readonly EngineConnectionState[] = ['origin-refused', 'wrong-version', 'model-missing', 'provider-limited', 'runtime-unavailable', 'interrupted', 'capacity'];

describe('askEngineChipKind', () => {
  it('folds all fourteen states, seen or never seen on this browser, into the five kinds', () => {
    const expected: Readonly<Record<EngineConnectionState, readonly [never: AskEngineChipKind, seen: AskEngineChipKind]>> = {
      checking: ['hidden', 'hidden'],
      absent: ['hidden', 'off'],
      found: ['attention', 'attention'], 'proof-required': ['attention', 'attention'],
      connected: ['on', 'on'], replay: ['on', 'on'],
      working: ['working', 'working'],
      'origin-refused': ['attention', 'attention'], 'wrong-version': ['attention', 'attention'], 'model-missing': ['attention', 'attention'], 'provider-limited': ['attention', 'attention'],
      'runtime-unavailable': ['attention', 'attention'], interrupted: ['attention', 'attention'], capacity: ['attention', 'attention'],
    };
    const states = Object.keys(ENGINE_CONNECTION_STATES) as EngineConnectionState[];
    expect(states).toHaveLength(14);
    for (const state of states) {
      expect(askEngineChipKind(state, false), `${state}, never seen`).toBe(expected[state][0]);
      expect(askEngineChipKind(state, true), `${state}, seen`).toBe(expected[state][1]);
    }
    expect(new Set(states.flatMap(state => [askEngineChipKind(state, false), askEngineChipKind(state, true)]))).toEqual(new Set(ASK_ENGINE_CHIP_KINDS));
    expect(ASK_ENGINE_CHIP_KINDS).toEqual(['hidden', 'on', 'working', 'off', 'attention']);
  });

  it('says nothing about a missing engine to a browser that never had one, and "off" to one that did', () => {
    expect(askEngineChipKind('absent', false)).toBe('hidden');
    expect(askEngineChipKind('absent', true)).toBe('off');
  });

  it('treats each of the seven problem states as needing a look, whatever the browser remembers', () => {
    for (const state of ATTENTION) for (const seen of [false, true]) expect(askEngineChipKind(state, seen), state).toBe('attention');
  });
});
