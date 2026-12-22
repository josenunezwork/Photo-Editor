import { describe, expect, it, vi } from 'vitest';
import { PROJECT_METHOD_AUTHORING_RECIPIENT_NAMES, PROJECT_METHOD_AUTHORING_RECIPIENTS } from '@/lib/automation/generalImage/methodAuthoringLimits';
import { GENERAL_IMAGE_SETUP_COPY } from './generalImageSetupCopy';
import { ENGINE_CONNECTION_COPY, ENGINE_CONNECTION_STATES, ENGINE_FIX_COMMANDS, ENGINE_SPENDING_COPY, ENGINE_STATE_WORDS, engineConnectionState, engineNewerModelSentence, engineProviderStateSentence, engineSetupCommand } from './generalImageConnectionCopy';
import { plannerDisplayName } from './generalImageDisplayNames';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRoutingPolicy, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';

it('labels the replay engine as a stand-in and names every real engine state "Image Engine"', () => {
  expect(ENGINE_CONNECTION_STATES.replay.label).toBe('Stand-in engine');
  expect(ENGINE_STATE_WORDS.standIn).toBe('Stand-in engine');
  expect(ENGINE_STATE_WORDS).toMatchObject({ unknown: 'Image Engine', on: 'Image Engine on', working: 'Image Engine working', off: 'Image Engine off', attention: 'Image Engine needs a look' });
  const labels = Object.fromEntries(Object.entries(ENGINE_CONNECTION_STATES).map(([state, info]) => [state, info.label]));
  expect(labels).toEqual({
    checking: 'Image Engine', absent: 'Image Engine off', 'origin-refused': 'Image Engine needs a look', 'proof-required': 'Image Engine needs a look', 'wrong-version': 'Image Engine needs a look', found: 'Image Engine needs a look',
    'model-missing': 'Image Engine needs a look', 'provider-limited': 'Image Engine needs a look', 'runtime-unavailable': 'Image Engine needs a look',
    connected: 'Image Engine on', working: 'Image Engine working', interrupted: 'Image Engine needs a look', capacity: 'Image Engine needs a look', replay: 'Stand-in engine',
  });
});

it('names the repository folder and quotes spaces and apostrophes for the terminal', () => {
  expect(engineSetupCommand('/tmp/photo editor', 'engine')).toBe("cd '/tmp/photo editor' && npm run engine");
  expect(engineSetupCommand("/tmp/owner's editor", 'engine:doctor')).toBe("cd '/tmp/owner'\\''s editor' && npm run engine:doctor");
});
it('marks the repository location for shipped builds instead of including a developer machine path', () => {
  expect(engineSetupCommand(null, 'engine')).toBe("cd '/path/to/gimpshop-web' && npm run engine");
});

it.each(['http://127.0.0.1:43500', 'http://localhost:43100', 'https://editor.example'])('limits start and doctor commands to the page origin %s', origin => {
  for (const script of ['engine', 'engine:doctor'] as const) {
    expect(engineSetupCommand('/tmp/photo editor', script, origin)).toBe(`cd '/tmp/photo editor' && npm run ${script} -- --origin '${origin}'`);
    expect(engineSetupCommand(null, script, origin)).not.toContain('*');
    expect(engineSetupCommand(null, script, origin)).not.toContain('--image-cost-micros');
  }
});
it.each(['*', 'null', 'file:///tmp/editor', 'https://editor.example/path', 'http://localhost:43100;touch /tmp/x'])('refuses a non-origin command argument %s', origin => {
  expect(() => engineSetupCommand(null, 'engine', origin)).toThrow();
});

it('also retains an explicitly configured loopback engine port', async () => {
  vi.stubEnv('VITE_GENERAL_IMAGE_WORKER_PORT', '48735');
  vi.resetModules();
  try {
    const { engineSetupCommand: command } = await import('./generalImageConnectionCopy');
    expect(command(null, 'engine', 'http://127.0.0.1:43500')).toContain("--origin 'http://127.0.0.1:43500' --port 48735");
  } finally { vi.unstubAllEnvs(); vi.resetModules(); }
});

it('waits for setup to be read before accessing the worker origin', async () => {
  let ready = false;
  const readOrigin = vi.fn(() => {
    if (!ready) throw new Error('Worker origin is not initialized');
    return 'http://127.0.0.1:48732';
  });
  vi.resetModules();
  vi.doMock('@/lib/security/imageWorkerOrigin', () => ({
    get GENERAL_IMAGE_WORKER_ORIGIN() { return readOrigin(); },
  }));
  try {
    const { ENGINE_CONNECTION_COPY } = await import('./generalImageConnectionCopy');
    expect(readOrigin).not.toHaveBeenCalled();
    ready = true;
    expect(ENGINE_CONNECTION_COPY.command).toBe("cd '/path/to/gimpshop-web' && npm run engine");
    expect(ENGINE_CONNECTION_COPY.doctorCommand).toBe("cd '/path/to/gimpshop-web' && npm run engine:doctor");
    expect(readOrigin).toHaveBeenCalledTimes(2);
  } finally {
    vi.doUnmock('@/lib/security/imageWorkerOrigin');
    vi.resetModules();
  }
});

it('names every planner that can set up a look instead of requiring OpenAI', () => {
  const sentence = ENGINE_CONNECTION_COPY.methodUnavailable;
  for (const recipient of PROJECT_METHOD_AUTHORING_RECIPIENTS) expect(sentence).toContain(PROJECT_METHOD_AUTHORING_RECIPIENT_NAMES[recipient]);
  expect(sentence).toBe('Setting up your look needs an image engine whose planner is OpenAI, OpenAI via Codex or Google via Antigravity.');
});


describe('provider state', () => {
  // Only the fields the copy reads; the worker's own policy builders live outside the editor.
  const routing = (plannerProvider: string, criticProvider?: string) => ({
    plannerProvider, routine: { model: 'm', maxCostMicrosPerCall: 1 }, critic: { model: 'm', maxCostMicrosPerCall: 1, ...(criticProvider ? { provider: criticProvider } : {}) },
  }) as unknown as GeneralImageModelRoutingPolicy;
  const codexPolicy = routing('codex-cli');
  const agyPolicy = routing('agy-cli');
  const worker = (overrides: Partial<GeneralImageWorkerStatus>): GeneralImageWorkerStatus => ({
    version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'codex-cli', model: codexPolicy.routine.model,
    providerReady: true, modelRouting: codexPolicy, imageService: null, ...overrides,
  });
  const connected = (value: GeneralImageWorkerStatus) => ({ phase: 'connected' as const, worker: value });

  it('names a halted or signed-out engine instead of asking for a sign-in', () => {
    expect(engineConnectionState(connected(worker({ providerReady: false, providerState: { kind: 'halted', since: 1, until: 60_001 } })), false)).toBe('provider-limited');
    expect(engineConnectionState(connected(worker({ providerReady: false, providerState: { kind: 'signed-out', since: 1 } })), false)).toBe('provider-limited');
    expect(engineConnectionState(connected(worker({ providerReady: false })), false)).toBe('model-missing');
    expect(ENGINE_FIX_COMMANDS['provider-limited']).toBe('restart');
    expect(ENGINE_CONNECTION_STATES['provider-limited']).toMatchObject({ label: 'Image Engine needs a look', next: 'setup', live: false });
  });

  it('asks for the doctor, not a restart, when an unready engine carries only an advisory quota or rate limit', () => {
    expect(engineConnectionState(connected(worker({ providerReady: false, providerState: { kind: 'rate-limited', since: 1 } })), false)).toBe('model-missing');
    expect(engineConnectionState(connected(worker({ providerReady: false, providerState: { kind: 'quota', since: 1 } })), false)).toBe('model-missing');
  });

  it('keeps a ready engine connected or working when its provider reports a limit', () => {
    const quota = worker({ providerState: { kind: 'quota', since: 1 } });
    expect(engineConnectionState(connected(quota), false)).toBe('connected');
    expect(engineConnectionState(connected(quota), true)).toBe('working');
  });

  it('says what happened in plain words, naming the provider', () => {
    const quota = engineProviderStateSentence(worker({ providerState: { kind: 'quota', since: 1 } }));
    expect(quota).toBe('Codex has used up its usage quota. Restart the engine with a different model to carry on now.');
    expect(quota).not.toMatch(/planner/i);
    expect(engineProviderStateSentence(worker({ provider: 'agy-cli', modelRouting: agyPolicy, providerState: { kind: 'rate-limited', since: 1 } })))
      .toBe('Antigravity is busy. Try again in a few minutes.');
    expect(engineProviderStateSentence(worker({ providerState: { kind: 'signed-out', since: 1 } }))).toBe('Codex is signed out. Sign in, then send again.');
    const until = new Date(2026, 11, 9, 15, 12).getTime();
    expect(engineProviderStateSentence(worker({ provider: 'agy-cli', modelRouting: agyPolicy, providerState: { kind: 'halted', since: until - 60_000, until } }), 'en-US'))
      .toBe(`Antigravity paused after a cleanup problem until ${new Date(until).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.`);
    expect(engineProviderStateSentence(worker({ providerState: { kind: 'halted', since: 1 } }))).toBe('Codex paused after a cleanup problem. Restart the engine to carry on.');
    expect(engineProviderStateSentence(worker({}))).toBeNull();
  });

  it.each(['gemini', 'openai', 'anthropic', 'claude-cli', 'codex-cli', 'agy-cli'])('names %s as the display names do', provider => {
    const sentence = engineProviderStateSentence(worker({ provider, modelRouting: routing(provider), providerState: { kind: 'rate-limited', since: 1 } }));
    expect(sentence).toBe(`${plannerDisplayName({ provider, model: '' })} is busy. Try again in a few minutes.`);
  });

  it('does not name one provider for a hybrid engine whose expert critic is another', () => {
    const expertHybrid = { ...routing('codex-cli', 'codex-cli'), 'expert-critic': { model: 'm', maxCostMicrosPerCall: 1, provider: 'agy-cli' } } as unknown as GeneralImageModelRoutingPolicy;
    expect(engineProviderStateSentence(worker({ modelRouting: expertHybrid, providerState: { kind: 'quota', since: 1 } })))
      .toBe('The model has used up its usage quota. Restart the engine with a different model to carry on now.');
    const expertShared = { ...routing('codex-cli'), 'expert-critic': { model: 'm', maxCostMicrosPerCall: 1, provider: 'codex-cli' } } as unknown as GeneralImageModelRoutingPolicy;
    expect(engineProviderStateSentence(worker({ modelRouting: expertShared, providerState: { kind: 'quota', since: 1 } })))
      .toBe('Codex has used up its usage quota. Restart the engine with a different model to carry on now.');
  });

  it('does not name one provider for a hybrid engine whose critic is another', () => {
    const hybrid = routing('codex-cli', 'agy-cli');
    expect(engineProviderStateSentence(worker({ modelRouting: hybrid, providerState: { kind: 'quota', since: 1 } })))
      .toBe('The model has used up its usage quota. Restart the engine with a different model to carry on now.');
  });

  it('says a newer model is available while the engine stays ready', () => {
    expect(engineNewerModelSentence(worker({ newerModels: ['gemini-5-carbon'] })))
      .toBe('The engine is ready. A newer model is available (gemini-5-carbon). The engine keeps using the current one until an update adds the new price.');
    expect(engineNewerModelSentence(worker({ newerModels: ['gemini-5-carbon', 'gemini-nano-banana-4'] }))).toContain('Newer models are available (gemini-5-carbon, gemini-nano-banana-4).');
    expect(engineNewerModelSentence(worker({}))).toBeNull();
    expect(engineConnectionState(connected(worker({ newerModels: ['gemini-5-carbon'] })), false)).toBe('connected');
  });
});

describe('one name for the image engine', () => {
  it('says "Image Engine" on the door, its buttons and its entries, never bare "Engine"', async () => {
    const { ENGINE_DOOR_COPY: DOOR } = await import('./engineDoorCopy');
    const { GENERAL_IMAGE_COPY } = await import('./generalImageCopy');
    const { DESKTOP_ENGINE_COPY } = await import('./desktopEngineStart');
    const { ENGINE_FAILURE_COPY } = await import('./engineProblemFixCopy');
    const { ASK_COPY } = await import('@/ui/automation/agentRun/creative/partner/askCopy');
    expect([DOOR.title, DOOR.entry]).toEqual(['Image Engine', 'Image Engine…']);
    expect([DOOR.action.start, DESKTOP_ENGINE_COPY.start]).toEqual(Array(2).fill('Turn On Image Engine'));
    // A found engine is already running: its button pairs, so it says Connect, never Turn On.
    expect([DOOR.action.connect, ENGINE_CONNECTION_COPY.connect]).toEqual(Array(2).fill('Connect Image Engine'));
    expect([GENERAL_IMAGE_COPY.launch, ENGINE_CONNECTION_COPY.showSetup, GENERAL_IMAGE_COPY.engineOptions, ENGINE_FAILURE_COPY.actions.engine]).toEqual(Array(4).fill('Image Engine…'));
    expect(ASK_COPY.openInEngine).toBe('Open in Image Engine');
    expect([DOOR.headline.found, DOOR.headline.fix, DOOR.headline.paused, DOOR.headline.full, DOOR.headline.working])
      .toEqual(['Image Engine found', 'Image Engine needs a fix', 'Image Engine paused', 'Image Engine full', 'Image Engine working']);
    expect([DOOR.headline.signIn, DOOR.headline.lost]).toEqual(['Image Engine needs a sign-in', 'Image Engine connection lost']);
    expect([DOOR.action.restart, DESKTOP_ENGINE_COPY.restart]).toEqual(Array(2).fill('Restart Image Engine'));
    expect(ENGINE_FAILURE_COPY.actions.fixInEngine).toBe('Fix in Image Engine…');
    expect([DOOR.address, GENERAL_IMAGE_SETUP_COPY.pairing]).toEqual(Array(2).fill('Image Engine Address'));
    expect(ENGINE_SPENDING_COPY.limits).toBe('Spending limits');
    expect(ENGINE_SPENDING_COPY.limitsLink).toBe(`${ENGINE_SPENDING_COPY.limits}…`);
    expect(ENGINE_SPENDING_COPY.saveFailed).toBe('Could not confirm the change. Close and reopen Spending limits to check the current limits.');
    // The "Engine on · …" headlines and the door's connected tick keep the short form.
    expect([DOOR.headline.onImagesOn, DOOR.connected]).toEqual(['Engine on · paid images on', 'Engine on']);
  });

  it('sends an over-limit request to the control that changes the limit it is compared with, not a missing "Engine Options"', () => {
    // The line compares the estimate with the request setup's spending limit, whose field sits under the "Limits" disclosure.
    expect(GENERAL_IMAGE_SETUP_COPY.limits).toBe('Limits');
    expect(ENGINE_CONNECTION_COPY.exceeds).toBe(`This request’s estimated cost exceeds your spending limit. Raise it under ${GENERAL_IMAGE_SETUP_COPY.limits} before sending.`);
    expect(ENGINE_CONNECTION_COPY.exceeds).not.toContain('Engine Options');
  });
});

it('names the limits form once: the door has no second "Spending Limits…" label beside the form link', async () => {
  const { ENGINE_DOOR_COPY } = await import('./engineDoorCopy');
  expect(Object.values(ENGINE_DOOR_COPY)).not.toContain('Spending Limits…');
});
