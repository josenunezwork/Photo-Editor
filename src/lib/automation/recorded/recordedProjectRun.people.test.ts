import { describe, expect, it } from 'vitest';
import type { RecordedAutomationV1, RecordedConstraintV1, RecordedStepV1 } from './recordedAutomationTypes';
import { RECORDED_HOLD_REASON_COPY } from './recordedAutomationCopy';
import type { RecordedTextPainterV1 } from './recordedDocumentRender';
import { reproduceRecordedProjectOutputV1, runRecordedProjectBatchV1, type RecordedProjectPhotoReaderV1, type RecordedProjectRunRowV1 } from './recordedProjectRun';
import { recordedReplayDraftPhotoV1, type RecordedPeopleCheckV1 } from './useRecordedReplayDraft';

// Synthetic pixels only: a dark square product on a light backdrop.
function shot(size: number) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const inside = x >= size / 4 && x < (size * 3) / 4 && y >= size / 4 && y < (size * 3) / 4;
    data.set(inside ? [40, 60, 120, 255] : [242, 242, 242, 255], (y * size + x) * 4);
  }
  return { width: size, height: size, data };
}
const painter: RecordedTextPainterV1 = {
  fontReady: () => true,
  inkBounds: (text) => ({ left: text.x, top: text.y, right: text.x + 2, bottom: text.y + 2 }),
  paint: (text, width, height) => {
    const out = new Uint8Array(width * height * 4);
    for (let y = text.y; y < text.y + 2; y += 1) for (let x = text.x; x < text.x + 2; x += 1) out.set([0, 0, 0, 255], (y * width + x) * 4);
    return out;
  },
};
const caption: RecordedStepV1 = {
  id: 't', say: 'Add text under the product', from: { historyIndex: 2, producer: 'operator-add-text' }, kind: 'document',
  literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize: 12 } },
  binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 }, status: 'decided',
};
const brighten = {
  id: 'b', say: 'Brightness contrast on the whole photo', from: { historyIndex: 0, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 'b', kind: 'adjust', intent: 'Recorded brightness contrast', where: { role: 'full-frame' }, node: { type: 'brightness-contrast', params: { brightness: 0.2 } } },
  binding: { kind: 'role', where: { role: 'full-frame' } }, status: 'decided',
} as unknown as RecordedStepV1;
const PEOPLE_RULE: RecordedConstraintV1 = { kind: 'hold-if', role: 'person', present: true };
const auto = (steps: readonly RecordedStepV1[], constraints: readonly RecordedConstraintV1[] = []): RecordedAutomationV1 =>
  ({ schema: 'recorded-automation-v1', id: 'a', name: 'T', createdAt: '2026-12-13T00:00:00.000Z', steer: null, constraints, steps });

/** A reader that answers the people check with `answer` (undefined: no answer) and records what it was asked. */
function reader(answer: RecordedPeopleCheckV1 | undefined) {
  const asked: boolean[] = [];
  const read: RecordedProjectPhotoReaderV1 = async (_photoId, need) => {
    asked.push(need.people);
    return answer === undefined ? shot(128) : { ...shot(128), peopleChecked: answer };
  };
  return { read, asked };
}
async function run(automation: RecordedAutomationV1, read: RecordedProjectPhotoReaderV1) {
  const rows: RecordedProjectRunRowV1[] = [];
  await runRecordedProjectBatchV1(automation, ['p'], read, (row) => { rows.push(row); }, undefined, { textPainter: painter });
  return rows;
}

describe('"Skip photos with a person" on the recipe route (rec-people)', () => {
  for (const steps of [[caption], [brighten]] as const) {
    const name = steps[0]!.id === 't' ? 'text step' : 'role step';
    it(`${name}: a person detected holds the photo as "Has a person" (audit F-people)`, async () => {
      const { read, asked } = reader('detected');
      const rows = await run(auto(steps, [PEOPLE_RULE]), read);
      expect(asked).toEqual([true]);
      expect(rows[0]!.holds).toEqual([{ stepId: '*', reason: 'has-person' }]);
      expect(rows[0]!.output).toBeNull();
    });

    it(`${name}: a check that could not run holds the photo, fail closed`, async () => {
      for (const answer of ['unavailable', undefined] as const) {
        const rows = await run(auto(steps, [PEOPLE_RULE]), reader(answer).read);
        expect(rows[0]!.holds).toEqual([{ stepId: '*', reason: 'people-unchecked' }]);
        expect(rows[0]!.output).toBeNull();
      }
      expect(RECORDED_HOLD_REASON_COPY['people-unchecked']).toBe("Couldn't check for people on this device");
    });

    it(`${name}: no person found runs the photo like an automation without the rule`, async () => {
      const [checked] = await run(auto(steps, [PEOPLE_RULE]), reader('none').read);
      const [plain] = await run(auto(steps), reader(undefined).read);
      expect(checked!.holds).toEqual([]);
      expect(checked!.output).not.toBeNull();
      expect(checked!.output).toEqual(plain!.output);
    });
  }

  it('no rule: the reader is never asked for people, and an answer it gives anyway changes nothing', async () => {
    const quiet = reader(undefined);
    const loud = reader('detected');
    const unavailable = reader('unavailable');
    const [a] = await run(auto([caption]), quiet.read);
    const [b] = await run(auto([caption]), loud.read);
    const [c] = await run(auto([caption]), unavailable.read);
    expect([...quiet.asked, ...loud.asked, ...unavailable.asked]).toEqual([false, false, false]);
    expect(a!.holds).toEqual([]);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    expect(JSON.stringify(c)).toBe(JSON.stringify(a));
  });

  it('reproduce asks the same question: a photo with a person now found is not reproduced', async () => {
    const automation = auto([caption], [PEOPLE_RULE]);
    const [row] = await run(automation, reader('none').read);
    expect(row!.output).not.toBeNull();
    const again = reader('none');
    expect(await reproduceRecordedProjectOutputV1(automation, row!, again.read, { textPainter: painter })).not.toBeNull();
    expect(again.asked).toEqual([true]);
    expect(await reproduceRecordedProjectOutputV1(automation, row!, reader('detected').read, { textPainter: painter })).toBeNull();
    expect(await reproduceRecordedProjectOutputV1(automation, row!, reader('unavailable').read, { textPainter: painter })).toBeNull();
  });

  it('stored rows keep their sentences: every hold reason that existed before reads the same', () => {
    expect(RECORDED_HOLD_REASON_COPY).toMatchObject({
      'part-missing': "Couldn't find the product",
      'part-ambiguous': 'Found more than one product',
      'box-outside': 'The change would fall outside the photo',
      'box-too-thin': 'The box is too thin to change anything on this photo',
      'text-does-not-fit': 'Text would not fit under the product',
      'frame-enlarges': 'The photo would have to be made bigger',
      'has-person': 'Has a person',
      'more-than-one-product': 'Has more than one product',
      'needs-the-app': 'This step needs the app; open the photo to finish it',
      'font-missing': "A font this automation uses isn't installed",
      'cannot-repeat': "This step can't be repeated on other photos",
      unreadable: "Couldn't open this photo",
      'nothing-to-do': 'Nothing in this automation changes this photo',
    });
  });
});

describe('Try on agrees with the run on people (rec-people)', () => {
  const input = (peopleChecked?: RecordedPeopleCheckV1) => ({ photoId: 'p', name: 'p', pixels: shot(128), ...(peopleChecked ? { peopleChecked } : {}) });
  const reasons = (photo: Awaited<ReturnType<typeof recordedReplayDraftPhotoV1>>) => photo.steps.map((step) => [step.ok, step.reason]);

  it('a person detected: every step reads "Has a person", no after picture', async () => {
    const photo = await recordedReplayDraftPhotoV1(auto([brighten, caption], [PEOPLE_RULE]), input('detected'), { textPainter: painter });
    expect(reasons(photo)).toEqual([[false, 'Has a person'], [false, 'Has a person']]);
    expect(photo.after).toBeNull();
  });

  it('the checker runs only when the rule is set; its answer holds or clears the photo', async () => {
    const calls: number[] = [];
    const checker = (answer: RecordedPeopleCheckV1) => async () => { calls.push(1); return answer; };
    const held = await recordedReplayDraftPhotoV1(auto([caption], [PEOPLE_RULE]), input(), { textPainter: painter }, checker('detected'));
    expect(reasons(held)).toEqual([[false, 'Has a person']]);
    const clear = await recordedReplayDraftPhotoV1(auto([caption], [PEOPLE_RULE]), input(), { textPainter: painter }, checker('none'));
    expect(reasons(clear)).toEqual([[true, null]]);
    expect(calls).toHaveLength(2);
    const plain = await recordedReplayDraftPhotoV1(auto([caption]), input(), { textPainter: painter }, checker('detected'));
    expect(reasons(plain)).toEqual([[true, null]]);
    expect(calls).toHaveLength(2);
  });

  it('a checker that fails, or none at all, holds the photo as "Couldn\'t check for people on this device"', async () => {
    const failing = async (): Promise<RecordedPeopleCheckV1> => { throw new Error('no model'); };
    for (const photo of [
      await recordedReplayDraftPhotoV1(auto([brighten], [PEOPLE_RULE]), input(), {}, failing),
      await recordedReplayDraftPhotoV1(auto([brighten], [PEOPLE_RULE]), input()),
      await recordedReplayDraftPhotoV1(auto([brighten], [PEOPLE_RULE]), input('unavailable')),
    ]) expect(reasons(photo)).toEqual([[false, "Couldn't check for people on this device"]]);
  });
});
