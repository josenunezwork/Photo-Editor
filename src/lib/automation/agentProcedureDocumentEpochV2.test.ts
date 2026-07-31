import { describe, expect, it } from 'vitest';
import { createBlankDocument, type Document } from '@/model/Document';
import { MAX_AGENT_PROCEDURE_DOCUMENT_EPOCH_V2, createAgentProcedureDocumentEpochTracker, type AgentProcedureDocumentEpochSource } from './agentProcedureDocumentEpochV2';

interface State { readonly document: Document | null; }
function document(name: string): Document { return createBlankDocument(8, 8, name); }
function source(initial: Document | null) {
  let state: State = { document: initial };
  const listeners = new Set<(state: State, previous: State) => void>();
  const api: AgentProcedureDocumentEpochSource<State> & { publish(document: Document | null): void } = {
    getState: () => state,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    publish: (next) => { const previous = state, published = { document: next }; state = published; for (const listener of [...listeners]) listener(published, previous); },
  };
  return api;
}

describe('createAgentProcedureDocumentEpochTracker', () => {
  it('closes document ABA by object identity', () => {
    const a = document('A'), b = document('B'), store = source(a), tracker = createAgentProcedureDocumentEpochTracker(store);
    store.publish(b); store.publish(a);
    expect(tracker.snapshot()).toEqual({ document: a, epoch: 2 });
  });

  it('counts a same-revision clone and null/document switches, but not duplicate publication', () => {
    const a = document('A'), clone = { ...a, layers: [...a.layers] }, store = source(a), tracker = createAgentProcedureDocumentEpochTracker(store);
    store.publish(a); store.publish(clone); store.publish(null); store.publish(a);
    expect(tracker.snapshot()).toEqual({ document: a, epoch: 3 });
  });

  it('is idempotently inert after disposal', () => {
    const a = document('A'), b = document('B'), store = source(a), tracker = createAgentProcedureDocumentEpochTracker(store);
    tracker.dispose(); tracker.dispose(); store.publish(b);
    expect(tracker.isActive()).toBe(false);
    expect(tracker.snapshot()).toEqual({ document: a, epoch: 0 });
    expect(Object.isFrozen(tracker.snapshot())).toBe(true);
  });

  it('counts reentrant A to B to A publications from an earlier subscriber', () => {
    const a = document('A'), b = document('B'), store = source(a);
    let reentered = false;
    store.subscribe((state) => { if (state.document === b && !reentered) { reentered = true; store.publish(a); } });
    const tracker = createAgentProcedureDocumentEpochTracker(store);
    store.publish(b);
    expect(tracker.snapshot()).toEqual({ document: a, epoch: 2 });
  });

  it('counts every B to C reentrant publication while snapshotting final current state', () => {
    const a = document('A'), b = document('B'), c = document('C'), store = source(a);
    let reentered = false;
    store.subscribe((state) => { if (state.document === b && !reentered) { reentered = true; store.publish(c); } });
    const tracker = createAgentProcedureDocumentEpochTracker(store);
    store.publish(b);
    expect(tracker.snapshot()).toEqual({ document: c, epoch: 2 });
  });

  it('fails closed rather than wrapping an exhausted epoch', () => {
    const a = document('A'), b = document('B'), store = source(a);
    const tracker = createAgentProcedureDocumentEpochTracker(store, { startingEpoch: MAX_AGENT_PROCEDURE_DOCUMENT_EPOCH_V2 });
    store.publish(b);
    expect(tracker.isActive()).toBe(false);
    expect(tracker.snapshot()).toEqual({ document: a, epoch: MAX_AGENT_PROCEDURE_DOCUMENT_EPOCH_V2 });
  });

  it('rejects an unsafe starting epoch', () => {
    expect(() => createAgentProcedureDocumentEpochTracker(source(document('A')), { startingEpoch: Number.MAX_SAFE_INTEGER + 1 })).toThrow('safe non-negative integer');
  });
});
