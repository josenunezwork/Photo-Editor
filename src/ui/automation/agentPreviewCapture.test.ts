import { describe, expect, it } from 'vitest';

import { MAX_AGENT_PREVIEW_EDGE_V1 } from '@/lib/automation/agent/agentRunProtocol';
import {
  AGENT_PREVIEW_INITIAL_EDGE,
  AGENT_PREVIEW_MAX_BYTES,
  captureAdaptiveAgentPreview,
} from './agentPreviewCapture';

describe('ADR 0033 capture fidelity', () => {
  it('captures at the raised 1024 protocol ceiling, never beyond it', () => {
    expect(AGENT_PREVIEW_INITIAL_EDGE).toBe(1024);
    expect(AGENT_PREVIEW_INITIAL_EDGE).toBeLessThanOrEqual(MAX_AGENT_PREVIEW_EDGE_V1);
  });
});

function capture(size: number): { readonly blob: Blob } {
  return { blob: new Blob([new Uint8Array(size)]) };
}

function exactCapture(blob: Blob): { readonly blob: Blob } {
  return Object.freeze(Object.defineProperty(Object.create(null), 'blob', {
    configurable: false,
    enumerable: true,
    value: blob,
    writable: false,
  })) as { readonly blob: Blob };
}

type PoisonedThen = (this: object, resolve: (value: unknown) => void) => unknown;

async function withPoisonedObjectThen<T>(then: PoisonedThen, work: () => Promise<T>): Promise<T> {
  const previous = Object.getOwnPropertyDescriptor(Object.prototype, 'then');
  Object.defineProperty(Object.prototype, 'then', { configurable: true, value: then, writable: true });
  try {
    return await work();
  } finally {
    if (previous) Object.defineProperty(Object.prototype, 'then', previous);
    else delete (Object.prototype as { then?: unknown }).then;
  }
}

describe('captureAdaptiveAgentPreview', () => {
  it('accepts an in-budget first exact capture', async () => {
    let calls = 0;
    const result = await captureAdaptiveAgentPreview({
      capture: async () => { calls += 1; return capture(AGENT_PREVIEW_MAX_BYTES); },
      isCurrent: () => true,
    });

    expect(result).toMatchObject({ kind: 'success', attempts: 1 });
    expect(calls).toBe(1);
  });

  it('fails closed instead of triggering a second composite capture when Canvas returns an over-budget result', async () => {
    let calls = 0;
    const result = await captureAdaptiveAgentPreview({
      capture: async () => { calls += 1; return capture(AGENT_PREVIEW_MAX_BYTES + 1); },
      isCurrent: () => true,
    });

    expect(result).toEqual({ kind: 'unavailable', reason: 'minimum-edge-exceeded', attempts: 1 });
    expect(calls).toBe(1);
  });

  it('fails closed when the document fence goes stale or capture is unavailable', async () => {
    let checks = 0;
    const stale = await captureAdaptiveAgentPreview({
      capture: async () => capture(1),
      isCurrent: () => { checks += 1; return checks === 1; },
    });
    const unavailable = await captureAdaptiveAgentPreview({
      capture: async () => null,
      isCurrent: () => true,
    });

    expect(stale).toEqual({ kind: 'unavailable', reason: 'document-stale', attempts: 1 });
    expect(unavailable).toEqual({ kind: 'unavailable', reason: 'capture-unavailable', attempts: 1 });
  });

  it('does not read an inherited or accessor-backed preview blob', async () => {
    let accessorCalls = 0;
    const inherited = Object.create({ blob: new Blob([new Uint8Array(1)]) }) as { readonly blob: Blob };
    const accessor = Object.defineProperty(Object.create(null), 'blob', {
      enumerable: true,
      get: () => { accessorCalls += 1; return new Blob([new Uint8Array(1)]); },
    }) as { readonly blob: Blob };

    const inheritedResult = await captureAdaptiveAgentPreview({
      capture: async () => inherited,
      isCurrent: () => true,
    });
    const accessorResult = await captureAdaptiveAgentPreview({
      capture: async () => accessor,
      isCurrent: () => true,
    });

    expect(inheritedResult).toEqual({ kind: 'unavailable', reason: 'capture-unavailable', attempts: 1 });
    expect(accessorResult).toEqual({ kind: 'unavailable', reason: 'capture-unavailable', attempts: 1 });
    expect(accessorCalls).toBe(0);
  });

  it.each([
    ['substituting', function substitutingThen(_resolve: (value: unknown) => void) { return { hijacked: true }; }],
    ['hanging', function hangingThen() { return new Promise(() => undefined); }],
    ['throwing', function throwingThen() { throw new Error('poisoned then'); }],
  ] as const)('does not invoke an inherited %s then while preserving the exact Canvas capture', async (_label, poisonedThen) => {
    let thenCalls = 0;
    const blob = new Blob([new Uint8Array([1, 2, 3])]);
    // As Canvas now does, the fulfilled capture record is exact before the
    // caller's prototype can be polluted.
    const captured = exactCapture(blob);
    const capturePromise = Promise.resolve(captured);
    const result = await withPoisonedObjectThen(function trackedThen(this: object, resolve: (value: unknown) => void) {
      thenCalls += 1;
      return (poisonedThen as PoisonedThen).call(this, resolve);
    }, async () => captureAdaptiveAgentPreview({
      capture: () => capturePromise,
      isCurrent: () => true,
    }));

    expect(thenCalls).toBe(0);
    expect(Object.getPrototypeOf(result)).toBeNull();
    expect(Object.isFrozen(result)).toBe(true);
    expect(result).toMatchObject({ kind: 'success', capture: captured, attempts: 1 });
    if (result.kind === 'success') expect(result.capture.blob).toBe(blob);
  });

  it('restores Object.prototype.then when adaptive capture rejects', async () => {
    await expect(withPoisonedObjectThen(() => undefined, async () => captureAdaptiveAgentPreview({
      capture: async () => { throw new Error('capture failed'); },
      isCurrent: () => true,
    }))).rejects.toThrow('capture failed');

    expect(Object.prototype).not.toHaveProperty('then');
  });

});
