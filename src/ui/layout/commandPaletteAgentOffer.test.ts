import { describe, expect, it, vi } from 'vitest';
import { COMMAND_PALETTE_AGENT_OFFER_ROW_ID } from '@/lib/command/commandPalette';
import { ASK_ENTRY_COPY, askDraftOfferAriaLabel } from '@/lib/shell/askEntryCopy';
import { ASK_WORKSPACE_DRAFT_CHAR_CAP } from '@/lib/shell/askWorkspaceDraft';
import { commandPaletteAskDraftGoal, commandPaletteAskDraftMatch } from './commandPaletteAgentOffer';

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
