import { describe, expect, it } from 'vitest';
import { ASK_REFINE_MAX_CHIPS, askRefineRow } from './askRefineRowModel';
import { ASK_REFINE_ROW_COPY as COPY } from './askRefineRowCopy';

describe('askRefineRow', () => {
  it('returns exactly Less, More, Only here, Try again for an unkept device draft', () => {
    const chips = askRefineRow({ kind: 'device' });
    expect(chips.map(chip => chip.label)).toEqual([COPY.less, COPY.more, COPY.onlyHere, COPY.tryAgain]);
    expect(chips.every(chip => chip.emphasis === 'quiet')).toBe(true);
    expect(chips.every(chip => chip.paid === false)).toBe(true);
    const less = chips.find(chip => chip.kind === 'less');
    const more = chips.find(chip => chip.kind === 'more');
    expect(less?.kind === 'less' ? less.text : null).toBe(COPY.lessText);
    expect(less?.kind === 'less' ? less.nudge : null).toBeUndefined();
    expect(more?.kind === 'more' ? more.text : null).toBe(COPY.moreText);
    expect(more?.kind === 'more' ? more.nudge : null).toBeUndefined();
  });

  it('attaches quarter-step nudges to Less and More only on scalable device drafts', () => {
    const device = askRefineRow({ kind: 'device', scalable: true });
    const less = device.find(chip => chip.kind === 'less');
    const more = device.find(chip => chip.kind === 'more');
    expect(less?.kind === 'less' ? less.nudge : null).toBe(-0.25);
    expect(more?.kind === 'more' ? more.nudge : null).toBe(0.25);

    const engine = askRefineRow({ kind: 'engine', scalable: true });
    const engineLess = engine.find(chip => chip.kind === 'less');
    const engineMore = engine.find(chip => chip.kind === 'more');
    expect(engineLess?.kind === 'less' ? engineLess.nudge : null).toBeUndefined();
    expect(engineMore?.kind === 'more' ? engineMore.nudge : null).toBeUndefined();
  });

  it('puts "Wrong subject? Click it" first for a subject-and-background device draft', () => {
    const chips = askRefineRow({ kind: 'device', subjectBackground: true });
    expect(chips.map(chip => chip.label)).toEqual([
      COPY.wrongSubject,
      COPY.less,
      COPY.more,
      COPY.onlyHere,
      COPY.tryAgain,
    ]);
    expect(chips[0]?.action).toBe('pick-subject');
    expect(chips[0]?.paid).toBe(false);
  });

  it('places the engine doubt first, filled in Ask’s hue, with cleaned Fix: copy', () => {
    const chips = askRefineRow({
      kind: 'engine',
      doubt: { note: '  rough   edge on the left.  ', label: 'Refine this highlighted area' },
    });
    expect(chips[0]).toMatchObject({
      id: 'repair',
      kind: 'repair',
      label: 'Fix: rough edge on the left',
      ariaLabel: 'Fix: rough edge on the left (Refine this highlighted area)',
      emphasis: 'ask',
      action: 'repair',
      paid: false,
    });
    expect(chips.slice(1).map(chip => chip.label)).toEqual([COPY.less, COPY.more, COPY.onlyHere, COPY.tryAgain]);
  });

  it('formats not-done parts as "Try: {part}" without doubling the prefix', () => {
    const chips = askRefineRow({
      kind: 'engine',
      notDoneParts: [
        { label: 'Try: remove the sticker', text: 'remove the sticker' },
        { text: 'add a soft shadow.' },
      ],
    });
    expect(chips.slice(0, 2)).toMatchObject([
      { kind: 'not-done', label: 'Try: remove the sticker', text: 'remove the sticker' },
      { kind: 'not-done', label: 'Try: add a soft shadow', text: 'add a soft shadow.' },
    ]);
  });

  it('keeps only Edges and Colour reasons and drops Too strong, Too subtle, and Changed too much', () => {
    const chips = askRefineRow({
      kind: 'engine',
      reasons: ['strong', 'subtle', 'collateral', 'edges', 'edges', 'colour'],
    });
    expect(chips.map(chip => chip.label)).toEqual([
      COPY.reasons.edges.label,
      COPY.reasons.colour.label,
      COPY.less,
      COPY.more,
      COPY.onlyHere,
      COPY.tryAgain,
    ]);
    const edges = chips[0];
    const colour = chips[1];
    expect(edges?.kind === 'reason' ? edges.text : null).toBe(COPY.reasons.edges.text);
    expect(colour?.kind === 'reason' ? colour.text : null).toBe(COPY.reasons.colour.text);
  });

  it('never returns more than six chips, keeping doubt then not-done parts then reasons before the standing four', () => {
    const chips = askRefineRow({
      kind: 'engine',
      doubt: { note: 'rough edge on the left' },
      notDoneParts: [
        { text: 'remove the sticker' },
        { text: 'match table tone' },
      ],
      reasons: ['edges', 'colour'],
    });
    expect(chips).toHaveLength(ASK_REFINE_MAX_CHIPS);
    expect(chips.map(chip => chip.label)).toEqual([
      'Fix: rough edge on the left',
      'Try: remove the sticker',
      COPY.less,
      COPY.more,
      COPY.onlyHere,
      COPY.tryAgain,
    ]);
  });

  it('marks spending chips paid and leaves Only here unpaid until a mark exists', () => {
    const withoutMark = askRefineRow({
      kind: 'engine',
      hasMark: false,
      maySpend: true,
      doubt: { note: 'rough edge on the left' },
      reasons: ['edges'],
    });
    expect(withoutMark.find(chip => chip.kind === 'repair')?.paid).toBe(true);
    expect(withoutMark.find(chip => chip.kind === 'reason')?.paid).toBe(true);
    expect(withoutMark.find(chip => chip.kind === 'less')?.paid).toBe(true);
    expect(withoutMark.find(chip => chip.kind === 'more')?.paid).toBe(true);
    expect(withoutMark.find(chip => chip.kind === 'try-again')?.paid).toBe(true);
    expect(withoutMark.find(chip => chip.kind === 'only-here')).toMatchObject({ ready: false, paid: false });

    const withMark = askRefineRow({
      kind: 'engine',
      hasMark: true,
      maySpend: true,
    });
    expect(withMark.find(chip => chip.kind === 'only-here')).toMatchObject({ ready: true, paid: true });
  });

  it('leaves Try again out when one more try could only repeat the result', () => {
    const chips = askRefineRow({ kind: 'device', scopable: false, retryable: false });
    expect(chips.map(chip => chip.kind)).toEqual(['less', 'more']);
  });

  it('leaves Only here out when the caller cannot re-scope the result', () => {
    const chips = askRefineRow({ kind: 'engine', scopable: false, hasMark: true });
    expect(chips.map(chip => chip.kind)).toEqual(['less', 'more', 'try-again']);
  });
});
