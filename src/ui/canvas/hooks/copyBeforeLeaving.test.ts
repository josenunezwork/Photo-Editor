import { afterEach, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { registerRecoveryCopyWriter } from '@/lib/platform/recoveryCheckpointPort';
import { createBlankDocument } from '@/model/Document';
import { writeAfterCopy } from './copyBeforeLeaving';

const steps: string[] = [];
vi.mock('./documentTabPaging', () => ({ acquireDocumentResourceVisit: async () => { steps.push('visit'); return () => {}; } }));
vi.mock('@/ui/canvas/recoveryCheckpointWriter', () => ({ copyHoldsPhoto: () => steps.includes('copy landed') }));

afterEach(() => { steps.length = 0; vi.useRealTimers(); });

const tab = { id: 'left', session: { dirty: true, document: createBlankDocument(2, 2, 'Left') } } as unknown as DocumentTabSession;
const leave = (renderer: Compositor | null) => writeAfterCopy(renderer, tab, next => { steps.push(next ? 'visit held' : 'visit let go'); }, async () => { steps.push('layers written'); });

it('writes the recovery copy of a changed photo before its layers leave memory, and never waits for a copy that hangs', async () => {
  let stop = registerRecoveryCopyWriter(async () => { await Promise.resolve(); steps.push('copy landed'); });
  await leave({} as Compositor);
  expect(steps).toEqual(['visit let go', 'copy landed', 'visit', 'visit held', 'layers written']);
  // It has its copy now, so nothing is waited for.
  steps.splice(0, steps.length, 'copy landed');
  await leave({} as Compositor);
  expect(steps).toEqual(['copy landed', 'layers written']);
  stop();

  steps.length = 0;
  vi.useFakeTimers();
  stop = registerRecoveryCopyWriter(() => new Promise(() => {}));
  const left = leave({} as Compositor);
  await vi.advanceTimersByTimeAsync(3000);
  await left;
  expect(steps).toEqual(['visit let go', 'visit', 'visit held', 'layers written']);
  stop();
});
