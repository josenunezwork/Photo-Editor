import { describe, expect, it } from 'vitest';
import type { GeneralImageActiveRequest, GeneralImageActivityEvent, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_ACTIVITY_COPY } from './generalImageLedgerCopy';
import { generalImageLiveLine, generalImageRequestSentence } from './generalImageLiveLine';
import { GENERAL_IMAGE_PROGRESS_COPY } from './generalImageSetupCopy';

type Kind = GeneralImageActiveRequest['kind'];
type Entry = GeneralImageTaskView['journal'][number];
type LineView = Parameters<typeof generalImageLiveLine>[0];

const entry = (sequence: number, event: GeneralImageActivityEvent, at: number, taskId = 'task-1'): Entry =>
  ({ sequence, at, event, taskId, step: 1, stage: 'plan', summary: '' });
const view = (overrides: Partial<LineView> = {}): LineView =>
  ({ taskId: 'task-1', phase: 'experimenting', activeRequest: null, imageVariantsPending: false, journal: [], candidates: [], ...overrides });
const running = (kind: Kind, startedAt = 1_000, overrides: Partial<LineView> = {}) => view({ activeRequest: { kind, startedAt }, ...overrides });
const ledger = new Set(Object.values(GENERAL_IMAGE_ACTIVITY_COPY));

describe('the rail sentence for the running step', () => {
  it('names each step with the same words as the sentence under it', () => {
    expect(GENERAL_IMAGE_PROGRESS_COPY.stage).toMatchObject({ preparing: 'Opening your photo', planning: 'Working out the steps',
      draftingLocally: 'Editing on this device', waitingForService: 'Waiting for the image service', checking: 'Comparing it with your request' });
  });

  it('labels the draft slot being made with the step\u2019s own word', () => {
    expect(GENERAL_IMAGE_PROGRESS_COPY.tryDrafting).toBe('Drafting');
  });

  it('gives Ask\u2019s row the running request\u2019s sentence only, never a fresh event\u2019s or a stage\u2019s', () => {
    expect(generalImageRequestSentence(running('image-edit', 1_000, { journal: [entry(2, 'inspect', 1_500)] }))).toBe('Waiting for the image service');
    expect(generalImageRequestSentence(running('planner', 5_000, { journal: [entry(1, 'verdict', 4_000)] }))).toBe('Rethinking the steps');
    expect(generalImageRequestSentence(running('publish'))).toBeNull();
    expect(generalImageRequestSentence(view({ journal: [entry(1, 'verdict', 1_000)] }))).toBeNull();
  });

  it('numbers a new draft from the candidates the view holds', () => {
    const candidates = [{}, {}] as unknown as LineView['candidates'];
    expect(generalImageLiveLine(view({ candidates, journal: [entry(2, 'candidate', 3_000)] }), 3_200)?.text).toBe('Draft 2 is on the photo');
    expect(generalImageLiveLine(view({ journal: [entry(2, 'candidate', 3_000)] }), 3_200)?.text).toBe('Draft 1 is on the photo');
  });

  it('shows quiet seconds from 10 s into one call, and starts again with the next call', () => {
    expect(generalImageLiveLine(running('image-edit', 1_000), 10_999)?.quietSeconds).toBeNull();
    expect(generalImageLiveLine(running('image-edit', 1_000), 11_000)).toEqual({ key: 'request:image-edit:1000', text: 'Waiting for the image service', quietSeconds: 10 });
    expect(generalImageLiveLine(running('image-edit', 1_000), 43_400)?.quietSeconds).toBe(42);
    expect(generalImageLiveLine(running('critic', 43_000), 44_000)?.quietSeconds).toBeNull();
    expect(generalImageLiveLine(running('publish', 1_000), 20_000)?.quietSeconds).toBe(19);
  });

  it('has no line when nothing is running', () => {
    expect(generalImageLiveLine(view({ phase: 'ready' }), 1_000)).toBeNull();
  });

  it('never prints the activity log’s ledger words', () => {
    const events = Object.keys(GENERAL_IMAGE_ACTIVITY_COPY) as GeneralImageActivityEvent[];
    const kinds: Kind[] = ['worker-status', 'retire', 'planner', 'critic', 'experiment', 'image-edit', 'image-variants-select', 'image-variants-finish', 'region', 'compose', 'capture', 'publish'];
    for (const kind of [...kinds, null]) {
      for (const event of events) {
        const state = view({ activeRequest: kind ? { kind, startedAt: 1_000 } : null, journal: [entry(1, event, 2_000)] });
        for (const at of [2_000, 3_600, 30_000]) {
          const text = generalImageLiveLine(state, at)?.text;
          if (text !== undefined) expect(ledger.has(text), `${String(kind)} + ${event}`).toBe(false);
        }
      }
    }
  });
});
