import { describe, expect, it } from 'vitest';
import { ASK_STEP_COPY } from './askStepCopy';
import { askTurnKey, type AskKeepStanding } from './askTurnFate';
import { askFoldSteps, askTurnSummary, formatAskReplySentence, type AskTurnMessage } from './askTurnSummary';

const NONE: AskKeepStanding = { standing: new Set(), undone: new Set() };
const turn = (id: string, extra: Partial<AskTurnMessage> = {}): AskTurnMessage => ({ id, role: 'user', text: `words ${id}`, ...extra });
const drafted = (id: string, extra: Partial<AskTurnMessage> = {}) => turn(id, { reply: 'Warmer, +23 %', replyDrafted: true, unkept: false, ...extra });

describe('askTurnSummary', () => {
  it('reads a kept turn as the change\'s name, as the bar and History name it', () => {
    const kept = drafted('k');
    const summary = askTurnSummary(kept, { standing: new Set([askTurnKey(kept)]), undone: new Set() });
    expect(summary).toMatchObject({ tone: 'kept', primary: 'Warmer, +23 %', meta: ASK_STEP_COPY.state.kept, muted: false, glyph: 'kept' });
  });

  it('reads a draft on the photo as its name, and an undone Keep as Undone', () => {
    expect(askTurnSummary(drafted('d', { unkept: true }), NONE)).toMatchObject({ tone: 'draft', primary: 'Warmer, +23 %', meta: 'Draft', muted: false });
    const undone = drafted('u');
    expect(askTurnSummary(undone, { standing: new Set(), undone: new Set([askTurnKey(undone)]) }))
      .toMatchObject({ tone: 'undone', primary: 'Warmer, +23 %', meta: 'Undone', muted: false, glyph: 'undone' });
  });

  it('reads a discarded turn as the person\'s words, not kept', () => {
    expect(askTurnSummary(drafted('x', { discarded: true }), NONE)).toMatchObject({ tone: 'not-kept', primary: 'words x', meta: 'Discarded', muted: true, glyph: 'discarded' });
  });

  it('reads a draft the next request replaced as the person\'s words, replaced', () => {
    expect(askTurnSummary(drafted('r', { unkept: true, replaced: true }), NONE)).toMatchObject({ tone: 'replaced', primary: 'words r', meta: 'Replaced', muted: true });
  });

  it('reads a refusal, a hint and a question never answered as no change', () => {
    for (const said of [turn('h', { reply: 'Needs the image engine', replyDrafted: false }), turn('q')]) {
      expect(askTurnSummary(said, NONE)).toMatchObject({ tone: 'no-change', primary: said.text, meta: 'No change', muted: true, glyph: 'said' });
    }
  });

  it('claims nothing for a turn it cannot prove: a Keep History no longer holds, or a turn read back from storage', () => {
    expect(askTurnSummary(drafted('lost'), NONE)).toMatchObject({ tone: 'earlier', primary: 'Warmer, +23 %', meta: '', muted: false, glyph: 'said' });
    expect(askTurnSummary(turn('stored', { reply: 'Brighter' }), NONE)).toMatchObject({ tone: 'earlier', primary: 'words stored', meta: '', muted: false });
  });

  it('shows a picked request by its chip\'s label, and a note from Ask by its own words', () => {
    expect(askTurnSummary(turn('p', { via: 'picked', label: 'White Background', text: 'Make the background white' }), NONE).primary).toBe('White Background');
    expect(askTurnSummary({ id: 'n', role: 'assistant', text: 'Kept 1 photo.' }, NONE)).toMatchObject({ tone: 'note', primary: 'Kept 1 photo.', meta: '', muted: false });
  });

  it('does not depend on where the turn sits: the same turn gives the same row', () => {
    const kept = drafted('k');
    const keeps = { standing: new Set([askTurnKey(kept)]), undone: new Set<string>() };
    expect(askTurnSummary(kept, keeps)).toEqual(askTurnSummary({ ...kept }, keeps));
  });
});

describe('askFoldSteps', () => {
  const muted = (id: string) => askTurnSummary(drafted(id, { discarded: true }), NONE);
  const draft = (id: string) => askTurnSummary(drafted(id, { unkept: true }), NONE);

  it('folds three muted neighbours into one fold of 3', () => {
    const items = askFoldSteps([draft('a'), muted('b'), muted('c'), muted('d'), draft('e')]);
    expect(items.map(item => item.kind)).toEqual(['row', 'fold', 'row']);
    const fold = items[1]!;
    expect(fold.kind === 'fold' && fold.steps.map(step => step.id)).toEqual(['b', 'c', 'd']);
    expect(fold.kind === 'fold' && fold.label).toBe(ASK_STEP_COPY.foldNotKept(3));
  });

  it('leaves a lone muted row as a row, and never folds across a step that is on the photo', () => {
    expect(askFoldSteps([muted('a'), draft('b'), muted('c')]).map(item => item.kind)).toEqual(['row', 'row', 'row']);
  });

  it('names a fold by what its tries share', () => {
    const none = (id: string) => askTurnSummary(turn(id), NONE);
    const [same] = askFoldSteps([none('a'), none('b')]);
    const [mixed] = askFoldSteps([none('a'), muted('b')]);
    expect(same!.kind === 'fold' && same!.label).toBe(ASK_STEP_COPY.foldNoChange(2));
    expect(mixed!.kind === 'fold' && mixed!.label).toBe(ASK_STEP_COPY.foldMixed(2));
  });
});

describe('formatAskReplySentence', () => {
  it('closes every reply as a sentence, with no exception for a key hint', () => {
    expect(formatAskReplySentence('Warmer')).toBe('Warmer.');
    expect(formatAskReplySentence('Click the subject · Esc cancels')).toBe('Click the subject · Esc cancels.');
    expect(formatAskReplySentence('Done!')).toBe('Done!');
    expect(formatAskReplySentence('  ')).toBeNull();
  });
});
