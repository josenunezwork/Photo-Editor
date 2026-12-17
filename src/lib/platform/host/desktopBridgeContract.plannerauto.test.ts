// `engine.setup` reply parser and the optional `planner.saved` field (the person's saved choice, or null), which
// lets the Accounts dialog tell a saved planner from an automatic one. Older replies without it still parse.

import { describe, expect, it } from 'vitest';

import { DESKTOP_CHANNELS } from './desktopBridgeContract';

const SETUP = {
  runtime: 'bundled', sandbox: 'ready', keyUse: { openai: false, gemini: false }, nativeModels: 'not-configured',
  planner: { chosen: 'claude-cli', choices: ['claude-cli', 'codex-cli'] },
} as const;
const parse = (value: unknown) => DESKTOP_CHANNELS['engine.setup'].response(value);
const withSaved = (saved: unknown) => ({ ...SETUP, planner: { ...SETUP.planner, saved } });

describe('engine.setup planner.saved', () => {
  it('a reply without saved still parses, and the parsed reply has no saved key', () => {
    const parsed = parse(SETUP);
    expect(parsed).toEqual(SETUP);
    expect(parsed !== undefined && Object.prototype.hasOwnProperty.call(parsed.planner, 'saved')).toBe(false);
  });

  it('saved null and a saved planner parse and are kept', () => {
    expect(parse(withSaved(null))?.planner).toEqual({ chosen: 'claude-cli', choices: ['claude-cli', 'codex-cli'], saved: null });
    expect(parse(withSaved('claude-cli'))?.planner.saved).toBe('claude-cli');
  });

  it('a saved planner that is no longer available still parses (chosen fell back)', () => {
    expect(parse({ ...SETUP, planner: { chosen: null, choices: ['claude-cli'], saved: 'agy-cli' } })?.planner).toEqual({ chosen: null, choices: ['claude-cli'], saved: 'agy-cli' });
  });

  it('refuses a saved value that is not a planner or null', () => {
    for (const bad of ['bash', '', 1, true, {}, ['claude-cli']]) expect(parse(withSaved(bad)), JSON.stringify(bad)).toBeUndefined();
    expect(parse({ ...SETUP, planner: { ...SETUP.planner, saved: undefined } })).toBeUndefined();
    expect(parse({ ...SETUP, planner: { ...SETUP.planner, other: null } })).toBeUndefined();
  });
});
