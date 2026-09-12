import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import { describe, expect, it } from 'vitest';

import { agentRunDocumentGeneration } from './agentRunDocumentWitness';
import { createBlankDocument, createDocument, type Document } from '@/model/Document';

/**
 * `agentRunDocumentGeneration`'s publication map is module-level, keyed by
 * document id, and deliberately has no `delete`: the per-id generation chain is
 * the ABA fence the persisted rewind ledger stands on, and it must outlive every
 * document object. What must NOT outlive the tab is the document itself — held
 * strongly, the last-published `Document` of every id the Agent Run panel ever
 * witnessed (its whole layer array, effects stacks, and the GPU-backed buffers
 * those retain) stayed reachable until a page reload.
 *
 * These are real collection tests rather than source-shape assertions, so they
 * fail on the original strong-`Map` spelling *and* on any future spelling that
 * reintroduces a strong hold — and the last one also fails on the tempting
 * wrong fix, dropping the entry together with its object. `--expose-gc` is
 * enabled from inside the process (Vitest is not launched with it) and turned
 * straight back off.
 */
function forceGcOrNull(): (() => void) | null {
  try {
    setFlagsFromString('--expose-gc');
    const collector: unknown = runInNewContext('gc');
    return typeof collector === 'function' ? (collector as () => void) : null;
  } catch {
    return null;
  } finally {
    try {
      setFlagsFromString('--no-expose-gc');
    } catch {
      /* leaving the flag on is harmless; the test only needs the collector. */
    }
  }
}

/**
 * Allocation lives in its own frame on purpose: V8 does not clear a still-live
 * stack slot in the caller, so a document created inline in an `it` body stays
 * reachable through the test's own frame and the collection below never fires.
 */
function publishAndForget(name: string): { probe: WeakRef<Document>; generation: number } {
  const document = createBlankDocument(64, 64, name);
  const generation = agentRunDocumentGeneration(document);
  return { probe: new WeakRef(document), generation };
}

/**
 * Two distinct objects for one id, both dropped. The second publication takes
 * the per-id branch (`current.generation + 1`), which does NOT advance the
 * module's `nextGeneration` seed — so a re-minted entry and a continued chain
 * are guaranteed to disagree at the next publication.
 */
function publishTwiceAndForget(name: string): { probe: WeakRef<Document>; id: string; generation: number } {
  const first = createBlankDocument(64, 64, name);
  agentRunDocumentGeneration(first);
  const second: Document = { ...first };
  return { probe: new WeakRef(second), id: second.id, generation: agentRunDocumentGeneration(second) };
}

function retainStrongly(name: string, sink: Map<string, Document>): WeakRef<Document> {
  const document = createBlankDocument(64, 64, name);
  sink.set(document.id, document);
  return new WeakRef(document);
}

/**
 * Deliberately deref-free, and deliberately not a poll-until-cleared loop:
 * `WeakRef.prototype.deref` keeps its target alive for the remainder of the
 * current job, so a loop that *checks* the probe between passes runs every
 * `gc()` in a turn that has just resurrected it, and nothing is ever collected.
 * (Measured: the polling spelling reported the document still live after 20
 * passes.) So collect blind, and let the caller deref exactly once, afterwards.
 */
async function collect(gc: () => void): Promise<void> {
  for (let pass = 0; pass < 8; pass += 1) {
    gc();
    await new Promise((resolve) => { setTimeout(resolve, 1); });
  }
}

describe('Agent Run document publication retention', () => {
  it('releases a published document once every caller has dropped it', async () => {
    const gc = forceGcOrNull();
    expect(gc, 'the in-process collector must be available for this guard to mean anything').not.toBeNull();

    // Control, in the same process and across the same collection passes: a
    // strong container keeps its document alive. Without it, a harness where
    // `deref()` always returned undefined would make the assertion below
    // vacuously true.
    const strongSink = new Map<string, Document>();
    const retained = retainStrongly('retained-control', strongSink);

    const { probe } = publishAndForget('closed-tab');
    await collect(gc!);

    expect(retained.deref(), 'control: a strongly held document must survive the same passes').toBeDefined();
    expect(strongSink.size).toBe(1);
    expect(
      probe.deref(),
      'the publication map must not pin a document nobody else holds — every closed tab would leak for the page session',
    ).toBeUndefined();
  });

  it('still reads the same generation for the exact object, and bumps for a replacement', () => {
    const first = createBlankDocument(8, 8, 'aba');
    const replacement: Document = { ...first };

    const generation = agentRunDocumentGeneration(first);
    expect(agentRunDocumentGeneration(first)).toBe(generation);
    expect(agentRunDocumentGeneration(replacement)).toBe(generation + 1);
    // ABA: the original object returning is a NEW publication, never a revival.
    expect(agentRunDocumentGeneration(first)).toBe(generation + 2);
  });

  it('keeps the per-id generation chain alive after the documents it was minted for are gone', async () => {
    const gc = forceGcOrNull();
    expect(gc).not.toBeNull();

    const { probe, id, generation } = publishTwiceAndForget('reopened');
    await collect(gc!);
    expect(probe.deref(), 'the published documents must really be gone before the chain is checked').toBeUndefined();

    // Dropping the entry together with its document would restart this id at
    // the `nextGeneration` seed — a value it has already handed out — and a
    // generation going backwards inside one page session is exactly the
    // collision the persisted rewind ledger's generation fence refuses.
    const successor = createDocument({ id, name: 'reopened', width: 64, height: 64 });
    expect(agentRunDocumentGeneration(successor)).toBe(generation + 1);
  });
});
