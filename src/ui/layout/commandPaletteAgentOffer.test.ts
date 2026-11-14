import { describe, expect, it, vi } from 'vitest';
import { COMMAND_PALETTE_AGENT_OFFER_ROW_ID, type PaletteCommandMatch } from '@/lib/command/commandPalette';
import { ASK_ENTRY_COPY, askDraftOfferAriaLabel } from '@/lib/shell/askEntryCopy';
import { ASK_WORKSPACE_DRAFT_CHAR_CAP } from '@/lib/shell/askWorkspaceDraft';
import { commandPaletteAskDraftGoal, commandPaletteAskDraftMatch, commandPaletteAskOffer, commandPaletteAskOfferIndex, commandPaletteAskRequestMatch } from './commandPaletteAgentOffer';

describe('Ask draft offer', () => {
  it('accepts bounded natural requests without claiming they are executable', () => {
    expect(commandPaletteAskDraftGoal('  make this feel like a quiet autumn morning  ')).toBe('make this feel like a quiet autumn morning');
    expect(commandPaletteAskDraftGoal(null)).toBeNull();
    expect(commandPaletteAskDraftGoal(' ')).toBeNull();
    expect(commandPaletteAskDraftGoal('x'.repeat(ASK_WORKSPACE_DRAFT_CHAR_CAP + 1))).toBeNull();
  });

  it('preserves the command identity and does nothing until the row is activated', () => {
    const open = vi.fn();
    const match = commandPaletteAskDraftMatch('less warmth', open);
    expect(match.command).toMatchObject({ id: COMMAND_PALETTE_AGENT_OFFER_ROW_ID, title: ASK_ENTRY_COPY.offer, group: ASK_ENTRY_COPY.label, humanOnly: true });
    expect(open).not.toHaveBeenCalled();
    match.command.run();
    expect(open).toHaveBeenCalledOnce();
    expect(askDraftOfferAriaLabel('less warmth')).toContain('“less warmth”');
  });

  it('keeps close-focus ownership only when its Agent Run source has it', () => {
    expect(commandPaletteAskDraftMatch('less warmth', () => {}).command.managesFocusOnClose).toBeUndefined();
    expect(commandPaletteAskDraftMatch('less warmth', () => {}, true).command.managesFocusOnClose).toBe(true);
  });
});

describe('MAGIC2 P1: where a served request sits', () => {
  const served = (text: string) => ({ served: true as const, text, reply: 'Warmer, +48 %' });
  const unserved = (text: string) => ({ served: false as const, text });
  const match = (title: string, extra: Partial<PaletteCommandMatch> = {}): PaletteCommandMatch => ({
    command: { id: title, title, group: 'Image', enabled: true, run: () => {} }, recent: false, score: 1, ranges: [], ...extra,
  });

  it('offers a served request, even one word, unless a command title matches it', () => {
    expect(commandPaletteAskOffer('make it warmer', [], served)).toEqual({ goal: 'make it warmer', served: true, reply: 'Warmer, +48 %' });
    expect(commandPaletteAskOffer('brighter', [], served)).toEqual({ goal: 'brighter', served: true, reply: 'Warmer, +48 %' });
    expect(commandPaletteAskOffer('blur', [match('Gaussian Blur', { ranges: [[9, 13]] })], served)).toBeNull();
    // An unserved single word is an ordinary search, as before.
    expect(commandPaletteAskOffer('marketplace', [], unserved)).toBeNull();
    expect(commandPaletteAskOffer('remove the background', [match('Subject')], unserved)).toEqual({ goal: 'remove the background', served: false });
    // Without the planner (still loading, or failed), the offer is today's draft-only row.
    expect(commandPaletteAskOffer('make it warmer', [], null)).toEqual({ goal: 'make it warmer', served: false });
    // A verdict for other words never decorates this query.
    expect(commandPaletteAskOffer('make it warmer', [], () => served('make it cooler'))).toEqual({ goal: 'make it warmer', served: false });
  });

  it('is first, second after a command that names the words, and last when unserved or paged', () => {
    const offer = { goal: 'more contrast', served: true as const, reply: 'More contrast, +15 %' };
    expect(commandPaletteAskOfferIndex(offer, [], 60)).toBe(0);
    expect(commandPaletteAskOfferIndex(offer, [match('Copy Contrast Summary', { matchHint: { kind: 'keyword', label: 'contrast' } })], 60)).toBe(0);
    expect(commandPaletteAskOfferIndex(offer, [match('More Contrast Pro', { ranges: [[0, 13]] }), match('Other')], 60)).toBe(1);
    expect(commandPaletteAskOfferIndex(offer, [match('Curves', { matchHint: { kind: 'keyword', label: 'More Contrast' } })], 60)).toBe(1);
    expect(commandPaletteAskOfferIndex({ goal: 'x y', served: false }, [match('A'), match('B')], 60)).toBe(2);
    const full = Array.from({ length: 60 }, (_, index) => match('C' + index.toString()));
    expect(commandPaletteAskOfferIndex(offer, full, 60)).toBe(60);
  });

  it('builds the served row on the same synthetic id, titled by the reply line', () => {
    const open = vi.fn();
    const row = commandPaletteAskRequestMatch('Warmer, +48 %', open);
    expect(row.command).toMatchObject({ id: COMMAND_PALETTE_AGENT_OFFER_ROW_ID, title: 'Warmer, +48 %', group: 'Ask', humanOnly: true });
    expect(open).not.toHaveBeenCalled();
  });
});
