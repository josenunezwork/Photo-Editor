import { describe, expect, it } from 'vitest';
import { askPresenceState, type AskPresenceState } from './askPresence';

const ORDER = ['held', 'working', 'draft', 'listening'] as const;
const NAME: Record<(typeof ORDER)[number], AskPresenceState> = { held: 'held', working: 'thinking', draft: 'done', listening: 'listening' };

describe('askPresenceState', () => {
  it('is idle with no fact set', () => {
    expect(askPresenceState({ working: false, draft: false, listening: false, held: false })).toBe('idle');
  });

  it('shows each fact alone as its own state', () => {
    for (const fact of ORDER) {
      expect(askPresenceState({ working: false, draft: false, listening: false, held: false, [fact]: true }), fact).toBe(NAME[fact]);
    }
  });

  it('ranks held > thinking > done > listening over all sixteen combinations', () => {
    for (let bits = 0; bits < 16; bits += 1) {
      const facts = { held: (bits & 8) !== 0, working: (bits & 4) !== 0, draft: (bits & 2) !== 0, listening: (bits & 1) !== 0 };
      const first = ORDER.find(fact => facts[fact]);
      expect(askPresenceState(facts), JSON.stringify(facts)).toBe(first ? NAME[first] : 'idle');
    }
  });
});
