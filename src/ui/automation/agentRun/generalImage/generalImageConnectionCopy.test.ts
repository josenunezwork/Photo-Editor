import { expect, it, vi } from 'vitest';
import { PROJECT_METHOD_AUTHORING_RECIPIENT_NAMES, PROJECT_METHOD_AUTHORING_RECIPIENTS } from '@/lib/automation/generalImage/methodAuthoringLimits';
import { ENGINE_CONNECTION_COPY, engineSetupCommand } from './generalImageConnectionCopy';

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

