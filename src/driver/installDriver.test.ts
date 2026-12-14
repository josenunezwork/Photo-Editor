// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DRIVER_GLOBAL, DRIVER_READY_ATTRIBUTE, type DriverPart } from './driverApi';
import { installDriver } from './installDriver';

const open = () => true;
const notHosted = () => false;

function part(name: string, keys: Record<string, unknown>, onInstall?: () => void): { default: DriverPart } {
  return {
    default: {
      name,
      install: () => {
        onInstall?.();
        return keys;
      },
    },
  };
}

afterEach(() => {
  Reflect.deleteProperty(window, DRIVER_GLOBAL);
  document.documentElement.removeAttribute(DRIVER_READY_ATTRIBUTE);
  document.documentElement.removeAttribute('data-gimpshop-automation');
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('installDriver', () => {
  it('installs nothing when the gate is closed', () => {
    expect(installDriver({ gate: () => false, hosted: notHosted, parts: {} })).toBeNull();
    expect(window[DRIVER_GLOBAL]).toBeUndefined();
    expect(document.documentElement.hasAttribute(DRIVER_READY_ATTRIBUTE)).toBe(false);
  });

  it('refuses with one console line when hosted access is enabled, even with the gate open', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    expect(installDriver({ gate: open, hosted: () => true, parts: {} })).toBeNull();
    expect(window[DRIVER_GLOBAL]).toBeUndefined();
    expect(document.documentElement.hasAttribute(DRIVER_READY_ATTRIBUTE)).toBe(false);
    expect(info).toHaveBeenCalledTimes(1);
  });

  it('installs the core keys and the parts, frozen, with version 1', () => {
    const seed = { sampleProject: () => Promise.resolve({ projectId: 'p' }) };
    const driver = installDriver({ gate: open, hosted: notHosted, parts: { './parts/a.part.ts': part('a', { seed }) } });
    expect(driver).not.toBeNull();
    expect(window[DRIVER_GLOBAL]).toBe(driver);
    expect(driver?.version).toBe(1);
    expect(Object.keys(driver ?? {}).sort()).toEqual(['build', 'errors', 'ready', 'seed', 'version']);
    expect(Object.isFrozen(driver)).toBe(true);
    expect(Object.isFrozen(driver?.build)).toBe(true);
    expect(Object.isFrozen(driver?.seed)).toBe(true);
    expect(() => { (driver as Record<string, unknown>).ready = () => undefined; }).toThrow(TypeError);
    expect(() => { window[DRIVER_GLOBAL] = {}; }).toThrow(TypeError);
  });

  it('refuses a part that redefines a core key', () => {
    expect(() => installDriver({
      gate: open,
      hosted: notHosted,
      parts: { './parts/bad.part.ts': part('bad', { ready: () => Promise.resolve() }) },
    })).toThrow('Driver part "bad" redefines "ready", owned by core.');
    expect(window[DRIVER_GLOBAL]).toBeUndefined();
    expect(document.documentElement.hasAttribute(DRIVER_READY_ATTRIBUTE)).toBe(false);
  });

  it('refuses two parts that define the same key', () => {
    expect(() => installDriver({
      gate: open,
      hosted: notHosted,
      parts: {
        './parts/a.part.ts': part('a', { pending: () => null }),
        './parts/b.part.ts': part('b', { pending: () => null }),
      },
    })).toThrow('Driver part "b" redefines "pending", owned by part "a".');
  });

  it('publishes the object before the root marker, and the marker only after every part', () => {
    const seenDuringParts: unknown[] = [];
    const order: string[] = [];
    const setAttribute = vi.spyOn(document.documentElement, 'setAttribute').mockImplementation(function (this: Element, name, value) {
      if (name === DRIVER_READY_ATTRIBUTE) order.push(window[DRIVER_GLOBAL] ? 'marker-after-global' : 'marker-before-global');
      Element.prototype.setAttribute.call(this, name, value);
    });
    installDriver({
      gate: open,
      hosted: notHosted,
      parts: {
        './parts/a.part.ts': part('a', {}, () => {
          seenDuringParts.push(window[DRIVER_GLOBAL], document.documentElement.getAttribute(DRIVER_READY_ATTRIBUTE));
        }),
      },
    });
    expect(seenDuringParts).toEqual([undefined, null]);
    expect(order).toEqual(['marker-after-global']);
    expect(setAttribute).toHaveBeenCalledTimes(1);
    expect(document.documentElement.getAttribute(DRIVER_READY_ATTRIBUTE)).toBe('ready');
  });

  it('is idempotent: a second call returns the same object and adds no listeners', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const install = vi.fn(() => ({}));
    const parts = { './parts/a.part.ts': { default: { name: 'a', install } } };
    const first = installDriver({ gate: open, hosted: notHosted, parts });
    const listeners = add.mock.calls.length;
    const second = installDriver({ gate: open, hosted: notHosted, parts });
    expect(second).toBe(first);
    expect(install).toHaveBeenCalledTimes(1);
    expect(add.mock.calls.length).toBe(listeners);
  });

  it('records window errors and unhandled rejections, capped at 200', () => {
    const driver = installDriver({ gate: open, hosted: notHosted, parts: {} });
    const boom = new Error('boom');
    window.dispatchEvent(new ErrorEvent('error', { message: 'boom', error: boom }));
    const rejection = new Event('unhandledrejection') as Event & { reason?: unknown };
    rejection.reason = 'nope';
    window.dispatchEvent(rejection);
    const errors = driver?.errors?.() ?? [];
    expect(errors.map((entry) => [entry.kind, entry.message])).toEqual([['error', 'boom'], ['unhandledrejection', 'nope']]);
    expect(errors[0]?.stack?.split('\n').length).toBeLessThanOrEqual(6);
    for (let index = 0; index < 250; index += 1) window.dispatchEvent(new ErrorEvent('error', { message: `e${index.toString()}` }));
    expect(driver?.errors?.()).toHaveLength(200);
    expect(Object.isFrozen(driver?.errors?.())).toBe(true);
  });

  it('ready() resolves once the root has children and the automation root is ready, and rejects on timeout', async () => {
    const driver = installDriver({ gate: open, hosted: notHosted, parts: {} });
    await expect(driver?.ready?.({ timeoutMs: 120 })).rejects.toThrow('Driver ready() timed out');
    const root = document.createElement('div');
    root.id = 'root';
    root.appendChild(document.createElement('main'));
    document.body.appendChild(root);
    document.documentElement.setAttribute('data-gimpshop-automation', 'ready');
    await expect(driver?.ready?.({ timeoutMs: 2_000 })).resolves.toMatchObject({ root: true, fonts: true, automation: true });
  });

  it('loads no part modules today beyond what ./parts holds, and installs with the default gate in tests', () => {
    // Vitest runs with DEV true, so the default gate is open; the glob default must load without throwing.
    const driver = installDriver({ hosted: notHosted });
    expect(driver?.version).toBe(1);
    expect(driver?.build?.mode).toBe('dev');
  });
});
