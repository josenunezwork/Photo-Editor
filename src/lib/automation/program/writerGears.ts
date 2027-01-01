/**
 * Who writes programs, with how much thinking, and whether the writer sees what its program made before that counts. One row
 * for each source of the person's own; change it here and nowhere else. The runner that measures models
 * (desktop/scripts/askHarness/runWishes.ts) takes the same rows.
 *
 * Measured on the 60 open wishes on 29 December 2026 (lanes haikubet, askgear): Sonnet with little thinking and no look had
 * all of them right in about 5 seconds; Haiku needs the look (50 right without it, 56 with it).
 */
export interface WriterGear {
  /** The model by its own name; without one, the source's own choice. */
  readonly model?: string;
  /** The one that writes what is hard from its first program on (askDesk/whoLeads.ts), and is asked once when `model` failed twice, or when its result is still in doubt after a mend. Without one the same model writes again. */
  readonly next?: { readonly model: string; readonly name: string };
  /** What the window calls it. */
  readonly name?: string;
  /** Only Claude's command takes it. */
  readonly effort?: 'low' | 'medium' | 'high';
  /** 'always': small pictures of the result go back to the writer, which keeps it or writes again. 'worth': only where a look ever helped (lookWorth.ts). */
  readonly look: 'never' | 'worth' | 'always';
}

const GEARS: Readonly<Record<string, WriterGear>> = {
  claude: { model: 'claude-sonnet-5-6', name: 'Claude Sonnet', next: { model: 'claude-opus-5-6', name: 'Claude Opus' }, effort: 'low', look: 'never' },
  // With the person's own key: only models with a price in KEY_PRICES (askWay.ts), so no larger one.
  'claude-key': { model: 'claude-sonnet-5-6', name: 'Claude Sonnet', effort: 'low', look: 'never' },
};
const OTHERS: WriterGear = { look: 'never' };

export const gearOf = (writerId: string): WriterGear => GEARS[writerId] ?? OTHERS;
