import { afterEach, describe, expect, it, vi } from 'vitest';
import * as paidPatchCompetition from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources';
import type { Doubt, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { GENERAL_IMAGE_PAID_JOURNAL_COPY as PAID_JOURNAL } from './generalImagePaidJournalCopy';
import { runLayerProgramFlow } from './layerProgramFlow';
import { createFixture, size } from './layerProgramFlow.unionPaid.fixture';

type Mode = Parameters<typeof createFixture>[0];
type Paid = 'photo-again' | 'keeps-detail' | (() => Error);
const EMPTY = 'came back with the object still in place';
/** The middle row of each of the fixture's marks. */
const SEAM_ROWS = new Set([35, 47, 59]);
const DOUBT: Doubt = { findingId: 'f1', layerId: 's1', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true,
  repairable: true, note: 'The mark is still visible.' };

/**
 * The union fixture with an on-device draft that brings a dark seam back from under each mark. A paid reply that is the
 * 'photo-again' is empty, so it is put away; one that 'keeps-detail' is used.
 */
async function run(mode: Mode, replies: readonly Paid[] = ['photo-again'], options: { regional?: boolean } = {}) {
  const f = createFixture(mode);
  let sent = 0;
  const runSource: RunSourceFn = (operation, crop, alpha) => {
    const reply = 'generative' in operation ? replies[Math.min(sent++, replies.length - 1)]! : null;
    if (typeof reply === 'function') throw reply();
    const data = crop.data.slice();
    if (reply === 'photo-again') return { ...crop, data };
    for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
      const gx = x + crop.roi.x, i = (y + crop.roi.y) * size.width + gx;
      const inMark = Object.entries(f.masks).some(([id, mask]) => /^s\d$/u.test(id) && mask[i]);
      const seam = SEAM_ROWS.has(y + crop.roi.y) && inMark;
      if (reply ? alpha[y * crop.width + x] : inMark) {
        const tone = seam ? 30 : reply || options.regional ? 135 : 128;
        data.set([tone, tone, tone, 255], (y * crop.width + x) * 4);
      }
    }
    return { ...crop, data };
  };
  const outcome = await runLayerProgramFlow({ ...f.flowInput, runSource,
    ...(options.regional ? { maySendAnotherPaidCall: () => true, lastImageCharge: () => ({ chargedMicros: 38_000 }),
      review: async () => sent > 1 ? { state: 'clean' as const, doubts: [] } : { state: 'partial' as const, doubts: [DOUBT] } } : {}) });
  const events = f.journal.mock.calls.map(([, text, event]) => ({ text: String(text), event: event as string | undefined }));
  return { outcome, sent, events, unused: events.filter(row => row.event === 'image-edit-unused'), refused: events.filter(row => row.event === 'refused') };
}

afterEach(() => { vi.restoreAllMocks(); });

describe('a paid picture that came back and was not used is headed so, never as a declined request', () => {
  it('one picture that is the photo again: one entry', async () => {
    const { sent, unused, refused, outcome } = await run('single');
    expect(sent).toBe(1);
    expect(outcome.status).toBe('completed');
    expect(unused).toEqual([{ text: expect.stringContaining(EMPTY), event: 'image-edit-unused' }]);
    expect(refused).toEqual([]);
  });

  it.each([['wins', 'keeps-detail', 1], ['is the photo again too', 'photo-again', 2]] as const)(
    'a second try follows and %s: one entry for each picture not used', async (_name, second, entries) => {
      // Asked only for a picture that changed something.
      vi.spyOn(paidPatchCompetition, 'paidPatchWins').mockResolvedValue({ winner: 'paid', rankCalls: 0, reason: 'paid-measurably-better' });
      const { sent, unused, refused, events } = await run('single', ['photo-again', second], { regional: true });
      expect(sent, JSON.stringify(events)).toBe(2);
      expect(unused.filter(row => row.text.includes(EMPTY))).toHaveLength(1);
      expect(unused, JSON.stringify(events)).toHaveLength(entries);
      expect(refused).toEqual([]);
    });

  it('one picture for several marks', async () => {
    const { sent, unused, refused } = await run('veto');
    expect(sent).toBe(1);
    expect(unused).toEqual([{ text: expect.stringContaining(PAID_JOURNAL.unionRejected('')), event: 'image-edit-unused' }]);
    expect(refused).toEqual([]);
  });

  it('one picture for several marks that the service charged for and its own check refused', async () => {
    const { sent, unused, refused } = await run('veto', [() => Object.assign(new SourceUnavailableError('source:generative', 'Refused.'),
      { replyCharged: true, replyRefusal: 'boundary-spill-rejected' })]);
    expect(sent).toBe(1);
    expect(unused).toHaveLength(1);
    expect(refused).toEqual([]);
  });
});

describe('a request that never went out still says it was declined', () => {
  it.each([['area', PAID_JOURNAL.areaCap], ['clip', 'protected clipping']] as const)('stopped by the %s check', async (mode, reason) => {
    const { sent, unused, refused } = await run(mode);
    expect(sent).toBe(0);
    expect(refused).toEqual([{ text: expect.stringContaining(reason), event: 'refused' }]);
    expect(unused).toEqual([]);
  });

  it('refused by the app’s own call port', async () => {
    const { unused, refused } = await run('veto', [() => new SourceUnavailableError('source:generative', 'No allowance is left.')]);
    expect(refused).toEqual([{ text: PAID_JOURNAL.unionRejected('No allowance is left.'), event: 'refused' }]);
    expect(unused).toEqual([]);
  });
});
