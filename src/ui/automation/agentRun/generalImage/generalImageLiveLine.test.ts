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

  it('labels the empty draft slot without repeating the rail word', () => {
    expect(GENERAL_IMAGE_PROGRESS_COPY.tryDrafting).toBe('In progress');
  });

  it.each<[Kind, string]>([
    ['capture', 'Opening your photo'],
    ['worker-status', 'Waking the engine'],
    ['region', 'Finding the part you mean'],
    ['planner', 'Working out the steps'],
    ['experiment', 'Editing on this device'],
    ['compose', 'Putting the layers together'],
    ['image-edit', 'Waiting for the image service'],
    ['image-variants-select', 'Comparing it with your request'],
    ['critic', 'Comparing it with your request'],
    ['image-variants-finish', 'Finishing the chosen version'],
    ['retire', GENERAL_IMAGE_PROGRESS_COPY.stage.retiring],
    ['publish', GENERAL_IMAGE_PROGRESS_COPY.stage.saving],
  ])('words a running %s request as a person would', (kind, text) => {
    const line = generalImageLiveLine(running(kind), 2_000);
    expect(line).toEqual({ key: `request:${kind}:1000`, text, quietSeconds: null });
  });

  it('reads, as the rail step does, on the planner\u2019s first call before any part is named', () => {
    expect(generalImageLiveLine(running('planner', 1_000, { requirements: [] }), 2_000)?.text).toBe('Looking at your photo and your words');
    expect(generalImageLiveLine(running('planner', 1_000, { requirements: [{}] }), 2_000)?.text).toBe('Working out the steps');
    // A check that came back means the planner is revising, whatever the parts.
    expect(generalImageLiveLine(running('planner', 5_000, { requirements: [], journal: [entry(1, 'verdict', 4_000)] }), 9_000)?.text).toBe('Rethinking the steps');
  });

  it('gives Ask\u2019s row the running request\u2019s sentence only, never a fresh event\u2019s or a stage\u2019s', () => {
    expect(generalImageRequestSentence(running('image-edit', 1_000, { journal: [entry(2, 'inspect', 1_500)] }))).toBe('Waiting for the image service');
    expect(generalImageRequestSentence(running('planner', 5_000, { journal: [entry(1, 'verdict', 4_000)] }))).toBe('Rethinking the steps');
    expect(generalImageRequestSentence(running('publish'))).toBeNull();
    expect(generalImageRequestSentence(view({ journal: [entry(1, 'verdict', 1_000)] }))).toBeNull();
  });

  it('says the planner is rethinking once a check has come back', () => {
    const line = generalImageLiveLine(running('planner', 5_000, { journal: [entry(1, 'verdict', 4_000)] }), 9_000);
    expect(line?.text).toBe('Rethinking the steps');
  });

  it.each<[GeneralImageActivityEvent, string]>([
    ['verdict', 'Check finished'],
    ['no-change', 'That try changed nothing, trying another way'],
    ['repeat', 'Same result again, trying another way'],
    ['direction-delivered', 'Using your new direction'],
    ['inspect', 'Looking closer'],
  ])('words a fresh %s event for 1.5 s, then hands the line back to the request', (event, text) => {
    const state = running('experiment', 1_000, { journal: [entry(4, event, 3_000)] });
    expect(generalImageLiveLine(state, 3_000)).toEqual({ key: 'event:task-1:4', text, quietSeconds: null });
    expect(generalImageLiveLine(state, 4_499)?.text).toBe(text);
    expect(generalImageLiveLine(state, 4_500)?.text).toBe('Editing on this device');
  });

  it('numbers a new draft from the candidates the view holds', () => {
    const candidates = [{}, {}] as unknown as LineView['candidates'];
    expect(generalImageLiveLine(view({ candidates, journal: [entry(2, 'candidate', 3_000)] }), 3_200)?.text).toBe('Draft 2 is on the photo');
    expect(generalImageLiveLine(view({ journal: [entry(2, 'candidate', 3_000)] }), 3_200)?.text).toBe('Draft 1 is on the photo');
  });

  it('lets a request that started after the event take the line at once', () => {
    const state = running('critic', 3_100, { journal: [entry(2, 'candidate', 3_000)] });
    expect(generalImageLiveLine(state, 3_200)?.text).toBe('Comparing it with your request');
  });

  it('ignores another task’s entries and events it has no words for', () => {
    expect(generalImageLiveLine(running('image-edit', 1_000, { journal: [entry(9, 'verdict', 3_000, 'task-0')] }), 3_100)?.text).toBe('Waiting for the image service');
    expect(generalImageLiveLine(running('image-edit', 1_000, { journal: [entry(3, 'image-edit-reserved', 3_000)] }), 3_100)?.text).toBe('Waiting for the image service');
    expect(generalImageLiveLine(view({ journal: [entry(3, 'plan', 3_000)] }), 3_100)).toEqual({ key: 'stage:draftingLocally', text: GENERAL_IMAGE_PROGRESS_COPY.stage.draftingLocally, quietSeconds: null });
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
